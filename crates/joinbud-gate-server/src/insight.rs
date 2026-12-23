//! What happened in a whole project, for the people who may see it.
use crate::handler::decode;
use crate::roles;
use crate::store::{Failure, Scope, json as stored};
use rusqlite::{Connection, params};
use serde_json::{Map, Value, json};
use std::collections::HashMap;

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
    let mut allowed: HashMap<(String, String), bool> = HashMap::new();
    let (mut entries, mut looked, mut next) = (Vec::new(), 0, Value::Null);
    while let Some(row) = rows.next()? {
        let id: i64 = row.get(0)?;
        let place: (String, String) = (row.get(1)?, row.get(2)?);
        looked += 1;
        let hidden = text("environment").is_some_and(|name| *name != place.0)
            || wanted.get("tenant").is_some_and(|name| *name != place.1);
        let may = !hidden && {
            if let Some(known) = allowed.get(&place) {
                *known
            } else {
                let scope = Scope {
                    project: project.into(),
                    environment: place.0.clone(),
                    tenant: Some(place.1.clone()).filter(|tenant| !tenant.is_empty()),
                };
                let may = roles::granted(db, by, &scope)?.contains(&"audit");
                allowed.insert(place, may);
                may
            }
        };
        if may {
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

/// When each feature was last changed anywhere: its rules, its kill switch or its definition.
pub fn changes(db: &Connection, project: &str) -> Result<Value, Failure> {
    let mut statement = db.prepare_cached(
        "SELECT feature, MAX(at) FROM (
           SELECT value ->> 'feature' AS feature, body ->> 'atMs' AS at
             FROM audit, json_each(body, '$.changes') WHERE project = ?1
           UNION ALL
           SELECT value, at_ms FROM journal, json_each(detail, '$.added')
             WHERE action = 'definitions.change' AND detail ->> 'project' = ?1
           UNION ALL
           SELECT value, at_ms FROM journal, json_each(detail, '$.changed')
             WHERE action = 'definitions.change' AND detail ->> 'project' = ?1)
         GROUP BY feature",
    )?;
    let rows = statement.query_map([project], |row| {
        Ok((row.get::<_, String>(0)?, Value::from(row.get::<_, i64>(1)?)))
    })?;
    Ok(Value::Object(rows.collect::<Result<Map<_, _>, _>>()?))
}
