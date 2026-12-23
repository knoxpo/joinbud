//! What happened in a whole project, for the people who may see it.
use crate::handler::decode;
use crate::roles;
use crate::store::{Failure, Scope, json as stored};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

/// Entries in one answer.
const PAGE: usize = 100;
/// Entries that one request looks at, so that a rare filter does not keep others waiting.
const LOOK: usize = 10_000;

/// Filters of an address, by name.
pub fn filters(query: &str) -> Result<HashMap<String, String>, Failure> {
    query
        .split('&')
        .filter(|pair| !pair.is_empty())
        .map(|pair| {
            let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
            Ok((decode(name)?, decode(&value.replace('+', " "))?))
        })
        .collect()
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
    let wanted = filters(query)?;
    let text = |name: &str| wanted.get(name).filter(|text| !text.is_empty());
    let time = |name: &str| text(name).and_then(|number| number.parse::<u64>().ok());
    let before = text("before").and_then(|number| number.parse().ok());
    let mut statement = db.prepare_cached(
        "SELECT rowid, environment, tenant, body FROM audit
         WHERE project = ?1 AND rowid < ?2 ORDER BY rowid DESC",
    )?;
    let mut rows = statement.query(params![project, before.unwrap_or(i64::MAX)])?;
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
        let hidden = text("environment").is_some_and(|name| *name != place.0)
            || wanted.get("tenant").is_some_and(|name| *name != place.1);
        if !hidden && places.allow(place)? {
            let mut entry = stored(&row.get::<_, String>(3)?)?;
            let at = entry["atMs"].as_u64().unwrap_or_default();
            if text("actor").is_none_or(|name| entry["actor"] == name.as_str())
                && text("action").is_none_or(|name| entry["action"] == name.as_str())
                && text("feature").is_none_or(|name| mentions(&entry, name))
                && time("since").is_none_or(|since| at >= since)
                && time("until").is_none_or(|until| at < until)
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
