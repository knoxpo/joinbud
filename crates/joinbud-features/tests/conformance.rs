//! Replays `spec/features/v1/conformance`, the fixtures every implementation is held to.
use joinbud_features::{
    ALGORITHM, Config, Context, IdentityKind, Input, IssueCode, Manifest, bucket, evaluate,
    parse_config, parse_manifest, parse_tenant_config,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;
use std::fs;

const DIRECTORY: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../spec/features/v1/conformance"
);

/// Loads a fixture file and fails on a section that no test replays, or that has no entries.
fn load(name: &str, sections: &[&str]) -> Value {
    let text = fs::read_to_string(format!("{DIRECTORY}/{name}.json")).expect("fixture present");
    let data: Value = serde_json::from_str(&text).expect("valid JSON");
    assert_eq!(data["format"], format!("joinbud-features-{name}"));
    assert_eq!(data["version"], 1);
    for (key, _) in data.as_object().expect("object") {
        let known = ["format", "version", "note"].contains(&key.as_str());
        assert!(
            known || sections.contains(&key.as_str()),
            "{name}: unknown section {key}"
        );
    }
    for section in sections {
        let entries = match &data[section] {
            Value::Array(list) => list.len(),
            Value::Object(fields) => fields.len(),
            Value::String(text) => text.len(),
            _ => 0,
        };
        assert!(entries > 0, "{name}: {section} is missing or empty");
    }
    data
}

fn cases<'a>(data: &'a Value, section: &str) -> &'a Vec<Value> {
    data[section].as_array().expect("list")
}

/// Fails on a field that the replay would otherwise ignore.
fn only(value: &Value, fields: &[&str]) {
    for name in value.as_object().expect("object").keys() {
        assert!(fields.contains(&name.as_str()), "unknown field {name}");
    }
}

fn object(value: &Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap_or_default()
}

fn context(value: &Value) -> Context {
    only(
        value,
        &[
            "subjectId",
            "anonymousId",
            "tenantId",
            "environment",
            "channel",
            "capabilities",
            "attributes",
            "nowMs",
        ],
    );
    let text = |name: &str| value.get(name).map(|text| text.as_str().unwrap().into());
    Context {
        subject_id: text("subjectId"),
        anonymous_id: text("anonymousId"),
        tenant_id: text("tenantId"),
        environment: text("environment").expect("environment"),
        channel: text("channel"),
        capabilities: value.get("capabilities").map(|list| {
            let list = list.as_array().unwrap().iter();
            list.map(|name| name.as_str().unwrap().into()).collect()
        }),
        attributes: object(&value["attributes"]),
    }
}

fn manifest(value: &Value) -> Manifest {
    parse_manifest(&value.to_string()).expect("valid manifest")
}

#[test]
fn every_file_is_replayed() {
    let files: BTreeSet<String> = fs::read_dir(DIRECTORY)
        .expect("fixtures present")
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    let known = ["conditions", "decisions", "invalid", "rollouts"];
    assert_eq!(files, known.map(|name| format!("{name}.json")).into());
}

fn replay(entry: &Value) {
    let name = entry["name"].as_str().expect("name");
    only(
        entry,
        &[
            "name",
            "manifest",
            "project",
            "config",
            "tenant",
            "context",
            "static",
            "overrides",
            "preferences",
            "assignments",
            "expected",
        ],
    );
    let manifest = manifest(&entry["manifest"]);
    let config: Option<Config> = entry.get("config").map(|config| {
        parse_config(&manifest, &config.to_string()).unwrap_or_else(|e| panic!("{name}: {e}"))
    });
    let context = context(&entry["context"]);
    // A host selects the configuration of the context's tenant, as the TypeScript engine does.
    let tenant = entry
        .get("tenant")
        .map(|tenant| {
            parse_tenant_config(&manifest, &tenant.to_string())
                .unwrap_or_else(|e| panic!("{name}: {e}"))
        })
        .filter(|tenant| context.tenant_id.as_deref() == Some(tenant.tenant_id()));
    let input = Input {
        context,
        now_ms: entry["context"]["nowMs"].as_u64().expect("nowMs"),
        project: entry["config"]["project"]
            .as_str()
            .or(entry["project"].as_str()),
        config: config.as_ref(),
        tenant_config: tenant.as_ref(),
        statics: object(&entry["static"]),
        overrides: object(&entry["overrides"]),
        preferences: object(&entry["preferences"]),
        assignments: object(&entry["assignments"]),
    };
    let expected = entry["expected"].as_object().expect("expected");
    assert!(!expected.is_empty(), "{name}: nothing expected");
    for (key, expected) in expected {
        let decision = evaluate(&manifest, key, &input).unwrap_or_else(|e| panic!("{name}: {e}"));
        // Absent fields are null on both sides.
        let actual = json!({
            "key": decision.key,
            "value": decision.value,
            "status": decision.status.as_str(),
            "available": decision.available,
            "reason": decision.reason.as_str(),
            "source": decision.source.as_str(),
            "revision": decision.revision,
            "tenantRevision": decision.tenant_revision,
            "ruleId": decision.rule_id,
            "variant": decision.variant,
        });
        let is_variant = entry["manifest"]["features"][key]["kind"] == "variant";
        let mut full = json!({
            "key": key,
            "revision": entry["config"]["revision"].as_u64().unwrap_or(0),
            "tenantRevision": tenant.as_ref().map(|tenant| tenant.revision()),
            "ruleId": null,
            "variant": is_variant.then(|| &expected["value"]),
        });
        for (field, value) in expected.as_object().expect("decision") {
            full[field] = value.clone();
        }
        assert_eq!(actual, full, "{name}: {key}");
    }
}

#[test]
fn decisions() {
    let data = load("decisions", &["cases"]);
    cases(&data, "cases").iter().for_each(replay);
}

#[test]
fn rollouts() {
    let data = load("rollouts", &["algorithm", "fields", "buckets", "cases"]);
    assert_eq!(data["algorithm"], ALGORITHM);
    assert!(cases(&data, "buckets").len() > 200);
    for entry in cases(&data, "buckets") {
        let fields = entry["fields"].as_array().expect("fields");
        let fields: Vec<&str> = fields.iter().map(|field| field.as_str().unwrap()).collect();
        let [project, environment, key, salt, kind, identity] = fields[..] else {
            panic!("six fields expected")
        };
        let kinds = [
            IdentityKind::SubjectId,
            IdentityKind::AnonymousId,
            IdentityKind::TenantId,
        ];
        let kind = kinds.into_iter().find(|known| known.as_str() == kind);
        let actual = bucket(project, environment, key, salt, kind.unwrap(), identity);
        assert_eq!(entry["bucket"], actual, "{fields:?}");
    }
    cases(&data, "cases").iter().for_each(replay);
}

/// Evaluates a condition with two rules, which tell false from unknown.
fn truth(attributes: &Value, condition: &Value, context: &Context) -> Option<bool> {
    let manifest = manifest(&json!({
        "schemaVersion": 1,
        "id": "m",
        "attributes": attributes,
        "features": { "probe": { "kind": "boolean", "default": false, "safeDefault": false } },
    }));
    let enabled = |condition: Value| {
        let config = json!({
            "schemaVersion": 1,
            "revision": 1,
            "project": "p",
            "environment": context.environment,
            "manifestId": "m",
            "features": {
                "probe": { "ruleAssignments": [{ "id": "r", "if": condition, "value": true }] },
            },
        });
        let config = parse_config(&manifest, &config.to_string()).expect("valid condition");
        let input = Input {
            context: context.clone(),
            project: Some("p"),
            config: Some(&config),
            ..Input::default()
        };
        evaluate(&manifest, "probe", &input).unwrap().value == true
    };
    match (
        enabled(condition.clone()),
        enabled(json!({ "not": condition })),
    ) {
        (true, false) => Some(true),
        (false, true) => Some(false),
        (false, false) => None,
        (true, true) => panic!("a condition and its negation both hold: {condition}"),
    }
}

#[test]
fn conditions() {
    let data = load("conditions", &["attributes", "cases", "builtins"]);
    for entry in cases(&data, "cases") {
        only(entry, &["condition", "attributes", "result"]);
        let context = Context {
            environment: "production".into(),
            attributes: object(&entry["attributes"]),
            ..Context::default()
        };
        let actual = truth(&data["attributes"], &entry["condition"], &context);
        assert_eq!(actual, entry["result"].as_bool(), "{entry}");
    }
    for entry in cases(&data, "builtins") {
        only(entry, &["condition", "context", "result"]);
        let context = context(&entry["context"]);
        let actual = truth(&data["attributes"], &entry["condition"], &context);
        assert_eq!(actual, entry["result"].as_bool(), "{entry}");
    }
}

fn codes(error: joinbud_features::Error) -> Vec<&'static str> {
    error
        .issues
        .iter()
        .map(|issue| issue.code.as_str())
        .collect()
}

#[test]
fn invalid_documents() {
    let data = load("invalid", &["cases", "text"]);
    for entry in cases(&data, "cases") {
        let name = &entry["name"];
        // `shape` says whether schema.json catches it, which only the TypeScript test needs.
        only(entry, &["name", "manifest", "document", "codes", "shape"]);
        let document = entry["document"].to_string();
        let base = entry.get("manifest").map(manifest);
        let error = match &base {
            None => parse_manifest(&document).map(drop),
            Some(base) if entry["document"].get("tenantId").is_some() => {
                parse_tenant_config(base, &document).map(drop)
            }
            Some(base) => parse_config(base, &document).map(drop),
        };
        let found = codes(error.expect_err(&format!("{name} was accepted")));
        let expected = cases(entry, "codes");
        assert!(!expected.is_empty(), "{name}: no codes");
        for code in expected {
            assert!(found.iter().any(|found| code == found), "{name}: {found:?}");
        }
    }
    for entry in cases(&data, "text") {
        only(entry, &["name", "json", "codes"]);
        let found = codes(parse_manifest(entry["json"].as_str().unwrap()).unwrap_err());
        let expected = cases(entry, "codes");
        if expected.is_empty() {
            // Good JSON, though not a manifest.
            for code in [IssueCode::UnsafeJson, IssueCode::DuplicateKey] {
                assert!(!found.contains(&code.as_str()), "{entry}: {found:?}");
            }
        } else {
            assert_eq!(json!(found), entry["codes"], "{entry}");
        }
    }
}
