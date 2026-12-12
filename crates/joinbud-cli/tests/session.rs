//! Black-box checks using an independent client and the Cargo-built native CLI.
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};
use url::Url;

struct ProjectDir(PathBuf);
impl ProjectDir {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        loop {
            let serial = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("joinbud-editor-{}-{serial}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("Cannot create editor fixture {}: {error}", path.display()),
            }
        }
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
fn editor_detaching_all_pipes_returns_the_transport_error_exit_code() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .args(["lsp", "--stdio"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // The editor can close its diagnostic reader before EOF reaches the native reader.
    drop(child.stderr.take().unwrap());
    drop(child.stdout.take().unwrap());
    drop(child.stdin.take().unwrap());
    assert_eq!(child.wait().unwrap().code(), Some(1));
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

#[test]
fn route_features_share_saved_diagnostics_and_guard_versioned_repairs() {
    let dir = ProjectDir::new();
    fs::write(
        dir.0.join("package.json"),
        r#"{"name":"demo","main":"./main.ts","dependencies":{"@joinbud/router":"workspace:*"}}"#,
    )
    .unwrap();
    let route_src = r#"import { defineRoutes as routesOf } from '@joinbud/router';
export const routes = routesOf([
  { id: 'workspace', path: 'workspaces/:workspaceId', children: [
    /** Open the invoice worksheet. */
    { id: 'invoice', path: 'invoices/:id', outlet: 'details', query: { page: codec } },
    { id: 'twice', path: 'x' }, { id: 'twice', path: 'y' }
  ] }
]);
function shadow(routesOf: any) { return routesOf([{ id: 'shadow', path: 's' }, { id: 'shadow', path: 't' }]); }
"#;
    let main_src = r#"import { createRouteMatcher as make } from '@joinbud/router';
import { routes } from './routes.js';
const match = make(routes, { rootId: 'disk' });
match.href({routeId: 'invoice'});
match.href({routeId: 'bad'});
function unrelated(match: any) { match.href({routeId: 'phantom'}); }
"#;
    let main = dir.0.join("main.ts");
    let routes = dir.0.join("routes.ts");
    fs::write(&main, main_src).unwrap();
    fs::write(&routes, route_src).unwrap();
    fs::write(
        dir.0.join("unreachable.ts"),
        route_src.replace("twice", "outside"),
    )
    .unwrap();
    let check = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .arg("check")
        .current_dir(&dir.0)
        .output()
        .unwrap();
    assert!(!check.status.success());
    let output = String::from_utf8(check.stdout).unwrap();
    assert!(
        output.contains("JB-ROUTE-001") && output.contains("JB-ROUTE-002"),
        "{output}"
    );
    assert!(
        !output.contains("phantom")
            && !output.contains("shadow")
            && !output.contains("unreachable")
    );
    let mut cli = Client::start();
    cli.request("initialize",json!({"rootUri":uri(&dir.0),"capabilities":{
        "workspace":{"workspaceEdit":{"documentChanges":true}},"textDocument":{"codeAction":{"resolveSupport":{"properties":["edit"]}}}}}));
    cli.notify("initialized", json!({}));
    cli.open(&uri(&main), main_src, 1);
    let main_doc = json!({"uri":uri(&main)});
    let route_doc = json!({"uri":uri(&routes)});
    let problems =
        cli.request("textDocument/diagnostic", json!({"textDocument":main_doc}))["result"]["items"]
            .clone();
    assert_eq!(problems.as_array().unwrap().len(), 1);
    assert_eq!(problems[0]["code"], "JB-ROUTE-002");
    let dup=cli.request("textDocument/diagnostic",json!({"textDocument":route_doc}))["result"]["items"].clone();
    assert_eq!(dup.as_array().unwrap().len(), 1);
    assert_eq!(dup[0]["code"], "JB-ROUTE-001");
    let offset = |line: usize, needle: &str| json!({"line":line,"character":main_src.lines().nth(line).unwrap().find(needle).unwrap()+1});
    let good = json!({"textDocument":main_doc,"position":offset(3,"invoice"),"context":{"includeDeclaration":true}});
    let bad = json!({"textDocument":main_doc,"position":offset(4,"bad")});
    let completions =
        cli.request("textDocument/completion", bad.clone())["result"]["items"].clone();
    assert!(
        completions
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["label"] == "invoice")
    );
    let hover = cli.request("textDocument/hover", good.clone())["result"]["contents"]["value"]
        .as_str()
        .unwrap()
        .to_owned();
    for term in [
        "workspaces/:workspaceId/invoices/:id",
        "details",
        "page",
        "Open the invoice worksheet.",
    ] {
        assert!(hover.contains(term), "{hover}");
    }
    let def = cli.request("textDocument/definition", good.clone());
    assert_eq!(def["result"]["uri"], route_doc["uri"]);
    assert_eq!(
        cli.request("textDocument/references", good.clone())["result"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    cli.open(&uri(&routes), route_src, 1);
    let mut rename = good.clone();
    rename["newName"] = json!("invoiceDetail");
    let proposed = cli.request("joinbud/previewRouteIdRename", rename.clone());
    assert_eq!(
        proposed["result"]["preview"].as_array().unwrap().len(),
        2,
        "{proposed}"
    );
    let proof = json!({"data":proposed["result"]["data"]});
    let commit = cli.request("joinbud/resolveRouteIdRename", proof.clone());
    assert_eq!(
        commit["result"]["documentChanges"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let action=cli.request("textDocument/codeAction",json!({"textDocument":main_doc,"range":problems[0]["range"],"context":{"diagnostics":problems}}))["result"]
        .as_array().unwrap().iter().find(|a|a["data"]["replacement"]=="invoice").unwrap().clone();
    assert!(action.get("edit").is_none());
    let resolved = cli.request("codeAction/resolve", action.clone());
    assert_eq!(
        resolved["result"]["edit"]["documentChanges"][0]["textDocument"]["version"],
        1
    );
    assert_eq!(
        resolved["result"]["edit"]["documentChanges"][0]["edits"][0]["newText"],
        "invoice"
    );
    cli.change(
        &uri(&main),
        2,
        json!([{"text":main_src.replace("'bad'","'invoice'")}]),
    );
    assert_eq!(
        cli.request("codeAction/resolve", action)["error"]["code"],
        -32801
    );
    assert_eq!(
        cli.request("joinbud/resolveRouteIdRename", proof)["error"]["code"],
        -32801
    );
    assert_eq!(
        cli.request("textDocument/diagnostic", json!({"textDocument":main_doc}))["result"]["items"],
        json!([])
    );
    cli.change(
        &uri(&routes),
        2,
        json!([{"text":route_src.replace("'invoice'","'unsaved-only'")} ]),
    );
    let pending = cli.request("textDocument/completion", good.clone());
    assert!(
        pending["result"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|i| i["label"] != "unsaved-only")
    );
    assert_eq!(fs::read_to_string(main).unwrap(), main_src);
    cli.shutdown();
}

#[test]
fn literal_lazy_module_navigation_inherits_the_parent_and_dynamic_loaders_remain_unknown() {
    let root = ProjectDir::new();
    let main = root.0.join("main.ts");
    let lazy = root.0.join("lazy.ts");
    fs::write(
        root.0.join("package.json"),
        r#"{"source":"main.ts","dependencies":{"@joinbud/router":"workspace:*"}}"#,
    )
    .unwrap();
    fs::write(&lazy,"import * as R from '@joinbud/router';\nexport const lazy = R.defineRoutes([{id: 'billing.item', path: 'items/:itemId'}]);").unwrap();
    let text = r#"import {defineRoutes,createRouteMatcher} from '@joinbud/router';
const routes=defineRoutes([{id:'area',path:'areas/:areaId',loadChildren:()=>import('./lazy.js').then(m=>m.lazy)}]);
const match=createRouteMatcher(routes,{rootId:'root'});
match.href({routeId:'billing.item'});
const unknown=defineRoutes([{id:'nav',path:'nav',loadChildren:getRuntimeChildren}]);
const maybe=createRouteMatcher(unknown,{rootId:'other'});
maybe.href({routeId:'dynamic.item'});
"#;
    fs::write(&main, text).unwrap();
    let mut cli = Client::start();
    cli.request(
        "initialize",
        json!({"rootUri":uri(&root.0),"capabilities":{}}),
    );
    cli.notify("initialized", json!({}));
    let pos = json!({"textDocument":{"uri":uri(&main)},"position":{"line":3,"character":23}});
    let def = cli.request("textDocument/definition", pos.clone());
    assert_eq!(def["result"]["uri"], uri(&lazy), "{def}");
    let hover = cli.request("textDocument/hover", pos);
    assert!(
        hover["result"]["contents"]["value"]
            .as_str()
            .unwrap()
            .contains("/areas/:areaId/items/:itemId")
    );
    let references = cli.request("textDocument/references",json!({"textDocument":{"uri":uri(&lazy)},"position":{"line":1,"character":43},"context":{"includeDeclaration":false}}));
    assert_eq!(references["result"][0]["uri"], uri(&main), "{references}");
    let diag = cli.request(
        "textDocument/diagnostic",
        json!({"textDocument":{"uri":uri(&main)}}),
    );
    assert_eq!(diag["result"]["items"], json!([]));
    cli.shutdown();
}

#[test]
fn route_graph_requests_cancel_and_remain_isolated_across_two_packages() {
    let root = ProjectDir::new();
    let a = root.0.join("one");
    let b = root.0.join("two");
    let text = "import {defineRoutes, createRouteMatcher} from '@joinbud/router';\nconst routes = defineRoutes([{id:'same',path:'reports'}]);\nconst matcher = createRouteMatcher(routes,{rootId:'root'});\nmatcher.href({routeId:'same'});\n";
    for dir in [&a, &b] {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("package.json"),
            r#"{"main":"main.ts","dependencies":{"@joinbud/router":"workspace:*"}}"#,
        )
        .unwrap();
        fs::write(dir.join("main.ts"), text).unwrap();
    }
    // Keep the first request busy with a cold parse while the transport accepts cancellation.
    let mut sizable = text.to_owned();
    for i in 0..12_000 {
        sizable.push_str(&format!("export const fixture{i} = {i};\n"));
    }
    fs::write(a.join("main.ts"), sizable).unwrap();
    let mut client = Client::start();
    let roots = json!([{"uri":uri(&a),"name":"one"},{"uri":uri(&b),"name":"two"}]);
    client.request(
        "initialize",
        json!({"workspaceFolders":roots,"capabilities":{}}),
    );
    client.notify("initialized", json!({}));
    let diag = json!({"textDocument":{"uri":uri(&a.join("main.ts"))}});
    for id in [100, 101] {
        client.send(
            json!({"jsonrpc":"2.0","id":id,"method":"textDocument/diagnostic","params":diag}),
        );
    }
    client.notify("$/cancelRequest", json!({"id":101}));
    let first = client.recv();
    let cancelled = client.recv();
    assert_eq!(first["id"], 100, "{first}");
    assert_eq!(first["result"]["items"], json!([]));
    assert_eq!(cancelled["id"], 101, "{cancelled}");
    assert_eq!(cancelled["error"]["code"], -32800, "{cancelled}");
    for dir in [&a, &b] {
        let document = uri(&dir.join("main.ts"));
        let refs=client.request("textDocument/references",json!({"textDocument":{"uri":document},"position":{"line":3,"character":25},"context":{"includeDeclaration":true}}));
        let entries = refs["result"].as_array().unwrap();
        assert_eq!(entries.len(), 2, "{refs}");
        assert!(entries.iter().all(|s| s["uri"] == document), "{refs}");
    }
    client.shutdown();
}

#[test]
fn unsaved_overlay_and_failed_generation_preserve_published_contract() {
    let dir = ProjectDir::new();
    let entry = dir.0.join("main.ts");
    let source = "import { defineRoutes } from '@joinbud/router';\nexport const routes=defineRoutes([{id:'home',path:'home'}]);";
    fs::write(
        dir.0.join("package.json"),
        r#"{"name":"app","main":"main.ts","dependencies":{"@joinbud/router":"workspace:*"}}"#,
    )
    .unwrap();
    fs::write(dir.0.join("joinbud.routes.json"), r#"{"entry":"main.ts"}"#).unwrap();
    fs::write(&entry, source).unwrap();
    let generate = || {
        Command::new(env!("CARGO_BIN_EXE_joinbud"))
            .args(["routes", "generate"])
            .current_dir(&dir.0)
            .output()
            .unwrap()
    };
    let mut client = Client::start();
    client.request(
        "initialize",
        json!({"rootUri":uri(&dir.0),"capabilities":{}}),
    );
    client.notify("initialized", json!({}));
    let file = uri(&entry);
    client.open(&file, source, 1);
    assert!(client.status(&file)["result"]["generatedContractGeneration"].is_null());
    let first = generate();
    assert!(
        first.status.success(),
        "{}",
        String::from_utf8_lossy(&first.stderr)
    );
    let accepted = client.status(&file)["result"].clone();
    assert_eq!(
        accepted["generatedContractGeneration"]
            .as_str()
            .unwrap()
            .len(),
        64
    );
    let edited = source.replace("'home'", "'inbox'");
    client.change(&file, 2, json!([{"text":edited}]));
    let pending = client.status(&file)["result"].clone();
    assert_eq!(pending["documentVersion"], 2);
    assert_ne!(
        pending["analysisGeneration"],
        accepted["analysisGeneration"]
    );
    assert_eq!(
        pending["generatedContractGeneration"],
        accepted["generatedContractGeneration"]
    );
    assert!(pending["runtimeBuildGeneration"].is_null());
    fs::write(&entry, "export const routes = [;").unwrap();
    assert!(!generate().status.success());
    assert_eq!(
        client.status(&file)["result"]["generatedContractGeneration"],
        accepted["generatedContractGeneration"]
    );
    fs::write(&entry, edited).unwrap();
    assert!(generate().status.success());
    assert_ne!(
        client.status(&file)["result"]["generatedContractGeneration"],
        accepted["generatedContractGeneration"]
    );
    client.shutdown();
}

#[test]
fn completed_build_status_requires_matching_well_formed_route_revision() {
    let dir = ProjectDir::new();
    let entry = dir.0.join("main.ts");
    let document = uri(&entry);
    fs::write(&entry, "export const a=1").unwrap();
    fs::write(dir.0.join("package.json"), r#"{"name":"app"}"#).unwrap();
    fs::create_dir_all(dir.0.join(".joinbud")).unwrap();
    fs::create_dir_all(dir.0.join("dist/joinbud")).unwrap();
    let mut client = Client::start();
    client.request(
        "initialize",
        json!({"rootUri":uri(&dir.0),"capabilities":{}}),
    );
    client.notify("initialized", json!({}));
    for (revision, valid) in [
        (None, false),
        (Some(json!({"generation":1})), false),
        (Some(json!("stale")), false),
        (Some(Value::Null), true),
        (Some(json!("a".repeat(64))), true),
    ] {
        let mut receipt = json!({"report":"dist/joinbud/compiler-report.json","environment":"client","generation":"completed"});
        let mut report = json!({"environment":"client","generation":"completed"});
        if let Some(r) = revision {
            receipt["routeGeneration"] = r.clone();
            report["routeGeneration"] = r;
        }
        fs::write(
            dir.0.join(".joinbud/build-client.json"),
            serde_json::to_vec(&receipt).unwrap(),
        )
        .unwrap();
        fs::write(
            dir.0.join("dist/joinbud/compiler-report.json"),
            serde_json::to_vec(&report).unwrap(),
        )
        .unwrap();
        let status = client.status(&document);
        let wanted = if valid {
            json!("completed")
        } else {
            Value::Null
        };
        assert_eq!(
            status["result"]["runtimeBuildGeneration"], wanted,
            "{status}"
        );
    }
    client.shutdown();
}

#[test]
fn navigation_and_outlet_features_follow_bound_matcher_and_plan_owners() {
    let dir = ProjectDir::new();
    let main = dir.0.join("main.ts");
    let features = dir.0.join("feature.ts");
    fs::write(
        dir.0.join("package.json"),
        r#"{"main":"main.ts","dependencies":{"@joinbud/router":"*"}} "#,
    )
    .unwrap();
    let graph = r#"import * as R from '@joinbud/router';
export const routes = R.defineRoutes([
  {id:'area',path:'a',children:[{id:'detail',path:'d',outlet:'inspector'}]},
  {id:'user',path:'u',children:[{id:'alerts',path:'alerts',outlet:'notifications'}]},
  {id:'help',path:'help',outlet:'overlay'}
]);
export const match = R.createRouteMatcher(routes,{rootId:'one'});
export const nav = R.createNavigation(match,{root});
export const other = R.createRouteMatcher(routes,{rootId:'two'});
"#;
    let main_src = r#"import {nav as app,match,other} from './feature.js';
app.navigate({routeId:'detail'});
app.navigate({routeId:'missing'});
const plan = await match.recognize('/a');
match.outletHref(plan, null, 'rootName', []);
match.outletHref(plan, plan.get('area')!, 'childName', []);
match.outletHref(plan, plan.get('area') ?? null, 'maybeName', []);
other.outletHref(plan, null, 'anotherMatcher', []);
function unrelated(app: any) {app.navigate({routeId:'shadow'});}
"#;
    fs::write(&features, graph).unwrap();
    fs::write(&main, main_src).unwrap();
    let check = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .arg("check")
        .current_dir(&dir.0)
        .output()
        .unwrap();
    let output = String::from_utf8(check.stdout).unwrap();
    assert!(
        !check.status.success()
            && output.contains("JB-ROUTE-002")
            && output.contains("missing")
            && !output.contains("shadow"),
        "{output}"
    );
    let mut cli = Client::start();
    cli.request("initialize",json!({"rootUri":uri(&dir.0),"capabilities":{"workspace":{"workspaceEdit":{"documentChanges":true}}}}));
    cli.notify("initialized", json!({}));
    cli.open(&uri(&main), main_src, 1);
    cli.open(&uri(&features), graph, 1);
    let at = |word: &str| {
        let (line, text) = main_src
            .lines()
            .enumerate()
            .find(|(_, t)| t.contains(word))
            .unwrap();
        json!({"textDocument":{"uri":uri(&main)},"position":{"line":line,"character":text.find(word).unwrap()+1}})
    };
    let codes = cli.request(
        "textDocument/diagnostic",
        json!({"textDocument":{"uri":uri(&main)}}),
    );
    assert_eq!(codes["result"]["items"].as_array().unwrap().len(), 1);
    assert_eq!(codes["result"]["items"][0]["code"], "JB-ROUTE-002");
    assert_eq!(
        cli.request("textDocument/definition", at("detail"))["result"]["uri"],
        uri(&features)
    );
    let mut params = at("detail");
    params["context"] = json!({"includeDeclaration":true});
    assert_eq!(
        cli.request("textDocument/references", params)["result"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let completion = |cli: &mut Client, word: &str| -> Value {
        cli.request("textDocument/completion", at(word))["result"].clone()
    };
    let labels = |v: Value| {
        v["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["label"].as_str().unwrap().to_string())
            .collect::<Vec<_>>()
    };
    assert!(labels(completion(&mut cli, "missing")).contains(&"detail".to_owned()));
    assert_eq!(labels(completion(&mut cli, "rootName")), ["overlay"]);
    assert_eq!(labels(completion(&mut cli, "childName")), ["inspector"]);
    assert_eq!(
        labels(completion(&mut cli, "maybeName")),
        ["inspector", "overlay"]
    );
    assert_eq!(completion(&mut cli, "anotherMatcher"), Value::Null);
    assert_eq!(completion(&mut cli, "shadow"), Value::Null);
    fs::write(
        dir.0.join("joinbud.routes.json"),
        r#"{"entry":"feature.ts","exportName":"routes"}"#,
    )
    .unwrap();
    let generated = dir.0.join(".joinbud/routes.ts");
    assert_eq!(
        completion(&mut cli, "childName"),
        json!({"isIncomplete":true,"items":[]})
    );
    assert!(!generated.exists());
    let generate = || {
        Command::new(env!("CARGO_BIN_EXE_joinbud"))
            .args(["routes", "generate"])
            .current_dir(&dir.0)
            .output()
            .unwrap()
    };
    let first = generate();
    assert!(
        first.status.success(),
        "{}",
        String::from_utf8_lossy(&first.stderr)
    );
    assert_eq!(labels(completion(&mut cli, "childName")), ["inspector"]);
    let contract = fs::read(&generated).unwrap();
    let saved_new = graph.replace("inspector", "saved-new");
    fs::write(&features, &saved_new).unwrap();
    cli.notify(
        "textDocument/didClose",
        json!({"textDocument":{"uri":uri(&features)}}),
    );
    assert_eq!(
        completion(&mut cli, "childName"),
        json!({"isIncomplete":true,"items":[]})
    );
    assert_eq!(fs::read(&generated).unwrap(), contract);
    assert!(generate().status.success());
    assert_eq!(labels(completion(&mut cli, "childName")), ["saved-new"]);
    cli.open(&uri(&features), &saved_new, 1);
    cli.change(
        &uri(&features),
        2,
        json!([{"text":graph.replace("inspector","unpublished")}]),
    );
    assert_eq!(
        completion(&mut cli, "childName"),
        json!({"isIncomplete":true,"items":[]})
    );
    cli.shutdown();
}

#[test]
fn cli_and_editor_share_di_and_component_rules_for_a_non_router_project() {
    let dir = ProjectDir::new();
    let main = dir.0.join("main.tsx");
    fs::write(
        dir.0.join("package.json"),
        r#"{"source":"main.tsx","dependencies":{"@joinbud/di":"*","@joinbud/react":"*"}} "#,
    )
    .unwrap();
    let source = r#"import {inject as take} from '@joinbud/di';
import * as DI from '@joinbud/di';
take(key, {self:true,skipSelf:true});
DI.createInjector({providers:[{provide:key,useValue:42,useExisting:key2}]});
function Panel(){'use joinbud'; if (flag) return null; return <p/>;}
function shadow(take: any){take(key,{self:true,skipSelf:true});}
take(key, {self:true,...dynamic,skipSelf:true});
take(key, {self:false,skipSelf:true});
DI.createInjector({providers:[{provide:key,useValue:42,...rest}]});
DI.createInjector({providers:[{provide:key,useFactory:()=>42}]});
"#;
    fs::write(&main, source).unwrap();
    let check = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .arg("check")
        .current_dir(&dir.0)
        .output()
        .unwrap();
    assert!(!check.status.success());
    let output = String::from_utf8(check.stdout).unwrap();
    let mut cli = Client::start();
    cli.request(
        "initialize",
        json!({"rootUri":uri(&dir.0),"capabilities":{}}),
    );
    cli.notify("initialized", json!({}));
    let doc = json!({"textDocument":{"uri":uri(&main)}});
    cli.open(&uri(&main), source, 1);
    let result = cli.request("textDocument/diagnostic", doc.clone());
    let items = result["result"]["items"].as_array().unwrap();
    assert_eq!(items.len(), 3, "{result}");
    for (finding, (line, needle, code)) in items.iter().zip([
        (2, "{self", "JB-DI-001"),
        (3, "{provide:", "JB-DI-002"),
        (4, "if (flag)", "JB-REACT-001"),
    ]) {
        let character = source.lines().nth(line).unwrap().find(needle).unwrap();
        assert_eq!(finding["code"], code);
        assert_eq!(
            finding["range"]["start"],
            json!({"line":line,"character":character})
        );
        assert!(
            output.contains(&format!("main.tsx:{}:{} {code}", line + 1, character + 1)),
            "{output}"
        );
    }
    let repaired = source
        .replace("self:true,skipSelf:true", "self:false,skipSelf:true")
        .replace(",useExisting:key2", "")
        .replace("if (flag) return null; ", "");
    cli.change(&uri(&main), 2, json!([{"text":repaired}]));
    assert_eq!(
        cli.request("textDocument/diagnostic", doc.clone())["result"]["items"],
        json!([])
    );
    assert_eq!(fs::read_to_string(&main).unwrap(), source);
    assert!(!dir.0.join(".joinbud").exists());
    cli.notify("textDocument/didClose", doc.clone());
    assert_eq!(
        cli.request("textDocument/diagnostic", doc)["result"]["items"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    cli.shutdown();
}

#[test]
fn configured_entry_and_unimported_open_consumers_share_one_route_graph() {
    // Regression: the editor ignored `joinbud.routes.json`, so every feature request failed
    // with a JSON-RPC error unless package.json happened to name the route module.
    let dir = ProjectDir::new();
    fs::create_dir_all(dir.0.join("src")).unwrap();
    fs::write(
        dir.0.join("package.json"),
        r#"{"name":"app","dependencies":{"@joinbud/router":"workspace:*"}}"#,
    )
    .unwrap();
    fs::write(
        dir.0.join("joinbud.routes.json"),
        r#"{"entry":"src/routes.ts"}"#,
    )
    .unwrap();
    let routes = "import { defineRoutes } from '@joinbud/router';\nexport const routes = defineRoutes([{ id: 'invoice', path: 'invoices/:id' }]);";
    let page = "import { createRouteMatcher } from '@joinbud/router';\nimport { routes } from './routes';\nconst m = createRouteMatcher(routes, { rootId: 'r' });\nm.href({ routeId: 'invoice', params: { id: '1' } });";
    fs::write(dir.0.join("src/routes.ts"), routes).unwrap();
    fs::write(dir.0.join("src/page.ts"), page).unwrap();
    let mut client = Client::start();
    client.request(
        "initialize",
        json!({"rootUri":uri(&dir.0),"capabilities":{}}),
    );
    client.notify("initialized", json!({}));
    let file = uri(&dir.0.join("src/page.ts"));
    client.open(&file, page, 1);
    let at = json!({"textDocument":{"uri":file},"position":{"line":3,"character":22}});
    let hover = client.request("textDocument/hover", at.clone());
    assert!(
        hover["result"]["contents"]["value"]
            .as_str()
            .is_some_and(|v| v.contains("/invoices/:id")),
        "{hover}"
    );
    let definition = client.request("textDocument/definition", at.clone());
    assert_eq!(
        definition["result"]["uri"],
        uri(&dir.0.join("src/routes.ts")),
        "{definition}"
    );
    // No contract generated yet: completion is withheld (LSP-08) and the reason is visible.
    let diagnostics = client.request(
        "textDocument/diagnostic",
        json!({"textDocument":{"uri":file}}),
    );
    assert_eq!(
        diagnostics["result"]["items"][0]["code"], "JB-CONTRACT-PENDING",
        "{diagnostics}"
    );
    // A file outside every workspace folder gets an empty answer, not an error popup.
    let outside = client.request(
        "textDocument/hover",
        json!({"textDocument":{"uri":"file:///elsewhere/x.ts"},"position":{"line":0,"character":0}}),
    );
    assert!(outside.get("error").is_none(), "{outside}");
    client.shutdown();
}

#[test]
fn routes_inspect_reports_ids_paths_lazy_boundaries_owners_and_eligibility() {
    let dir = ProjectDir::new();
    fs::create_dir_all(dir.0.join("app/settings")).unwrap();
    fs::write(
        dir.0.join("package.json"),
        r#"{"name":"app","dependencies":{"@joinbud/router":"workspace:*"}}"#,
    )
    .unwrap();
    fs::write(
        dir.0.join("joinbud.routes.json"),
        r#"{"entry":"routes.ts","files":"app"}"#,
    )
    .unwrap();
    fs::write(
        dir.0.join("routes.ts"),
        "import { defineRoutes } from '@joinbud/router';\nexport const routes = defineRoutes([{ id: 'shop', path: 'shop', canActivate: [() => true], children: [{ id: 'cart', path: 'cart', outlet: 'side', entryEnvironment: 'client', loadComponent: () => import('./cart') }] }]);",
    )
    .unwrap();
    fs::write(dir.0.join("cart.ts"), "export default 1;").unwrap();
    fs::write(dir.0.join("app/settings/page.tsx"), "export default 1;").unwrap();
    let run = |args: &[&str]| {
        let out = Command::new(env!("CARGO_BIN_EXE_joinbud"))
            .args(args)
            .current_dir(&dir.0)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap()
    };
    let report: Value = serde_json::from_str(&run(&["routes", "inspect", "--json"])).unwrap();
    let routes = &report["collections"][0]["routes"];
    assert_eq!(routes[0]["id"], "shop");
    assert_eq!(routes[0]["policies"], json!(["canActivate"]));
    assert_eq!(routes[1]["path"], "/shop/cart");
    assert_eq!(routes[1]["owner"], "shop");
    assert_eq!(routes[1]["outlet"], "side");
    assert_eq!(routes[1]["eligibility"], "client");
    assert_eq!(routes[1]["lazyComponent"], true);
    assert_eq!(
        report["fileRoutes"],
        json!([{"id":"file:settings","path":"/settings","outlet":"primary"}])
    );
    let text = run(&["routes", "inspect"]);
    assert!(
        text.contains("cart") && text.contains("client-only") && text.contains("lazy component"),
        "{text}"
    );
}
