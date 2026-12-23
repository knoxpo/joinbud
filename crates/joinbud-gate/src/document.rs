use crate::conditions::{BUILT_IN, DEPTH, Found, Known, Size, check_condition};
use crate::evaluate::Context;
use crate::json::{
    Check, Error, ITEMS, IssueCode, MAX_INTEGER, STRING_BYTES, VALUE_DEPTH, integer, join, limited,
    number, parse, unsafe_key,
};
use serde_json::{Map, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

const RULES: usize = 100;
const DEPENDENCY_DEPTH: usize = 256;
const MAX_TIME: f64 = 8_640_000_000_000_000.0;
const LIFECYCLES: &[&str] = &[
    "draft",
    "internal",
    "alpha",
    "beta",
    "preview",
    "ga",
    "deprecated",
    "retired",
    "archived",
];
const PURPOSES: &[&str] = &[
    "developer",
    "operational",
    "release",
    "experiment",
    "entitlement",
    "labs",
    "infrastructure",
    "migration",
    "product",
];

/// Attribute types by name.
pub(crate) type Attributes = HashMap<String, String>;
/// Checks one value and reports its problems.
type Rule<'a> = &'a dyn Fn(&Value, &str, &mut Check);
/// Name of a field, whether it is required, and the check of its value.
type Field<'a> = (&'a str, bool, Rule<'a>);

/// Validated feature definitions. Cloning it is cheap.
#[derive(Clone, Debug, PartialEq)]
pub struct Manifest(pub(crate) Arc<Graph>);

impl Manifest {
    /// Identifier that a configuration must name.
    pub fn id(&self) -> &str {
        &self.0.id
    }

    /// Definition of one feature.
    pub fn definition(&self, key: &str) -> Option<&Value> {
        self.0.index.get(key).map(|&i| &self.0.definitions[i])
    }

    /// Feature keys.
    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.0.keys.iter().map(String::as_str)
    }
}

/// Definitions with the indexes evaluation needs.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Graph {
    id: String,
    attributes: Attributes,
    pub(crate) keys: Vec<String>,
    pub(crate) index: HashMap<String, usize>,
    pub(crate) definitions: Vec<Value>,
    /// Prerequisite indexes, parallel to the `requires` of each definition.
    pub(crate) requires: Vec<Vec<usize>>,
    /// Position in `groups`, for members of an exclusion group.
    pub(crate) group_of: Vec<Option<usize>>,
    /// Members of each exclusion group by descending priority.
    pub(crate) groups: Vec<Vec<usize>>,
}

/// Members of the segments that list them.
pub(crate) type Members = HashMap<String, HashSet<String>>;

/// A validated configuration, with the manifest it was validated against.
#[derive(Clone, Debug)]
pub(crate) struct Document {
    pub(crate) manifest: Manifest,
    /// Without the lists of members, which are only in `members`.
    pub(crate) data: Value,
    pub(crate) members: Arc<Members>,
}

impl Document {
    pub(crate) fn text(&self, name: &str) -> &str {
        self.data[name].as_str().unwrap_or_default()
    }

    pub(crate) fn revision(&self) -> u64 {
        self.data["revision"].as_u64().unwrap_or_default()
    }

    pub(crate) fn policy(&self, key: &str) -> Option<&Value> {
        self.data["features"].get(key)
    }

    pub(crate) fn expired(&self, now: f64) -> bool {
        self.data
            .get("expiresAtMs")
            .and_then(number)
            .is_some_and(|at| now >= at)
    }
}

/// Validated project configuration.
#[derive(Clone, Debug)]
pub struct Config(pub(crate) Document);

impl Config {
    /// Revision of the configuration. Hosts must refuse one that is not larger than the last.
    pub fn revision(&self) -> u64 {
        self.0.revision()
    }
}

/// Validated configuration of one tenant.
#[derive(Clone, Debug)]
pub struct TenantConfig(pub(crate) Document);

impl TenantConfig {
    /// Revision of the configuration. Every tenant has its own sequence.
    pub fn revision(&self) -> u64 {
        self.0.revision()
    }

    /// Tenant the configuration belongs to.
    pub fn tenant_id(&self) -> &str {
        self.0.text("tenantId")
    }
}

/// Checks an object field by field. Unknown fields are rejected, never ignored.
fn shape(input: &Value, path: &str, fields: &[Field], check: &mut Check) {
    let Some(object) = input.as_object() else {
        return check.report(path, IssueCode::Type);
    };
    for (name, value) in object {
        match fields.iter().find(|field| field.0 == name) {
            Some((_, _, rule)) => rule(value, &join(path, name), check),
            None => check.report(join(path, name), IssueCode::UnknownField),
        }
    }
    for (name, required, _) in fields {
        if *required && !object.contains_key(*name) {
            check.report(join(path, name), IssueCode::MissingField);
        }
    }
}

fn any(_: &Value, _: &str, _: &mut Check) {}

fn text(value: &Value, path: &str, check: &mut Check) {
    if value.as_str().is_none_or(str::is_empty) {
        check.report(path, IssueCode::Type);
    }
}

fn flag(value: &Value, path: &str, check: &mut Check) {
    if !value.is_boolean() {
        check.report(path, IssueCode::Type);
    }
}

fn finite(value: &Value, path: &str, check: &mut Check) {
    if !value.is_number() {
        check.report(path, IssueCode::Type);
    }
}

fn whole(min: f64, max: f64) -> impl Fn(&Value, &str, &mut Check) {
    move |value, path, check| match integer(value) {
        None => check.report(path, IssueCode::Type),
        Some(n) if n < min || n > max => check.report(path, IssueCode::Range),
        Some(_) => {}
    }
}

fn time(value: &Value, path: &str, check: &mut Check) {
    whole(0.0, MAX_TIME)(value, path, check);
}

fn share(value: &Value, path: &str, check: &mut Check) {
    whole(0.0, 10_000.0)(value, path, check);
}

fn one_of(accepted: &'static [&'static str]) -> impl Fn(&Value, &str, &mut Check) {
    move |value, path, check| {
        if !value.as_str().is_some_and(|text| accepted.contains(&text)) {
            check.report(path, IssueCode::InvalidValue);
        }
    }
}

fn list_of(item: impl Fn(&Value, &str, &mut Check)) -> impl Fn(&Value, &str, &mut Check) {
    move |value, path, check| {
        let Some(items) = value.as_array() else {
            return check.report(path, IssueCode::Type);
        };
        for (i, entry) in items.iter().enumerate() {
            item(entry, &join(path, i), check);
        }
        let mut seen = HashSet::new();
        if !items
            .iter()
            .filter_map(Value::as_str)
            .all(|s| seen.insert(s))
        {
            check.report(path, IssueCode::DuplicateId);
        }
    }
}

fn record_of(item: impl Fn(&Value, &str, &mut Check)) -> impl Fn(&Value, &str, &mut Check) {
    move |value, path, check| {
        let Some(fields) = value.as_object() else {
            return check.report(path, IssueCode::Type);
        };
        for (name, field) in fields {
            item(field, &join(path, name), check);
        }
    }
}

/// Links are shown to users and administrators, so only inert schemes are accepted.
fn link(value: &Value, path: &str, check: &mut Check) {
    let inert = value.as_str().is_some_and(|link| {
        let link = link.to_ascii_lowercase();
        link.starts_with("https://")
            || link.starts_with("http://")
            || (link.starts_with('/') && !link.starts_with("//"))
    });
    if !inert {
        check.report(path, IssueCode::InvalidValue);
    }
}

fn version(value: &Value, path: &str, check: &mut Check) {
    if number(value) != Some(1.0) {
        check.report(path, IssueCode::UnsupportedVersion);
    }
}

/// Whether text matches `[a-z][a-zA-Z0-9_]*`.
fn is_segment(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_lowercase())
        && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// Whether text matches `[a-zA-Z0-9][a-zA-Z0-9_-]*`.
fn is_variant(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_alphanumeric())
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn check_enum(value: &Value, path: &str, check: &mut Check) {
    list_of(text)(value, path, check);
    if value.as_array().is_some_and(Vec::is_empty) {
        check.report(path, IssueCode::Range);
    }
}

fn string_bytes(value: &Value, path: &str, check: &mut Check) {
    whole(0.0, STRING_BYTES as f64)(value, path, check);
}

const STRING_LIMITS: [Field; 2] = [
    ("enum", false, &check_enum),
    ("maxBytes", false, &string_bytes),
];
const NUMBER_LIMITS: [Field; 3] = [
    ("min", false, &finite),
    ("max", false, &finite),
    ("integer", false, &flag),
];

fn check_schema(input: &Value, path: &str, check: &mut Check, depth: usize) {
    if !input.is_object() {
        return check.report(path, IssueCode::Type);
    }
    if depth > VALUE_DEPTH {
        return check.report(path, IssueCode::Limit);
    }
    let nested =
        |value: &Value, at: &str, check: &mut Check| check_schema(value, at, check, depth + 1);
    let properties = record_of(nested);
    let max_items = whole(0.0, ITEMS as f64);
    let optional = list_of(text);
    let mut fields: Vec<Field> = vec![("type", true, &any)];
    match input["type"].as_str() {
        Some("boolean") => {}
        Some("string") => fields.extend(STRING_LIMITS),
        Some("number") => fields.extend(NUMBER_LIMITS),
        Some("array") => {
            fields.push(("items", true, &nested));
            fields.push(("maxItems", false, &max_items));
        }
        Some("object") => {
            fields.push(("properties", true, &properties));
            fields.push(("optional", false, &optional));
        }
        _ => return check.report(join(path, "type"), IssueCode::InvalidValue),
    }
    shape(input, path, &fields, check);
    if let (Some(names), Some(known)) = (
        input["optional"].as_array(),
        input["properties"].as_object(),
    ) {
        for name in names.iter().filter_map(Value::as_str) {
            if !known.contains_key(name) {
                check.report(join(path, "optional"), IssueCode::InvalidValue);
            }
        }
    }
}

/// Whether a list, which may be absent, contains the text.
pub(crate) fn lists(list: Option<&Value>, text: &str) -> bool {
    list.and_then(Value::as_array)
        .is_some_and(|items| items.iter().any(|item| item == text))
}

/// Whether a value satisfies the limits of a validated schema of the given type.
fn matches(value: &Value, kind: &str, schema: &Value) -> bool {
    let limit = |name| schema.get(name).and_then(number);
    match kind {
        "boolean" => value.is_boolean(),
        "string" => value.as_str().is_some_and(|text| {
            (schema.get("enum").is_none() || lists(schema.get("enum"), text))
                && limit("maxBytes").is_none_or(|max| text.len() as f64 <= max)
        }),
        "number" => number(value).is_some_and(|n| {
            limit("min").is_none_or(|min| n >= min)
                && limit("max").is_none_or(|max| n <= max)
                && (schema["integer"] != true || integer(value).is_some())
        }),
        "array" => value.as_array().is_some_and(|items| {
            limit("maxItems").is_none_or(|max| items.len() as f64 <= max)
                && items.iter().all(|item| conforms(item, &schema["items"]))
        }),
        "object" => {
            let (Some(fields), Some(known)) = (value.as_object(), schema["properties"].as_object())
            else {
                return false;
            };
            // Fields are known names, and optional names are unique known names, so the counts add
            // up only when no required field is absent.
            let absent = schema["optional"].as_array().into_iter().flatten();
            let absent = absent.filter_map(Value::as_str);
            let absent = absent.filter(|name| !fields.contains_key(*name)).count();
            fields
                .iter()
                .all(|(name, field)| known.get(name).is_some_and(|part| conforms(field, part)))
                && fields.len() + absent == known.len()
        }
        _ => false,
    }
}

fn conforms(value: &Value, schema: &Value) -> bool {
    matches(value, schema["type"].as_str().unwrap_or_default(), schema)
}

/// Whether a value is acceptable for a validated definition.
pub(crate) fn accepts(definition: &Value, value: &Value) -> bool {
    match definition["kind"].as_str() {
        Some("variant") => value
            .as_str()
            .is_some_and(|name| lists(definition.get("variants"), name)),
        Some("json") => conforms(value, &definition["schema"]),
        Some(kind) => matches(value, kind, &definition["schema"]),
        None => false,
    }
}

fn check_feature(input: &Value, path: &str, attributes: &Attributes, check: &mut Check) {
    let kind = input["kind"].as_str().unwrap_or_default();
    let before = check.count;
    let purpose = list_of(one_of(PURPOSES));
    let texts = list_of(text);
    let links = list_of(link);
    let authority = |value: &Value, at: &str, check: &mut Check| {
        let fields: [Field; 3] = [
            ("tenant", false, &one_of(&["restrict", "assign"])),
            ("user", false, &one_of(&["eligible-preference"])),
            ("server", false, &one_of(&["enforce"])),
        ];
        shape(value, at, &fields, check);
    };
    let labs = |value: &Value, at: &str, check: &mut Check| {
        let condition = |part: &Value, at: &str, check: &mut Check| {
            let known = Known {
                attributes,
                segment: None,
            };
            check_condition(part, at, &known, check);
        };
        let fields: [Field; 9] = [
            ("label", true, &text),
            ("description", false, &text),
            ("optInVariant", false, &text),
            ("optOutVariant", false, &text),
            ("channels", false, &texts),
            ("eligibility", false, &condition),
            ("releaseNotesUrl", false, &link),
            ("feedbackUrl", false, &link),
            ("graduated", false, &flag),
        ];
        shape(value, at, &fields, check);
    };
    let requires = list_of(|value: &Value, at: &str, check: &mut Check| {
        let fields: [Field; 2] = [("feature", true, &text), ("equals", true, &any)];
        shape(value, at, &fields, check);
    });
    let group = |value: &Value, at: &str, check: &mut Check| {
        let fields: [Field; 3] = [
            ("name", true, &text),
            ("priority", true, &whole(-MAX_INTEGER, MAX_INTEGER)),
            ("activeVariants", false, &texts),
        ];
        shape(value, at, &fields, check);
    };
    let variants = list_of(|value: &Value, at: &str, check: &mut Check| {
        if !value.as_str().is_some_and(is_variant) {
            check.report(at, IssueCode::InvalidKey);
        }
    });
    let metadata = record_of(|value: &Value, at: &str, check: &mut Check| {
        let fields: [Field; 2] = [
            ("deprecated", false, &flag),
            ("requiredCapabilities", false, &texts),
        ];
        shape(value, at, &fields, check);
    });
    let schema = |value: &Value, at: &str, check: &mut Check| check_schema(value, at, check, 1);
    let string_limits =
        |value: &Value, at: &str, check: &mut Check| shape(value, at, &STRING_LIMITS, check);
    let number_limits =
        |value: &Value, at: &str, check: &mut Check| shape(value, at, &NUMBER_LIMITS, check);
    let kinds = one_of(&["boolean", "variant", "string", "number", "json"]);
    let visibility = one_of(&["client-resolved", "server-resolved", "server-only"]);
    let bootstrap = one_of(&["default", "unavailable"]);
    let on_expired = one_of(&["unavailable", "last-known-good"]);
    let lifecycle = one_of(LIFECYCLES);
    let review = whole(0.0, MAX_INTEGER);
    let mut fields: Vec<Field> = vec![
        ("kind", true, &kinds),
        ("default", true, &any),
        ("safeDefault", true, &any),
        ("purpose", false, &purpose),
        ("visibility", false, &visibility),
        ("authority", false, &authority),
        ("labs", false, &labs),
        ("requires", false, &requires),
        ("group", false, &group),
        ("requiredCapabilities", false, &texts),
        ("bootstrap", false, &bootstrap),
        ("onExpired", false, &on_expired),
        ("owner", false, &text),
        ("description", false, &text),
        ("lifecycle", false, &lifecycle),
        ("tags", false, &texts),
        ("links", false, &links),
        ("reviewAtMs", false, &review),
    ];
    match kind {
        "variant" => {
            fields.push(("variants", true, &variants));
            fields.push(("variantMetadata", false, &metadata));
        }
        "json" => fields.push(("schema", true, &schema)),
        "string" => fields.push(("schema", false, &string_limits)),
        "number" => fields.push(("schema", false, &number_limits)),
        _ => {}
    }
    shape(input, path, &fields, check);
    if check.count == before {
        check_meaning(input, kind, path, check);
    }
}

/// Checks how the fields of one definition relate. Their shape is sound already.
fn check_meaning(feature: &Value, kind: &str, path: &str, check: &mut Check) {
    let mut report = |name: &str, code| check.report(join(path, name), code);
    let accepted = |value: Option<&Value>| value.is_some_and(|value| accepts(feature, value));
    for name in ["default", "safeDefault"] {
        if !accepted(feature.get(name)) {
            report(name, IssueCode::InvalidValue);
        }
    }
    let user = feature["authority"].get("user").is_some();
    if kind == "boolean" {
        if feature["safeDefault"] == true {
            report("safeDefault", IssueCode::UnsafeDefault);
        }
        if feature["default"] == true
            && lists(feature.get("purpose"), "operational")
            && feature["authority"].get("server").is_none()
            && feature.get("bootstrap").is_none()
        {
            report("bootstrap", IssueCode::UnsafeDefault);
        }
    }
    let safe = feature["safeDefault"].as_str().unwrap_or_default();
    if kind == "variant" {
        for name in feature["variantMetadata"]
            .as_object()
            .into_iter()
            .flat_map(Map::keys)
        {
            if !lists(feature.get("variants"), name) {
                report(&format!("variantMetadata.{name}"), IssueCode::InvalidValue);
            }
        }
        if feature["variantMetadata"][safe]["requiredCapabilities"]
            .as_array()
            .is_some_and(|needed| !needed.is_empty())
        {
            report("safeDefault", IssueCode::UnsafeDefault);
        }
    }
    if let Some(labs) = feature.get("labs") {
        let [opt_in, opt_out] = ["optInVariant", "optOutVariant"].map(|name| labs.get(name));
        if !user {
            report("labs", IssueCode::Authority);
        }
        if kind == "variant" {
            if !accepted(opt_in) {
                report("labs.optInVariant", IssueCode::InvalidValue);
            }
            if !accepted(opt_out) {
                report("labs.optOutVariant", IssueCode::InvalidValue);
            }
            if opt_in == opt_out {
                report("labs", IssueCode::Ambiguous);
            }
        } else if kind != "boolean" || opt_in.is_some() || opt_out.is_some() {
            report("labs", IssueCode::InvalidValue);
        }
    } else if user && !matches!(kind, "boolean" | "variant") {
        report("authority.user", IssueCode::Authority);
    }
    if let Some(group) = feature.get("group") {
        let active = group.get("activeVariants");
        if kind == "variant" {
            let names = active.and_then(Value::as_array);
            if !names.is_some_and(|names| {
                !names.is_empty() && names.iter().all(|name| accepts(feature, name))
            }) {
                report("group.activeVariants", IssueCode::InvalidValue);
            } else if lists(active, safe) {
                report("group.activeVariants", IssueCode::UnsafeDefault);
            }
        } else if kind != "boolean" || active.is_some() {
            report("group", IssueCode::InvalidValue);
        }
    }
}

/// Resolves prerequisites and groups, and proves that evaluation ends.
fn compile(
    id: String,
    attributes: Attributes,
    features: Map<String, Value>,
    check: &mut Check,
) -> Graph {
    let (keys, definitions): (Vec<String>, Vec<Value>) = features.into_iter().unzip();
    let index: HashMap<String, usize> = keys.iter().cloned().zip(0..).collect();
    let requires: Vec<Vec<usize>> = definitions
        .iter()
        .enumerate()
        .map(|(i, definition)| {
            let mut seen = HashSet::new();
            let list = definition["requires"].as_array().into_iter().flatten();
            list.enumerate()
                .map(|(n, need)| {
                    let at = format!("features.{}.requires.{n}", keys[i]);
                    let Some(&target) = need["feature"].as_str().and_then(|key| index.get(key))
                    else {
                        check.report(format!("{at}.feature"), IssueCode::UnknownFeature);
                        return i;
                    };
                    let required = &definitions[target];
                    if required["kind"] == "json" || !accepts(required, &need["equals"]) {
                        check.report(format!("{at}.equals"), IssueCode::InvalidValue);
                    }
                    if !seen.insert(target) {
                        check.report(format!("{at}.feature"), IssueCode::DuplicateId);
                    }
                    target
                })
                .collect()
        })
        .collect();

    let mut names: HashMap<&str, usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let group_of: Vec<Option<usize>> = definitions
        .iter()
        .enumerate()
        .map(|(i, definition)| {
            let name = definition["group"]["name"].as_str()?;
            let group = *names.entry(name).or_insert(groups.len());
            if group == groups.len() {
                groups.push(Vec::new());
            }
            groups[group].push(i);
            Some(group)
        })
        .collect();
    let priority = |i: usize| integer(&definitions[i]["group"]["priority"]).unwrap_or_default();
    for group in &mut groups {
        group.sort_by(|&a, &b| priority(b).total_cmp(&priority(a)));
        for pair in group.windows(2) {
            if priority(pair[0]) == priority(pair[1]) {
                let at = format!("features.{}.group.priority", keys[pair[1]]);
                check.report(at, IssueCode::Ambiguous);
            }
        }
    }

    // A group is decided as one step, so cycles and depth are measured with each group collapsed.
    let node = |i: usize| group_of[i].map_or(i, |group| groups[group][0]);
    let enter = |id: usize| {
        let members = group_of[id].map_or(vec![id], |group| groups[group].clone());
        let next: Vec<usize> = members
            .iter()
            .flat_map(|&member| requires[member].iter().map(|&target| node(target)))
            .collect();
        (id, next, 1)
    };
    let mut depths: Vec<Option<usize>> = vec![None; keys.len()];
    let mut open = vec![false; keys.len()];
    // Not recursive: the length of a chain is only known to be within its limit afterwards.
    for start in (0..keys.len()).map(node) {
        if depths[start].is_some() {
            continue;
        }
        let mut stack = vec![enter(start)];
        open[start] = true;
        while let Some((id, next, depth)) = stack.last_mut() {
            let at = |id: usize| format!("features.{}.requires", keys[id]);
            match next.pop() {
                None => {
                    let (id, depth) = (*id, *depth);
                    open[id] = false;
                    depths[id] = Some(depth);
                    stack.pop();
                    if let Some(parent) = stack.last_mut() {
                        parent.2 = parent.2.max(depth + 1);
                    }
                    if depth == DEPENDENCY_DEPTH + 1 {
                        check.report(at(id), IssueCode::Limit);
                    }
                }
                Some(target) if open[target] => check.report(at(*id), IssueCode::Cycle),
                Some(target) => match depths[target] {
                    Some(known) => *depth = (*depth).max(known + 1),
                    None => {
                        open[target] = true;
                        stack.push(enter(target));
                    }
                },
            }
        }
    }
    Graph {
        id,
        attributes,
        keys,
        index,
        definitions,
        requires,
        group_of,
        groups,
    }
}

/// Parses and validates a manifest.
///
/// # Errors
/// Every problem found, when the text is not strict JSON or not a valid manifest.
pub fn parse_manifest(json: &str) -> Result<Manifest, Error> {
    check_manifest(parse(json)?)
}

/// Validates a manifest that is already parsed.
///
/// # Errors
/// Every problem found.
pub fn validate_manifest(data: &Value) -> Result<Manifest, Error> {
    limited(data)?;
    check_manifest(data.clone())
}

fn check_manifest(mut data: Value) -> Result<Manifest, Error> {
    let mut check = Check::default();
    let mut attributes: Attributes = BUILT_IN
        .iter()
        .map(|&(name, kind)| (name.into(), kind.into()))
        .collect();
    let declared = record_of(one_of(&["string", "number", "boolean", "string[]"]));
    let fields: [Field; 4] = [
        ("schemaVersion", true, &version),
        ("id", true, &text),
        ("attributes", true, &declared),
        ("features", true, &any),
    ];
    shape(&data, "", &fields, &mut check);
    for (name, kind) in data["attributes"].as_object().into_iter().flatten() {
        if !is_segment(name) || BUILT_IN.iter().any(|(known, _)| known == name) {
            check.report(join("attributes", name), IssueCode::InvalidKey);
        }
        attributes.insert(name.clone(), kind.as_str().unwrap_or_default().into());
    }
    let features = data.get_mut("features").map(Value::take);
    let Some(Value::Object(features)) = features else {
        check.report("features", IssueCode::Type);
        return Err(Error {
            issues: check.issues,
        });
    };
    for (key, feature) in &features {
        let path = join("features", key);
        if !key.split('.').all(is_segment) {
            check.report(path.as_str(), IssueCode::InvalidKey);
        }
        check_feature(feature, &path, &attributes, &mut check);
    }
    check.finish()?;
    let mut check = Check::default();
    let id = data["id"].as_str().unwrap_or_default().to_owned();
    let graph = compile(id, attributes, features, &mut check);
    check.finish()?;
    Ok(Manifest(Arc::new(graph)))
}

fn check_window(value: &Value, path: &str, check: &mut Check) {
    let before = check.count;
    let fields: [Field; 2] = [("startMs", false, &time), ("endMs", false, &time)];
    shape(value, path, &fields, check);
    if check.count > before {
        return;
    }
    match (value.get("startMs"), value.get("endMs")) {
        (None, None) => check.report(path, IssueCode::MissingField),
        (Some(start), Some(end)) if number(start) >= number(end) => {
            check.report(path, IssueCode::Range);
        }
        _ => {}
    }
}

/// Exactly one of two fields must be present.
fn exclusive(input: &Map<String, Value>, a: &str, b: &str, path: &str, check: &mut Check) {
    match (input.contains_key(a), input.contains_key(b)) {
        (true, true) => check.report(path, IssueCode::Ambiguous),
        (false, false) => check.report(path, IssueCode::MissingField),
        _ => {}
    }
}

fn check_rollout(input: &Value, path: &str, value: Rule, check: &mut Check) {
    let key = |key: &Value, at: &str, check: &mut Check| {
        text(key, at, check);
        // Hosts store assignments under this name.
        if key.as_str().is_some_and(unsafe_key) {
            check.report(at, IssueCode::InvalidKey);
        }
    };
    let salt = |salt: &Value, at: &str, check: &mut Check| {
        if !salt.is_string() {
            check.report(at, IssueCode::Type);
        }
    };
    let allocations = |list: &Value, at: &str, check: &mut Check| {
        let Some(items) = list.as_array().filter(|items| !items.is_empty()) else {
            return check.report(at, IssueCode::Type);
        };
        let fields: [Field; 2] = [("value", true, value), ("weightBps", true, &share)];
        for (i, item) in items.iter().enumerate() {
            shape(item, &join(at, i), &fields, check);
        }
        let total: f64 = items
            .iter()
            .filter_map(|item| number(&item["weightBps"]))
            .sum();
        if total > 10_000.0 {
            check.report(at, IssueCode::Range);
        }
    };
    let holdout = |item: &Value, at: &str, check: &mut Check| {
        let fields: [Field; 2] = [("key", true, &text), ("percentageBps", true, &share)];
        shape(item, at, &fields, check);
    };
    let fields: [Field; 7] = [
        ("key", true, &key),
        ("identity", true, &one_of(IDENTITIES)),
        ("salt", false, &salt),
        ("percentageBps", false, &share),
        ("value", false, value),
        ("allocations", false, &allocations),
        ("holdout", false, &holdout),
    ];
    shape(input, path, &fields, check);
    if let Some(rollout) = input.as_object() {
        exclusive(rollout, "percentageBps", "allocations", path, check);
        if rollout.contains_key("percentageBps") != rollout.contains_key("value") {
            check.report(path, IssueCode::MissingField);
        }
    }
}

fn check_policy(
    input: &Value,
    path: &str,
    definition: &Value,
    known: &Known<'_>,
    check: &mut Check,
) {
    let value = |input: &Value, at: &str, check: &mut Check| {
        if !accepts(definition, input) {
            check.report(at, IssueCode::InvalidValue);
        }
    };
    let condition = |input: &Value, at: &str, check: &mut Check| {
        let size = check_condition(input, at, known, check);
        // The configuration of clients is public, and a list of people must not be.
        if size.listed && definition["visibility"] == "client-resolved" {
            check.report(at, IssueCode::Authority);
        }
    };
    let rollout =
        |input: &Value, at: &str, check: &mut Check| check_rollout(input, at, &value, check);
    let enforce = |input: &Value, at: &str, check: &mut Check| {
        if definition["authority"].get("server").is_none() {
            check.report(at, IssueCode::Authority);
        }
        value(input, at, check);
    };
    let rules = |input: &Value, at: &str, check: &mut Check| {
        let Some(rules) = input.as_array() else {
            return check.report(at, IssueCode::Type);
        };
        if rules.len() > RULES {
            return check.report(at, IssueCode::Limit);
        }
        let fields: [Field; 5] = [
            ("id", true, &text),
            ("if", false, &condition),
            ("window", false, &check_window),
            ("value", false, &value),
            ("rollout", false, &rollout),
        ];
        let mut ids = HashSet::new();
        for (i, rule) in rules.iter().enumerate() {
            let at = join(at, i);
            shape(rule, &at, &fields, check);
            if let Some(rule) = rule.as_object() {
                exclusive(rule, "value", "rollout", &at, check);
            }
            if rule["id"].as_str().is_some_and(|id| !ids.insert(id)) {
                check.report(join(&at, "id"), IssueCode::DuplicateId);
            }
        }
    };
    let fields: [Field; 9] = [
        ("killSwitch", false, &flag),
        ("killSwitchUntilMs", false, &time),
        ("window", false, &check_window),
        ("eligibility", false, &condition),
        ("entitlement", false, &condition),
        ("enforce", false, &enforce),
        ("assign", false, &value),
        ("ruleAssignments", false, &rules),
        ("lifecycle", false, &one_of(LIFECYCLES)),
    ];
    shape(input, path, &fields, check);
}

fn check_tenant_policy(input: &Value, path: &str, definition: &Value, check: &mut Check) {
    let tenant = definition["authority"].get("tenant");
    let deny = |input: &Value, at: &str, check: &mut Check| {
        if tenant.is_none() {
            check.report(at, IssueCode::Authority);
        }
        flag(input, at, check);
    };
    let assign = |input: &Value, at: &str, check: &mut Check| {
        if tenant.is_none_or(|tenant| tenant != "assign") {
            check.report(at, IssueCode::Authority);
        }
        if !accepts(definition, input) {
            check.report(at, IssueCode::InvalidValue);
        }
    };
    let fields: [Field; 2] = [("deny", false, &deny), ("assign", false, &assign)];
    shape(input, path, &fields, check);
}

const IDENTITIES: &[&str] = &["subjectId", "anonymousId", "tenantId"];

/// The segments of one configuration while they are checked.
struct Segments<'a> {
    data: &'a Map<String, Value>,
    attributes: &'a Attributes,
    sizes: RefCell<HashMap<String, Size>>,
    /// Segments whose conditions are being read, which none of them may use again.
    open: RefCell<Vec<String>>,
}

impl Segments<'_> {
    fn size(&self, name: &str, check: &mut Check) -> Found {
        if let Some(size) = self.sizes.borrow().get(name) {
            return Ok(*size);
        }
        let input = self.data.get(name).ok_or(IssueCode::UnknownSegment)?;
        if self.open.borrow().iter().any(|open| open == name) {
            return Err(IssueCode::Cycle);
        }
        if self.open.borrow().len() == DEPTH {
            return Err(IssueCode::Limit);
        }
        let path = join("segments", name);
        self.open.borrow_mut().push(name.into());
        if !is_variant(name) {
            check.report(path.as_str(), IssueCode::InvalidKey);
        }
        let listed = input.is_object() && input.get("if").is_none();
        let size = RefCell::new(if listed {
            Size::list()
        } else {
            Size::default()
        });
        if listed {
            let fields: [Field; 3] = [
                ("description", false, &text),
                ("identity", true, &one_of(IDENTITIES)),
                ("members", true, &list_of(text)),
            ];
            shape(input, &path, &fields, check);
        } else {
            let find = |name: &str, check: &mut Check| self.size(name, check);
            let known = Known {
                attributes: self.attributes,
                segment: Some(&find),
            };
            let condition = |part: &Value, at: &str, check: &mut Check| {
                size.replace(check_condition(part, at, &known, check));
            };
            let fields: [Field; 2] = [("description", false, &text), ("if", true, &condition)];
            shape(input, &path, &fields, check);
        }
        self.open.borrow_mut().pop();
        let size = size.into_inner();
        self.sizes.borrow_mut().insert(name.into(), size);
        Ok(size)
    }
}

/// Takes the lists of members out of a valid configuration, for looking people up.
fn take_members(data: &mut Value) -> Members {
    let segments = data.get_mut("segments").and_then(Value::as_object_mut);
    let lists = segments
        .into_iter()
        .flatten()
        .filter_map(|(name, segment)| {
            let Value::Array(list) = segment.get_mut("members")?.take() else {
                return None;
            };
            let ids = list.into_iter().filter_map(|id| match id {
                Value::String(id) => Some(id),
                _ => None,
            });
            Some((name.clone(), ids.collect()))
        });
    lists.collect()
}

fn check_document(manifest: &Manifest, mut data: Value, tenant: bool) -> Result<Document, Error> {
    let graph = &*manifest.0;
    let revision = whole(1.0, MAX_INTEGER);
    // Only a configuration with segments has the second version.
    let second = !tenant && data.get("schemaVersion").and_then(number) == Some(2.0);
    let mut fields: Vec<Field> = vec![
        ("schemaVersion", true, if second { &any } else { &version }),
        ("revision", true, &revision),
        ("project", true, &text),
        ("environment", true, &text),
        ("manifestId", true, &text),
        ("issuedAtMs", false, &time),
        ("expiresAtMs", false, &time),
        ("rollbackOf", false, &revision),
        ("features", true, &any),
    ];
    if tenant {
        fields.push(("tenantId", true, &text));
    }
    if second {
        fields.push(("segments", true, &any));
    }
    let mut check = Check::default();
    shape(&data, "", &fields, &mut check);
    check.finish()?;
    let mut check = Check::default();
    if data["manifestId"] != graph.id.as_str() {
        check.report("manifestId", IssueCode::InvalidValue);
    }
    let none = Map::new();
    let segments = Segments {
        data: data["segments"].as_object().unwrap_or(&none),
        attributes: &graph.attributes,
        sizes: RefCell::default(),
        open: RefCell::default(),
    };
    if second && !data["segments"].is_object() {
        check.report("segments", IssueCode::Type);
    }
    for name in segments.data.keys() {
        // Its problems are reported on the way.
        let _ = segments.size(name, &mut check);
    }
    let find = |name: &str, check: &mut Check| segments.size(name, check);
    let known = Known {
        attributes: &graph.attributes,
        segment: if second { Some(&find) } else { None },
    };
    let Some(features) = data["features"].as_object() else {
        check.report("features", IssueCode::Type);
        return Err(Error {
            issues: check.issues,
        });
    };
    for (key, policy) in features {
        let path = join("features", key);
        let Some(&i) = graph.index.get(key) else {
            check.report(path, IssueCode::UnknownFeature);
            continue;
        };
        let definition = &graph.definitions[i];
        if tenant {
            check_tenant_policy(policy, &path, definition, &mut check);
        } else {
            check_policy(policy, &path, definition, &known, &mut check);
        }
    }
    check.finish()?;
    let members = Arc::new(take_members(&mut data));
    Ok(Document {
        manifest: manifest.clone(),
        data,
        members,
    })
}

/// Parses and validates project configuration for a manifest.
///
/// # Errors
/// Every problem found. An invalid document has no effect: keep using the previous one.
pub fn parse_config(manifest: &Manifest, json: &str) -> Result<Config, Error> {
    check_document(manifest, parse(json)?, false).map(Config)
}

/// Parses and validates the configuration of one tenant for a manifest.
///
/// # Errors
/// Every problem found. An invalid document has no effect: keep using the previous one.
pub fn parse_tenant_config(manifest: &Manifest, json: &str) -> Result<TenantConfig, Error> {
    check_document(manifest, parse(json)?, true).map(TenantConfig)
}

/// Validates project configuration that is already parsed.
///
/// # Errors
/// Every problem found.
pub fn validate_config(manifest: &Manifest, data: &Value) -> Result<Config, Error> {
    limited(data)?;
    check_document(manifest, data.clone(), false).map(Config)
}

/// Validates the configuration of one tenant that is already parsed.
///
/// # Errors
/// Every problem found.
pub fn validate_tenant_config(manifest: &Manifest, data: &Value) -> Result<TenantConfig, Error> {
    limited(data)?;
    check_document(manifest, data.clone(), true).map(TenantConfig)
}

/// Reads an evaluation context and its time from the JSON form of the TypeScript package.
pub(crate) fn read_context(data: &Value) -> Result<(Context, u64), Error> {
    limited(data)?;
    let mut check = Check::default();
    let string = |value: &Value, path: &str, check: &mut Check| {
        if !value.is_string() {
            check.report(path, IssueCode::Type);
        }
    };
    let strings = |value: &Value, path: &str, check: &mut Check| match value.as_array() {
        None => check.report(path, IssueCode::Type),
        Some(items) => items.iter().for_each(|item| string(item, path, check)),
    };
    let object = |value: &Value, path: &str, check: &mut Check| {
        if !value.is_object() {
            check.report(path, IssueCode::Type);
        }
    };
    let now = whole(0.0, MAX_INTEGER);
    let fields: [Field; 8] = [
        ("subjectId", false, &string),
        ("anonymousId", false, &string),
        ("tenantId", false, &string),
        ("channel", false, &string),
        ("environment", true, &text),
        ("nowMs", true, &now),
        ("capabilities", false, &strings),
        ("attributes", false, &object),
    ];
    shape(data, "", &fields, &mut check);
    check.finish()?;
    let field = |name: &str| data.get(name).and_then(Value::as_str).map(str::to_owned);
    let context = Context {
        subject_id: field("subjectId"),
        anonymous_id: field("anonymousId"),
        tenant_id: field("tenantId"),
        environment: field("environment").unwrap_or_default(),
        channel: field("channel"),
        capabilities: data
            .get("capabilities")
            .and_then(Value::as_array)
            .map(|list| {
                let names = list.iter().filter_map(Value::as_str);
                names.map(str::to_owned).collect()
            }),
        attributes: data["attributes"].as_object().cloned().unwrap_or_default(),
    };
    Ok((context, data["nowMs"].as_u64().unwrap_or_default()))
}
