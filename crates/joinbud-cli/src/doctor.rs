//! `joinbud doctor`: what this machine, the workspace and the project need, with a fix for each
//! problem. It only reads. `--editor` prints what an editor extension would use instead.
use crate::components::{Status, usage};
use crate::features::{self, cli_update, numbers, peers, resolve};
use crate::native::{self, Target};
use crate::packages::Manager;
use crate::ui::{Paint, Stream};
use crate::workspace::{Package, Workspace};
use joinbud_analysis::ANALYZER_VERSION;
use joinbud_compiler::{MAX_FRAME_BYTES, read_frame, write_frame};
use serde_json::{Value, json};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

fn editor_root(cwd: &Path) -> Option<PathBuf> {
    for root in cwd.ancestors() {
        let info = fs::read(root.join("package.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
        if let Some(manifest) = info {
            let uses_joinbud = ["dependencies", "devDependencies", "peerDependencies"]
                .iter()
                .filter_map(|key| manifest[key].as_object())
                .any(|deps| deps.keys().any(|name| name.starts_with("@joinbud/")));
            if uses_joinbud || manifest["name"] == "joinbud-workspace" {
                return Some(root.into());
            }
        }
    }
    None
}

pub(crate) fn handshake(binary: &Path) -> io::Result<()> {
    let mut child = Command::new(binary)
        .arg("--stdio")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|e| {
            io::Error::other(format!(
                "cannot launch {}: {e}. Build the native workspace or set JOINBUD_COMPILER.",
                binary.display()
            ))
        })?;
    let mut input = child.stdin.take().expect("piped stdin");
    let mut output = child.stdout.take().expect("piped stdout");
    let (tx, rx) = mpsc::channel();
    // A stalled executable must not keep an editor's health check alive.
    thread::spawn(move || {
        let result = (|| -> io::Result<()> {
            const EMPTY_HASH: &str =
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
            let request = json!({"protocol":1, "method":"hello", "sessionId":"doctor", "requestId":"1",
                "sourceRevision":0, "sourceId":"@session", "environment":"client", "buildGeneration":"doctor",
                "contentHash":EMPTY_HASH, "optionsHash":EMPTY_HASH, "payload":{}});
            write_frame(&mut input, &serde_json::to_vec(&request)?)?;
            drop(input);
            let frame = read_frame(&mut output)?
                .ok_or_else(|| io::Error::other("compiler returned no handshake"))?;
            let reply: Value = serde_json::from_slice(&frame)?;
            let matches = request
                .as_object()
                .unwrap()
                .iter()
                .all(|(key, value)| key == "payload" || reply.get(key) == Some(value));
            if !matches
                || reply.get("error").is_some()
                || reply["result"]["analyzerVersion"] != ANALYZER_VERSION
                || reply["result"]["maxFrameBytes"] != MAX_FRAME_BYTES
            {
                return Err(io::Error::other(
                    "incompatible native compiler handshake; rebuild matching CLI and compiler binaries",
                ));
            }
            Ok(())
        })();
        let _ = tx.send(result);
    });
    let result = rx
        .recv_timeout(Duration::from_secs(3))
        .map_err(|_| {
            io::Error::new(
                io::ErrorKind::TimedOut,
                "native compiler handshake timed out",
            )
        })
        .and_then(|r| r);
    let _ = child.kill();
    let _ = child.wait();
    result
}

const VERSION: &str = env!("CARGO_PKG_VERSION");
const RUSTUP: &str = "https://rustup.rs";

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum State {
    Fine,
    /// Something optional is missing. It never fails.
    Note,
    Warning,
    Problem,
}

impl State {
    fn name(self) -> &'static str {
        match self {
            Self::Fine => "ok",
            Self::Note => "note",
            Self::Warning => "warning",
            Self::Problem => "problem",
        }
    }
    fn mark(self, p: Paint) -> String {
        match (self, p.on()) {
            (Self::Fine, true) => p.green("✓"),
            (Self::Fine, false) => "ok".into(),
            (Self::Note, _) => p.dim("-"),
            (Self::Warning, _) => p.yellow("!"),
            (Self::Problem, true) => p.red("✗"),
            (Self::Problem, false) => "x".into(),
        }
    }
}

struct Finding {
    state: State,
    text: String,
    fix: Option<String>,
}

/// One heading of the report. It is as bad as its worst finding.
struct Check {
    title: String,
    summary: String,
    findings: Vec<Finding>,
}

impl Check {
    fn new(title: impl Into<String>) -> Self {
        Self {
            title: title.into(),
            summary: String::new(),
            findings: Vec::new(),
        }
    }
    fn add(&mut self, state: State, text: impl Into<String>, fix: Option<String>) {
        self.findings.push(Finding {
            state,
            text: text.into(),
            fix,
        });
    }
    fn state(&self) -> State {
        self.findings
            .iter()
            .map(|finding| finding.state)
            .max()
            .unwrap_or(State::Fine)
    }
}

/// The first line a program prints, or `None` when it is missing or fails.
fn ask(program: &str, args: &[&str]) -> Option<String> {
    answer(Command::new(program).args(args))
}

/// Whether a program is on the PATH. It is not started: Yarn and pnpm load files or versions that
/// the project names, even to print their own version. Relative entries of the PATH are left out.
fn on_path(program: &str) -> bool {
    let names: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd"]
    } else {
        &[""]
    };
    env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|dir| dir.is_absolute())
        .any(|dir| {
            names
                .iter()
                .any(|end| dir.join(format!("{program}{end}")).is_file())
        })
}

fn answer(command: &mut Command) -> Option<String> {
    let output = command.stdin(Stdio::null()).output().ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    output
        .status
        .success()
        .then(|| text.lines().next().unwrap_or("").trim().to_owned())
}

fn cli() -> Check {
    let mut check = Check::new("JoinBud CLI");
    check.summary = format!("{VERSION}, {}/{}", env::consts::OS, env::consts::ARCH);
    if let Ok(path) = env::current_exe() {
        check.add(State::Fine, path.display().to_string(), None);
    }
    match crate::app::compiler().and_then(|path| handshake(&path).map(|()| path)) {
        Ok(path) => check.add(
            State::Fine,
            format!("Compiler protocol 1: {}", path.display()),
            None,
        ),
        Err(error) => check.add(
            State::Problem,
            format!("The compiler does not answer: {error}"),
            Some(format!("Install the CLI again: {}", cli_update())),
        ),
    }
    check
}

/// The answer of a Rust tool. A project chooses its toolchain in `rust-toolchain.toml`, which can
/// name a directory of its own. doctor only reads, so it runs installed toolchains and nothing
/// else, and never makes rustup download one.
fn ask_rust(program: &str, args: &[&str]) -> Option<String> {
    let mut command = Command::new(program);
    command.args(args).env("RUSTUP_AUTO_INSTALL", "0");
    let active = Command::new("rustup")
        .args(["show", "active-toolchain"])
        .env("RUSTUP_AUTO_INSTALL", "0")
        .stdin(Stdio::null())
        .output();
    // Without rustup nothing reads the file.
    if let Ok(active) = active {
        let text = String::from_utf8_lossy(&active.stdout);
        let name = text.split_whitespace().next()?;
        if !active.status.success() || name.contains(['/', '\\']) {
            return None;
        }
        command.env("RUSTUP_TOOLCHAIN", name);
    }
    answer(&mut command)
}

/// Node.js, Bun and Rust. A web application needs Bun; `rust` and `native_tools` report what
/// compute modules and native applications need.
fn runtimes(web: bool, rust: bool) -> Check {
    let mut check = Check::new("Runtimes");
    let node = ask("node", &["--version"]).map(|v| v.trim_start_matches('v').to_owned());
    let bun = ask("bun", &["--version"]);
    // `rustc 1.100.1 (20ddd0171 2026-11-25)`
    let rustc = ask_rust("rustc", &["--version"])
        .and_then(|line| line.split_whitespace().nth(1).map(str::to_owned));
    let found: Vec<_> = [("Node.js", &node), ("Bun", &bun), ("Rust", &rustc)]
        .into_iter()
        .filter_map(|(name, version)| Some(format!("{name} {}", version.as_ref()?)))
        .collect();
    check.summary = found.join(", ");
    let install = || Some("https://bun.sh/docs/installation".to_owned());
    match bun {
        Some(version) if web && numbers(&version) < Some([1, 4, 0]) => check.add(
            State::Problem,
            format!("Bun {version} is too old. Applications need 1.4 or later"),
            Some("bun upgrade".into()),
        ),
        Some(_) => {}
        None if web => check.add(
            State::Problem,
            "Bun is not on your PATH. dev, check, build and test start it",
            install(),
        ),
        None if node.is_none() => check.add(
            State::Warning,
            "Neither Node.js nor Bun is on your PATH",
            install(),
        ),
        None => check.add(
            State::Note,
            "Bun is not on your PATH. Only applications need it",
            None,
        ),
    }
    if rustc.is_none() && !rust {
        check.add(
            State::Note,
            "Rust was not found. Only compute modules and native applications need it",
            Some(RUSTUP.into()),
        );
    }
    check
}

/// Whether the JoinBud packages of a project are installed, at the version of this CLI.
fn versions(project: &Package, manager: Manager, option: &str, check: &mut Check) {
    let (mut missing, mut older, mut newer) = (Vec::new(), Vec::new(), Vec::new());
    for (name, ..) in project.dependencies() {
        if !name.starts_with("@joinbud/") {
            continue;
        }
        let Some((_, manifest)) = resolve(&project.dir, name) else {
            missing.push(name.to_owned());
            continue;
        };
        let version = manifest["version"].as_str().unwrap_or("unknown");
        match numbers(version).cmp(&numbers(VERSION)) {
            std::cmp::Ordering::Less => older.push(format!("{name} {version}")),
            std::cmp::Ordering::Greater => newer.push(format!("{name} {version}")),
            std::cmp::Ordering::Equal => {}
        }
    }
    if !missing.is_empty() {
        check.add(
            State::Problem,
            format!("Not installed: {}", missing.join(", ")),
            Some(manager.install().join(" ")),
        );
    }
    if !older.is_empty() {
        check.add(
            State::Warning,
            format!("Older than this CLI: {}", older.join(", ")),
            Some(format!("joinbud update{option}")),
        );
    }
    if !newer.is_empty() {
        check.add(
            State::Warning,
            format!("Newer than this CLI: {}", newer.join(", ")),
            Some(cli_update().into()),
        );
    }
}

fn workspace(workspace: &Workspace, current: Option<&Package>) -> Check {
    let manager = Manager::of(&workspace.root);
    let mut check = Check::new("Workspace");
    let projects = workspace.projects();
    check.summary = format!(
        "{}, {} packages, {} with JoinBud",
        manager.name(),
        workspace.packages.len(),
        projects.len()
    );
    for project in &projects {
        let path = workspace.path_of(project);
        // The current project has a heading of its own.
        if current.is_some_and(|current| current.dir == project.dir) {
            continue;
        }
        let first = check.findings.len();
        versions(project, manager, &format!(" --project {path}"), &mut check);
        for finding in &mut check.findings[first..] {
            finding.text = format!("{path}: {}", finding.text);
        }
        check.add(State::Fine, path, None);
    }
    check
}

fn project(project: &Package) -> Check {
    let manager = Manager::of(&project.dir);
    let mut check = Check::new(format!("Project {}", project.name()));
    check.summary = manager.name().into();
    if !on_path(manager.name()) {
        check.add(
            State::Problem,
            format!(
                "This project uses {}, which is not on your PATH",
                manager.name()
            ),
            None,
        );
    }
    versions(project, manager, "", &mut check);
    let add = |package: &str, dev| {
        Some(
            manager
                .add(&project.dir, &[package.to_owned()], dev)
                .join(" "),
        )
    };
    let mut absent = Vec::new();
    for (name, ..) in project.dependencies() {
        let Some((dir, manifest)) =
            resolve(&project.dir, name).filter(|_| name.starts_with("@joinbud/"))
        else {
            continue;
        };
        // A package manager can keep the peers of a package beside its real directory.
        let real = dir.canonicalize().unwrap_or(dir);
        for peer in peers(&manifest) {
            if resolve(&project.dir, peer).is_none()
                && resolve(&real, peer).is_none()
                && !absent.contains(&peer.to_owned())
            {
                check.add(
                    State::Problem,
                    format!("{name} needs {peer}, which is not installed"),
                    add(peer, false),
                );
                absent.push(peer.to_owned());
            }
        }
    }
    if !project.uses_joinbud() {
        check.add(
            State::Note,
            "No JoinBud package yet",
            Some("joinbud add".into()),
        );
    }
    if project.is_app() && native::configured(&project.dir) == Target::Web {
        if !project.dir.join("tsconfig.json").is_file() {
            check.add(
                State::Problem,
                "tsconfig.json is missing",
                Some("https://joinbud.knoxpo.com/docs/quick-start/".into()),
            );
        }
        let vite = project.depends_on("@joinbud/vite") || project.depends_on("vite");
        for (tool, package, label, needed) in [
            ("tsc", "typescript", "TypeScript", true),
            ("vite", "vite", "Vite", vite),
        ] {
            if !needed {
                continue;
            }
            match crate::app::bin(&project.dir, tool) {
                Ok(_) => {
                    let version = resolve(&project.dir, package)
                        .and_then(|(_, m)| m["version"].as_str().map(str::to_owned))
                        .unwrap_or_default();
                    check.summary.push_str(&format!(", {label} {version}"));
                }
                Err(_) if project.depends_on(package) => check.add(
                    State::Problem,
                    format!("{label} is not installed"),
                    Some(manager.install().join(" ")),
                ),
                Err(_) => check.add(
                    State::Problem,
                    format!("{label} is not a dependency"),
                    add(package, true),
                ),
            }
        }
    }
    check
}

/// What building Rust compute needs: cargo, rustc and the standard library for WebAssembly.
/// `rustc` knows where that library is, however Rust was installed.
fn rust() -> Check {
    const TARGET: &str = "wasm32-unknown-unknown";
    let mut check = Check::new("Rust compute");
    let cargo = ask_rust("cargo", &["--version"]);
    let library = ask_rust("rustc", &["--print", "target-libdir", "--target", TARGET]);
    if let Some(version) = &cargo {
        check.summary = version.clone();
    }
    match (cargo, library) {
        (Some(_), Some(library)) if Path::new(&library).is_dir() => {
            check.add(State::Fine, format!("{TARGET}: {library}"), None);
        }
        (Some(_), Some(_)) => check.add(
            State::Problem,
            format!("The {TARGET} target is not installed. Compute modules are built for it"),
            Some(format!("rustup target add {TARGET}")),
        ),
        _ => check.add(
            State::Problem,
            "cargo and rustc do not both answer. Compute modules are built with them",
            Some(RUSTUP.into()),
        ),
    }
    check
}

fn native_tools(project: &Package) -> Option<Check> {
    if native::configured(&project.dir) != Target::Native {
        return None;
    }
    let mut check = Check::new("Native tools");
    for (label, value, fine) in native::doctor_rows(&native::runtime(&project.dir)) {
        let state = if fine { State::Fine } else { State::Problem };
        check.add(state, format!("{label}: {value}"), None);
    }
    Some(check)
}

const EXTENSION: &str = "joinbud.joinbud-editor";

/// VS Code and the editors built on it: name, directory for user data, command and macOS app.
const VSCODE: [(&str, &str, &str, &str); 6] = [
    ("VS Code", ".vscode", "code", "Visual Studio Code"),
    (
        "VS Code Insiders",
        ".vscode-insiders",
        "code-insiders",
        "Visual Studio Code - Insiders",
    ),
    ("VSCodium", ".vscode-oss", "codium", "VSCodium"),
    ("Cursor", ".cursor", "cursor", "Cursor"),
    ("Windsurf", ".windsurf", "windsurf", "Windsurf"),
    (
        "Antigravity",
        ".antigravity-ide",
        "antigravity-ide",
        "Antigravity IDE",
    ),
];

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

/// The version of the extension in VS Code or an editor built on it. The directory of an
/// extension can stay after it is uninstalled, so the list the editor keeps decides.
// ponytail: only the default profile, where `--install-extension` installs. Other profiles keep
// their lists in the settings directory of each editor.
fn vscode_extension(home: &Path, folder: &str) -> Option<String> {
    // In WSL, containers and over SSH the editor keeps extensions in the directory of its server.
    [folder.to_owned(), format!("{folder}-server")]
        .iter()
        .filter_map(|folder| {
            let dir = home.join(folder).join("extensions");
            let list = read_json(&dir.join("extensions.json"))?;
            let entry = list.as_array()?.iter().find(|entry| {
                let id = entry["identifier"]["id"].as_str();
                id.is_some_and(|id| id.eq_ignore_ascii_case(EXTENSION))
            })?;
            let files = dir.join(entry["relativeLocation"].as_str()?);
            let version = entry["version"].as_str()?;
            files
                .join("package.json")
                .is_file()
                .then(|| version.to_owned())
        })
        .max_by_key(|version| numbers(version))
}

/// The version of the extension that Zed built, which can differ from the one in its source.
fn zed_extension(home: &Path) -> Option<String> {
    let base = |name: &str, fallback: &str| {
        env::var_os(name).map_or_else(|| home.join(fallback), PathBuf::from)
    };
    let data = if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Zed")
    } else if cfg!(windows) {
        base("LOCALAPPDATA", "AppData/Local").join("Zed")
    } else {
        base("XDG_DATA_HOME", ".local/share").join("zed")
    };
    let extensions = data.join("extensions");
    // A dev extension is a link, which breaks when its source is deleted.
    if !extensions.join("installed/joinbud-lsp").exists() {
        return None;
    }
    let index = read_json(&extensions.join("index.json"))?;
    let version = &index["extensions"]["joinbud-lsp"]["manifest"]["version"];
    version.as_str().map(str::to_owned)
}

/// Whether each editor on this machine has the JoinBud extension, at the version of this CLI.
/// It reads files and starts no editor.
fn editors() -> Option<Check> {
    let home = env::home_dir()?;
    let has_app = |app: &str| {
        cfg!(target_os = "macos")
            && [Path::new("/Applications"), &home.join("Applications")]
                .iter()
                .any(|dir| dir.join(format!("{app}.app")).is_dir())
    };
    let mut check = Check::new("Editors");
    let mut names = Vec::new();
    let mut report = |name: &'static str, version: Option<String>, install: String, update| {
        names.push(name);
        let Some(version) = version else {
            check.add(
                State::Note,
                format!("{name}: The JoinBud extension is not installed"),
                Some(install),
            );
            return;
        };
        let (state, than, fix) = match numbers(&version).cmp(&numbers(VERSION)) {
            std::cmp::Ordering::Less => (State::Warning, ", older than this CLI", Some(update)),
            std::cmp::Ordering::Greater => (
                State::Warning,
                ", newer than this CLI",
                Some(cli_update().into()),
            ),
            std::cmp::Ordering::Equal => (State::Fine, "", None),
        };
        check.add(
            state,
            format!("{name}: JoinBud extension {version}{than}"),
            fix,
        );
    };
    for (name, folder, command, app) in VSCODE {
        let version = vscode_extension(&home, folder);
        let command_found = on_path(command);
        if version.is_none() && !command_found && !has_app(app) {
            continue;
        }
        let (install, update) = if command_found {
            let install = format!("{command} --install-extension {EXTENSION}");
            (install.clone(), format!("{install} --force"))
        } else {
            let view = format!("in the Extensions view of {name}: {EXTENSION}");
            (format!("Install {view}"), format!("Update {view}"))
        };
        report(name, version, install, update);
    }
    let version = zed_extension(&home);
    // Linux packages call the command `zeditor` where `zed` is taken.
    if version.is_some() || on_path("zed") || on_path("zeditor") || has_app("Zed") {
        const GUIDE: &str = "https://joinbud.knoxpo.com/docs/editors/zed/";
        report("Zed", version, GUIDE.into(), format!("{GUIDE}#update"));
    }
    check.summary = names.join(", ");
    (!names.is_empty()).then_some(check)
}

/// `joinbud doctor [--verbose] [--json]`.
pub(crate) fn run(args: &[&str]) -> io::Result<()> {
    let (mut verbose, mut as_json) = (false, false);
    for arg in args {
        match *arg {
            "--verbose" => verbose = true,
            "--json" => as_json = true,
            _ => return Err(usage(format!("Unknown doctor option {arg}"))),
        }
    }
    let current = Package::current().ok();
    let native = current
        .as_ref()
        .is_some_and(|p| native::configured(&p.dir) == Target::Native);
    let web = !native && current.as_ref().is_some_and(Package::is_app);
    let found = Workspace::find(&env::current_dir()?);
    let uses_compute = |project: &Package| project.depends_on("@joinbud/compute");
    let compute = current.as_ref().is_some_and(uses_compute)
        || found
            .as_ref()
            .is_some_and(|w| w.projects().iter().any(uses_compute));
    let mut checks = vec![cli(), runtimes(web, compute || native)];
    checks.extend(editors());
    if let Some(found) = &found {
        checks.push(workspace(found, current.as_ref()));
    }
    if let Some(current) = &current {
        // The root of a workspace is a project only when it uses JoinBud itself.
        let bare_root = found.as_ref().is_some_and(|w| w.root == current.dir);
        if !bare_root || current.uses_joinbud() {
            checks.push(project(current));
        }
        checks.extend(native_tools(current));
    }
    if compute {
        checks.push(rust());
    }
    if let Some(current) = &current {
        let features = features::installed(current);
        if !features.is_empty() {
            let mut check = Check::new("Features");
            let names: Vec<_> = features.iter().map(|feature| feature.name).collect();
            check.summary = names.join(", ");
            checks.push(check);
        }
    }
    let count = |state: State| {
        checks
            .iter()
            .flat_map(|check| &check.findings)
            .filter(|finding| finding.state == state)
            .count()
    };
    let (problems, warnings) = (count(State::Problem), count(State::Warning));
    if as_json {
        let checks: Vec<_> = checks
            .iter()
            .map(|check| {
                let findings: Vec<_> = check
                    .findings
                    .iter()
                    .map(|f| json!({"state":f.state.name(),"text":f.text,"fix":f.fix}))
                    .collect();
                json!({"title":check.title,"state":check.state().name(),
                       "summary":check.summary,"findings":findings})
            })
            .collect();
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "version":VERSION, "problems":problems, "warnings":warnings, "checks":checks
            }))?
        );
    } else {
        print(&checks, verbose);
        println!("{}", total(problems, warnings));
    }
    if problems == 0 {
        Ok(())
    } else {
        Err(io::Error::other(Status(1)))
    }
}

fn total(problems: usize, warnings: usize) -> String {
    let count = |n: usize, word: &str| match n {
        1 => format!("1 {word}"),
        n => format!("{n} {word}s"),
    };
    match (problems, warnings) {
        (0, 0) => "No problems found.".into(),
        (0, w) => format!("{}.", count(w, "warning")),
        (p, 0) => format!("{}.", count(p, "problem")),
        (p, w) => format!("{}, {}.", count(p, "problem"), count(w, "warning")),
    }
}

fn print(checks: &[Check], verbose: bool) {
    let p = Paint::new(Stream::Out);
    let width = checks
        .iter()
        .map(|check| check.title.chars().count())
        .max()
        .unwrap_or(0);
    println!();
    for check in checks {
        let title = format!("{:<width$}", check.title);
        let line = format!(
            "[{}] {}  {}",
            check.state().mark(p),
            p.bold(&title),
            check.summary
        );
        println!("{}", line.trim_end());
        for finding in &check.findings {
            if finding.state == State::Fine && !verbose {
                continue;
            }
            println!("    {} {}", finding.state.mark(p), finding.text);
            if let Some(fix) = &finding.fix {
                println!("      {} {}", p.dim("Fix:"), p.cyan(fix));
            }
        }
    }
    println!();
}

/// `joinbud doctor --editor`: read by the editor extensions.
pub(crate) fn editor() -> io::Result<()> {
    let cli = env::current_exe()?;
    let root = editor_root(&env::current_dir()?).ok_or_else(|| io::Error::other(
        "no Joinbud project found; run doctor in the workspace or a package depending on @joinbud"))?;
    let binary = env::var_os("JOINBUD_COMPILER")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            cli.with_file_name(format!("joinbud-compiler{}", env::consts::EXE_SUFFIX))
        });
    handshake(&binary)?;
    let published = crate::generations::read(&root);
    println!(
        "{}",
        serde_json::to_string_pretty(&json!({
            "projectRoot":root, "cli":cli, "compiler":binary, "compilerProtocol":1,
            "analyzerVersion":ANALYZER_VERSION, "transport":"stdio",
            "generatedContractGeneration":published.contract, "runtimeBuildGeneration":published.build,
            "editorAdapters":"install separately in the target editor"
        }))?
    );
    Ok(())
}
