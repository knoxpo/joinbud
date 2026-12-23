//! The native desktop target. `joinbud` resolves the target, then runs the application's own
//! `@joinbud/native` or `@joinbud/native-server` command with Node.js, as it runs Vite or Bun for a
//! web application. Those packages also work without this CLI.
use super::app::{bin, err, read_json};
use super::components::usage;
use super::ui::{Paint, Stream};
use serde_json::{Value, json};
use std::{
    io::{self, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
};

/// The toolchain the GPUI host is pinned to.
pub(crate) const RUST_TOOLCHAIN: &str = "1.100.1";
const NODE_MAJOR: u32 = 24;
/// The oldest Bun a native worker runs on, for `"joinbud": { "runtime": "bun" }`.
const BUN_MINIMUM: [u32; 3] = [1, 4, 5];

/// What a command builds for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Target {
    Web,
    Native,
}

/// The native entry and optional Rust module, from flags or `package.json`.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Project {
    pub(crate) entry: Option<String>,
    pub(crate) module: Option<String>,
}

/// Take `--target`, `--entry` and `--native-module` out of `flags`. The command line wins over the
/// `"joinbud"` field of `package.json`; without either the target is the web.
pub(crate) fn target<'a>(
    manifest: &Value,
    flags: &[&'a str],
) -> io::Result<(Target, Project, Vec<&'a str>)> {
    let config = &manifest["joinbud"];
    let mut chosen = None;
    let mut project = Project {
        entry: config["entry"].as_str().map(str::to_owned),
        module: config["nativeModule"].as_str().map(str::to_owned),
    };
    let mut rest = Vec::new();
    let mut module_flag = false;
    let mut iter = flags.iter();
    while let Some(&flag) = iter.next() {
        let (name, inline) = match flag.split_once('=') {
            Some((name, value)) if name.starts_with("--") => (name, Some(value)),
            _ => (flag, None),
        };
        let mut value = |label: &str| {
            inline
                .or_else(|| iter.next().copied())
                .map(str::to_owned)
                .ok_or_else(|| usage(format!("{label} needs a value")))
        };
        match name {
            "--target" => {
                chosen = Some(parse(&value("--target")?).map_err(|e| usage(e.to_string()))?)
            }
            "--entry" => project.entry = Some(value("--entry")?),
            "--native-module" => {
                project.module = Some(value("--native-module")?);
                module_flag = true;
            }
            _ => rest.push(flag),
        }
    }
    let target = match chosen {
        Some(target) => target,
        None => match config["target"].as_str() {
            Some(name) => parse(name)?,
            None => Target::Web,
        },
    };
    if target == Target::Web && module_flag {
        return Err(usage("--native-module applies only to --target native"));
    }
    if target == Target::Web {
        // A web command ignores the native settings a shared package.json may carry.
        project.module = None;
    }
    Ok((target, project, rest))
}

fn parse(name: &str) -> io::Result<Target> {
    match name {
        "web" => Ok(Target::Web),
        "native" => Ok(Target::Native),
        other => Err(err(format!(
            "Unknown target {other}. Use --target web or --target native"
        ))),
    }
}

/// The application's target, read from `package.json` alone.
pub(crate) fn configured(root: &Path) -> Target {
    read_json(&root.join("package.json"))
        .ok()
        .and_then(|manifest| target(&manifest, &[]).ok())
        .map_or(Target::Web, |(target, ..)| target)
}

fn node(root: &Path, tool: &str) -> io::Result<Command> {
    let mut cmd = Command::new("node");
    // Native builds read Rust compute crates with the compiler beside this CLI.
    cmd.current_dir(root)
        .arg(bin(root, tool)?)
        .env("JOINBUD_COMPILER", super::app::compiler()?);
    Ok(cmd)
}

/// The worker runtime the application chose: `"joinbud": { "runtime" }`, Node by default.
pub(crate) fn runtime(root: &Path) -> String {
    read_json(&root.join("package.json"))
        .ok()
        .and_then(|manifest| manifest["joinbud"]["runtime"].as_str().map(str::to_owned))
        .unwrap_or_else(|| "node".into())
}

/// Whether a `bun --version` output is at least [`BUN_MINIMUM`].
fn bun_supported(version: &str) -> bool {
    let parts: Vec<u32> = version
        .trim()
        .split('.')
        .map(|part| part.parse().unwrap_or(0))
        .collect();
    parts.len() == 3 && parts[..] >= BUN_MINIMUM[..]
}

/// Arguments `@joinbud/native` takes after its verb.
fn project_args(project: &Project) -> io::Result<Vec<String>> {
    let entry = project.entry.clone().ok_or_else(|| {
        err("Choose the native entry: add \"joinbud\": { \"entry\": \"src/App.tsx\" } to package.json or pass --entry FILE")
    })?;
    let mut args = vec![entry];
    if let Some(module) = &project.module {
        args.extend(["--native-module".into(), module.clone()]);
    }
    Ok(args)
}

/// Build a native command for `verb` (`analyze`, `build`, `dev`, `lsp`) or `run`.
pub(crate) fn command(
    root: &Path,
    verb: &str,
    project: &Project,
    rest: &[&str],
) -> io::Result<Command> {
    let mut cmd = node(root, "joinbud-native")?;
    cmd.arg(verb);
    if verb != "run" {
        cmd.args(project_args(project)?);
    }
    cmd.args(rest);
    Ok(cmd)
}

/// `joinbud server build <entry>` and `joinbud server run [--listen ADDR] [--timeout-ms N]`.
pub(crate) fn server(root: &Path, args: &[&str]) -> io::Result<Command> {
    match args {
        ["build", _] | ["run", ..] => {
            let mut cmd = node(root, "joinbud-native-server")?;
            cmd.args(args);
            Ok(cmd)
        }
        _ => Err(usage(
            "Use joinbud server build <entry> or joinbud server run [--listen ADDR] [--timeout-ms N]",
        )),
    }
}

/// The rows `joinbud doctor` adds for a native application: label, value, and whether it passes.
/// `runtime` is the worker runtime the application chose; Bun is checked only when it is `bun`.
pub(crate) fn doctor_rows(runtime: &str) -> Vec<(&'static str, String, bool)> {
    let ask = |program: &str, args: &[&str]| {
        let output = Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .output()
            .ok()?;
        output
            .status
            .success()
            .then(|| String::from_utf8_lossy(&output.stdout).trim().to_owned())
    };
    let mut rows = Vec::new();
    let node = ask("node", &["--version"]);
    let major = node.as_deref().and_then(|v| {
        v.trim_start_matches('v')
            .split('.')
            .next()?
            .parse::<u32>()
            .ok()
    });
    rows.push(match (node, major) {
        (Some(v), Some(m)) if m >= NODE_MAJOR => ("Node.js", v, true),
        (Some(v), _) => (
            "Node.js",
            format!("{v} (native apps need {NODE_MAJOR} or later)"),
            false,
        ),
        (None, _) => (
            "Node.js",
            format!("not found (native apps need {NODE_MAJOR} or later)"),
            false,
        ),
    });
    if runtime == "bun" {
        let minimum = BUN_MINIMUM.map(|part| part.to_string()).join(".");
        rows.push(match ask("bun", &["--version"]) {
            Some(v) if bun_supported(&v) => ("Bun", v, true),
            Some(v) => (
                "Bun",
                format!("{v} (native apps need {minimum} or later)"),
                false,
            ),
            None => (
                "Bun",
                format!("not found (the app runs on Bun {minimum} or later)"),
                false,
            ),
        });
    }
    rows.push(
        match ask("rustup", &["which", "--toolchain", RUST_TOOLCHAIN, "cargo"]) {
            Some(_) => ("Rust", RUST_TOOLCHAIN.to_owned(), true),
            None => (
                "Rust",
                format!("{RUST_TOOLCHAIN} missing (rustup toolchain install {RUST_TOOLCHAIN})"),
                false,
            ),
        },
    );
    // Only `<native-webview>` and `<iframe>` need a browser engine, so this row never fails.
    rows.push((
        "Web view",
        if cfg!(target_os = "macos") {
            "WKWebView (part of macOS)".to_owned()
        } else if cfg!(target_os = "windows") {
            let key = r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
            match ask("reg", &["query", key, "/v", "pv"]) {
                Some(_) => "WebView2 runtime found".to_owned(),
                None => "WebView2 runtime not found; web views need it (aka.ms/webview2)".to_owned(),
            }
        } else {
            "not supported on Linux yet; web views show a notice".to_owned()
        },
        true,
    ));
    if cfg!(target_os = "macos") {
        rows.push(match ask("xcrun", &["--find", "metal"]) {
            Some(_) => ("Xcode", "Metal compiler found".to_owned(), true),
            None => (
                "Xcode",
                "select an Xcode toolchain (xcode-select)".to_owned(),
                false,
            ),
        });
    } else if cfg!(target_os = "linux") {
        let display = std::env::var_os("DISPLAY").is_some();
        rows.push((
            "X11",
            if display {
                "DISPLAY set"
            } else {
                "DISPLAY not set; run from an X11 session"
            }
            .to_owned(),
            display,
        ));
        rows.push(
            match ask("pkg-config", &["--exists", "xkbcommon-x11", "fontconfig"]) {
                Some(_) => (
                    "Libraries",
                    "xkbcommon-x11 and fontconfig found".to_owned(),
                    true,
                ),
                None => (
                    "Libraries",
                    "install libxkbcommon-x11-dev, libfontconfig1-dev and pkg-config".to_owned(),
                    false,
                ),
            },
        );
    }
    rows
}

/// Print native doctor rows; fails when one does not pass.
pub(crate) fn doctor(root: &Path) -> io::Result<()> {
    let paint = Paint::new(Stream::Out);
    if paint.on() {
        println!(
            "\n  {} {}\n",
            paint.bold_green("joinbud"),
            paint.dim("doctor (native)")
        );
    }
    let rows = doctor_rows(&runtime(root));
    for (label, value, ok) in &rows {
        if paint.on() {
            let mark = if *ok {
                paint.green("✓")
            } else {
                paint.red("✗")
            };
            println!("  {mark} {}  {value}", paint.bold(&format!("{label:<16}")));
        } else {
            println!("{label} {value}");
        }
    }
    if paint.on() {
        println!();
    }
    if rows.iter().all(|(.., ok)| *ok) {
        Ok(())
    } else {
        Err(err("The native toolchain is incomplete"))
    }
}

/// The native language server a native project runs beside the Joinbud one. It receives full
/// document text and its `publishDiagnostics` notifications are passed to the editor. Joinbud's
/// own diagnostics are pulled, so the editor keeps both sets apart.
pub(crate) struct Bridge {
    root: PathBuf,
    child: Child,
    input: ChildStdin,
}

impl Bridge {
    /// Start the native server for the first workspace folder that targets native, if any.
    pub(crate) fn start(roots: &[PathBuf], sink: mpsc::Sender<Value>) -> Option<Self> {
        roots.iter().find_map(|root| {
            let manifest = read_json(&root.join("package.json")).ok()?;
            let (target, project, _) = target(&manifest, &[]).ok()?;
            if target != Target::Native {
                return None;
            }
            let mut cmd = command(root, "lsp", &project, &[]).ok()?;
            let mut child = cmd
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .ok()?;
            let input = child.stdin.take()?;
            let output = child.stdout.take()?;
            let sink = sink.clone();
            thread::spawn(move || {
                let mut reader = BufReader::new(output);
                while let Ok(Some(bytes)) = super::wire::read(&mut reader) {
                    let Ok(message) = serde_json::from_slice::<Value>(&bytes) else {
                        continue;
                    };
                    if message["method"] == "textDocument/publishDiagnostics"
                        && sink.send(message).is_err()
                    {
                        break;
                    }
                }
            });
            let mut bridge = Bridge {
                root: root.clone(),
                child,
                input,
            };
            let uri = url::Url::from_directory_path(root).ok()?.to_string();
            bridge.send(
                &json!({"jsonrpc":"2.0","id":"joinbud-native","method":"initialize",
                "params":{"processId":std::process::id(),"rootUri":uri,"capabilities":{}}}),
            );
            bridge.send(&json!({"jsonrpc":"2.0","method":"initialized","params":{}}));
            Some(bridge)
        })
    }

    fn send(&mut self, message: &Value) {
        // A native server that stopped only loses native diagnostics; Joinbud's keep working.
        let _ = super::wire::write(&mut self.input, message);
    }

    /// Pass a document event on with the document's full text, which the native server needs.
    pub(crate) fn document(
        &mut self,
        method: &str,
        path: &Path,
        uri: &str,
        version: i64,
        text: Option<&str>,
    ) {
        if !path.starts_with(&self.root)
            || !matches!(
                path.extension().and_then(|e| e.to_str()),
                Some("ts" | "tsx" | "js" | "jsx" | "mjs" | "cjs" | "css")
            )
        {
            return;
        }
        let document = json!({"uri":uri,"version":version});
        let params = match (method, text) {
            ("textDocument/didOpen", Some(text)) => {
                json!({"textDocument":{"uri":uri,"version":version,"languageId":"typescriptreact","text":text}})
            }
            ("textDocument/didChange", Some(text)) => {
                json!({"textDocument":document,"contentChanges":[{"text":text}]})
            }
            ("textDocument/didSave", text) => json!({"textDocument":{"uri":uri},"text":text}),
            ("textDocument/didClose", _) => json!({"textDocument":{"uri":uri}}),
            _ => return,
        };
        self.send(&json!({"jsonrpc":"2.0","method":method,"params":params}));
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Write native notifications to the editor until every sender is gone.
pub(crate) fn forward(output: &std::sync::Mutex<impl Write>, notes: mpsc::Receiver<Value>) {
    for message in notes {
        let mut out = output.lock().unwrap();
        if super::wire::write(&mut *out, &message).is_err() {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_override_the_manifest_and_web_is_the_default() {
        let none = json!({});
        let (t, p, rest) = target(&none, &["--port", "4000"]).unwrap();
        assert_eq!(t, Target::Web);
        assert_eq!(p, Project::default());
        assert_eq!(rest, ["--port", "4000"]);

        let native =
            json!({"joinbud":{"target":"native","entry":"src/App.tsx","nativeModule":"src/m.ts"}});
        let (t, p, rest) = target(&native, &[]).unwrap();
        assert_eq!(t, Target::Native);
        assert_eq!(p.entry.as_deref(), Some("src/App.tsx"));
        assert_eq!(p.module.as_deref(), Some("src/m.ts"));
        assert!(rest.is_empty());

        let (t, p, _) = target(&native, &["--target=web"]).unwrap();
        assert_eq!(t, Target::Web);
        assert_eq!(p.entry.as_deref(), Some("src/App.tsx"));

        let (t, p, _) = target(
            &none,
            &[
                "--target",
                "native",
                "--entry",
                "a.tsx",
                "--native-module=b.ts",
            ],
        )
        .unwrap();
        assert_eq!(t, Target::Native);
        assert_eq!(
            p,
            Project {
                entry: Some("a.tsx".into()),
                module: Some("b.ts".into())
            }
        );

        assert!(target(&none, &["--target", "ios"]).is_err());
        assert!(target(&none, &["--target"]).is_err());
        assert!(target(&none, &["--target", "web", "--native-module", "b.ts"]).is_err());
    }

    #[test]
    fn bun_must_be_at_least_the_minimum() {
        assert!(bun_supported("1.4.5\n"));
        assert!(bun_supported("1.5.0"));
        assert!(bun_supported("2.0.0"));
        assert!(!bun_supported("1.4.4"));
        assert!(!bun_supported("1.3.9"));
        assert!(!bun_supported("canary"));
    }

    #[test]
    fn the_runtime_defaults_to_node() {
        let dir = std::env::temp_dir().join(format!("joinbud-runtime-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(runtime(&dir), "node");
        std::fs::write(dir.join("package.json"), r#"{"joinbud":{"runtime":"bun"}}"#).unwrap();
        assert_eq!(runtime(&dir), "bun");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_native_command_needs_an_entry() {
        let error = project_args(&Project::default()).unwrap_err();
        assert!(error.to_string().contains("--entry"));
        let args = project_args(&Project {
            entry: Some("src/App.tsx".into()),
            module: Some("src/m.ts".into()),
        })
        .unwrap();
        assert_eq!(args, ["src/App.tsx", "--native-module", "src/m.ts"]);
    }
}
