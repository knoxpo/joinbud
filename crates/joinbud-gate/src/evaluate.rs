use crate::bucket::{IdentityKind, bucket};
use crate::conditions::holds;
use crate::document::{Config, Document, Graph, Manifest, TenantConfig, accepts, lists};
use crate::json::{Check, Error, ITEMS, IssueCode, MAX_INTEGER, codes, equal, join, number};
use serde_json::{Map, Value};
use std::borrow::Cow;
use std::collections::HashMap;

/// Identity and attributes a decision is made for. The host vouches for them.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Context {
    /// Stable opaque identifier of the signed-in user.
    pub subject_id: Option<String>,
    /// Stable identifier the application issued to an anonymous visitor.
    pub anonymous_id: Option<String>,
    /// Tenant the user acts in.
    pub tenant_id: Option<String>,
    /// Deployment environment, such as `production`. Required.
    pub environment: String,
    /// Release channel, such as `beta`.
    pub channel: Option<String>,
    /// Capabilities of the running client. A condition tells an absent list from an empty one.
    pub capabilities: Option<Vec<String>>,
    /// Attributes declared by the manifest. Undeclared ones are ignored.
    pub attributes: Map<String, Value>,
}

impl Context {
    /// Reads a condition attribute. Host attributes cannot shadow the built-in ones.
    fn read(&self, name: &str) -> Option<Cow<'_, Value>> {
        let text = |field: &Option<String>| {
            let text = field.clone().filter(|text| !text.is_empty())?;
            Some(Cow::Owned(Value::String(text)))
        };
        match name {
            "subjectId" => text(&self.subject_id),
            "anonymousId" => text(&self.anonymous_id),
            "tenantId" => text(&self.tenant_id),
            "channel" => text(&self.channel),
            "environment" => Some(Cow::Owned(self.environment.clone().into())),
            "capabilities" => self
                .capabilities
                .clone()
                .map(|list| Cow::Owned(list.into())),
            _ => self.attributes.get(name).map(Cow::Borrowed),
        }
    }

    /// Whether a condition is known to hold, with the segments of a configuration.
    fn holds(&self, condition: &Value, config: Option<&Document>) -> bool {
        self.truth(condition, config) == Some(true)
    }

    fn truth(&self, condition: &Value, config: Option<&Document>) -> Option<bool> {
        holds(condition, &|name| self.read(name), &|name| {
            let config = config?;
            let segment = config.data["segments"].get(name)?;
            if let Some(condition) = segment.get("if") {
                return self.truth(condition, Some(config));
            }
            let identity = self.read(segment["identity"].as_str()?)?;
            Some(config.members.get(name)?.contains(identity.as_str()?))
        })
    }

    /// Whether the client has every capability of a list. An absent list needs none.
    fn capable(&self, needed: &Value) -> bool {
        needed.as_array().into_iter().flatten().all(|name| {
            let list = self.capabilities.iter().flatten();
            list.into_iter().any(|known| name == known)
        })
    }
}

/// Everything besides the definitions that a decision depends on.
#[derive(Clone, Debug, Default)]
pub struct Input<'a> {
    /// Identity and attributes.
    pub context: Context,
    /// Evaluation time in Unix milliseconds. This crate never reads a clock.
    pub now_ms: u64,
    /// Project whose configuration decides. Set it before the configuration has arrived too, so
    /// that features which must wait for it do. Without it only definitions and choices count.
    pub project: Option<&'a str>,
    /// Project configuration in effect.
    pub config: Option<&'a Config>,
    /// Configuration in effect for the context's tenant.
    pub tenant_config: Option<&'a TenantConfig>,
    /// Values fixed by the build, by feature key. They outrank every assignment, not a denial.
    pub statics: Map<String, Value>,
    /// Values forced during development, by feature key.
    pub overrides: Map<String, Value>,
    /// Stored user preferences by feature key. Those not permitted are ignored.
    pub preferences: Map<String, Value>,
    /// Stored rollout assignments by rollout key.
    pub assignments: Map<String, Value>,
}

codes! {
    /// Whether a decision can be acted on.
    pub enum Status {
        /// The feature is available with the assigned value.
        Resolved = "resolved",
        /// The feature is available with its safe default, because the client lacks a capability.
        Fallback = "fallback",
        /// The feature may not be used.
        Unavailable = "unavailable",
        /// The feature is not defined.
        Error = "error",
    }
}

codes! {
    /// Why a decision has its value.
    pub enum Reason {
        /// Nothing else supplied a value.
        Default = "default",
        /// The build fixed the value.
        Static = "static",
        /// A development override.
        Override = "override",
        /// Server policy enforced the value.
        Enforced = "enforced",
        /// The configuration assigns the value for the environment.
        Environment = "environment",
        /// The tenant assigned the value.
        Tenant = "tenant",
        /// The user chose the value.
        Preference = "preference",
        /// A rule matched.
        Rule = "rule",
        /// The rollout of a matching rule selected the identity.
        Rollout = "rollout",
        /// The client lacks a capability of the assigned variant.
        IncompatibleVariant = "incompatible-variant",
        /// Configuration the feature waits for has not arrived.
        NotReady = "not-ready",
        /// The configuration has expired.
        Expired = "expired",
        /// A kill switch is active.
        KillSwitch = "kill-switch",
        /// The time is outside the feature's window.
        OutsideWindow = "outside-window",
        /// Eligibility is not known to hold.
        NotEligible = "not-eligible",
        /// The entitlement is not known to hold.
        NotEntitled = "not-entitled",
        /// The tenant denies the feature.
        TenantDenied = "tenant-denied",
        /// The client lacks a capability of the feature.
        IncompatibleClient = "incompatible-client",
        /// A required feature is unavailable or has another value.
        Prerequisite = "prerequisite",
        /// Another member of the exclusion group won.
        Conflict = "conflict",
        /// The feature is not defined.
        UnknownFeature = "unknown-feature",
    }
}

codes! {
    /// Who determined a decision.
    pub enum Source {
        /// The definition.
        Definition = "definition",
        /// The build.
        Build = "build",
        /// The host application.
        Host = "host",
        /// Project configuration.
        Policy = "policy",
        /// Tenant configuration.
        Tenant = "tenant",
        /// The user.
        User = "user",
    }
}

/// Result of evaluating one feature.
#[derive(Clone, Debug, PartialEq)]
pub struct Decision {
    /// Feature key.
    pub key: String,
    /// Assigned value, or the safe default while unavailable. Null for an undefined feature.
    pub value: Value,
    /// `Resolved` and `Fallback` are available. `Unavailable` and `Error` are not.
    pub status: Status,
    /// Whether the feature may be used. Check it before activating anything.
    pub available: bool,
    /// Why the feature has this value.
    pub reason: Reason,
    /// Who determined the value.
    pub source: Source,
    /// Project configuration revision in effect. 0 before the first one.
    pub revision: u64,
    /// Tenant configuration revision in effect, when there is one.
    pub tenant_revision: Option<u64>,
    /// Rule that assigned the value.
    pub rule_id: Option<String>,
    /// Selected variant, for variant features.
    pub variant: Option<String>,
}

impl Decision {
    /// The decision in the JSON form of the TypeScript package.
    pub fn to_json(&self) -> Value {
        let mut fields = Map::new();
        let mut put = |name: &str, value: Value| fields.insert(name.into(), value);
        put("key", self.key.as_str().into());
        put("value", self.value.clone());
        put("status", self.status.as_str().into());
        put("available", self.available.into());
        put("reason", self.reason.as_str().into());
        put("source", self.source.as_str().into());
        put("revision", self.revision.into());
        if let Some(revision) = self.tenant_revision {
            put("tenantRevision", revision.into());
        }
        if let Some(rule) = &self.rule_id {
            put("ruleId", rule.as_str().into());
        }
        if let Some(variant) = &self.variant {
            put("variant", variant.as_str().into());
        }
        Value::Object(fields)
    }
}

/// A decision without its envelope.
#[derive(Clone, Copy)]
struct Outcome<'a> {
    value: &'a Value,
    status: Status,
    reason: Reason,
    source: Source,
    rule_id: Option<&'a str>,
}

fn resolved(value: &Value, reason: Reason, source: Source) -> Outcome<'_> {
    Outcome {
        value,
        status: Status::Resolved,
        reason,
        source,
        rule_id: None,
    }
}

fn denied(definition: &Value, reason: Reason, source: Source) -> Outcome<'_> {
    Outcome {
        status: Status::Unavailable,
        ..resolved(&definition["safeDefault"], reason, source)
    }
}

/// Decides one feature. The same arguments always give the same decision.
///
/// A key the manifest does not define gives a decision with [`Status::Error`].
///
/// # Errors
/// Every problem of the input: a missing environment, an exceeded limit, a static value or
/// override the feature does not accept, overrides outside the environments `development`,
/// `local` and `test`, or configuration for another manifest, project, environment or tenant.
pub fn evaluate(manifest: &Manifest, key: &str, input: &Input<'_>) -> Result<Decision, Error> {
    check_input(manifest, input)?;
    Ok(Run::new(manifest, input).decision(key))
}

/// Evaluates every feature, and checks the input once for all of them.
pub(crate) fn evaluate_all(manifest: &Manifest, input: &Input<'_>) -> Result<Vec<Decision>, Error> {
    check_input(manifest, input)?;
    let mut run = Run::new(manifest, input);
    Ok(manifest.keys().map(|key| run.decision(key)).collect())
}

fn check_input(manifest: &Manifest, input: &Input<'_>) -> Result<(), Error> {
    let mut check = Check::default();
    let context = &input.context;
    if context.environment.is_empty() {
        check.report("context.environment", IssueCode::MissingField);
    }
    check.text(&context.environment, "context.environment");
    for (name, text) in [
        ("subjectId", &context.subject_id),
        ("anonymousId", &context.anonymous_id),
        ("tenantId", &context.tenant_id),
        ("channel", &context.channel),
    ] {
        check.text(text.as_deref().unwrap_or_default(), &join("context", name));
    }
    let capabilities = context.capabilities.as_deref().unwrap_or_default();
    if capabilities.len() > ITEMS {
        check.report("context.capabilities", IssueCode::Limit);
    }
    for name in capabilities {
        check.text(name, "context.capabilities");
    }
    if input.now_ms as f64 > MAX_INTEGER {
        check.report("nowMs", IssueCode::Range);
    }
    for (path, values, depth) in [
        ("context.attributes", &context.attributes, 1),
        ("statics", &input.statics, 0),
        ("overrides", &input.overrides, 0),
        ("preferences", &input.preferences, 0),
        ("assignments", &input.assignments, 0),
    ] {
        check.fields(values, &mut path.into(), depth);
    }
    let environment = context.environment.as_str();
    if !input.overrides.is_empty() && !matches!(environment, "development" | "local" | "test") {
        check.report("overrides", IssueCode::Authority);
    }
    for (path, values) in [("statics", &input.statics), ("overrides", &input.overrides)] {
        for (key, value) in values {
            match manifest.0.index.get(key) {
                None => check.report(join(path, key), IssueCode::UnknownFeature),
                Some(&i) if !accepts(&manifest.0.definitions[i], value) => {
                    check.report(join(path, key), IssueCode::InvalidValue);
                }
                Some(_) => {}
            }
        }
    }
    let documents = [
        ("config", input.config.map(|config| &config.0)),
        ("tenantConfig", input.tenant_config.map(|config| &config.0)),
    ];
    for (path, document) in documents {
        let Some(document) = document else { continue };
        for (name, matches) in [
            ("manifestId", document.manifest == *manifest),
            ("project", input.project == Some(document.text("project"))),
            ("environment", environment == document.text("environment")),
        ] {
            if !matches {
                check.report(join(path, name), IssueCode::InvalidValue);
            }
        }
    }
    if let Some(tenant) = input.tenant_config
        && context.tenant_id.as_deref() != Some(tenant.tenant_id())
    {
        check.report("tenantConfig.tenantId", IssueCode::InvalidValue);
    }
    check.finish()
}

/// Whether a window contains the time. An absent window always does.
fn inside(window: Option<&Value>, now: f64) -> bool {
    let bound = |name| window.and_then(|window| window.get(name)).and_then(number);
    bound("startMs").is_none_or(|start| now >= start) && bound("endMs").is_none_or(|end| now < end)
}

/// One evaluation. Outcomes are kept, so that shared prerequisites are decided once.
struct Run<'a> {
    graph: &'a Graph,
    input: &'a Input<'a>,
    memo: HashMap<usize, Outcome<'a>>,
}

impl<'a> Run<'a> {
    fn new(manifest: &'a Manifest, input: &'a Input<'a>) -> Self {
        let memo = HashMap::new();
        let graph = &*manifest.0;
        Self { graph, input, memo }
    }

    fn decision(&mut self, key: &str) -> Decision {
        let found = self.graph.index.get(key).copied();
        let outcome = found.map_or(
            Outcome {
                status: Status::Error,
                ..resolved(&Value::Null, Reason::UnknownFeature, Source::Definition)
            },
            |i| self.decide(i),
        );
        let is_variant = found.is_some_and(|i| self.graph.definitions[i]["kind"] == "variant");
        Decision {
            key: key.into(),
            value: outcome.value.clone(),
            status: outcome.status,
            available: matches!(outcome.status, Status::Resolved | Status::Fallback),
            reason: outcome.reason,
            source: outcome.source,
            revision: self.input.config.map_or(0, Config::revision),
            tenant_revision: self.input.tenant_config.map(TenantConfig::revision),
            rule_id: outcome.rule_id.map(Into::into),
            variant: outcome
                .value
                .as_str()
                .filter(|_| is_variant)
                .map(Into::into),
        }
    }

    /// Decides a feature, together with the other members of its exclusion group. The graph check
    /// proved that this recursion ends, and bounded its depth.
    fn decide(&mut self, i: usize) -> Outcome<'a> {
        if let Some(known) = self.memo.get(&i) {
            return *known;
        }
        let graph = self.graph;
        let Some(group) = graph.group_of[i] else {
            let outcome = self.candidate(i);
            self.memo.insert(i, outcome);
            return outcome;
        };
        let mut won = false;
        for &member in &graph.groups[group] {
            let definition = &graph.definitions[member];
            let mut outcome = self.candidate(member);
            let active = outcome.status != Status::Unavailable
                && match outcome.value {
                    Value::String(name) => lists(definition["group"].get("activeVariants"), name),
                    value => value == true,
                };
            if active && won {
                outcome = denied(definition, Reason::Conflict, Source::Definition);
            }
            won |= active;
            self.memo.insert(member, outcome);
        }
        self.memo[&i]
    }

    /// Steps 1 to 10 of the specification.
    fn candidate(&mut self, i: usize) -> Outcome<'a> {
        let graph = self.graph;
        let definition = &graph.definitions[i];
        let context = &self.input.context;
        if let Some((reason, source)) = self.denial(i) {
            return denied(definition, reason, source);
        }
        if !context.capable(&definition["requiredCapabilities"]) {
            return denied(definition, Reason::IncompatibleClient, Source::Definition);
        }
        let mut outcome = self.assigned(i);
        if let Value::String(name) = outcome.value
            && definition["kind"] == "variant"
            && !context.capable(&definition["variantMetadata"][name]["requiredCapabilities"])
        {
            outcome = Outcome {
                status: Status::Fallback,
                ..resolved(
                    &definition["safeDefault"],
                    Reason::IncompatibleVariant,
                    Source::Definition,
                )
            };
        }
        for (n, &target) in graph.requires[i].iter().enumerate() {
            let met = self.decide(target);
            if met.status == Status::Unavailable
                || !equal(met.value, &definition["requires"][n]["equals"])
            {
                return denied(definition, Reason::Prerequisite, Source::Definition);
            }
        }
        outcome
    }

    /// Steps 1 to 7.
    fn denial(&self, i: usize) -> Option<(Reason, Source)> {
        let input = self.input;
        let context = &input.context;
        let now = input.now_ms as f64;
        let config: Option<&Document> = input.config.map(|config| &config.0);
        let tenant: Option<&Document> = input.tenant_config.map(|config| &config.0);
        let definition = &self.graph.definitions[i];
        let key = &self.graph.keys[i];
        input.project?;
        let authority = &definition["authority"];
        let follows_tenant = authority.get("tenant").is_some();
        let has_tenant = context.tenant_id.as_ref().is_some_and(|id| !id.is_empty());
        if config.is_none() || (follows_tenant && has_tenant && tenant.is_none()) {
            let waits = match definition["bootstrap"].as_str() {
                Some(bootstrap) => bootstrap == "unavailable",
                None => authority.get("server").is_some(),
            };
            if waits {
                return Some((Reason::NotReady, Source::Definition));
            }
        }
        if definition["onExpired"] != "last-known-good" {
            if config.is_some_and(|config| config.expired(now)) {
                return Some((Reason::Expired, Source::Policy));
            }
            if follows_tenant && tenant.is_some_and(|tenant| tenant.expired(now)) {
                return Some((Reason::Expired, Source::Tenant));
            }
        }
        if let Some(policy) = config.and_then(|config| config.policy(key)) {
            let lapsed = policy
                .get("killSwitchUntilMs")
                .and_then(number)
                .is_some_and(|until| now >= until);
            let fails = |name| {
                policy
                    .get(name)
                    .is_some_and(|part| !context.holds(part, config))
            };
            let reason = if policy["killSwitch"] == true && !lapsed {
                Some(Reason::KillSwitch)
            } else if !inside(policy.get("window"), now) {
                Some(Reason::OutsideWindow)
            } else if fails("eligibility") {
                Some(Reason::NotEligible)
            } else if fails("entitlement") {
                Some(Reason::NotEntitled)
            } else {
                None
            };
            if let Some(reason) = reason {
                return Some((reason, Source::Policy));
            }
        }
        tenant
            .and_then(|tenant| tenant.policy(key))
            .is_some_and(|local| local["deny"] == true)
            .then_some((Reason::TenantDenied, Source::Tenant))
    }

    /// The first source that supplies a value.
    fn assigned(&self, i: usize) -> Outcome<'a> {
        let input = self.input;
        let definition = &self.graph.definitions[i];
        let key = &self.graph.keys[i];
        let policy = input.config.and_then(|config| config.0.policy(key));
        let local = input.tenant_config.and_then(|config| config.0.policy(key));
        let field = |policy: Option<&'a Value>, name| policy.and_then(|policy| policy.get(name));
        let fixed = [
            (input.statics.get(key), Reason::Static, Source::Build),
            (input.overrides.get(key), Reason::Override, Source::Host),
            (field(policy, "enforce"), Reason::Enforced, Source::Policy),
            (field(policy, "assign"), Reason::Environment, Source::Policy),
            (field(local, "assign"), Reason::Tenant, Source::Tenant),
            (
                input
                    .preferences
                    .get(key)
                    .filter(|value| permitted(definition, value, &input.context)),
                Reason::Preference,
                Source::User,
            ),
        ];
        for (value, reason, source) in fixed {
            if let Some(value) = value {
                return resolved(value, reason, source);
            }
        }
        let rules = field(policy, "ruleAssignments").and_then(Value::as_array);
        rules
            .into_iter()
            .flatten()
            .find_map(|rule| self.rule(rule))
            .unwrap_or_else(|| {
                resolved(&definition["default"], Reason::Default, Source::Definition)
            })
    }

    fn rule(&self, rule: &'a Value) -> Option<Outcome<'a>> {
        let context = &self.input.context;
        let config = self.input.config.map(|config| &config.0);
        if !inside(rule.get("window"), self.input.now_ms as f64)
            || rule
                .get("if")
                .is_some_and(|test| !context.holds(test, config))
        {
            return None;
        }
        let (value, reason) = match rule.get("rollout") {
            Some(rollout) => (self.rollout(rollout)?, Reason::Rollout),
            None => (rule.get("value")?, Reason::Rule),
        };
        Some(Outcome {
            rule_id: rule["id"].as_str(),
            ..resolved(value, reason, Source::Policy)
        })
    }

    /// Value a rollout assigns to the identity, if any.
    fn rollout(&self, rollout: &'a Value) -> Option<&'a Value> {
        let context = &self.input.context;
        let config = &self.input.config?.0;
        let (kind, identity) = match rollout["identity"].as_str()? {
            "subjectId" => (IdentityKind::SubjectId, &context.subject_id),
            "anonymousId" => (IdentityKind::AnonymousId, &context.anonymous_id),
            _ => (IdentityKind::TenantId, &context.tenant_id),
        };
        let identity = identity
            .as_deref()
            .filter(|identity| !identity.is_empty())?;
        let position = |key: &str, salt: &str| {
            let (project, environment) = (config.text("project"), config.text("environment"));
            f64::from(bucket(project, environment, key, salt, kind, identity))
        };
        if let Some(holdout) = rollout.get("holdout")
            && position(holdout["key"].as_str()?, "") < number(&holdout["percentageBps"])?
        {
            return None;
        }
        let options: Vec<(&Value, f64)> = match rollout["allocations"].as_array() {
            Some(list) => list
                .iter()
                .filter_map(|option| Some((option.get("value")?, number(&option["weightBps"])?)))
                .collect(),
            None => vec![(rollout.get("value")?, number(&rollout["percentageBps"])?)],
        };
        let key = rollout["key"].as_str()?;
        // A stored assignment survives weight changes, but not removal of its value.
        if let Some(sticky) = self.input.assignments.get(key)
            && let Some((value, _)) = options
                .iter()
                .find(|(value, weight)| *weight > 0.0 && equal(value, sticky))
        {
            return Some(value);
        }
        let at = position(key, rollout["salt"].as_str().unwrap_or_default());
        let mut end = 0.0;
        options.into_iter().find_map(|(value, weight)| {
            end += weight;
            (at < end).then_some(value)
        })
    }
}

/// Whether a stored preference counts for this feature and context.
fn permitted(definition: &Value, value: &Value, context: &Context) -> bool {
    let labs = &definition["labs"];
    definition["authority"].get("user").is_some()
        && labs["graduated"] != true
        && (labs.get("channels").is_none()
            || lists(
                labs.get("channels"),
                context.channel.as_deref().unwrap_or_default(),
            ))
        && labs
            .get("eligibility")
            .is_none_or(|condition| context.holds(condition, None))
        && accepts(definition, value)
        && (!labs.is_object()
            || definition["kind"] != "variant"
            || labs.get("optInVariant") == Some(value)
            || labs.get("optOutVariant") == Some(value))
}
