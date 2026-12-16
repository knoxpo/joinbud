//! LSP-20: Rust compute bridges in the editor. Rust semantics stay with rust-analyzer and
//! TypeScript's with its own server; this adds only what crosses the boundary: why an
//! annotated item is not exported, where a binding is written, and whether the generated
//! bindings still match the Rust source.
use crate::documents::Encoding;
use joinbud_analysis::compute::{self, Origin};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use url::Url;

fn ancestor(file: &Path, workspace: &Path, marks: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    file.parent()?
        .ancestors()
        .take_while(|p| p.starts_with(workspace))
        .find(|p| marks(p))
        .map(Path::to_owned)
}

// Everything read here is named by the repository, so it is bounded and must be a regular
// file: a link to a device or a huge file must not stall or exhaust the server.
const LIMIT: u64 = 4 << 20;
fn read(path: &Path) -> Option<String> {
    String::from_utf8(joinbud_analysis::route_project::read_regular(path, LIMIT).ok()?).ok()
}

fn position(text: &str, line: u32, column: u32, encoding: Encoding) -> Value {
    let units: usize = text
        .lines()
        .nth(line.saturating_sub(1) as usize)
        .unwrap_or("")
        .chars()
        .take(column as usize)
        .map(|c| encoding.units(c))
        .sum();
    json!({"line":line.saturating_sub(1),"character":units})
}

fn range(text: &str, origin: &Origin, encoding: Encoding) -> Value {
    json!({"start":position(text,origin.line,origin.column,encoding),
           "end":position(text,origin.line,origin.column+origin.length,encoding)})
}

fn item(range: Value, severity: u8, code: &str, message: String) -> Value {
    json!({"range":range,"severity":severity,"code":code,"source":"joinbud","message":message})
}

/// The crate a compute module was generated from, as the bundler plugin recorded it beside
/// the generated declarations.
fn origin_of(package: &Path, module: &str, workspace: &Path) -> Option<PathBuf> {
    if !module
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return None;
    }
    let record = read(&package.join(format!(".joinbud/compute/{module}.json")))?;
    let value: Value = serde_json::from_str(&record).ok()?;
    // The record is a file in the repository: it must not point the server outside the
    // folder the editor opened.
    let root = package.join(value["crate"].as_str()?).canonicalize().ok()?;
    root.starts_with(workspace.canonicalize().ok()?)
        .then_some(root)
}

/// Diagnostics for a Rust file of a compute crate: each annotated item that cannot be bound.
/// They describe the saved crate, like `cargo check`; an unsaved edit shows after saving.
fn rust(file: &Path, text: &str, workspace: &Path, encoding: Encoding) -> Vec<Value> {
    let depends =
        |dir: &Path| read(&dir.join("Cargo.toml")).is_some_and(|m| m.contains("joinbud-compute"));
    let Some(root) = ancestor(file, workspace, depends) else {
        return vec![];
    };
    let (Ok(found), Ok(inside)) = (compute::discover(&root), file.strip_prefix(&root)) else {
        return vec![];
    };
    let inside = inside.to_string_lossy().replace('\\', "/");
    found
        .diagnostics
        .iter()
        .filter(|d| d.file == inside)
        .map(|d| {
            item(
                range(text, &d.origin, encoding),
                2,
                "JB-COMPUTE-001",
                format!("{} is not exported to TypeScript: {}", d.item, d.message),
            )
        })
        .collect()
}

/// Diagnostics for a TypeScript file that imports compute bindings: the contract status.
fn typescript(file: &Path, text: &str, workspace: &Path, encoding: Encoding) -> Vec<Value> {
    let (imports, _) = compute::binding_imports(file, text, None);
    let Some(package) = ancestor(file, workspace, |p| p.join("package.json").is_file()) else {
        return vec![];
    };
    let span = |(start, end): (usize, usize)| json!({"start":crate::routes::pos(text,start,encoding),"end":crate::routes::pos(text,end,encoding)});
    let mut items = Vec::new();
    for import in imports {
        // No record yet: the build has never run, and TypeScript already reports the import.
        let Some(root) = origin_of(&package, &import.module, workspace) else {
            continue;
        };
        let Ok(found) = compute::discover(&root) else {
            items.push(item(
                span(import.source),
                2,
                "JB-COMPUTE-002",
                format!(
                    "The Rust crate for `{}` cannot be read; its bindings may be out of date.",
                    import.module
                ),
            ));
            continue;
        };
        let generated = package.join(format!(".joinbud/compute/{}.d.ts", import.module));
        if read(&generated).as_deref() != Some(&compute::declarations(&found)) {
            items.push(item(span(import.source), 2, "JB-COMPUTE-002", format!("The generated bindings for `{}` are older than its Rust source. Run the build or the development server to regenerate them.", import.module)));
        }
        for (name, at) in import.names {
            if found.exports.iter().any(|e| e.name == name) {
                continue;
            }
            let why = found
                .diagnostics
                .iter()
                .find(|d| {
                    d.item
                        .strip_prefix("fn ")
                        .is_some_and(|f| compute::camel_name(f) == name)
                })
                .map_or_else(
                    || "the crate has no exported function of that name".to_string(),
                    |d| d.message.clone(),
                );
            items.push(item(
                span(at),
                1,
                "JB-COMPUTE-003",
                format!(
                    "`{name}` is not exported by the Rust crate `{}`: {why}",
                    import.module
                ),
            ));
        }
    }
    items
}

/// Compute diagnostics for one document, to add to whatever else the server reports.
pub(crate) fn diagnostics(
    file: &Path,
    text: &str,
    workspace: &Path,
    encoding: Encoding,
) -> Vec<Value> {
    if file.extension().is_some_and(|e| e == "rs") {
        rust(file, text, workspace, encoding)
    } else {
        typescript(file, text, workspace, encoding)
    }
}

/// Where the Rust function behind the binding at `offset` is written.
pub(crate) fn definition(
    file: &Path,
    text: &str,
    offset: usize,
    workspace: &Path,
    encoding: Encoding,
) -> Option<Value> {
    let (_, at) = compute::binding_imports(file, text, Some(offset));
    let (module, name) = at?;
    let package = ancestor(file, workspace, |p| p.join("package.json").is_file())?;
    let root = origin_of(&package, &module, workspace)?;
    let found = compute::discover(&root).ok()?;
    let export = found.exports.iter().find(|e| e.name == name)?;
    let target = root.join(&export.origin.file);
    let source = read(&target)?;
    Some(
        json!({"uri":Url::from_file_path(&target).ok()?.as_str(),"range":range(&source,&export.origin,encoding)}),
    )
}
