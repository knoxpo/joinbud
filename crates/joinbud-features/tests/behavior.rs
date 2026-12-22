//! Behaviour the shared fixtures do not reach: text, limits, deep graphs and host input.
use joinbud_features::{
    Config, Context, Input, IssueCode, Manifest, Reason, Status, evaluate, parse_config,
    parse_manifest, parse_tenant_config,
};
use serde_json::{Map, Value, json};

fn definitions(attributes: Value, features: Value) -> String {
    json!({ "schemaVersion": 1, "id": "m", "attributes": attributes, "features": features })
        .to_string()
}

fn policy(features: Value) -> String {
    json!({
        "schemaVersion": 1,
        "revision": 1,
        "project": "p",
        "environment": "test",
        "manifestId": "m",
        "features": features,
    })
    .to_string()
}

fn flag() -> Value {
    json!({ "kind": "boolean", "default": false, "safeDefault": false })
}

fn setup(attributes: Value, features: Value, policies: Value) -> (Manifest, Config) {
    let manifest = parse_manifest(&definitions(attributes, features)).unwrap();
    let config = parse_config(&manifest, &policy(policies)).unwrap();
    (manifest, config)
}

fn input(config: &Config) -> Input<'_> {
    Input {
        context: Context {
            environment: "test".into(),
            ..Context::default()
        },
        project: Some("p"),
        config: Some(config),
        ..Input::default()
    }
}

fn map(value: Value) -> Map<String, Value> {
    value.as_object().cloned().unwrap()
}

/// First problem of an input after a change that makes it wrong.
fn refused<'a>(
    manifest: &Manifest,
    base: &Input<'a>,
    change: impl FnOnce(&mut Input<'a>),
) -> (String, IssueCode) {
    let mut input = base.clone();
    change(&mut input);
    let issue = evaluate(manifest, "a", &input)
        .unwrap_err()
        .issues
        .remove(0);
    (issue.path, issue.code)
}

#[test]
fn a_repeated_field_cannot_hide_a_kill_switch() {
    let manifest = parse_manifest(&definitions(json!({}), json!({ "a": flag() }))).unwrap();
    let text = policy(json!({ "a": { "killSwitch": true } }));
    assert!(parse_config(&manifest, &text).is_ok());
    for name in ["killSwitch", r"kill\u0053witch"] {
        let text = text.replace("true", &format!(r#"true,"{name}":false"#));
        let error = parse_config(&manifest, &text).unwrap_err();
        assert_eq!(error.issues[0].code, IssueCode::DuplicateKey);
    }
}

#[test]
fn text_must_be_strict_json() {
    let valid = definitions(json!({}), json!({}));
    assert!(parse_manifest(&format!(" \t\r\n{valid}\n")).is_ok());
    let field = |value: &str| format!(r#"{},"x":{value}}}"#, valid.strip_suffix('}').unwrap());
    // Good JSON fails on the unknown field instead.
    for good in [
        "-0",
        "0",
        "1.5e+3",
        "2E-2",
        "[]",
        "{ }",
        "\"\\ud83d\\ude00\"",
        "null",
    ] {
        let error = parse_manifest(&field(good)).unwrap_err();
        assert_eq!(error.issues[0].code, IssueCode::UnknownField, "{good}");
    }
    for bad in [
        "01",
        "+1",
        "-",
        "1.",
        ".5",
        "1e",
        "1e400",
        "--1",
        "\"\\ud800\"",
        "\"\\x\"",
        "\"\n\"",
        "\"",
        "tru",
        "[1,]",
        "[1 2]",
        "[",
        "{a:1}",
        "{\"a\"}",
        "{\"a\":1,}",
        "'a'",
        "// c\n1",
        "",
    ] {
        let error = parse_manifest(&field(bad)).unwrap_err();
        assert_eq!(error.issues[0].code, IssueCode::UnsafeJson, "{bad}");
    }
    assert!(parse_manifest(&format!("{valid}1")).is_err());
    for name in ["__proto__", "constructor", "prototype"] {
        let error = parse_manifest(&field(&format!(r#"{{"{name}":1}}"#))).unwrap_err();
        assert_eq!(error.issues[0].code, IssueCode::UnsafeJson, "{name}");
        assert_eq!(error.issues[0].path, "x");
    }
}

#[test]
fn hostile_nesting_and_size_are_refused() {
    for open in ["[", r#"{"a":"#] {
        let error = parse_manifest(&open.repeat(1_000_000)).unwrap_err();
        assert_eq!(error.issues[0].code, IssueCode::Limit);
    }
    let error = parse_manifest(&" ".repeat(16 * 1024 * 1024 + 1)).unwrap_err();
    assert_eq!(error.issues[0].code, IssueCode::Limit);
}

#[test]
fn limits_count_utf8_bytes_and_items() {
    let accepts = |features: Value| match parse_manifest(&definitions(json!({}), features)) {
        Ok(_) => None,
        Err(error) => Some((error.issues[0].path.clone(), error.issues[0].code)),
    };
    let text =
        |text: String| json!({ "a": { "kind": "string", "default": text, "safeDefault": "" } });
    assert_eq!(accepts(text("é".repeat(2048))), None);
    assert_eq!(
        accepts(text("é".repeat(2048) + "x")),
        Some(("features.a.default".into(), IssueCode::Limit))
    );
    let tags = |count: usize| {
        let mut feature = flag();
        feature["tags"] = (0..count).map(|i| i.to_string()).collect();
        json!({ "a": feature })
    };
    assert_eq!(accepts(tags(1000)), None);
    assert_eq!(
        accepts(tags(1001)),
        Some(("features.a.tags".into(), IssueCode::Limit))
    );
    let bytes = |default: &str| {
        json!({ "a": {
            "kind": "string", "default": default, "safeDefault": "", "schema": { "maxBytes": 3 }
        } })
    };
    assert_eq!(accepts(bytes("aé")), None);
    assert_eq!(
        accepts(bytes("éé")),
        Some(("features.a.default".into(), IssueCode::InvalidValue))
    );
}

#[test]
fn every_published_limit_is_exact() {
    let code = |text: String| parse_manifest(&text).err().map(|e| e.issues[0].code);
    let limit = Some(IssueCode::Limit);

    let features = |count: usize| {
        let features: Map<String, Value> = (0..count).map(|i| (format!("f{i}"), flag())).collect();
        definitions(json!({}), features.into())
    };
    assert_eq!(code(features(10_000)), None);
    assert_eq!(code(features(10_001)), limit);

    let named = |bytes: usize| definitions(json!({ "n".repeat(bytes): "string" }), json!({}));
    assert_eq!(code(named(4096)), None);
    assert_eq!(code(named(4097)), limit);

    let nested = |levels: usize| {
        let (mut schema, mut value) = (json!({ "type": "boolean" }), json!(true));
        for _ in 1..levels {
            schema = json!({ "type": "array", "items": schema });
            value = json!([value]);
        }
        let feature =
            json!({ "kind": "json", "schema": schema, "default": value, "safeDefault": value });
        definitions(json!({}), json!({ "a": feature }))
    };
    assert_eq!(code(nested(16)), None);
    assert_eq!(code(nested(17)), limit);

    let manifest = parse_manifest(&definitions(json!({}), json!({ "a": flag() }))).unwrap();
    let conditions = |count: usize| {
        // The group itself counts too.
        let parts = vec![json!({ "attribute": "channel", "op": "exists" }); count - 1];
        let text = policy(json!({ "a": { "eligibility": { "all": parts } } }));
        parse_config(&manifest, &text)
            .err()
            .map(|e| e.issues[0].code)
    };
    assert_eq!(conditions(256), None);
    assert_eq!(conditions(257), limit);

    // No list is too long here, only the total: two million values.
    let page = format!("[{}]", vec!["0"; 1000].join(","));
    let pages = format!("[{}]", vec![page; 1000].join(","));
    assert_eq!(code(format!("[{pages}]")), Some(IssueCode::Type));
    assert_eq!(code(format!("[{pages},{pages}]")), limit);
}

#[test]
fn links_have_inert_schemes() {
    for (link, valid) in [
        ("https://a", true),
        ("HTTP://a", true),
        ("/a", true),
        ("//a", false),
        ("javascript:1", false),
        ("a", false),
    ] {
        let mut feature = flag();
        feature["links"] = json!([link]);
        let text = definitions(json!({}), json!({ "a": feature }));
        assert_eq!(parse_manifest(&text).is_ok(), valid, "{link}");
    }
}

#[test]
fn numbers_are_the_nearest_doubles() {
    // serde_json alone reads some of these one step off, and refuses the last.
    let literals = [
        "0.30000000000000004",
        "1.0715660391465826e24",
        "9007199254740993",
        "1.7976931348623157e308",
    ];
    for literal in literals {
        let exact: f64 = literal.parse().unwrap();
        let condition = r#"{"attribute":"n","op":"eq","value":LITERAL}"#;
        let rules = format!(r#"[{{"id":"r","if":{condition},"value":true}}]"#);
        let text = policy(json!({ "a": { "ruleAssignments": 0 } }))
            .replace(":0", &format!(":{rules}"))
            .replace("LITERAL", literal);
        let attributes = json!({ "n": "number" });
        let manifest = parse_manifest(&definitions(attributes, json!({ "a": flag() }))).unwrap();
        let config = parse_config(&manifest, &text).unwrap();
        let mut input = input(&config);
        input.context.attributes.insert("n".into(), exact.into());
        let decision = evaluate(&manifest, "a", &input).unwrap();
        assert_eq!(decision.reason, Reason::Rule, "{literal}");
    }
}

#[test]
fn hosts_may_mix_integers_and_decimals() {
    let rule = json!({ "id": "r", "rollout": {
        "key": "k", "identity": "subjectId",
        "allocations": [{ "value": 1, "weightBps": 0 }, { "value": 2, "weightBps": 1 }],
    } });
    let dependent = json!({
        "kind": "boolean", "default": true, "safeDefault": false,
        "requires": [{ "feature": "n", "equals": 2 }],
    });
    let (manifest, config) = setup(
        json!({}),
        json!({ "n": { "kind": "number", "default": 0, "safeDefault": 0 }, "d": dependent }),
        json!({ "n": { "ruleAssignments": [rule] } }),
    );
    let mut input = input(&config);
    input.context.subject_id = Some("u".into());
    let decide = |input: &Input| evaluate(&manifest, "n", input).unwrap();
    assert_eq!(decide(&input).reason, Reason::Default);
    input.assignments = map(json!({ "k": 2.0 }));
    assert_eq!(decide(&input).reason, Reason::Rollout);
    assert_eq!(decide(&input).value, 2);
    // An outcome that lost its weight is no longer kept.
    input.assignments = map(json!({ "k": 1 }));
    assert_eq!(decide(&input).reason, Reason::Default);
    input.overrides = map(json!({ "n": 2.0 }));
    assert!(evaluate(&manifest, "d", &input).unwrap().available);
}

#[test]
fn the_longest_dependency_chain_is_decided_once_per_feature() {
    let chain = |length: usize| {
        let feature = |i: usize| {
            let mut feature = json!({ "kind": "boolean", "default": true, "safeDefault": false });
            if i > 0 {
                // Two ways to every feature below: without memory, 2^255 evaluations.
                let mut needs = vec![json!({ "feature": format!("f{}", i - 1), "equals": true })];
                if i > 1 {
                    needs.push(json!({ "feature": format!("f{}", i - 2), "equals": true }));
                }
                feature["requires"] = needs.into();
            }
            (format!("f{i}"), feature)
        };
        let features: Map<String, Value> = (0..length).map(feature).collect();
        parse_manifest(&definitions(json!({}), features.into()))
    };
    let manifest = chain(256).unwrap();
    let context = Context {
        environment: "test".into(),
        ..Context::default()
    };
    let input = Input {
        context,
        ..Input::default()
    };
    let decision = evaluate(&manifest, "f255", &input).unwrap();
    assert_eq!(decision.status, Status::Resolved);
    let error = chain(257).unwrap_err();
    assert_eq!(error.issues[0].code, IssueCode::Limit);
    assert_eq!(error.issues[0].path, "features.f256.requires");
}

#[test]
fn an_undefined_feature_is_an_error_decision() {
    let (manifest, config) = setup(json!({}), json!({ "a": flag() }), json!({}));
    let decision = evaluate(&manifest, "toString", &input(&config)).unwrap();
    assert_eq!(decision.status, Status::Error);
    assert_eq!(decision.reason, Reason::UnknownFeature);
    assert!(!decision.available && decision.value.is_null());
    assert_eq!(decision.revision, 1);
}

#[test]
fn wrong_input_is_refused() {
    let feature = json!({
        "kind": "boolean", "default": false, "safeDefault": false,
        "authority": { "tenant": "restrict" },
    });
    let (manifest, config) = setup(json!({}), json!({ "a": feature }), json!({}));
    let text = policy(json!({ "a": { "deny": true } }));
    let text = text.replacen('{', r#"{"tenantId":"acme","#, 1);
    let tenant = parse_tenant_config(&manifest, &text).unwrap();
    // Each kind of configuration is refused where the other is expected.
    assert!(parse_config(&manifest, &text).is_err());
    assert!(parse_tenant_config(&manifest, &policy(json!({}))).is_err());

    let base = input(&config);
    assert!(evaluate(&manifest, "a", &base).is_ok());
    let refused = |change: fn(&mut Input)| refused(&manifest, &base, change);
    let expect = |path: &str, code| (path.to_owned(), code);
    assert_eq!(
        refused(|input| input.context.environment = String::new()),
        expect("context.environment", IssueCode::MissingField)
    );
    assert_eq!(
        refused(|input| input.context.environment = "production".into()),
        expect("config.environment", IssueCode::InvalidValue)
    );
    assert_eq!(
        refused(|input| input.project = Some("other")),
        expect("config.project", IssueCode::InvalidValue)
    );
    assert_eq!(
        refused(|input| input.now_ms = 1 << 53),
        expect("nowMs", IssueCode::Range)
    );
    assert_eq!(
        refused(|input| input.context.subject_id = Some("é".repeat(2049))),
        expect("context.subjectId", IssueCode::Limit)
    );
    // Attributes are one level inside the context, so they may nest one level less.
    for (levels, valid) in [(35, true), (36, false)] {
        let mut input = base.clone();
        let nested = (0..levels).fold(json!(0), |inner, _| json!([inner]));
        input.context.attributes.insert("n".into(), nested);
        assert_eq!(evaluate(&manifest, "a", &input).is_ok(), valid, "{levels}");
    }
    assert_eq!(
        refused(|input| input.overrides = map(json!({ "a": 1 }))),
        expect("overrides.a", IssueCode::InvalidValue)
    );
    assert_eq!(
        refused(|input| input.statics = map(json!({ "b": true }))),
        expect("statics.b", IssueCode::UnknownFeature)
    );
    assert_eq!(
        refused(|input| {
            input.config = None;
            input.context.environment = "production".into();
            input.overrides = map(json!({ "a": true }));
        }),
        expect("overrides", IssueCode::Authority)
    );
    // Another tenant's denial neither applies nor goes unnoticed.
    for id in [None, Some("other")] {
        assert_eq!(
            self::refused(&manifest, &base, |input| {
                input.tenant_config = Some(&tenant);
                input.context.tenant_id = id.map(Into::into);
            }),
            expect("tenantConfig.tenantId", IssueCode::InvalidValue)
        );
    }
    let mut input = base.clone();
    input.tenant_config = Some(&tenant);
    input.context.tenant_id = Some("acme".into());
    let decision = evaluate(&manifest, "a", &input).unwrap();
    assert_eq!(decision.reason, Reason::TenantDenied);

    // Same identifier, other definitions.
    let other = parse_manifest(&definitions(json!({}), json!({ "b": flag() }))).unwrap();
    assert_eq!(
        self::refused(&other, &base, |_| {}),
        expect("config.manifestId", IssueCode::InvalidValue)
    );
}

#[test]
fn structured_values_need_every_required_field() {
    let accepts = |value: Value| {
        let feature = json!({
            "kind": "json",
            "schema": {
                "type": "object",
                "properties": { "a": { "type": "number" }, "b": { "type": "number" } },
                "optional": ["b"],
            },
            "default": value,
            "safeDefault": { "a": 0 },
        });
        parse_manifest(&definitions(json!({}), json!({ "x": feature }))).is_ok()
    };
    assert!(accepts(json!({ "a": 1 })));
    assert!(accepts(json!({ "a": 1, "b": 1 })));
    assert!(!accepts(json!({ "b": 1 })));
    assert!(!accepts(json!({ "a": 1, "c": 1 })));
}

#[test]
fn labs_limit_which_variants_a_user_may_choose() {
    let feature = json!({
        "kind": "variant",
        "variants": ["off", "new", "other"],
        "default": "other",
        "safeDefault": "off",
        "authority": { "user": "eligible-preference" },
        "labs": { "label": "L", "optInVariant": "new", "optOutVariant": "off" },
    });
    let (manifest, config) = setup(json!({}), json!({ "a": feature }), json!({}));
    let mut input = input(&config);
    for (choice, reason) in [
        ("new", Reason::Preference),
        ("off", Reason::Preference),
        ("other", Reason::Default),
    ] {
        input.preferences = map(json!({ "a": choice }));
        let decision = evaluate(&manifest, "a", &input).unwrap();
        assert_eq!(decision.reason, reason, "{choice}");
    }
}
