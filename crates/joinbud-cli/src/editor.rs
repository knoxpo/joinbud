//! A reader owns project mutation. One analysis worker can read a stable overlay while
//! the reader accepts cancellation or an edit, and validates its generation before reply.
use super::{
    documents::{self, Change, Encoding, Project, Snapshot},
    wire,
};
use joinbud_analysis::{ANALYZER_VERSION, analyze};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    io::{self, BufRead, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
};

fn answer(id: &Value, result: Value) -> Value {
    json!({"jsonrpc":"2.0","id":id,"result":result})
}
fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}
fn log(message: &str) -> Value {
    json!({"jsonrpc":"2.0","method":"window/logMessage","params":{"type":2,"message":message}})
}

const OUTSIDE: &str = "file does not belong to an initialized workspace folder";
/// Request failures that only mean "no Joinbud answer for this file". Malformed requests, busy
/// queues and duplicate IDs remain protocol errors.
const NOT_OURS: &[&str] = &[
    OUTSIDE,
    "document requires full text resynchronization",
    "saved document unavailable",
    "saved document outside project",
    "expected a regular file",
    "saved document requires UTF-8",
    "document exceeds limit",
];
type Pending = Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>;
struct Work {
    route: Option<crate::routes::Request>,
    id: Value,
    key: String,
    path: PathBuf,
    root: String,
    doc: Arc<Snapshot>,
    generation: u64,
    current: Arc<AtomicU64>,
    cancelled: Arc<AtomicBool>,
}
impl Work {
    fn stale(&self) -> Option<Value> {
        if self.cancelled.load(Ordering::Acquire) {
            Some(error(&self.id, -32800, "request cancelled"))
        } else if self.current.load(Ordering::Acquire) != self.generation {
            Some(error(&self.id, -32801, "document snapshot superseded"))
        } else {
            None
        }
    }
    fn run(&self) -> Value {
        if let Some(stale) = self.stale() {
            return stale;
        }
        if let Some(request) = &self.route {
            let (text, workspace, encoding) =
                (&self.doc.text, &request.workspace, request.encoding);
            // LSP-20: a compute binding leads to its Rust function before anything else is asked.
            if request.method == "textDocument/definition"
                && let Ok(position) = documents::Position::deserialize(&request.params["position"])
                && let Ok(offset) = position.offset(text, encoding)
                && let Some(location) =
                    crate::compute::definition(&self.path, text, offset, workspace, encoding)
            {
                return answer(&self.id, location);
            }
            return match request.result(&self.path, self.generation, &|| self.stale().is_some()) {
                Ok(mut value) => {
                    if request.method == "textDocument/diagnostic"
                        && let Some(items) = value["items"].as_array_mut()
                    {
                        items.extend(crate::compute::diagnostics(
                            &self.path, text, workspace, encoding,
                        ));
                    }
                    answer(&self.id, value)
                }
                Err((code, why)) => error(&self.id, code, &why),
            };
        }
        let facts = self
            .doc
            .facts
            .get_or_init(|| analyze(&self.path, &self.doc.text));
        let saved = url::Url::parse(&self.root)
            .ok()
            .and_then(|u| u.to_file_path().ok())
            .and_then(|workspace| {
                self.path
                    .ancestors()
                    .filter(|dir| dir.starts_with(&workspace))
                    .find(|dir| dir.join("package.json").is_file())
                    .map(crate::generations::read)
            });
        answer(
            &self.id,
            json!({"project":self.root,"documentVersion":self.doc.version,
            "analysisGeneration":self.generation,"analyzerVersion":ANALYZER_VERSION,
            "generatedContractGeneration":saved.as_ref().and_then(|p|p.contract.as_ref()),"runtimeBuildGeneration":saved.as_ref().and_then(|p|p.build.as_ref()),
            "utf8Bytes":facts.utf8_bytes,"lines":facts.lines,"imports":facts.imports}),
        )
    }
}

#[derive(PartialEq)]
enum Phase {
    New,
    Negotiated,
    Running,
    Shutdown,
}
struct Session {
    can_edit: bool,
    entry: Option<PathBuf>,
    phase: Phase,
    projects: Vec<Project>,
    encoding: Encoding,
    jobs: mpsc::SyncSender<Work>,
    pending: Pending,
    /// The native language server of a native application, started on initialize.
    native: Option<crate::native::Bridge>,
    native_out: mpsc::Sender<Value>,
}

fn folder_uris(value: &Value) -> Result<Vec<String>, &'static str> {
    value
        .as_array()
        .ok_or("expected workspace folder array")?
        .iter()
        .map(|folder| {
            folder
                .get("uri")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .ok_or("missing workspace folder URI")
        })
        .collect()
}

impl Session {
    fn project(&mut self, path: &Path) -> Result<&mut Project, &'static str> {
        self.projects
            .iter_mut()
            .filter(|p| path.starts_with(&p.root))
            .max_by_key(|p| p.root.components().count())
            .ok_or(OUTSIDE)
    }
    fn initialize(&mut self, params: &Value) -> Result<Value, &'static str> {
        if self.phase != Phase::New {
            return Err("session already initialized");
        }
        if let Some(expected) = params.pointer("/initializationOptions/joinbud/analyzerVersion")
            && expected != ANALYZER_VERSION
        {
            return Err("incompatible Joinbud analyzer version");
        }
        let mut roots = match params.get("workspaceFolders") {
            Some(folders) if !folders.is_null() => folder_uris(folders)?,
            _ => Vec::new(),
        };
        if roots.is_empty()
            && let Some(root) = params["rootUri"].as_str()
        {
            roots.push(root.into());
        }
        if roots.is_empty() {
            return Err("open a workspace folder to initialize Joinbud");
        }
        let projects = roots
            .into_iter()
            .map(Project::new)
            .collect::<Result<Vec<_>, _>>()?;
        documents::update_projects(&mut self.projects, &[], projects)?;
        let roots: Vec<PathBuf> = self.projects.iter().map(|p| p.root.clone()).collect();
        self.native = crate::native::Bridge::start(&roots, self.native_out.clone());
        self.encoding =
            Encoding::negotiate(&params["capabilities"]["general"]["positionEncodings"]);
        self.can_edit = params.pointer("/capabilities/workspace/workspaceEdit/documentChanges")
            == Some(&Value::Bool(true))
            && params
                .pointer("/capabilities/textDocument/codeAction/resolveSupport/properties")
                .and_then(Value::as_array)
                .is_some_and(|v| v.iter().any(|field| field == "edit"));
        self.entry = params
            .pointer("/initializationOptions/joinbud/entry")
            .and_then(Value::as_str)
            .map(PathBuf::from);
        self.phase = Phase::Negotiated;
        Ok(
            json!({"serverInfo":{"name":"joinbud","version":env!("CARGO_PKG_VERSION")},
            "capabilities":{"positionEncoding":self.encoding.name(),
            "diagnosticProvider":{"identifier":"joinbud","interFileDependencies":true,"workspaceDiagnostics":false},
            "completionProvider":{},"hoverProvider":true,"definitionProvider":true,"referencesProvider":true,
            "codeActionProvider":{"codeActionKinds":["quickfix","refactor.rewrite"],"resolveProvider":self.can_edit},"textDocumentSync":{"openClose":true,"change":2,"save":true},
            "workspace":{"workspaceFolders":{"supported":true,"changeNotifications":true}},
            "experimental":{"joinbud":{"analyzerVersion":ANALYZER_VERSION,"documentStatus":true,"routeIdRenamePreview":self.can_edit}}}}),
        )
    }

    fn notify(&mut self, method: &str, params: &Value) -> Result<(), &'static str> {
        match method {
            "$/cancelRequest" => {
                if let Some(flag) = self.pending.lock().unwrap().get(&params["id"].to_string()) {
                    flag.store(true, Ordering::Release);
                }
            }
            "initialized" if self.phase == Phase::Negotiated => self.phase = Phase::Running,
            _ if self.phase != Phase::Running => return Ok(()),
            "workspace/didChangeWorkspaceFolders" => {
                let event = &params["event"];
                let removed = folder_uris(&event["removed"])?
                    .iter()
                    .map(|u| documents::path(u))
                    .collect::<Result<Vec<_>, _>>()?;
                let added = folder_uris(&event["added"])?
                    .into_iter()
                    .map(Project::new)
                    .collect::<Result<Vec<_>, _>>()?;
                documents::update_projects(&mut self.projects, &removed, added)?;
            }
            "workspace/didChangeWatchedFiles" => {
                let changes = params["changes"]
                    .as_array()
                    .ok_or("expected file changes")?;
                for item in changes {
                    let file =
                        documents::path(item["uri"].as_str().ok_or("missing changed file URI")?)?;
                    if let Ok(project) = self.project(&file) {
                        project.saved();
                    }
                }
            }
            "textDocument/didOpen"
            | "textDocument/didChange"
            | "textDocument/didClose"
            | "textDocument/didSave" => {
                let doc = &params["textDocument"];
                let uri = doc["uri"].as_str().ok_or("missing document URI")?;
                let path = documents::path(uri)?;
                let encoding = self.encoding;
                let Some(project) = self
                    .projects
                    .iter_mut()
                    .filter(|p| path.starts_with(&p.root))
                    .max_by_key(|p| p.root.components().count())
                else {
                    return Ok(()); // not ours; see OUTSIDE
                };
                let forward =
                    |project: &mut Project, native: &mut Option<crate::native::Bridge>| {
                        if let Some(bridge) = native {
                            let text = project.snapshot(&path).ok();
                            let version = doc["version"].as_i64().unwrap_or(0);
                            bridge.document(
                                method,
                                &path,
                                uri,
                                version,
                                text.as_ref().map(|t| &*t.text),
                            );
                        }
                    };
                if method.ends_with("/didClose") {
                    project.close(&path);
                    forward(project, &mut self.native);
                    return Ok(());
                }
                if method.ends_with("/didSave") {
                    project.saved();
                    forward(project, &mut self.native);
                    return Ok(());
                }
                let version = doc["version"]
                    .as_i64()
                    .and_then(|v| i32::try_from(v).ok())
                    .ok_or("invalid document version")?;
                if method.ends_with("/didOpen") {
                    project.open(
                        path.clone(),
                        doc["text"].as_str().ok_or("missing document text")?.into(),
                        version,
                    )?;
                } else {
                    let edits = Vec::<Change>::deserialize(&params["contentChanges"])
                        .map_err(|_| "invalid contentChanges")?;
                    project.change(&path, version, edits, encoding)?;
                }
                forward(project, &mut self.native);
            }
            _ => {}
        }
        Ok(())
    }

    fn enqueue(&mut self, id: &Value, method: &str, params: &Value) -> Result<(), &'static str> {
        let uri = if matches!(
            method,
            "codeAction/resolve" | "joinbud/resolveRouteIdRename"
        ) {
            &params["data"]["uri"]
        } else {
            &params["textDocument"]["uri"]
        };
        let path = documents::path(uri.as_str().ok_or("missing document URI")?)?;
        let encoding = self.encoding;
        let can_edit = self.can_edit;
        let entry = self.entry.clone();
        let project = self.project(&path)?;
        let doc = project.snapshot(&path)?;
        let route = if method == "joinbud/documentStatus" {
            None
        } else {
            Some(crate::routes::Request {
                method: method.into(),
                params: params.clone(),
                workspace: project.root.clone(),
                overlays: project.route_overlays()?,
                cache: project.route_cache.clone(),
                encoding,
                can_edit,
                entry,
            })
        };
        let cancelled = Arc::new(AtomicBool::new(false));
        let key = id.to_string();
        let job = Work {
            route,
            id: id.clone(),
            key: key.clone(),
            path,
            root: project.uri.clone(),
            doc,
            generation: project.generation.load(Ordering::Acquire),
            current: project.generation.clone(),
            cancelled: cancelled.clone(),
        };
        let mut pending = self.pending.lock().unwrap();
        if pending.contains_key(&key) {
            return Err("duplicate request ID");
        }
        self.jobs
            .try_send(job)
            .map_err(|_| "native analysis queue full or closed")?;
        pending.insert(key, cancelled);
        Ok(())
    }

    fn request(&mut self, id: &Value, method: &str, params: &Value) -> Option<Value> {
        if method == "initialize" {
            return Some(match self.initialize(params) {
                Ok(v) => answer(id, v),
                Err(msg) => error(id, -32602, msg),
            });
        }
        if self.phase == Phase::Shutdown {
            return Some(error(id, -32600, "server has shut down"));
        }
        if self.phase != Phase::Running {
            return Some(error(id, -32002, "server is not initialized"));
        }
        match method {
            "shutdown" => {
                self.phase = Phase::Shutdown;
                for flag in self.pending.lock().unwrap().values() {
                    flag.store(true, Ordering::Release);
                }
                Some(answer(id, Value::Null))
            }
            "joinbud/documentStatus"
            | "textDocument/diagnostic"
            | "textDocument/completion"
            | "textDocument/hover"
            | "textDocument/definition"
            | "textDocument/references"
            | "textDocument/codeAction"
            | "codeAction/resolve"
            | "joinbud/previewRouteIdRename"
            | "joinbud/resolveRouteIdRename" => match self.enqueue(id, method, params) {
                Ok(()) => None,
                // Files outside every folder, unreadable/oversized closed files and buffers awaiting
                // resync have no Joinbud answer; an error here would surface as an editor popup.
                Err(msg)
                    if !method.contains("resolve")
                        && method != "joinbud/documentStatus"
                        && NOT_OURS.contains(&msg) =>
                {
                    Some(answer(id, crate::routes::empty(method)))
                }
                Err(msg) => Some(error(id, -32602, msg)),
            },
            _ => Some(error(id, -32601, "method not found")),
        }
    }
}

pub(crate) fn run(mut input: impl BufRead, output: impl Write + Send) -> io::Result<()> {
    let output = Mutex::new(output);
    let pending: Pending = Arc::default();
    let (jobs, queue) = mpsc::sync_channel::<Work>(16);
    let (native_out, native_in) = mpsc::channel::<Value>();
    thread::scope(|scope| {
        let sink = &output;
        // Native diagnostics arrive on their own thread and share the editor's output.
        let forwarder = scope.spawn(move || crate::native::forward(sink, native_in));
        let registry = pending.clone();
        let worker = thread::Builder::new()
            .stack_size(joinbud_analysis::ANALYSIS_STACK_BYTES)
            .spawn_scoped(scope, move || -> io::Result<()> {
                while let Ok(job) = queue.recv() {
                    let reply = job.run();
                    let mut out = sink.lock().unwrap();
                    let mut map = registry.lock().unwrap();
                    wire::write(&mut *out, &job.stale().unwrap_or(reply))?;
                    map.remove(&job.key);
                }
                Ok(())
            })?;
        let mut state = Session {
            can_edit: false,
            entry: None,
            phase: Phase::New,
            projects: Vec::new(),
            encoding: Encoding::Utf16,
            jobs,
            pending: pending.clone(),
            native: None,
            native_out,
        };
        let result = (|| -> io::Result<()> {
            loop {
                let Some(bytes) = wire::read(&mut input)? else {
                    return Err(io::Error::other("editor transport closed before exit"));
                };
                // Serialize mutation and final generation checks with emission, never with parsing.
                let mut out = output.lock().unwrap();
                let reply = match serde_json::from_slice::<Value>(&bytes) {
                    Err(_) => Some(error(&Value::Null, -32700, "invalid JSON")),
                    Ok(msg) => {
                        let id = msg.get("id");
                        let method = msg["method"].as_str();
                        match (msg["jsonrpc"].as_str(), method, id) {
                            (Some("2.0"), Some(method), Some(id))
                                if id.is_i64() || id.is_string() =>
                            {
                                state.request(id, method, &msg["params"])
                            }
                            (Some("2.0"), Some("exit"), None) => {
                                return if state.phase == Phase::Shutdown {
                                    Ok(())
                                } else {
                                    Err(io::Error::other("exit before shutdown"))
                                };
                            }
                            (Some("2.0"), Some(method), None) => {
                                state.notify(method, &msg["params"]).err().map(log)
                            }
                            _ => Some(error(&Value::Null, -32600, "invalid JSON-RPC request")),
                        }
                    }
                };
                if let Some(value) = reply {
                    wire::write(&mut *out, &value)?;
                }
            }
        })();
        drop(state);
        worker.join().expect("analysis worker failed")?;
        forwarder
            .join()
            .expect("native diagnostics forwarder failed");
        result
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancelled_and_superseded_requests_cannot_publish_source_facts() {
        let (jobs, work) = mpsc::sync_channel(1);
        let mut state = Session {
            can_edit: false,
            entry: None,
            phase: Phase::Running,
            encoding: Encoding::Utf16,
            projects: vec![Project::new("file:///workspace".into()).unwrap()],
            jobs,
            pending: Pending::default(),
            native: None,
            native_out: mpsc::channel().0,
        };
        let uri = "file:///workspace/new.ts";
        let doc = json!({"textDocument":{"uri":uri}});
        state.notify("textDocument/didOpen",&json!({"textDocument":{"uri":uri,"text":"import '@joinbud/signals';","version":1}})).unwrap();
        assert!(
            state
                .request(&json!(1), "joinbud/documentStatus", &doc)
                .is_none()
        );
        state.notify("$/cancelRequest", &json!({"id":1})).unwrap();
        let cancelled = work.recv().unwrap();
        assert_eq!(cancelled.run()["error"]["code"], -32800);
        assert!(cancelled.doc.facts.get().is_none());

        assert!(
            state
                .request(&json!(2), "joinbud/documentStatus", &doc)
                .is_none()
        );
        let old = work.recv().unwrap();
        state.notify("textDocument/didChange",&json!({"textDocument":{"uri":uri,"version":2},"contentChanges":[{"text":"// replacement"}]})).unwrap();
        assert_eq!(old.run()["error"]["code"], -32801);
        assert!(old.doc.facts.get().is_none());
    }

    #[test]
    fn compute_bridges_report_rust_reasons_contract_status_and_origins() {
        let root = std::env::temp_dir().join(format!("joinbud-lsp-compute-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("native/src")).unwrap();
        std::fs::create_dir_all(root.join(".joinbud/compute")).unwrap();
        let root = root.canonicalize().unwrap();
        let write = |file: &str, text: &str| std::fs::write(root.join(file), text).unwrap();
        write("package.json", "{}");
        write(
            "native/Cargo.toml",
            "[package]\nname = \"native\"\n\n[dependencies]\njoinbud-compute = \"0.1\"\n",
        );
        write(
            "native/src/lib.rs",
            "use joinbud_compute::export;\n\n#[export]\npub fn scale_all(a: u32) -> u32 { a }\n\n#[export]\npub fn size(n: usize) -> u32 { 0 }\n",
        );
        write(".joinbud/compute/native.json", "{\"crate\":\"native\"}\n");
        write(".joinbud/compute/native.d.ts", "// from an earlier build\n");
        write(
            "app.ts",
            "import { scaleAll, size } from 'virtual:joinbud/compute/native';\nscaleAll(1);\n",
        );

        let (jobs, work) = mpsc::sync_channel(1);
        let uri = |file: &str| {
            url::Url::from_file_path(root.join(file))
                .unwrap()
                .to_string()
        };
        let mut state = Session {
            can_edit: false,
            entry: None,
            phase: Phase::Running,
            encoding: Encoding::Utf16,
            projects: vec![Project::new(uri("")).unwrap()],
            jobs,
            pending: Pending::default(),
            native: None,
            native_out: mpsc::channel().0,
        };
        let mut ask = |id: i32, method: &str, params: Value| {
            assert!(state.request(&json!(id), method, &params).is_none());
            work.recv().unwrap().run()["result"].clone()
        };
        let codes = |result: &Value| -> Vec<String> {
            result["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|i| i["code"].as_str().unwrap().to_string())
                .collect()
        };
        let document = |file: &str| json!({"textDocument":{"uri":uri(file)}});

        // TypeScript side: the bindings are stale, and one imported name is not exported.
        let ts = ask(1, "textDocument/diagnostic", document("app.ts"));
        assert_eq!(codes(&ts), ["JB-COMPUTE-002", "JB-COMPUTE-003"]);
        assert!(
            ts["items"][1]["message"]
                .as_str()
                .unwrap()
                .contains("usize")
        );
        assert_eq!(
            ts["items"][1]["range"]["start"],
            json!({"line":0,"character":19})
        );

        // A use of the binding leads to the Rust function's name.
        let target = ask(
            2,
            "textDocument/definition",
            json!({"textDocument":{"uri":uri("app.ts")},"position":{"line":1,"character":3}}),
        );
        assert_eq!(target["uri"], uri("native/src/lib.rs"));
        assert_eq!(
            target["range"],
            json!({"start":{"line":3,"character":7},"end":{"line":3,"character":16}})
        );

        // Rust side: the rejected item says why, at its name.
        let rs = ask(3, "textDocument/diagnostic", document("native/src/lib.rs"));
        assert_eq!(codes(&rs), ["JB-COMPUTE-001"]);
        assert_eq!(
            rs["items"][0]["range"]["start"],
            json!({"line":6,"character":7})
        );

        // Once the bindings match the source, only the bad import is left.
        let fresh = joinbud_analysis::compute::declarations(
            &joinbud_analysis::compute::discover(&root.join("native")).unwrap(),
        );
        write(".joinbud/compute/native.d.ts", &fresh);
        let ts = ask(4, "textDocument/diagnostic", document("app.ts"));
        assert_eq!(codes(&ts), ["JB-COMPUTE-003"]);

        // A record that points outside the opened folder is not followed.
        write(".joinbud/compute/native.json", "{\"crate\":\"..\"}\n");
        let ts = ask(5, "textDocument/diagnostic", document("app.ts"));
        assert_eq!(codes(&ts), [] as [&str; 0]);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
