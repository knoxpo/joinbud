//! Read-only discovery and an observed handshake with the selected native compiler.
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

fn project(cwd: &Path) -> Option<PathBuf> {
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

/// What Rust compute needs from this machine: the `cargo` version and whether the
/// `wasm32-unknown-unknown` target is installed. `None` where a tool is missing or does not
/// answer. Compute is optional, so this informs and never fails doctor.
pub(crate) fn compute() -> (Option<String>, Option<bool>) {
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
    (
        ask("cargo", &["--version"]),
        ask("rustup", &["target", "list", "--installed"]).map(|targets| {
            targets
                .lines()
                .any(|t| t.trim() == "wasm32-unknown-unknown")
        }),
    )
}

pub(crate) fn run() -> io::Result<()> {
    let cli = env::current_exe()?;
    let root = project(&env::current_dir()?).ok_or_else(|| io::Error::other(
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
