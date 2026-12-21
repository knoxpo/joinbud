//! Compute contracts read from Rust source.
//!
//! A compute crate marks functions with `#[export]`. This module turns those into a
//! language-neutral interface description, and turns a set of retained export ids back into
//! the Rust entry point that exports exactly those functions. Being eligible never makes a
//! function part of the final binary: only the retained set does.

use crate::route_project::read_regular;
use quote::ToTokens;
use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path};
use syn::{Attribute, Expr, Fields, FnArg, Item, Lit, Meta, Pat, ReturnType, Type, Visibility};

/// Version of the interface description and of the wrapper calling convention.
pub const COMPUTE_ABI: u32 = 2;
const MAX_SOURCE_BYTES: u64 = 1 << 20;
const MAX_SOURCE_FILES: usize = 512;

/// A value that may cross the compute boundary (PRD 16.3).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ComputeType {
    /// `bool`, a TypeScript `boolean`.
    Bool,
    /// `String`, a TypeScript `string`.
    String,
    /// A fixed-width integer of at most 32 bits, a range-checked TypeScript `number`.
    Int {
        /// Rust type name such as `u32`.
        rust: String,
    },
    /// `i64` or `u64`, an exact TypeScript `bigint`.
    BigInt {
        /// Rust type name.
        rust: String,
    },
    /// `f32` or `f64`, a TypeScript `number`.
    Float {
        /// Rust type name.
        rust: String,
    },
    /// `Vec<u8>`, a TypeScript `Uint8Array`.
    Bytes,
    /// `Option<T>`, `T | null`.
    Option {
        /// The present value.
        of: Box<ComputeType>,
    },
    /// `Vec<T>`, `T[]`.
    List {
        /// The element.
        of: Box<ComputeType>,
    },
    /// `Buffer<T>` of a number wider than a byte, the matching TypeScript typed array. On the
    /// wire it is a list; in TypeScript it is copied in and out in one step.
    Buffer {
        /// Rust element type name such as `f64`.
        rust: String,
    },
    /// A struct declared in the same crate, a TypeScript interface.
    Record {
        /// The struct's name.
        name: String,
    },
}

/// One field of a record.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Field {
    /// Name in TypeScript.
    pub name: String,
    /// Name in Rust.
    pub rust: String,
    /// Field type.
    #[serde(rename = "type")]
    pub ty: ComputeType,
    /// Source documentation.
    pub docs: String,
    /// Longest accepted length, from `#[compute(max = N)]`: UTF-8 bytes of a `String`, items
    /// of a `Vec` or `Buffer`. Checked in TypeScript before the call and in Rust when decoding.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<u32>,
    /// A parameter written `&[T]` in Rust: the same list on the wire, read in place.
    #[serde(default, skip_serializing_if = "core::ops::Not::not")]
    pub borrowed: bool,
}

/// One variant of an enum that crosses the boundary.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Variant {
    /// Variant name, the value of `kind` in TypeScript.
    pub name: String,
    /// Source documentation.
    pub docs: String,
    /// Fields in declaration order; empty for a unit variant. Positional fields are named by
    /// their index, `0`, `1` and so on, as in Rust.
    pub fields: Vec<Field>,
}

/// A struct or enum that crosses the boundary.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Record {
    /// Type name, the same on both sides.
    pub name: String,
    /// Source documentation.
    pub docs: String,
    /// Fields of a struct in declaration order; empty for an enum.
    pub fields: Vec<Field>,
    /// Variants of an enum in declaration order; empty for a struct. On the wire an enum is
    /// the variant's index as one byte, then that variant's fields.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub variants: Vec<Variant>,
}

/// A function eligible for a binding.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Export {
    /// Stable identity, `<module>#<rust path>`. It names the binding in every artifact.
    pub id: String,
    /// Name in TypeScript.
    pub name: String,
    /// Path inside the crate, such as `invoices::calculate_total`.
    pub rust: String,
    /// Source documentation.
    pub docs: String,
    /// Parameters in order.
    pub params: Vec<Field>,
    /// Success value.
    pub result: ComputeType,
    /// Error value of a `Result`, when the function returns one.
    pub error: Option<ComputeType>,
    /// Where the function is written.
    #[serde(default)]
    pub origin: Origin,
}

/// Where an item's name is written in its crate.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Origin {
    /// Source file, relative to the crate.
    pub file: String,
    /// Line of the name, counted from 1.
    pub line: u32,
    /// Column of the name in characters, counted from 0.
    pub column: u32,
    /// Length of the name in characters.
    pub length: u32,
}
impl Origin {
    fn of(file: &str, ident: &syn::Ident) -> Self {
        let start = ident.span().start();
        Self {
            file: file.into(),
            line: u32::try_from(start.line).unwrap_or(0),
            column: u32::try_from(start.column).unwrap_or(0),
            length: u32::try_from(ident.to_string().chars().count()).unwrap_or(0),
        }
    }
}

/// Why an annotated item cannot be bound.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Diagnostic {
    /// Source file, relative to the crate.
    pub file: String,
    /// The item, such as `fn parse`.
    pub item: String,
    /// What is unsupported.
    pub message: String,
    /// Where the item is named.
    #[serde(default)]
    pub origin: Origin,
}

/// Everything a compute crate offers.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Interface {
    /// Version of this description.
    pub abi: u32,
    /// Logical module name, used in `virtual:joinbud/compute/<module>`.
    pub module: String,
    /// Eligible functions, sorted by id.
    pub exports: Vec<Export>,
    /// Records the exports mention, sorted by name.
    pub types: Vec<Record>,
    /// Annotated items that were rejected.
    pub diagnostics: Vec<Diagnostic>,
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

fn docs(attrs: &[Attribute]) -> String {
    let mut lines = Vec::new();
    for attr in attrs {
        if let Meta::NameValue(pair) = &attr.meta
            && pair.path.is_ident("doc")
            && let Expr::Lit(value) = &pair.value
            && let Lit::Str(text) = &value.lit
        {
            lines.push(text.value().trim().to_owned());
        }
    }
    lines.join("\n").trim().to_owned()
}

fn has(attrs: &[Attribute], name: &str) -> bool {
    attrs
        .iter()
        .any(|a| a.path().segments.last().is_some_and(|s| s.ident == name))
}

fn derives(attrs: &[Attribute], name: &str) -> bool {
    attrs
        .iter()
        .any(|a| a.path().is_ident("derive") && a.meta.to_token_stream().to_string().contains(name))
}

// `key` is serde's own attribute name: `rename_all` on a struct, `rename_all_fields` on an enum.
fn camel_fields(attrs: &[Attribute], key: &str) -> bool {
    attrs.iter().any(|a| {
        a.path().is_ident("serde")
            && a.meta
                .to_token_stream()
                .to_string()
                .replace(' ', "")
                .contains(&format!("{key}=\"camelCase\""))
    })
}

/// The TypeScript name a Rust function name becomes.
#[must_use]
pub fn camel_name(name: &str) -> String {
    camel(name)
}

fn camel(name: &str) -> String {
    let mut out = String::new();
    let mut upper = false;
    for ch in name.chars() {
        if ch == '_' {
            upper = !out.is_empty();
        } else if upper {
            out.extend(ch.to_uppercase());
            upper = false;
        } else {
            out.push(ch);
        }
    }
    out
}

// Words that cannot name a JavaScript function or parameter. `options` is the extra parameter
// every binding takes.
const RESERVED: &[&str] = &[
    "arguments",
    "await",
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "enum",
    "eval",
    "export",
    "extends",
    "false",
    "finally",
    "for",
    "function",
    "if",
    "implements",
    "import",
    "in",
    "instanceof",
    "interface",
    "let",
    "new",
    "null",
    "options",
    "package",
    "private",
    "protected",
    "public",
    "return",
    "static",
    "super",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "yield",
];

/// The TypeScript name for a Rust identifier, without a raw prefix (`r#type` is `type`).
fn ts_name(ident: &syn::Ident, camel_case: bool, binding: bool) -> Result<String, String> {
    let rust = syn::ext::IdentExt::unraw(ident).to_string();
    let name = if camel_case { camel(&rust) } else { rust };
    if name.is_empty() {
        return Err(format!("`{ident}` has no usable TypeScript name"));
    }
    if binding && RESERVED.contains(&name.as_str()) {
        return Err(format!(
            "`{name}` is a reserved name in TypeScript; rename it"
        ));
    }
    Ok(name)
}

fn distinct(fields: &[Field]) -> Result<(), String> {
    for (at, field) in fields.iter().enumerate() {
        if fields[..at].iter().any(|other| other.name == field.name) {
            return Err(format!("two names become `{}` in TypeScript", field.name));
        }
    }
    Ok(())
}

// Conditional compilation would make the Rust layout differ from the one described to
// TypeScript, so it is refused on anything that crosses the boundary.
fn conditional(attrs: &[Attribute]) -> Result<(), String> {
    if attrs
        .iter()
        .any(|a| a.path().is_ident("cfg") || a.path().is_ident("cfg_attr"))
    {
        return Err("conditional compilation (`cfg`) is not supported on compute items".into());
    }
    Ok(())
}

fn generic_argument(segment: &syn::PathSegment) -> Option<&Type> {
    let syn::PathArguments::AngleBracketed(list) = &segment.arguments else {
        return None;
    };
    match (list.args.len(), list.args.first()) {
        (1, Some(syn::GenericArgument::Type(inner))) => Some(inner),
        _ => None,
    }
}

fn convert(ty: &Type) -> Result<ComputeType, String> {
    let text = || ty.to_token_stream().to_string().replace(' ', "");
    let Type::Path(path) = ty else {
        return Err(format!("`{}` cannot cross the compute boundary", text()));
    };
    if path.qself.is_some() || path.path.segments.len() != 1 {
        return Err(format!("`{}` must be a plain type name", text()));
    }
    let segment = &path.path.segments[0];
    let name = segment.ident.to_string();
    let inner = generic_argument(segment);
    Ok(match (name.as_str(), inner) {
        ("bool", None) => ComputeType::Bool,
        ("String", None) => ComputeType::String,
        ("u8" | "u16" | "u32" | "i8" | "i16" | "i32", None) => ComputeType::Int { rust: name },
        ("u64" | "i64", None) => ComputeType::BigInt { rust: name },
        ("f32" | "f64", None) => ComputeType::Float { rust: name },
        ("usize" | "isize", None) => {
            return Err(format!(
                "`{name}` has a target-dependent size; use a fixed width"
            ));
        }
        ("Option", Some(of)) => ComputeType::Option {
            of: Box::new(convert(of)?),
        },
        ("Vec", Some(of)) => match convert(of)? {
            ComputeType::Int { rust } if rust == "u8" => ComputeType::Bytes,
            of => ComputeType::List { of: Box::new(of) },
        },
        ("Buffer", Some(of)) => match convert(of)? {
            ComputeType::Int { rust } if rust == "u8" => ComputeType::Bytes,
            ComputeType::Int { rust }
            | ComputeType::BigInt { rust }
            | ComputeType::Float { rust } => ComputeType::Buffer { rust },
            _ => return Err(format!("`{}` must hold numbers", text())),
        },
        (_, None) if segment.arguments.is_none() => ComputeType::Record { name },
        _ => return Err(format!("`{}` is not a supported compute type", text())),
    })
}

// `#[compute(max = N)]` on a parameter or field.
fn limit(attrs: &[Attribute], ty: &ComputeType) -> Result<Option<u32>, String> {
    let Some(attr) = attrs.iter().find(|a| a.path().is_ident("compute")) else {
        return Ok(None);
    };
    let mut max = None;
    attr.parse_nested_meta(|meta| {
        if !meta.path.is_ident("max") {
            return Err(meta.error("the only compute option is `max`"));
        }
        max = Some(
            meta.value()?
                .parse::<syn::LitInt>()?
                .base10_parse::<u32>()?,
        );
        Ok(())
    })
    .map_err(|e| e.to_string())?;
    if !matches!(
        ty,
        ComputeType::String
            | ComputeType::Bytes
            | ComputeType::List { .. }
            | ComputeType::Buffer { .. }
    ) {
        return Err("`max` applies to a `String`, `Vec` or `Buffer`".into());
    }
    Ok(max)
}

fn mentions(ty: &ComputeType, out: &mut Vec<String>) {
    match ty {
        ComputeType::Record { name } => out.push(name.clone()),
        ComputeType::Option { of } | ComputeType::List { of } => mentions(of, out),
        _ => {}
    }
}

#[derive(Default)]
struct Found {
    exports: Vec<Export>,
    records: Vec<Record>,
    diagnostics: Vec<Diagnostic>,
}

fn function(module: &str, path: &[String], item: &syn::ItemFn) -> Result<Export, String> {
    let sig = &item.sig;
    if !matches!(item.vis, Visibility::Public(_)) {
        return Err("an exported function must be `pub`".into());
    }
    if !sig.generics.params.is_empty() || sig.asyncness.is_some() || sig.unsafety.is_some() {
        return Err("generic, async and unsafe functions cannot be exported".into());
    }
    let mut params = Vec::new();
    for arg in &sig.inputs {
        let FnArg::Typed(arg) = arg else {
            return Err("methods cannot be exported".into());
        };
        let Pat::Ident(name) = &*arg.pat else {
            return Err("parameters must be plain names".into());
        };
        conditional(&arg.attrs)?;
        let rust = name.ident.to_string();
        // `&[T]` of numbers is a `Vec<T>` to TypeScript; the wrapper lends it to the function.
        let slice = match &*arg.ty {
            Type::Reference(r) if r.mutability.is_none() && r.lifetime.is_none() => {
                match &*r.elem {
                    Type::Slice(slice) => Some(&*slice.elem),
                    _ => None,
                }
            }
            _ => None,
        };
        let ty = match slice {
            None => convert(&arg.ty)?,
            Some(of) => match convert(of)? {
                ComputeType::Int { rust } if rust == "u8" => ComputeType::Bytes,
                of @ (ComputeType::Int { .. }
                | ComputeType::BigInt { .. }
                | ComputeType::Float { .. }) => ComputeType::List { of: Box::new(of) },
                _ => return Err("a `&[T]` parameter must hold numbers".into()),
            },
        };
        params.push(Field {
            name: ts_name(&name.ident, true, true)?,
            rust,
            max: limit(&arg.attrs, &ty)?,
            ty,
            docs: String::new(),
            borrowed: slice.is_some(),
        });
    }
    distinct(&params)?;
    conditional(&item.attrs)?;
    let (result, error) = match &sig.output {
        ReturnType::Default => return Err("an exported function must return a value".into()),
        ReturnType::Type(_, ty) => match &**ty {
            Type::Path(p) if p.path.segments.len() == 1 && p.path.segments[0].ident == "Result" => {
                let syn::PathArguments::AngleBracketed(list) = &p.path.segments[0].arguments else {
                    return Err("`Result` needs a value and an error type".into());
                };
                let mut types = list.args.iter().filter_map(|a| match a {
                    syn::GenericArgument::Type(t) => Some(t),
                    _ => None,
                });
                match (types.next(), types.next()) {
                    (Some(ok), Some(err)) => (convert(ok)?, Some(convert(err)?)),
                    _ => return Err("`Result` needs a value and an error type".into()),
                }
            }
            ty => (convert(ty)?, None),
        },
    };
    let rust = [path, &[sig.ident.to_string()]].concat().join("::");
    Ok(Export {
        id: format!("{module}#{rust}"),
        name: ts_name(&sig.ident, true, true)?,
        rust,
        docs: docs(&item.attrs),
        params,
        result,
        error,
        origin: Origin::default(),
    })
}

// Named fields of a struct or of one enum variant. Variant fields have no visibility of
// their own, so only struct fields are required to be `pub`.
fn named_fields(
    named: &syn::FieldsNamed,
    camel_case: bool,
    public: bool,
) -> Result<Vec<Field>, String> {
    let mut fields = Vec::new();
    for field in &named.named {
        let rust = field
            .ident
            .as_ref()
            .map(ToString::to_string)
            .unwrap_or_default();
        if public && !matches!(field.vis, Visibility::Public(_)) {
            return Err(format!("field `{rust}` must be `pub`"));
        }
        conditional(&field.attrs)?;
        let name = match &field.ident {
            Some(ident) => ts_name(ident, camel_case, false)?,
            None => String::new(),
        };
        let ty = convert(&field.ty)?;
        fields.push(Field {
            name,
            rust,
            max: limit(&field.attrs, &ty)?,
            ty,
            docs: docs(&field.attrs),
            borrowed: false,
        });
    }
    distinct(&fields)?;
    Ok(fields)
}

// Positional fields of an enum variant, named by index as Rust names them.
fn positional_fields(unnamed: &syn::FieldsUnnamed) -> Result<Vec<Field>, String> {
    let mut fields = Vec::new();
    for (index, field) in unnamed.unnamed.iter().enumerate() {
        conditional(&field.attrs)?;
        let ty = convert(&field.ty)?;
        fields.push(Field {
            name: index.to_string(),
            rust: index.to_string(),
            max: limit(&field.attrs, &ty)?,
            ty,
            docs: docs(&field.attrs),
            borrowed: false,
        });
    }
    Ok(fields)
}

fn record(item: &syn::ItemStruct) -> Result<Record, String> {
    let Fields::Named(named) = &item.fields else {
        return Err("a compute type must have named fields".into());
    };
    if !item.generics.params.is_empty() {
        return Err("a compute type cannot be generic".into());
    }
    let fields = named_fields(named, camel_fields(&item.attrs, "rename_all"), true)?;
    conditional(&item.attrs)?;
    Ok(Record {
        name: item.ident.to_string(),
        docs: docs(&item.attrs),
        fields,
        variants: Vec::new(),
    })
}

// An enum becomes a TypeScript union discriminated by `kind`. A variant's named fields keep
// their names; positional fields are `0`, `1` and so on.
fn union(item: &syn::ItemEnum) -> Result<Record, String> {
    if !item.generics.params.is_empty() {
        return Err("a compute type cannot be generic".into());
    }
    if item.variants.is_empty() || item.variants.len() > 256 {
        return Err("a compute enum needs between 1 and 256 variants".into());
    }
    let camel_case = camel_fields(&item.attrs, "rename_all_fields");
    let mut variants = Vec::new();
    for variant in &item.variants {
        conditional(&variant.attrs)?;
        let fields = match &variant.fields {
            Fields::Unit => Vec::new(),
            Fields::Named(named) => named_fields(named, camel_case, false)?,
            Fields::Unnamed(unnamed) => positional_fields(unnamed)?,
        };
        if fields.iter().any(|f| f.name == "kind") {
            return Err(format!(
                "variant `{}` has a field named `kind`, which names the variant in TypeScript",
                variant.ident
            ));
        }
        variants.push(Variant {
            name: variant.ident.to_string(),
            docs: docs(&variant.attrs),
            fields,
        });
    }
    conditional(&item.attrs)?;
    Ok(Record {
        name: item.ident.to_string(),
        docs: docs(&item.attrs),
        fields: Vec::new(),
        variants,
    })
}

fn items(module: &str, file: &str, path: &mut Vec<String>, list: &[Item], found: &mut Found) {
    for item in list {
        let (label, ident, outcome) = match item {
            Item::Fn(f) if has(&f.attrs, "export") => (
                format!("fn {}", f.sig.ident),
                &f.sig.ident,
                function(module, path, f).map(|mut e| {
                    e.origin = Origin::of(file, &f.sig.ident);
                    found.exports.push(e)
                }),
            ),
            Item::Struct(s) if derives(&s.attrs, "ComputeType") => (
                format!("struct {}", s.ident),
                &s.ident,
                record(s).map(|r| found.records.push(r)),
            ),
            Item::Enum(e) if derives(&e.attrs, "ComputeType") => (
                format!("enum {}", e.ident),
                &e.ident,
                union(e).map(|r| found.records.push(r)),
            ),
            Item::Mod(m) => {
                // A conditionally compiled module (tests, usually) exports nothing.
                if conditional(&m.attrs).is_ok()
                    && let Some((_, inner)) = &m.content
                {
                    path.push(m.ident.to_string());
                    items(module, file, path, inner, found);
                    path.pop();
                }
                continue;
            }
            _ => continue,
        };
        if let Err(message) = outcome {
            found.diagnostics.push(Diagnostic {
                file: file.into(),
                item: label,
                message,
                origin: Origin::of(file, ident),
            });
        }
    }
}

fn sources(dir: &Path, out: &mut Vec<std::path::PathBuf>) -> io::Result<()> {
    let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<_, _>>()?;
    entries.sort_by_key(fs::DirEntry::path);
    for entry in entries {
        let path = entry.path();
        // Links are not followed: a crate cannot pull in source from outside itself.
        let kind = entry.file_type()?;
        if kind.is_dir() {
            sources(&path, out)?;
        } else if kind.is_file() && path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
            if out.len() > MAX_SOURCE_FILES {
                return Err(invalid("compute crate has too many source files"));
            }
        }
    }
    Ok(())
}

// ponytail: the module path comes from the file path (`src/a/b.rs` is `a::b`). `#[path]`
// attributes and private modules are not resolved; rustc reports those when the generated
// entry is compiled. Resolve the real module tree if that proves too late.
fn module_path(src: &Path, file: &Path) -> Vec<String> {
    let relative = file.strip_prefix(src).unwrap_or(file).with_extension("");
    let mut parts: Vec<String> = relative
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    if parts
        .last()
        .is_some_and(|last| last == "lib" || last == "mod")
    {
        parts.pop();
    }
    parts
}

fn package_name(manifest: &str) -> Option<String> {
    let mut in_package = false;
    for line in manifest.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_package = line == "[package]";
        } else if in_package
            && let Some(rest) = line.strip_prefix("name")
            && let Some(value) = rest.trim_start().strip_prefix('=')
        {
            return Some(value.trim().trim_matches('"').to_owned());
        }
    }
    None
}

/// Read the compute interface of the crate at `root`.
///
/// # Errors
/// Fails when the crate cannot be read, a source file does not parse, two exports share a
/// TypeScript name, or an export mentions a type that is not a compute type in this crate.
pub fn discover(root: &Path) -> io::Result<Interface> {
    let manifest = String::from_utf8(read_regular(&root.join("Cargo.toml"), MAX_SOURCE_BYTES)?)
        .map_err(|_| invalid("Cargo.toml is not UTF-8"))?;
    let package =
        package_name(&manifest).ok_or_else(|| invalid("Cargo.toml has no package name"))?;
    let module = package.replace('-', "_");
    if module.is_empty()
        || !module
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return Err(invalid("compute crate name must be an identifier"));
    }
    let src = root.join("src");
    let mut files = Vec::new();
    sources(&src, &mut files)?;
    let mut found = Found::default();
    for file in files {
        let text = String::from_utf8(read_regular(&file, MAX_SOURCE_BYTES)?)
            .map_err(|_| invalid(format!("{} is not UTF-8", file.display())))?;
        let name = file
            .strip_prefix(root)
            .unwrap_or(&file)
            .to_string_lossy()
            .replace('\\', "/");
        let parsed = syn::parse_file(&text).map_err(|e| invalid(format!("{name}: {e}")))?;
        items(
            &module,
            &name,
            &mut module_path(&src, &file),
            &parsed.items,
            &mut found,
        );
    }
    found.exports.sort_by(|a, b| a.id.cmp(&b.id));
    found.records.sort_by(|a, b| a.name.cmp(&b.name));
    for pair in found.records.windows(2) {
        if pair[0].name == pair[1].name {
            return Err(invalid(format!(
                "two compute types are named `{}`",
                pair[0].name
            )));
        }
    }
    // Each export also has a `<name>Sync` form, and the module exports `ready`.
    let mut names: Vec<String> = found
        .exports
        .iter()
        .flat_map(|e| [e.name.clone(), format!("{}Sync", e.name)])
        .chain(["ready".to_owned()])
        .collect();
    names.sort_unstable();
    if let Some(pair) = names.windows(2).find(|pair| pair[0] == pair[1]) {
        return Err(invalid(format!(
            "two exports are named `{}` in TypeScript",
            pair[0]
        )));
    }
    let mut used = Vec::new();
    for export in &found.exports {
        for field in &export.params {
            mentions(&field.ty, &mut used);
        }
        mentions(&export.result, &mut used);
        if let Some(error) = &export.error {
            mentions(error, &mut used);
        }
    }
    let mut next = 0;
    while next < used.len() {
        let name = used[next].clone();
        next += 1;
        let record = found
            .records
            .iter()
            .find(|r| r.name == name)
            .ok_or_else(|| {
                invalid(format!(
                    "`{name}` is used by an export but does not derive ComputeType"
                ))
            })?;
        for field in record
            .fields
            .iter()
            .chain(record.variants.iter().flat_map(|v| &v.fields))
        {
            let before = used.len();
            mentions(&field.ty, &mut used);
            // A type that mentions itself would never finish; keep each name once.
            let fresh: Vec<String> = used.drain(before..).collect();
            for name in fresh {
                if !used.contains(&name) {
                    used.push(name);
                }
            }
        }
    }
    found.records.retain(|r| used.contains(&r.name));
    // A value's wire layout is its type's fields written out in full, so a type that contains
    // itself has none. Refusing it also bounds how deeply any value can nest.
    for record in &found.records {
        let mut reach = Vec::new();
        let mut next = 0;
        let mut current = record;
        loop {
            for field in current
                .fields
                .iter()
                .chain(current.variants.iter().flat_map(|v| &v.fields))
            {
                let before = reach.len();
                mentions(&field.ty, &mut reach);
                let fresh: Vec<String> = reach.drain(before..).collect();
                for name in fresh {
                    if !reach.contains(&name) {
                        reach.push(name);
                    }
                }
            }
            let Some(name) = reach.get(next) else { break };
            next += 1;
            if *name == record.name {
                return Err(invalid(format!(
                    "compute type `{name}` contains itself; recursive types cannot cross the boundary"
                )));
            }
            let Some(found) = found.records.iter().find(|r| r.name == *name) else {
                break;
            };
            current = found;
        }
    }
    Ok(Interface {
        abi: COMPUTE_ABI,
        module,
        exports: found.exports,
        types: found.records,
        diagnostics: found.diagnostics,
    })
}

/// What kind of artifact an entry is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    /// A WebAssembly module: one exported wrapper per binding.
    Wasm,
    /// A native executable that serves calls over standard input and output.
    Process,
}

/// Rust source of the application entry that serves exactly `live`, drawn from every crate
/// in `interfaces`: one link target for the application, however many crates it has.
///
/// For WebAssembly each wrapper is exported under its binding id, so the artifact's export
/// list can be compared with the manifest directly, and the entry also exports `jb_alloc` and
/// `jb_free` for argument and reply buffers. For a process the entry is a `main` that
/// dispatches on the binding id. Either way a wrapper decodes the arguments, calls the
/// function and encodes its value or its error.
///
/// # Errors
/// Fails when `live` names an id the interface does not offer: the manifest and the crate
/// have drifted apart, and linking would silently drop a binding the application calls.
pub fn entry(interfaces: &[Interface], live: &[String], kind: EntryKind) -> Result<String, String> {
    let mut ids: Vec<&String> = live.iter().collect();
    ids.sort();
    ids.dedup();
    let mut out = String::from(
        "// Generated by Joinbud. Exports only the bindings that retained application code calls.\n",
    );
    if ids.is_empty() && kind == EntryKind::Wasm {
        return Ok(out);
    }
    out.push_str("#![allow(clippy::missing_safety_doc)]\n\nuse joinbud_compute::{Wire, rt};\n");
    if kind == EntryKind::Wasm {
        out.push_str(
            "\n#[unsafe(no_mangle)]\npub extern \"C\" fn jb_alloc(len: usize) -> *mut u8 {\n    rt::alloc(len)\n}\n\n\
             #[unsafe(no_mangle)]\npub unsafe extern \"C\" fn jb_free(ptr: *mut u8, len: usize) {\n    unsafe { rt::free(ptr, len) }\n}\n",
        );
    }
    let mut arms = String::new();
    for (index, id) in ids.iter().enumerate() {
        // Several crates link into the one artifact; an id names its crate before the `#`.
        let (interface, export) = interfaces
            .iter()
            .find_map(|i| i.exports.iter().find(|e| &&e.id == id).map(|e| (i, e)))
            .ok_or_else(|| format!("unknown compute export `{id}`"))?;
        let names: Vec<String> = (0..export.params.len()).map(|i| format!("a{i}")).collect();
        let takes: String = names
            .iter()
            .zip(&export.params)
            .map(|(n, param)| {
                let take = if param.borrowed {
                    "rt::slice(input)?"
                } else {
                    "Wire::take(input)?"
                };
                match param.max {
                    None => format!("        let {n} = {take};\n"),
                    Some(max) => format!(
                        "        let {n} = joinbud_compute::limit({take}, {max}, {:?})?;\n",
                        format!("`{}`: longer than {max}", param.name)
                    ),
                }
            })
            .collect();
        let arguments: Vec<String> = names
            .iter()
            .zip(&export.params)
            .map(|(n, param)| format!("{}{n}", if param.borrowed { "&" } else { "" }))
            .collect();
        let call = format!(
            "{}::{}({})",
            interface.module,
            export.rust,
            arguments.join(", ")
        );
        let reply = if export.error.is_some() {
            format!(
                "match {call} {{\n            Ok(value) => rt::ok(&value),\n            Err(error) => rt::domain(&error),\n        }}"
            )
        } else {
            format!("rt::ok(&{call})")
        };
        out.push_str(&format!(
            "\nfn jb_run_{index}(input: &mut joinbud_compute::Reader<'_>) -> Result<Vec<u8>, joinbud_compute::WireError> {{\n{takes}        input.finish()?;\n        Ok({reply})\n}}\n"
        ));
        match kind {
            EntryKind::Wasm => out.push_str(&format!(
                "\n#[unsafe(export_name = {id:?})]\npub unsafe extern \"C\" fn jb_export_{index}(ptr: *mut u8, len: usize) -> u64 {{\n    unsafe {{ rt::call(ptr, len, jb_run_{index}) }}\n}}\n"
            )),
            EntryKind::Process => {
                arms.push_str(&format!("        {id:?} => rt::reply(input, jb_run_{index}),\n"));
            }
        }
    }
    if kind == EntryKind::Process {
        out.push_str(&format!(
            "\nfn main() -> std::io::Result<()> {{\n    rt::serve(|id, input| {{\n        Some(match id {{\n{}            _ => return None,\n        }})\n    }})\n}}\n",
            arms.replace("        ", "            ")
        ));
    }
    Ok(out)
}

// How one crate depends on joinbud-compute, as `cargo metadata` reports it, written back as
// a dependency value. Cargo has already resolved table forms, workspace inheritance and
// relative paths, so every way of writing the dependency is read the same.
fn sdk_spec(dependency: &serde_json::Value) -> Option<String> {
    if let Some(path) = dependency["path"].as_str() {
        return Some(format!("{{ path = {path:?} }}"));
    }
    let source = dependency["source"].as_str()?;
    if let Some(git) = source.strip_prefix("git+") {
        let git = git.split('#').next().unwrap_or(git);
        let (url, query) = git.split_once('?').unwrap_or((git, ""));
        let pin = query
            .split('&')
            .filter_map(|pair| pair.split_once('='))
            .find(|(key, _)| matches!(*key, "tag" | "rev" | "branch"))
            .map_or_else(String::new, |(key, value)| format!(", {key} = {value:?}"));
        return Some(format!("{{ git = {url:?}{pin} }}"));
    }
    dependency["req"].as_str().map(|req| format!("{req:?}"))
}

/// Cargo manifest of the generated entry crate: it depends on every compute crate in `roots`
/// and on the joinbud-compute they use. Runs `cargo metadata`, so it needs cargo, and is only
/// called when a compute module is about to be compiled.
///
/// # Errors
/// Fails when cargo cannot describe a crate, or a crate does not depend on joinbud-compute.
pub fn entry_manifest(roots: &[&Path], kind: EntryKind) -> io::Result<String> {
    let mut dependencies = String::new();
    let mut sdk = None;
    for root in roots {
        let root = root.canonicalize()?;
        let output = std::process::Command::new("cargo")
            .args([
                "metadata",
                "--no-deps",
                "--format-version",
                "1",
                "--manifest-path",
            ])
            .arg(root.join("Cargo.toml"))
            .output()
            .map_err(|e| invalid(format!("Compute needs cargo: {e}")))?;
        if !output.status.success() {
            return Err(invalid(format!(
                "cargo could not read {}: {}",
                root.display(),
                String::from_utf8_lossy(&output.stderr).trim()
            )));
        }
        let metadata: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|_| invalid("cargo metadata is not JSON"))?;
        // A crate inside a workspace is listed with the other members.
        let package = metadata["packages"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|p| {
                p["manifest_path"]
                    .as_str()
                    .and_then(|m| Path::new(m).parent()?.canonicalize().ok())
                    .is_some_and(|dir| dir == root)
            })
            .ok_or_else(|| invalid(format!("{} is not a cargo package", root.display())))?;
        let name = package["name"].as_str().unwrap_or_default();
        let spec = package["dependencies"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|d| d["name"] == "joinbud-compute" && d["kind"].is_null())
            .and_then(sdk_spec)
            .ok_or_else(|| invalid(format!("{name} must depend on joinbud-compute")))?;
        sdk.get_or_insert(spec);
        dependencies.push_str(&format!(
            "{name} = {{ path = {:?} }}\n",
            root.display().to_string()
        ));
    }
    let sdk = sdk.ok_or_else(|| invalid("no compute crate was given"))?;
    let wasm = kind == EntryKind::Wasm;
    Ok(format!(
        "[workspace]\n\n[package]\nname = \"joinbud-compute-entry\"\nversion = \"0.0.0\"\nedition = \"2024\"\n\n{}[dependencies]\n{dependencies}joinbud-compute = {sdk}\n\n[profile.release]\n{}lto = true\nstrip = true\n",
        if wasm {
            "[lib]\ncrate-type = [\"cdylib\"]\n\n"
        } else {
            ""
        },
        if wasm {
            "opt-level = \"s\"\npanic = \"abort\"\n"
        } else {
            ""
        },
    ))
}

fn typed_array(rust: &str) -> Option<&'static str> {
    Some(match rust {
        "u16" => "Uint16Array",
        "u32" => "Uint32Array",
        "i8" => "Int8Array",
        "i16" => "Int16Array",
        "i32" => "Int32Array",
        "u64" => "BigUint64Array",
        "i64" => "BigInt64Array",
        "f32" => "Float32Array",
        "f64" => "Float64Array",
        _ => return None,
    })
}

/// The TypeScript type a compute type is declared as. `inner` is true inside another type,
/// where a union needs brackets.
#[must_use]
pub fn ts_type(ty: &ComputeType, inner: bool) -> String {
    match ty {
        ComputeType::Buffer { rust } => typed_array(rust).unwrap_or("never").into(),
        ComputeType::Bool => "boolean".into(),
        ComputeType::String => "string".into(),
        ComputeType::Int { .. } | ComputeType::Float { .. } => "number".into(),
        ComputeType::BigInt { .. } => "bigint".into(),
        ComputeType::Bytes => "Uint8Array".into(),
        ComputeType::List { of } => format!("{}[]", ts_type(of, true)),
        ComputeType::Record { name } => name.clone(),
        ComputeType::Option { of } => {
            let union = format!("{} | null", ts_type(of, true));
            if inner { format!("({union})") } else { union }
        }
    }
}

// A top-level list of numbers may also be passed as the matching typed array, which is
// copied in one step instead of element by element.
fn param_type(ty: &ComputeType) -> String {
    let plain = ts_type(ty, false);
    let ComputeType::List { of } = ty else {
        return plain;
    };
    match &**of {
        ComputeType::Int { rust } | ComputeType::Float { rust } | ComputeType::BigInt { rust } => {
            typed_array(rust).map_or(plain.clone(), |array| format!("{plain} | {array}"))
        }
        _ => plain,
    }
}

fn range(ty: &ComputeType) -> Option<String> {
    match ty {
        ComputeType::Int { rust } | ComputeType::BigInt { rust } => Some(format!(
            "Rust `{rust}`: an integer in that type's range, checked before the call."
        )),
        ComputeType::Float { rust } => Some(format!("Rust `{rust}`.")),
        ComputeType::Buffer { rust } => Some(format!(
            "Rust `Buffer<{rust}>`: copied whole in each direction; the caller keeps its own array."
        )),
        ComputeType::Option { of } | ComputeType::List { of } => range(of),
        _ => None,
    }
}

// What TypeScript's type does not say about a parameter or field.
fn notes(field: &Field) -> Option<String> {
    let limit = field
        .max
        .map(|max| format!("At most {max} long, checked before the call."));
    match (range(&field.ty), limit) {
        (Some(a), Some(b)) => Some(format!("{a} {b}")),
        (a, b) => a.or(b),
    }
}

fn comment(indent: &str, lines: &[String], out: &mut String) {
    let lines: Vec<&str> = lines
        .iter()
        .flat_map(|l| l.lines())
        .filter(|l| !l.trim().is_empty())
        .collect();
    match lines.as_slice() {
        [] => {}
        [one] => out.push_str(&format!("{indent}/** {} */\n", one.replace("*/", "* /"))),
        many => {
            out.push_str(&format!("{indent}/**\n"));
            for line in many {
                out.push_str(&format!("{indent} * {}\n", line.replace("*/", "* /")));
            }
            out.push_str(&format!("{indent} */\n"));
        }
    }
}

/// TypeScript declarations for `virtual:joinbud/compute/<module>`.
///
/// Documentation comes from the Rust source, with the Rust numeric type added where
/// TypeScript's `number` or `bigint` says less than the contract does. The text depends only
/// on the interface, so the same crate always yields the same file.
pub fn declarations(interface: &Interface) -> String {
    let module = &interface.module;
    let mut out = format!(
        "// Generated by Joinbud from the `{module}` compute crate (ABI {}). Edit the Rust source, not this file.\n\
         declare module 'virtual:joinbud/compute/{module}' {{\n",
        interface.abi
    );
    out.push_str(
        "  /** Per-call controls. */\n  export interface ComputeCallOptions {\n    \
         /** Cancels the call. A queued call never starts; a running background call is stopped; a call running on this thread finishes but its result is dropped. */\n    \
         signal?: AbortSignal;\n    \
         /** Run in the shared compute worker so this thread stays responsive. A call with a `signal` or a `timeoutMs` runs there unless this is `false`. */\n    \
         background?: boolean;\n    \
         /** Stop the call and reject with `TIMEOUT` after this many milliseconds. */\n    \
         timeoutMs?: number;\n  }\n",
    );
    for record in &interface.types {
        comment("  ", std::slice::from_ref(&record.docs), &mut out);
        if !record.variants.is_empty() {
            // A union discriminated by `kind`; each variant's documentation sits on its member.
            out.push_str(&format!("  export type {} =\n", record.name));
            for variant in &record.variants {
                comment("    ", std::slice::from_ref(&variant.docs), &mut out);
                out.push_str(&format!("    | {{ kind: '{}'", variant.name));
                for field in &variant.fields {
                    out.push_str(&format!("; {}: {}", field.name, ts_type(&field.ty, false)));
                }
                out.push_str(" }\n");
            }
            out.push_str("    ;\n");
            continue;
        }
        out.push_str(&format!("  export interface {} {{\n", record.name));
        for field in &record.fields {
            let mut lines = vec![field.docs.clone()];
            lines.extend(notes(field));
            comment("    ", &lines, &mut out);
            out.push_str(&format!(
                "    {}: {};\n",
                field.name,
                ts_type(&field.ty, false)
            ));
        }
        out.push_str("  }\n");
    }
    for export in &interface.exports {
        let mut lines = vec![export.docs.clone()];
        for param in &export.params {
            if let Some(note) = notes(param) {
                lines.push(format!("@param {} - {note}", param.name));
            }
        }
        lines.push(if export.error.is_some() {
            "@returns The result. Rejects with a `ComputeError`: `DOMAIN_ERROR` carries the function's own error.".into()
        } else {
            "@returns The result. Rejects with a `ComputeError` when the call cannot be made.".into()
        });
        comment("  ", &lines, &mut out);
        let params: Vec<String> = export
            .params
            .iter()
            .map(|p| format!("{}: {}", p.name, param_type(&p.ty)))
            .chain(["options?: ComputeCallOptions".to_owned()])
            .collect();
        out.push_str(&format!(
            "  export function {}({}): Promise<{}>;\n",
            export.name,
            params.join(", "),
            ts_type(&export.result, false)
        ));
        out.push_str(&format!(
            "  /** `{name}` without a promise, on this thread. Await `ready()` once first. It cannot be cancelled or moved to the worker, and throws a `ComputeError`. */\n  export function {name}Sync({}): {};\n",
            params[..params.len() - 1].join(", "),
            ts_type(&export.result, false),
            name = export.name,
        ));
    }
    out.push_str(
        "  /** Load the module on this thread, so the `Sync` forms can be called. */\n  export function ready(): Promise<void>;\n",
    );
    out.push_str("}\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../compute/fixtures/accounting")
    }

    #[test]
    fn names_that_cannot_cross_are_reported_not_exported() {
        let dir = std::env::temp_dir().join(format!("joinbud-names-{}", std::process::id()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"names\"\n").unwrap();
        fs::write(
            dir.join("src/lib.rs"),
            r#"
            #[export] pub fn delete(v: u32) -> u32 { v }
            #[export] pub fn clash(a_b: u32, a__b: u32) -> u32 { a_b + a__b }
            #[export] pub fn takes(options: u32) -> u32 { options }
            #[export] #[cfg(feature = "x")] pub fn gated(v: u32) -> u32 { v }
            #[export] pub fn fine(r#type: u32, source: u32) -> u32 { r#type + source }
            #[derive(ComputeType)] pub struct Gated { pub a: u32, #[cfg(feature = "x")] pub b: u32 }
            #[derive(ComputeType)] #[serde(rename_all = "camelCase")]
            pub struct Twice { pub a_b: u32, pub a__b: u32 }
            #[cfg(test)] mod tests { #[export] pub fn hidden(v: u32) -> u32 { v } }
            "#,
        )
        .unwrap();
        let found = discover(&dir).unwrap();
        fs::remove_dir_all(&dir).unwrap();
        let exported: Vec<_> = found.exports.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(exported, ["fine"]);
        let params: Vec<_> = found.exports[0]
            .params
            .iter()
            .map(|p| p.name.as_str())
            .collect();
        assert_eq!(params, ["type", "source"]);
        assert!(found.types.is_empty());
        let refused: Vec<_> = found.diagnostics.iter().map(|d| d.item.as_str()).collect();
        assert_eq!(
            refused,
            [
                "fn delete",
                "fn clash",
                "fn takes",
                "fn gated",
                "struct Gated",
                "struct Twice"
            ]
        );
    }

    #[test]
    fn limits_buffers_positional_fields_and_recursion() {
        let found = discover(&fixture()).unwrap();
        let export = |name: &str| found.exports.iter().find(|e| e.name == name).unwrap();
        assert_eq!(export("tally").params[0].max, Some(4));
        assert_eq!(
            export("scaled").result,
            ComputeType::Buffer { rust: "f64".into() }
        );
        let text = declarations(&found);
        assert!(text.contains("| { kind: 'Rect'; 0: number; 1: number }"));
        assert!(text.contains("scaled(values: Float64Array, factor: number, options?: ComputeCallOptions): Promise<Float64Array>"));
        assert!(text.contains("At most 8 long, checked before the call."));
        let entry = entry(&[found], &["accounting#tally".into()], EntryKind::Wasm).unwrap();
        assert!(entry.contains("joinbud_compute::limit(Wire::take(input)?, 4, "));

        let dir = std::env::temp_dir().join(format!("joinbud-limits-{}", std::process::id()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"limits\"\n").unwrap();
        fs::write(
            dir.join("src/lib.rs"),
            "#[export] pub fn wide(#[compute(max = 2)] v: u32) -> u32 { v }\n\
             #[export] pub fn words(v: Buffer<String>) -> u32 { 0 }\n",
        )
        .unwrap();
        let refused = discover(&dir).unwrap();
        assert!(refused.exports.is_empty());
        assert_eq!(refused.diagnostics.len(), 2);
        fs::write(
            dir.join("src/lib.rs"),
            "#[derive(ComputeType)] pub struct Tree { pub children: Vec<Branch> }\n\
             #[derive(ComputeType)] pub enum Branch { Leaf, Node(Tree) }\n\
             #[export] pub fn depth(tree: Tree) -> u32 { 0 }\n",
        )
        .unwrap();
        let error = discover(&dir).unwrap_err().to_string();
        fs::remove_dir_all(&dir).unwrap();
        assert!(error.contains("contains itself"), "{error}");
    }

    #[test]
    fn reads_eligible_exports_types_and_documentation() {
        let found = discover(&fixture()).unwrap();
        assert_eq!(found.module, "accounting");
        let ids: Vec<_> = found.exports.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(
            ids,
            [
                "accounting#area",
                "accounting#calculate_average",
                "accounting#calculate_total",
                "accounting#discounted",
                "accounting#echo",
                "accounting#explode",
                "accounting#keep_values",
                "accounting#kept_average",
                "accounting#scale",
                "accounting#scaled",
                "accounting#spin",
                "accounting#tally"
            ]
        );
        // An enum: variants in order, fields renamed, and its error enum found through `Result`.
        let discount = found.types.iter().find(|t| t.name == "Discount").unwrap();
        let variants: Vec<_> = discount.variants.iter().map(|v| v.name.as_str()).collect();
        assert_eq!(variants, ["None", "Fixed", "Percent"]);
        assert_eq!(discount.variants[1].fields[0].name, "amountMinor");
        assert!(found.types.iter().any(|t| t.name == "DiscountError"));
        let declared = declarations(&found);
        assert!(declared.contains("    | { kind: 'Fixed'; amountMinor: bigint }\n"));
        assert!(declared.contains("calculateAverage(values: number[] | Float64Array, options"));
        let total = &found.exports[2];
        assert_eq!(total.name, "calculateTotal");
        assert_eq!(
            total.params[0].ty,
            ComputeType::Record {
                name: "TotalInput".into()
            }
        );
        assert_eq!(total.error, Some(ComputeType::String));
        assert!(total.docs.starts_with("Multiplies quantity by unit price"));
        let input = found.types.iter().find(|t| t.name == "TotalInput").unwrap();
        assert_eq!(input.fields[1].name, "unitPriceMinor");
        assert_eq!(
            input.fields[1].ty,
            ComputeType::BigInt { rust: "i64".into() }
        );
        assert_eq!(
            found.exports[1].params[0].ty,
            ComputeType::List {
                of: Box::new(ComputeType::Float { rust: "f64".into() })
            }
        );
        let sample = found.types.iter().find(|t| t.name == "Sample").unwrap();
        assert_eq!(sample.fields[8].ty, ComputeType::Bytes);
        assert!(found.diagnostics.is_empty());
    }

    #[test]
    fn rejects_unsupported_signatures_with_a_reason() {
        let dir = std::env::temp_dir().join(format!("jb-compute-{}", std::process::id()));
        fs::create_dir_all(dir.join("src/nested")).unwrap();
        fs::write(dir.join("Cargo.toml"), "[package]\nname = \"bad-case\"\n").unwrap();
        fs::write(
            dir.join("src/lib.rs"),
            "#[export] pub fn size(n: usize) -> u32 { 0 }\n\
             #[export] pub fn borrowed(s: &str) -> u32 { 0 }\n\
             #[export] fn private() -> u32 { 0 }\n\
             #[export] pub fn generic<T>(t: T) -> u32 { 0 }\n\
             #[export] pub fn fine(n: u8) -> Option<Vec<u8>> { None }\n",
        )
        .unwrap();
        fs::write(
            dir.join("src/nested/mod.rs"),
            "#[export] pub fn deep() -> bool { true }\n",
        )
        .unwrap();
        let found = discover(&dir).unwrap();
        fs::remove_dir_all(&dir).unwrap();
        let ids: Vec<_> = found.exports.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, ["bad_case#fine", "bad_case#nested::deep"]);
        assert_eq!(
            found.exports[0].result,
            ComputeType::Option {
                of: Box::new(ComputeType::Bytes)
            }
        );
        let rejected: Vec<_> = found.diagnostics.iter().map(|d| d.item.as_str()).collect();
        assert_eq!(
            rejected,
            ["fn size", "fn borrowed", "fn private", "fn generic"]
        );
        assert!(found.diagnostics[0].message.contains("target-dependent"));
    }

    #[test]
    fn entry_exports_only_the_live_set() {
        let found = discover(&fixture()).unwrap();
        let wasm = EntryKind::Wasm;
        let source = entry(
            std::slice::from_ref(&found),
            &["accounting#calculate_total".into()],
            wasm,
        )
        .unwrap();
        assert!(source.contains("export_name = \"accounting#calculate_total\""));
        assert!(source.contains("match accounting::calculate_total(a0)"));
        assert!(source.contains("pub extern \"C\" fn jb_alloc"));
        assert!(!source.contains("calculate_average"));
        let two = entry(
            std::slice::from_ref(&found),
            &["accounting#scale".into()],
            wasm,
        )
        .unwrap();
        assert!(two.contains("accounting::scale(a0, a1)"));
        // No live binding: no wrappers and no allocator either.
        assert_eq!(
            entry(std::slice::from_ref(&found), &[], wasm)
                .unwrap()
                .lines()
                .count(),
            1
        );
        assert!(
            entry(
                std::slice::from_ref(&found),
                &["accounting#missing".into()],
                wasm
            )
            .is_err()
        );
        // A process entry dispatches on the id and exports nothing by name.
        let process = entry(
            std::slice::from_ref(&found),
            &["accounting#scale".into()],
            EntryKind::Process,
        )
        .unwrap();
        assert!(process.contains("\"accounting#scale\" => rt::reply(input, jb_run_0)"));
        assert!(process.contains("fn main() -> std::io::Result<()>"));
        assert!(!process.contains("jb_alloc"));
    }

    #[test]
    fn declarations_are_documented_and_deterministic() {
        let found = discover(&fixture()).unwrap();
        let text = declarations(&found);
        assert_eq!(text, declarations(&discover(&fixture()).unwrap()));
        assert!(text.contains("declare module 'virtual:joinbud/compute/accounting' {"));
        assert!(text.contains("    unitPriceMinor: bigint;"));
        assert!(text.contains("    list: (string | null)[];"));
        assert!(text.contains("    data: Uint8Array;"));
        assert!(text.contains(
            "  export function scale(value: bigint, factor: number, options?: ComputeCallOptions): Promise<bigint>;"
        ));
        assert!(text.contains("Multiplies quantity by unit price"));
        assert!(text.contains("@param factor - Rust `u32`"));
        // DOC-06: every exported function and every interface carries documentation.
        let lines: Vec<&str> = text.lines().collect();
        for (i, line) in lines.iter().enumerate() {
            if line.starts_with("  export ") {
                assert!(
                    lines[i - 1].trim_end().ends_with("*/"),
                    "undocumented: {line}"
                );
            }
        }
    }
}

/// One `import ... from 'virtual:joinbud/compute/<module>'` in a TypeScript file.
#[derive(Debug, PartialEq)]
pub struct BindingImport {
    /// The compute module named by the import.
    pub module: String,
    /// Byte range of the module specifier, quotes included.
    pub source: (usize, usize),
    /// Each imported binding: its TypeScript name and the byte range of its specifier.
    pub names: Vec<(String, (usize, usize))>,
}

/// The compute bindings a TypeScript file imports, and which of them, if any, the byte
/// `offset` touches: at its import or at any reference to it. Namespace imports are listed
/// without names.
#[must_use]
pub fn binding_imports(
    path: &Path,
    text: &str,
    offset: Option<usize>,
) -> (Vec<BindingImport>, Option<(String, String)>) {
    use oxc_ast::ast::{ImportDeclarationSpecifier, Statement};
    const PREFIX: &str = "virtual:joinbud/compute/";
    let mut imports = Vec::new();
    let mut at = None;
    let Ok(kind) = oxc_span::SourceType::from_path(path) else {
        return (imports, at);
    };
    // Cheap exit for the files that import no compute module, which is nearly all of them.
    if !text.contains(PREFIX) {
        return (imports, at);
    }
    let checked = crate::checkable(path, text);
    let alloc = oxc_allocator::Allocator::default();
    let parsed = oxc_parser::Source::from_str(crate::bounded(&checked), kind, &alloc).parse();
    let semantic = oxc_semantic::SemanticBuilder::new()
        .build(&parsed.program)
        .semantic;
    let inside = |span: oxc_span::Span| {
        offset.is_some_and(|o| (span.start as usize..=span.end as usize).contains(&o))
    };
    // The symbol the offset refers to, when it sits on an identifier.
    struct At<'s> {
        offset: usize,
        scoping: &'s oxc_semantic::Scoping,
        symbol: Option<oxc_semantic::SymbolId>,
    }
    impl<'a> oxc_ast_visit::Visit<'a> for At<'_> {
        fn visit_identifier_reference(&mut self, id: &oxc_ast::ast::IdentifierReference<'a>) {
            if (id.span.start as usize..=id.span.end as usize).contains(&self.offset) {
                self.symbol = id
                    .reference_id
                    .get()
                    .and_then(|r| self.scoping.get_reference(r).symbol_id());
            }
        }
    }
    let mut referred = At {
        offset: offset.unwrap_or(usize::MAX),
        scoping: semantic.scoping(),
        symbol: None,
    };
    oxc_ast_visit::Visit::visit_program(&mut referred, &parsed.program);
    for stmt in &parsed.program.body {
        let Statement::ImportDeclaration(import) = stmt else {
            continue;
        };
        let Some(module) = import
            .source
            .value
            .as_str()
            .and_then(|s| s.strip_prefix(PREFIX))
        else {
            continue;
        };
        let mut names = Vec::new();
        for spec in import.specifiers.iter().flatten() {
            let ImportDeclarationSpecifier::ImportSpecifier(spec) = spec else {
                continue;
            };
            let name = spec.imported.name().to_string();
            let symbol = spec.local.symbol_id.get();
            let touched = inside(spec.span) || (symbol.is_some() && symbol == referred.symbol);
            if touched {
                at = Some((module.to_string(), name.clone()));
            }
            names.push((name, (spec.span.start as usize, spec.span.end as usize)));
        }
        let source = import.source.span;
        imports.push(BindingImport {
            module: module.into(),
            source: (source.start as usize, source.end as usize),
            names,
        });
    }
    (imports, at)
}
