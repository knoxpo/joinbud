//! People that applications have seen, for finding them in the console.
//!
//! Off until an administrator switches it on for an environment, because it stores who uses an
//! application. Only keys of servers can send, because everybody can read the key of a browser.
use crate::control::{Control, Outcome, Step, check_integer, check_text, entry};
use crate::roles;
use crate::segments::SHARED;
use crate::store::{Scope, bound, refuse};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};

/// People of one request, of one environment, and of one page.
const MOST: usize = 1_000;
const KEPT: i64 = 100_000;
const PAGE: i64 = 100;
/// Bytes of the attributes of one person.
const ATTRIBUTES: usize = 8 * 1024;
const DAY: u64 = 86_400_000;

/// Decides whether an environment keeps the people it sees, for how many days, and with which
/// attributes. Without `days` it keeps none, and forgets those it has. Returns what the journal
/// of the server says.
pub fn set_seen(
    db: &Connection,
    project: &str,
    environment: &str,
    body: &Value,
    now: u64,
) -> Outcome {
    let place = [project, environment];
    let known = db
        .prepare("SELECT 1 FROM environments WHERE project = ?1 AND name = ?2")?
        .exists(place)?;
    if !known || environment == SHARED {
        return refuse("not-found");
    }
    let mut detail = json!({ "project": project, "environment": environment, "days": null });
    if body["days"].is_null() {
        db.execute(
            "DELETE FROM seen WHERE project = ?1 AND environment = ?2",
            place,
        )?;
        return Ok(detail);
    }
    let days = check_integer(body.get("days"), 1, 365)?;
    let mut attributes = Vec::new();
    match &body["attributes"] {
        Value::Null => {}
        Value::Array(names) if names.len() <= 100 => {
            for name in names {
                attributes.push(check_text(Some(name), 256)?);
            }
        }
        _ => return refuse("invalid"),
    }
    let attributes = json!(attributes);
    db.execute(
        "INSERT INTO seen VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (project, environment) DO UPDATE SET days = ?3, attributes = ?4",
        params![project, environment, bound(days), attributes.to_string()],
    )?;
    // Attributes that are not wanted any more go at once, and not when somebody comes again.
    db.execute(
        "UPDATE identities SET attributes = (
           SELECT json_group_object(key, json(identities.attributes -> fullkey))
           FROM json_each(identities.attributes)
           WHERE key IN (SELECT value FROM json_each(?3)))
         WHERE project = ?1 AND environment = ?2",
        params![project, environment, attributes.to_string()],
    )?;
    clean(db, now)?;
    detail["days"] = days.into();
    detail["attributes"] = attributes;
    Ok(detail)
}

/// Forgets people that no application has seen for the days of their environment.
pub fn clean(db: &Connection, now: u64) -> Outcome<()> {
    db.prepare_cached(
        "DELETE FROM identities WHERE rowid IN (
           SELECT identities.rowid FROM seen JOIN identities USING (project, environment)
           WHERE seen_ms < ?1 - days * ?2)",
    )?
    .execute([bound(now), bound(DAY)])?;
    Ok(())
}

/// People belong to an environment, and the administrator of one tenant must not reach the others.
fn whole_environment(scope: &Scope) -> Outcome<()> {
    if scope.tenant.is_some() {
        return refuse("not-found");
    }
    Ok(())
}

impl Control<'_> {
    /// The attributes that an environment keeps, or nothing if it keeps no people.
    fn wanted(&self, scope: &Scope) -> Outcome<Option<Vec<String>>> {
        let sql = "SELECT attributes FROM seen WHERE project = ?1 AND environment = ?2";
        let text: Option<String> = self
            .db
            .prepare_cached(sql)?
            .query_row([&scope.project, &scope.environment], |row| row.get(0))
            .optional()?;
        Ok(text.map(|text| serde_json::from_str(&text).unwrap_or_default()))
    }

    /// Takes people that an application has seen, and says how many it keeps. That is none while
    /// the environment does not keep any, so an application can always send.
    pub fn identify(&self, scope: &Scope, body: &Value) -> Outcome {
        self.enter("identify", scope)?;
        whole_environment(scope)?;
        let manifest = self.manifest_json(scope)?;
        let Some(people) = body["identities"]
            .as_array()
            .filter(|all| all.len() <= MOST)
        else {
            return refuse("invalid");
        };
        let wanted = self.wanted(scope)?;
        let mut insert = self.db.prepare_cached(
            "INSERT INTO identities VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6)
             ON CONFLICT (project, environment, id)
             DO UPDATE SET tenant = ?4, seen_ms = ?5, attributes = ?6",
        )?;
        for person in people {
            let id = check_text(person.get("id"), 256)?;
            let tenant = match person.get("tenantId") {
                None => "",
                tenant => check_text(tenant, 256)?,
            };
            let Some(wanted) = &wanted else { continue };
            let mut kept = Map::new();
            for name in wanted {
                // An application can be newer than the definitions here.
                let fits = manifest["attributes"][name].as_str();
                if let Some(value) = person["attributes"].get(name).filter(|value| match fits {
                    Some("string") => value.is_string(),
                    Some("number") => value.is_number(),
                    Some("boolean") => value.is_boolean(),
                    Some("string[]") => value
                        .as_array()
                        .is_some_and(|all| all.iter().all(Value::is_string)),
                    _ => false,
                }) {
                    kept.insert(name.clone(), value.clone());
                }
            }
            let kept = Value::from(kept).to_string();
            if kept.len() > ATTRIBUTES {
                return refuse("too-large");
            }
            insert.execute(params![
                scope.project,
                scope.environment,
                id,
                tenant,
                bound(self.now),
                kept
            ])?;
        }
        if wanted.is_none() {
            return Ok(json!({ "kept": 0 }));
        }
        self.db.execute(
            "DELETE FROM identities WHERE rowid IN (
               SELECT rowid FROM identities WHERE project = ?1 AND environment = ?2
               ORDER BY seen_ms DESC, rowid DESC LIMIT -1 OFFSET ?3)",
            params![scope.project, scope.environment, KEPT],
        )?;
        Ok(json!({ "kept": people.len() }))
    }

    /// The tenants whose people somebody may see, or nothing for every tenant. People without a
    /// tenant belong to the environment.
    fn visible(&self, scope: &Scope) -> Outcome<Option<String>> {
        self.enter("identities", scope)?;
        whole_environment(scope)?;
        let mut statement = self.db.prepare_cached(
            "SELECT DISTINCT tenant FROM grants
             WHERE subject = ?1 AND project = ?2 AND environment IN ('', ?3) AND tenant <> ''",
        )?;
        let places = params![self.by, scope.project, scope.environment];
        let named = statement
            .query_map(places, |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let mut visible = vec![String::new()];
        for tenant in named {
            let mut inside = scope.clone();
            inside.tenant = Some(tenant.clone());
            if roles::granted(self.db, self.by, &inside)?.contains(&"identities") {
                if tenant == "*" {
                    return Ok(None);
                }
                visible.push(tenant);
            }
        }
        Ok(Some(json!(visible).to_string()))
    }

    /// Up to 100 people whose id contains a text, those seen last first. The text is in the body
    /// and not in the address, so that no id reaches the log of a proxy.
    pub fn identities(&self, scope: &Scope, body: &Value) -> Outcome {
        let visible = self.visible(scope)?;
        self.manifest_json(scope)?;
        let find = match body.get("find") {
            None => "",
            find => check_text(find, 256)?,
        };
        let offset = match body.get("skip") {
            None => 0,
            skip => check_integer(skip, 0, KEPT as u64)?,
        };
        // ponytail: reads every id of an environment, at most 100,000. A search index if more.
        let mut statement = self.db.prepare_cached(
            "SELECT id, tenant, first_ms, seen_ms, attributes FROM identities
             WHERE project = ?1 AND environment = ?2 AND (?3 = '' OR instr(lower(id), lower(?3)))
               AND (?6 IS NULL OR tenant IN (SELECT value FROM json_each(?6)))
             ORDER BY seen_ms DESC, id LIMIT ?4 OFFSET ?5",
        )?;
        let place = params![
            scope.project,
            scope.environment,
            find,
            PAGE,
            bound(offset),
            visible
        ];
        let rows = statement.query_map(place, |row| {
            let tenant: String = row.get(1)?;
            let attributes: String = row.get(4)?;
            let mut person = json!({
                "id": row.get::<_, String>(0)?,
                "firstMs": row.get::<_, i64>(2)?,
                "seenMs": row.get::<_, i64>(3)?,
                "attributes": serde_json::from_str::<Value>(&attributes).unwrap_or_default(),
            });
            if !tenant.is_empty() {
                person["tenantId"] = tenant.into();
            }
            Ok(person)
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?.into())
    }

    /// Forgets one person, or everybody with `all`. The audit log has the number, and no id.
    pub fn forget(&self, scope: &Scope, body: &Value) -> Outcome {
        let visible = self.visible(scope)?;
        self.manifest_json(scope)?;
        let id = match (body.get("id"), &body["all"]) {
            (None, Value::Bool(true)) => None,
            (id, Value::Null) => Some(check_text(id, 256)?),
            _ => return refuse("invalid"),
        };
        let count = self.db.execute(
            "DELETE FROM identities WHERE project = ?1 AND environment = ?2 AND ifnull(id = ?3, 1)
               AND (?4 IS NULL OR tenant IN (SELECT value FROM json_each(?4)))",
            params![scope.project, scope.environment, id, visible],
        )?;
        if count > 0 {
            let mut entry = entry("identities.forget", "identities");
            entry.insert("count".into(), count.into());
            let (revision, draft) = (None, None);
            self.act(
                scope,
                Step {
                    entry,
                    revision,
                    draft,
                },
            )?;
        }
        Ok(json!({ "forgotten": count }))
    }
}
