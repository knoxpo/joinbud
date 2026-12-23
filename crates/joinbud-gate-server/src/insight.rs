//! What happened in a whole project, for the people who may see it.
use crate::accounts::grants;
use crate::handler::decode;
use crate::roles;
use crate::store::{Failure, Scope, json as stored};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

/// Entries in one answer.
const PAGE: usize = 100;
/// Entries that one request looks at, so that a rare filter does not keep others waiting.
const LOOK: usize = 10_000;

/// Filters of an address. One that is there several times accepts any of its values.
#[derive(Default)]
pub struct Filters(HashMap<String, Vec<String>>);

impl Filters {
    pub fn read(query: &str) -> Result<Self, Failure> {
        let mut all = Self::default();
        for pair in query.split('&').filter(|pair| !pair.is_empty()) {
            let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
            let values = all.0.entry(decode(name)?).or_default();
            values.push(decode(&value.replace('+', " "))?);
        }
        Ok(all)
    }

    pub fn number(&self, name: &str) -> Option<i64> {
        self.0.get(name)?.first()?.parse().ok()
    }

    /// The values of a filter that say something.
    pub fn values(&self, name: &str) -> Vec<&str> {
        let all = self.0.get(name).into_iter().flatten();
        all.map(String::as_str)
            .filter(|value| !value.is_empty())
            .collect()
    }

    fn accept(&self, name: &str, fits: impl Fn(&str) -> bool) -> bool {
        let values = self.values(name);
        values.is_empty() || values.into_iter().any(fits)
    }
}

/// Whether somebody has a permission in a place, given as an environment and a tenant or empty text.
/// Remembers each answer, because one log names few places in many entries.
struct Places<'a> {
    db: &'a Connection,
    by: &'a str,
    project: &'a str,
    permission: &'a str,
    known: HashMap<(String, String), bool>,
}

impl Places<'_> {
    fn allow(&mut self, place: (String, String)) -> Result<bool, Failure> {
        if let Some(known) = self.known.get(&place) {
            return Ok(*known);
        }
        let scope = Scope {
            project: self.project.into(),
            environment: place.0.clone(),
            tenant: Some(place.1.clone()).filter(|tenant| !tenant.is_empty()),
        };
        let may = roles::granted(self.db, self.by, &scope)?.contains(&self.permission);
        self.known.insert(place, may);
        Ok(may)
    }
}

fn mentions(entry: &Value, feature: &str) -> bool {
    let mut changes = entry["changes"].as_array().into_iter().flatten();
    entry["feature"] == feature || changes.any(|change| change["feature"] == feature)
}

/// Audit entries of every environment and tenant whose log somebody may read, the newest first.
/// An empty `tenant` leaves the entries of tenants out. `next` continues where this answer stopped, and is null at the end.
pub fn audit(db: &Connection, by: &str, project: &str, query: &str) -> Result<Value, Failure> {
    let wanted = Filters::read(query)?;
    let (since, until) = (wanted.number("since"), wanted.number("until"));
    let mut statement = db.prepare_cached(
        "SELECT rowid, environment, tenant, body FROM audit
         WHERE project = ?1 AND rowid < ?2 ORDER BY rowid DESC",
    )?;
    let mut rows = statement.query(params![
        project,
        wanted.number("before").unwrap_or(i64::MAX)
    ])?;
    let mut places = Places {
        db,
        by,
        project,
        permission: "audit",
        known: HashMap::new(),
    };
    let (mut entries, mut looked, mut next) = (Vec::new(), 0, Value::Null);
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        let place: (String, String) = (row.get(1)?, row.get(2)?);
        looked += 1;
        // An empty tenant is the project itself, so it says something.
        let tenants = wanted.0.get("tenant");
        let shown = wanted.accept("environment", |name| name == place.0)
            && tenants.is_none_or(|names| names.contains(&place.1));
        if shown && places.allow(place)? {
            let mut entry = stored(&row.get::<_, String>(3)?)?;
            let at = entry["atMs"].as_i64().unwrap_or_default();
            if wanted.accept("actor", |name| entry["actor"] == name)
                && wanted.accept("action", |name| entry["action"] == name)
                && wanted.accept("feature", |name| mentions(&entry, name))
                && since.is_none_or(|since| at >= since)
                && until.is_none_or(|until| at < until)
            {
                entry["id"] = id.into();
                entries.push(entry);
            }
        }
        if entries.len() == PAGE || looked == LOOK {
            next = id.into();
            break;
        }
    }
    Ok(json!({ "entries": entries, "next": next }))
}

/// The name of an API key, for the subject that entries have.
fn key_name(db: &Connection, subject: &str) -> Result<Option<String>, Failure> {
    let sql = "SELECT name FROM keys WHERE 'key:' || id = ?1";
    Ok(db.query_row(sql, [subject], |row| row.get(0)).optional()?)
}

/// Who did something in the newest entries that somebody may read, to choose from.
pub fn actors(db: &Connection, by: &str, project: &str) -> Result<Value, Failure> {
    let mut places = Places {
        db,
        by,
        project,
        permission: "audit",
        known: HashMap::new(),
    };
    let mut statement = db.prepare_cached(
        "SELECT DISTINCT environment, tenant, body ->> 'actor' FROM (
           SELECT environment, tenant, body FROM audit WHERE project = ?1
           ORDER BY rowid DESC LIMIT ?2)",
    )?;
    let mut rows = statement.query(params![project, LOOK as i64])?;
    let mut all = BTreeMap::new();
    while let Some(row) = rows.next()? {
        let actor: String = row.get(2)?;
        if !all.contains_key(&actor) && places.allow((row.get(0)?, row.get(1)?))? {
            let name = key_name(db, &actor)?.unwrap_or_else(|| actor.clone());
            all.insert(actor, name);
        }
    }
    Ok(json!(all))
}

/// A person or an API key as far as it concerns this project: only the roles in places that the
/// reader may see, and nothing about somebody who has no part in the project.
pub fn actor(db: &Connection, by: &str, project: &str, name: &str) -> Result<Value, Failure> {
    let mut places = Places {
        db,
        by,
        project,
        permission: "read",
        known: HashMap::new(),
    };
    let mut roles = Vec::new();
    for grant in grants(db, name)? {
        let text = |part: &str| grant[part].as_str().unwrap_or_default().to_owned();
        // A role for all environments or tenants is there for whoever sees the project.
        let place = (text("environment"), text("tenant").replace('*', ""));
        if text("project") == project && (place.0.is_empty() || places.allow(place)?) {
            roles.push(grant);
        }
    }
    if let Some(key) = key_name(db, name)? {
        return Ok(if roles.is_empty() {
            json!({ "kind": "unknown" })
        } else {
            json!({ "kind": "key", "name": key, "grants": roles })
        });
    }
    let sql =
        "SELECT admin, disabled, EXISTS (SELECT 1 FROM projects WHERE name = ?2 AND owner = ?1)
               FROM users WHERE name = ?1";
    let found: Option<(bool, bool, bool)> = db
        .query_row(sql, [name, project], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .optional()?;
    Ok(match found {
        Some((admin, disabled, owner)) if admin || owner || !roles.is_empty() => json!({
            "kind": "person", "name": name, "admin": admin, "disabled": disabled,
            "owner": owner, "grants": roles,
        }),
        _ => json!({ "kind": "unknown" }),
    })
}

/// When each feature was last changed: its definition, or its rules and its kill switch where
/// somebody may read them.
pub fn changes(db: &Connection, by: &str, project: &str) -> Result<Value, Failure> {
    let mut places = Places {
        db,
        by,
        project,
        permission: "read",
        known: HashMap::new(),
    };
    // The definitions belong to no place.
    let mut statement = db.prepare_cached(
        "SELECT environment, tenant, feature, MAX(at) FROM (
           SELECT environment, tenant, value ->> 'feature' AS feature, body ->> 'atMs' AS at
             FROM audit, json_each(body, '$.changes') WHERE project = ?1
           UNION ALL
           SELECT NULL, NULL, value, at_ms FROM journal, json_each(detail, '$.added')
             WHERE action = 'definitions.change' AND detail ->> 'project' = ?1
           UNION ALL
           SELECT NULL, NULL, value, at_ms FROM journal, json_each(detail, '$.changed')
             WHERE action = 'definitions.change' AND detail ->> 'project' = ?1)
         GROUP BY environment, tenant, feature",
    )?;
    let mut rows = statement.query([project])?;
    let mut newest: BTreeMap<String, i64> = BTreeMap::new();
    while let Some(row) = rows.next()? {
        let place: Option<String> = row.get(0)?;
        if let Some(environment) = place
            && !places.allow((environment, row.get(1)?))?
        {
            continue;
        }
        let at = row.get(3)?;
        let known = newest.entry(row.get(2)?).or_insert(at);
        *known = at.max(*known);
    }
    Ok(json!(newest))
}
