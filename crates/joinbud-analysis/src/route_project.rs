//! Read a package's reachable local source graph without evaluating manifests or application code.
use super::routes::{self, Catalog};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    fs,
    io::{self, Read},
    path::{Component, Path, PathBuf},
    sync::Arc,
};
const EXTENSIONS: &[&str] = &["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"];
fn source_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|s| EXTENSIONS.contains(&s))
}
fn normalized(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            _ => out.push(c.as_os_str()),
        }
    }
    out
}
pub(crate) fn resolve_module(
    from: &Path,
    spec: &str,
    exists: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    if !spec.starts_with("./") && !spec.starts_with("../") {
        return None;
    }
    let raw = normalized(&from.parent()?.join(spec));
    let mut candidates = vec![raw.clone()];
    if raw.extension().is_none()
        || raw
            .extension()
            .is_some_and(|e| matches!(e.to_str(), Some("js" | "jsx" | "cjs" | "mjs")))
    {
        for ext in EXTENSIONS {
            candidates.push(raw.with_extension(ext));
        }
        if raw.extension().is_none() {
            for ext in EXTENSIONS {
                candidates.push(raw.join("index").with_extension(ext));
            }
        }
    }
    candidates.into_iter().find(|p| exists(p))
}
/// In-memory sources selected by the editor. Files absent from this map are read from disk.
pub type Overlays = BTreeMap<PathBuf, (Arc<str>, i32)>;
/// A catalog with the exact source texts and document versions used to produce it.
pub struct ProjectRoutes {
    /// Analyzed route declarations, references, and proven findings.
    pub catalog: Catalog,
    /// Reachable source text keyed by absolute path, with open-document version when present.
    pub files: BTreeMap<PathBuf, (Arc<str>, Option<i32>)>,
}
fn member(file: &Path, root: &Path) -> bool {
    if !file.starts_with(root) {
        return false;
    }
    for dir in file
        .parent()
        .into_iter()
        .flat_map(Path::ancestors)
        .take_while(|p| *p != root)
    {
        if dir.join("package.json").is_file() {
            return false;
        }
    }
    true
}
/// The route `files` directory, if it is an application subdirectory: never the root, `..`, an
/// absolute path, or a link resolving outside the application, so nothing outside is listed.
fn files_dir(root: &Path, dir: &str) -> Option<PathBuf> {
    let dir = normalized(&root.join(dir));
    let (real_dir, real_root) = (dir.canonicalize().ok()?, root.canonicalize().ok()?);
    (dir.starts_with(root)
        && dir != root
        && real_dir.starts_with(&real_root)
        && real_dir != real_root)
        .then_some(dir)
}
fn collect_sources(dir: &Path, depth: usize, out: &mut VecDeque<PathBuf>) {
    // ponytail: depth/count bounds mirror the generator's limits; the graph walk enforces bytes.
    if depth > 48 || out.len() > 2048 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<_> = entries.filter_map(|e| e.ok().map(|e| e.path())).collect();
    paths.sort();
    for path in paths {
        // The graph walk rejects more than 2048 files; stop queueing past that bound.
        if out.len() > 2048 {
            return;
        }
        let hidden = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with('.') || n == "node_modules");
        if hidden {
            continue;
        }
        if path.is_dir() && !path.is_symlink() {
            collect_sources(&path, depth + 1, out);
        } else if source_file(&path) {
            out.push_back(path);
        }
    }
}
/// Per-workspace syntax and symbol cache. Only unchanged, reachable source text is reused.
#[derive(Default)]
pub struct Cache {
    modules: BTreeMap<PathBuf, (Arc<str>, routes::Module)>,
}
/// Load a declared application source entry and its reachable imports.
/// Roots: the explicit `entry`, else the first of package `source`/`module`/`main` and conventional
/// `src/` entries; plus the `joinbud.routes.json` `entry`, every module under its `files`.
/// Every root follows the same workspace boundary and resolution rules. Open editor buffers
/// replace saved text but never add roots, so the CLI and the editor analyze one graph.
///
/// # Errors
/// Returns an error for an invalid package, unavailable entry, unreadable source, or exceeded graph limit.
pub fn load(
    root: &Path,
    entry: Option<&Path>,
    overlays: &Overlays,
    cache: &mut Cache,
    cancelled: &dyn Fn() -> bool,
) -> io::Result<ProjectRoutes> {
    let manifest: Value =
        serde_json::from_slice(&read_regular(&root.join("package.json"), 1 << 20)?)?;
    let participates = [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
    ]
    .iter()
    .any(|k| {
        [
            "router", "di", "react", "signals", "compiler", "vite", "forms", "resource", "store",
            "http", "interop", "devtools", "ssr",
        ]
        .iter()
        .any(|name| manifest[k].get(format!("@joinbud/{name}")).is_some())
    });
    if !participates {
        return Err(io::Error::other(
            "this package does not declare a supported Joinbud dependency",
        ));
    }
    // The CLI, compiler and editor resolve one configured graph: an explicit editor entry,
    // then `joinbud.routes.json`, then conventional package entries.
    let config: Value = read_regular(&root.join("joinbud.routes.json"), 65536)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(Value::Null);
    let candidates: Vec<_> = if let Some(path) = entry {
        vec![normalized(&root.join(path))]
    } else {
        let mut values: Vec<PathBuf> = ["source", "module", "main"]
            .iter()
            .filter_map(|k| manifest[k].as_str())
            .map(|p| normalized(&root.join(p)))
            .collect();
        for p in [
            "src/index.ts",
            "src/main.tsx",
            "src/index.tsx",
            "src/main.ts",
            "index.ts",
            "index.tsx",
        ] {
            values.push(root.join(p));
        }
        values
    };
    let exists = |p: &Path| overlays.contains_key(p) || p.is_file();
    let mut pending: VecDeque<_> = candidates
        .into_iter()
        .find(|p| member(p, root) && source_file(p) && exists(p))
        .into_iter()
        .collect();
    // The configured route entry and file-authored routes are roots of their own: an app
    // entry need not import them, and they must not replace it (providers live there).
    if let Some(path) = config["entry"].as_str() {
        let path = normalized(&root.join(path));
        if member(&path, root) && source_file(&path) && exists(&path) && !pending.contains(&path) {
            pending.push_back(path);
        }
    }
    if let Some(dir) = config["files"]
        .as_str()
        .and_then(|dir| files_dir(root, dir))
    {
        collect_sources(&dir, 0, &mut pending);
    }
    if pending.is_empty() {
        return Err(io::Error::other(
            "no source entry found; set \"entry\" in joinbud.routes.json",
        ));
    }
    let mut seen = BTreeSet::new();
    let mut files = BTreeMap::new();
    let mut modules = BTreeMap::new();
    let mut total = 0;
    let real_root = root.canonicalize()?;
    while let Some(file) = pending.pop_front() {
        if cancelled() {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                "route request superseded",
            ));
        }
        if !seen.insert(file.clone()) || !member(&file, root) {
            continue;
        }
        if !source_file(&file) {
            continue;
        }
        let (text, version) = if let Some((s, v)) = overlays.get(&file) {
            (s.clone(), Some(*v))
        } else {
            let path = file.canonicalize()?;
            if !path.starts_with(&real_root) || !fs::metadata(&path)?.is_file() {
                continue;
            }
            let mut text = String::new();
            fs::File::open(path)?
                .take(1_048_577)
                .read_to_string(&mut text)?;
            (Arc::<str>::from(text), None)
        };
        total += text.len();
        if text.len() > 1_048_576 || total > 32 * 1024 * 1024 || files.len() >= 2048 {
            return Err(io::Error::other("route project exceeds analysis limits"));
        }
        let module = match cache.modules.get(&file) {
            Some((previous, m)) if previous == &text => m.clone(),
            _ => {
                let m = routes::inspect(&file, &text);
                cache
                    .modules
                    .insert(file.clone(), (text.clone(), m.clone()));
                m
            }
        };
        for spec in &module.relative {
            if let Some(target) = resolve_module(&file, spec, exists) {
                pending.push_back(target);
            }
        }
        files.insert(file.clone(), (text, version));
        modules.insert(file, module);
    }
    if files.is_empty() {
        return Err(io::Error::other(
            "no source module inside the application package",
        ));
    }
    cache.modules.retain(|p, _| files.contains_key(p));
    Ok(ProjectRoutes {
        catalog: routes::index(modules),
        files,
    })
}

/// Read a project configuration file. A repository can make the name a link to a device or a
/// FIFO, so check that it is a regular file within `limit` before reading anything.
pub fn read_regular(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let meta = fs::metadata(path)?;
    if !meta.is_file() || meta.len() > limit {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "{} is not a regular file within {limit} bytes",
                path.display()
            ),
        ));
    }
    fs::read(path)
}

#[cfg(all(test, unix))]
mod tests {
    use super::files_dir;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn route_files_stay_inside_the_application_through_links() {
        let base = std::env::temp_dir().join(format!("joinbud-files-dir-{}", std::process::id()));
        let (app, outside) = (base.join("app"), base.join("outside"));
        fs::create_dir_all(app.join("src/routes")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        symlink(&outside, app.join("linked")).unwrap();
        symlink(&app, app.join("self")).unwrap();
        assert_eq!(files_dir(&app, "src/routes"), Some(app.join("src/routes")));
        for rejected in ["linked", "self", "..", "/tmp", ".", "missing"] {
            assert_eq!(files_dir(&app, rejected), None, "{rejected}");
        }
        fs::remove_dir_all(&base).unwrap();
    }
}
