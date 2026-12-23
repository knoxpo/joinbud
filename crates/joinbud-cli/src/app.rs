//! Contributor-local scaffolding and application commands. Forward foreground
//! servers through exec on Unix so terminal signals reach Vite and its children.
use super::components::usage;
use super::packages::{self, Manager};
use super::ui::{self, Paint, Stream};
use super::workspace::Workspace;
use super::{features, prompt};
use joinbud_analysis::{route_project, transform};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs, io,
    path::{Component, Path, PathBuf},
    process::{Command, ExitStatus},
    time::Instant,
};

use super::native::{self, Target};

const PACKAGES: &[&str] = &[
    "delta",
    "decorators",
    "di",
    "react",
    "router",
    "compiler",
    "vite",
    "bun",
];
/// `native-types`, `native-compat` and the compute packages are dependencies of `native`; listing
/// them lets a local archive install pin every package of the native graph to one release.
const NATIVE_PACKAGES: &[&str] = &[
    "native-react",
    "native",
    "native-types",
    "native-compat",
    "compiler",
    "compute",
    "resource",
    "decorators",
    "delta",
];
const NATIVE_FILES: &[(&str, &str)] = &[
    ("src/App.tsx", include_str!("../templates/native/App.tsx")),
    (
        "src/theme.css",
        include_str!("../templates/native/theme.css"),
    ),
    (
        "src/styles.d.ts",
        include_str!("../templates/native/styles.d.ts"),
    ),
    (
        "tsconfig.json",
        include_str!("../templates/native/tsconfig.json"),
    ),
    (".gitignore", "node_modules/\n.joinbud/\n"),
];

/// What `joinbud create` writes for one target.
struct Template {
    packages: &'static [&'static str],
    files: &'static [(&'static str, &'static str)],
    manifest: &'static str,
}
impl Template {
    fn of(target: Target) -> Self {
        match target {
            Target::Web => Template {
                packages: PACKAGES,
                files: FILES,
                manifest: include_str!("../templates/app/package.json"),
            },
            Target::Native => Template {
                packages: NATIVE_PACKAGES,
                files: NATIVE_FILES,
                manifest: include_str!("../templates/native/package.json"),
            },
        }
    }
}
const FILES: &[(&str, &str)] = &[
    ("src/main.tsx", include_str!("../templates/app/main.tsx")),
    (
        "src/counter.ts",
        include_str!("../templates/app/counter.ts"),
    ),
    ("src/routes.ts", include_str!("../templates/app/routes.ts")),
    ("src/style.css", include_str!("../templates/app/style.css")),
    (
        "tests/counter.test.ts",
        include_str!("../templates/app/counter.test.ts"),
    ),
    (
        "scripts/bench.ts",
        include_str!("../templates/app/bench.ts"),
    ),
    ("index.html", include_str!("../templates/app/index.html")),
    (
        "vite.config.ts",
        include_str!("../templates/app/vite.config.ts"),
    ),
    (
        "tsconfig.json",
        include_str!("../templates/app/tsconfig.json"),
    ),
    ("joinbud.routes.json", "{\"entry\":\"src/routes.ts\"}\n"),
    ("bunfig.toml", include_str!("../templates/app/bunfig.toml")),
    (
        ".gitignore",
        "node_modules/\ndist/\n.joinbud/routes.ts\n.joinbud/routes.lock\n",
    ),
];

pub(crate) fn err(message: impl Into<String>) -> io::Error {
    io::Error::other(message.into())
}
pub(crate) fn read_json(path: &Path) -> io::Result<Value> {
    Ok(serde_json::from_slice(
        &fs::read(path).map_err(|e| err(format!("{}: {e}", path.display())))?,
    )?)
}
fn write_json(path: &Path, data: &Value) -> io::Result<()> {
    fs::write(path, format!("{}\n", serde_json::to_string_pretty(data)?))
}
fn succeeded(label: &str, status: ExitStatus) -> io::Result<()> {
    if status.success() {
        Ok(())
    } else {
        Err(err(format!("{label} failed ({status})")))
    }
}
pub(crate) fn compiler() -> io::Result<PathBuf> {
    Ok(env::var_os("JOINBUD_COMPILER")
        .map(PathBuf::from)
        .unwrap_or(
            env::current_exe()?
                .with_file_name(format!("joinbud-compiler{}", env::consts::EXE_SUFFIX)),
        ))
}
fn bun(root: &Path) -> io::Result<Command> {
    let mut cmd = Command::new("bun");
    cmd.current_dir(root).env("JOINBUD_COMPILER", compiler()?);
    Ok(cmd)
}
/// The JavaScript entry point a package declares for `tool`. Bun runs it directly, so this
/// works the same on every platform: Bun's `node_modules/.bin` shims differ on Windows.
pub(crate) fn bin(root: &Path, tool: &str) -> io::Result<PathBuf> {
    let package = match tool {
        "tsc" => "typescript",
        "joinbud-bun" => "@joinbud/bun",
        "joinbud-decorators" => "@joinbud/decorators",
        "joinbud-native" => "@joinbud/native",
        "joinbud-native-server" => "@joinbud/native-server",
        other => other,
    };
    let missing = || {
        err(format!(
            "Missing local {tool}. Install dependencies in {}",
            root.display()
        ))
    };
    // A workspace installs most packages at its root.
    // The tool is about to run, so a directory above the project counts only in its workspace.
    let limit = Workspace::find(root)
        .filter(|workspace| workspace.contains(root))
        .map_or_else(|| root.to_owned(), |workspace| workspace.root);
    let (dir, manifest) = super::features::resolve(root, package)
        .filter(|(dir, _)| dir.starts_with(&limit))
        .ok_or_else(missing)?;
    let entry = match &manifest["bin"] {
        Value::String(path) => Some(path.as_str()),
        Value::Object(map) => map.get(tool).and_then(Value::as_str),
        _ => None,
    }
    .ok_or_else(missing)?;
    let candidate = dir.join(entry);
    if candidate.is_file() {
        Ok(candidate)
    } else {
        Err(missing())
    }
}
fn tsc(root: &Path) -> io::Result<()> {
    if !root.join("tsconfig.json").is_file() {
        return Err(err("Missing tsconfig.json in the application package"));
    }
    // `tsc` rejects `@decorator` functions; @joinbud/decorators runs the same tsc on a lowered
    // mirror and maps its errors back, so an app that installs it is checked through it.
    if let Ok(decorators) = bin(root, "joinbud-decorators") {
        return succeeded(
            "TypeScript",
            bun(root)?
                .arg("--bun")
                .arg(decorators)
                .args(["typecheck", "-p", "tsconfig.json"])
                .status()?,
        );
    }
    succeeded(
        "TypeScript",
        // Run through Bun so a separate Node.js installation is not required.
        bun(root)?
            .arg("--bun")
            .arg(bin(root, "tsc")?)
            .args(["-p", "tsconfig.json", "--noEmit"])
            .status()?,
    )
}
pub(crate) fn app_root() -> io::Result<PathBuf> {
    env::current_dir()?
        .ancestors()
        .find(|p| p.join("package.json").is_file())
        .map(Path::to_owned)
        .ok_or_else(|| err("Run this command inside an application package"))
}
fn relative(path: &Path) -> bool {
    !path.as_os_str().is_empty() && path.components().all(|c| matches!(c, Component::Normal(_)))
}
fn input_graph(root: &Path, entry: Option<&Path>) -> io::Result<Value> {
    let project = route_project::load(
        root,
        entry,
        &Default::default(),
        &mut Default::default(),
        &|| false,
    )?;
    // JB-DI-005: explicit services and tokens that are injected but never provided.
    let unprovided: Vec<String> = joinbud_analysis::di_project::findings(&project.files)
        .into_iter()
        .filter_map(|f| {
            let text = &project.files[&f.file].0;
            let before = text.get(..f.span.start as usize)?;
            let line = before.matches('\n').count() + 1;
            let column = before.len() - before.rfind('\n').map_or(0, |i| i + 1) + 1;
            let shown = f.file.strip_prefix(root).unwrap_or(&f.file).display();
            Some(format!("{shown}:{line}:{column} {} {}", f.code, f.message))
        })
        .collect();
    if !unprovided.is_empty() {
        return Err(err(unprovided.join("\n")));
    }
    let mut providers = Vec::new();
    let mut modules = Vec::new();
    for (path, (source, _)) in project.files {
        let rel = path
            .strip_prefix(root)
            .map_err(|_| err("Source outside application"))?;
        let data = transform::transform(rel, &source).map_err(err)?;
        if let Some(p) = data["providers"].as_array() {
            providers.extend(p.iter().cloned());
        }
        let imports = joinbud_analysis::analyze(rel, &source).imports;
        modules.push(json!({"source":rel,"imports":imports}));
    }
    Ok(json!({"modules":modules,"providerDecisions":providers}))
}
fn framework(root: &Path, entry: Option<&Path>) -> io::Result<()> {
    if root.join("joinbud.routes.json").is_file() {
        joinbud_compiler::generate::routes(root, false)?;
    }
    super::routes::check(entry)?;
    input_graph(root, entry)?;
    Ok(())
}
pub(crate) fn check(entry: Option<&Path>) -> io::Result<()> {
    let root = app_root()?;
    let started = Instant::now();
    let a = framework(&root, entry);
    let b = tsc(&root);
    if let Err(ref error) = a {
        ui::failure("Framework", error);
    }
    if let Err(ref error) = b {
        ui::failure("TypeScript", error);
    }
    if a.is_ok() && b.is_ok() && Paint::new(Stream::Out).on() {
        ui::success(&format!(
            "Routes, providers and TypeScript checked in {}",
            ui::duration(started.elapsed())
        ));
    }
    a.and(b)
}
/// Reports a new application: a next-steps block on a terminal, one sentence when piped.
fn created(dest: &Path, plain: String, steps: &[String]) {
    let p = Paint::new(Stream::Out);
    if !p.on() {
        println!("{plain}");
        return;
    }
    let shown = dest.display().to_string();
    println!("\n{} Created {}\n", p.green("✓"), p.bold(&shown));
    println!("  {}", p.bold("Next steps"));
    println!("    {}", p.cyan(&format!("cd {shown}")));
    for step in steps {
        println!("    {}", p.cyan(step));
    }
    println!();
}
// Reserve the final destination only after staging succeeds. Staging directories
// belong exclusively to this process and never overlap a pre-existing app.
pub(crate) fn produce_directory(
    dest: &Path,
    populate: impl FnOnce(&Path) -> io::Result<()>,
) -> io::Result<()> {
    if dest.try_exists()? {
        return Err(err(format!(
            "{} exists; existing directories are preserved",
            dest.display()
        )));
    }
    let parent = dest
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut number = 0u64;
    let stage = loop {
        let candidate = parent.join(format!(".joinbud-stage-{}-{number}", std::process::id()));
        match fs::create_dir(&candidate) {
            Ok(()) => break candidate,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => number += 1,
            Err(e) => return Err(e),
        }
    };
    let result = populate(&stage).and_then(|()| {
        fs::create_dir(dest)?;
        if let Err(error) = fs::rename(&stage, dest) {
            let _ = fs::remove_dir(dest);
            return Err(error);
        }
        Ok(())
    });
    if result.is_err() {
        fs::remove_dir_all(&stage)?;
    }
    result
}
/// Where a new application takes its `@joinbud/*` packages from.
enum Packages<'a> {
    /// Copy prebuilt archives from a directory (`--packages DIR`).
    Archives(&'a Path),
    /// Link the live workspace packages registered by `bun run dev:install` (`--link`).
    Linked,
    /// Pack the workspace this CLI was built from, when its packages are built.
    Workspace,
    /// Depend on the published packages matching this CLI's version.
    Registry,
}
fn create(dest: &Path, source: Option<&Path>, link: bool, target: Target) -> io::Result<()> {
    let template = Template::of(target);
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mode = match source {
        Some(dir) => Packages::Archives(dir),
        None if link || env::var_os("JOINBUD_DEV_ROOT").is_some() => Packages::Linked,
        // Only a debug build packs the checkout it was built from: a release binary must not
        // trust whatever exists at its CI runner's build path on a user's machine.
        None if cfg!(debug_assertions)
            && template.packages.iter().all(|pkg| {
                // Every package builds into dist; the CLI package has no index.js.
                repo.join("packages").join(pkg).join("dist").is_dir()
            }) =>
        {
            Packages::Workspace
        }
        None => Packages::Registry,
    };
    match mode {
        Packages::Archives(dir) => create_from(dest, Some(dir), &template),
        Packages::Workspace => create_from(dest, None, &template),
        Packages::Linked | Packages::Registry => {
            let linked = matches!(mode, Packages::Linked);
            create_with_specs(dest, &template, |pkg| {
                if linked {
                    format!("link:@joinbud/{pkg}")
                } else {
                    format!("^{}", env!("CARGO_PKG_VERSION"))
                }
            })?;
            if linked {
                ui::hint(
                    "Linked live workspace packages. Rebuilt packages are picked up without reinstalling.",
                    true,
                );
            }
            Ok(())
        }
    }
}
fn app_name(dest: &Path) -> io::Result<&str> {
    dest.file_name()
        .and_then(|s| s.to_str())
        .filter(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
        .ok_or_else(|| {
            err("Choose an application directory with an alphanumeric, dash or underscore name")
        })
}
fn write_template(dest: &Path, template: &Template, manifest: &Value) -> io::Result<()> {
    for (file, text) in template.files {
        let path = dest.join(file);
        fs::create_dir_all(path.parent().unwrap_or(dest))?;
        fs::write(path, text)?;
    }
    // The documentation's agent guide, stamped with the release this CLI belongs to.
    fs::write(
        dest.join("AGENTS.md"),
        include_str!("../templates/app/AGENTS.md")
            .replace("{{version}}", env!("CARGO_PKG_VERSION")),
    )?;
    write_json(&dest.join("package.json"), manifest)
}
fn dependency_section(pkg: &str) -> &'static str {
    if [
        "vite",
        "bun",
        "compiler",
        "native",
        "native-types",
        "native-compat",
        "compute",
        "resource",
    ]
    .contains(&pkg)
    {
        "devDependencies"
    } else {
        "dependencies"
    }
}
fn create_with_specs(
    dest: &Path,
    template: &Template,
    spec: impl Fn(&str) -> String,
) -> io::Result<()> {
    let name = app_name(dest)?;
    produce_directory(dest, |dest| {
        let mut manifest: Value = serde_json::from_str(template.manifest)?;
        manifest["name"] = json!(name.to_lowercase());
        for pkg in template.packages {
            manifest[dependency_section(pkg)][format!("@joinbud/{pkg}")] = json!(spec(pkg));
        }
        write_template(dest, template, &manifest)
    })?;
    Ok(())
}
fn create_from(dest: &Path, archive: Option<&Path>, template: &Template) -> io::Result<()> {
    let name = app_name(dest)?;
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut sources = Vec::new();
    for pkg in template.packages {
        let filename = format!("joinbud-{pkg}-{}.tgz", env!("CARGO_PKG_VERSION"));
        let source = archive
            .map(|dir| dir.join(&filename))
            .unwrap_or_else(|| repo.join("packages").join(pkg));
        if archive.is_some() && !source.is_file() {
            return Err(err(format!("Missing local package {}", source.display())));
        }
        if archive.is_none() && !source.join("dist").is_dir() {
            return Err(err(format!(
                "Build workspace packages, or provide --packages DIR containing {filename}"
            )));
        }
        sources.push((pkg, filename, source));
    }
    produce_directory(dest, |dest| {
        let vendor = dest.canonicalize()?.join(".joinbud/packages");
        fs::create_dir_all(&vendor)?;
        let mut manifest: Value = serde_json::from_str(template.manifest)?;
        manifest["name"] = json!(name.to_lowercase());
        for (pkg, filename, source) in sources {
            if archive.is_some() {
                fs::copy(&source, vendor.join(&filename))?;
            } else {
                succeeded(
                    "Local package archive",
                    Command::new("bun")
                        .current_dir(source)
                        .args(["pm", "pack", "--quiet", "--ignore-scripts", "--destination"])
                        .arg(&vendor)
                        // Bun prints each archive path; failures still reach stderr.
                        .stdout(std::process::Stdio::null())
                        .status()?,
                )?;
            }
            let key = format!("@joinbud/{pkg}");
            let spec = json!(format!("file:./.joinbud/packages/{filename}"));
            manifest[dependency_section(pkg)][&key] = spec.clone();
            manifest["overrides"][&key] = spec;
        }
        write_template(dest, template, &manifest)
    })?;
    Ok(())
}
fn script(root: &Path, name: &str) -> io::Result<()> {
    let pkg = read_json(&root.join("package.json"))?;
    let spec = pkg["scripts"][name]
        .as_str()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| err(format!("No {name} script configured in package.json")))?;
    if spec.trim() == format!("joinbud {name}") {
        return Err(err(format!("Recursive {name} script")));
    }
    succeeded(name, bun(root)?.args(["run", name]).status()?)
}
/// PERF-02: run the app's frozen `bench` script and record its output with the metadata needed
/// to reproduce it. Results go to `bench-results/`; nothing in the baseline is rewritten.
fn bench(root: &Path) -> io::Result<()> {
    use sha2::{Digest, Sha256};
    let pkg = read_json(&root.join("package.json"))?;
    let spec = pkg["scripts"]["bench"]
        .as_str()
        .filter(|v| !v.trim().is_empty() && v.trim() != "joinbud bench")
        .ok_or_else(|| err("No bench script configured in package.json"))?;
    let hash = |bytes: &[u8]| format!("{:x}", Sha256::digest(bytes));
    let file_hash = |name: &str| fs::read(root.join(name)).ok().map(|b| hash(&b));
    // The scenario is the script text plus every file it names that exists in the package.
    let mut scenario = Sha256::new();
    scenario.update(spec.as_bytes());
    for word in spec.split_whitespace() {
        if let Ok(bytes) = fs::read(root.join(word)) {
            scenario.update(&bytes);
        }
    }
    let output = bun(root)?.args(["run", "--silent", "bench"]).output()?;
    succeeded("bench", output.status)?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let results: Value = stdout
        .lines()
        .rev()
        .find_map(|l| serde_json::from_str(l).ok())
        .ok_or_else(|| err("bench script must print one JSON result line"))?;
    let tool = |cmd: &str, args: &[&str]| {
        Command::new(cmd)
            .args(args)
            .current_dir(root)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
    };
    let report = json!({
        "schemaVersion": 1,
        "scenarioChecksum": format!("{:x}", scenario.finalize()),
        "outputChecksum": hash(stdout.as_bytes()),
        "sourceSha": tool("git", &["rev-parse", "HEAD"]),
        "dirty": tool("git", &["status", "--porcelain"]).map(|s| !s.is_empty()),
        "lockfiles": {"bun.lock": file_hash("bun.lock")},
        "toolchain": {"joinbud": env!("CARGO_PKG_VERSION"), "bun": tool("bun", &["--version"])},
        "platform": {"os": env::consts::OS, "arch": env::consts::ARCH,
            "cpus": std::thread::available_parallelism().map(|n| n.get()).ok()},
        "recordedAtUnix": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        "results": results,
    });
    let dir = root.join("bench-results");
    fs::create_dir_all(&dir)?;
    let name = results["scenario"]
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && !s.starts_with('.')
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        })
        .unwrap_or("bench");
    let out = dir.join(format!("{name}-{}.json", report["recordedAtUnix"]));
    write_json(&out, &report)?;
    ui::success(&format!("Benchmark recorded in {}", out.display()));
    Ok(())
}
/// The bundler that runs `dev` and `build`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Bundler {
    Vite,
    Bun,
}
/// Take `--bundler vite|bun` (or `--bundler=…`) out of `flags`. Without it, use `joinbud.bundler`
/// from `package.json`, then Vite.
fn bundler<'a>(root: &Path, flags: &[&'a str]) -> io::Result<(Bundler, Vec<&'a str>)> {
    let parse = |name: &str| match name {
        "vite" => Ok(Bundler::Vite),
        "bun" => Ok(Bundler::Bun),
        other => Err(usage(format!(
            "Unknown bundler {other}. Use --bundler vite or --bundler bun"
        ))),
    };
    let mut chosen = None;
    let mut rest = Vec::new();
    let mut iter = flags.iter();
    while let Some(&flag) = iter.next() {
        if flag == "--bundler" {
            let name = iter
                .next()
                .ok_or_else(|| usage("--bundler needs a value: vite or bun"))?;
            chosen = Some(parse(name)?);
        } else if let Some(name) = flag.strip_prefix("--bundler=") {
            chosen = Some(parse(name)?);
        } else {
            rest.push(flag);
        }
    }
    let chosen = match chosen {
        Some(chosen) => chosen,
        None => match read_json(&root.join("package.json"))
            .ok()
            .and_then(|manifest| manifest["joinbud"]["bundler"].as_str().map(str::to_owned))
        {
            Some(name) => parse(&name).map_err(|e| err(e.to_string()))?,
            None => Bundler::Vite,
        },
    };
    Ok((chosen, rest))
}
fn vite(root: &Path, args: &[&str]) -> io::Result<Command> {
    let mut cmd = bun(root)?;
    cmd.arg("--bun").arg(bin(root, "vite")?).args(args);
    Ok(cmd)
}
fn server(mut cmd: Command) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(cmd.exec())
    }
    #[cfg(not(unix))]
    {
        succeeded("Vite", cmd.status()?)
    }
}
fn artifacts(root: &Path) -> io::Result<(PathBuf, Value)> {
    let dist = root
        .join("dist")
        .canonicalize()
        .map_err(|_| err("Missing production dist. Run joinbud build first"))?;
    // Compare canonical with canonical: the root may be reached through a link, and on
    // Windows a canonical path carries a verbatim prefix the working directory lacks.
    if !dist.starts_with(root.canonicalize()?) || !dist.join("index.html").is_file() {
        return Err(err("Invalid production output or missing index.html"));
    }
    // Vite writes .vite/manifest.json; @joinbud/bun writes the same shape to joinbud/manifest.json.
    let manifest_path = [".vite/manifest.json", "joinbud/manifest.json"]
        .iter()
        .map(|file| dist.join(file))
        .find(|path| path.is_file())
        .ok_or_else(|| err("Missing build manifest. Run joinbud build first"))?
        .canonicalize()?;
    if !manifest_path.starts_with(&dist) {
        return Err(err("Build manifest outside dist"));
    }
    let manifest = read_json(&manifest_path)?;
    let chunks = manifest
        .as_object()
        .filter(|m| m.values().any(|v| v["isEntry"] == true))
        .ok_or_else(|| err("Build manifest has no entry"))?;
    let mut assets = BTreeMap::new();
    for (source, chunk) in chunks {
        let file = chunk["file"]
            .as_str()
            .ok_or_else(|| err("Missing emitted chunk path"))?;
        for field in ["imports", "dynamicImports"] {
            if let Some(children) = chunk[field].as_array() {
                for child in children {
                    if !chunks.contains_key(child.as_str().unwrap_or("")) {
                        return Err(err("Manifest refers to a missing chunk"));
                    }
                }
            }
        }
        let mut files = vec![file];
        for field in ["assets", "css"] {
            if let Some(items) = chunk[field].as_array() {
                files.extend(items.iter().filter_map(Value::as_str));
            }
        }
        for f in files {
            let child = Path::new(f);
            if !relative(child) {
                return Err(err("Invalid manifest asset path"));
            }
            let path = dist.join(child).canonicalize()?;
            if !path.starts_with(&dist) || !path.is_file() {
                return Err(err("Asset outside build directory"));
            }
            assets.insert(f,json!({"source":source,"bytes":fs::metadata(path)?.len(),"reason":if chunk["isEntry"]==true{"build entry"}else{"emitted chunk"},"imports":chunk["imports"],"dynamicImports":chunk["dynamicImports"]}));
        }
    }
    Ok((dist, json!(assets)))
}
fn analyze(root: &Path, json_output: bool) -> io::Result<()> {
    let (dist, assets) = artifacts(root)?;
    let graph = input_graph(root, None)?;
    let file = dist.join("joinbud/compiler-report.json");
    let emitted = if file.try_exists()? {
        let real = file.canonicalize()?;
        if !real.starts_with(&dist) {
            return Err(err("Compiler report outside the build"));
        }
        let report = read_json(&real)?;
        if super::generations::read(root).build.as_deref() != report["generation"].as_str()
            || report["generation"].as_str().is_none()
        {
            return Err(err(
                "Compiler report does not match the completed build receipt",
            ));
        }
        Some(report)
    } else {
        None
    };
    let compute = compute_report(&dist)?;
    // A Vite build stamps its manifest; one left behind by an earlier build is not this build's.
    if let Some(stamp) = compute.as_ref().and_then(|c| c["generation"].as_str())
        && super::generations::read(root).build.as_deref() != Some(stamp)
    {
        return Err(err(
            "Compute manifest does not match the completed build receipt",
        ));
    }
    let tool_bytes = json!({"joinbud":fs::metadata(env::current_exe()?)?.len(),"joinbud-compiler":fs::metadata(compiler()?)?.len()});
    if json_output {
        println!(
            "{}",
            serde_json::to_string_pretty(
                &json!({"assets":assets,"buildReport":emitted,"compute":compute,"nativeToolBytes":tool_bytes,"sourceGraph":graph,"evidence":"Asset sizes and compiler report describe the completed production build. Source graph describes files currently on disk."})
            )?
        );
    } else {
        let paint = Paint::new(Stream::Out);
        let text = |value: &Value| {
            value
                .as_str()
                .map_or_else(|| value.to_string(), str::to_owned)
        };
        println!("{}", paint.bold("Assets"));
        print_assets(&assets);
        let emitted_aot = emitted.as_ref().map(|report| report["aot"].clone());
        if let Some(report) = emitted {
            println!(
                "\n{} {}",
                paint.bold("Completed build"),
                paint.dim(&text(&report["generation"]))
            );
            for p in report["providers"].as_array().into_iter().flatten() {
                println!(
                    "  build {} {}  {}",
                    paint.cyan(&text(&p["action"])),
                    paint.bold(&text(&p["key"])),
                    paint.dim(&text(&p["reason"]))
                );
            }
        }
        if let Some(aot) = emitted_aot.as_ref().map(aot_text).filter(|t| !t.is_empty()) {
            println!("\n{}", paint.bold("Ahead-of-time compilation"));
            print!("{aot}");
        }
        if let Some(report) = compute {
            println!("\n{}", paint.bold("Compute"));
            print!("{}", compute_text(&report));
        }
        let decisions = graph["providerDecisions"].as_array().unwrap();
        if !decisions.is_empty() {
            println!("\n{}", paint.bold("Provider decisions in source"));
        }
        for p in decisions {
            println!(
                "  {} {}  {}",
                paint.cyan(&text(&p["action"])),
                paint.bold(&text(&p["key"])),
                paint.dim(&text(&p["reason"]))
            );
        }
    }
    Ok(())
}
/// The lines under `Ahead-of-time compilation` in `joinbud analyze` (ADR-23): the areas the
/// build compiled ahead of time, then each unit with its mode and, for a JIT unit, the reason.
/// A report from a build before ADR-23 has no `aot` entry and prints nothing.
fn aot_text(aot: &Value) -> String {
    let Some(areas) = aot["areas"].as_object() else {
        return String::new();
    };
    // ADR-23 order; serde_json sorts object keys.
    let on: Vec<&str> = ["router", "di", "components", "forms"]
        .into_iter()
        .filter(|area| areas.get(*area).and_then(Value::as_bool) == Some(true))
        .collect();
    let mut lines = format!(
        "  format {}  areas {}\n",
        aot["format"],
        if on.is_empty() {
            "none".to_owned()
        } else {
            on.join(", ")
        }
    );
    for unit in aot["units"].as_array().into_iter().flatten() {
        let (Some(area), Some(name), Some(mode)) = (
            unit["area"].as_str(),
            unit["unit"].as_str(),
            unit["mode"].as_str(),
        ) else {
            continue;
        };
        lines += &format!("  {mode} {area} {name}");
        if let Some(reason) = unit["reason"].as_str() {
            lines += &format!("  {reason}");
        }
        lines += "\n";
    }
    lines
}
/// The compute manifest of the completed build, when the application has Rust compute.
/// Only a file is read: an application without compute never runs cargo or rustup (A-96).
fn compute_report(dist: &Path) -> io::Result<Option<Value>> {
    let file = dist.join("joinbud/compute-manifest.json");
    if !file.try_exists()? {
        return Ok(None);
    }
    let real = file.canonicalize()?;
    if !real.starts_with(dist) {
        return Err(err("Compute manifest outside the build"));
    }
    read_json(&real).map(Some)
}
/// The lines under `Compute` in `joinbud analyze`: target, artifacts, then each export and
/// why it is in the build. A field the manifest lacks prints nothing.
fn compute_text(report: &Value) -> String {
    let mut lines = String::new();
    if let Some(target) = report["target"].as_str() {
        lines += &format!("  target {target}\n");
    }
    for artifact in [&report["artifact"], &report["process"]] {
        let fields: Vec<String> = [
            artifact["file"].as_str().map(str::to_owned),
            artifact["bytes"].as_u64().map(ui::size),
            artifact["sha256"]
                .as_str()
                .map(|hash| format!("sha256 {}", hash.get(..12).unwrap_or(hash))),
            artifact["toolchain"].as_str().map(str::to_owned),
        ]
        .into_iter()
        .flatten()
        .collect();
        if !fields.is_empty() {
            lines += &format!("  {}\n", fields.join("  "));
        }
    }
    for export in report["exports"].as_array().into_iter().flatten() {
        if let Some(id) = export["id"].as_str() {
            lines += &format!("  {id}  {}\n", export["reason"].as_str().unwrap_or(""));
        }
    }
    lines
}
/// Vite-style asset list: path, size right-aligned, then why the file is in the build.
fn print_assets(assets: &Value) {
    let paint = Paint::new(Stream::Out);
    let Some(map) = assets.as_object() else {
        return;
    };
    let width = map.keys().map(String::len).max().unwrap_or(0);
    for (name, data) in map {
        let bytes = data["bytes"].as_u64().unwrap_or(0);
        let colour = |text: &str| {
            if name.ends_with(".css") {
                paint.yellow(text)
            } else if name.ends_with(".js") {
                paint.cyan(text)
            } else {
                paint.green(text)
            }
        };
        println!(
            "  {}  {}  {}",
            colour(&format!("{name:<width$}")),
            paint.bold(&format!("{:>9}", ui::size(bytes))),
            paint.dim(data["reason"].as_str().unwrap_or(""))
        );
    }
}
fn package(root: &Path, out: &Path) -> io::Result<()> {
    let (dist, _) = artifacts(root)?;
    let dest = if out.is_absolute() {
        out.to_owned()
    } else {
        root.join(out)
    };
    let parent = dest
        .parent()
        .ok_or_else(|| err("Invalid package destination"))?
        .canonicalize()?;
    if parent.starts_with(&dist) {
        return Err(err("Choose a destination outside dist"));
    }
    produce_directory(&dest, |dest| {
        let mut queue = vec![dist.clone()];
        let mut files = BTreeMap::new();
        while let Some(dir) = queue.pop() {
            for item in fs::read_dir(dir)? {
                let item = item?;
                let kind = item.file_type()?;
                let src = item.path();
                if kind.is_symlink() {
                    return Err(err("Symlinked production assets are not supported"));
                }
                if item.file_name() == ".vite" {
                    continue;
                }
                if kind.is_dir() {
                    queue.push(src);
                    continue;
                }
                if !kind.is_file() {
                    return Err(err("Unsupported production asset type"));
                }
                let rel = src.strip_prefix(&dist).unwrap();
                if rel == Path::new("joinbud/compiler-report.json") {
                    continue;
                }
                let target = dest.join("public").join(rel);
                fs::create_dir_all(target.parent().unwrap())?;
                fs::copy(&src, &target)?;
                let logical = rel.to_string_lossy().replace('\\', "/");
                let file = format!("./public/{logical}");
                files.insert(format!("/{logical}"), file.clone());
                if logical == "index.html" {
                    files.insert("/".into(), file);
                }
            }
        }
        write_json(&dest.join("files.json"), &json!({"files":files}))?;
        fs::write(
            dest.join("server.ts"),
            include_str!("../templates/app/bun-server.ts"),
        )
    })?;
    ui::success(&format!(
        "Created local static Bun server at {}.",
        dest.display()
    ));
    Ok(())
}
/// `joinbud create [dir] [options]`, options in any order.
fn create_command(args: &[&str]) -> io::Result<()> {
    let (mut target, project, rest) = native::target(&Value::Null, args)?;
    if project != native::Project::default() {
        return Err(usage(
            "create takes --target, --with, --install, --link and --packages",
        ));
    }
    let (mut name, mut link, mut packages, mut install) = (None, false, None, false);
    let mut wanted = Vec::new();
    let mut iter = rest.into_iter();
    while let Some(arg) = iter.next() {
        match arg {
            "--link" => link = true,
            "--install" => install = true,
            "--packages" => {
                packages = Some(
                    iter.next()
                        .ok_or_else(|| usage("--packages needs a directory"))?,
                )
            }
            "--with" => {
                let list = iter
                    .next()
                    .ok_or_else(|| usage("--with needs features, separated by commas"))?;
                for feature in list.split(',').filter(|feature| !feature.is_empty()) {
                    wanted.push(features::named(feature)?.name);
                }
                install = true;
            }
            flag if flag.starts_with('-') => {
                return Err(usage(format!("Unknown create option {flag}")));
            }
            dir if name.is_none() => name = Some(dir.to_owned()),
            _ => return Err(usage("create takes one application directory")),
        }
    }
    if link && packages.is_some() {
        return Err(usage("Use either --link or --packages, not both"));
    }
    let linked = link || env::var_os("JOINBUD_DEV_ROOT").is_some();
    if linked && packages.is_none() && !wanted.is_empty() {
        return Err(usage("--with does not work with linked packages"));
    }
    if name.is_some() || prompt::allowed() {
        super::menu::print_logo();
    }
    let name = match name {
        Some(name) => name,
        None if prompt::allowed() => {
            let name = prompt::text("What is the application called?", "my-app", |name| {
                app_name(Path::new(name)).map_err(|error| error.to_string())?;
                match Path::new(name).exists() {
                    true => Err(format!("{name} exists already")),
                    false => Ok(()),
                }
            })?;
            if !args.iter().any(|arg| arg.starts_with("--target")) {
                target = prompt::select(
                    "What do you want to build?",
                    &[
                        (Target::Web, "Web app", "React and Vite"),
                        (Target::Native, "Desktop app", "a GPUI window"),
                    ],
                )?;
            }
            if !linked && wanted.is_empty() {
                let included = Template::of(target).packages;
                let items: Vec<_> = features::FEATURES
                    .iter()
                    .filter(|feature| !included.contains(&feature.name))
                    .map(|feature| (feature.name, feature.name, feature.about))
                    .collect();
                wanted = prompt::several("Which features do you want to add?", &items, false)?;
            }
            if !install {
                install = prompt::confirm("Install the dependencies now?")?;
            }
            name
        }
        None => {
            return Err(usage(
                "Name the application directory: joinbud create <dir>",
            ));
        }
    };
    let dest = Path::new(&name);
    create(dest, packages.map(Path::new), link, target)?;
    let here = env::current_dir()?.join(dest);
    if let Some(workspace) = Workspace::find(&here) {
        if workspace.contains(&here) {
            // The workspace decides which package manager its packages use.
            let path = here.join("package.json");
            let mut manifest = read_json(&path)?;
            if let Some(fields) = manifest.as_object_mut() {
                fields.remove("packageManager");
            }
            write_json(&path, &manifest)?;
        } else {
            ui::hint(
                &format!(
                    "{} is not part of the workspace in {}. Add its path to the packages listed there.",
                    dest.display(),
                    workspace.root.display()
                ),
                true,
            );
        }
    }
    let manager = Manager::of(&here);
    let mut steps = Vec::new();
    if install && wanted.is_empty() {
        packages::run(&here, &manager.install(), false)?;
    } else if install {
        // Adding a package installs the others too.
        let mut add = Command::new(env::current_exe()?);
        add.arg("add").args(&wanted).arg("--yes").current_dir(&here);
        if let Some(packages) = packages {
            add.arg("--packages")
                .arg(env::current_dir()?.join(packages));
        }
        succeeded("joinbud add", add.status()?)?;
    } else {
        steps.push(manager.install().join(" "));
        if !wanted.is_empty() {
            steps.push(format!("joinbud add {}", wanted.join(" ")));
        }
    }
    let plain = match (install, packages) {
        (true, _) => format!(
            "Created and installed {}. Run joinbud dev there.",
            dest.display()
        ),
        (false, Some(_)) => format!(
            "Created {}. Install its local package graph with {}, then run joinbud dev.",
            dest.display(),
            steps[0]
        ),
        (false, None) => format!(
            "Created {}. Install it with {}, then run joinbud dev.",
            dest.display(),
            steps[0]
        ),
    };
    steps.push("joinbud dev".into());
    created(dest, plain, &steps);
    Ok(())
}

/// The target of an application command, with its remaining flags.
fn resolve<'a>(
    root: &Path,
    flags: &[&'a str],
) -> io::Result<(Target, native::Project, Vec<&'a str>)> {
    let manifest = read_json(&root.join("package.json")).unwrap_or(Value::Null);
    native::target(&manifest, flags)
}

/// `joinbud check`: native analysis and TypeScript for a native app, framework checks otherwise.
pub(crate) fn check_command(flags: &[&str]) -> io::Result<()> {
    let root = app_root()?;
    let (target, project, rest) = resolve(&root, flags)?;
    if let Some(extra) = rest.first() {
        return Err(usage(format!("Unknown check option {extra}")));
    }
    match target {
        Target::Web => check(project.entry.as_deref().map(Path::new)),
        Target::Native => {
            let started = Instant::now();
            let a = succeeded(
                "Native analysis",
                native::command(&root, "analyze", &project, &[])?.status()?,
            );
            let b = tsc(&root);
            if let Err(ref error) = b {
                ui::failure("TypeScript", error);
            }
            if a.is_ok() && b.is_ok() && Paint::new(Stream::Out).on() {
                ui::success(&format!(
                    "Native analysis and TypeScript checked in {}",
                    ui::duration(started.elapsed())
                ));
            }
            a.and(b)
        }
    }
}

pub(crate) fn run(args: &[&str]) -> io::Result<()> {
    if let ["create", rest @ ..] = args {
        return create_command(rest);
    }
    let root = app_root()?;
    // Native applications delegate to their own @joinbud/native command.
    if let [
        verb @ ("dev" | "build" | "run" | "analyze" | "preview"),
        flags @ ..,
    ] = args
    {
        let (target, project, rest) = resolve(&root, flags)?;
        if target == Target::Native {
            if rest
                .iter()
                .any(|f| *f == "--bundler" || f.starts_with("--bundler="))
            {
                return Err(usage("--bundler applies only to web applications"));
            }
            return match *verb {
                "dev" => server(native::command(&root, "dev", &project, &rest)?),
                "build" => succeeded(
                    "Native build",
                    native::command(&root, "build", &project, &rest)?.status()?,
                ),
                "run" => succeeded(
                    "Native app",
                    native::command(&root, "run", &project, &rest)?.status()?,
                ),
                "analyze" => succeeded(
                    "Native analysis",
                    native::command(&root, "analyze", &project, &rest)?.status()?,
                ),
                _ => Err(err(format!(
                    "joinbud {verb} serves web builds. For a native app use joinbud run"
                ))),
            };
        }
        if *verb == "run" {
            return Err(err(
                "joinbud run opens a native app. For a web build use joinbud preview",
            ));
        }
        // Web commands receive their flags without --target.
        let mut web_args = vec![*verb];
        web_args.extend(rest);
        return web(&root, &web_args);
    }
    match args {
        ["server", rest @ ..] => succeeded("Native server", native::server(&root, rest)?.status()?),
        // `package --target bun` names a server runtime, not the app's target.
        ["package", ..] if native::configured(&root) == Target::Native => Err(err(
            "joinbud package stages a web build. A native build is under .joinbud/native",
        )),
        _ => web(&root, args),
    }
}

/// `joinbud native <command>`: the application commands with the native target.
pub(crate) fn native_command(args: &[&str]) -> io::Result<()> {
    match args {
        ["server", ..] => run(args),
        ["doctor"] => native::doctor(&app_root()?),
        ["doctor", extra, ..] => Err(usage(format!("Unknown doctor option {extra}"))),
        [verb, rest @ ..] => {
            if rest
                .iter()
                .any(|flag| *flag == "--target" || flag.starts_with("--target="))
            {
                return Err(usage(format!(
                    "joinbud native {verb} always has the native target. Leave out --target"
                )));
            }
            let mut flags = vec!["--target", "native"];
            flags.extend(rest);
            if *verb == "check" {
                return check_command(&flags);
            }
            flags.insert(0, verb);
            run(&flags)
        }
        [] => Err(usage("Choose a command of joinbud native.")),
    }
}

/// Commands of a web application, run by Vite or Bun.
fn web(root: &Path, args: &[&str]) -> io::Result<()> {
    let root = root.to_path_buf();
    match args {
        ["dev", flags @ ..] => match bundler(&root, flags)? {
            (Bundler::Vite, rest) => server(vite(&root, &rest)?),
            // Bun's development server bundles index.html; bunfig.toml loads @joinbud/bun/serve.
            (Bundler::Bun, rest) => {
                let mut cmd = bun(&root)?;
                cmd.arg("./index.html").args(rest);
                server(cmd)
            }
        },
        ["build", flags @ ..] => {
            let started = Instant::now();
            let (chosen, rest) = bundler(&root, flags)?;
            if !rest.is_empty() {
                return Err(usage(format!("Unknown build option {}", rest[0])));
            }
            check(None)?;
            match chosen {
                Bundler::Vite => succeeded(
                    "Vite build",
                    vite(&root, &["build", "--manifest", "--outDir", "dist"])?.status()?,
                )?,
                Bundler::Bun => succeeded(
                    "Bun build",
                    bun(&root)?
                        .arg(bin(&root, "joinbud-bun")?)
                        .args(["build", "--outdir", "dist"])
                        .status()?,
                )?,
            }
            // The bundler has already listed the emitted files; add the end-to-end time.
            artifacts(&root)?;
            if Paint::new(Stream::Out).on() {
                println!();
                ui::success(&format!(
                    "Built for production in {}",
                    ui::duration(started.elapsed())
                ));
            }
            Ok(())
        }
        ["preview", flags @ ..] => {
            artifacts(&root)?;
            let mut args = vec!["preview", "--outDir", "dist"];
            args.extend_from_slice(flags);
            server(vite(&root, &args)?)
        }
        ["test"] => script(&root, "test"),
        ["bench"] => bench(&root),
        ["analyze"] => analyze(&root, false),
        ["analyze", "--json"] => analyze(&root, true),
        ["package", "--target", "bun"] => package(&root, Path::new("joinbud-bun")),
        ["package", "--target", "bun", "--out", out] => package(&root, Path::new(out)),
        _ => Err(usage(format!(
            "Unrecognized arguments. Run joinbud {} --help.",
            args.first().unwrap_or(&"")
        ))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn analyze_reports_the_compute_manifest_only_when_the_build_has_one() {
        let dist = env::temp_dir().join(format!("joinbud-analyze-compute-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dist);
        fs::create_dir_all(dist.join("joinbud")).unwrap();
        let dist = dist.canonicalize().unwrap();
        assert_eq!(compute_report(&dist).unwrap(), None);
        let manifest = json!({"target":"wasm",
            "artifact":{"file":"joinbud/compute.wasm","sha256":"0123456789abcdef","bytes":1500,"toolchain":"rustc 1.0.0"},
            "exports":[{"id":"accounting#total","module":"accounting","reason":"called by src/main.tsx"},{"module":"x"}]});
        write_json(&dist.join("joinbud/compute-manifest.json"), &manifest).unwrap();
        let report = compute_report(&dist).unwrap().unwrap();
        assert_eq!(report, manifest);
        assert_eq!(
            compute_text(&report),
            "  target wasm\n  joinbud/compute.wasm  1.50 kB  sha256 0123456789ab  rustc 1.0.0\n  accounting#total  called by src/main.tsx\n"
        );
        assert_eq!(compute_text(&json!({})), "");
        let _ = fs::remove_dir_all(&dist);
    }

    #[test]
    fn analyze_lists_aot_areas_and_units_with_fallback_reasons() {
        let aot = json!({"format":1,
        "areas":{"router":true,"di":true,"components":false,"forms":true},
        "units":[
            {"area":"router","unit":"src/routes.ts#appRoutes","mode":"aot","format":1,"reason":null},
            {"area":"di","unit":"src/app.ts#providers","mode":"jit","format":1,"reason":"provider array built at run time"},
            {"area":"forms"}
        ]});
        assert_eq!(
            aot_text(&aot),
            "  format 1  areas router, di, forms\n  aot router src/routes.ts#appRoutes\n  jit di src/app.ts#providers  provider array built at run time\n"
        );
        assert_eq!(
            aot_text(&json!({"format":1,"areas":{"router":false},"units":[]})),
            "  format 1  areas none\n"
        );
        assert_eq!(aot_text(&Value::Null), "");
    }
}
