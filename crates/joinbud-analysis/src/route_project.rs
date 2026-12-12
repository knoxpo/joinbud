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
/// Per-workspace syntax and symbol cache. Only unchanged, reachable source text is reused.
#[derive(Default)]
pub struct Cache {
    modules: BTreeMap<PathBuf, (Arc<str>, routes::Module)>,
}
/// Load a declared application source entry and its reachable imports.
/// A source-only package may supply `src/index.ts` or `src/main.tsx` as its entry.
/// An explicit entry follows the same workspace boundary and module resolution rules.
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
    let manifest: Value = serde_json::from_slice(&fs::read(root.join("package.json"))?)?;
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
    let configured = if entry.is_none() && root.join("joinbud.routes.json").is_file() {
        let config: Value =
            serde_json::from_reader(fs::File::open(root.join("joinbud.routes.json"))?.take(65536))?;
        config["entry"]
            .as_str()
            .map(|path| normalized(&root.join(path)))
            .filter(|p| member(p, root) && source_file(p) && exists(p))
    } else {
        None
    };
    let selected = candidates
        .into_iter()
        .find(|p| member(p, root) && source_file(p) && exists(p))
        .or_else(|| configured.clone())
        .ok_or_else(|| {
            io::Error::other("no source entry found; supply a package-relative entry path")
        })?;
    let mut pending = VecDeque::from([selected]);
    pending.extend(configured);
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
