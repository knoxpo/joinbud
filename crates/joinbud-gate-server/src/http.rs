//! The server around the control plane: who calls, from where, and what is sent back.
use crate::accounts::{self, SESSION};
use crate::handler::{self, Reply, Request, answer, read_body};
use crate::store::{Failure, refuse};
use axum::body::{Body, HttpBody, to_bytes};
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Response, StatusCode, header};
use rusqlite::{Connection, Transaction, TransactionBehavior};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Semaphore;

const MAX_BODY: usize = 1024 * 1024;
/// Of a request with the members of a segment.
const MAX_MEMBERS: usize = 8 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
/// Failed sign-ins are counted for this long.
const WINDOW: u64 = 5 * 60_000;
const PER_ACCOUNT: u32 = 5;
const PER_ADDRESS: u32 = 30;
const MAX_COUNTERS: usize = 40_000;

const PAGE_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
    connect-src 'self'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; \
    form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/// Where the server is reached, which decides whose requests with a cookie it accepts.
pub struct Origin {
    /// Origins of the console, such as `https://gate.example.com`.
    pub allowed: Vec<String>,
    /// Whether a proxy in front adds the address of the caller to `X-Forwarded-For`.
    pub trust_proxy: bool,
}

impl Origin {
    fn secure(&self) -> bool {
        self.allowed
            .iter()
            .all(|origin| origin.starts_with("https://"))
    }

    /// Browsers accept `__Host-` only for a secure cookie of exactly this host.
    fn cookie(&self) -> &'static str {
        if self.secure() {
            "__Host-joinbud-gate"
        } else {
            "joinbud-gate"
        }
    }
}

pub struct Server {
    // ponytail: one connection behind a lock. Reads could have their own connections when a
    // server has more than some hundred requests a second.
    db: Mutex<Connection>,
    origin: Origin,
    attempts: Mutex<HashMap<String, (u32, u64)>>,
    /// Password hashes need 19 MiB each, so only a few run at a time.
    hashing: Arc<Semaphore>,
}

/// A request with everything that identifies the caller.
pub struct Call<'a> {
    pub request: Request<'a>,
    pub address: IpAddr,
    pub origin: Option<&'a str>,
    pub authorization: Option<&'a str>,
    pub cookie: Option<&'a str>,
}

/// An answer, and the value of the session cookie when that changes.
#[derive(Debug, Default)]
pub struct Answer {
    pub reply: Reply,
    pub session: Option<String>,
}

impl From<Reply> for Answer {
    fn from(reply: Reply) -> Self {
        Self {
            reply,
            session: None,
        }
    }
}

pub fn now() -> u64 {
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    u64::try_from(time.as_millis()).unwrap_or_default()
}

/// The key in an `Authorization` header. Some systems can only send a name and a password, and
/// the key is then the password.
fn key_in(header: &str) -> Option<String> {
    let (kind, value) = header.split_once(' ')?;
    if kind.eq_ignore_ascii_case("bearer") {
        return Some(value.trim().into());
    }
    if !kind.eq_ignore_ascii_case("basic") {
        return None;
    }
    let pair = String::from_utf8(base64(value.trim())?).ok()?;
    Some(pair.split_once(':')?.1.into())
}

/// Decodes Base64 as `Authorization` has it.
fn base64(text: &str) -> Option<Vec<u8>> {
    let digit = |byte: u8| {
        let found = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        Some(u32::from(found))
    };
    let digits = text.trim_end_matches('=').bytes().map(digit);
    let digits = digits.collect::<Option<Vec<_>>>()?;
    let bytes = digits.chunks(4).flat_map(|part| {
        let bits = part.iter().fold(0, |bits, digit| bits << 6 | digit) << (6 * (4 - part.len()));
        bits.to_be_bytes()[1..part.len().max(1)].to_vec()
    });
    Some(bytes.collect())
}

fn text<'a>(body: &'a Value, name: &str) -> &'a str {
    body[name].as_str().unwrap_or_default()
}

/// An address with IPv6 cut to the part that belongs to one customer.
fn network(address: IpAddr) -> String {
    match address.to_canonical() {
        IpAddr::V4(address) => address.to_string(),
        IpAddr::V6(address) => format!("{:x?}", &address.octets()[..7]),
    }
}

impl Server {
    pub fn new(db: Connection, origin: Origin) -> Self {
        Self {
            db: Mutex::new(db),
            origin,
            attempts: Mutex::default(),
            hashing: Arc::new(Semaphore::new(2)),
        }
    }

    /// The connection. A panic rolls its transaction back, so the connection stays usable.
    pub fn database(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs one action as one transaction. A refusal leaves nothing behind.
    fn write<T>(
        &self,
        run: impl FnOnce(&Transaction<'_>) -> Result<T, Failure>,
    ) -> Result<T, Failure> {
        let mut db = self.database();
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let result = run(&tx)?;
        tx.commit()?;
        Ok(result)
    }

    /// Counts an attempt before it is checked, so that parallel ones cannot pass together.
    fn attempt(&self, call: &Call<'_>, account: &str) -> Result<[String; 2], Failure> {
        let address = network(call.address);
        // The address comes first, so that one address adds few accounts to the map.
        let keys = [address.clone(), format!("{address}\n{account}")];
        let mut attempts = self.attempts.lock().unwrap_or_else(PoisonError::into_inner);
        if attempts.len() >= MAX_COUNTERS {
            attempts.retain(|_, (_, since)| *since + WINDOW > call.request.now);
        }
        while attempts.len() >= MAX_COUNTERS && !attempts.contains_key(&keys[1]) {
            // A full map must neither lift a limit that was reached nor lock out everyone new.
            let below = |key: &str, count| {
                count
                    < if key.contains('\n') {
                        PER_ACCOUNT
                    } else {
                        PER_ADDRESS
                    }
            };
            let oldest = attempts
                .iter()
                .filter(|(key, (count, _))| below(key, *count))
                .min_by_key(|(_, (_, since))| *since)
                .map(|(key, _)| key.clone());
            let Some(oldest) = oldest else {
                return refuse("too-many-attempts");
            };
            attempts.remove(&oldest);
        }
        for (key, limit) in keys.iter().zip([PER_ADDRESS, PER_ACCOUNT]) {
            let counter = attempts.entry(key.clone()).or_insert((0, call.request.now));
            if counter.1 + WINDOW <= call.request.now {
                *counter = (0, call.request.now);
            }
            if counter.0 >= limit {
                return refuse("too-many-attempts");
            }
            counter.0 += 1;
        }
        Ok(keys)
    }

    /// Takes a successful attempt back.
    fn succeeded(&self, [address, account]: &[String; 2]) {
        let mut attempts = self.attempts.lock().unwrap_or_else(PoisonError::into_inner);
        attempts.remove(account);
        if let Some(counter) = attempts.get_mut(address) {
            counter.0 = counter.0.saturating_sub(1);
        }
    }

    /// Secret of the session in the cookie.
    fn session<'a>(&self, call: &Call<'a>) -> Option<&'a str> {
        let mut cookies = call
            .cookie?
            .split(';')
            .filter_map(|pair| pair.trim().split_once('='));
        cookies
            .find(|(name, _)| *name == self.origin.cookie())
            .map(|(_, value)| value)
    }

    /// Answers a request below `/api`.
    pub fn respond(&self, call: &Call<'_>) -> Answer {
        self.route(call)
            .unwrap_or_else(|failure| answer(failure).into())
    }

    fn route(&self, call: &Call<'_>) -> Result<Answer, Failure> {
        let request = call.request;
        if let Some(header) = call.authorization {
            // Whoever sends a key means to use it, so a wrong one is not replaced by a cookie.
            let Some(key) = key_in(header) else {
                return refuse("unauthenticated");
            };
            let subject = accounts::key_subject(&self.database(), &key)?;
            return self.gate(&Request {
                by: subject.as_deref(),
                ..request
            });
        }
        // Everything below relies on a cookie or creates one. Another page must not cause that.
        if request.method != "GET"
            && !call
                .origin
                .is_some_and(|origin| self.origin.allowed.iter().any(|one| one == origin))
        {
            return refuse("wrong-origin");
        }
        let session = self.session(call).unwrap_or_default();
        let user = accounts::session_user(&self.database(), session, request.now)?;
        match (request.method, request.path, &user) {
            ("GET", "/session", _) => {
                let db = self.database();
                let user = user
                    .map(|user| accounts::describe(&db, &user))
                    .transpose()?;
                let setup = accounts::needs_setup(&db)?;
                Ok(Reply::ok(json!({ "user": user, "setup": setup })).into())
            }
            ("POST", "/session", _) => self.sign_in(call),
            ("DELETE", "/session", _) => {
                accounts::end_session(&self.database(), session)?;
                let reply = Reply {
                    status: 204,
                    ..Reply::default()
                };
                Ok(Answer {
                    reply,
                    session: Some(String::new()),
                })
            }
            ("POST", "/link", _) => self.use_link(call),
            ("POST", "/password", Some(user)) => {
                let body = read_body(&request)?;
                let attempt = self.attempt(call, user)?;
                let known = accounts::password_of(&self.database(), user)?;
                if !accounts::check_password(text(&body, "current"), known.as_deref())? {
                    return refuse("wrong-password");
                }
                self.succeeded(&attempt);
                let hash = accounts::hash_password(body.get("password"))?;
                self.write(|tx| accounts::set_password(tx, request.now, user, &hash, session))?;
                Ok(Reply {
                    status: 204,
                    ..Reply::default()
                }
                .into())
            }
            (_, path, Some(user)) if path.starts_with("/admin/") => {
                let path = &path["/admin".len()..];
                let request = Request { path, ..request };
                self.write(|tx| accounts::handle(tx, &request, user))
                    .map(Answer::from)
            }
            (_, _, by) => self.gate(&Request {
                by: by.as_deref(),
                ..request
            }),
        }
    }

    fn gate(&self, request: &Request<'_>) -> Result<Answer, Failure> {
        self.write(|tx| handler::handle(tx, request))
            .map(Answer::from)
    }

    fn sign_in(&self, call: &Call<'_>) -> Result<Answer, Failure> {
        let body = read_body(&call.request)?;
        let name = accounts::user_name(body.get("name")).or_else(|_| refuse("wrong-password"))?;
        let attempt = self.attempt(call, &name)?;
        let known = accounts::password_of(&self.database(), &name)?;
        if !accounts::check_password(text(&body, "password"), known.as_deref())? {
            return refuse("wrong-password");
        }
        self.succeeded(&attempt);
        self.start(call, &name)
    }

    fn use_link(&self, call: &Call<'_>) -> Result<Answer, Failure> {
        let body = read_body(&call.request)?;
        let attempt = self.attempt(call, "link")?;
        let hash = accounts::hash_password(body.get("password"))?;
        let name = self.write(|tx| accounts::use_link(tx, call.request.now, &body, &hash))?;
        self.succeeded(&attempt);
        self.start(call, &name)
    }

    /// Starts a session, always with a new secret.
    fn start(&self, call: &Call<'_>, name: &str) -> Result<Answer, Failure> {
        self.write(|tx| {
            let session = accounts::start_session(tx, name, call.request.now)?;
            let user = accounts::describe(tx, name)?;
            let reply = Reply::ok(json!({ "user": user, "setup": false }));
            Ok(Answer {
                reply,
                session: Some(session),
            })
        })
    }
}

/// Whether browsers of an application on another origin may use this path with a key.
fn is_shared(path: &str) -> bool {
    path.starts_with("/api/projects/")
        && (["/client-config", "/reports", "/usage", "/events"]
            .iter()
            .any(|end| path.ends_with(end)))
}

/// Whether a request to this path has members of a segment.
fn has_members(path: &str) -> bool {
    path.starts_with("/api/projects/") && (path.ends_with("/lists") || path.contains("/segments/"))
}

fn address_of(server: &Server, peer: SocketAddr, headers: &HeaderMap) -> IpAddr {
    // The last address is the one that our own proxy saw. The ones before it can be invented.
    let last = headers.get_all("x-forwarded-for").iter().next_back();
    let forwarded = last
        .filter(|_| server.origin.trust_proxy)
        .and_then(|value| value.to_str().ok()?.rsplit(',').next()?.trim().parse().ok());
    forwarded.unwrap_or_else(|| peer.ip())
}

/// A file that build.rs took from the console.
macro_rules! file {
    ($kind:literal, $name:literal) => {
        (
            $kind,
            include_bytes!(concat!(env!("OUT_DIR"), "/", $name)).as_slice(),
        )
    };
}

fn page(path: &str) -> (&'static str, &'static [u8]) {
    match path {
        "/app.js" => file!("text/javascript; charset=utf-8", "app.js"),
        "/app.css" => file!("text/css; charset=utf-8", "app.css"),
        "/Geist-Variable.woff2" => file!("font/woff2", "Geist-Variable.woff2"),
        "/GeistMono-Variable.woff2" => file!("font/woff2", "GeistMono-Variable.woff2"),
        "/gate.svg" => file!("image/svg+xml", "gate.svg"),
        "/icon-192.png" => file!("image/png", "icon-192.png"),
        "/icon-512.png" => file!("image/png", "icon-512.png"),
        "/icon-maskable-512.png" => file!("image/png", "icon-maskable-512.png"),
        "/manifest.webmanifest" => file!("application/manifest+json", "manifest.webmanifest"),
        "/sw.js" => file!("text/javascript; charset=utf-8", "sw.js"),
        // The console decides what other addresses show.
        _ => file!("text/html; charset=utf-8", "index.html"),
    }
}

/// Handles every request.
pub async fn serve(
    State(server): State<Arc<Server>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: axum::extract::Request,
) -> Response<Body> {
    let mut response = respond(server, peer, request).await;
    let headers = response.headers_mut();
    for (name, value) in [
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (header::CONTENT_SECURITY_POLICY, PAGE_POLICY),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

async fn respond(
    server: Arc<Server>,
    peer: SocketAddr,
    request: axum::extract::Request,
) -> Response<Body> {
    let (parts, body) = request.into_parts();
    let path = parts.uri.path().to_owned();
    let mut response = Response::new(Body::empty());
    if path != "/api" && !path.starts_with("/api/") {
        if parts.method != "GET" && parts.method != "HEAD" {
            *response.status_mut() = StatusCode::METHOD_NOT_ALLOWED;
            return response;
        }
        let (kind, content) = page(&path);
        *response.body_mut() = content.into();
        let headers = response.headers_mut();
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
        let cache = if kind == "font/woff2" || kind.starts_with("image/") {
            "max-age=604800"
        } else {
            "no-cache"
        };
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
        return response;
    }
    let shared = is_shared(&path);
    if shared && parts.method == "OPTIONS" {
        *response.status_mut() = StatusCode::NO_CONTENT;
        share(response.headers_mut());
        return response;
    }
    let most = if has_members(&path) {
        MAX_MEMBERS
    } else {
        MAX_BODY
    };
    // One that announces too much is refused before it is sent.
    let body = if body.size_hint().lower() > most as u64 {
        Err("too-large")
    } else {
        match tokio::time::timeout(TIMEOUT, to_bytes(body, most)).await {
            Ok(body) => body.map_err(|_| "too-large"),
            Err(_) => Err("timeout"),
        }
    };
    let result = match body {
        Ok(body) => {
            let api = &path["/api".len()..];
            let hashes =
                ["/session", "/link", "/password"].contains(&api) && parts.method == "POST";
            // Waiting here costs no thread. The semaphore is never closed.
            let permit = if hashes {
                Arc::clone(&server.hashing).acquire_owned().await.ok()
            } else {
                None
            };
            let shared_server = Arc::clone(&server);
            let work = tokio::task::spawn_blocking(move || {
                // Held until the work ends, also when the caller has gone away.
                let _permit = permit;
                let get = |name: HeaderName| parts.headers.get(name)?.to_str().ok();
                let new_id = accounts::secret().unwrap_or_default();
                let call = Call {
                    request: Request {
                        by: None,
                        now: now(),
                        new_id: &new_id,
                        method: parts.method.as_str(),
                        path: &path["/api".len()..],
                        query: parts.uri.query().unwrap_or_default(),
                        content_type: get(header::CONTENT_TYPE),
                        if_none_match: get(header::IF_NONE_MATCH),
                        body: &body,
                    },
                    address: address_of(&shared_server, peer, &parts.headers),
                    origin: get(header::ORIGIN),
                    authorization: get(header::AUTHORIZATION),
                    cookie: get(header::COOKIE),
                };
                shared_server.respond(&call)
            });
            work.await
                .unwrap_or_else(|_| answer(Failure::Broken("a request panicked".into())).into())
        }
        Err(code) => answer(Failure::Refused(code, Vec::new())).into(),
    };
    *response.status_mut() = StatusCode::from_u16(result.reply.status).unwrap_or_default();
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-cache"),
    );
    headers.insert(
        header::VARY,
        HeaderValue::from_static("authorization, cookie"),
    );
    if shared {
        share(headers);
    }
    if let Some(etag) = result.reply.etag.and_then(|etag| etag.parse().ok()) {
        headers.insert(header::ETAG, etag);
    }
    if let Some(session) = result.session {
        let age = if session.is_empty() {
            0
        } else {
            SESSION / 1000
        };
        let secure = if server.origin.secure() {
            "; Secure"
        } else {
            ""
        };
        let name = server.origin.cookie();
        let cookie =
            format!("{name}={session}; Path=/; Max-Age={age}; HttpOnly; SameSite=Strict{secure}");
        if let Ok(cookie) = cookie.parse() {
            headers.insert(header::SET_COOKIE, cookie);
        }
    }
    if let Some(body) = result.reply.body {
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        *response.body_mut() = body.to_string().into();
    }
    response
}

/// Lets a page of any origin read an answer. It needs a key for that, since cookies are not sent.
fn share(headers: &mut HeaderMap) {
    for (name, value) in [
        (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
        (header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST"),
        (
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            "authorization, content-type, if-none-match",
        ),
        (header::ACCESS_CONTROL_EXPOSE_HEADERS, "etag"),
        (header::ACCESS_CONTROL_MAX_AGE, "600"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
}
