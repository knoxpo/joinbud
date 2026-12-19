use std::{
    collections::HashMap,
    future::Future,
    io,
    path::Path,
    process::Stdio,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::{OwnedSemaphorePermit, Semaphore, mpsc, oneshot, watch},
    time::timeout,
};

pub const MAX_IN_FLIGHT: usize = 32;
const MAX_RESPONSE_BYTES: u64 = 128 * 1024;
const PROTOCOL: u32 = 1;

#[derive(Debug)]
pub enum CallError {
    Unavailable,
    Overloaded,
    Deadline,
}

#[derive(Serialize)]
struct Outgoing {
    protocol: u32,
    #[serde(flatten)]
    message: Request,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
enum Request {
    Call {
        id: String,
        route_id: String,
        input: Value,
        authorization: Option<String>,
        timeout_ms: u64,
    },
    Cancel {
        id: String,
    },
}

#[derive(Deserialize)]
struct Incoming {
    protocol: u32,
    #[serde(flatten)]
    message: Response,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Response {
    Ready,
    Result { id: String, result: Value },
}

struct CommandFrame {
    request: Request,
    // A cancelled call keeps its slot until its cancellation is written.
    _permit: Option<OwnedSemaphorePermit>,
}

pub struct Worker {
    outgoing: mpsc::UnboundedSender<CommandFrame>,
    waiting: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    permits: Arc<Semaphore>,
    shutdown: watch::Sender<bool>,
    reaped: watch::Sender<bool>,
    next_id: AtomicU64,
}

struct Pending {
    worker: Arc<Worker>,
    id: String,
    permit: Option<OwnedSemaphorePermit>,
}

impl Drop for Pending {
    fn drop(&mut self) {
        // If the read task already delivered the response, the call is complete.
        if self
            .worker
            .waiting
            .lock()
            .unwrap()
            .remove(&self.id)
            .is_some()
        {
            let _ = self.worker.outgoing.send(CommandFrame {
                request: Request::Cancel {
                    id: self.id.clone(),
                },
                _permit: self.permit.take(),
            });
        }
    }
}

async fn when_stopped(mut stopped: watch::Receiver<bool>) {
    let _ = stopped.wait_for(|value| *value).await;
}

pub fn valid_result(value: &Value) -> bool {
    let Some(object) = value.as_object() else {
        return false;
    };
    match object.get("ok").and_then(Value::as_bool) {
        Some(true) => object.len() == 2 && object.contains_key("value"),
        Some(false) => {
            object.len() == 2
                && object
                    .get("error")
                    .and_then(Value::as_object)
                    .is_some_and(|error| {
                        error.len() == 2
                            && error.get("code").and_then(Value::as_str).is_some()
                            && error.get("message").and_then(Value::as_str).is_some()
                    })
        }
        None => false,
    }
}

impl Worker {
    pub async fn start(node: &Path, script: &Path) -> io::Result<Arc<Self>> {
        let mut child = Command::new(node)
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true)
            .spawn()?;
        let mut input = child.stdin.take().expect("piped handler stdin");
        let output = child.stdout.take().expect("piped handler stdout");
        let (outgoing, mut commands) = mpsc::unbounded_channel::<CommandFrame>();
        let (shutdown, _) = watch::channel(false);
        let (reaped, _) = watch::channel(false);
        let worker = Arc::new(Self {
            outgoing,
            waiting: Mutex::new(HashMap::new()),
            permits: Arc::new(Semaphore::new(MAX_IN_FLIGHT)),
            shutdown,
            reaped,
            next_id: AtomicU64::new(1),
        });
        let (ready, ready_rx) = oneshot::channel();

        let writing = Arc::clone(&worker);
        tokio::spawn(async move {
            let write = async {
                while let Some(command) = commands.recv().await {
                    let frame = Outgoing {
                        protocol: PROTOCOL,
                        message: command.request,
                    };
                    let Ok(mut bytes) = serde_json::to_vec(&frame) else {
                        break;
                    };
                    bytes.push(b'\n');
                    if input.write_all(&bytes).await.is_err() {
                        break;
                    }
                }
            };
            tokio::select! {
                () = write => writing.stop(),
                () = writing.stopped() => {},
            }
        });

        let reading = Arc::clone(&worker);
        tokio::spawn(async move {
            let mut output = BufReader::new(output);
            let mut ready = Some(ready);
            let mut line = Vec::new();
            loop {
                line.clear();
                let mut bounded_output = (&mut output).take(MAX_RESPONSE_BYTES);
                let bytes = bounded_output.read_until(b'\n', &mut line);
                let read = tokio::select! {
                    read = bytes => read,
                    () = reading.stopped() => return,
                };
                if !matches!(read, Ok(count) if count > 0) || line.last() != Some(&b'\n') {
                    break;
                }
                let Ok(frame) = serde_json::from_slice::<Incoming>(&line) else {
                    break;
                };
                if frame.protocol != PROTOCOL {
                    break;
                }
                match frame.message {
                    Response::Ready if ready.is_some() => {
                        let _ = ready.take().expect("checked ready").send(());
                    }
                    Response::Result { id, result } if ready.is_none() && valid_result(&result) => {
                        // A late response after cancellation belongs to the discarded request.
                        if let Some(reply) = reading.waiting.lock().unwrap().remove(&id) {
                            let _ = reply.send(result);
                        }
                    }
                    _ => break,
                }
            }
            reading.stop();
        });

        let watching = Arc::clone(&worker);
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => watching.stop(),
                () = watching.stopped() => {
                    // Closing stdin aborts active Node scopes. Bound the wait for setup/cleanup.
                    if timeout(Duration::from_millis(500), child.wait()).await.is_err() {
                        let _ = child.kill().await;
                    }
                }
            }
            watching.reaped.send_replace(true);
        });
        if !matches!(timeout(Duration::from_secs(10), ready_rx).await, Ok(Ok(()))) {
            worker.stop();
            worker.wait_for_exit().await;
            return Err(io::Error::other(
                "handler worker did not complete its handshake",
            ));
        }

        Ok(worker)
    }

    pub fn stopped(&self) -> impl Future<Output = ()> + use<> {
        when_stopped(self.shutdown.subscribe())
    }

    pub async fn wait_for_exit(&self) {
        when_stopped(self.reaped.subscribe()).await;
    }

    pub fn stop(&self) {
        self.shutdown.send_replace(true);
        self.waiting.lock().unwrap().clear();
    }

    pub async fn call(
        self: &Arc<Self>,
        route_id: String,
        input: Value,
        authorization: Option<String>,
        timeout_ms: u64,
    ) -> Result<Value, CallError> {
        let permit = Arc::clone(&self.permits)
            .try_acquire_owned()
            .map_err(|_| CallError::Overloaded)?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed).to_string();
        let (reply, response) = oneshot::channel();
        {
            let mut waiting = self.waiting.lock().unwrap();
            if *self.shutdown.borrow() {
                return Err(CallError::Unavailable);
            }
            waiting.insert(id.clone(), reply);
        }
        let _pending = Pending {
            worker: Arc::clone(self),
            id: id.clone(),
            permit: Some(permit),
        };
        self.outgoing
            .send(CommandFrame {
                request: Request::Call {
                    id,
                    route_id,
                    input,
                    authorization,
                    timeout_ms,
                },
                _permit: None,
            })
            .map_err(|_| CallError::Unavailable)?;
        timeout(Duration::from_millis(timeout_ms), response)
            .await
            .map_err(|_| CallError::Deadline)?
            .map_err(|_| CallError::Unavailable)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{env, fs, path::PathBuf};

    static NEXT_WORKSPACE: AtomicU64 = AtomicU64::new(0);

    struct WorkerFixture(PathBuf);

    impl WorkerFixture {
        fn new(source: &str) -> Self {
            let directory = env::temp_dir().join(format!(
                "joinbud-native-server-test-{}-{}",
                std::process::id(),
                NEXT_WORKSPACE.fetch_add(1, Ordering::Relaxed),
            ));
            fs::create_dir(&directory).unwrap();
            fs::write(directory.join("worker.cjs"), source).unwrap();
            Self(directory)
        }

        async fn launch(&self) -> io::Result<Arc<Worker>> {
            Worker::start(Path::new("node"), &self.0.join("worker.cjs")).await
        }
    }

    impl Drop for WorkerFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[tokio::test]
    async fn invalid_protocol_handshake_does_not_start_server() {
        let fixture = WorkerFixture::new(r#"console.log('{"protocol":2,"kind":"ready"}');"#);
        assert!(fixture.launch().await.is_err());
    }

    #[tokio::test]
    async fn request_timeout_cancels_the_id_and_discards_late_replies() {
        let fixture = WorkerFixture::new(
            r#"
const reader = require('node:readline').createInterface({ input: process.stdin });
const reply = (id, value) => console.log(JSON.stringify({
  protocol: 1, kind: 'result', id, result: { ok: true, value }
}));
console.log('{"protocol":1,"kind":"ready"}');
let first;
let cancelled;
reader.on('line', (line) => {
  const request = JSON.parse(line);
  if (request.kind === 'cancel') {
    cancelled = request.id === first;
    reply(request.id, 'late');
  } else if (first === undefined) {
    first = request.id;
  } else {
    reply(first, 'stale');
    reply(request.id, cancelled ? request.input : 'missing cancellation');
  }
});
"#,
        );
        let worker = fixture.launch().await.unwrap();
        let first = worker.call("route".into(), json!("first"), None, 25).await;
        assert!(matches!(first, Err(CallError::Deadline)));
        let second = worker
            .call("route".into(), json!("second"), None, 1000)
            .await;
        assert_eq!(second.unwrap(), json!({"ok":true,"value":"second"}));
        worker.stop();
        worker.wait_for_exit().await;
    }

    #[tokio::test]
    async fn stops_on_worker_frame_over_the_response_limit() {
        let fixture = WorkerFixture::new(
            r#"
const reader = require('node:readline').createInterface({ input: process.stdin });
console.log('{"protocol":1,"kind":"ready"}');
reader.once('line', () => console.log('a'.repeat(130 * 1024)));
"#,
        );
        let worker = fixture.launch().await.unwrap();
        let result = worker.call("route".into(), Value::Null, None, 1000).await;
        assert!(matches!(result, Err(CallError::Unavailable)));
        worker.wait_for_exit().await;
    }

    #[test]
    fn separates_portable_results_from_invalid_frames() {
        assert!(valid_result(&json!({"ok":true,"value":null})));
        assert!(valid_result(
            &json!({"ok":false,"error":{"code":"INTERNAL","message":"Failed"}})
        ));
        assert!(!valid_result(&json!({"ok":true})));
        assert!(!valid_result(&json!({"ok":true,"value":0,"error":null})));
        assert!(!valid_result(&json!({
            "ok":false, "error":{"code":"INTERNAL","message":"Failed","internal":"hidden"}
        })));
    }
}
