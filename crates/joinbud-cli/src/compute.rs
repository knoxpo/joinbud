//! LSP-20: Rust compute bridges in the editor. Rust semantics stay with rust-analyzer and
//! TypeScript's with its own server; this adds only what crosses the boundary: why an
//! annotated item is not exported, where a binding is written, and whether the generated
//! bindings still match the Rust source.
use crate::documents::Encoding;
use joinbud_analysis::compute::{self, EntryKind, Origin};
use serde_json::{Value, json};
use std::io::{self, Write};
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

/// `joinbud compute check <crate-dir>...`: whether every annotated item of each crate can be
/// bound, and whether bindings already generated in `app` still match the Rust source.
/// Each problem is one `path:line:column: message` line on `err`; each readable crate gets a
/// summary line on `out`. Returns whether everything is in order.
pub(crate) fn check(
    app: &Path,
    dirs: &[&str],
    out: &mut impl Write,
    err: &mut impl Write,
) -> io::Result<bool> {
    let mut ok = true;
    for dir in dirs {
        let found = match compute::discover(&app.join(dir)) {
            Ok(found) => found,
            Err(error) => {
                writeln!(err, "{dir}: cannot read the compute crate: {error}")?;
                ok = false;
                continue;
            }
        };
        for d in &found.diagnostics {
            // Columns are stored from 0; compilers and editors print them from 1.
            writeln!(
                err,
                "{}:{}:{}: {} is not exported to TypeScript: {}",
                Path::new(dir).join(&d.file).display(),
                d.origin.line,
                d.origin.column + 1,
                d.item,
                d.message
            )?;
        }
        let generated = format!(".joinbud/compute/{}.d.ts", found.module);
        let stale = app.join(&generated).exists()
            && read(&app.join(&generated)).as_deref() != Some(&compute::declarations(&found));
        if stale {
            writeln!(
                err,
                "{generated}: stale: older than the Rust source in {dir}. Run the build or the development server to regenerate it."
            )?;
        }
        ok &= found.diagnostics.is_empty() && !stale;
        writeln!(out, "{}: {} exports", found.module, found.exports.len())?;
    }
    Ok(ok)
}

/// `joinbud compute inspect <crate-dir>... [--json]`: each crate's module and exports as
/// TypeScript sees them, or with `json` the interfaces themselves as one JSON array.
///
/// # Errors
/// Fails when a crate cannot be read. Rejected items are not an error here: `check` reports them.
pub(crate) fn inspect(
    app: &Path,
    dirs: &[&str],
    json: bool,
    out: &mut impl Write,
) -> io::Result<()> {
    let mut found = Vec::new();
    for dir in dirs {
        found.push(compute::discover(&app.join(dir)).map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("{dir}: cannot read the compute crate: {error}"),
            )
        })?);
    }
    if json {
        return writeln!(out, "{}", serde_json::to_string_pretty(&found)?);
    }
    for interface in &found {
        writeln!(
            out,
            "{} (virtual:joinbud/compute/{})",
            interface.module, interface.module
        )?;
        for export in &interface.exports {
            let params: Vec<String> = export
                .params
                .iter()
                .map(|p| format!("{}: {}", p.name, compute::ts_type(&p.ty, false)))
                .collect();
            writeln!(
                out,
                "  {}  {}({}) -> {}  error: {}",
                export.id,
                export.name,
                params.join(", "),
                compute::ts_type(&export.result, false),
                export
                    .error
                    .as_ref()
                    .map_or_else(|| "none".into(), |e| compute::ts_type(e, false))
            )?;
        }
    }
    Ok(())
}

/// The names of the functions a WebAssembly module exports, read from its export section.
/// `None` when the bytes are not a module this reader understands.
fn exported_functions(wasm: &[u8]) -> Option<Vec<String>> {
    fn leb(bytes: &[u8], at: &mut usize) -> Option<usize> {
        let (mut value, mut shift) = (0usize, 0u32);
        loop {
            let byte = *bytes.get(*at)?;
            *at += 1;
            value |= usize::from(byte & 0x7f).checked_shl(shift)?;
            if byte & 0x80 == 0 {
                return Some(value);
            }
            shift += 7;
        }
    }
    if wasm.get(..8)? != b"\0asm\x01\0\0\0" {
        return None;
    }
    let mut at = 8;
    let mut names = Vec::new();
    while at < wasm.len() {
        let id = wasm[at];
        at += 1;
        let size = leb(wasm, &mut at)?;
        let end = at.checked_add(size)?;
        if id == 7 {
            for _ in 0..leb(wasm, &mut at)? {
                let length = leb(wasm, &mut at)?;
                let name = wasm.get(at..at.checked_add(length)?)?;
                at += length;
                let kind = *wasm.get(at)?;
                at += 1;
                leb(wasm, &mut at)?;
                if kind == 0 {
                    names.push(String::from_utf8(name.to_vec()).ok()?);
                }
            }
        }
        at = end;
    }
    Some(names)
}

/// `joinbud compute build <crate-dir>... [--out <file>] [--optimize[=<wasm-opt>]]`: every
/// eligible export of the named crates linked into one WebAssembly module, for hosting it
/// yourself with `provideCompute` or for tests. `joinbud build` links only the exports the
/// application calls. Writes the module to `file` (default
/// `.joinbud/compute/build/compute.wasm` in `app`) and prints its path, size and export ids
/// on `out`. `optimize` names Binaryen's `wasm-opt`, which then runs on the linked module.
/// The module's own export list is read back and must be exactly the ids printed.
///
/// # Errors
/// Fails when a crate cannot be read, when no crate has an export, when cargo cannot compile
/// the module, when the optimizer is asked for and fails, or when the module does not export
/// exactly the eligible functions.
pub(crate) fn build(
    app: &Path,
    dirs: &[&str],
    file: Option<&str>,
    optimize: Option<&str>,
    out: &mut impl Write,
) -> io::Result<()> {
    let roots: Vec<PathBuf> = dirs.iter().map(|dir| app.join(dir)).collect();
    let mut found = Vec::new();
    for (dir, root) in dirs.iter().zip(&roots) {
        found.push(compute::discover(root).map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("{dir}: cannot read the compute crate: {error}"),
            )
        })?);
    }
    let ids: Vec<String> = found
        .iter()
        .flat_map(|i| i.exports.iter().map(|e| e.id.clone()))
        .collect();
    if ids.is_empty() {
        return Err(io::Error::other(format!(
            "{}: no item is exported to TypeScript. Run joinbud compute check to see why.",
            dirs.join(", ")
        )));
    }
    let entry = app.join(".joinbud/compute/build");
    let target = app.join(".joinbud/compute/target");
    std::fs::create_dir_all(entry.join("src"))?;
    let roots: Vec<&Path> = roots.iter().map(PathBuf::as_path).collect();
    std::fs::write(
        entry.join("Cargo.toml"),
        compute::entry_manifest(&roots, EntryKind::Wasm)?,
    )?;
    std::fs::write(
        entry.join("src/lib.rs"),
        compute::entry(&found, &ids, EntryKind::Wasm).map_err(io::Error::other)?,
    )?;
    let built = std::process::Command::new("cargo")
        .args(["build", "--release", "--target", "wasm32-unknown-unknown"])
        .arg("--target-dir")
        .arg(&target)
        .current_dir(&entry)
        // Cargo reports on stderr; nothing of its own may reach the listing on stdout.
        .stdout(std::process::Stdio::null())
        .status();
    if !built.is_ok_and(|status| status.success()) {
        return Err(io::Error::other(
            "Compiling the compute module failed. It needs cargo and the wasm32 target (rustup target add wasm32-unknown-unknown).",
        ));
    }
    let mut linked = target.join("wasm32-unknown-unknown/release/joinbud_compute_entry.wasm");
    if let Some(tool) = optimize {
        // Beside cargo's output, never over it. The features are the ones Rust's wasm32
        // baseline uses; Binaryen rejects the module unless told.
        let tuned = linked.with_extension("wasm.opt");
        let ran = std::process::Command::new(tool)
            .args(["-Os", "--strip-debug"])
            .arg(&linked)
            .arg("-o")
            .arg(&tuned)
            .args([
                "--enable-bulk-memory",
                "--enable-nontrapping-float-to-int",
                "--enable-sign-ext",
                "--enable-mutable-globals",
            ])
            .stdout(std::process::Stdio::null())
            .status();
        if !ran.is_ok_and(|status| status.success()) {
            return Err(io::Error::other(format!(
                "Optimizing the compute module with {tool} failed. Install Binaryen or drop --optimize."
            )));
        }
        linked = tuned;
    }
    // PRD 14.5 step 8: what was linked is what was asked for.
    let mut exported: Vec<String> = exported_functions(&std::fs::read(&linked)?)
        .ok_or_else(|| io::Error::other("The linked compute module could not be read back"))?
        .into_iter()
        .filter(|name| name != "jb_alloc" && name != "jb_free")
        .collect();
    exported.sort_unstable();
    let mut expected = ids.clone();
    expected.sort_unstable();
    if exported != expected {
        return Err(io::Error::other(format!(
            "The linked compute module exports ({}) but the crates declare ({})",
            exported.join(", "),
            expected.join(", ")
        )));
    }
    let file = file.map_or_else(|| entry.join("compute.wasm"), |file| app.join(file));
    let bytes = std::fs::copy(&linked, &file)?;
    writeln!(out, "{}  {bytes} bytes", file.display())?;
    for id in ids {
        writeln!(out, "{id}")?;
    }
    Ok(())
}

/// The `compute` commands, on the standard streams and relative to the current directory.
pub(crate) fn run(args: &[&str]) -> io::Result<()> {
    let app = std::env::current_dir()?;
    let json = args.contains(&"--json");
    match args {
        ["check", dirs @ ..] if !dirs.is_empty() && !json => {
            if check(
                &app,
                dirs,
                &mut io::stdout().lock(),
                &mut io::stderr().lock(),
            )? {
                Ok(())
            } else {
                Err(io::Error::other("compute check failed"))
            }
        }
        ["inspect", rest @ ..] if rest.iter().any(|a| *a != "--json") => {
            let dirs: Vec<&str> = rest.iter().copied().filter(|a| *a != "--json").collect();
            inspect(&app, &dirs, json, &mut io::stdout().lock())
        }
        ["build", rest @ ..] => {
            let usage = || {
                crate::components::usage(
                    "usage: joinbud compute build <crate-dir>... [--out <file>] [--optimize[=<wasm-opt>]]",
                )
            };
            let (mut dirs, mut file, mut optimize) = (Vec::new(), None, None);
            let mut rest = rest.iter().copied();
            while let Some(arg) = rest.next() {
                if arg == "--out" {
                    file = Some(rest.next().ok_or_else(usage)?);
                } else if arg == "--optimize" {
                    optimize = Some("wasm-opt");
                } else if let Some(tool) = arg.strip_prefix("--optimize=") {
                    optimize = Some(tool);
                } else if arg.starts_with("--") {
                    return Err(usage());
                } else {
                    dirs.push(arg);
                }
            }
            if dirs.is_empty() {
                return Err(usage());
            }
            build(&app, &dirs, file, optimize, &mut io::stdout().lock())
        }
        _ => Err(crate::components::usage(
            "usage: joinbud compute check <crate-dir>... | joinbud compute inspect <crate-dir>... [--json] | joinbud compute build <crate-dir>... [--out <file>] [--optimize[=<wasm-opt>]]",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn check_and_inspect_report_exports_rejections_and_stale_bindings() {
        let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let fixture = ["compute/fixtures/accounting"];
        let (mut out, mut err) = (Vec::new(), Vec::new());
        assert!(check(&repo, &fixture, &mut out, &mut err).unwrap());
        let summary = String::from_utf8(out).unwrap();
        assert!(summary.starts_with("accounting: "), "{summary}");
        assert!(summary.trim_end().ends_with(" exports"), "{summary}");
        assert!(err.is_empty(), "{}", String::from_utf8_lossy(&err));

        let mut out = Vec::new();
        inspect(&repo, &fixture, false, &mut out).unwrap();
        let text = String::from_utf8(out).unwrap();
        assert!(text.starts_with("accounting (virtual:joinbud/compute/accounting)\n"));
        assert!(
            text.contains("calculateTotal(input: TotalInput) -> TotalOutput  error: string"),
            "{text}"
        );
        assert!(
            text.contains("calculateAverage(values: number[]) -> number  error: none"),
            "{text}"
        );
        let mut out = Vec::new();
        inspect(&repo, &fixture, true, &mut out).unwrap();
        let json: Value = serde_json::from_slice(&out).unwrap();
        assert_eq!(json[0]["module"], "accounting");
        assert_eq!(
            serde_json::from_value::<compute::Interface>(json[0].clone()).unwrap(),
            compute::discover(&repo.join(fixture[0])).unwrap()
        );

        let app =
            std::env::temp_dir().join(format!("joinbud-compute-check-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&app);
        std::fs::create_dir_all(app.join("native/src")).unwrap();
        std::fs::create_dir_all(app.join(".joinbud/compute")).unwrap();
        let write = |file: &str, text: &str| std::fs::write(app.join(file), text).unwrap();
        write("native/Cargo.toml", "[package]\nname = \"native\"\n");
        write(
            "native/src/lib.rs",
            "#[export]\npub fn fine(n: u8) -> u8 { n }\n\n#[export]\npub fn generic<T>(t: T) -> u32 { 0 }\n",
        );
        let (mut out, mut err) = (Vec::new(), Vec::new());
        assert!(!check(&app, &["native", "absent"], &mut out, &mut err).unwrap());
        assert_eq!(String::from_utf8(out).unwrap(), "native: 1 exports\n");
        let lines = String::from_utf8(err).unwrap();
        let file = Path::new("native").join("src/lib.rs");
        assert!(
            lines.starts_with(&format!(
                "{}:5:8: fn generic is not exported",
                file.display()
            )),
            "{lines}"
        );
        assert!(
            lines.contains("\nabsent: cannot read the compute crate"),
            "{lines}"
        );
        // Rejections do not fail inspect; a crate that cannot be read does.
        inspect(&app, &["native"], false, &mut Vec::new()).unwrap();
        assert!(inspect(&app, &["absent"], true, &mut Vec::new()).is_err());

        // A crate with nothing rejected still fails once its generated declarations differ.
        write(
            "native/src/lib.rs",
            "#[export]\npub fn fine(n: u8) -> u8 { n }\n",
        );
        let current = compute::declarations(&compute::discover(&app.join("native")).unwrap());
        write(".joinbud/compute/native.d.ts", &current);
        assert!(check(&app, &["native"], &mut Vec::new(), &mut Vec::new()).unwrap());
        write(".joinbud/compute/native.d.ts", "// from an earlier build\n");
        let mut err = Vec::new();
        assert!(!check(&app, &["native"], &mut Vec::new(), &mut err).unwrap());
        let lines = String::from_utf8(err).unwrap();
        assert!(
            lines.starts_with(".joinbud/compute/native.d.ts: stale"),
            "{lines}"
        );
        let _ = std::fs::remove_dir_all(&app);
    }

    #[test]
    fn build_links_every_export_into_one_wasm_module() {
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../compute/fixtures/accounting");
        let app =
            std::env::temp_dir().join(format!("joinbud-compute-build-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&app);
        std::fs::create_dir_all(app.join("empty/src")).unwrap();
        std::fs::write(
            app.join("empty/Cargo.toml"),
            "[package]\nname = \"empty\"\n",
        )
        .unwrap();
        std::fs::write(app.join("empty/src/lib.rs"), "pub fn private() {}\n").unwrap();
        // Nothing to link is refused before cargo is asked for anything.
        let refused = build(&app, &["empty"], None, None, &mut Vec::new()).unwrap_err();
        assert!(
            refused
                .to_string()
                .starts_with("empty: no item is exported")
        );
        assert!(!app.join(".joinbud").exists());

        std::fs::create_dir_all(app.join("out")).unwrap();
        let mut out = Vec::new();
        build(
            &app,
            &[fixture.to_str().unwrap()],
            Some("out/all.wasm"),
            None,
            &mut out,
        )
        .unwrap();
        let wasm = std::fs::read(app.join("out/all.wasm")).unwrap();
        assert!(wasm.starts_with(b"\0asm"));
        let text = String::from_utf8(out).unwrap();
        let mut lines = text.lines();
        assert_eq!(
            lines.next().unwrap(),
            format!(
                "{}  {} bytes",
                app.join("out/all.wasm").display(),
                wasm.len()
            )
        );
        let ids: Vec<String> = compute::discover(&fixture)
            .unwrap()
            .exports
            .into_iter()
            .map(|e| e.id)
            .collect();
        assert_eq!(lines.collect::<Vec<_>>(), ids);
        // The module was read back: its functions are the ids and the two memory helpers.
        let mut functions = exported_functions(&wasm).unwrap();
        functions.retain(|name| name != "jb_alloc" && name != "jb_free");
        functions.sort_unstable();
        assert_eq!(functions, ids);
        assert_eq!(exported_functions(b"not a module"), None);

        // An optimizer that is asked for and missing fails the build.
        let missing = build(
            &app,
            &[fixture.to_str().unwrap()],
            None,
            Some("joinbud-no-such-optimizer"),
            &mut Vec::new(),
        )
        .unwrap_err();
        assert!(
            missing
                .to_string()
                .starts_with("Optimizing the compute module")
        );
        // Binaryen itself, where it is installed: a smaller module with the same exports.
        if std::process::Command::new("wasm-opt")
            .arg("--version")
            .output()
            .is_ok_and(|o| o.status.success())
        {
            build(
                &app,
                &[fixture.to_str().unwrap()],
                Some("out/small.wasm"),
                Some("wasm-opt"),
                &mut Vec::new(),
            )
            .unwrap();
            let small = std::fs::read(app.join("out/small.wasm")).unwrap();
            assert!(small.len() < wasm.len());
            let mut functions = exported_functions(&small).unwrap();
            functions.retain(|name| name != "jb_alloc" && name != "jb_free");
            functions.sort_unstable();
            assert_eq!(functions, ids);
        }
        let _ = std::fs::remove_dir_all(&app);
    }
}
