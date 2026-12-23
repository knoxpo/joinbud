//! Webhooks: tells other systems what happened. A message is written in the transaction that made
//! it, so nothing is told that did not happen, and sent after that until it arrives or is given up.
use crate::accounts::secret;
use crate::control::{Control, Outcome, check_text};
use crate::http::Server;
use crate::store::{Scope, json as stored, refuse};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use std::time::Duration;
use ureq::Agent;
use ureq::tls::{RootCerts, TlsConfig};

/// What somebody can be told about.
pub const EVENTS: [&str; 9] = [
    "change-request.waiting",
    "change-request.approved",
    "change-request.planned",
    "published",
    "publish.failed",
    "kill-switch",
    "members.failed",
    "health",
    "release",
];
/// Milliseconds until the next try, after each one that failed. After the last one it is given up.
pub(crate) const WAITS: [u64; 6] = [10_000, 60_000, 600_000, 3_600_000, 14_400_000, 43_200_000];
/// Longest time for one request, and how long nobody else sends the same message.
const TIMEOUT: Duration = Duration::from_secs(10);
pub(crate) const LEASE: u64 = 60_000;
/// Messages kept for each webhook, sent or not.
const KEPT: i64 = 1_000;
/// Messages sent at the same time.
const TOGETHER: usize = 16;

fn hmac(key: &[u8], message: &[u8]) -> [u8; 32] {
    let mut block = [0; 64];
    if key.len() > block.len() {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let inner = Sha256::new()
        .chain_update(block.map(|byte| byte ^ 0x36))
        .chain_update(message)
        .finalize();
    Sha256::new()
        .chain_update(block.map(|byte| byte ^ 0x5c))
        .chain_update(inner)
        .finalize()
        .into()
}

/// Bytes as text with the digits from 0 to f.
pub(crate) fn hex_of(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(crate) fn base64(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let parts = bytes.chunks(3).flat_map(|part| {
        let bits = part
            .iter()
            .fold(0, |bits, byte| bits << 8 | u32::from(*byte))
            << (8 * (3 - part.len()));
        (0..4).map(move |i| {
            if i > part.len() {
                '='
            } else {
                char::from(DIGITS[(bits >> (18 - 6 * i) & 63) as usize])
            }
        })
    });
    parts.collect()
}

/// The signature of <https://www.standardwebhooks.com>, for which there are libraries.
fn signature(secret: &[u8], id: &str, seconds: u64, body: &str) -> String {
    let message = format!("{id}.{seconds}.{body}");
    format!("v1,{}", base64(&hmac(secret, message.as_bytes())))
}

/// An address that a message can go to. Whoever may set one administers the server, so it may be
/// inside of the network.
pub(crate) fn check_url(url: &str) -> Outcome<&str> {
    let parsed: Option<ureq::http::Uri> = url.parse().ok();
    let sound = parsed.is_some_and(|url| {
        matches!(url.scheme_str(), Some("http" | "https"))
            && url.host().is_some_and(|host| !host.is_empty())
            && url
                .authority()
                .is_some_and(|all| !all.as_str().contains('@'))
    });
    if sound && url.len() <= 2_048 {
        Ok(url)
    } else {
        refuse("invalid")
    }
}

pub(crate) fn host_of(url: &str) -> String {
    let parsed: Option<ureq::http::Uri> = url.parse().ok();
    parsed
        .and_then(|url| url.host().map(Into::into))
        .unwrap_or_default()
}

/// Webhooks of a project with their last messages. Addresses often contain a secret, so only the
/// host is shown.
pub fn list(db: &Connection, project: &str) -> Outcome {
    let mut statement = db.prepare_cached(
        "SELECT id, name, url, format, events, environments, active FROM hooks
         WHERE project = ?1 ORDER BY name, id",
    )?;
    let rows = statement.query_map([project], |row| {
        let text = |at: usize| row.get::<_, String>(at);
        Ok((
            [text(0)?, text(1)?, text(2)?, text(3)?, text(4)?, text(5)?],
            row.get::<_, bool>(6)?,
        ))
    })?;
    let mut sent = db.prepare_cached(
        "SELECT event, at_ms, tries, next_ms, status, error FROM deliveries
         WHERE hook = ?1 ORDER BY id DESC LIMIT 10",
    )?;
    let mut all = Vec::new();
    for row in rows {
        let ([id, name, url, format, events, environments], active) = row?;
        let messages = sent.query_map([&id], |row| {
            Ok(json!({
                "event": row.get::<_, String>(0)?,
                "atMs": row.get::<_, i64>(1)?,
                "tries": row.get::<_, i64>(2)?,
                "nextMs": row.get::<_, Option<i64>>(3)?,
                "status": row.get::<_, Option<i64>>(4)?,
                "error": row.get::<_, Option<String>>(5)?,
            }))
        })?;
        all.push(json!({
            "id": id,
            "name": name,
            "host": host_of(&url),
            "format": format,
            "events": stored(&events)?,
            "environments": stored(&environments)?,
            "active": active,
            "messages": messages.collect::<Result<Vec<_>, _>>()?,
        }));
    }
    Ok(all.into())
}

/// Creates a webhook, or changes the one with this id. Returns what the journal gets and the
/// answer, which has the secret of a new one.
pub fn save(
    db: &Connection,
    project: &str,
    id: Option<&str>,
    body: &Value,
) -> Outcome<(Value, Value)> {
    let name = check_text(body.get("name"), 64)?;
    let format = match body["format"].as_str() {
        Some(format @ ("json" | "slack")) => format,
        _ => return refuse("invalid"),
    };
    let list = |name: &str, most: usize| match body[name].as_array() {
        Some(list) if list.len() <= most && list.iter().all(Value::is_string) => Ok(list),
        _ => refuse("invalid"),
    };
    let events = list("events", EVENTS.len())?;
    let known = |event: &Value| EVENTS.iter().any(|known| event == known);
    if events.is_empty() || !events.iter().all(known) {
        return refuse("invalid");
    }
    let environments = list("environments", 100)?;
    let mut statement =
        db.prepare_cached("SELECT 1 FROM environments WHERE project = ?1 AND name = ?2")?;
    for environment in environments {
        if !statement.exists(params![project, environment.as_str()])? {
            return refuse("not-found");
        }
    }
    let active = body.get("active").is_none_or(|active| active == true);
    let url = match body.get("url") {
        None if id.is_some() => None,
        url => Some(check_url(check_text(url, 2_048)?)?),
    };
    let (events, environments) = (json!(events), json!(environments));
    let mut detail = json!({ "project": project, "webhook": name, "active": active });
    if let Some(url) = url {
        detail["host"] = host_of(url).into();
    }
    if let Some(id) = id {
        let changed = db.execute(
            "UPDATE hooks SET name = ?3, url = ifnull(?4, url), format = ?5, events = ?6,
             environments = ?7, active = ?8 WHERE project = ?1 AND id = ?2",
            params![
                project,
                id,
                name,
                url,
                format,
                events.to_string(),
                environments.to_string(),
                active
            ],
        )?;
        if changed == 0 {
            return refuse("not-found");
        }
        return Ok((detail, json!({})));
    }
    let count: i64 = db.query_row(
        "SELECT COUNT(*) FROM hooks WHERE project = ?1",
        [project],
        |row| row.get(0),
    )?;
    if count >= 20 {
        return refuse("limit");
    }
    let id = secret()?[..16].to_owned();
    let key = secret()?;
    db.execute(
        "INSERT INTO hooks VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            project,
            name,
            url,
            format,
            events.to_string(),
            environments.to_string(),
            key,
            active
        ],
    )?;
    // The libraries expect the secret in Base64 behind this prefix.
    let shown = format!("whsec_{}", base64(key.as_bytes()));
    Ok((detail, json!({ "id": id, "secret": shown })))
}

/// Name of a webhook, which must exist.
fn named(db: &Connection, project: &str, id: &str) -> Outcome<String> {
    db.query_row(
        "SELECT name FROM hooks WHERE project = ?1 AND id = ?2",
        [project, id],
        |row| row.get(0),
    )
    .optional()?
    .map_or_else(|| refuse("not-found"), Ok)
}

pub fn remove(db: &Connection, project: &str, id: &str) -> Outcome {
    let name = named(db, project, id)?;
    db.execute("DELETE FROM hooks WHERE id = ?1", [id])?;
    Ok(json!({ "project": project, "webhook": name }))
}

/// Sends a message that says it is a test, also when the webhook is switched off.
pub fn test(db: &Connection, project: &str, id: &str, by: &str, now: u64) -> Outcome {
    let name = named(db, project, id)?;
    let text = format!("Test from {by}: the webhook “{name}” of {project} works.");
    let data = json!({ "project": project, "by": by, "text": text });
    queue(db, id, "test", &data, now)?;
    Ok(json!({ "project": project, "webhook": name }))
}

fn queue(db: &Connection, hook: &str, event: &str, data: &Value, now: u64) -> Outcome<()> {
    db.prepare_cached(
        "INSERT INTO deliveries (hook, event, data, at_ms, next_ms) VALUES (?1, ?2, ?3, ?4, ?4)",
    )?
    .execute(params![hook, event, data.to_string(), now as i64])?;
    db.prepare_cached(
        "DELETE FROM deliveries WHERE hook = ?1 AND id <= (
           SELECT id FROM deliveries WHERE hook = ?1 ORDER BY id DESC LIMIT 1 OFFSET ?2)",
    )?
    .execute(params![hook, KEPT])?;
    Ok(())
}

/// Path of the console for a place.
fn path_of(scope: &Scope, rest: &str) -> String {
    let encode = |text: &str| -> String {
        let safe = |byte: u8| byte.is_ascii_alphanumeric() || b"-._~".contains(&byte);
        text.bytes()
            .map(|byte| match safe(byte) {
                true => char::from(byte).to_string(),
                false => format!("%{byte:02X}"),
            })
            .collect()
    };
    let tenant = scope.tenant.as_ref();
    let query = tenant.map_or_else(String::new, |name| format!("?tenant={}", encode(name)));
    let rest: Vec<_> = rest.split('/').map(encode).collect();
    let (project, environment) = (encode(&scope.project), encode(&scope.environment));
    format!("/p/{project}/e/{environment}/{}{query}", rest.join("/"))
}

impl Control<'_> {
    /// Queues messages about an audit entry, for whoever wants them.
    pub(crate) fn tell(&self, scope: &Scope, audit: &Value, draft: Option<&Value>) -> Outcome<()> {
        let mut hooks = self.db.prepare_cached(
            "SELECT id, events FROM hooks WHERE project = ?1 AND active
             AND (environments = '[]' OR EXISTS
               (SELECT 1 FROM json_each(environments) WHERE value = ?2))",
        )?;
        let hooks = hooks
            .query_map([&scope.project, &scope.environment], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        if hooks.is_empty() {
            return Ok(());
        }
        let place = match &scope.tenant {
            Some(tenant) => format!("{} / {} / {tenant}", scope.project, scope.environment),
            None => format!("{} / {}", scope.project, scope.environment),
        };
        let text = |name: &str| audit[name].as_str().unwrap_or_default();
        let (by, feature) = (self.name_of(self.by)?, text("feature"));
        let id = text("draftId");
        let what = match draft.map(|draft| draft["title"].as_str().unwrap_or_default()) {
            Some(title) if !title.is_empty() => format!("“{title}”"),
            _ => format!("change request {}", id.chars().take(8).collect::<String>()),
        };
        let request = format!("change-requests/{id}");
        let page = format!("features/{feature}");
        let failed = text("outcome") == "failed";
        let (event, says, page) = match text("action") {
            "draft.create" | "draft.update" => {
                if self.approvals(scope)? == 0 {
                    return Ok(());
                }
                let says = format!("{what} by {by} waits for approval in {place}.");
                ("change-request.waiting", says, request)
            }
            "draft.approve" => (
                "change-request.approved",
                format!("{by} approved {what} in {place}."),
                request,
            ),
            "draft.schedule" => (
                "change-request.planned",
                format!("{by} planned {what} in {place}."),
                request,
            ),
            "publish" if failed => (
                "publish.failed",
                format!("The planned publication of {what} in {place} failed."),
                request,
            ),
            "publish" => (
                "published",
                format!("{by} published {what} in {place}."),
                "history".into(),
            ),
            "rollback" => (
                "published",
                format!(
                    "{by} rolled {place} back to revision {}.",
                    audit["rollbackOf"]
                ),
                "history".into(),
            ),
            "emergency.kill" => (
                "kill-switch",
                format!("{by} switched off {feature} in {place}."),
                page,
            ),
            "emergency.restore" => (
                "kill-switch",
                format!("{by} lifted the kill switch of {feature} in {place}."),
                page,
            ),
            "segment.members" if failed => (
                "members.failed",
                format!(
                    "New members of the segment {} in {place} were refused.",
                    text("segment")
                ),
                format!("segments/{}", text("segment")),
            ),
            "health.change" if audit["healthy"] == true => {
                let says = format!("{feature} is healthy again in {place}.");
                ("health", says, page)
            }
            "health.change" => {
                let says = format!("{feature} is unhealthy in {place}.");
                ("health", says, page)
            }
            action @ ("release.wait" | "release.finish" | "release.stop") => {
                let says = match action {
                    "release.wait" => "waits for somebody to continue it",
                    "release.finish" => "is finished",
                    _ => "stopped",
                };
                let says = format!("The release of {feature} {says} in {place}.");
                ("release", says, page)
            }
            _ => return Ok(()),
        };
        let mut data = scope.to_json();
        data["action"] = audit["action"].clone();
        data["by"] = by.into();
        data["path"] = path_of(scope, &page).into();
        data["text"] = says.into();
        let mut parts = vec![("title", draft.map(|draft| &draft["title"]))];
        for name in [
            "draftId", "revision", "feature", "segment", "reason", "healthy", "outcome", "pipeline",
        ] {
            parts.push((name, audit.get(name)));
        }
        for (name, value) in parts {
            if let Some(value) = value.filter(|value| !value.is_null()) {
                data[name] = value.clone();
            }
        }
        for (hook, events) in hooks {
            let wanted = stored(&events)?;
            let mut wanted = wanted.as_array().into_iter().flatten();
            if wanted.any(|one| one == event) {
                queue(self.db, &hook, event, &data, self.now)?;
            }
        }
        Ok(())
    }

    /// The name of a key instead of its id.
    fn name_of(&self, actor: &str) -> Outcome<String> {
        let Some(id) = actor.strip_prefix("key:") else {
            return Ok(actor.into());
        };
        let sql = "SELECT name FROM keys WHERE id = ?1";
        let name: Option<String> = self.db.query_row(sql, [id], |row| row.get(0)).optional()?;
        Ok(name.unwrap_or_else(|| actor.into()))
    }
}

/// A message to send now.
#[derive(Debug)]
pub struct Message {
    id: i64,
    hook: String,
    url: String,
    format: String,
    secret: String,
    event: String,
    data: Value,
    at: i64,
    tries: usize,
}

/// Takes the messages that are due. Nobody else gets them for a minute, so a server that stops
/// while it sends one leaves it to the next.
pub fn take(db: &mut Connection, now: u64) -> Outcome<Vec<Message>> {
    let due = "SELECT deliveries.id, hook, url, format, secret, event, data, at_ms, tries
        FROM deliveries JOIN hooks ON hooks.id = hook
        WHERE next_ms <= ?1 ORDER BY next_ms LIMIT ?2";
    // Usually there is nothing, and then nothing has to be written.
    if !db
        .prepare_cached(due)?
        .exists(params![now as i64, TOGETHER as i64])?
    {
        return Ok(Vec::new());
    }
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut messages = Vec::new();
    {
        let mut statement = tx.prepare_cached(due)?;
        let rows = statement.query_map(params![now as i64, TOGETHER as i64], |row| {
            let message = Message {
                id: row.get(0)?,
                hook: row.get(1)?,
                url: row.get(2)?,
                format: row.get(3)?,
                secret: row.get(4)?,
                event: row.get(5)?,
                data: Value::Null,
                at: row.get(7)?,
                tries: usize::try_from(row.get::<_, i64>(8)?).unwrap_or(usize::MAX),
            };
            Ok((message, row.get::<_, String>(6)?))
        })?;
        for row in rows {
            let (mut message, data) = row?;
            message.data = stored(&data)?;
            tx.execute(
                "UPDATE deliveries SET next_ms = ?2 WHERE id = ?1",
                params![message.id, (now + LEASE) as i64],
            )?;
            messages.push(message);
        }
    }
    tx.commit()?;
    Ok(messages)
}

/// Remembers how sending a message went, and when to try again.
pub fn finish(
    db: &Connection,
    message: &Message,
    now: u64,
    outcome: Result<u16, String>,
) -> Outcome<()> {
    let (status, error) = match outcome {
        Ok(status) => (Some(status), None),
        Err(error) => (None, Some(error)),
    };
    let arrived = status.is_some_and(|status| (200..300).contains(&status));
    let next = WAITS
        .get(message.tries)
        .filter(|_| !arrived)
        .map(|wait| (now + wait) as i64);
    db.execute(
        "UPDATE deliveries SET tries = tries + 1, next_ms = ?2, status = ?3, error = ?4
         WHERE id = ?1",
        params![message.id, next, status, error],
    )?;
    Ok(())
}

/// Talks to other servers. Redirects are not followed, because what is sent is for one address.
pub struct Web(Agent);

impl Default for Web {
    fn default() -> Self {
        // The other provider brings a C library that every binary would have to build. What this one
        // lacks protects against somebody who records messages now to read them in many years.
        #[expect(deprecated)]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let tls = TlsConfig::builder()
            // Knows the authorities of the machine, and so those of a company.
            .root_certs(RootCerts::PlatformVerifier)
            .unversioned_rustls_crypto_provider(provider)
            .build();
        let config = Agent::config_builder()
            .tls_config(tls)
            .timeout_global(Some(TIMEOUT))
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .user_agent("joinbud-gate")
            .build();
        Self(config.into())
    }
}

impl Web {
    /// Sends something and returns the text of the answer, if that went well.
    pub(crate) fn post(
        &self,
        url: &str,
        headers: &[(&str, &str)],
        body: String,
    ) -> Result<String, String> {
        let mut request = self.0.post(url);
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        // An error can repeat the address, which is often a secret.
        let hidden = |text: String| {
            let text = text.replace(url, "the address");
            text.chars().take(300).collect::<String>()
        };
        let request = request.config().timeout_global(Some(TIMEOUT * 4)).build();
        let mut answer = request
            .send(body)
            .map_err(|error| hidden(error.to_string()))?;
        let text = answer.body_mut().read_to_string().unwrap_or_default();
        match answer.status().as_u16() {
            200..300 => Ok(text),
            status => Err(hidden(format!("status {status}: {}", text.trim()))),
        }
    }

    /// Sends one message and returns the status of the answer, whose text is not read.
    pub fn send(&self, message: &Message, base: &str, now: u64) -> Result<u16, String> {
        let mut data = message.data.clone();
        let path = data.as_object_mut().and_then(|data| data.remove("path"));
        if let Some(path) = path.as_ref().and_then(Value::as_str) {
            data["url"] = format!("{base}{path}").into();
        }
        let body = if message.format == "slack" {
            slack(&data)
        } else {
            json!({ "type": message.event, "atMs": message.at, "data": data })
        }
        .to_string();
        let id = format!("{}-{}", message.hook, message.id);
        let seconds = now / 1_000;
        let answer = self
            .0
            .post(&message.url)
            .header("content-type", "application/json")
            .header("webhook-id", &id)
            .header("webhook-timestamp", seconds.to_string())
            .header(
                "webhook-signature",
                signature(message.secret.as_bytes(), &id, seconds, &body),
            )
            .send(body);
        // An error can repeat the address, which is often a secret.
        let hidden = |error: ureq::Error| error.to_string().replace(&message.url, "the address");
        answer
            .map(|answer| answer.status().as_u16())
            .map_err(|error| hidden(error).chars().take(200).collect())
    }
}

/// Text as Slack, Mattermost and others that understand its webhooks show it.
fn slack(data: &Value) -> Value {
    let escape = |text: &str| {
        text.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let part = |name: &str| data[name].as_str().unwrap_or_default();
    let mut text = escape(part("text"));
    if !part("reason").is_empty() {
        text += &format!("\n{}", escape(part("reason")));
    }
    if !part("url").is_empty() {
        text += &format!("\n<{}|Open in JoinBud Gate>", part("url"));
    }
    json!({ "text": text })
}

/// One round: sends everything that is due, at the same time. The database is free meanwhile.
pub fn deliver(
    web: &Web,
    base: &str,
    now: &(dyn Fn() -> u64 + Sync),
    server: &Server,
) -> Outcome<()> {
    let messages = take(&mut server.database(), now())?;
    let outcomes: Vec<_> = std::thread::scope(|scope| {
        let started: Vec<_> = messages
            .iter()
            .map(|message| scope.spawn(move || web.send(message, base, now())))
            .collect();
        started
            .into_iter()
            .map(|one| one.join().unwrap_or_else(|_| Err("internal".into())))
            .collect()
    });
    for (message, outcome) in messages.iter().zip(outcomes) {
        finish(&server.database(), message, now(), outcome)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signatures_are_those_of_the_standard() {
        // RFC 4231, cases 2 and 6.
        let hex = |bytes: [u8; 32]| bytes.map(|byte| format!("{byte:02x}")).concat();
        assert_eq!(
            hex(hmac(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        assert_eq!(
            hex(hmac(
                &[0xaa; 131],
                b"Test Using Larger Than Block-Size Key - Hash Key First"
            )),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
        // RFC 4648.
        for (text, coded) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(text.as_bytes()), coded);
        }
        // The example of the libraries for standard webhooks, whose secret is
        // MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw in Base64.
        let secret = [
            0x31, 0xf2, 0x90, 0xf6, 0xbf, 0x06, 0x29, 0x8a, 0xab, 0x4f, 0x08, 0xd4, 0x3c, 0x3f,
            0x08, 0x2c, 0xf6, 0x48, 0xa3, 0x62, 0xda, 0x2d, 0xa4, 0xb0,
        ];
        let id = "msg_p5jXN8AQM9LWM0D4loKWxJek";
        assert_eq!(
            signature(&secret, id, 1_614_265_330, r#"{"test": 2432232314}"#),
            "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE="
        );
    }

    #[test]
    fn slack_shows_names_as_they_are() {
        let data = json!({ "text": "<!here> a & b", "url": "https://gate.example.com/x" });
        assert_eq!(
            slack(&data)["text"],
            "&lt;!here&gt; a &amp; b\n<https://gate.example.com/x|Open in JoinBud Gate>"
        );
    }
}
