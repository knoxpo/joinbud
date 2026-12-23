use crate::document::Attributes;
use crate::json::{Check, IssueCode, equal, join, number};
use serde_json::{Map, Value};
use std::borrow::Cow;

const CONDITIONS: usize = 256;
pub(crate) const DEPTH: usize = 8;

/// Context fields available to every condition without a declaration.
pub(crate) const BUILT_IN: [(&str, &str); 6] = [
    ("subjectId", "string"),
    ("anonymousId", "string"),
    ("tenantId", "string"),
    ("environment", "string"),
    ("channel", "string"),
    ("capabilities", "string[]"),
];

/// JSON type of a value, named as in JavaScript, which attribute types follow.
fn type_of(value: &Value) -> &'static str {
    match value {
        Value::String(_) => "string",
        Value::Number(_) => "number",
        Value::Bool(_) => "boolean",
        Value::Null | Value::Array(_) | Value::Object(_) => "object",
    }
}

/// What a condition amounts to, together with the segments it uses.
#[derive(Clone, Copy, Default)]
pub(crate) struct Size {
    nodes: usize,
    depth: usize,
    /// Whether it depends on a list of members, which must not become public.
    pub(crate) listed: bool,
}

/// What is known of a segment, or what is wrong with using it.
pub(crate) type Found = Result<Size, IssueCode>;
/// Finds out the size of a segment, and reports its problems.
type Find<'a> = &'a dyn Fn(&str, &mut Check) -> Found;

/// What a condition may refer to.
pub(crate) struct Known<'a> {
    pub(crate) attributes: &'a Attributes,
    /// Absent where no segment may be used.
    pub(crate) segment: Option<Find<'a>>,
}

impl Size {
    pub(crate) fn list() -> Self {
        Self {
            listed: true,
            ..Self::default()
        }
    }
}

pub(crate) fn check_condition(
    input: &Value,
    path: &str,
    known: &Known<'_>,
    check: &mut Check,
) -> Size {
    let mut size = Size::default();
    check_part(input, path, known, check, 1, &mut size);
    size
}

fn check_segment(
    fields: &Map<String, Value>,
    path: &str,
    size: Found,
    check: &mut Check,
    depth: usize,
    count: &mut Size,
) {
    if fields.len() != 1 {
        check.report(path, IssueCode::UnknownField);
    }
    match size {
        Err(code) => check.report(join(path, "segment"), code),
        Ok(size) => {
            // The limits hold as if the condition of the segment stood here.
            count.nodes += size.nodes;
            count.depth = count.depth.max(depth + size.depth);
            count.listed |= size.listed;
            if count.nodes > CONDITIONS || count.depth > DEPTH {
                check.report(join(path, "segment"), IssueCode::Limit);
            }
        }
    }
}

fn check_part(
    input: &Value,
    path: &str,
    known: &Known<'_>,
    check: &mut Check,
    depth: usize,
    count: &mut Size,
) {
    let Some(fields) = input.as_object() else {
        return check.report(path, IssueCode::Type);
    };
    count.nodes += 1;
    if count.nodes > CONDITIONS || depth > DEPTH {
        return check.report(path, IssueCode::Limit);
    }
    count.depth = count.depth.max(depth);
    if let (Some(find), Some(name)) = (known.segment, fields.get("segment")) {
        let size = name
            .as_str()
            .map_or(Err(IssueCode::Type), |name| find(name, check));
        return check_segment(fields, path, size, check, depth, count);
    }
    for group in ["all", "any", "not"] {
        let Some(part) = fields.get(group) else {
            continue;
        };
        if fields.len() != 1 {
            check.report(path, IssueCode::UnknownField);
        }
        let at = join(path, group);
        if group == "not" {
            return check_part(part, &at, known, check, depth + 1, count);
        }
        let Some(items) = part.as_array().filter(|items| !items.is_empty()) else {
            return check.report(at, IssueCode::Type);
        };
        for (i, item) in items.iter().enumerate() {
            check_part(item, &join(&at, i), known, check, depth + 1, count);
        }
        return;
    }
    for name in fields.keys() {
        if !matches!(name.as_str(), "attribute" | "op" | "value") {
            check.report(join(path, name), IssueCode::UnknownField);
        }
    }
    let attribute = fields.get("attribute").and_then(Value::as_str);
    let Some(kind) = attribute.and_then(|name| known.attributes.get(name)) else {
        return check.report(join(path, "attribute"), IssueCode::UnknownAttribute);
    };
    let value = fields.get("value");
    let literal = value.map(type_of);
    let valid = match fields.get("op").and_then(Value::as_str) {
        Some("exists") => value.is_none(),
        Some("contains") => kind == "string[]" && literal == Some("string"),
        Some("in") => {
            matches!(kind.as_str(), "string" | "number")
                && value.and_then(Value::as_array).is_some_and(|list| {
                    !list.is_empty() && list.iter().all(|item| type_of(item) == kind)
                })
        }
        Some("eq" | "ne") => literal == Some(kind),
        Some("gt" | "gte" | "lt" | "lte") => kind == "number" && literal == Some("number"),
        _ => return check.report(join(path, "op"), IssueCode::InvalidValue),
    };
    if !valid {
        check.report(join(path, "value"), IssueCode::Type);
    }
}

/// Evaluates a validated condition. `None` means unknown: a needed attribute is absent or has
/// another type. `read` returns an attribute, or `None` when it is absent. `member` tells whether a
/// segment has the person.
pub(crate) fn holds<'a>(
    condition: &Value,
    read: &dyn Fn(&str) -> Option<Cow<'a, Value>>,
    member: &dyn Fn(&str) -> Option<bool>,
) -> Option<bool> {
    // `all` stops at the first false part and `any` at the first true one.
    for (group, stop) in [("all", false), ("any", true)] {
        let Some(items) = condition.get(group).and_then(Value::as_array) else {
            continue;
        };
        let mut result = Some(!stop);
        for item in items {
            match holds(item, read, member) {
                Some(truth) if truth == stop => return Some(stop),
                Some(_) => {}
                None => result = None,
            }
        }
        return result;
    }
    if let Some(part) = condition.get("not") {
        return holds(part, read, member).map(|truth| !truth);
    }
    if let Some(name) = condition.get("segment") {
        return member(name.as_str()?);
    }
    let actual = read(condition.get("attribute")?.as_str()?);
    let op = condition.get("op")?.as_str()?;
    if op == "exists" {
        return Some(actual.is_some());
    }
    let actual = actual?;
    let expected = condition.get("value")?;
    if op == "contains" {
        let items = actual.as_array()?;
        return items
            .iter()
            .all(Value::is_string)
            .then(|| items.contains(expected));
    }
    if op == "in" {
        let list = expected.as_array()?;
        return (type_of(&actual) == type_of(list.first()?))
            .then(|| list.iter().any(|item| equal(item, &actual)));
    }
    if type_of(&actual) != type_of(expected) {
        return None;
    }
    match op {
        "eq" => return Some(equal(&actual, expected)),
        "ne" => return Some(!equal(&actual, expected)),
        _ => {}
    }
    let (left, right) = (number(&actual)?, number(expected)?);
    Some(match op {
        "gt" => left > right,
        "gte" => left >= right,
        "lt" => left < right,
        _ => left <= right,
    })
}

/// Adds the names of the segments a condition refers to directly.
pub(crate) fn segments_in<'a>(condition: &'a Value, found: &mut Vec<&'a str>) {
    if let Some(name) = condition.get("segment").and_then(Value::as_str) {
        found.push(name);
    }
    for group in ["all", "any", "not"] {
        match condition.get(group) {
            Some(Value::Array(parts)) => parts.iter().for_each(|part| segments_in(part, found)),
            Some(part) => segments_in(part, found),
            None => {}
        }
    }
}
