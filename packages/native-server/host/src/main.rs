mod worker;

use std::{
    env,
    error::Error,
    io,
    net::SocketAddr,
    path::PathBuf,
    pin::pin,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use axum::{
    Router,
    extract::{DefaultBodyLimit, FromRequest, Json, Path, Request, State},
    http::{HeaderMap, StatusCode, Version, header},
    response::{IntoResponse, Response},
    routing::post,
};
use hyper::server::conn::http1;
use hyper_util::{
    rt::{TokioIo, TokioTimer},
    service::TowerToHyperService,
};
use serde_json::{Value, json};
use tokio::{
    net::TcpListener,
    sync::{Semaphore, watch},
};
use worker::{CallError, Worker};

const MAX_REQUEST_BYTES: usize = 64 * 1024;
const MAX_CONNECTIONS: usize = 256;
const HEADER_READ_TIMEOUT: Duration = Duration::from_secs(10);
const BODY_READ_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone)]
struct App {
    worker: Arc<Worker>,
    timeout_ms: u64,
    loopback: bool,
}

fn problem(status: StatusCode, code: &str, message: &str) -> Response {
    result(
        status,
        json!({ "ok": false, "error": { "code": code, "message": message } }),
    )
}

fn result(status: StatusCode, body: Value) -> Response {
    let mut response = (status, Json(body)).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    response
}

fn valid_route_id(id: &str) -> bool {
    id.len() <= 96
        && id.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && id
            .split(['.', '-'])
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_alphanumeric()))
}

fn status_for(code: &str) -> Option<StatusCode> {
    Some(match code {
        "NOT_FOUND" => StatusCode::NOT_FOUND,
        "INVALID_INPUT" => StatusCode::BAD_REQUEST,
        "UNAUTHORIZED" => StatusCode::UNAUTHORIZED,
        "FORBIDDEN" => StatusCode::FORBIDDEN,
        "CANCELLED" => StatusCode::from_u16(499).unwrap(),
        "DEADLINE_EXCEEDED" => StatusCode::GATEWAY_TIMEOUT,
        "INTERNAL" => StatusCode::INTERNAL_SERVER_ERROR,
        "UNAVAILABLE" => StatusCode::SERVICE_UNAVAILABLE,
        _ => return None,
    })
}

fn single_header<'a>(headers: &'a HeaderMap, name: &str) -> Result<Option<&'a str>, ()> {
    let values = headers.get_all(name);
    let mut values = values.iter();
    let value = values
        .next()
        .map(|value| value.to_str().map_err(|_| ()))
        .transpose()?;
    if values.next().is_some() {
        return Err(());
    }
    Ok(value)
}

// A loopback listener only answers requests addressed to a loopback name, so a
// page that rebinds its own DNS name to 127.0.0.1 cannot reach the handlers.
fn loopback_host(host: &str) -> bool {
    ["localhost", "127.0.0.1", "[::1]"].iter().any(|name| {
        host.get(..name.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(name))
            && match host[name.len()..].strip_prefix(':') {
                Some(port) => {
                    (1..=5).contains(&port.len()) && port.bytes().all(|byte| byte.is_ascii_digit())
                }
                None => host.len() == name.len(),
            }
    })
}

fn host_allowed(host: Result<Option<&str>, ()>, http10: bool) -> bool {
    match host {
        Ok(Some(host)) => loopback_host(host),
        Ok(None) => http10,
        Err(()) => false,
    }
}

async fn call(
    State(app): State<App>,
    Path(route_id): Path<String>,
    headers: HeaderMap,
    request: Request,
) -> Response {
    if app.loopback
        && !(host_allowed(
            single_header(&headers, header::HOST.as_str()),
            request.version() == Version::HTTP_10,
        ) && request
            .uri()
            .authority()
            .is_none_or(|authority| loopback_host(authority.as_str())))
    {
        return problem(StatusCode::FORBIDDEN, "FORBIDDEN", "Host not allowed");
    }
    if !valid_route_id(&route_id) {
        return problem(StatusCode::NOT_FOUND, "NOT_FOUND", "Handler unavailable");
    }
    let Ok(authorization) = single_header(&headers, header::AUTHORIZATION.as_str()) else {
        return problem(
            StatusCode::BAD_REQUEST,
            "INVALID_INPUT",
            "Invalid Authorization header",
        );
    };
    let Ok(deadline) = single_header(&headers, "x-joinbud-timeout-ms") else {
        return problem(
            StatusCode::BAD_REQUEST,
            "INVALID_INPUT",
            "Invalid request deadline header",
        );
    };
    let timeout_ms = match deadline {
        None => app.timeout_ms,
        Some(value) => match value.parse::<u64>() {
            Ok(value) if value > 0 => value.min(app.timeout_ms),
            _ => {
                return problem(
                    StatusCode::BAD_REQUEST,
                    "INVALID_INPUT",
                    "Invalid request deadline header",
                );
            }
        },
    };
    let input =
        match tokio::time::timeout(BODY_READ_TIMEOUT, Json::<Value>::from_request(request, &()))
            .await
        {
            Ok(Ok(Json(input))) => input,
            Err(_) => {
                return problem(
                    StatusCode::REQUEST_TIMEOUT,
                    "DEADLINE_EXCEEDED",
                    "Request body read timed out",
                );
            }
            Ok(Err(error)) => {
                return problem(
                    error.status(),
                    "INVALID_INPUT",
                    "Expected a JSON body of at most 64 KiB",
                );
            }
        };
    match app
        .worker
        .call(
            route_id,
            input,
            authorization.map(str::to_owned),
            timeout_ms,
        )
        .await
    {
        Ok(body) if body["ok"] == true => result(StatusCode::OK, body),
        Ok(body) => match body["error"]["code"].as_str().and_then(status_for) {
            Some(status) => result(status, body),
            None => problem(
                StatusCode::BAD_GATEWAY,
                "UNAVAILABLE",
                "Invalid handler response",
            ),
        },
        Err(CallError::Deadline) => problem(
            StatusCode::GATEWAY_TIMEOUT,
            "DEADLINE_EXCEEDED",
            "Handler deadline exceeded",
        ),
        Err(CallError::Overloaded) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "UNAVAILABLE",
            "Handler worker is at capacity",
        ),
        Err(CallError::Unavailable) => problem(
            StatusCode::SERVICE_UNAVAILABLE,
            "UNAVAILABLE",
            "Handler worker is unavailable",
        ),
    }
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut terminate) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = terminate.recv() => {},
                _ = tokio::signal::ctrl_c() => {},
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

// Serves until `shutdown` resolves, then lets open connections finish. Each
// connection holds a permit, so at most MAX_CONNECTIONS are open at once, and
// one that sends no complete request head within HEADER_READ_TIMEOUT is closed.
async fn serve(listener: TcpListener, app: Router, shutdown: impl Future<Output = ()>) {
    let connections = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let (closing, closed) = watch::channel(());
    let mut shutdown = pin!(shutdown);
    loop {
        let accepted = async {
            let permit = Arc::clone(&connections).acquire_owned().await.unwrap();
            (permit, listener.accept().await)
        };
        let (permit, stream) = tokio::select! {
            () = &mut shutdown => break,
            (permit, accepted) = accepted => match accepted {
                Ok((stream, _)) => (permit, stream),
                Err(_) => {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                }
            },
        };
        let service = TowerToHyperService::new(app.clone());
        let mut closed = closed.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let mut connection = pin!(
                http1::Builder::new()
                    .timer(TokioTimer::new())
                    .header_read_timeout(HEADER_READ_TIMEOUT)
                    .serve_connection(TokioIo::new(stream), service)
            );
            tokio::select! {
                _ = connection.as_mut() => {},
                _ = closed.changed() => {
                    connection.as_mut().graceful_shutdown();
                    let _ = connection.await;
                }
            }
        });
    }
    drop(listener);
    drop(closing);
    let _ = connections.acquire_many(MAX_CONNECTIONS as u32).await;
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let [node, script, listen, timeout_ms] = args.as_slice() else {
        return Err(
            io::Error::other("expected node, handler bundle, listen address and deadline").into(),
        );
    };
    let node = PathBuf::from(node);
    let script = PathBuf::from(script);
    let listen = listen.to_string_lossy().parse::<SocketAddr>()?;
    let timeout_ms = timeout_ms.to_string_lossy().parse::<u64>()?;
    if !(1..=120_000).contains(&timeout_ms) {
        return Err(io::Error::other("deadline must be between 1 and 120000 ms").into());
    }

    let listener = TcpListener::bind(listen).await?;
    let loopback = listener.local_addr()?.ip().is_loopback();
    if !loopback {
        eprintln!(
            "warning: {listen} is not a loopback address; handlers are reachable from the network and the Host header is not checked"
        );
    }
    let worker = Worker::start(&node, &script).await?;
    let app = Router::new()
        .route("/api/{route_id}", post(call))
        .fallback(|| async { problem(StatusCode::NOT_FOUND, "NOT_FOUND", "Handler unavailable") })
        .method_not_allowed_fallback(|| async {
            problem(
                StatusCode::METHOD_NOT_ALLOWED,
                "INVALID_INPUT",
                "Handlers require POST",
            )
        })
        .layer(DefaultBodyLimit::max(MAX_REQUEST_BYTES))
        .with_state(App {
            worker: Arc::clone(&worker),
            timeout_ms,
            loopback,
        });
    println!("JOINBUD_NATIVE_SERVER_LISTEN={}", listener.local_addr()?);
    let requested = Arc::new(AtomicBool::new(false));
    let signal_requested = Arc::clone(&requested);
    let serving = Arc::clone(&worker);
    serve(listener, app, async move {
        tokio::select! {
            () = serving.stopped() => {},
            () = shutdown_signal() => {
                signal_requested.store(true, Ordering::Relaxed);
                serving.stop();
            }
        }
    })
    .await;
    worker.wait_for_exit().await;
    if !requested.load(Ordering::Relaxed) {
        return Err(io::Error::other("native handler worker disconnected").into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{host_allowed, loopback_host};

    #[test]
    fn loopback_hosts_pass_with_any_port() {
        for host in [
            "localhost",
            "LOCALHOST:8080",
            "127.0.0.1",
            "127.0.0.1:65535",
            "[::1]",
            "[::1]:3000",
        ] {
            assert!(loopback_host(host), "{host}");
        }
    }

    #[test]
    fn other_hosts_fail() {
        for host in [
            "",
            "example.com",
            "localhost.example.com",
            "localhost.",
            "evil.localhost",
            "127.0.0.1.example.com",
            "127.0.0.2",
            "::1",
            "[::1]evil",
            "[::2]:80",
            "localhost:",
            "localhost:80a",
            "localhost:123456",
            "localhost:80:80",
            "localhost@example.com",
            "192.168.1.10:3000",
            "lócalhost",
        ] {
            assert!(!loopback_host(host), "{host}");
        }
    }

    #[test]
    fn missing_host_passes_only_on_http10() {
        assert!(host_allowed(Ok(None), true));
        assert!(!host_allowed(Ok(None), false));
        assert!(host_allowed(Ok(Some("localhost:1")), false));
        assert!(!host_allowed(Ok(Some("example.com")), true));
        assert!(!host_allowed(Err(()), true));
    }
}
