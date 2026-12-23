use crate::conditions::segments_in;
use crate::document::{Config, Manifest, TenantConfig, read_context};
use crate::evaluate::{Decision, Input, evaluate_all};
use crate::json::{Error, by_units, equal, number};
use serde_json::{Map, Value, json};
use std::collections::{BTreeSet, HashMap, HashSet};

/// Values of a rollout with their shares in basis points.
fn shares(rollout: &Value) -> Vec<(&Value, f64)> {
    match rollout["allocations"].as_array() {
        Some(list) => list
            .iter()
            .map(|option| {
                (
                    &option["value"],
                    number(&option["weightBps"]).unwrap_or(0.0),
                )
            })
            .collect(),
        None => vec![(
            &rollout["value"],
            number(&rollout["percentageBps"]).unwrap_or(0.0),
        )],
    }
}

/// How a changed rollout moves people who already have an assignment.
fn effect_of(before: &Value, after: &Value) -> Option<&'static str> {
    let salt = |rollout: &Value| rollout["salt"].as_str().unwrap_or_default().to_owned();
    if before["key"] != after["key"]
        || before["identity"] != after["identity"]
        || salt(before) != salt(after)
    {
        return Some("reassigns");
    }
    let (old, new) = (shares(before), shares(after));
    // Shares are laid end to end. Whoever is at a place keeps the value only if it is there still.
    fn at<'a>(options: &[(&'a Value, f64)], place: f64) -> Option<&'a Value> {
        let mut end = 0.0;
        options.iter().find_map(|(value, weight)| {
            end += weight;
            (place < end).then_some(*value)
        })
    }
    let mut effect = None;
    for options in [&old, &new] {
        let mut start = 0.0;
        for weight in std::iter::once(0.0).chain(options.iter().map(|option| option.1)) {
            start += weight;
            let Some(had) = at(&old, start) else { continue };
            match at(&new, start) {
                None => effect = Some("shrinks"),
                Some(has) if !equal(had, has) => return Some("moves"),
                Some(_) => {}
            }
        }
    }
    if effect.is_some() {
        return effect;
    }
    let share = |rollout: &Value| number(&rollout["holdout"]["percentageBps"]).unwrap_or(0.0);
    let (held, holds) = (share(before), share(after));
    let renamed = before["holdout"]["key"] != after["holdout"]["key"];
    ((holds > 0.0 && renamed) || holds > held).then_some("shrinks")
}

fn rules(policy: Option<&Value>) -> &[Value] {
    policy
        .and_then(|policy| policy["ruleAssignments"].as_array())
        .map_or(&[], Vec::as_slice)
}

fn rollout_warnings(before: Option<&Value>, after: Option<&Value>) -> Vec<Value> {
    let warning =
        |rule: &Value, effect: &str| Some(json!({ "ruleId": rule["id"], "effect": effect }));
    rules(before)
        .iter()
        .filter_map(|old| {
            let rollout = old.get("rollout")?;
            let after = rules(after);
            let rule = after
                .iter()
                .find(|rule| rule["id"] == old["id"])
                .or_else(|| {
                    after.iter().find(|rule| {
                        let other = rule.get("rollout");
                        other.is_some_and(|other| other["key"] == rollout["key"])
                    })
                });
            match rule.map(|rule| (rule, rule.get("rollout"))) {
                None => warning(old, "shrinks"),
                Some((rule, None)) => warning(rule, "moves"),
                Some((rule, Some(new))) => {
                    effect_of(rollout, new).and_then(|effect| warning(rule, effect))
                }
            }
        })
        .collect()
}

/// Compares two sets of policies, given by feature key.
///
/// Gives one entry for each feature whose policy differs, sorted by key, in the JSON form of the
/// TypeScript package: `feature`, `before`, `after`, and `warnings` about rollouts whose change
/// affects people who already have an assignment.
pub fn diff_policies(before: &Map<String, Value>, after: &Map<String, Value>) -> Vec<Value> {
    let mut keys: Vec<&String> = before.keys().chain(after.keys()).collect();
    keys.sort_by(|a, b| by_units(a, b));
    keys.dedup();
    keys.into_iter()
        .filter_map(|feature| {
            let (old, new) = (before.get(feature), after.get(feature));
            if let (Some(old), Some(new)) = (old, new)
                && equal(old, new)
            {
                return None;
            }
            let mut change = Map::new();
            change.insert("feature".into(), feature.as_str().into());
            for (name, policy) in [("before", old), ("after", new)] {
                if let Some(policy) = policy {
                    change.insert(name.into(), policy.clone());
                }
            }
            change.insert("warnings".into(), rollout_warnings(old, new).into());
            Some(change.into())
        })
        .collect()
}

/// Names of the segments that policies use directly, or through other segments.
pub fn used_segments<'a>(
    segments: &'a Map<String, Value>,
    policies: impl IntoIterator<Item = &'a Value>,
) -> BTreeSet<&'a str> {
    let mut open = Vec::new();
    for policy in policies {
        for name in ["eligibility", "entitlement"] {
            segments_in(&policy[name], &mut open);
        }
        for rule in rules(Some(policy)) {
            segments_in(&rule["if"], &mut open);
        }
    }
    let mut used = BTreeSet::new();
    while let Some(name) = open.pop() {
        if used.insert(name)
            && let Some(segment) = segments.get(name)
        {
            segments_in(&segment["if"], &mut open);
        }
    }
    used
}

/// Compares two sets of segments, given by name.
///
/// Gives one entry for each segment that differs, sorted by name, in the JSON form of the
/// TypeScript package: `segment`, `before`, `after`, `added` and `removed`. Lists are counted, so
/// that the result names nobody.
pub fn diff_segments(before: &Map<String, Value>, after: &Map<String, Value>) -> Vec<Value> {
    fn members<'a>(map: &'a Map<String, Value>, name: &str) -> HashSet<&'a str> {
        let list = map.get(name).and_then(|one| one["members"].as_array());
        list.into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect()
    }
    let summary = |map: &Map<String, Value>, name: &str| {
        let segment = map.get(name)?;
        let Some(list) = segment["members"].as_array() else {
            return Some(segment.clone());
        };
        let fields = segment.as_object()?.iter();
        let kept = fields.filter(|(name, _)| *name != "members");
        let mut brief: Map<String, Value> = kept.map(|(k, v)| (k.clone(), v.clone())).collect();
        brief.insert("size".into(), list.len().into());
        Some(brief.into())
    };
    let mut names: Vec<&String> = before.keys().chain(after.keys()).collect();
    names.sort_by(|a, b| by_units(a, b));
    names.dedup();
    let changes = names.into_iter().filter_map(|name| {
        let (had, has) = (members(before, name), members(after, name));
        let (added, removed) = (has.difference(&had).count(), had.difference(&has).count());
        let (old, new) = (summary(before, name), summary(after, name));
        if let (Some(old), Some(new)) = (&old, &new)
            && equal(old, new)
            && added + removed == 0
        {
            return None;
        }
        let mut change = Map::new();
        change.insert("segment".into(), name.as_str().into());
        for (field, segment) in [("before", old), ("after", new)] {
            if let Some(segment) = segment {
                change.insert(field.into(), segment);
            }
        }
        for (field, count) in [("added", added), ("removed", removed)] {
            if count > 0 {
                change.insert(field.into(), count.into());
            }
        }
        Some(change.into())
    });
    changes.collect()
}

/// Configuration to evaluate with.
#[derive(Clone, Debug, Default)]
pub struct Candidate {
    /// Project configuration. Without one, none has arrived yet.
    pub config: Option<Config>,
    /// Configuration by tenant.
    pub tenants: HashMap<String, TenantConfig>,
}

/// Evaluates every feature for contexts in JSON form with two configurations.
///
/// Gives the decisions whose value or availability differs: `context` is the position in the
/// input, `before` and `after` are decisions.
///
/// # Errors
/// The problems of the first invalid context, or of a configuration that does not belong to it.
pub fn simulate(
    manifest: &Manifest,
    project: &str,
    contexts: &[Value],
    before: &Candidate,
    after: &Candidate,
) -> Result<Vec<Value>, Error> {
    let mut changes = Vec::new();
    for (i, data) in contexts.iter().enumerate() {
        let (context, now_ms) = read_context(data)?;
        let input = |candidate: &'_ Candidate| -> Result<Vec<Decision>, Error> {
            let tenant = context.tenant_id.as_ref();
            let input = Input {
                context: context.clone(),
                now_ms,
                project: Some(project),
                config: candidate.config.as_ref(),
                tenant_config: tenant.and_then(|id| candidate.tenants.get(id)),
                ..Input::default()
            };
            evaluate_all(manifest, &input)
        };
        for (was, is) in input(before)?.into_iter().zip(input(after)?) {
            if was.available != is.available || !equal(&was.value, &is.value) {
                changes.push(json!({
                    "context": i,
                    "feature": was.key,
                    "before": was.to_json(),
                    "after": is.to_json(),
                }));
            }
        }
    }
    Ok(changes)
}
