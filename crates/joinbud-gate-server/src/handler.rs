//! The HTTP interface of `packages/gate/server/src/handler.ts`, without a server: one request in,
//! one reply out. `usage`, `lists`, `segments`, `identities`,
//! `experiments`, `events` and `health` are only here.
use crate::control::{Control, hash_of, problems};
use crate::segments::expanded;
use crate::store::{Failure, Scope, refuse};
use joinbud_gate::parse_json;
use rusqlite::Connection;
use serde_json::{Value, json};

/// A request as the interface sees it.
#[derive(Clone, Copy, Default)]
pub struct Request<'a> {
    /// Authenticated caller, if any.
    pub by: Option<&'a str>,
    /// Clock in Unix milliseconds.
    pub now: u64,
    /// Identifier for a draft, in case the request creates one.
    pub new_id: &'a str,
    pub method: &'a str,
    /// Path from `/projects`, still encoded, without the query.
    pub path: &'a str,
    pub query: &'a str,
    pub content_type: Option<&'a str>,
    pub if_none_match: Option<&'a str>,
    pub body: &'a [u8],
}

/// Status, body and entity tag of an answer.
#[derive(Debug, Default, PartialEq)]
pub struct Reply {
    pub status: u16,
    pub etag: Option<String>,
    pub body: Option<Value>,
}

impl Reply {
    pub fn ok(body: Value) -> Self {
        Self {
            status: 200,
            body: Some(body),
            etag: None,
        }
    }
}

/// Turns a refusal into an answer. Failures of the server go to its log.
pub fn answer(failure: Failure) -> Reply {
    let (code, issues) = match failure {
        Failure::Refused(code, issues) => (code, issues),
        Failure::Broken(message) => {
            eprintln!("error: {message}");
            ("internal", Vec::new())
        }
    };
    let status = match code {
        "invalid-path" | "invalid-json" => 400,
        "unauthenticated" | "wrong-password" => 401,
        "denied" | "own-draft" | "wrong-origin" => 403,
        "not-found" => 404,
        "conflict" | "approval-required" | "limit" | "in-use" | "exists" | "last-admin"
        | "unhealthy" | "killed" | "changed" | "closed" => 409,
        "timeout" => 408,
        "too-large" => 413,
        "unsupported-media-type" => 415,
        "invalid" | "weak-password" | "invalid-link" => 422,
        "too-many-attempts" => 429,
        _ => 500,
    };
    let mut error = json!({ "code": code });
    if !issues.is_empty() {
        // Each path can repeat long names of the request.
        let brief = issues.into_iter().map(|mut issue| {
            let path = issue["path"].as_str().unwrap_or_default();
            if path.len() > 512 {
                issue["path"] = path.chars().take(512).collect::<String>().into();
            }
            issue
        });
        error["issues"] = brief.collect();
    }
    Reply {
        status,
        etag: None,
        body: Some(json!({ "error": error })),
    }
}

/// Decodes one path segment, or a part of a query.
pub fn decode(text: &str) -> Result<String, Failure> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let Some((&byte, tail)) = rest.split_first() {
        rest = tail;
        if byte != b'%' {
            bytes.push(byte);
            continue;
        }
        let digits = tail.get(..2).and_then(|pair| {
            let digit = |byte: u8| char::from(byte).to_digit(16);
            Some(digit(pair[0])? * 16 + digit(pair[1])?)
        });
        let Some(value) = digits else {
            return refuse("invalid-path");
        };
        bytes.push(value as u8);
        rest = &tail[2..];
    }
    String::from_utf8(bytes).or_else(|_| refuse("invalid-path"))
}

/// Reads a body, which must be a JSON object.
pub fn read_body(request: &Request<'_>) -> Result<Value, Failure> {
    let body = read_json(request)?;
    if body.is_object() {
        Ok(body)
    } else {
        refuse("invalid-json")
    }
}

fn read_json(request: &Request<'_>) -> Result<Value, Failure> {
    // Browsers cannot send this type to another origin without asking first.
    let kind = request
        .content_type
        .and_then(|kind| kind.split(';').next())
        .unwrap_or_default();
    if !kind.trim().eq_ignore_ascii_case("application/json") {
        return refuse("unsupported-media-type");
    }
    let Ok(text) = str::from_utf8(request.body) else {
        return refuse("invalid-json");
    };
    parse_json(text).map_err(|error| Failure::Refused("invalid-json", problems(error)))
}

/// A number from a URL. Anything else becomes null, which no check accepts.
fn numeric(text: &str) -> Value {
    match text.parse::<f64>() {
        Ok(number) if number.fract() == 0.0 && (0.0..9.1e15).contains(&number) => {
            (number as u64).into()
        }
        _ => Value::Null,
    }
}

/// Answers one request. Run it in a transaction, and commit that only after a success.
pub fn handle(db: &Connection, request: &Request<'_>) -> Result<Reply, Failure> {
    let Some(by) = request.by else {
        return refuse("unauthenticated");
    };
    let Some(path) = request.path.strip_prefix('/') else {
        return refuse("not-found");
    };
    // Split before decoding, so that an encoded slash stays inside its segment.
    let parts = path.split('/').map(decode).collect::<Result<Vec<_>, _>>()?;
    let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
    let ["projects", project, "environments", environment, rest @ ..] = &parts[..] else {
        return refuse("not-found");
    };
    let (tenant, rest) = match rest {
        ["tenants"] => (Some(String::new()), &rest[1..]),
        ["tenants", tenant, rest @ ..] => (Some((*tenant).to_owned()), rest),
        _ => (None, rest),
    };
    let scope = &Scope {
        project: (*project).into(),
        environment: (*environment).into(),
        tenant,
    };
    let control = Control {
        db,
        by,
        now: request.now,
    };
    let query = |name: &str| {
        let mut pairs = request
            .query
            .split('&')
            .map(|pair| pair.split_once('=').unwrap_or((pair, "")));
        pairs
            .find(|pair| pair.0 == name)
            .map(|pair| numeric(pair.1))
    };
    let result = match (request.method, rest) {
        ("GET", ["manifest"]) => control.manifest(scope),
        ("GET", ["config"]) => {
            let mut revision = control.revision(scope, None)?;
            let config = revision["config"].take();
            let reply = revalidate(request, format!("\"{}\"", config["revision"]), config);
            // The members of segments can be large, so they are read only when they are sent.
            let Some(config) = &reply.body else {
                return Ok(reply);
            };
            let body = Some(expanded(db, scope, config, &revision["members"])?);
            return Ok(Reply { body, ..reply });
        }
        ("GET", ["client-config"]) => {
            // What clients see also depends on the definitions, so the revision is not enough.
            let config = control.client(scope)?;
            return Ok(revalidate(
                request,
                format!("\"{}\"", hash_of(&config)),
                config,
            ));
        }
        ("GET", ["revisions"]) => control.revisions(scope, query("before").as_ref()),
        ("GET", ["revisions", number]) => control.revision(scope, Some(&numeric(number))),
        ("GET", ["audit"]) => control.audit(scope, query("after").as_ref()),
        ("GET", ["audit", "verification"]) => control.verify_audit(scope),
        ("GET", ["propagation"]) => control.propagation(scope, query("periodMs").as_ref()),
        ("GET", ["drafts"]) => control.drafts(scope),
        ("GET", ["closed-drafts"]) => control.closed_drafts(scope, query("before").as_ref()),
        ("GET", ["drafts", id]) => control.draft(scope, id),
        ("POST", ["drafts"]) => control.create_draft(scope, request.new_id, &read_body(request)?),
        ("PUT", ["drafts", id]) => control.update_draft(scope, id, &read_body(request)?),
        ("POST", ["drafts", id, action]) => {
            let body = || read_body(request);
            match *action {
                "validate" => body().and_then(|_| control.validate(scope, id)),
                "archive" => body().and_then(|_| control.archive_draft(scope, id)),
                "simulate" => control.simulate(scope, id, &body()?),
                "approve" => control.approve(scope, id, &body()?),
                "publish" => control.publish(scope, id, &body()?),
                "schedule" => control.schedule(scope, id, &body()?),
                _ => refuse("not-found"),
            }
        }
        ("POST", ["rollback"]) => control.rollback(scope, &read_body(request)?),
        ("POST", ["emergency"]) => control.emergency(scope, &read_body(request)?),
        ("POST", ["reports"]) => {
            control.report(scope, &read_body(request)?)?;
            return Ok(Reply {
                status: 204,
                ..Reply::default()
            });
        }
        ("POST", ["lists"]) => control.upload(scope, &read_body(request)?),
        ("GET", ["drafts", id, "members", name]) => control.draft_members(scope, id, name),
        ("GET", ["segments", name, "members"]) => control.members(scope, name),
        ("POST", ["segments", name, "members"]) => {
            control.change_members(scope, name, &read_body(request)?)
        }
        ("POST", ["segments", name, system]) => {
            // Twilio Segment sends several events as a list.
            let body = match read_json(request)? {
                Value::Array(events) => json!({ "batch": events }),
                body => body,
            };
            control.receive_members(scope, name, system, &body)
        }
        ("GET", ["experiments"]) => control.experiments(scope),
        ("GET", ["experiments", name]) => {
            control.experiment(scope, name, request.query == "source=server")
        }
        ("PUT", ["experiments", name]) => {
            control.save_experiment(scope, name, &read_body(request)?)
        }
        ("DELETE", ["experiments", name]) => control.remove_experiment(scope, name),
        ("POST", ["events"]) => control.measured(scope, &read_body(request)?),
        ("GET", ["health"]) => control.health(scope),
        ("POST", ["health"]) => control.report_health(scope, &read_body(request)?),
        ("PUT", ["health", "guards", feature]) => {
            control.guard(scope, feature, &read_body(request)?)
        }
        ("POST", ["identities"]) => control.identify(scope, &read_body(request)?),
        ("POST", ["identities", "search"]) => control.identities(scope, &read_body(request)?),
        ("POST", ["identities", "forget"]) => control.forget(scope, &read_body(request)?),
        ("GET", ["usage"]) => control.usage(scope, query("days").as_ref()),
        ("POST", ["usage"]) => {
            control.use_features(scope, &read_body(request)?)?;
            return Ok(Reply {
                status: 204,
                ..Reply::default()
            });
        }
        _ => refuse("not-found"),
    };
    result.map(Reply::ok)
}

fn revalidate(request: &Request<'_>, etag: String, body: Value) -> Reply {
    let mut known = request.if_none_match.unwrap_or_default().split(',');
    let same = known.any(|tag| tag.trim().trim_start_matches("W/") == etag);
    Reply {
        status: if same { 304 } else { 200 },
        body: (!same).then_some(body),
        etag: Some(etag),
    }
}
