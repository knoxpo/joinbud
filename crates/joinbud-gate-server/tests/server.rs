//! Accounts, keys and requests, against the server without a network, and once with one.
use joinbud_gate_server::accounts::{create_link, needs_setup, secret};
use joinbud_gate_server::hooks::{Web, deliver};
use joinbud_gate_server::http::{Answer, Call, Origin, Server};
use joinbud_gate_server::identities::clean;
use joinbud_gate_server::segments::run_waiting;
use joinbud_gate_server::store::{STEPS, open, prepare};
use joinbud_gate_server::{control, handler::Request};
use joinbud_gate_server::{measure, pipelines, repeats, warehouse};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

const HERE: &str = "http://localhost:4680";
const HOUR: u64 = 3_600_000;

/// A server with a clock that tests can move.
struct Gate {
    server: Server,
    now: AtomicU64,
}

/// Somebody with a session, a key or nothing.
#[derive(Clone, Default)]
struct Caller {
    cookie: String,
    key: Option<String>,
}

fn password() -> String {
    // Different in each run, so that none can be mistaken for a real one.
    secret().unwrap()[..20].into()
}

impl Gate {
    fn with(db: Connection) -> Self {
        let origin = Origin {
            allowed: vec![HERE.into()],
            trust_proxy: false,
        };
        Self {
            server: Server::new(db, origin),
            now: AtomicU64::new(1_000_000_000),
        }
    }

    fn new() -> Self {
        Self::with(prepare(Connection::open_in_memory().unwrap()).unwrap())
    }

    fn now(&self) -> u64 {
        self.now.load(Ordering::Relaxed)
    }

    fn wait(&self, time: u64) {
        self.now.fetch_add(time, Ordering::Relaxed);
    }

    fn send(
        &self,
        caller: &Caller,
        call: &str,
        body: &Value,
        change: impl Fn(&mut Call<'_>),
    ) -> Answer {
        let (method, target) = call.split_once(' ').unwrap();
        let (path, query) = target.split_once('?').unwrap_or((target, ""));
        let text = body.to_string();
        let new_id = secret().unwrap();
        // One with a blank says itself how it is sent.
        let key = caller.key.as_ref().map(|key| match key.contains(' ') {
            true => key.clone(),
            false => format!("Bearer {key}"),
        });
        let mut call = Call {
            request: Request {
                now: self.now(),
                new_id: &new_id,
                method,
                path,
                query,
                content_type: Some("application/json"),
                body: text.as_bytes(),
                ..Request::default()
            },
            address: IpAddr::from([127, 0, 0, 1]),
            origin: Some(HERE),
            authorization: key.as_deref(),
            cookie: Some(&caller.cookie),
        };
        change(&mut call);
        self.server.respond(&call)
    }

    fn ask(&self, caller: &Caller, call: &str, body: Value) -> (u16, Value) {
        let reply = self.send(caller, call, &body, |_| {}).reply;
        (reply.status, reply.body.unwrap_or_default())
    }

    /// Expects success.
    fn done(&self, caller: &Caller, call: &str, body: Value) -> Value {
        let (status, answer) = self.ask(caller, call, body);
        assert!(status < 300, "{call}: {status} {answer}");
        answer
    }

    /// Expects a refusal.
    fn refused(&self, caller: &Caller, call: &str, body: Value) -> String {
        let (status, answer) = self.ask(caller, call, body);
        assert!(status >= 400, "{call}: {status} {answer}");
        answer["error"]["code"].as_str().unwrap().into()
    }

    fn enter(&self, call: &str, body: Value) -> Caller {
        let answer = self.send(&Caller::default(), call, &body, |_| {});
        let session = answer
            .session
            .unwrap_or_else(|| panic!("{call}: {:?}", answer.reply));
        Caller {
            cookie: format!("other=1; joinbud-gate={session}"),
            key: None,
        }
    }

    /// The first administrator, with a project called shop.
    fn admin(&self) -> Caller {
        let link = create_link(&self.server.database(), None, self.now()).unwrap();
        let code = link.strip_prefix("/setup#code=").unwrap();
        let body = json!({ "code": code, "name": "Root", "password": password() });
        let admin = self.enter("POST /link", body);
        self.done(&admin, "POST /admin/projects", json!({ "name": "shop" }));
        admin
    }

    fn user(&self, admin: &Caller, name: &str, role: &str, environment: &str) -> Caller {
        let link = self.done(admin, "POST /admin/users", json!({ "name": name }));
        let code = link["link"]
            .as_str()
            .unwrap()
            .strip_prefix("/join#code=")
            .unwrap();
        let caller = self.enter(
            "POST /link",
            json!({ "code": code, "password": password() }),
        );
        let role = json!({
            "project": "shop", "environment": environment, "tenant": "", "role": role,
        });
        self.done(admin, &format!("POST /admin/users/{name}/roles"), role);
        caller
    }

    fn define(&self, admin: &Caller, features: Value) -> (u16, Value) {
        let call = "/admin/projects/shop/definitions";
        let old = self.done(admin, &format!("GET {call}"), json!({}));
        let definitions =
            json!({ "schemaVersion": 1, "id": "default", "attributes": {}, "features": features });
        let body = json!({ "digest": old["digest"], "definitions": definitions });
        self.ask(admin, &format!("PUT {call}"), body)
    }
}

fn flag() -> Value {
    json!({ "kind": "boolean", "default": false, "safeDefault": false })
}

const DEVELOPMENT: &str = "/projects/shop/environments/development";
const PRODUCTION: &str = "/projects/shop/environments/production";

#[test]
fn the_first_administrator_needs_the_link_and_it_works_once() {
    let gate = Gate::new();
    let nobody = Caller::default();
    assert_eq!(
        gate.done(&nobody, "GET /session", json!({})),
        json!({ "user": null, "setup": true })
    );
    let link = create_link(&gate.server.database(), None, gate.now()).unwrap();
    let body =
        |code: &str, password: &str| json!({ "code": code, "name": "root", "password": password });
    let code = link.strip_prefix("/setup#code=").unwrap();
    let good = password();
    assert_eq!(
        gate.refused(&nobody, "POST /link", body("guess", &good)),
        "invalid-link"
    );
    assert_eq!(
        gate.refused(&nobody, "POST /link", body(code, "too short")),
        "weak-password"
    );
    let root = gate.enter("POST /link", body(code, &good));
    assert_eq!(
        gate.done(&root, "GET /session", json!({}))["user"],
        json!({ "name": "root", "admin": true })
    );
    assert_eq!(
        gate.refused(&nobody, "POST /link", body(code, &good)),
        "invalid-link"
    );
    // A second setup link would be of no use either.
    let late = create_link(&gate.server.database(), None, gate.now()).unwrap();
    let late = late.strip_prefix("/setup#code=").unwrap();
    assert_eq!(
        gate.refused(&nobody, "POST /link", body(late, &good)),
        "invalid-link"
    );
}

#[test]
fn a_link_expires() {
    let gate = Gate::new();
    let link = create_link(&gate.server.database(), None, gate.now()).unwrap();
    gate.wait(73 * HOUR);
    let code = link.strip_prefix("/setup#code=").unwrap();
    let body = json!({ "code": code, "name": "root", "password": password() });
    assert_eq!(
        gate.refused(&Caller::default(), "POST /link", body),
        "invalid-link"
    );
}

#[test]
fn sessions_end() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.wait(11 * HOUR);
    gate.done(&admin, "GET /admin/overview", json!({}));
    gate.wait(11 * HOUR);
    gate.done(&admin, "GET /admin/overview", json!({}));
    gate.wait(13 * HOUR);
    assert_eq!(
        gate.refused(&admin, "GET /admin/overview", json!({})),
        "unauthenticated"
    );

    // Activity does not extend one for ever.
    let gate = Gate::new();
    let admin = gate.admin();
    for _ in 0..16 {
        gate.wait(10 * HOUR);
        gate.done(&admin, "GET /admin/overview", json!({}));
    }
    gate.wait(10 * HOUR);
    assert_eq!(
        gate.refused(&admin, "GET /admin/overview", json!({})),
        "unauthenticated"
    );

    let gate = Gate::new();
    let admin = gate.admin();
    gate.done(&admin, "DELETE /session", json!({}));
    assert_eq!(
        gate.refused(&admin, "GET /admin/overview", json!({})),
        "unauthenticated"
    );
}

#[test]
fn another_page_cannot_act_for_somebody() {
    let gate = Gate::new();
    let admin = gate.admin();
    let body = json!({ "features": {} });
    for call in [
        &format!("POST {DEVELOPMENT}/drafts"),
        "POST /session",
        "DELETE /session",
        "POST /admin/projects",
    ] {
        for origin in [
            None,
            Some("null"),
            Some("https://evil.example"),
            Some("http://localhost:4681"),
        ] {
            let answer = gate.send(&admin, call, &body, |call| call.origin = origin);
            assert_eq!(answer.reply.status, 403, "{call} from {origin:?}");
        }
        // Forms can send this type without asking the server first.
        if !call.starts_with("DELETE") {
            let change = |call: &mut Call<'_>| call.request.content_type = Some("text/plain");
            assert_eq!(
                gate.send(&admin, call, &body, change).reply.status,
                415,
                "{call}"
            );
        }
    }
}

#[test]
fn failed_sign_ins_are_limited() {
    let gate = Gate::new();
    let admin = gate.admin();
    let good = password();
    gate.done(&admin, "POST /admin/users", json!({ "name": "ann" }));
    let link = gate.done(&admin, "POST /admin/users/ann/link", json!({}));
    let code = link["link"]
        .as_str()
        .unwrap()
        .strip_prefix("/join#code=")
        .unwrap();
    gate.enter("POST /link", json!({ "code": code, "password": good }));
    let body = |password: &str| json!({ "name": "Ann ", "password": password });
    let nobody = Caller::default();
    for _ in 0..5 {
        assert_eq!(
            gate.refused(&nobody, "POST /session", body("wrong")),
            "wrong-password"
        );
    }
    // Now not even the right one helps, from this address.
    assert_eq!(
        gate.refused(&nobody, "POST /session", body(&good)),
        "too-many-attempts"
    );
    let elsewhere = |call: &mut Call<'_>| call.address = IpAddr::from([10, 0, 0, 1]);
    assert_eq!(
        gate.send(&nobody, "POST /session", &body(&good), elsewhere)
            .reply
            .status,
        200
    );
    gate.wait(5 * 60_000);
    gate.enter("POST /session", body(&good));
    // One address cannot go through many accounts.
    let from = |call: &mut Call<'_>| call.address = IpAddr::from([10, 0, 0, 2]);
    let statuses: Vec<u16> = (0..31)
        .map(|n| {
            let guess = json!({ "name": format!("user{n}"), "password": "wrong" });
            gate.send(&nobody, "POST /session", &guess, from)
                .reply
                .status
        })
        .collect();
    assert_eq!((statuses[29], statuses[30]), (401, 429));
    // An account that does not exist looks the same.
    let unknown = json!({ "name": "nobody", "password": "wrong" });
    assert_eq!(
        gate.refused(&nobody, "POST /session", unknown),
        "wrong-password"
    );
}

#[test]
fn many_addresses_neither_lift_a_limit_nor_lock_others_out() {
    let gate = Gate::new();
    let nobody = Caller::default();
    // Without a password there is no hash to compute, so this is fast.
    let guess = |n: u32| {
        let from = |call: &mut Call<'_>| call.address = IpAddr::from(n.to_be_bytes());
        let body = json!({ "code": "guess", "password": "short" });
        gate.send(&nobody, "POST /link", &body, from).reply.status
    };
    for _ in 0..5 {
        assert_eq!(guess(1), 422);
    }
    assert_eq!(guess(1), 429);
    (2..20_100).for_each(|n| {
        guess(n);
    });
    assert_eq!((guess(1), guess(70_000)), (429, 422));
    gate.wait(5 * 60_000);
    assert_eq!((guess(1), guess(70_000)), (422, 422));
}

#[test]
fn a_new_password_ends_other_sessions() {
    let gate = Gate::new();
    let admin = gate.admin();
    let first = password();
    gate.done(&admin, "POST /admin/users", json!({ "name": "ann" }));
    let link = gate.done(&admin, "POST /admin/users/ann/link", json!({}));
    let code = link["link"]
        .as_str()
        .unwrap()
        .strip_prefix("/join#code=")
        .unwrap();
    let one = gate.enter("POST /link", json!({ "code": code, "password": first }));
    let two = gate.enter("POST /session", json!({ "name": "ann", "password": first }));
    let next = password();
    let wrong = json!({ "current": "wrong", "password": next });
    assert_eq!(
        gate.refused(&one, "POST /password", wrong),
        "wrong-password"
    );
    gate.done(
        &one,
        "POST /password",
        json!({ "current": first, "password": next }),
    );
    gate.done(&one, "GET /admin/overview", json!({}));
    assert_eq!(
        gate.refused(&two, "GET /admin/overview", json!({})),
        "unauthenticated"
    );
    let old = json!({ "name": "ann", "password": first });
    assert_eq!(
        gate.refused(&Caller::default(), "POST /session", old),
        "wrong-password"
    );
}

#[test]
fn only_administrators_manage_people() {
    let gate = Gate::new();
    let admin = gate.admin();
    let ann = gate.user(&admin, "ann", "organization-admin", "");
    let role = json!({ "project": "shop", "environment": "", "tenant": "", "role": "viewer" });
    for call in [
        "GET /admin/users",
        "GET /admin/keys",
        "GET /admin/journal",
        "POST /admin/users",
        "POST /admin/projects",
        "PUT /admin/projects/shop",
        "PUT /admin/projects/shop/environments/production",
        "PUT /admin/users/ann",
        "POST /admin/users/ann/roles",
        "POST /admin/users/root/link",
        "POST /admin/keys",
    ] {
        assert_eq!(gate.refused(&ann, call, role.clone()), "denied", "{call}");
        assert_eq!(
            gate.refused(&Caller::default(), call, role.clone()),
            "unauthenticated"
        );
    }
    let change = |admin: bool, disabled: bool| json!({ "admin": admin, "disabled": disabled });
    assert_eq!(
        gate.refused(&admin, "PUT /admin/users/root", change(false, false)),
        "last-admin"
    );
    assert_eq!(
        gate.refused(&admin, "PUT /admin/users/root", change(true, true)),
        "last-admin"
    );
    // The refused change left nothing behind.
    gate.done(&admin, "GET /admin/users", json!({}));
    gate.done(&admin, "PUT /admin/users/ann", change(false, true));
    assert_eq!(
        gate.refused(&ann, "GET /admin/overview", json!({})),
        "unauthenticated"
    );
    let journal = gate.done(&admin, "GET /admin/journal", json!({}));
    assert_eq!(journal[0]["action"], "user.change");
}

#[test]
fn a_disabled_person_publishes_nothing_later() {
    let gate = Gate::new();
    let admin = gate.admin();
    let ann = gate.user(&admin, "ann", "organization-admin", "");
    let draft = gate.done(
        &ann,
        &format!("POST {DEVELOPMENT}/drafts"),
        json!({ "features": {} }),
    );
    let id = draft["id"].as_str().unwrap();
    let plan = json!({ "atMs": gate.now() + 1, "reason": "later" });
    gate.done(
        &ann,
        &format!("POST {DEVELOPMENT}/drafts/{id}/schedule"),
        plan,
    );
    gate.done(
        &admin,
        "PUT /admin/users/ann",
        json!({ "admin": false, "disabled": true }),
    );
    gate.wait(HOUR);
    assert_eq!(
        control::run_due(&mut gate.server.database(), gate.now())
            .unwrap()
            .len(),
        0
    );
    let draft = gate.done(&admin, &format!("GET {DEVELOPMENT}/drafts/{id}"), json!({}));
    assert_eq!(
        (&draft["status"], draft.get("schedule")),
        (&json!("open"), None)
    );
}

#[test]
fn a_key_reaches_what_it_was_made_for() {
    let gate = Gate::new();
    let admin = gate.admin();
    assert_eq!(gate.define(&admin, json!({ "chat": flag() })).0, 200);
    let kill = json!({ "feature": "chat", "killed": true, "reason": "test" });
    gate.done(
        &admin,
        &format!("POST {PRODUCTION}/emergency"),
        kill.clone(),
    );
    gate.done(
        &admin,
        &format!("POST {DEVELOPMENT}/emergency"),
        kill.clone(),
    );
    let make = |role: &str, environment: &str| {
        json!({
            "name": "web", "project": "shop", "environment": environment, "tenant": "", "role": role,
        })
    };
    let refused = ["reviewer", "developer", "organization-admin", "viewer"];
    for role in refused {
        assert_eq!(
            gate.refused(&admin, "POST /admin/keys", make(role, "production")),
            "invalid"
        );
    }
    assert_eq!(
        gate.refused(&admin, "POST /admin/keys", make("app-server", "")),
        "invalid"
    );
    let made = gate.done(&admin, "POST /admin/keys", make("app-server", "production"));
    let key = |made: &Value| Caller {
        key: made["key"].as_str().map(Into::into),
        ..Caller::default()
    };
    let server = key(&made);
    gate.done(&server, &format!("GET {PRODUCTION}/config"), json!({}));
    let report = json!({ "client": "a", "state": "ready", "revision": 1 });
    gate.done(&server, &format!("POST {PRODUCTION}/reports"), report);
    assert_eq!(
        gate.refused(&server, &format!("GET {DEVELOPMENT}/config"), json!({})),
        "denied"
    );
    assert_eq!(
        gate.refused(&server, &format!("POST {PRODUCTION}/emergency"), kill),
        "denied"
    );
    assert_eq!(
        gate.refused(&server, "GET /admin/overview", json!({})),
        "not-found"
    );
    let client = key(&gate.done(&admin, "POST /admin/keys", make("app-client", "production")));
    gate.done(
        &client,
        &format!("GET {PRODUCTION}/client-config"),
        json!({}),
    );
    assert_eq!(
        gate.refused(&client, &format!("GET {PRODUCTION}/config"), json!({})),
        "denied"
    );
    // A wrong key is not replaced by the session next to it.
    let both = Caller {
        key: Some("gate_wrong".into()),
        ..admin.clone()
    };
    assert_eq!(
        gate.refused(&both, &format!("GET {PRODUCTION}/config"), json!({})),
        "unauthenticated"
    );
    gate.done(
        &admin,
        &format!("DELETE /admin/keys/{}", made["id"].as_str().unwrap()),
        json!({}),
    );
    assert_eq!(
        gate.refused(&server, &format!("GET {PRODUCTION}/config"), json!({})),
        "unauthenticated"
    );
    let listed = gate.done(&admin, "GET /admin/keys", json!({})).to_string();
    assert!(!listed.contains(client.key.as_ref().unwrap()));
}

#[test]
fn definitions_that_are_in_use_stay() {
    let gate = Gate::new();
    let admin = gate.admin();
    assert_eq!(
        gate.define(&admin, json!({ "chat": flag(), "beta": flag() }))
            .0,
        200
    );
    let content = json!({ "features": { "chat": { "assign": true } } });
    let draft = gate.done(&admin, &format!("POST {DEVELOPMENT}/drafts"), content);
    let publish = json!({ "expectedRevision": 0, "reason": "first" });
    let id = draft["id"].as_str().unwrap();
    gate.done(
        &admin,
        &format!("POST {DEVELOPMENT}/drafts/{id}/publish"),
        publish,
    );
    let (status, answer) = gate.define(&admin, json!({ "beta": flag() }));
    assert_eq!((status, &answer["error"]["code"]), (409, &json!("in-use")));
    assert_eq!(answer["error"]["issues"][0]["environment"], "development");
    assert_eq!(gate.define(&admin, json!({ "chat": flag() })).0, 200);
    // Clients could not decide a public feature that needs a private one.
    let mut public = flag();
    public["visibility"] = "client-resolved".into();
    public["requires"] = json!([{ "feature": "chat", "equals": true }]);
    assert_eq!(
        gate.define(&admin, json!({ "chat": flag(), "open": public }))
            .0,
        422
    );
    let stale = json!({ "digest": "old", "definitions": {} });
    assert_eq!(
        gate.refused(&admin, "PUT /admin/projects/shop/definitions", stale),
        "conflict"
    );
}

#[test]
fn production_needs_a_second_person() {
    let gate = Gate::new();
    let admin = gate.admin();
    let bob = gate.user(&admin, "bob", "reviewer", "production");
    let draft = gate.done(
        &admin,
        &format!("POST {PRODUCTION}/drafts"),
        json!({ "features": {} }),
    );
    let at = format!("{PRODUCTION}/drafts/{}", draft["id"].as_str().unwrap());
    let publish = json!({ "expectedRevision": 0, "reason": "go" });
    let approve = json!({ "digest": draft["digest"] });
    assert_eq!(
        gate.refused(&admin, &format!("POST {at}/publish"), publish.clone()),
        "approval-required"
    );
    assert_eq!(
        gate.refused(&admin, &format!("POST {at}/approve"), approve.clone()),
        "own-draft"
    );
    gate.done(&bob, &format!("POST {at}/approve"), approve);
    gate.done(&admin, &format!("POST {at}/publish"), publish);
    let checked = gate.done(
        &bob,
        &format!("GET {PRODUCTION}/audit/verification"),
        json!({}),
    );
    assert_eq!(checked["ok"], true);
}

#[test]
fn of_parallel_publications_one_wins() {
    let gate = Gate::new();
    let admin = gate.admin();
    let drafts: Vec<Value> = (0..8)
        .map(|_| {
            gate.done(
                &admin,
                &format!("POST {DEVELOPMENT}/drafts"),
                json!({ "features": {} }),
            )
        })
        .collect();
    let codes: Vec<u16> = std::thread::scope(|threads| {
        let running: Vec<_> = drafts
            .iter()
            .map(|draft| {
                threads.spawn(|| {
                    let call = format!(
                        "POST {DEVELOPMENT}/drafts/{}/publish",
                        draft["id"].as_str().unwrap()
                    );
                    gate.ask(
                        &admin,
                        &call,
                        json!({ "expectedRevision": 0, "reason": "me" }),
                    )
                    .0
                })
            })
            .collect();
        running
            .into_iter()
            .map(|thread| thread.join().unwrap())
            .collect()
    });
    assert_eq!(codes.iter().filter(|code| **code == 200).count(), 1);
    assert_eq!(codes.iter().filter(|code| **code == 409).count(), 7);
}

/// A directory that goes away with the test.
struct Directory(PathBuf);

impl Directory {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("joinbud-gate-{}", &secret().unwrap()[..16]));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
}

impl Drop for Directory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn two_servers_share_one_file() {
    let directory = Directory::new();
    let path = directory.0.join("gate.db");
    let one = Gate::with(open(&path).unwrap());
    let admin = one.admin();
    let two = Gate::with(open(&path).unwrap());
    std::thread::scope(|threads| {
        for gate in [&one, &two] {
            threads.spawn(|| {
                for _ in 0..20 {
                    gate.done(
                        &admin,
                        &format!("POST {DEVELOPMENT}/drafts"),
                        json!({ "features": {} }),
                    );
                }
            });
        }
    });
    let checked = two.done(
        &admin,
        &format!("GET {DEVELOPMENT}/audit/verification"),
        json!({}),
    );
    assert_eq!(
        (&checked["ok"], &checked["length"]),
        (&json!(true), &json!(40))
    );
}

#[test]
fn uses_are_counted_by_day() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag(), "mail": flag() }));
    gate.done(
        &admin,
        "POST /admin/projects/shop/tenants",
        json!({ "name": "acme" }),
    );
    let key = |tenant: &str, role: &str| {
        let made = gate.done(
            &admin,
            "POST /admin/keys",
            json!({
                "name": "web", "project": "shop", "environment": "production",
                "tenant": tenant, "role": role,
            }),
        );
        Caller {
            key: made["key"].as_str().map(Into::into),
            ..Caller::default()
        }
    };
    let (app, acme) = (key("", "app-client"), key("acme", "app-client"));
    let (server, all) = (key("", "app-server"), key("*", "app-server"));
    let usage = &format!("{PRODUCTION}/usage");
    let (post, of_acme) = (
        &format!("POST {usage}"),
        &format!("{PRODUCTION}/tenants/acme/usage"),
    );
    gate.done(&app, post, json!({ "uses": { "chat": 2, "unknown": 5 } }));
    gate.done(&app, post, json!({ "uses": { "chat": 1 } }));
    gate.wait(24 * HOUR);
    gate.done(&app, post, json!({ "uses": { "mail": 4 } }));
    gate.done(
        &acme,
        &format!("POST {of_acme}"),
        json!({ "uses": { "chat": 7 } }),
    );
    let read = |caller: &Caller, path: &str| {
        let answer = gate.done(caller, &format!("GET {path}"), json!({}));
        answer["features"].clone()
    };
    // A role in the project does not reach into its tenants, and neither do the sums.
    assert_eq!(
        read(&server, &format!("{usage}?days=2")),
        json!({ "chat": [3, 0], "mail": [0, 4] })
    );
    assert_eq!(
        read(&server, &format!("{usage}?days=1")),
        json!({ "mail": [4] })
    );
    assert_eq!(
        gate.refused(&server, &format!("GET {of_acme}"), json!({})),
        "denied"
    );
    // A role for all tenants does.
    assert_eq!(
        read(&all, &format!("{usage}?days=2")),
        json!({ "chat": [3, 7], "mail": [0, 4] })
    );
    assert_eq!(
        read(&all, &format!("{of_acme}?days=1")),
        json!({ "chat": [7] })
    );
    // Who counts cannot read, and a number that no application counts is refused.
    assert_eq!(
        gate.refused(&app, &format!("GET {usage}"), json!({})),
        "denied"
    );
    for uses in [
        json!([]),
        json!({ "chat": 0 }),
        json!({ "chat": -1 }),
        json!({ "chat": 1.5 }),
        json!({ "chat": 1_000_001 }),
    ] {
        assert_eq!(gate.refused(&app, post, json!({ "uses": uses })), "invalid");
    }
    assert_eq!(
        gate.refused(&server, &format!("GET {usage}?days=91"), json!({})),
        "invalid"
    );
    // Old days leave.
    gate.wait(90 * 24 * HOUR);
    gate.done(&app, post, json!({ "uses": { "chat": 1 } }));
    let left: i64 = gate
        .server
        .database()
        .query_row("SELECT COUNT(*) FROM usage WHERE tenant = ''", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(left, 1);
}

#[test]
fn an_open_project_can_be_read_by_everybody_with_an_account() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    gate.done(
        &admin,
        "POST /admin/projects/shop/tenants",
        json!({ "name": "acme" }),
    );
    let of_acme = format!("GET {PRODUCTION}/tenants/acme/manifest");
    let ann = gate.user(&admin, "ann", "viewer", "");
    let role = json!({ "project": "shop", "environment": "", "tenant": "", "role": "viewer" });
    gate.done(&admin, "DELETE /admin/users/ann/roles", role);
    let shop = |caller: &Caller| {
        let overview = gate.done(caller, "GET /admin/overview", json!({}));
        overview["projects"][0].clone()
    };
    let (definitions, manifest) = (
        "GET /admin/projects/shop/definitions",
        &format!("GET {PRODUCTION}/manifest"),
    );
    assert_eq!(shop(&ann), Value::Null);
    assert_eq!(gate.refused(&ann, definitions, json!({})), "denied");
    let settings = |owner: Value, open: Value| json!({ "owner": owner, "open": open });
    let change = "PUT /admin/projects/shop";
    gate.done(&admin, change, settings("ann".into(), true.into()));
    let seen = shop(&ann);
    assert_eq!(
        (&seen["owner"], &seen["open"]),
        (&json!("ann"), &json!(true))
    );
    assert_eq!(
        (&seen["defines"], &seen["tenants"]),
        (&json!(false), &json!([]))
    );
    gate.done(&ann, definitions, json!({}));
    gate.done(&ann, manifest, json!({}));
    // It is for reading, not for tenants, and an owner has no rights from that.
    let drafts = &format!("POST {DEVELOPMENT}/drafts");
    assert_eq!(gate.refused(&ann, &of_acme, json!({})), "denied");
    assert_eq!(
        gate.refused(&ann, drafts, json!({ "features": {} })),
        "denied"
    );
    assert_eq!(
        gate.refused(&ann, "PUT /admin/projects/shop/definitions", json!({})),
        "denied"
    );
    assert_eq!(
        gate.refused(&ann, change, settings(Value::Null, true.into())),
        "denied"
    );
    for (body, code) in [
        (settings("nobody".into(), true.into()), "not-found"),
        (settings("ann".into(), Value::Null), "invalid"),
    ] {
        assert_eq!(gate.refused(&admin, change, body), code);
    }
    gate.done(&admin, change, settings(Value::Null, false.into()));
    assert_eq!(gate.refused(&ann, manifest, json!({})), "denied");
}

#[test]
fn uses_of_attributes_are_listed_where_somebody_may_read() {
    let gate = Gate::new();
    let admin = gate.admin();
    let mut chat = flag();
    chat["authority"] = json!({ "user": "eligible-preference" });
    chat["labs"] = json!({
        "label": "Chat", "eligibility": { "attribute": "country", "op": "eq", "value": "IN" },
    });
    let call = "/admin/projects/shop/definitions";
    let old = gate.done(&admin, &format!("GET {call}"), json!({}));
    let definitions = json!({
        "schemaVersion": 1, "id": "default",
        "attributes": { "plan": "string", "country": "string" }, "features": { "chat": chat },
    });
    let body = json!({ "digest": old["digest"], "definitions": definitions });
    gate.done(&admin, &format!("PUT {call}"), body);
    let rule = json!({
        "id": "pro", "value": true,
        "if": { "all": [
            { "attribute": "plan", "op": "eq", "value": "pro" },
            { "not": { "attribute": "channel", "op": "eq", "value": "web" } },
        ] },
    });
    let draft = gate.done(
        &admin,
        &format!("POST {DEVELOPMENT}/drafts"),
        json!({ "features": { "chat": { "ruleAssignments": [rule] } } }),
    );
    let id = draft["id"].as_str().unwrap();
    gate.done(
        &admin,
        &format!("POST {DEVELOPMENT}/drafts/{id}/publish"),
        json!({ "expectedRevision": 0, "reason": "Try it" }),
    );
    let uses = "GET /admin/projects/shop/attributes";
    let place = |environment: Value| json!([{ "feature": "chat", "environment": environment }]);
    let (lab, rules) = (place(Value::Null), place("development".into()));
    assert_eq!(
        gate.done(&admin, uses, json!({})),
        json!({ "country": lab, "plan": rules, "channel": rules })
    );
    // Somebody who reads production only learns nothing about the rules of development.
    let ben = gate.user(&admin, "ben", "viewer", "production");
    assert_eq!(gate.done(&ben, uses, json!({})), json!({ "country": lab }));
}

#[test]
fn uses_have_a_source_and_can_be_left_out() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag(), "mail": flag() }));
    let key = |role: &str| {
        let body = json!({
            "name": role, "project": "shop", "environment": "production", "tenant": "",
            "role": role,
        });
        let made = gate.done(&admin, "POST /admin/keys", body);
        Caller {
            key: made["key"].as_str().map(Into::into),
            ..Caller::default()
        }
    };
    let (app, server) = (key("app-client"), key("app-server"));
    let usage = format!("{PRODUCTION}/usage");
    let count = |caller: &Caller, feature: &str, uses: u64| {
        let body = json!({ "uses": { feature: uses } });
        gate.done(caller, &format!("POST {usage}"), body);
    };
    let sources = || {
        let answer = gate.done(&server, &format!("GET {usage}"), json!({}));
        answer["sources"].clone()
    };
    count(&app, "chat", 3);
    count(&app, "mail", 4);
    count(&server, "mail", 6);
    let counted = json!({ "chat": { "client": 3 }, "mail": { "client": 4, "server": 6 } });
    assert_eq!(sources(), counted);
    // A feature that is not recorded keeps its old counts and gets no new ones.
    let switch = "/admin/projects/shop/unrecorded";
    let record =
        |feature: &str, recorded: bool| json!({ "feature": feature, "recorded": recorded });
    let put = &format!("PUT {switch}");
    gate.done(&admin, put, record("mail", false));
    count(&app, "mail", 9);
    assert_eq!(sources(), counted);
    let ben = gate.user(&admin, "ben", "developer", "");
    let list = &format!("GET {switch}");
    assert_eq!(gate.done(&ben, list, json!({})), json!(["mail"]));
    assert_eq!(gate.refused(&ben, put, record("mail", true)), "denied");
    let unknown = record("unknown", false);
    assert_eq!(gate.refused(&admin, put, unknown), "not-found");
    gate.done(&admin, put, record("mail", true));
    count(&app, "mail", 1);
    assert_eq!(sources()["mail"]["client"], 5);
    // One that is removed and returns starts anew.
    gate.done(&admin, put, record("chat", false));
    gate.define(&admin, json!({ "mail": flag() }));
    assert_eq!(gate.done(&ben, list, json!({})), json!([]));
}

#[test]
fn tests_are_saved_for_those_who_may_see_them() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    for name in ["acme", "globex"] {
        gate.done(
            &admin,
            "POST /admin/projects/shop/tenants",
            json!({ "name": name }),
        );
    }
    let all = "/admin/projects/shop/environments/production/tests";
    let list = &format!("GET {all}");
    let put = |name: &str| format!("PUT {all}/{name}");
    let test = |context: Value| json!({ "context": context, "expect": { "chat": false } });
    let ben = gate.user(&admin, "ben", "developer", "");
    let eve = gate.user(&admin, "eve", "viewer", "");
    let names = |caller: &Caller| -> Vec<String> {
        let list = gate.done(caller, list, json!({}));
        let tests = list.as_array().unwrap().iter();
        tests
            .map(|test| test["name"].as_str().unwrap().into())
            .collect()
    };
    gate.done(
        &ben,
        &put("free%20plan"),
        test(json!({ "subjectId": "one" })),
    );
    gate.done(&admin, &put("acme"), test(json!({ "tenantId": "acme" })));
    assert_eq!(names(&admin), ["acme", "free plan"]);
    // One of a tenant is hidden from people without a role there, and safe from them.
    assert_eq!(names(&eve), ["free plan"]);
    let saved = gate.done(&eve, list, json!({}))[0].clone();
    assert_eq!(saved["savedBy"], "ben");
    assert_eq!(saved["expect"], json!({ "chat": false }));
    assert_eq!(gate.refused(&ben, &put("acme"), test(json!({}))), "exists");
    let remove = |name: &str| format!("DELETE {all}/{name}");
    assert_eq!(gate.refused(&ben, &remove("acme"), json!({})), "exists");
    assert_eq!(
        gate.refused(&ben, &put("globex"), test(json!({ "tenantId": "globex" }))),
        "denied"
    );
    // Readers read.
    assert_eq!(gate.refused(&eve, &put("mine"), test(json!({}))), "denied");
    assert_eq!(
        gate.refused(&eve, &remove("free%20plan"), json!({})),
        "denied"
    );
    for body in [
        json!({ "context": {}, "expect": {} }),
        json!({ "expect": { "chat": true } }),
        test(json!({ "password": "secret" })),
        test(json!({ "subjectId": 1 })),
        test(json!({ "capabilities": "webgpu" })),
        test(json!({ "attributes": { "plan": "x".repeat(40_000) } })),
    ] {
        assert_eq!(gate.refused(&admin, &put("wrong"), body), "invalid");
    }
    let elsewhere = "PUT /admin/projects/shop/environments/nowhere/tests/one";
    assert_eq!(
        gate.refused(&admin, elsewhere, test(json!({}))),
        "not-found"
    );
    gate.done(&ben, &remove("free%20plan"), json!({}));
    assert_eq!(names(&admin), ["acme"]);
}

/// A database as an older program left it.
fn of_version(version: usize) -> Connection {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(&STEPS[..version].concat()).unwrap();
    db.pragma_update(None, "user_version", version as i64)
        .unwrap();
    db
}

#[test]
fn counts_survive_an_update_of_the_database() {
    let db = of_version(3);
    db.execute_batch("INSERT INTO usage VALUES ('shop', 'production', '', 'chat', 5, 7);")
        .unwrap();
    let db = prepare(db).unwrap();
    let kept: (String, String, i64) = db
        .query_row("SELECT feature, source, uses FROM usage", [], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .unwrap();
    assert_eq!(kept, ("chat".into(), String::new(), 7));
}

#[test]
fn an_older_database_is_brought_up_to_date() {
    let db = of_version(1);
    db.execute_batch(
        "INSERT INTO projects VALUES ('shop', '{}');
         INSERT INTO users (name, admin) VALUES ('ann', 1);
         INSERT INTO journal VALUES (1, 0, 'ann', 'project.create', '{\"project\":\"shop\"}');",
    )
    .unwrap();
    let db = prepare(db).unwrap();
    let count = |table: &str| -> i64 {
        db.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .unwrap()
    };
    assert_eq!((count("projects"), count("usage")), (1, 0));
    // Whoever created a project owns it, and it stays closed.
    let settings: (String, bool) = db
        .query_row("SELECT owner, open FROM projects", [], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })
        .unwrap();
    assert_eq!(settings, ("ann".into(), false));
}

#[test]
fn a_draft_has_a_title_and_stays_readable_when_closed() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let drafts = format!("{DEVELOPMENT}/drafts");
    let body = json!({ "features": {}, "title": "Chat", "description": "For support" });
    let first = gate.done(&admin, &format!("POST {drafts}"), body);
    assert_eq!(first["title"], "Chat");
    let second = gate.done(&admin, &format!("POST {drafts}"), json!({ "features": {} }));
    let closed = format!("GET {DEVELOPMENT}/closed-drafts");
    assert_eq!(gate.done(&admin, &closed, json!({})), json!([]));
    for draft in [&first, &second] {
        gate.wait(10);
        let id = draft["id"].as_str().unwrap();
        gate.done(&admin, &format!("POST {drafts}/{id}/archive"), json!({}));
    }
    let list = gate.done(&admin, &closed, json!({}));
    let ids = |list: &Value| {
        let list = list.as_array().unwrap().iter();
        list.map(|one| one["id"].clone()).collect::<Vec<_>>()
    };
    assert_eq!(ids(&list), [second["id"].clone(), first["id"].clone()]);
    assert_eq!(list[0]["closedAtMs"], gate.now());
    let older = format!("{closed}?before={}", gate.now());
    assert_eq!(
        ids(&gate.done(&admin, &older, json!({}))),
        [first["id"].clone()]
    );
}

#[test]
fn the_audit_log_of_a_project_shows_what_somebody_may_see() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag(), "calls": flag() }));
    gate.define(&admin, json!({ "chat": flag(), "search": flag() }));
    let ops = gate.user(&admin, "ops", "release-operator", "development");
    let ann = gate.user(&admin, "ann", "viewer", "");
    for (place, feature) in [
        (DEVELOPMENT, "chat"),
        (PRODUCTION, "chat"),
        (PRODUCTION, "search"),
    ] {
        gate.wait(1_000);
        let body = json!({ "feature": feature, "killed": true, "reason": "r" });
        gate.done(&admin, &format!("POST {place}/emergency"), body);
    }
    let audit = |caller: &Caller, query: &str| {
        let call = format!("GET /admin/projects/shop/audit{query}");
        let answer = gate.done(caller, &call, json!({}));
        assert_eq!(answer["next"], Value::Null);
        answer["entries"].as_array().unwrap().len()
    };
    assert_eq!(audit(&admin, ""), 3);
    assert_eq!(audit(&ops, ""), 1);
    assert_eq!(audit(&ann, ""), 0);
    assert_eq!(audit(&admin, "?feature=chat"), 2);
    assert_eq!(audit(&admin, "?feature=chat&environment=production"), 1);
    assert_eq!(audit(&admin, "?actor=root&action=emergency.kill"), 3);
    assert_eq!(audit(&admin, "?actor=ann"), 0);
    assert_eq!(audit(&admin, &format!("?since={}", gate.now())), 1);
    assert_eq!(audit(&admin, &format!("?until={}", gate.now())), 2);
    // Any of several values fits, and an empty tenant is the project itself.
    assert_eq!(audit(&admin, "?feature=chat&feature=search"), 3);
    assert_eq!(audit(&admin, "?actor=ann&actor=root&tenant="), 3);
    assert_eq!(audit(&admin, "?tenant=acme"), 0);

    // Who acted is only told for entries that the reader may see.
    let actors = |caller: &Caller| gate.done(caller, "GET /admin/projects/shop/actors", json!({}));
    assert_eq!(actors(&admin), json!({ "root": "root" }));
    assert_eq!(actors(&ops), json!({ "root": "root" }));
    assert_eq!(actors(&ann), json!({}));
    // The time of the last change comes from any environment, or from the definition.
    let changes = gate.done(&ann, "GET /admin/projects/shop/changes", json!({}));
    assert_eq!(changes["search"], gate.now());
    assert_eq!(changes["chat"], gate.now() - 1_000);
    // Somebody of one environment does not learn when another one changed.
    let changes = gate.done(&ops, "GET /admin/projects/shop/changes", json!({}));
    assert_eq!(changes["search"], gate.now() - 3_000);
    assert_eq!(changes["chat"], gate.now() - 2_000);
}

#[test]
fn a_card_about_somebody_shows_only_what_the_reader_may_see() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let ops = gate.user(&admin, "ops", "release-operator", "development");
    gate.user(&admin, "ann", "viewer", "production");
    let bea = gate.user(&admin, "bea", "viewer", "");
    let about = |caller: &Caller, name: &str| {
        let call = format!("GET /admin/projects/shop/actors/{name}");
        gate.done(caller, &call, json!({}))
    };
    let ann = about(&bea, "ann");
    assert_eq!(ann["kind"], "person");
    assert_eq!(ann["grants"][0]["role"], "viewer");
    // Neither a role elsewhere nor the lack of an account is told apart.
    let unknown = json!({ "kind": "unknown" });
    assert_eq!(about(&ops, "ann"), unknown);
    assert_eq!(about(&ops, "nobody"), unknown);
    assert_eq!(about(&ops, "bea")["grants"].as_array().unwrap().len(), 1);
    // Only an administrator learns who else is one.
    let boss = json!({ "name": "boss", "admin": true });
    gate.done(&admin, "POST /admin/users", boss);
    assert_eq!(about(&bea, "boss"), unknown);
    assert_eq!(about(&admin, "boss")["admin"], true);
    // The owner of a project is known, but not that they also administer the server.
    assert_eq!(about(&bea, "root")["owner"], true);
    assert_eq!(about(&bea, "root")["admin"], Value::Null);
    // A role for a tenant in all environments names the tenant.
    gate.done(
        &admin,
        "POST /admin/projects/shop/tenants",
        json!({ "name": "acme" }),
    );
    let role = json!({
        "project": "shop", "environment": "", "tenant": "acme", "role": "tenant-admin",
    });
    gate.done(&admin, "POST /admin/users/ann/roles", role);
    let roles = |caller: &Caller| about(caller, "ann")["grants"].as_array().unwrap().len();
    assert_eq!(roles(&admin), 2);
    assert_eq!(roles(&bea), 1, "bea may read no tenant");
    let call = "GET /admin/projects/shop/actors/ann";
    assert_eq!(
        gate.refused(&Caller::default(), call, json!({})),
        "unauthenticated"
    );
}

#[test]
fn the_journal_can_be_filtered() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.user(&admin, "ann", "viewer", "");
    let count = |query: &str| {
        let call = format!("GET /admin/journal{query}");
        gate.done(&admin, &call, json!({}))
            .as_array()
            .unwrap()
            .len()
    };
    let all = count("");
    assert!(all > 1);
    assert_eq!(count("?actor=root&actor=ann"), all);
    assert_eq!(count("?actor=nobody"), 0);
    let roles = count("?action=role.grant");
    assert!(roles > 0 && roles < all, "{roles} of {all}");
    assert_eq!(count(&format!("?since={}", gate.now() + 1)), 0);
    assert_eq!(count(&format!("?until={}", gate.now() + 1)), all);
}

#[test]
fn a_newer_database_is_refused() {
    let db = Connection::open_in_memory().unwrap();
    db.pragma_update(None, "user_version", 99).unwrap();
    assert!(prepare(db).is_err());
}

fn program(arguments: &[&str], directory: &Directory) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_joinbud-gate-server"));
    command.args(arguments).current_dir(&directory.0);
    command
}

fn exchange(port: &str, request: &str) -> String {
    let mut stream = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
    let request = format!("{request}\r\nhost: localhost\r\nconnection: close\r\n");
    let request = request + "\r\n";
    stream.write_all(request.as_bytes()).unwrap();
    let mut answer = String::new();
    stream.read_to_string(&mut answer).unwrap();
    answer.to_ascii_lowercase()
}

#[test]
fn the_program_runs() {
    let directory = Directory::new();
    let output = program(&["serve", "--listen", "0.0.0.0:0"], &directory)
        .output()
        .unwrap();
    assert!(!output.status.success(), "other machines need --public-url");
    let output = program(&["reset-password", "root"], &directory)
        .output()
        .unwrap();
    assert!(!output.status.success(), "there is no database yet");

    let mut server = program(&["serve", "--listen", "127.0.0.1:0"], &directory)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut lines = BufReader::new(server.stdout.take().unwrap())
        .lines()
        .map(Result::unwrap);
    let first = lines.next().unwrap();
    let port = first
        .split("localhost:")
        .nth(1)
        .unwrap()
        .split(',')
        .next()
        .unwrap()
        .to_owned();
    let link = lines.nth(1).unwrap();
    assert!(link.contains("/setup#code="));

    let page = exchange(&port, "GET /some/page HTTP/1.1");
    assert!(page.starts_with("http/1.1 200") && page.contains("text/html"));
    for header in [
        "frame-ancestors 'none'",
        "x-frame-options: deny",
        "nosniff",
        "no-referrer",
    ] {
        assert!(page.contains(header), "{header}: {page}");
    }
    for (file, kind) in [
        ("manifest.webmanifest", "application/manifest+json"),
        ("sw.js", "text/javascript"),
        ("gate.svg", "image/svg+xml"),
        ("icon-512.png", "image/png"),
    ] {
        let answer = exchange(&port, &format!("HEAD /{file} HTTP/1.1"));
        assert!(
            answer.contains(&format!("content-type: {kind}")),
            "{file}: {answer}"
        );
    }
    let session = exchange(&port, "GET /api/session HTTP/1.1");
    assert!(session.contains("private, no-cache") && session.contains("\"setup\":true"));
    let config = format!("/api{PRODUCTION}/client-config HTTP/1.1");
    let preflight = exchange(&port, &format!("OPTIONS {config}"));
    assert!(preflight.starts_with("http/1.1 204") && preflight.contains("allow-origin: *"));
    assert!(exchange(&port, &format!("GET {config}")).starts_with("http/1.1 401"));
    let other = exchange(&port, &format!("OPTIONS /api{PRODUCTION}/config HTTP/1.1"));
    assert!(!other.contains("access-control"));
    let long = exchange(
        &port,
        "POST /api/session HTTP/1.1\r\ncontent-length: 2000000",
    );
    assert!(long.starts_with("http/1.1 413"), "{long}");

    let copy = ["backup", "copy.db"];
    assert!(
        program(&copy, &directory).status().unwrap().success(),
        "while the server runs"
    );
    assert!(
        !program(&copy, &directory).status().unwrap().success(),
        "never overwrites a file"
    );
    assert!(needs_setup(&open(&directory.0.join("copy.db")).unwrap()).unwrap());
    #[cfg(unix)]
    for name in ["gate.db", "copy.db"] {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(directory.0.join(name))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600, "{name}");
    }
    server.kill().unwrap();
    server.wait().unwrap();
}

impl Gate {
    fn draft(&self, by: &Caller, place: &str, body: Value) -> Value {
        self.done(by, &format!("POST {place}/drafts"), body)
    }

    /// Publishes a draft, and returns the status and the answer.
    fn publish(&self, by: &Caller, place: &str, draft: &Value, expected: u64) -> (u16, Value) {
        let call = format!(
            "POST {place}/drafts/{}/publish",
            draft["id"].as_str().unwrap()
        );
        self.ask(
            by,
            &call,
            json!({ "expectedRevision": expected, "reason": "go" }),
        )
    }

    fn key(&self, admin: &Caller, role: &str, environment: &str) -> Caller {
        let body = json!({
            "name": role, "project": "shop", "environment": environment, "tenant": "",
            "role": role,
        });
        let answer = self.done(admin, "POST /admin/keys", body);
        Caller {
            cookie: String::new(),
            key: Some(answer["key"].as_str().unwrap().into()),
        }
    }

    fn members(&self, by: &Caller, place: &str, name: &str) -> Value {
        let call = format!("GET {place}/segments/{name}/members");
        self.done(by, &call, json!({}))["members"].take()
    }

    fn verified(&self, by: &Caller, place: &str) {
        let answer = self.done(by, &format!("GET {place}/audit/verification"), json!({}));
        assert_eq!(answer["ok"], true, "{place}: {answer}");
    }

    /// Runs what the server does by itself, much later.
    fn settle(&self) {
        self.wait(HOUR);
        run_waiting(&mut self.server.database(), self.now()).unwrap();
    }
}

fn in_segment(name: &str) -> Value {
    json!({ "chat": { "ruleAssignments": [{ "id": "r", "if": { "segment": name }, "value": true }] } })
}

#[test]
fn members_of_a_list_change_without_a_review() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let beta = json!({ "beta": { "identity": "subjectId" } });
    let list = gate.done(
        &admin,
        &format!("POST {DEVELOPMENT}/lists"),
        json!({ "members": ["u2", "u1", "u2"] }),
    );
    assert_eq!(list["count"], 2);
    let draft = gate.draft(
        &admin,
        DEVELOPMENT,
        json!({ "features": in_segment("beta"), "segments": beta, "members": { "beta": list } }),
    );
    let at = format!("{DEVELOPMENT}/drafts/{}", draft["id"].as_str().unwrap());
    let checked = gate.done(&admin, &format!("POST {at}/validate"), json!({}));
    assert_eq!(checked["issues"], json!([]));
    assert_eq!(
        checked["memberChanges"],
        json!([{ "segment": "beta", "count": 2, "added": 2, "removed": 0 }])
    );
    let context = json!({ "contexts": [{ "subjectId": "u1", "nowMs": 1 }, { "subjectId": "u3", "nowMs": 1 }] });
    for name in ["other", "beta"] {
        let call = format!("GET {at}/members/{name}");
        let (status, answer) = gate.ask(&admin, &call, json!({}));
        assert_eq!(status, if name == "beta" { 200 } else { 404 });
        assert!(name == "other" || answer["members"] == json!(["u1", "u2"]));
    }
    let changes = gate.done(&admin, &format!("POST {at}/simulate"), context);
    assert_eq!(changes.as_array().unwrap().len(), 1);
    let (status, answer) = gate.publish(&admin, DEVELOPMENT, &draft, 0);
    assert_eq!(status, 200, "{answer}");
    // Reviews and revisions do not repeat the members, and applications get them.
    assert!(!answer.to_string().contains("u1"));
    let config = format!("GET {DEVELOPMENT}/config");
    let segments = |gate: &Gate| gate.done(&admin, &config, json!({}))["segments"].take();
    let with = |members: Value| json!({ "beta": { "identity": "subjectId", "members": members } });
    assert_eq!(segments(&gate), with(json!(["u1", "u2"])));

    // An open draft stays valid while members change, and does not undo that.
    let open = gate.draft(&admin, DEVELOPMENT, json!({ "features": {}, "base": 1 }));
    let members = format!("POST {DEVELOPMENT}/segments/beta/members");
    let answer = gate.done(
        &admin,
        &members,
        json!({ "add": ["u3"], "remove": ["u1", "u9"] }),
    );
    assert_eq!(answer, json!({ "count": 2, "added": 1, "removed": 1 }));
    let newest = gate.done(&admin, &format!("GET {DEVELOPMENT}/revisions/2"), json!({}));
    assert_eq!(newest["contentRevision"], 1);
    // Nothing new is no revision.
    gate.done(&admin, &members, json!({ "replace": ["u3", "u2"] }));
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &open, 2).0, 200);
    assert_eq!(segments(&gate), with(json!(["u2", "u3"])));
    // Neither does a rollback.
    gate.done(
        &admin,
        &format!("POST {DEVELOPMENT}/rollback"),
        json!({ "to": 1, "expectedRevision": 3, "reason": "back" }),
    );
    assert_eq!(segments(&gate), with(json!(["u2", "u3"])));
    let audit = gate.done(&admin, &format!("GET {DEVELOPMENT}/audit"), json!({}));
    assert!(!audit.to_string().contains("u2"), "the log names somebody");
    gate.verified(&admin, DEVELOPMENT);

    // A segment that is in use stays, and a public feature cannot use a list.
    let gone = json!({ "features": in_segment("beta"), "segments": {} });
    assert_eq!(
        gate.refused(&admin, &format!("POST {DEVELOPMENT}/drafts"), gone),
        "invalid"
    );
    let mut public = flag();
    public["visibility"] = "client-resolved".into();
    let (status, answer) = gate.define(&admin, json!({ "chat": public }));
    assert_eq!((status, &answer["error"]["code"]), (409, &json!("in-use")));

    // A list that was deleted long ago cannot come back empty.
    let empty = gate.draft(
        &admin,
        DEVELOPMENT,
        json!({ "features": {}, "segments": {} }),
    );
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &empty, 4).0, 200);
    for _ in 0..3 {
        // A session ends when nobody uses it for half a day.
        gate.wait(10 * HOUR);
        gate.done(&admin, "GET /admin/overview", json!({}));
    }
    gate.done(
        &admin,
        &format!("POST {DEVELOPMENT}/lists"),
        json!({ "members": [] }),
    );
    let back = json!({ "to": 4, "expectedRevision": 5, "reason": "back" });
    let (status, answer) = gate.ask(&admin, &format!("POST {DEVELOPMENT}/rollback"), back);
    assert_eq!(status, 422);
    assert_eq!(
        answer["error"]["issues"][0]["path"],
        "segments.beta.members"
    );
}

#[test]
fn a_draft_brings_nobody_back_who_left_a_list_since() {
    let gate = Gate::new();
    let admin = gate.admin();
    let segments = json!({ "beta": { "identity": "subjectId" } });
    let list = |ids: Value| {
        let call = format!("POST {DEVELOPMENT}/lists");
        gate.done(&admin, &call, json!({ "members": ids }))
    };
    let first = list(json!(["u1", "u2"]));
    let body = |members: &Value| json!({ "features": {}, "segments": segments, "members": { "beta": members } });
    let draft = gate.draft(&admin, DEVELOPMENT, body(&first));
    assert_eq!(draft["replaces"], json!({ "beta": null }));
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &draft, 0).0, 200);

    let more = list(json!(["u1", "u2", "u3"]));
    let draft = gate.draft(&admin, DEVELOPMENT, body(&more));
    let at = format!("{DEVELOPMENT}/drafts/{}", draft["id"].as_str().unwrap());
    let change = format!("POST {DEVELOPMENT}/segments/beta/members");
    gate.done(&admin, &change, json!({ "remove": ["u1"] }));
    let (status, answer) = gate.publish(&admin, DEVELOPMENT, &draft, 2);
    assert_eq!(
        (status, &answer["error"]["code"]),
        (409, &json!("conflict"))
    );

    // Saving the same members again does not hide that, also when somebody edits something else.
    let mut same = body(&more);
    same["digest"] = draft["digest"].clone();
    same["title"] = "Other".into();
    let saved = gate.done(&admin, &format!("PUT {at}"), same.clone());
    assert_eq!(saved["replaces"], draft["replaces"]);
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &saved, 2).0, 409);
    // Who worked with the old list is told so.
    same["digest"] = saved["digest"].clone();
    same["replaces"] = json!({ "beta": first["hash"] });
    assert_eq!(
        gate.refused(&admin, &format!("PUT {at}"), same.clone()),
        "conflict"
    );

    // The old list stays for as long as the draft needs it.
    for _ in 0..3 {
        gate.wait(10 * HOUR);
        gate.done(&admin, "GET /admin/overview", json!({}));
    }
    list(json!([]));
    let both = gate.done(&admin, &format!("GET {at}/members/beta"), json!({}));
    let expected = json!({ "members": ["u1", "u2", "u3"], "replaces": ["u1", "u2"] });
    assert_eq!(both, expected);
    let now = list(json!(["u2", "u3"]));
    same["members"] = json!({ "beta": now });
    same["replaces"] = json!({ "beta": list(json!(["u2"]))["hash"] });
    let saved = gate.done(&admin, &format!("PUT {at}"), same);
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &saved, 2).0, 200);
    let members = gate.members(&admin, DEVELOPMENT, "beta");
    assert_eq!(members, json!(["u2", "u3"]));
    gate.verified(&admin, DEVELOPMENT);
}

#[test]
fn members_can_need_an_approval() {
    let gate = Gate::new();
    let admin = gate.admin();
    let sync = gate.key(&admin, "segment-sync", "development");
    let segments = json!({ "beta": { "identity": "subjectId" } });
    let draft = gate.draft(
        &admin,
        DEVELOPMENT,
        json!({ "features": {}, "segments": segments }),
    );
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &draft, 0).0, 200);
    let members = format!("POST {DEVELOPMENT}/segments/beta/members");
    let amplitude = format!("POST {DEVELOPMENT}/segments/beta/amplitude");
    let event = json!({ "in_cohort": true, "users": [{ "user_id": "u1" }] });
    // Sent before the setting, and applied after it.
    gate.done(&sync, &amplitude, event.clone());
    gate.done(
        &admin,
        "PUT /admin/projects/shop/environments/development",
        json!({ "approvals": 0, "reviewedMembers": true }),
    );
    for caller in [&admin, &sync] {
        let answer = gate.refused(caller, &members, json!({ "add": ["u1"] }));
        assert_eq!(answer, "approval-required");
    }
    assert_eq!(gate.refused(&sync, &amplitude, event), "approval-required");
    gate.settle();
    assert_eq!(gate.members(&admin, DEVELOPMENT, "beta"), json!([]));
    let audit = gate.done(&admin, &format!("GET {DEVELOPMENT}/audit"), json!({}));
    let last = audit.as_array().unwrap().last().unwrap();
    assert_eq!(last["outcome"], "failed");
    assert_eq!(last["reason"], "approval-required");
    // A draft can only name members that were sent before.
    let invented = json!({
        "features": {}, "members": { "beta": { "hash": "0".repeat(64), "count": 1 } },
    });
    assert_eq!(
        gate.refused(&admin, &format!("POST {DEVELOPMENT}/drafts"), invented),
        "invalid"
    );
    // Also not those of another environment, which they may not be allowed to read.
    let sent = json!({ "members": ["u7"] });
    let elsewhere = gate.done(&admin, &format!("POST {PRODUCTION}/lists"), sent.clone());
    let proposed = json!({ "features": {}, "members": { "beta": elsewhere } });
    let create = format!("POST {DEVELOPMENT}/drafts");
    assert_eq!(gate.refused(&admin, &create, proposed.clone()), "invalid");
    gate.done(&admin, &format!("POST {DEVELOPMENT}/lists"), sent);
    gate.done(&admin, &create, proposed);
    gate.verified(&admin, DEVELOPMENT);
}

fn button_experiment(metrics: &Value) -> Value {
    json!({
        "feature": "chat", "hypothesis": "Chat sells more", "identity": "subjectId",
        "shareBps": 5_000, "days": 14, "metrics": metrics,
        "variants": [
            { "value": false, "weightBps": 5_000 },
            { "value": true, "weightBps": 5_000 },
        ],
    })
}

impl Gate {
    /// A project with metrics and a planned experiment, whose rule is returned.
    fn plan_experiment(&self, admin: &Caller) -> Value {
        self.define(admin, json!({ "chat": flag() }));
        for (name, kind, goal) in [
            ("bought", "happened", "up"),
            ("visits", "count", "up"),
            ("spent", "sum", "up"),
            ("wait", "mean", "down"),
        ] {
            let event = if name == "bought" { "spent" } else { name };
            let body = json!({ "event": event, "kind": kind, "goal": goal });
            self.done(
                admin,
                &format!("PUT /admin/projects/shop/metrics/{name}"),
                body,
            );
        }
        let body = button_experiment(&json!(["bought", "visits", "spent", "wait"]));
        let saved = self.done(
            admin,
            &format!("PUT {DEVELOPMENT}/experiments/button"),
            body,
        );
        assert_eq!(saved["status"], "planned");
        saved["rule"].clone()
    }

    fn publish_rules(&self, admin: &Caller, rules: Value, expected: u64) -> (u16, Value) {
        let features = json!({ "features": { "chat": { "ruleAssignments": rules } } });
        let draft = self.draft(admin, DEVELOPMENT, features);
        self.publish(admin, DEVELOPMENT, &draft, expected)
    }

    fn results(&self, admin: &Caller, query: &str) -> Value {
        let call = format!("GET {DEVELOPMENT}/experiments/button{query}");
        self.done(admin, &call, json!({}))
    }
}

fn seen(person: &str, value: bool) -> Value {
    json!({
        "feature": "chat", "ruleId": "experiment-button", "value": value, "subjectId": person,
    })
}

#[test]
fn an_experiment_runs_from_one_publication_to_another() {
    let gate = Gate::new();
    let admin = gate.admin();
    let rule = gate.plan_experiment(&admin);
    let call = format!("PUT {DEVELOPMENT}/experiments/button");
    let body = button_experiment(&json!(["bought"]));
    let client = gate.key(&admin, "app-client", "development");
    let send = |body: Value| gate.done(&client, &format!("POST {DEVELOPMENT}/events"), body);
    // Nobody is counted before the start.
    let one = json!({ "exposures": [seen("u1", true)] });
    assert_eq!(send(one.clone())["counted"], 0);

    // Its rule has to be exactly the planned one.
    let mut other = rule.clone();
    other["rollout"]["allocations"][0]["weightBps"] = 100.into();
    let features = json!({ "features": { "chat": { "ruleAssignments": [other] } } });
    let drafts = format!("POST {DEVELOPMENT}/drafts");
    assert_eq!(gate.refused(&admin, &drafts, features.clone()), "invalid");
    assert_eq!(gate.publish_rules(&admin, json!([rule]), 0).0, 200);
    assert_eq!(gate.results(&admin, "")["status"], "running");
    assert_eq!(gate.refused(&admin, &call, body.clone()), "conflict");
    assert_eq!(
        gate.refused(&admin, &call.replace("PUT", "DELETE"), json!({})),
        "conflict"
    );
    assert_eq!(gate.refused(&admin, &drafts, features), "invalid");
    assert_eq!(send(one.clone())["counted"], 1);
    assert_eq!(gate.results(&admin, "")["results"]["people"], json!([0, 1]));

    // A kill switch does not end it, and the last publication does. Results stay.
    let kill = json!({ "feature": "chat", "killed": true, "reason": "Slow" });
    gate.done(&admin, &format!("POST {DEVELOPMENT}/emergency"), kill);
    assert_eq!(gate.results(&admin, "")["status"], "running");
    assert_eq!(gate.publish_rules(&admin, json!([]), 2).0, 200);
    assert_eq!(gate.results(&admin, "")["status"], "ended");
    assert_eq!(send(one)["counted"], 0);
    measure::clean(&gate.server.database(), gate.now() + 31 * 24 * HOUR).unwrap();
    let left: i64 = gate
        .server
        .database()
        .query_row("SELECT COUNT(*) FROM exposures", [], |row| row.get(0))
        .unwrap();
    assert_eq!(left, 0);
    assert_eq!(gate.results(&admin, "")["results"]["people"], json!([0, 1]));
    // It does not start again with a rollback.
    let back = json!({ "to": 1, "expectedRevision": 3, "reason": "back" });
    gate.done(&admin, &format!("POST {DEVELOPMENT}/rollback"), back);
    assert_eq!(gate.results(&admin, "")["status"], "ended");
    gate.verified(&admin, DEVELOPMENT);
    gate.done(&admin, &call.replace("PUT", "DELETE"), json!({}));

    // A rollback is no way around the plan either.
    let mut changed = body;
    changed["shareBps"] = 6_000.into();
    gate.done(&admin, &call, changed);
    let revision = gate.done(&admin, &format!("GET {DEVELOPMENT}/config"), json!({}));
    let back = json!({ "to": 1, "expectedRevision": revision["revision"], "reason": "back" });
    let rollback = format!("POST {DEVELOPMENT}/rollback");
    assert_eq!(gate.refused(&admin, &rollback, back), "invalid");
    assert_eq!(gate.results(&admin, "")["status"], "planned");
}

#[test]
fn events_count_for_people_who_saw_the_experiment_before() {
    let gate = Gate::new();
    let admin = gate.admin();
    let rule = gate.plan_experiment(&admin);
    assert_eq!(gate.publish_rules(&admin, json!([rule]), 0).0, 200);
    gate.wait(HOUR);
    let client = gate.key(&admin, "app-client", "development");
    let server = gate.key(&admin, "app-server", "development");
    let events = format!("POST {DEVELOPMENT}/events");
    let did = |person: &str, name: &str, value: Value, ago: u64| json!({ "name": name, "subjectId": person, "value": value, "agoMs": ago });
    let batch = json!({
        "batch": "b1",
        "exposures": [seen("a", false), seen("b", true), seen("moved", true), seen("moved", false)],
        "events": [
            did("a", "spent", json!(10), 0), did("a", "spent", json!(5.5), 0),
            did("a", "visits", json!(1), 0), did("a", "visits", json!(1), 0),
            did("b", "wait", json!(2), 0), did("b", "wait", json!(4), 0),
            // Before they saw it, somebody else, and an event that no metric counts.
            did("b", "spent", json!(99), 1_000), did("c", "spent", json!(99), 0),
            did("b", "other", json!(1), 0), did("moved", "spent", json!(99), 0),
        ],
    });
    assert!(
        gate.done(&client, &events, batch.clone())["counted"]
            .as_u64()
            .unwrap()
            > 0
    );
    // A request that an application sends again counts once.
    assert_eq!(gate.done(&client, &events, batch)["counted"], 0);
    let found = gate.results(&admin, "")["results"].take();
    assert_eq!(
        (&found["people"], &found["several"]),
        (&json!([1, 1]), &json!(1))
    );
    let means = |found: &Value| -> Vec<Value> {
        let metrics = found["metrics"].as_array().unwrap().iter();
        metrics
            .map(|one| json!([one["groups"][0]["mean"], one["groups"][1]["mean"]]))
            .collect()
    };
    let expected = [
        json!([1.0, 0.0]),
        json!([2.0, 0.0]),
        json!([15.5, 0.0]),
        json!([0.0, 3.0]),
    ];
    assert_eq!(means(&found), expected);
    assert!(
        found["metrics"][0]["groups"][1].get("better").is_none(),
        "too few people"
    );

    // Everybody can read the key of a client, so what servers sent can be seen alone.
    let mut from_server = json!({ "exposures": [seen("s", true)] });
    from_server["events"] = json!([
        did("s", "spent", json!(7), 0),
        did("a", "spent", json!(7), 0)
    ]);
    gate.done(&server, &events, from_server);
    let found = gate.results(&admin, "?source=server")["results"].take();
    assert_eq!(found["people"], json!([0, 1]));
    assert_eq!(means(&found)[2], json!([0.0, 7.0]));

    // Whatever a client says about somebody, it does not change what servers said.
    let lies = json!({
        "exposures": [seen("s", false), seen("s", true), seen("late", false)],
        "events": [did("s", "spent", json!(1_000), 0)],
    });
    gate.done(&client, &events, lies);
    let late = json!({ "events": [did("late", "spent", json!(5), 0)] });
    gate.done(&server, &events, late);
    gate.wait(HOUR);
    gate.done(
        &server,
        &events,
        json!({ "exposures": [seen("late", true)] }),
    );
    let found = gate.results(&admin, "?source=server")["results"].take();
    assert_eq!(found["people"], json!([0, 2]));
    assert_eq!(
        (&found["several"], &found["full"]),
        (&json!(0), &json!(false))
    );
    // The purchase came before a server had seen them.
    assert_eq!(means(&found)[2], json!([0.0, 3.5]));
    let all = gate.results(&admin, "");
    assert_eq!(all["people"], 5);
    assert_eq!(all["results"]["people"], json!([1, 3]));
    assert_eq!(all["results"]["several"], 1);
    let database = gate.server.database();
    let text: String = database
        .query_row(
            "SELECT group_concat(hex(person)) FROM exposures",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(!text.contains("6D6F766564"), "an id is stored");
}

#[test]
fn results_say_which_variant_is_better() {
    let gate = Gate::new();
    let admin = gate.admin();
    let rule = gate.plan_experiment(&admin);
    assert_eq!(gate.publish_rules(&admin, json!([rule]), 0).0, 200);
    let server = gate.key(&admin, "app-server", "development");
    let events = format!("POST {DEVELOPMENT}/events");
    for part in 0..4 {
        let people = (part * 250..(part + 1) * 250).map(|i| (i, format!("u{i}")));
        let (mut exposures, mut did) = (Vec::new(), Vec::new());
        for (i, person) in people {
            // 10 % buy without, and 30 % with chat. People wait shorter with it.
            let chat = i % 2 == 1;
            exposures.push(seen(&person, chat));
            if i % 20 < if chat { 6 } else { 2 } {
                did.push(json!({ "name": "spent", "subjectId": person, "value": 5 }));
            }
            let wait = if chat { 10 } else { 20 } + i % 3;
            did.push(json!({ "name": "wait", "subjectId": person, "value": wait }));
        }
        gate.done(
            &server,
            &events,
            json!({ "exposures": exposures, "events": did }),
        );
    }
    let found = gate.results(&admin, "")["results"].take();
    assert_eq!(found["people"], json!([500, 500]));
    assert!(found["splitChance"].as_f64().unwrap() > 0.99);
    let group = |i: usize| found["metrics"][i]["groups"][1].clone();
    assert!(group(0)["better"].as_f64().unwrap() > 0.999, "{found}");
    assert!(group(0)["difference"][1].as_f64().unwrap() > 0.0);
    // Less is better here, so a lower mean has a high chance.
    assert!(group(3)["better"].as_f64().unwrap() > 0.999, "{found}");
    assert!(group(3)["lift"][2].as_f64().unwrap() < 0.0);
    assert_eq!(found["sources"], json!({ "client": 0, "server": 1_000 }));
}

#[test]
fn metrics_and_experiments_are_checked() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.plan_experiment(&admin);
    let call = format!("PUT {DEVELOPMENT}/experiments/other");
    let good = button_experiment(&json!(["bought"]));
    for (path, wrong) in [
        ("/feature", json!("unknown")),
        ("/shareBps", json!(0)),
        ("/identity", json!("email")),
        ("/metrics", json!(["unknown"])),
        ("/metrics", json!(["bought", "bought"])),
        ("/metrics", json!([])),
        ("/variants/0/weightBps", json!(4_999)),
        ("/variants/0/value", json!(true)),
        ("/hypothesis", json!("")),
    ] {
        let mut body = good.clone();
        *body.pointer_mut(path).unwrap() = wrong;
        assert_eq!(gate.refused(&admin, &call, body), "invalid", "{path}");
    }
    let named = call.replace("/other", "/a.b");
    assert_eq!(gate.refused(&admin, &named, good.clone()), "invalid");
    let tenant = format!("PUT {DEVELOPMENT}/tenants/acme/experiments/other");
    assert!(gate.ask(&admin, &tenant, good.clone()).0 >= 400);

    // A viewer sees results. Nobody but an author plans, and only who may define changes metrics.
    let viewer = gate.user(&admin, "vera", "viewer", "development");
    let list = gate.done(
        &viewer,
        &format!("GET {DEVELOPMENT}/experiments"),
        json!({}),
    );
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(gate.refused(&viewer, &call, good), "denied");
    let metric = "PUT /admin/projects/shop/metrics/bought";
    let body = json!({ "event": "x", "kind": "count", "goal": "up" });
    assert_eq!(gate.refused(&viewer, metric, body.clone()), "denied");
    assert_eq!(
        gate.refused(&admin, &metric.replace("bought", "a%20b"), body),
        "invalid"
    );
    let events = format!("POST {DEVELOPMENT}/events");
    assert_eq!(gate.refused(&viewer, &events, json!({})), "denied");
    let client = gate.key(&admin, "app-client", "development");
    let list = format!("GET {DEVELOPMENT}/experiments");
    assert_eq!(gate.refused(&client, &list, json!({})), "denied");
    let many: Vec<_> = (0..1_001).map(|_| json!({ "name": "x" })).collect();
    for wrong in [
        json!({ "events": many }),
        json!({ "events": [{ "name": "x", "value": "1" }] }),
        json!({ "events": [{ "name": "x", "value": 1e13 }] }),
        json!({ "events": [{ "name": "x", "agoMs": 90_000_000 }] }),
        json!({ "exposures": [{ "feature": "chat" }] }),
    ] {
        assert_eq!(gate.refused(&client, &events, wrong), "invalid");
    }
}

#[test]
fn people_are_kept_only_where_an_administrator_wants_it() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let server = gate.key(&admin, "app-server", "development");
    let send = format!("POST {DEVELOPMENT}/identities");
    let search = format!("POST {DEVELOPMENT}/identities/search");
    let forget = format!("POST {DEVELOPMENT}/identities/forget");
    let person = |id: &str| json!({ "id": id, "attributes": { "plan": "pro", "seats": 3 } });
    let people = |ids: &[&str]| {
        let all: Vec<_> = ids.iter().map(|id| person(id)).collect();
        json!({ "identities": all })
    };
    let ids = |body: Value| -> Vec<String> {
        let found = gate.done(&admin, &search, body);
        let all = found.as_array().unwrap().iter();
        all.map(|one| one["id"].as_str().unwrap().into()).collect()
    };
    // Nothing is kept before, and an application may send anyway.
    let kept = |count: u64| json!({ "kept": count });
    assert_eq!(gate.done(&server, &send, people(&["u1"])), kept(0));
    assert!(ids(json!({})).is_empty());

    let setting = "PUT /admin/projects/shop/environments/development/seen";
    gate.done(
        &admin,
        setting,
        json!({ "days": 30, "attributes": ["plan", "seats", "other"] }),
    );
    assert_eq!(gate.done(&server, &send, people(&["u1", "u2"])), kept(2));
    gate.wait(1);
    gate.done(
        &server,
        &send,
        json!({ "identities": [{ "id": "U1b", "tenantId": "acme" }] }),
    );
    assert_eq!(ids(json!({})), ["U1b", "u1", "u2"]);
    assert_eq!(ids(json!({ "find": "u1" })), ["U1b", "u1"]);
    assert_eq!(ids(json!({ "skip": 2 })), ["u2"]);
    let found = gate.done(&admin, &search, json!({}));
    assert_eq!(found[0]["tenantId"], "acme");

    // Who may do what. A key of a browser can neither send nor read, and that of a server only send.
    let client = gate.key(&admin, "app-client", "development");
    let viewer = gate.user(&admin, "vera", "viewer", "development");
    for caller in [&client, &viewer] {
        assert_eq!(gate.refused(caller, &send, people(&["x"])), "denied");
        assert_eq!(gate.refused(caller, &search, json!({})), "denied");
        assert_eq!(
            gate.refused(caller, &forget, json!({ "all": true })),
            "denied"
        );
    }
    assert_eq!(gate.refused(&server, &search, json!({})), "denied");
    assert_eq!(
        gate.refused(&server, &forget, json!({ "id": "u1" })),
        "denied"
    );
    let dev = gate.user(&admin, "dave", "developer", "development");
    assert_eq!(gate.refused(&dev, setting, json!({ "days": 1 })), "denied");
    assert_eq!(
        gate.refused(
            &admin,
            &setting.replace("development", "*"),
            json!({ "days": 1 })
        ),
        "not-found"
    );
    for wrong in [
        json!({}),
        json!({ "all": false }),
        json!({ "id": "u1", "all": true }),
    ] {
        assert_eq!(gate.refused(&dev, &forget, wrong), "invalid");
    }

    // The audit log says how many were forgotten, and not who.
    assert_eq!(
        gate.done(&dev, &forget, json!({ "id": "u1" }))["forgotten"],
        1
    );
    assert_eq!(
        gate.done(&dev, &forget, json!({ "id": "u1" }))["forgotten"],
        0
    );
    assert_eq!(ids(json!({})), ["U1b", "u2"]);
    let audit = gate.done(&admin, &format!("GET {DEVELOPMENT}/audit"), json!({}));
    let last = audit.as_array().unwrap().last().unwrap().clone();
    assert_eq!(
        (&last["action"], &last["count"]),
        (&json!("identities.forget"), &json!(1))
    );
    assert!(!audit.to_string().contains("u1"));
    gate.verified(&admin, DEVELOPMENT);

    // They go after the days, and at once when somebody switches it off.
    gate.done(&admin, setting, json!({ "days": 1 }));
    for _ in 0..2 {
        // A session ends when nobody uses it for half a day.
        gate.wait(10 * HOUR);
        gate.done(&admin, "GET /admin/overview", json!({}));
    }
    gate.done(&server, &send, people(&["u3"]));
    gate.wait(5 * HOUR);
    clean(&gate.server.database(), gate.now()).unwrap();
    assert_eq!(ids(json!({})), ["u3"]);
    gate.done(&admin, setting, json!({ "days": null }));
    gate.done(&admin, setting, json!({ "days": 30 }));
    assert!(ids(json!({})).is_empty());
}

#[test]
fn seen_people_of_a_tenant_are_hidden_from_those_without_a_role_there() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let setting = "PUT /admin/projects/shop/environments/development/seen";
    gate.done(&admin, setting, json!({ "days": 30 }));
    let server = gate.key(&admin, "app-server", "development");
    let all = json!([{ "id": "u" }, { "id": "a", "tenantId": "acme" }, { "id": "b", "tenantId": "beta" }]);
    let send = format!("POST {DEVELOPMENT}/identities");
    gate.done(&server, &send, json!({ "identities": all }));
    let search = format!("POST {DEVELOPMENT}/identities/search");
    let forget = format!("POST {DEVELOPMENT}/identities/forget");
    let ids = |caller: &Caller| -> Vec<String> {
        let found = gate.done(caller, &search, json!({}));
        let all = found.as_array().unwrap().iter();
        all.map(|one| one["id"].as_str().unwrap().into()).collect()
    };

    for tenant in ["acme", "beta"] {
        let body = json!({ "name": tenant });
        gate.done(&admin, "POST /admin/projects/shop/tenants", body);
    }
    let give = |name: &str, tenant: &str, role: &str| {
        let body = json!({
            "project": "shop", "environment": "development", "tenant": tenant, "role": role,
        });
        gate.done(&admin, &format!("POST /admin/users/{name}/roles"), body);
    };
    // The administrator of a tenant reaches no list, not even below the address of the tenant.
    let anna = gate.user(&admin, "anna", "viewer", "development");
    give("anna", "acme", "tenant-admin");
    for call in [&search, &forget] {
        let inside = call.replace("/identities", "/tenants/acme/identities");
        assert_eq!(gate.refused(&anna, call, json!({ "all": true })), "denied");
        assert_eq!(
            gate.refused(&anna, &inside, json!({ "all": true })),
            "not-found"
        );
    }

    let dave = gate.user(&admin, "dave", "developer", "development");
    assert_eq!(ids(&dave), ["u"]);
    let deleted = |body: Value| gate.done(&dave, &forget, body)["forgotten"].clone();
    assert_eq!(deleted(json!({ "id": "a" })), 0);
    give("dave", "acme", "developer");
    assert_eq!(ids(&dave), ["a", "u"]);
    assert_eq!(deleted(json!({ "all": true })), 2);
    assert_eq!(ids(&admin), ["b"]);
}

#[test]
fn only_wanted_attributes_of_people_are_kept() {
    let gate = Gate::new();
    let admin = gate.admin();
    let attributes =
        json!({ "plan": "string", "seats": "number", "tags": "string[]", "paid": "boolean" });
    let definitions =
        json!({ "schemaVersion": 1, "id": "default", "attributes": attributes, "features": {} });
    let now = gate.done(&admin, "GET /admin/projects/shop/definitions", json!({}));
    let body = json!({ "definitions": definitions, "digest": now["digest"] });
    gate.done(&admin, "PUT /admin/projects/shop/definitions", body);
    let server = gate.key(&admin, "app-server", "development");
    let setting = "PUT /admin/projects/shop/environments/development/seen";
    let send = format!("POST {DEVELOPMENT}/identities");
    let kept = || gate.done(&admin, &format!("{send}/search"), json!({}))[0]["attributes"].clone();
    gate.done(
        &admin,
        setting,
        json!({ "days": 30, "attributes": ["plan", "seats", "tags", "paid"] }),
    );
    let sent = json!({ "plan": "pro", "seats": "3", "tags": ["a"], "paid": true, "email": "a@example.com" });
    gate.done(
        &server,
        &send,
        json!({ "identities": [{ "id": "u1", "attributes": sent }] }),
    );
    assert_eq!(
        kept(),
        json!({ "plan": "pro", "tags": ["a"], "paid": true })
    );
    // One that is not wanted any more goes at once.
    gate.done(
        &admin,
        setting,
        json!({ "days": 30, "attributes": ["tags", "paid"] }),
    );
    assert_eq!(kept(), json!({ "tags": ["a"], "paid": true }));
}

#[test]
fn other_systems_send_members_with_a_key_that_can_do_nothing_else() {
    let gate = Gate::new();
    let admin = gate.admin();
    let sync = gate.key(&admin, "segment-sync", "development");
    let list = json!({ "identity": "subjectId" });
    let rule = json!({ "if": { "attribute": "tenantId", "op": "exists" } });
    let draft = gate.draft(
        &admin,
        DEVELOPMENT,
        json!({ "features": {}, "segments": { "beta": list, "rule": rule } }),
    );
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &draft, 0).0, 200);
    let at = format!("{DEVELOPMENT}/segments/beta");
    for call in [
        format!("GET {DEVELOPMENT}/config"),
        format!("GET {at}/members"),
        format!("POST {DEVELOPMENT}/lists"),
        format!("POST {DEVELOPMENT}/drafts"),
        format!("POST {PRODUCTION}/segments/beta/members"),
    ] {
        let body = json!({ "members": [], "add": [], "features": {} });
        assert_eq!(gate.refused(&sync, &call, body), "denied", "{call}");
    }
    for name in ["rule", "nope"] {
        let call = format!("POST {DEVELOPMENT}/segments/{name}/members");
        assert_eq!(
            gate.refused(&sync, &call, json!({ "add": ["u"] })),
            "not-found"
        );
    }
    let revisions = |gate: &Gate| {
        let list = gate.done(&admin, &format!("GET {DEVELOPMENT}/revisions"), json!({}));
        list.as_array().unwrap().len()
    };
    let expect = |gate: &Gate, members: Value| {
        gate.settle();
        assert_eq!(gate.members(&admin, DEVELOPMENT, "beta"), members);
    };

    // Amplitude repeats requests, which must change nothing.
    let entered = json!({ "in_cohort": true, "users": [{ "user_id": "u1" }, { "user_id": "u2" }] });
    for _ in 0..2 {
        gate.done(&sync, &format!("POST {at}/amplitude"), entered.clone());
    }
    assert_eq!(gate.members(&admin, DEVELOPMENT, "beta"), json!([]));
    expect(&gate, json!(["u1", "u2"]));
    assert_eq!(revisions(&gate), 2);
    let left = json!({ "in_cohort": false, "users": [{ "user_id": "u1" }] });
    gate.done(&sync, &format!("POST {at}/amplitude"), left);
    expect(&gate, json!(["u2"]));

    // Mixpanel sends the first list in pages, and its key as a password.
    let page = |action: &str, number: u64, id: &str| {
        json!({ "action": action, "parameters": {
            "page_info": { "total_pages": 2, "page_count": number },
            "members": [{ "mixpanel_distinct_id": id, "email": "x" }],
        } })
    };
    let secret = sync.key.clone().unwrap();
    let basic = Caller {
        cookie: String::new(),
        key: Some(format!("Basic {}", base64(&format!("mixpanel:{secret}")))),
    };
    for body in [
        page("members", 1, "m1"),
        page("members", 2, "m2"),
        page("add_members", 1, "m3"),
        page("remove_members", 1, "m1"),
    ] {
        let answer = gate.done(&basic, &format!("POST {at}/mixpanel"), body);
        assert_eq!(answer["status"], "success");
    }
    expect(&gate, json!(["m2", "m3"]));

    // Twilio Segment sends one event for each person, or a list of them.
    let events = json!([
        { "type": "track", "userId": "s1", "event": "Audience Entered" },
        { "type": "identify", "userId": "s2", "traits": { "beta": true } },
        { "type": "track", "userId": "m2", "event": "Audience Exited" },
    ]);
    gate.done(&sync, &format!("POST {at}/segment"), events);
    let one = json!({ "type": "identify", "userId": "m3", "traits": { "beta": false } });
    gate.done(&sync, &format!("POST {at}/segment"), one);
    expect(&gate, json!(["s1", "s2"]));
    for (system, body) in [
        ("amplitude", json!({ "users": [] })),
        ("amplitude", json!({ "in_cohort": true, "users": [{}] })),
        ("mixpanel", json!({ "action": "other" })),
        (
            "segment",
            json!({ "userId": "u", "traits": { "a": true, "b": false } }),
        ),
    ] {
        let call = format!("POST {at}/{system}");
        assert_eq!(gate.refused(&sync, &call, body), "invalid");
    }
    let other = gate.refused(&sync, &format!("POST {at}/other"), json!({}));
    assert_eq!(other, "not-found");
    let many: Vec<_> = (0..50_001)
        .map(|i| json!({ "user_id": i.to_string() }))
        .collect();
    let many = json!({ "in_cohort": true, "users": many });
    let call = format!("POST {at}/amplitude");
    assert_eq!(gate.refused(&sync, &call, many), "too-large");

    // Two systems can keep one list. What a revoked key sent before is not applied, also when
    // another key sends something after it.
    let second = gate.key(&admin, "segment-sync", "development");
    let people = |id: &str| json!({ "in_cohort": true, "users": [{ "user_id": id }] });
    gate.done(&sync, &call, people("a1"));
    gate.done(&second, &call, people("a2"));
    expect(&gate, json!(["a1", "a2", "s1", "s2"]));
    let last = |gate: &Gate| {
        let audit = gate.done(&admin, &format!("GET {DEVELOPMENT}/audit"), json!({}));
        let entries = audit.as_array().unwrap();
        entries[entries.len() - 2..].to_vec()
    };
    let both = &last(&gate)[1];
    let by = both["actor"].as_str().unwrap();
    let senders: Vec<_> = both["senders"].as_array().unwrap().iter().collect();
    assert_eq!(senders.len(), 2);
    let revoked = senders.iter().find(|one| **one != by).unwrap();
    let id = revoked.as_str().unwrap().trim_start_matches("key:");
    gate.done(&sync, &call, people("a3"));
    gate.done(&second, &call, people("a4"));
    gate.done(&admin, &format!("DELETE /admin/keys/{id}"), json!({}));
    expect(&gate, json!(["a1", "a2", "a4", "s1", "s2"]));
    let entries = last(&gate);
    assert_eq!(entries[0]["reason"], "denied");
    assert_eq!(entries[0]["actor"], **revoked);
    assert_eq!(entries[1]["actor"], by);
    gate.verified(&admin, DEVELOPMENT);
}

fn base64(text: &str) -> String {
    const DIGITS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for part in text.as_bytes().chunks(3) {
        let bits = (0..3).fold(0, |bits, i| {
            bits << 8 | u32::from(part.get(i).copied().unwrap_or(0))
        });
        for i in 0..4 {
            let digit = DIGITS[(bits >> (18 - 6 * i) & 63) as usize];
            out.push(if i <= part.len() { digit.into() } else { '=' });
        }
    }
    out
}

#[test]
fn a_list_has_a_limit_and_a_large_one_reaches_applications() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let ids = |count: usize| {
        (0..count)
            .map(|i| format!("user-{i:06}"))
            .collect::<Vec<_>>()
    };
    let lists = format!("POST {DEVELOPMENT}/lists");
    assert_eq!(
        gate.refused(&admin, &lists, json!({ "members": ids(50_001) })),
        "too-large"
    );
    for wrong in [
        json!({}),
        json!({ "members": [""] }),
        json!({ "members": [1] }),
    ] {
        assert_eq!(gate.refused(&admin, &lists, wrong), "invalid");
    }
    let list = gate.done(&admin, &lists, json!({ "members": ids(50_000) }));
    let mut segments = json!({});
    let mut members = json!({});
    for i in 0..11 {
        segments[format!("s{i}")] = json!({ "identity": "subjectId" });
        members[format!("s{i}")] = list.clone();
    }
    let all = json!({ "features": {}, "segments": segments, "members": members });
    let (_, answer) = gate.ask(&admin, &format!("POST {DEVELOPMENT}/drafts"), all);
    assert_eq!(answer["error"]["issues"][0]["code"], "limit");
    let draft = gate.draft(
        &admin,
        DEVELOPMENT,
        json!({ "features": in_segment("s0"), "segments": { "s0": segments["s0"] },
            "members": { "s0": list } }),
    );
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &draft, 0).0, 200);
    let config = gate.done(&admin, &format!("GET {DEVELOPMENT}/config"), json!({}));
    assert_eq!(
        config["segments"]["s0"]["members"]
            .as_array()
            .unwrap()
            .len(),
        50_000
    );
    let manifest = gate.done(&admin, &format!("GET {DEVELOPMENT}/manifest"), json!({}));
    let manifest = joinbud_gate::validate_manifest(&manifest).unwrap();
    joinbud_gate::parse_config(&manifest, &config.to_string()).unwrap();
}

#[test]
fn shared_segments_reach_every_environment_or_none() {
    let gate = Gate::new();
    let admin = gate.admin();
    let bob = gate.user(&admin, "bob", "reviewer", "");
    gate.define(&admin, json!({ "chat": flag() }));
    let setting = "PUT /admin/projects/shop/segments";
    assert_eq!(
        gate.refused(&bob, setting, json!({ "shared": true })),
        "denied"
    );
    gate.done(&admin, setting, json!({ "shared": true }));
    let shared = "/projects/shop/environments/*";
    // One review is needed at first, as in production.
    let publish = |gate: &Gate, place: &str, body: Value, expected: u64| {
        let draft = gate.draft(&admin, place, body);
        let id = draft["id"].as_str().unwrap();
        let approve = json!({ "digest": draft["digest"] });
        gate.done(&bob, &format!("POST {place}/drafts/{id}/approve"), approve);
        gate.publish(&admin, place, &draft, expected)
    };
    let list = json!({ "identity": "subjectId" });
    let first = json!({ "features": {}, "segments": { "beta": list } });
    let (_, answer) = gate.ask(&admin, &format!("POST {PRODUCTION}/drafts"), first.clone());
    assert_eq!(answer["error"]["issues"][0]["path"], "segments");
    let features = json!({ "features": in_segment("beta") });
    assert_eq!(
        gate.refused(&admin, &format!("POST {shared}/drafts"), features.clone()),
        "invalid"
    );
    assert_eq!(
        publish(&gate, PRODUCTION, json!({ "features": {} }), 0).0,
        200
    );
    let waiting = gate.draft(&admin, PRODUCTION, json!({ "features": {}, "base": 1 }));
    assert_eq!(publish(&gate, shared, first, 0).0, 200);
    // Where nothing was published, there is nothing to change yet.
    let newest =
        |gate: &Gate, place: &str| gate.ask(&admin, &format!("GET {place}/config"), json!({}));
    assert_eq!(newest(&gate, DEVELOPMENT).0, 404);
    assert_eq!(newest(&gate, PRODUCTION).1["revision"], 2);
    let id = waiting["id"].as_str().unwrap();
    gate.done(
        &bob,
        &format!("POST {PRODUCTION}/drafts/{id}/approve"),
        json!({ "digest": waiting["digest"] }),
    );
    assert_eq!(gate.publish(&admin, PRODUCTION, &waiting, 2).0, 200);
    assert_eq!(publish(&gate, PRODUCTION, features.clone(), 3).0, 200);
    let sync = gate.key(&admin, "segment-sync", "*");
    let members = |place: &str| format!("POST {place}/segments/beta/members");
    assert_eq!(
        gate.refused(&admin, &members(PRODUCTION), json!({ "add": ["u"] })),
        "not-found"
    );
    gate.done(&sync, &members(shared), json!({ "add": ["u1"] }));
    let draft = gate.draft(&admin, DEVELOPMENT, features);
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &draft, 0).0, 200);
    for place in [PRODUCTION, DEVELOPMENT] {
        let (_, config) = newest(&gate, place);
        assert_eq!(
            config["segments"]["beta"]["members"],
            json!(["u1"]),
            "{place}"
        );
        assert_eq!(gate.members(&admin, place, "beta"), json!(["u1"]));
    }
    // Both environments use the segment, so it stays in both.
    let before = [newest(&gate, PRODUCTION), newest(&gate, DEVELOPMENT)];
    let none = json!({ "features": {}, "segments": {} });
    let (status, answer) = publish(&gate, shared, none, 2);
    assert_eq!(status, 422);
    let places = answer["error"]["issues"].as_array().unwrap().iter();
    let places: Vec<_> = places.map(|issue| issue["environment"].clone()).collect();
    assert!(places.contains(&json!("production")) && places.contains(&json!("development")));
    assert_eq!(
        before,
        [newest(&gate, PRODUCTION), newest(&gate, DEVELOPMENT)]
    );
    gate.done(
        &admin,
        &format!("POST {PRODUCTION}/emergency"),
        json!({ "feature": "chat", "killed": true, "reason": "stop" }),
    );
    for place in [PRODUCTION, DEVELOPMENT, shared] {
        gate.verified(&bob, place);
    }
    assert_eq!(
        gate.refused(&admin, setting, json!({ "shared": false })),
        "in-use"
    );
    let overview = gate.done(&admin, "GET /admin/overview", json!({}));
    let project = &overview["projects"][0];
    assert_eq!(project["sharedSegments"]["approvals"], 1);

    // Shared segments need whatever the strictest environment does.
    let set = |name: &str, body: Value| {
        let call = format!("PUT /admin/projects/shop/environments/{name}");
        gate.done(&admin, &call, body);
    };
    set("*", json!({ "approvals": 0 }));
    let described = gate.draft(
        &admin,
        shared,
        json!({ "features": {}, "segments": { "beta": { "identity": "subjectId", "description": "x" } }, "base": 1 }),
    );
    let (_, answer) = gate.publish(&admin, shared, &described, 2);
    assert_eq!(answer["error"]["code"], "approval-required");
    set(
        "production",
        json!({ "approvals": 1, "reviewedMembers": true }),
    );
    let add = json!({ "add": ["u2"] });
    assert_eq!(
        gate.refused(&sync, &members(shared), add),
        "approval-required"
    );
    let overview = gate.done(&admin, "GET /admin/overview", json!({}));
    assert_eq!(
        overview["projects"][0]["sharedSegments"],
        json!({ "name": "*", "approvals": 1, "reviewedMembers": true })
    );
    assert_eq!(project["environments"].as_array().unwrap().len(), 2);
}

/// Another system that takes one request, answers it with a status, and returns it.
fn receive(listener: &TcpListener, status: u16) -> std::thread::JoinHandle<(String, Value)> {
    let taken = receive_text(listener, status, "");
    std::thread::spawn(move || {
        let (head, body) = taken.join().unwrap();
        (head.to_lowercase(), serde_json::from_str(&body).unwrap())
    })
}

fn receive_text(
    listener: &TcpListener,
    status: u16,
    answer: &'static str,
) -> std::thread::JoinHandle<(String, String)> {
    let listener = listener.try_clone().unwrap();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut reader = BufReader::new(stream);
        let (mut head, mut length) = (String::new(), 0);
        loop {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            if line.trim().is_empty() {
                break;
            }
            if let Some(size) = line.to_lowercase().strip_prefix("content-length: ") {
                length = size.trim().parse().unwrap();
            }
            head += &line;
        }
        let mut body = vec![0; length];
        reader.read_exact(&mut body).unwrap();
        let size = answer.len();
        let answer = format!(
            "HTTP/1.1 {status} X\r\ncontent-length: {size}\r\nconnection: close\r\n\r\n{answer}"
        );
        reader.get_mut().write_all(answer.as_bytes()).unwrap();
        (head, String::from_utf8(body).unwrap())
    })
}

const HOOKS: &str = "/admin/projects/shop/hooks";

impl Gate {
    /// Sends what is due.
    fn deliver(&self) {
        let now = || self.now.load(Ordering::Relaxed);
        deliver(&Web::default(), HERE, &now, &self.server).unwrap();
    }

    fn hook(&self, admin: &Caller, listener: &TcpListener, format: &str, events: Value) -> Value {
        let port = listener.local_addr().unwrap().port();
        let body = json!({
            "name": "Team", "url": format!("http://127.0.0.1:{port}/hidden"), "format": format,
            "events": events, "environments": ["development"],
        });
        self.done(admin, &format!("POST {HOOKS}"), body)
    }

    fn messages(&self, admin: &Caller) -> Value {
        self.done(admin, &format!("GET {HOOKS}"), json!({}))[0]["messages"].take()
    }

    fn kill(&self, by: &Caller, place: &str, killed: bool) {
        let body = json!({ "feature": "chat", "killed": killed, "reason": "Slow <now>" });
        self.done(by, &format!("POST {place}/emergency"), body);
    }
}

#[test]
fn others_are_told_what_happened_and_nothing_else() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let hook = gate.hook(&admin, &listener, "json", json!(["published"]));
    assert!(hook["secret"].as_str().unwrap().starts_with("whsec_"));
    let list = gate.done(&admin, &format!("GET {HOOKS}"), json!({}));
    assert_eq!(list[0]["host"], "127.0.0.1");
    assert!(!list.to_string().contains("hidden"), "the address is shown");
    assert!(!list.to_string().contains("secret"));
    let editor = gate.user(&admin, "eve", "organization-admin", "");
    for method in ["GET", "POST"] {
        let call = format!("{method} {HOOKS}");
        assert_eq!(gate.refused(&editor, &call, json!({})), "denied");
    }

    // What was refused, what nobody wants and other environments make no message.
    let rules = json!({ "chat": { "assign": true } });
    let draft = gate.draft(
        &admin,
        DEVELOPMENT,
        json!({ "features": rules, "title": "Chat" }),
    );
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &draft, 5).0, 409);
    gate.kill(&admin, PRODUCTION, true);
    gate.kill(&admin, DEVELOPMENT, true);
    assert_eq!(gate.messages(&admin), json!([]));
    assert_eq!(gate.publish(&admin, DEVELOPMENT, &draft, 1).0, 200);
    assert_eq!(gate.messages(&admin)[0]["tries"], 0);

    // One that fails is sent again later, with the same id.
    let first = receive(&listener, 500);
    gate.deliver();
    let (failed, _) = first.join().unwrap();
    assert_eq!(gate.messages(&admin)[0]["status"], 500);
    gate.deliver(); // too early, and nobody would answer
    gate.wait(10_000);
    let second = receive(&listener, 204);
    gate.deliver();
    let (head, body) = second.join().unwrap();
    let line = |head: &str, name: &str| {
        let mut lines = head.lines().filter_map(|line| line.split_once(": "));
        lines.find(|line| line.0 == name).unwrap().1.to_owned()
    };
    assert_eq!(line(&head, "webhook-id"), line(&failed, "webhook-id"));
    assert_eq!(
        line(&head, "webhook-timestamp"),
        (gate.now() / 1_000).to_string()
    );
    assert!(line(&head, "webhook-signature").starts_with("v1,"));
    assert_eq!(body["type"], "published");
    let data = &body["data"];
    assert_eq!(
        data["text"],
        "root published \u{201c}Chat\u{201d} in shop / development."
    );
    assert_eq!(data["url"], format!("{HERE}/p/shop/e/development/history"));
    assert_eq!(
        (&data["revision"], &data["reason"]),
        (&json!(2), &json!("go"))
    );
    let sent = gate.messages(&admin);
    assert_eq!(
        (&sent[0]["status"], &sent[0]["nextMs"]),
        (&json!(204), &Value::Null)
    );

    // Slack shows text, in which names are only names.
    let id = hook["id"].as_str().unwrap();
    let change = format!("PUT {HOOKS}/{id}");
    let slack = json!({
        "name": "Team", "format": "slack", "events": ["kill-switch"], "environments": [],
    });
    assert_eq!(gate.done(&admin, &change, slack.clone()), json!({}));
    gate.kill(&admin, PRODUCTION, false);
    let next = receive(&listener, 200);
    gate.deliver();
    let text = next.join().unwrap().1["text"].take();
    let page = format!("{HERE}/p/shop/e/production/features/chat");
    assert_eq!(
        text,
        format!(
            "root lifted the kill switch of chat in shop / production.\nSlow &lt;now&gt;\n\
             <{page}|Open in JoinBud Gate>"
        )
    );

    // A test is sent also while it is off, and after some days nobody tries any more.
    let mut off = slack;
    off["active"] = false.into();
    gate.done(&admin, &change, off);
    gate.kill(&admin, PRODUCTION, true);
    gate.done(&admin, &format!("POST {HOOKS}/{id}/test"), json!({}));
    drop(listener);
    for _ in 0..8 {
        gate.deliver();
        gate.wait(12 * HOUR);
    }
    let sent = gate.messages(&gate.enter_again());
    assert_eq!(
        (&sent[0]["event"], &sent[0]["tries"]),
        (&json!("test"), &json!(7))
    );
    assert!(sent[0]["error"].is_string() && sent[0]["nextMs"].is_null());
    assert!(
        !sent.to_string().contains("hidden"),
        "an error shows the address"
    );
}

#[test]
fn webhooks_are_checked() {
    let gate = Gate::new();
    let admin = gate.admin();
    let good = json!({
        "name": "Team", "url": "https://hooks.example.com/x", "format": "slack",
        "events": ["health"], "environments": [],
    });
    for (name, value, code) in [
        ("url", json!("ftp://example.com"), "invalid"),
        ("url", json!("https://user@example.com"), "invalid"),
        ("url", json!("/x"), "invalid"),
        ("format", json!("xml"), "invalid"),
        ("events", json!([]), "invalid"),
        ("events", json!(["nope"]), "invalid"),
        ("environments", json!(["nope"]), "not-found"),
        ("name", json!(""), "invalid"),
    ] {
        let mut body = good.clone();
        body[name] = value;
        assert_eq!(
            gate.refused(&admin, &format!("POST {HOOKS}"), body),
            code,
            "{name}"
        );
    }
    let id = gate.done(&admin, &format!("POST {HOOKS}"), good)["id"].take();
    let remove = format!("DELETE {HOOKS}/{}", id.as_str().unwrap());
    let elsewhere = remove.replace("shop", "other");
    gate.done(&admin, "POST /admin/projects", json!({ "name": "other" }));
    assert_eq!(gate.refused(&admin, &elsewhere, json!({})), "not-found");
    gate.done(&admin, &remove, json!({}));
    assert_eq!(
        gate.done(&admin, &format!("GET {HOOKS}"), json!({})),
        json!([])
    );
}

/// As Grafana documents it. Alertmanager sends the same fields that count here.
fn alert(status: &str, feature: &str) -> Value {
    json!({
        "receiver": "gate", "status": status, "orgId": 1, "version": "1", "groupKey": "{}:{}",
        "truncatedAlerts": 0, "groupLabels": {}, "commonLabels": {}, "commonAnnotations": {},
        "externalURL": "", "title": "[FIRING:2]", "state": "alerting", "message": "",
        "alerts": [
            {
                "status": status, "startsAt": "2026-10-12T09:51:03.157076+02:00",
                "endsAt": "0001-01-01T00:00:00Z", "fingerprint": "c6eadffa33fcdf37",
                "labels": { "alertname": "Errors", "feature": feature },
                "annotations": { "summary": "5 % of requests fail" }, "values": { "B": 5.0 },
                "generatorURL": "https://play.grafana.org/alerting/1afz29v7z/edit",
            },
            { "status": status, "labels": { "alertname": "Disk" }, "annotations": {}, "fingerprint": "f" },
        ],
    })
}

#[test]
fn monitoring_says_which_features_are_unhealthy() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag(), "search": flag() }));
    let monitor = gate.key(&admin, "monitor", "development");
    let at = format!("{DEVELOPMENT}/health");
    let post = format!("POST {at}");
    let state = || gate.done(&admin, &format!("GET {at}"), json!({}));
    for call in [format!("GET {at}"), format!("GET {DEVELOPMENT}/config")] {
        assert_eq!(gate.refused(&monitor, &call, json!({})), "denied");
    }
    let elsewhere = post.replace("development", "production");
    assert_eq!(
        gate.refused(&monitor, &elsewhere, alert("firing", "chat")),
        "denied"
    );
    let guard = format!("PUT {at}/guards/chat");
    assert_eq!(
        gate.refused(&monitor, &guard, json!({ "on": true })),
        "denied"
    );

    // Alerts about other things are left out. Several alerts are one change.
    assert_eq!(
        gate.done(&monitor, &post, alert("firing", "nope"))["used"],
        0
    );
    assert_eq!(
        gate.done(&monitor, &post, alert("firing", "chat"))["used"],
        1
    );
    gate.done(&monitor, &post, alert("firing", "chat"));
    let plain = json!({ "feature": "chat", "healthy": false, "source": "me", "reason": "Slow" });
    gate.done(&monitor, &post, plain.clone());
    let reasons = |state: &Value| -> Vec<Value> {
        let all = state["features"]["chat"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        all.iter().map(|one| one["reason"].clone()).collect()
    };
    let now = state();
    assert_eq!(reasons(&now), ["5 % of requests fail", "Slow"]);
    gate.done(&monitor, &post, alert("resolved", "chat"));
    assert_eq!(reasons(&state()), ["Slow"]);
    gate.done(
        &monitor,
        &post,
        json!({ "feature": "chat", "healthy": true }),
    );
    assert_eq!(state(), json!({ "features": {}, "guarded": [] }));
    let config = gate.done(&admin, &format!("GET {DEVELOPMENT}/audit"), json!({}));
    let actions = config.as_array().unwrap().iter().map(|one| &one["action"]);
    assert_eq!(actions.filter(|one| **one == "health.change").count(), 2);

    // Only a feature that somebody chose is switched off, and stays that way.
    gate.done(&admin, &guard, json!({ "on": true }));
    gate.done(
        &monitor,
        &post,
        json!({ "feature": "search", "healthy": false }),
    );
    gate.done(&monitor, &post, plain);
    gate.done(
        &monitor,
        &post,
        json!({ "feature": "chat", "healthy": true }),
    );
    let newest = gate.done(&admin, &format!("GET {DEVELOPMENT}/revisions"), json!({}))[0].take();
    assert_eq!(newest["kills"], json!({ "chat": {} }));
    assert_eq!(state()["guarded"], json!(["chat"]));

    // A kill switch that ends by itself is not enough.
    let until = json!({
        "feature": "chat", "killed": true, "reason": "Repair", "untilMs": gate.now() + HOUR,
    });
    gate.done(&admin, &format!("POST {DEVELOPMENT}/emergency"), until);
    let plain = json!({ "feature": "chat", "healthy": false });
    gate.done(&monitor, &post, plain);
    let newest = gate.done(&admin, &format!("GET {DEVELOPMENT}/revisions"), json!({}))[0].take();
    assert_eq!(newest["kills"], json!({ "chat": {} }));
    gate.verified(&admin, DEVELOPMENT);
    for body in [
        json!({ "feature": "chat" }),
        json!({ "alerts": [{ "status": "odd", "labels": { "feature": "chat" } }] }),
        json!({ "alerts": 1 }),
    ] {
        assert_eq!(gate.refused(&monitor, &post, body), "invalid");
    }
}

const RELEASES: &str = "/admin/projects/shop/releases";

impl Gate {
    /// The administrator again, after the session ended.
    fn enter_again(&self) -> Caller {
        let link = create_link(&self.server.database(), Some("root"), self.now()).unwrap();
        let code = link.split_once("#code=").unwrap().1;
        self.enter(
            "POST /link",
            json!({ "code": code, "password": password() }),
        )
    }

    fn pipeline(&self, admin: &Caller, steps: Value) {
        self.define(admin, json!({ "chat": flag(), "search": flag() }));
        let body = json!({ "identity": "subjectId", "steps": steps });
        self.done(admin, "PUT /admin/projects/shop/pipelines/usual", body);
    }

    fn release(&self, by: &Caller) -> Value {
        let body = json!({ "pipeline": "usual", "feature": "chat", "value": true });
        self.done(by, &format!("POST {RELEASES}"), body)
    }

    /// The newest release, after the server looked at it.
    fn looked(&self, by: &Caller) -> Value {
        pipelines::run(&mut self.server.database(), self.now()).unwrap();
        self.done(by, &format!("GET {RELEASES}"), json!({}))[0].take()
    }

    fn policy(&self, by: &Caller, place: &str) -> Value {
        let revisions = self.done(by, &format!("GET {place}/revisions"), json!({}));
        revisions[0]["content"]["chat"].clone()
    }

    fn publish_all(&self, by: &Caller, place: &str, features: Value) {
        let revisions = self.done(by, &format!("GET {place}/revisions"), json!({}));
        let draft = self.draft(by, place, json!({ "features": features }));
        let expected = revisions[0]["revision"].as_u64().unwrap_or_default();
        assert_eq!(self.publish(by, place, &draft, expected).0, 200);
    }
}

fn step(environment: &str, to: Value, hours: u64) -> Value {
    json!({ "environment": environment, "to": to, "hours": hours })
}

#[test]
fn a_release_goes_from_step_to_step_and_never_around_a_review() {
    let gate = Gate::new();
    let admin = gate.admin();
    let bob = gate.user(&admin, "bob", "organization-admin", "");
    let mut asked = step("development", json!("everyone"), 0);
    asked["person"] = true.into();
    gate.pipeline(
        &admin,
        json!([
            step("development", json!({ "shareBps": 1_000 }), 2),
            step("development", json!({ "shareBps": 5_000 }), 0),
            asked,
            step("production", json!("everyone"), 1),
        ]),
    );
    let single = json!({
        "id": "override-1", "if": { "attribute": "subjectId", "op": "eq", "value": "u1" }, "value": false,
    });
    let before = json!({ "chat": { "ruleAssignments": [single] } });
    gate.publish_all(&admin, DEVELOPMENT, before);

    let started = gate.release(&admin);
    assert_eq!(
        (&started["stage"], &started["step"]),
        (&json!("wait"), &json!(0))
    );
    let share = |policy: &Value| policy["ruleAssignments"][1]["rollout"]["percentageBps"].clone();
    let first = gate.policy(&admin, DEVELOPMENT);
    assert_eq!(
        (&first["ruleAssignments"][0], share(&first)),
        (&single, json!(1_000))
    );
    let body = json!({ "pipeline": "usual", "feature": "chat", "value": true });
    assert_eq!(
        gate.refused(&bob, &format!("POST {RELEASES}"), body),
        "conflict"
    );
    assert_eq!(gate.looked(&admin)["step"], 0);

    gate.wait(2 * HOUR);
    assert_eq!(gate.looked(&admin)["step"], 1);
    let second = gate.policy(&admin, DEVELOPMENT);
    assert_eq!(share(&second), 5_000);
    let key = |policy: &Value| policy["ruleAssignments"][1]["rollout"]["key"].clone();
    assert_eq!(key(&first), key(&second), "people stay in");
    gate.looked(&admin);
    let waits = gate.looked(&admin);
    assert_eq!(
        (&waits["stage"], &waits["step"]),
        (&json!("person"), &json!(2))
    );
    let all = json!({ "ruleAssignments": [single, { "id": "release", "value": true }] });
    assert_eq!(gate.policy(&admin, DEVELOPMENT), all);

    // Production needs a second person, and whoever started it is the author.
    let id = waits["id"].as_str().unwrap();
    let go = format!("POST {RELEASES}/{id}/continue");
    assert_eq!(gate.done(&bob, &go, json!({}))["stage"], "review");
    assert_eq!(gate.refused(&bob, &go, json!({})), "conflict");
    let open =
        |by: &Caller| gate.done(by, &format!("GET {PRODUCTION}/drafts"), json!({}))[0].take();
    let approve = |by: &Caller, draft: &Value| {
        let id = draft["id"].as_str().unwrap();
        let call = format!("POST {PRODUCTION}/drafts/{id}/approve");
        gate.ask(by, &call, json!({ "digest": draft["digest"] })).0
    };
    let draft = open(&admin);
    assert_eq!(draft["authors"], json!(["root"]));
    assert_eq!(approve(&admin, &draft), 403);
    assert_eq!(gate.looked(&admin)["stage"], "review");

    // Another feature changes meanwhile, so the request is written again and needs a new approval.
    assert_eq!(approve(&bob, &draft), 200);
    let other = json!({ "search": { "assign": true } });
    let segments =
        json!({ "team": { "if": { "attribute": "subjectId", "op": "eq", "value": "u1" } } });
    let times = json!([{ "days": [1], "from": "09:00", "to": "12:00" }]);
    let repeats = json!({ "search": { "zone": "UTC", "times": times } });
    let body = json!({ "features": other, "segments": segments, "repeats": repeats });
    let foreign = gate.draft(&admin, PRODUCTION, body);
    assert_eq!(approve(&bob, &foreign), 200);
    assert_eq!(gate.publish(&admin, PRODUCTION, &foreign, 0).0, 200);
    assert_eq!(gate.looked(&admin)["stage"], "review");
    let again = open(&admin);
    assert_eq!(
        (&again["id"], &again["approvals"]),
        (&draft["id"], &json!([]))
    );
    assert_eq!(approve(&bob, &again), 200);
    assert_eq!(gate.looked(&admin)["stage"], "wait");
    assert_eq!(gate.policy(&admin, PRODUCTION), json!({ "assign": true }));
    let newest = gate.done(&admin, &format!("GET {PRODUCTION}/revisions"), json!({}))[0].take();
    assert_eq!(newest["segments"], segments, "segments of others stay");
    assert_eq!(newest["repeats"], repeats, "times of others stay");
    gate.wait(HOUR);
    assert_eq!(gate.looked(&admin)["status"], "done");
    for place in [DEVELOPMENT, PRODUCTION] {
        gate.verified(&admin, place);
    }
}

#[test]
fn a_release_stops_when_something_is_not_as_expected() {
    let gate = Gate::new();
    let admin = gate.admin();
    let bob = gate.user(&admin, "bob", "organization-admin", "");
    gate.pipeline(
        &admin,
        json!([
            step("development", json!({ "shareBps": 1_000 }), 1),
            step("production", json!("everyone"), 0),
        ]),
    );
    let reset =
        |place: &str| gate.publish_all(&admin, place, json!({ "chat": { "assign": false } }));
    let stopped = |why: &str| {
        gate.wait(HOUR);
        let release = gate.looked(&admin);
        assert_eq!(
            (&release["status"], &release["why"]),
            (&json!("stopped"), &json!(why))
        );
    };
    reset(DEVELOPMENT);

    // What everybody got before stays for those whom the release has not reached.
    gate.release(&admin);
    let policy = gate.policy(&admin, DEVELOPMENT);
    assert_eq!(
        policy["ruleAssignments"][1],
        json!({ "id": "before-release", "value": false })
    );
    assert!(policy.get("assign").is_none());
    reset(DEVELOPMENT);
    stopped("changed");

    gate.release(&admin);
    let health = format!("POST {DEVELOPMENT}/health");
    gate.done(
        &admin,
        &health,
        json!({ "feature": "chat", "healthy": false }),
    );
    stopped("unhealthy");
    let start = format!("POST {RELEASES}");
    let body = json!({ "pipeline": "usual", "feature": "chat", "value": true });
    assert_eq!(gate.refused(&admin, &start, body.clone()), "unhealthy");
    gate.done(
        &admin,
        &health,
        json!({ "feature": "chat", "healthy": true }),
    );

    gate.release(&admin);
    gate.kill(&admin, DEVELOPMENT, true);
    stopped("killed");
    gate.kill(&admin, DEVELOPMENT, false);

    // What somebody else puts into its change request is not published in its name, even approved.
    gate.release(&admin);
    gate.wait(HOUR);
    assert_eq!(gate.looked(&admin)["stage"], "review");
    let draft = gate.done(&admin, &format!("GET {PRODUCTION}/drafts"), json!({}))[0].take();
    let at = format!("{PRODUCTION}/drafts/{}", draft["id"].as_str().unwrap());
    let mut features = draft["content"].clone();
    features["search"] = json!({ "assign": true });
    let body = json!({ "features": features, "digest": draft["digest"] });
    let edited = gate.done(&bob, &format!("PUT {at}"), body);
    let eve = gate.user(&admin, "eve", "organization-admin", "");
    let approval = json!({ "digest": edited["digest"] });
    gate.done(&eve, &format!("POST {at}/approve"), approval);
    stopped("changed");
    let revisions = gate.done(&admin, &format!("GET {PRODUCTION}/revisions"), json!({}));
    assert_eq!(revisions, json!([]));

    // A closed change request ends it, and an ended release leaves none open.
    let close = |by: &Caller| {
        let draft = gate.done(by, &format!("GET {PRODUCTION}/drafts"), json!({}))[0].take();
        let id = draft["id"].as_str().unwrap().to_owned();
        gate.done(
            by,
            &format!("POST {PRODUCTION}/drafts/{id}/archive"),
            json!({}),
        );
    };
    gate.release(&admin);
    gate.wait(HOUR);
    assert_eq!(gate.looked(&admin)["stage"], "review");
    close(&bob);
    stopped("closed");
    let id = gate.release(&bob)["id"].as_str().unwrap().to_owned();
    gate.wait(HOUR);
    assert_eq!(gate.looked(&admin)["stage"], "review");
    let answer = gate.done(
        &admin,
        &format!("POST {RELEASES}/{id}/stop"),
        json!({ "reason": "Not today" }),
    );
    assert_eq!(
        (&answer["why"], &answer["reason"]),
        (&json!("person"), &json!("Not today"))
    );
    let drafts = gate.done(&admin, &format!("GET {PRODUCTION}/drafts"), json!({}));
    assert_eq!(drafts, json!([]));

    // It ends with the rights of whoever started it.
    gate.release(&bob);
    gate.done(
        &admin,
        "PUT /admin/users/bob",
        json!({ "admin": false, "disabled": true }),
    );
    stopped("denied");
    for place in [DEVELOPMENT, PRODUCTION] {
        gate.verified(&admin, place);
    }
}

#[test]
fn releases_and_pipelines_are_checked() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.pipeline(
        &admin,
        json!([step("development", json!({ "segment": "nope" }), 0)]),
    );
    let start = format!("POST {RELEASES}");
    let body = |feature: &str, value: Value| json!({ "pipeline": "usual", "feature": feature, "value": value });
    // Nothing is left of a start that was refused.
    assert_eq!(
        gate.refused(&admin, &start, body("chat", json!(true))),
        "invalid"
    );
    assert_eq!(
        gate.done(&admin, &format!("GET {RELEASES}"), json!({})),
        json!([])
    );
    assert_eq!(
        gate.done(&admin, &format!("GET {DEVELOPMENT}/drafts"), json!({})),
        json!([])
    );
    gate.pipeline(&admin, json!([step("development", json!("everyone"), 0)]));
    assert_eq!(
        gate.refused(&admin, &start, body("chat", json!("text"))),
        "invalid"
    );
    assert_eq!(
        gate.refused(&admin, &start, body("nope", json!(true))),
        "not-found"
    );
    let viewer = gate.user(&admin, "vic", "viewer", "");
    assert_eq!(
        gate.refused(&viewer, &start, body("chat", json!(true))),
        "denied"
    );
    let save = "PUT /admin/projects/shop/pipelines/usual";
    assert_eq!(gate.refused(&viewer, save, json!({})), "denied");
    let stranger = gate.user(&admin, "sam", "viewer", "production");
    assert_eq!(
        gate.done(&stranger, &format!("GET {RELEASES}"), json!({})),
        json!([])
    );
    for steps in [
        json!([]),
        json!([step("development", json!({ "shareBps": 10_000 }), 0)]),
        json!([step(
            "development",
            json!({ "shareBps": 5, "segment": "a" }),
            0
        )]),
        json!([step("development", json!("nobody"), 0)]),
    ] {
        let body = json!({ "identity": "subjectId", "steps": steps });
        assert_eq!(gate.refused(&admin, save, body), "invalid");
    }
    let body = json!({ "identity": "subjectId", "steps": [step("*", json!("everyone"), 0)] });
    assert_eq!(gate.refused(&admin, save, body), "not-found");
}

const WAREHOUSE: &str = "/admin/projects/shop/environments/development/warehouse";
/// `testRSA2048` of RFC 9500, which is public so that tests can use it.
const TEST_KEY: &str = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCw+egZQ6eumJKq3hfKfED4dE/tL4 \
     FI5sjqont9ABVI+1GSqyi1bFBgsRjM0THllIdMbKmJtWwnKW8J+5OgNN8y6Xxv8JmM/Y5vQt2lis0fqXmG8UTz0VTWdl \
     AXXmhUs6lSADvAaIe4RVrCsZ97L3ZQTryY7JRVcbB4khUN3Gp0yg+801SXzoFTTa+UGIRLE66jH51aa5VXu99hnv1OiH \
     8tQrjdi8mH6uG/icq4XuIeNWMF32wHqIOOPvQcWV3M5D2vxJEj702Ku6k9OQXkAo17qRSEonWW4HtLbtmS8He1JNPc/n \
     3dVUm+fM6NoDXPoLP7j55G9zKyqGtGAWXAj1MTAgMBAAECggEAQRiLIM/b28LPH/51LcuqcjkGNS4mFdSdzoBZf88KBU \
     A77wD6BlGC9y3s+1lvSwzo/1lwuvB6iaUZ7MgWsvT/rFBprxsGv+979rzXnk6ByMWjp9kTDcPPutrl9tKI+a7j9v+S+u \
     D4GvWXvslq6fq5QCzV/kH3Bb69tHu3NtP+bFpR4OIHMql7XkbBy9sm10hUxrZgSu1GNzX/kHYEZVfK+Um/RIiVwgQywe \
     CcAU6nVmBDTxoPO+KUurxdUw5qECE/U7YDdfyEp1c/KvEhVYT1tL2m1Oj54Xp42X53uG2koYRkdTGKehClYQFO/6I6ge \
     xW6eQQne+Ms/eXIj99jQ1DUQKBgQDdEFcCOC8jKzaB9TeR4iYXx79OmsuB7Uja9taZXaPqtkKDmv8BLS6mKLkK8nn9Pm \
     98k82A8HLwH/JEOz7o8k7UaaeWE6Qb0kAg+S/REFm9HQ8wG1unqdNjfKjWXBqYFUF9jqtzSwtPOixmHZoagvOsc0xAUw \
     Zpq45HMEWljmVTnQKBgQDM8eW7kMjpeB6nW+vxC8JS4R6wI6AmDxiHVSpWhj9KZCHoxgC/Uj1ssbCtvdZb/uSoigN+PR \
     pBXlu5VkjaWgyia1T0pjlIUiw9X4m5SnLv/5UTTVlAzkV1jzCJgJCJVliO71dbPkvEw2jP6BPunCUsKwLg35HxqgGTjT \
     hoXWC6bwKBgAntVOrtmPhMVXtKhr9PV4ST3Lxr6R2hiTcEBKkIcnb0zlHYoQDthX3CsGSUdPPxXNJMVNsocRDlblywCG \
     gvkWiqgfMUWLdDHswcRJBv2ofKiUcQw3HpB2wdSfuuUSdpNPKteHeJ9C0PoLTJOYVdQhIJb3AoCk6ufIon2cjQdy5lAo \
     GBAIy2hXp71UZfgAR+m4e8ACcxhAWB4GJhOQEqW1BfCjOEfre4wyiZSa1IbztLPVOatdp2MCHLyCwbojSlZo3tCAG4Wf \
     ND8c6TBOb6orACytm3jN5c3CwftBccQkIWcKarD1DMShlOs20ckek1ugG5Wdhyi55kQms/w6dQbetSOainAoGACoHYph \
     gxSoA69hwGcR8sObJm/0FNU0dtHaUqQxiq/kuW8NoHFV+KUTTauI7inoFoB2/NeMp5GsY0Qqgc0Gk5J9gI4zXo2MvyEh \
     kHUJpXdZtPmhj6OnszN3nt3npFk4T4REra7P/slf1VKwz8tsf2kmJt3h7yaKQNL2e1yKo4f/c=";

fn test_pem() -> String {
    let lines: Vec<_> = TEST_KEY.as_bytes().chunks(64).collect();
    let lines = lines.join(&b'\n');
    let kind = "PRIVATE KEY";
    let text = String::from_utf8(lines).unwrap();
    format!("-----BEGIN {kind}-----\n{text}\n-----END {kind}-----\n")
}

impl Gate {
    /// Copies what is due to warehouses, with a receiver in place of the services.
    fn copy(&self, port: u16) {
        let here = format!("http://127.0.0.1:{port}");
        let services = warehouse::Services {
            google: here.clone(),
            snowflake: format!("{here}/{{}}"),
        };
        let now = || self.now.load(Ordering::Relaxed);
        warehouse::deliver(&Web::default(), &services, &now, &self.server).unwrap();
    }
}

fn rows(body: &str) -> Vec<Value> {
    let lines = body.lines();
    lines
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

#[test]
fn a_warehouse_gets_what_people_saw_and_did() {
    let gate = Gate::new();
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag() }));
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let events = format!("POST {DEVELOPMENT}/events");
    let sent = json!({
        "batch": "b1",
        "exposures": [{ "feature": "chat", "ruleId": "r", "value": true, "subjectId": "u1", "agoMs": 500 }],
        "events": [{ "name": "bought", "value": 9.5, "subjectId": "u1", "tenantId": "acme" }],
    });
    // Nothing is kept without a warehouse.
    gate.done(
        &admin,
        &events,
        json!({ "batch": "b0", "events": [{ "name": "early" }] }),
    );

    let settings = json!({
        "url": format!("http://127.0.0.1:{port}"), "database": "analytics",
        "table": "gate_events", "user": "gate",
    });
    let connection = json!({
        "kind": "clickhouse", "ids": "hashed", "settings": settings, "secret": "hush",
    });
    let save = format!("PUT {WAREHOUSE}");
    gate.done(&admin, &save, connection.clone());
    gate.done(&admin, &events, sent.clone());
    // The same request again adds nothing.
    gate.done(&admin, &events, sent);

    let read = || gate.done(&admin, &format!("GET {WAREHOUSE}"), json!({}))["warehouse"].clone();
    assert_eq!(read()["waiting"], 2);
    assert!(!read().to_string().contains("hush"));
    assert!(
        read()["table"]
            .as_str()
            .unwrap()
            .contains("CREATE TABLE analytics.gate_events (")
    );

    // A failure keeps the rows and is shown.
    let taken = receive_text(&listener, 404, "Table does not exist");
    gate.copy(port);
    taken.join().unwrap();
    assert_eq!(read()["waiting"], 2);
    assert_eq!(read()["error"], "status 404: Table does not exist");
    gate.wait(10_000);
    let taken = receive_text(&listener, 200, "");
    gate.copy(port);
    let (head, body) = taken.join().unwrap();
    assert!(
        head.starts_with("POST /?query=INSERT%20INTO%20analytics.gate_events%20(event_id%2Cat")
    );
    assert!(head.contains("x-clickhouse-user: gate"));
    assert!(head.contains("x-clickhouse-key: hush"));
    let all = rows(&body);
    assert_eq!(all.len(), 2);
    assert_eq!(all[0]["event"], "$exposure");
    assert_eq!(all[0]["variant"], "true");
    assert_eq!(all[1]["amount"], 9.5);
    assert_eq!(all[1]["tenant_id"], "acme");
    // SHA-256 of u1, as any warehouse calculates it.
    assert_eq!(
        all[0]["subject_id"],
        "bb82030dbc2bcaba32a90bf2e207a84a856fc5f033b77c480836ab6f77f40f19"
    );
    assert!(all[0]["at"].as_str().unwrap() < all[1]["at"].as_str().unwrap());
    assert!(all[0]["at"].as_str().unwrap().ends_with('Z'));
    let state = read();
    assert_eq!((&state["waiting"], &state["sent"]), (&json!(0), &json!(2)));
    assert_eq!(state["error"], Value::Null);

    // The secret stays with the place it was for.
    let mut moved = connection.clone();
    moved["secret"] = Value::Null;
    gate.done(&admin, &save, moved.clone());
    moved["settings"]["url"] = "https://elsewhere.example".into();
    assert_eq!(gate.refused(&admin, &save, moved), "secret-needed");
    let mut wrong = connection.clone();
    wrong["settings"]["table"] = "t (x) --".into();
    assert_eq!(gate.refused(&admin, &save, wrong), "invalid");

    let ann = gate.user(&admin, "ann", "organization-admin", "");
    for call in ["GET", "PUT", "DELETE"] {
        let call = format!("{call} {WAREHOUSE}");
        assert_eq!(gate.refused(&ann, &call, json!({})), "denied");
    }
    // Rows that wait are hashed as well, once somebody chooses it. What was sent decides nothing
    // about the shape of a row.
    let mut open = connection.clone();
    open["ids"] = "plain".into();
    gate.done(&admin, &save, open);
    let odd = json!({
        "batch": "b2",
        "exposures": [{ "feature": "chat", "ruleId": "r", "value": "x".repeat(20_000), "subjectId": "u1" }],
        "events": [{ "name": "bought", "feature": "chat", "ruleId": { "a": 1 }, "subjectId": "u1" }],
    });
    gate.done(&admin, &events, odd);
    gate.done(&admin, &save, connection);
    let taken = receive_text(&listener, 200, "");
    gate.copy(port);
    let all = rows(&taken.join().unwrap().1);
    assert_eq!(all[0]["variant"].as_str().unwrap().len(), 8_192);
    assert_eq!(
        (&all[1]["event"], &all[1]["rule"]),
        (&json!("bought"), &Value::Null)
    );
    for row in &all {
        assert!(row["subject_id"].as_str().unwrap().starts_with("bb82030d"));
    }

    gate.done(&admin, &format!("DELETE {WAREHOUSE}"), json!({}));
    assert_eq!(read(), Value::Null);
}

#[test]
fn warehouses_accept_what_the_key_signs() {
    let gate = Gate::new();
    let admin = gate.admin();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let save = |kind: &str, settings: Value, secret: String| {
        let body = json!({ "kind": kind, "ids": "plain", "settings": settings, "secret": secret });
        gate.done(&admin, &format!("PUT {WAREHOUSE}"), body);
        gate.done(&admin, &format!("POST {WAREHOUSE}/test"), json!({}));
    };
    let pem = test_pem();
    let der: Vec<u8> = {
        use rustls::pki_types::{PrivatePkcs8KeyDer, pem::PemObject};
        let der = PrivatePkcs8KeyDer::from_pem_slice(pem.as_bytes()).unwrap();
        der.secret_pkcs8_der().into()
    };
    let key = ring::rsa::KeyPair::from_pkcs8(&der).unwrap();
    // The claims of a token, after checking its signature.
    let claims = |head: &str| -> Value {
        let line = head
            .lines()
            .find(|line| line.starts_with("authorization: Bearer "));
        let token = line
            .unwrap()
            .trim_start_matches("authorization: Bearer ")
            .trim();
        let (message, signature) = token.rsplit_once('.').unwrap();
        ring::signature::UnparsedPublicKey::new(
            &ring::signature::RSA_PKCS1_2048_8192_SHA256,
            key.public().as_ref(),
        )
        .verify(message.as_bytes(), &unpadded(signature))
        .unwrap();
        serde_json::from_slice(&unpadded(message.split_once('.').unwrap().1)).unwrap()
    };

    let account = json!({
        "client_email": "gate@shop.iam.gserviceaccount.com", "private_key_id": "k1",
        "private_key": pem,
    });
    let place = json!({ "project": "shop-1", "dataset": "analytics", "table": "gate_events" });
    save("bigquery", place, account.to_string());
    let refused = r#"{"insertErrors":[{"index":0,"errors":[{"reason":"invalid"}]}]}"#;
    let taken = receive_text(&listener, 200, refused);
    gate.copy(port);
    taken.join().unwrap();
    let state = gate.done(&admin, &format!("GET {WAREHOUSE}"), json!({}))["warehouse"].clone();
    assert!(state["error"].as_str().unwrap().contains("refused a row"));
    gate.wait(10_000);
    let taken = receive_text(&listener, 200, "{}");
    gate.copy(port);
    let (head, body) = taken.join().unwrap();
    let path = "/bigquery/v2/projects/shop-1/datasets/analytics/tables/gate_events/insertAll";
    assert!(head.starts_with(&format!("POST {path} ")), "{head}");
    assert_eq!(claims(&head)["aud"], "https://bigquery.googleapis.com/");
    assert_eq!(claims(&head)["sub"], "gate@shop.iam.gserviceaccount.com");
    let body: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(body["rows"][0]["json"]["event"], "$test");
    assert_eq!(
        body["rows"][0]["insertId"],
        body["rows"][0]["json"]["event_id"]
    );

    let place = json!({
        "account": "ab12345.eu-central-1", "user": "gate", "role": "writer", "warehouse": "small",
        "database": "analytics", "schema": "public", "table": "gate_events",
    });
    save("snowflake", place, test_pem());
    let taken = receive_text(&listener, 200, "{}");
    gate.copy(port);
    let (head, body) = taken.join().unwrap();
    assert!(head.starts_with("POST /ab12345.eu-central-1/api/v2/statements?requestId="));
    assert!(head.contains("x-snowflake-authorization-token-type: KEYPAIR_JWT"));
    assert_eq!(claims(&head)["sub"], "AB12345.GATE");
    // As `openssl` calculates it for this key.
    assert_eq!(
        claims(&head)["iss"],
        "AB12345.GATE.SHA256:j7a61nHP5pg5PEUzV9phtW11erjA8/uch/KEnmMTGHg="
    );
    let body: Value = serde_json::from_str(&body).unwrap();
    assert!(
        body["statement"]
            .as_str()
            .unwrap()
            .starts_with("INSERT INTO gate_events (event_id, at")
    );
    let bound = body["bindings"]["1"]["value"].as_str().unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(bound).unwrap()[0]["event"],
        "$test"
    );

    let wrong = json!({
        "kind": "bigquery", "ids": "plain", "secret": "{}",
        "settings": { "project": "p", "dataset": "d", "table": "t" },
    });
    let code = gate.refused(&admin, &format!("PUT {WAREHOUSE}"), wrong);
    assert_eq!(code, "invalid-key");
}

/// Bytes from the text of a token.
fn unpadded(text: &str) -> Vec<u8> {
    let digits = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let (mut bits, mut size, mut all) = (0_u32, 0, Vec::new());
    for byte in text.bytes() {
        let digit = digits.iter().position(|one| *one == byte).unwrap();
        bits = bits << 6 | digit as u32;
        size += 6;
        if size >= 8 {
            size -= 8;
            all.push((bits >> size) as u8);
        }
    }
    all
}

#[test]
fn a_feature_comes_and_goes_at_repeating_times() {
    let gate = Gate::new();
    let (hour, day) = (HOUR, 24 * HOUR);
    // Three hours a day in UTC, from one hour before now.
    gate.wait(day - gate.now() % day + 10 * hour);
    let start = gate.now() - hour;
    let admin = gate.admin();
    gate.define(&admin, json!({ "chat": flag(), "banner": flag() }));
    let drafts = format!("POST {DEVELOPMENT}/drafts");
    let config = format!("GET {DEVELOPMENT}/config");
    let times = json!([{ "days": [1, 2, 3, 4, 5, 6, 7], "from": "09:00", "to": "12:00" }]);
    let repeats = json!({ "chat": { "zone": "UTC", "times": times } });
    let features = json!({ "chat": { "assign": true }, "banner": { "assign": true } });
    let body = json!({ "features": features, "repeats": repeats });

    let mut wrong = body.clone();
    wrong["repeats"]["chat"]["zone"] = "Mars/Base".into();
    assert_eq!(gate.refused(&admin, &drafts, wrong), "invalid");
    let mut wrong = body.clone();
    wrong["repeats"]["other"] = wrong["repeats"]["chat"].clone();
    assert_eq!(gate.refused(&admin, &drafts, wrong), "invalid");

    let draft = gate.done(&admin, &drafts, body);
    let path =
        |id: &Value, end: &str| format!("POST {DEVELOPMENT}/drafts/{}/{end}", id.as_str().unwrap());
    let checked = path(&draft["id"], "validate");
    let checked = gate.done(&admin, &checked, json!({}));
    assert_eq!(checked["repeatChanges"][0]["feature"], "chat");
    let publish = |draft: &Value, expected: u64| {
        let body = json!({ "expectedRevision": expected, "reason": "r" });
        gate.done(&admin, &path(&draft["id"], "publish"), body)
    };
    let done = publish(&draft, 0);
    // The content is what people reviewed, and only the configuration has the window.
    assert_eq!(
        done["revision"]["content"]["chat"],
        json!({ "assign": true })
    );
    let window = |config: &Value| {
        let window = &config["features"]["chat"]["window"];
        (window["startMs"].as_u64(), window["endMs"].as_u64())
    };
    let now_open = gate.done(&admin, &config, json!({}));
    assert_eq!(window(&now_open), (Some(start), Some(start + 3 * hour)));
    assert_eq!(now_open["features"]["banner"], json!({ "assign": true }));

    // Another change request stays up to date while the server goes on to the next window.
    let other = json!({ "features": { "chat": { "assign": true } } });
    let other = gate.done(&admin, &drafts, other);
    assert_eq!(other["repeats"], draft["repeats"]);
    // Somebody who does something is not signed out.
    let later = |time: u64| {
        for _ in 0..time.div_ceil(6 * hour) {
            gate.wait(6 * hour);
            gate.done(&admin, &config, json!({}));
        }
    };
    let run = || repeats::run(&mut gate.server.database(), gate.now()).unwrap();
    run();
    assert_eq!(gate.done(&admin, &config, json!({}))["revision"], 1);
    gate.wait(2 * hour);
    run();
    run();
    let next = gate.done(&admin, &config, json!({}));
    assert_eq!(next["revision"], 2);
    assert_eq!(
        window(&next),
        (Some(start + day), Some(start + day + 3 * hour))
    );
    publish(&other, 2);

    // A kill switch and a rollback keep the times.
    let kill = json!({ "feature": "banner", "killed": true, "reason": "r" });
    gate.done(&admin, &format!("POST {DEVELOPMENT}/emergency"), kill);
    let back = json!({ "to": 1, "expectedRevision": 4, "reason": "r" });
    gate.done(&admin, &format!("POST {DEVELOPMENT}/rollback"), back);
    let after = gate.done(&admin, &config, json!({}));
    assert_eq!(window(&after), window(&next));
    let sound = gate.done(
        &admin,
        &format!("GET {DEVELOPMENT}/audit/verification"),
        json!({}),
    );
    assert_eq!(sound["ok"], true);

    // The calendar has what somebody may see.
    let bea = gate.user(&admin, "bea", "viewer", "production");
    let calendar = |who: &Caller, days: u64| {
        let until = start + days * day;
        let call = format!("GET /admin/projects/shop/calendar?since={start}&until={until}");
        gate.done(who, &call, json!({}))["entries"].clone()
    };
    // The first time is over, so six of seven days are left.
    let entries = calendar(&admin, 7);
    assert_eq!(entries.as_array().unwrap().len(), 6);
    assert_eq!(
        entries[0],
        json!({
            "kind": "repeat", "environment": "development", "feature": "chat",
            "atMs": start + day, "endMs": start + day + 3 * hour,
        })
    );
    assert_eq!(calendar(&bea, 7), json!([]));

    // With an end for the whole feature, the last window is cut and nothing comes after it.
    let content = json!({
        "chat": { "assign": true, "window": { "endMs": start + day + hour } },
    });
    let last = gate.done(&admin, &drafts, json!({ "features": content }));
    publish(&last, 5);
    let cut = gate.done(&admin, &config, json!({}));
    assert_eq!(window(&cut), (Some(start + day), Some(start + day + hour)));
    later(day);
    run();
    let off = gate.done(&admin, &config, json!({}));
    assert_eq!(off["features"]["chat"]["window"]["startMs"], Value::Null);
    let revision = off["revision"].clone();
    later(day);
    run();
    assert_eq!(gate.done(&admin, &config, json!({}))["revision"], revision);

    // Without the times, the feature is there all the time.
    let none = json!({ "features": features, "repeats": {} });
    let none = gate.done(&admin, &drafts, none);
    let stale = json!({ "features": features });
    let mut stale = gate.done(&admin, &drafts, stale);
    publish(&none, revision.as_u64().unwrap());
    // Bringing it up to date must say which times are wanted, or it would bring the old ones back.
    let update = format!("PUT {DEVELOPMENT}/drafts/{}", stale["id"].as_str().unwrap());
    let mut body = json!({ "features": features, "digest": stale["digest"].take() });
    assert_eq!(gate.refused(&admin, &update, body.clone()), "conflict");
    body["repeats"] = json!({});
    let stale = gate.done(&admin, &update, body.clone());

    // The same for segments.
    let segments =
        json!({ "team": { "if": { "attribute": "subjectId", "op": "eq", "value": "u1" } } });
    let newer = json!({ "features": features, "segments": segments });
    let newer = gate.done(&admin, &drafts, newer);
    publish(&newer, revision.as_u64().unwrap() + 1);
    body["digest"] = stale["digest"].clone();
    assert_eq!(gate.refused(&admin, &update, body.clone()), "conflict");
    body["segments"] = segments;
    gate.done(&admin, &update, body);
    let free = gate.done(&admin, &config, json!({}));
    assert_eq!(free["features"]["chat"], json!({ "assign": true }));

    let ask = json!({ "zone": "UTC", "times": times });
    let next = gate.done(&admin, "POST /admin/repeats", ask);
    assert_eq!(next.as_array().unwrap().len(), 5);
    let ask = json!({ "zone": "Nowhere", "times": [] });
    let code = gate.refused(&admin, "POST /admin/repeats", ask);
    assert_eq!(code, "unknown-zone");
}
