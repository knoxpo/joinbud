//! Black-box checks using an independent client and the Cargo-built native CLI.
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use url::Url;

struct ProjectDir(PathBuf);
impl ProjectDir {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "joinbud-editor-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for ProjectDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn uri(path: &Path) -> String {
    Url::from_file_path(path).unwrap().to_string()
}
struct Client {
    proc: Child,
    input: ChildStdin,
    replies: mpsc::Receiver<Value>,
    next: u32,
}
impl Client {
    fn start() -> Self {
        let mut proc = Command::new(env!("CARGO_BIN_EXE_joinbud"))
            .args(["lsp", "--stdio"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = proc.stdin.take().unwrap();
        let mut output = BufReader::new(proc.stdout.take().unwrap());
        let (tx, replies) = mpsc::channel();
        thread::spawn(move || {
            loop {
                let mut line = String::new();
                if output.read_line(&mut line).unwrap_or(0) == 0 {
                    break;
                }
                let length: usize = line
                    .strip_prefix("Content-Length: ")
                    .unwrap()
                    .trim()
                    .parse()
                    .unwrap();
                line.clear();
                output.read_line(&mut line).unwrap();
                assert_eq!(line, "\r\n");
                let mut data = vec![0; length];
                output.read_exact(&mut data).unwrap();
                if tx.send(serde_json::from_slice(&data).unwrap()).is_err() {
                    break;
                }
            }
        });
        Self {
            proc,
            input,
            replies,
            next: 0,
        }
    }
    fn send(&mut self, msg: Value) {
        let body = serde_json::to_vec(&msg).unwrap();
        write!(self.input, "Content-Length: {}\r\n\r\n", body.len()).unwrap();
        self.input.write_all(&body).unwrap();
        self.input.flush().unwrap();
    }
    fn recv(&self) -> Value {
        self.replies
            .recv_timeout(Duration::from_secs(10))
            .expect("native CLI reply")
    }
    fn request(&mut self, method: &str, params: Value) -> Value {
        self.next += 1;
        self.send(json!({"jsonrpc":"2.0","id":self.next,"method":method,"params":params}));
        let msg = self.recv();
        assert_eq!(msg["id"], self.next, "{msg}");
        msg
    }
    fn notify(&mut self, method: &str, params: Value) {
        self.send(json!({"jsonrpc":"2.0","method":method,"params":params}));
    }
    fn open(&mut self, uri: &str, text: &str, version: i32) {
        self.notify("textDocument/didOpen",json!({"textDocument":{"uri":uri,"languageId":"typescript","version":version,"text":text}}));
    }
    fn change(&mut self, uri: &str, version: i32, edits: Value) {
        self.notify(
            "textDocument/didChange",
            json!({"textDocument":{"uri":uri,"version":version},"contentChanges":edits}),
        );
    }
    fn status(&mut self, uri: &str) -> Value {
        self.request(
            "joinbud/documentStatus",
            json!({"textDocument":{"uri":uri}}),
        )
    }
    fn shutdown(&mut self) {
        assert_eq!(self.request("shutdown", json!(null))["result"], Value::Null);
        self.notify("exit", json!(null));
        assert!(self.proc.wait().unwrap().success());
    }
}
impl Drop for Client {
    fn drop(&mut self) {
        let _ = self.proc.kill();
        let _ = self.proc.wait();
    }
}

#[test]
fn actual_stdio_tracks_two_roots_versions_pending_generations_and_close() {
    let dir = ProjectDir::new();
    let a = dir.0.join("a");
    let b = dir.0.join("b");
    fs::create_dir_all(&a).unwrap();
    fs::create_dir_all(&b).unwrap();
    let pa = a.join("panel.ts");
    let pb = b.join("panel.ts");
    fs::write(&pa, "import '@joinbud/saved';\n").unwrap();
    let ua = uri(&pa);
    let ub = uri(&pb);
    let mut cli = Client::start();
    assert_eq!(cli.status(&ua)["error"]["code"], -32002);
    let roots = json!([{"uri":uri(&a),"name":"a"},{"uri":uri(&b),"name":"b"}]);
    let mismatch=cli.request("initialize",json!({"workspaceFolders":roots,"initializationOptions":{"joinbud":{"analyzerVersion":999}}}));
    assert_eq!(mismatch["error"]["code"], -32602);
    let init = cli.request(
        "initialize",
        json!({"workspaceFolders":roots,"capabilities":{}}),
    );
    assert_eq!(init["result"]["capabilities"]["positionEncoding"], "utf-16");
    assert_eq!(
        init["result"]["capabilities"]["experimental"]["joinbud"]["analyzerVersion"],
        1
    );
    cli.notify("initialized", json!({}));
    cli.open(&ua, "// 🍎\r\nimport '@joinbud/signals';\r\n", 1);
    cli.open(&ub, "import '@joinbud/forms';", 1);
    let before = cli.status(&ua)["result"].clone();
    let other = cli.status(&ub)["result"].clone();
    assert_eq!(other["imports"], json!(["@joinbud/forms"]));
    assert_eq!(before["imports"], json!(["@joinbud/signals"]));
    assert_eq!(before["project"], uri(&a));
    assert_eq!(before["generatedContractGeneration"], Value::Null);
    cli.change(&ua,2,json!([{"range":{"start":{"line":0,"character":3},"end":{"line":0,"character":5}},"rangeLength":2,"text":"OK"},
        {"range":{"start":{"line":1,"character":8},"end":{"line":1,"character":24}},"text":"@joinbud/router"}]));
    let edited = cli.status(&ua)["result"].clone();
    assert_eq!(edited["documentVersion"], 2);
    assert_eq!(edited["imports"], json!(["@joinbud/router"]));
    assert!(edited["analysisGeneration"].as_u64() > before["analysisGeneration"].as_u64());
    assert_eq!(cli.status(&ub)["result"], other);
    cli.change(&ua, 1, json!([{"text":"// stale"}]));
    assert_eq!(cli.recv()["method"], "window/logMessage");
    assert_eq!(cli.status(&ua)["result"], edited);
    cli.notify("textDocument/didClose", json!({"textDocument":{"uri":ua}}));
    let saved = cli.status(&ua)["result"].clone();
    assert_eq!(saved["documentVersion"], Value::Null);
    assert_eq!(saved["imports"], json!(["@joinbud/saved"]));
    assert_eq!(
        fs::read_to_string(pa).unwrap(),
        "import '@joinbud/saved';\n"
    );
    cli.notify(
        "workspace/didChangeWorkspaceFolders",
        json!({"event":{"removed":[{"uri":uri(&b),"name":"b"}],"added":[]}}),
    );
    assert_eq!(cli.status(&ub)["error"]["code"], -32602);
    assert!(
        cli.request("textDocument/completion", json!({}))
            .get("error")
            .is_some()
    );
    cli.shutdown();
}

#[test]
fn invalid_unicode_edit_is_atomic_and_a_full_replacement_recovers() {
    let dir = ProjectDir::new();
    let file = uri(&dir.0.join("emoji.ts"));
    let mut cli = Client::start();
    let init = cli.request(
        "initialize",
        json!({"rootUri":uri(&dir.0),"capabilities":{"general":{"positionEncodings":["utf-8"]}}}),
    );
    assert_eq!(init["result"]["capabilities"]["positionEncoding"], "utf-8");
    cli.notify("initialized", json!({}));
    cli.open(&file, "// 🍎\n", 1);
    cli.change(&file,2,json!([{"range":{"start":{"line":0,"character":4},"end":{"line":0,"character":5}},"text":"x"}]));
    assert!(
        cli.recv()["params"]["message"]
            .as_str()
            .unwrap()
            .contains("Unicode")
    );
    assert!(
        cli.status(&file)["error"]["message"]
            .as_str()
            .unwrap()
            .contains("resynchronization")
    );
    cli.change(&file, 3, json!([{"text":"import '@joinbud/recovered';"}]));
    assert_eq!(
        cli.status(&file)["result"]["imports"],
        json!(["@joinbud/recovered"])
    );
    cli.shutdown();
}

#[test]
fn framing_exit_and_doctor_failures_reach_the_native_exit_code() {
    for bytes in [
        b"Content-Length: 999999999\r\n\r\n".as_slice(),
        b"Content-Length: 10\r\nContent-Length: 2\r\n\r\n",
        b"Content-Length: 8\r\n\r\n{",
    ] {
        let mut child = Command::new(env!("CARGO_BIN_EXE_joinbud"))
            .args(["lsp", "--stdio"])
            .stdin(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(bytes).unwrap();
        assert!(!child.wait().unwrap().success());
    }
    let dir = ProjectDir::new();
    fs::write(
        dir.0.join("package.json"),
        r#"{"dependencies":{"@joinbud/signals":"workspace:*"}}"#,
    )
    .unwrap();
    let doctor = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .args(["doctor", "--editor"])
        .env("JOINBUD_COMPILER", dir.0.join("missing"))
        .current_dir(&dir.0)
        .output()
        .unwrap();
    assert!(!doctor.status.success());
    assert!(
        String::from_utf8(doctor.stderr)
            .unwrap()
            .contains("Build the native workspace")
    );
    let mut cli = Client::start();
    cli.notify("exit", json!(null));
    assert!(!cli.proc.wait().unwrap().success());
}

#[test]
fn changing_nested_roots_rehomes_open_buffers_and_disk_edits_advance_generation() {
    let dir = ProjectDir::new();
    let inner = dir.0.join("inner");
    fs::create_dir_all(&inner).unwrap();
    let file = inner.join("nested.ts");
    fs::write(&file, "import '@joinbud/saved';").unwrap();
    let document = uri(&file);
    let mut cli = Client::start();
    cli.request(
        "initialize",
        json!({"rootUri":uri(&dir.0),"capabilities":{}}),
    );
    cli.notify("initialized", json!({}));
    cli.open(&document, "import '@joinbud/unsaved';", 1);
    let folder = json!({"uri":uri(&inner),"name":"nested"});
    cli.notify(
        "workspace/didChangeWorkspaceFolders",
        json!({"event":{"added":[folder],"removed":[]}}),
    );
    let status = cli.status(&document)["result"].clone();
    assert_eq!(status["project"], uri(&inner));
    assert_eq!(status["imports"], json!(["@joinbud/unsaved"]));
    cli.notify(
        "workspace/didChangeWorkspaceFolders",
        json!({"event":{"added":[],"removed":[folder]}}),
    );
    let status = cli.status(&document)["result"].clone();
    assert_eq!(status["project"], uri(&dir.0));
    assert_eq!(status["documentVersion"], 1);
    cli.notify(
        "textDocument/didClose",
        json!({"textDocument":{"uri":document}}),
    );
    let first = cli.status(&document)["result"].clone();
    fs::write(&file, "import '@joinbud/changed';").unwrap();
    let next = cli.status(&document)["result"].clone();
    assert_eq!(next["imports"], json!(["@joinbud/changed"]));
    assert!(next["analysisGeneration"].as_u64() > first["analysisGeneration"].as_u64());
    cli.shutdown();
}
