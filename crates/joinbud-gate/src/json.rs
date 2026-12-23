use serde_json::{Map, Number, Value};
use std::fmt;

/// Entries in one list.
pub(crate) const ITEMS: usize = 1_000;
/// Members of one segment that lists them.
const MEMBERS: usize = 50_000;
/// UTF-8 bytes in one string.
pub(crate) const STRING_BYTES: usize = 4_096;
/// Nesting of a structured value.
pub(crate) const VALUE_DEPTH: usize = 16;
/// Largest integer every implementation represents exactly.
pub(crate) const MAX_INTEGER: f64 = 9_007_199_254_740_991.0;
const FEATURES: usize = 10_000;
const NODES: usize = 2_000_000;
const DOCUMENT_BYTES: usize = 16 * 1024 * 1024;
/// Nesting the reader follows. Documents have the smaller limit below; hosts also read text that
/// contains documents.
const TEXT_DEPTH: usize = 64;
/// One schema level takes two levels of document, below a few that lead to it.
const DOCUMENT_DEPTH: usize = VALUE_DEPTH * 2 + 4;

/// Declares an enum whose variants have the names used by the specification.
macro_rules! codes {
    ($(#[$doc:meta])* pub enum $name:ident { $($(#[$about:meta])* $variant:ident = $text:literal,)* }) => {
        $(#[$doc])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
        pub enum $name { $($(#[$about])* $variant,)* }
        impl $name {
            /// Name used by the specification and the TypeScript package.
            pub fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text,)* }
            }
        }
    };
}
pub(crate) use codes;

codes! {
    /// Stable causes of a rejected input.
    pub enum IssueCode {
        /// A value has the wrong JSON type.
        Type = "type",
        /// A required field is absent.
        MissingField = "missing-field",
        /// A field is not part of the format.
        UnknownField = "unknown-field",
        /// The document has a schema version this crate does not know.
        UnsupportedVersion = "unsupported-version",
        /// A published limit is exceeded.
        Limit = "limit",
        /// A number, list or window is outside its accepted range.
        Range = "range",
        /// The text is not strict JSON, or a field has a reserved name.
        UnsafeJson = "unsafe-json",
        /// An object repeats a field.
        DuplicateKey = "duplicate-key",
        /// A name does not match its pattern, or is reserved.
        InvalidKey = "invalid-key",
        /// A value is not one of the accepted ones.
        InvalidValue = "invalid-value",
        /// A default could turn something on by accident.
        UnsafeDefault = "unsafe-default",
        /// A feature is not defined by the manifest.
        UnknownFeature = "unknown-feature",
        /// An attribute is neither declared nor built in.
        UnknownAttribute = "unknown-attribute",
        /// A segment is not in the configuration.
        UnknownSegment = "unknown-segment",
        /// A list repeats an entry.
        DuplicateId = "duplicate-id",
        /// The source may not influence the feature.
        Authority = "authority",
        /// Two exclusive choices are both made, or cannot be told apart.
        Ambiguous = "ambiguous",
        /// Features depend on each other.
        Cycle = "cycle",
    }
}

/// Why one part of a document or an input was rejected.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Issue {
    /// Location of the problem, such as `features.app.home.default`. Empty for the root.
    pub path: String,
    /// Stable cause.
    pub code: IssueCode,
}

/// A rejected document or input.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Error {
    /// The first hundred problems found. Never empty.
    pub issues: Vec<Issue>,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("invalid input")?;
        if let Some(Issue { path, code }) = self.issues.first() {
            let path = if path.is_empty() { "root" } else { path };
            write!(f, ": {path} ({})", code.as_str())?;
        }
        Ok(())
    }
}

impl std::error::Error for Error {}

/// Collects problems. Keeps the first hundred, but counts all of them.
#[derive(Default)]
pub(crate) struct Check {
    pub(crate) issues: Vec<Issue>,
    pub(crate) count: usize,
    nodes: usize,
}

impl Check {
    pub(crate) fn report(&mut self, path: impl Into<String>, code: IssueCode) {
        self.count += 1;
        if self.count <= 100 {
            let path = path.into();
            self.issues.push(Issue { path, code });
        }
    }

    pub(crate) fn finish(self) -> Result<(), Error> {
        if self.count == 0 {
            return Ok(());
        }
        Err(Error {
            issues: self.issues,
        })
    }

    /// Applies the limit of one string.
    pub(crate) fn text(&mut self, text: &str, path: &str) {
        if text.len() > STRING_BYTES {
            self.report(path, IssueCode::Limit);
        }
    }

    /// Applies the limits and the reserved names to a value.
    ///
    /// `path` is one shared buffer: a copy for every value would let a small document with long
    /// field names cost gigabytes of copying.
    fn value(&mut self, value: &Value, path: &mut String, depth: usize) {
        self.nodes += 1;
        if self.nodes > NODES {
            if self.nodes == NODES + 1 {
                self.report(path.as_str(), IssueCode::Limit);
            }
            return;
        }
        match value {
            Value::String(text) => self.text(text, path),
            Value::Array(items) => {
                // Only a segment of a configuration can list so many.
                let members =
                    depth == 3 && path.starts_with("segments.") && path.ends_with(".members");
                let most = if members { MEMBERS } else { ITEMS };
                if depth > DOCUMENT_DEPTH || items.len() > most {
                    return self.report(path.as_str(), IssueCode::Limit);
                }
                for (i, item) in items.iter().enumerate() {
                    self.child(item, path, i, depth);
                }
            }
            Value::Object(fields) => self.fields(fields, path, depth),
            Value::Null | Value::Bool(_) | Value::Number(_) => {}
        }
    }

    /// Checks one entry of a list or an object, and leaves the path as it was.
    fn child(&mut self, value: &Value, path: &mut String, key: impl fmt::Display, depth: usize) {
        let length = path.len();
        if length > 0 {
            path.push('.');
        }
        path.push_str(&key.to_string());
        self.value(value, path, depth + 1);
        path.truncate(length);
    }

    /// Applies the limits and the reserved names to the fields of an object.
    pub(crate) fn fields(&mut self, fields: &Map<String, Value>, path: &mut String, depth: usize) {
        if depth > DOCUMENT_DEPTH || fields.len() > FEATURES {
            return self.report(path.as_str(), IssueCode::Limit);
        }
        for (name, field) in fields {
            if unsafe_key(name) {
                self.report(path.as_str(), IssueCode::UnsafeJson);
            } else if name.len() > STRING_BYTES {
                self.report(path.as_str(), IssueCode::Limit);
            } else {
                self.child(field, path, name, depth);
            }
        }
    }
}

/// Names that JavaScript objects give a meaning of their own.
pub(crate) fn unsafe_key(name: &str) -> bool {
    matches!(name, "__proto__" | "constructor" | "prototype")
}

pub(crate) fn join(path: &str, key: impl fmt::Display) -> String {
    if path.is_empty() {
        key.to_string()
    } else {
        format!("{path}.{key}")
    }
}

/// Reads a number as the double every implementation compares.
pub(crate) fn number(value: &Value) -> Option<f64> {
    value.as_f64()
}

/// Reads an integer that a double represents exactly.
pub(crate) fn integer(value: &Value) -> Option<f64> {
    number(value).filter(|n| n.fract() == 0.0 && n.abs() <= MAX_INTEGER)
}

/// Structural equality. `Value` itself tells 1 from 1.0, which hosts may well mix.
pub fn equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(_), Value::Number(_)) => number(a) == number(b),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| equal(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(name, a)| b.get(name).is_some_and(|b| equal(a, b)))
        }
        _ => a == b,
    }
}

/// Parses strict JSON and applies the limits of a document.
pub(crate) fn parse(text: &str) -> Result<Value, Error> {
    let value = parse_json(text)?;
    limited(&value)?;
    Ok(value)
}

/// Applies the limits of a document to a value.
pub(crate) fn limited(value: &Value) -> Result<(), Error> {
    let mut check = Check::default();
    check.value(value, &mut String::new(), 0);
    check.finish()
}

/// Parses strict JSON text: at most 16 MiB, 64 levels deep, and without repeated fields.
///
/// `serde_json` would keep the last of two equal fields without a word, and by default it rounds
/// some decimal numbers differently from JavaScript.
///
/// # Errors
/// The first problem, with an empty path.
pub fn parse_json(text: &str) -> Result<Value, Error> {
    syntax(text).map_err(|code| Error {
        issues: vec![Issue {
            path: String::new(),
            code,
        }],
    })
}

/// Name as JavaScript orders it: array indexes by number, then everything else by UTF-16 units.
fn order(name: &str) -> (u32, Vec<u16>) {
    match name.parse::<u32>() {
        Ok(index) if index < u32::MAX && index.to_string() == name => (index, Vec::new()),
        _ => (u32::MAX, name.encode_utf16().collect()),
    }
}

/// Compares two names by UTF-16 units, as sorting does in JavaScript.
pub(crate) fn by_units(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// Serializes a value in the canonical form of the TypeScript package, byte for byte, so that
/// both compute the same hash.
pub fn canonical_json(value: &Value) -> String {
    let mut out = String::new();
    canonical(value, &mut out);
    out
}

fn canonical(value: &Value, out: &mut String) {
    match value {
        Value::Number(_) => out.push_str(&number_text(number(value).unwrap_or_default())),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical(item, out);
            }
            out.push(']');
        }
        Value::Object(fields) => {
            let mut fields: Vec<_> = fields.iter().collect();
            fields.sort_by_cached_key(|(name, _)| order(name));
            out.push('{');
            for (i, (name, field)) in fields.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&Value::from(name.as_str()).to_string());
                out.push(':');
                canonical(field, out);
            }
            out.push('}');
        }
        Value::Null | Value::Bool(_) | Value::String(_) => out.push_str(&value.to_string()),
    }
}

/// Text of a number in JavaScript.
fn number_text(number: f64) -> String {
    let size = number.abs();
    if number == 0.0 {
        "0".into()
    } else if size >= 1e21 {
        format!("{number:e}").replace('e', "e+")
    } else if size < 1e-6 {
        format!("{number:e}")
    } else {
        number.to_string()
    }
}

fn syntax(text: &str) -> Result<Value, IssueCode> {
    if text.len() > DOCUMENT_BYTES {
        return Err(IssueCode::Limit);
    }
    let mut reader = Reader { text, at: 0 };
    let value = reader.value(0)?;
    reader.space();
    if reader.at < text.len() {
        return Err(IssueCode::UnsafeJson);
    }
    Ok(value)
}

struct Reader<'a> {
    text: &'a str,
    /// Always at a character boundary: only ASCII is stepped over outside of strings.
    at: usize,
}

impl Reader<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.at += 1;
        }
    }

    /// Steps over a token when it comes next.
    fn take(&mut self, token: &str) -> bool {
        let found = self.text.as_bytes()[self.at..].starts_with(token.as_bytes());
        if found {
            self.at += token.len();
        }
        found
    }

    fn expect(&mut self, token: &str) -> Result<(), IssueCode> {
        self.space();
        if self.take(token) {
            Ok(())
        } else {
            Err(IssueCode::UnsafeJson)
        }
    }

    fn value(&mut self, depth: usize) -> Result<Value, IssueCode> {
        self.space();
        match self.peek() {
            Some(b'{' | b'[') if depth > TEXT_DEPTH => Err(IssueCode::Limit),
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => self.string().map(Value::String),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ if self.take("true") => Ok(Value::Bool(true)),
            _ if self.take("false") => Ok(Value::Bool(false)),
            _ if self.take("null") => Ok(Value::Null),
            _ => Err(IssueCode::UnsafeJson),
        }
    }

    fn object(&mut self, depth: usize) -> Result<Value, IssueCode> {
        self.at += 1;
        let mut fields = Map::new();
        self.space();
        if self.take("}") {
            return Ok(Value::Object(fields));
        }
        loop {
            self.space();
            let name = self.string()?;
            self.expect(":")?;
            let value = self.value(depth + 1)?;
            if fields.insert(name, value).is_some() {
                return Err(IssueCode::DuplicateKey);
            }
            self.space();
            if self.take("}") {
                return Ok(Value::Object(fields));
            }
            self.expect(",")?;
        }
    }

    fn array(&mut self, depth: usize) -> Result<Value, IssueCode> {
        self.at += 1;
        let mut items = Vec::new();
        self.space();
        if self.take("]") {
            return Ok(Value::Array(items));
        }
        loop {
            items.push(self.value(depth + 1)?);
            self.space();
            if self.take("]") {
                return Ok(Value::Array(items));
            }
            self.expect(",")?;
        }
    }

    fn string(&mut self) -> Result<String, IssueCode> {
        let start = self.at;
        if !self.take("\"") {
            return Err(IssueCode::UnsafeJson);
        }
        while let Some(byte) = self.peek() {
            self.at += if byte == b'\\' { 2 } else { 1 };
            if byte == b'"' {
                // This also rejects control characters and half surrogate pairs.
                return serde_json::from_str(&self.text[start..self.at])
                    .map_err(|_| IssueCode::UnsafeJson);
            }
        }
        Err(IssueCode::UnsafeJson)
    }

    fn digits(&mut self) -> Result<(), IssueCode> {
        let start = self.at;
        while self.peek().is_some_and(|byte| byte.is_ascii_digit()) {
            self.at += 1;
        }
        if self.at > start {
            Ok(())
        } else {
            Err(IssueCode::UnsafeJson)
        }
    }

    fn number(&mut self) -> Result<Value, IssueCode> {
        let start = self.at;
        self.take("-");
        // Digits after a leading zero are left over, and fail as an unexpected token.
        if !self.take("0") {
            self.digits()?;
        }
        if self.take(".") {
            self.digits()?;
        }
        if self.take("e") || self.take("E") {
            let _ = self.take("+") || self.take("-");
            self.digits()?;
        }
        let number: f64 = self.text[start..self.at]
            .parse()
            .map_err(|_| IssueCode::UnsafeJson)?;
        // Equal numbers get one representation, and -0 becomes 0.
        if number.fract() == 0.0 && number.abs() <= MAX_INTEGER {
            return Ok(Value::from(number as i64));
        }
        Number::from_f64(number)
            .map(Value::Number)
            .ok_or(IssueCode::UnsafeJson)
    }
}
