//! Replays the requests that the TypeScript control plane answered.
use joinbud_gate::{canonical_json, equal, parse_json};
use joinbud_gate_server::control::{Control, hash_of, run_due, sha256};
use joinbud_gate_server::handler::{Request, answer, decode, handle};
use joinbud_gate_server::store::{Scope, due, prepare};
use rusqlite::{Connection, params};
use serde_json::{Value, json};

fn read(name: &str) -> Value {
    let path = format!(
        "{}/../../spec/gate/v1/control/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    parse_json(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn cases(document: &Value) -> &[Value] {
    document["cases"].as_array().unwrap()
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().unwrap()
}

/// The order of problems and of simulated decisions is not part of the contract.
fn normal(value: &mut Value) {
    match value {
        Value::Array(items)
            if items
                .first()
                .is_some_and(|item| item.get("context").is_some()) =>
        {
            items.sort_by_key(canonical_json);
        }
        Value::Array(items) => items.iter_mut().for_each(normal),
        Value::Object(fields) => {
            for (name, value) in fields {
                match value {
                    Value::Array(issues) if name == "issues" => issues.sort_by_key(canonical_json),
                    value => normal(value),
                }
            }
        }
        _ => {}
    }
}

fn database(scenario: &Value) -> Connection {
    let db = prepare(Connection::open_in_memory().unwrap()).unwrap();
    let project = text(&scenario["project"]);
    db.execute(
        "INSERT INTO projects (name, manifest) VALUES (?1, ?2)",
        params![project, scenario["definitions"].to_string()],
    )
    .unwrap();
    for name in list(&scenario["environments"]) {
        let row = params![project, text(name), scenario["approvals"].as_i64()];
        db.execute(
            "INSERT INTO environments (project, name, approvals) VALUES (?1, ?2, ?3)",
            row,
        )
        .unwrap();
    }
    for name in list(&scenario["tenants"]) {
        db.execute(
            "INSERT INTO tenants VALUES (?1, ?2)",
            params![project, text(name)],
        )
        .unwrap();
    }
    for grant in list(&scenario["roles"]) {
        let [subject, environment, tenant, role] =
            ["subject", "environment", "tenant", "role"].map(|name| text(&grant[name]));
        db.execute(
            "INSERT OR IGNORE INTO users (name, admin) VALUES (?1, 0)",
            [subject],
        )
        .unwrap();
        let row = params![subject, project, environment, tenant, role];
        db.execute("INSERT INTO grants VALUES (?1, ?2, ?3, ?4, ?5)", row)
            .unwrap();
    }
    db
}

fn replay(scenario: &Value) {
    let mut db = database(scenario);
    for (index, step) in list(&scenario["steps"]).iter().enumerate() {
        let place = format!("{}, step {}", text(&scenario["name"]), index + 1);
        let now = step["at"].as_u64().unwrap();
        let mut found = json!({});
        if let Some(definitions) = step.get("definitions") {
            db.execute(
                "UPDATE projects SET manifest = ?1",
                [definitions.to_string()],
            )
            .unwrap();
        } else if let Some(subject) = step.get("revoke") {
            db.execute("DELETE FROM grants WHERE subject = ?1", [text(subject)])
                .unwrap();
        } else if let Some(path) = step.get("runDue") {
            let parts: Vec<_> = text(path)
                .split('/')
                .map(|part| decode(part).unwrap())
                .collect();
            let scope = Scope {
                project: parts[2].clone(),
                environment: parts[4].clone(),
                tenant: parts.get(6).cloned(),
            };
            // The recorded run covers one scope, and this server always covers all.
            let mut others = due(&db, now).unwrap();
            others.retain(|(other, _)| *other != scope);
            for (other, id) in &others {
                mark(&db, other, id, "held");
            }
            let published = run_due(&mut db, now).unwrap();
            for (other, id) in &others {
                mark(&db, other, id, "open");
            }
            found["answer"] = published.into_iter().map(|(_, result)| result).collect();
        } else {
            let (method, target) = text(&step["call"]).split_once(' ').unwrap();
            let (path, query) = target.split_once('?').unwrap_or((target, ""));
            let body = step.get("text").map_or_else(
                || step.get("body").unwrap_or(&json!({})).to_string(),
                |body| text(body).to_owned(),
            );
            let kind = step.get("contentType").map_or("application/json", text);
            let request = Request {
                by: Some(text(&step["by"])).filter(|by| !by.is_empty()),
                now,
                new_id: &format!("d{}", index + 1),
                method,
                path,
                query,
                content_type: (method != "GET").then_some(kind),
                if_none_match: step.get("ifNoneMatch").map(text),
                body: body.as_bytes(),
            };
            let tx = db.transaction().unwrap();
            let reply = match handle(&tx, &request) {
                Ok(reply) => {
                    tx.commit().unwrap();
                    reply
                }
                Err(failure) => {
                    drop(tx);
                    answer(failure)
                }
            };
            found["status"] = reply.status.into();
            if let Some(etag) = reply.etag {
                found["etag"] = etag.into();
            }
            if let Some(body) = reply.body {
                found["answer"] = body;
            }
        }
        normal(&mut found);
        for name in ["status", "etag"] {
            assert!(
                equal(&found[name], &step[name]),
                "{place}: {found} instead of {step}"
            );
        }
        if let Some(hash) = step.get("sha256") {
            assert_eq!(
                hash_of(&found["answer"]),
                text(hash),
                "{place}: {found} for {step}"
            );
        } else {
            let mut expected = step["answer"].clone();
            normal(&mut expected);
            assert!(
                equal(&found["answer"], &expected),
                "{place}:\n{found}\ninstead of\n{expected}"
            );
        }
    }
}

/// Changes the column the scheduler looks at.
fn mark(db: &Connection, scope: &Scope, id: &str, status: &str) {
    let tenant = scope.tenant.as_deref().unwrap_or_default();
    db.execute(
        "UPDATE drafts SET status = ?1
         WHERE project = ?2 AND environment = ?3 AND tenant = ?4 AND id = ?5",
        params![status, scope.project, scope.environment, tenant, id],
    )
    .unwrap();
}

#[test]
fn canonical_form() {
    for case in cases(&read("canonical")) {
        let canonical = canonical_json(&parse_json(text(&case["text"])).unwrap());
        assert_eq!(canonical, text(&case["canonical"]));
        assert_eq!(sha256(canonical.as_bytes()), text(&case["sha256"]));
    }
}

#[test]
fn scenarios() {
    cases(&read("scenarios")).iter().for_each(replay);
}

#[test]
fn random_actions() {
    cases(&read("random")).iter().for_each(replay);
}

#[test]
fn audit_logs() {
    let document = read("audit");
    for case in cases(&document) {
        let db = prepare(Connection::open_in_memory().unwrap()).unwrap();
        db.execute_batch(
            "INSERT INTO projects (name, manifest) VALUES ('shop', '{}');
             INSERT INTO users (name, admin) VALUES ('x', 0);
             INSERT INTO grants VALUES ('x', 'shop', '', '', 'reviewer');",
        )
        .unwrap();
        // A damaged log is stored in the order of its rows, whatever the entries say.
        for (index, entry) in list(&case["audit"]).iter().enumerate() {
            let row = params![index as i64 + 1, entry.to_string()];
            db.execute(
                "INSERT INTO audit VALUES ('shop', 'production', '', ?1, ?2)",
                row,
            )
            .unwrap();
        }
        for revision in list(&case["revisions"]) {
            let row = params![revision["revision"].as_i64(), revision.to_string()];
            db.execute(
                "INSERT INTO revisions VALUES ('shop', 'production', '', ?1, ?2)",
                row,
            )
            .unwrap();
        }
        let scope = Scope {
            project: "shop".into(),
            environment: "production".into(),
            tenant: None,
        };
        let control = Control {
            db: &db,
            by: "x",
            now: 0,
        };
        let found = control.verify_audit(&scope).unwrap();
        assert!(
            equal(&found, &case["expected"]),
            "{}: {found}",
            text(&case["name"])
        );
    }
}
