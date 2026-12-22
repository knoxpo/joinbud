# joinbud-features

Evaluates JoinBud feature flags in Rust, with the decisions of [`@joinbud/features`](../../packages/features). Not published.

```rust
use joinbud_features::{Context, Input, Reason, evaluate, parse_config, parse_manifest};

fn main() -> Result<(), joinbud_features::Error> {
    let manifest = parse_manifest(
        r#"{
            "schemaVersion": 1,
            "id": "shop-1",
            "attributes": { "plan": "string" },
            "features": {
                "app.export": { "kind": "boolean", "default": false, "safeDefault": false }
            }
        }"#,
    )?;
    let config = parse_config(
        &manifest,
        r#"{
            "schemaVersion": 1,
            "revision": 7,
            "project": "shop",
            "environment": "production",
            "manifestId": "shop-1",
            "features": {
                "app.export": {
                    "ruleAssignments": [
                        {
                            "id": "pro",
                            "if": { "attribute": "plan", "op": "eq", "value": "pro" },
                            "value": true
                        }
                    ]
                }
            }
        }"#,
    )?;

    let mut context = Context {
        environment: "production".into(),
        subject_id: Some("u-1".into()),
        ..Context::default()
    };
    context.attributes.insert("plan".into(), "pro".into());
    let input = Input {
        context,
        now_ms: 1_767_225_600_000,
        project: Some("shop"),
        config: Some(&config),
        ..Input::default()
    };

    let decision = evaluate(&manifest, "app.export", &input)?;
    assert!(decision.available && decision.value == true);
    assert_eq!(decision.reason, Reason::Rule);
    assert_eq!(decision.rule_id.as_deref(), Some("pro"));
    Ok(())
}
```

- Check `available` before activating anything. An unavailable feature has its `safeDefault`.
- Set `project` even while its configuration has not arrived. Features that must wait for it are then unavailable instead of using their default.
- A context with a tenant needs that tenant's configuration too. Use an empty one when the tenant has no choices.
- `evaluate` fails when the input is wrong, for example for an override in production or a configuration of another project.
- `bucket` gives the rollout position of an identity, for analysis elsewhere.

Limits:

- It evaluates and nothing more. It has no clock, network, subscriptions, stored state, traces or Labs. Those are in the TypeScript package.
- It does not remember revisions. Before replacing a configuration, compare `revision()` with the last one you accepted, for the project and for every tenant, and refuse a smaller or equal one.
- Every call checks its input again, and evaluates prerequisites and the exclusion group again.
- The issues listed for an invalid document can differ from TypeScript when it has several problems. A problem of the JSON text itself, or nesting beyond the limit, is reported alone, at the root.
- A rollout is not an access control. Authorize on the server.

Behavior is defined by [the specification](../../spec/features/v1/semantics.md). `cargo test -p joinbud-features` replays its [fixtures](../../spec/features/v1/conformance).

Licensed under either of MIT or Apache-2.0 at your option.
