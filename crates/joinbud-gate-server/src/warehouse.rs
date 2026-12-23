//! Copies what people saw and did into a table of a data warehouse. An environment has at most one.
//! Rows wait in the database until the warehouse took them. The server never creates or reads the
//! table: it shows the statement for it, and needs the right to insert.
use crate::accounts::secret;
use crate::control::{Control, Outcome};
use crate::hooks::{LEASE, WAITS, Web, base64, check_url, hex_of, host_of};
use crate::http::Server;
use crate::store::{Scope, bound, json as stored, refuse};
use ring::rand::SystemRandom;
use ring::rsa::KeyPair;
use ring::signature::RSA_PKCS1_SHA256;
use rusqlite::{Connection, OptionalExtension, params};
use rustls::pki_types::{PrivatePkcs8KeyDer, pem::PemObject};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

/// Rows of one request, and those that wait at most. The oldest ones go first.
const ROWS: i64 = 1_000;
const WAITING: i64 = 100_000;
/// Longest value of a feature that is copied, in characters.
const VARIANT: usize = 8_192;
/// Time between two requests that are not full. Warehouses prefer few large ones.
const PAUSE: u64 = 10_000;
/// Settings of each kind. Names of places in a warehouse are part of statements and addresses.
const KINDS: [(&str, &[&str]); 4] = [
    ("clickhouse", &["url", "database", "table", "user"]),
    ("bigquery", &["project", "dataset", "table"]),
    (
        "snowflake",
        &[
            "account",
            "user",
            "role",
            "warehouse",
            "database",
            "schema",
            "table",
        ],
    ),
    ("https", &["url"]),
];
/// Columns with their types in ClickHouse, BigQuery and Snowflake.
const COLUMNS: [(&str, [&str; 3]); 14] = [
    ("event_id", ["String", "STRING", "VARCHAR"]),
    ("at", ["DateTime64(3, 'UTC')", "TIMESTAMP", "TIMESTAMP_TZ"]),
    (
        "received_at",
        ["DateTime64(3, 'UTC')", "TIMESTAMP", "TIMESTAMP_TZ"],
    ),
    ("project", ["LowCardinality(String)", "STRING", "VARCHAR"]),
    (
        "environment",
        ["LowCardinality(String)", "STRING", "VARCHAR"],
    ),
    ("event", ["LowCardinality(String)", "STRING", "VARCHAR"]),
    ("feature", ["LowCardinality(String)", "STRING", "VARCHAR"]),
    ("rule", ["LowCardinality(String)", "STRING", "VARCHAR"]),
    ("variant", ["String", "STRING", "VARCHAR"]),
    ("amount", ["Nullable(Float64)", "FLOAT64", "DOUBLE"]),
    ("subject_id", ["String", "STRING", "VARCHAR"]),
    ("anonymous_id", ["String", "STRING", "VARCHAR"]),
    ("tenant_id", ["String", "STRING", "VARCHAR"]),
    ("source", ["LowCardinality(String)", "STRING", "VARCHAR"]),
];

fn text<'a>(body: &'a Value, name: &str) -> &'a str {
    body[name].as_str().unwrap_or_default()
}

/// A name that needs no quotes anywhere.
fn check_part(name: &str, value: &str) -> Outcome<()> {
    let more: &[u8] = match name {
        "project" | "account" => b"_-.:",
        // A person can have an address as name.
        "user" => b"_-.@",
        _ => b"_",
    };
    let sound = |byte: u8| byte.is_ascii_alphanumeric() || more.contains(&byte);
    if value.is_empty() || value.len() > 256 || !value.bytes().all(sound) {
        return refuse("invalid");
    }
    Ok(())
}

/// The key of a service account of Google, or the private key of a user of Snowflake.
fn key_of(kind: &str, secret: &str) -> Result<KeyPair, String> {
    let parsed: Value;
    let pem = if kind == "bigquery" {
        parsed = serde_json::from_str(secret).unwrap_or_default();
        text(&parsed, "private_key")
    } else {
        secret
    };
    PrivatePkcs8KeyDer::from_pem_slice(pem.as_bytes())
        .ok()
        .and_then(|der| KeyPair::from_pkcs8(der.secret_pkcs8_der()).ok())
        .ok_or_else(|| "the private key cannot be read".into())
}

/// The statement that creates the table, for whoever administers the warehouse.
fn table_of(kind: &str, body: &Value) -> String {
    let columns = |at: usize| {
        let all = COLUMNS.map(|(name, types)| format!("  {name} {}", types[at]));
        all.join(",\n")
    };
    let part = |name: &str| text(body, name);
    match kind {
        "clickhouse" => format!(
            "CREATE TABLE {}.{} (\n{}\n)\nENGINE = ReplacingMergeTree\nPARTITION BY toYYYYMM(at)\n\
             ORDER BY (project, environment, event, feature, at, event_id);",
            part("database"),
            part("table"),
            columns(0)
        ),
        "bigquery" => format!(
            "CREATE TABLE `{}.{}.{}` (\n{}\n)\nPARTITION BY DATE(at)\n\
             CLUSTER BY environment, event, feature;",
            part("project"),
            part("dataset"),
            part("table"),
            columns(1)
        ),
        "snowflake" => format!(
            "CREATE TABLE {}.{}.{} (\n{}\n);",
            part("database"),
            part("schema"),
            part("table"),
            columns(2)
        ),
        _ => String::new(),
    }
}

/// The warehouse of an environment and how it goes, or null. The secret is never shown.
pub fn read(db: &Connection, project: &str, environment: &str) -> Outcome {
    let found = db
        .prepare_cached(
            "SELECT kind, body, active, sent, lost, last_ms, tries, next_ms, error,
               (SELECT COUNT(*) FROM warehouse_rows AS r
                WHERE r.project = w.project AND r.environment = w.environment)
             FROM warehouses AS w WHERE project = ?1 AND environment = ?2",
        )?
        .query_row([project, environment], |row| {
            let kind: String = row.get(0)?;
            let number = |at: usize| row.get::<_, Option<i64>>(at);
            let state = json!({
                "active": row.get::<_, bool>(2)?,
                "sent": number(3)?,
                "lost": number(4)?,
                "lastMs": number(5)?,
                "tries": number(6)?,
                "nextMs": number(7)?,
                "error": row.get::<_, Option<String>>(8)?,
                "waiting": number(9)?,
            });
            Ok((kind, row.get::<_, String>(1)?, state))
        })
        .optional()?;
    let Some((kind, body, mut all)) = found else {
        return Ok(Value::Null);
    };
    let mut body = stored(&body)?;
    all["table"] = table_of(&kind, &body).into();
    all["ids"] = body["ids"].take();
    if let Some(url) = body.get("url").and_then(Value::as_str).map(str::to_owned) {
        // The address of an own receiver often has a secret.
        all["host"] = host_of(&url).into();
        if kind == "https" {
            body["url"] = Value::Null;
        }
    }
    all["kind"] = kind.into();
    all["settings"] = body;
    Ok(all)
}

/// Connects a warehouse, or changes the connection. Leaving out the secret, or the address of an
/// own receiver, keeps it, as long as it goes to the same place.
pub fn save(
    db: &Connection,
    project: &str,
    environment: &str,
    body: &Value,
    now: u64,
) -> Outcome<Value> {
    let known = "SELECT 1 FROM environments WHERE project = ?1 AND name = ?2";
    if !db.prepare_cached(known)?.exists([project, environment])? {
        return refuse("not-found");
    }
    let Some((kind, names)) = KINDS.iter().find(|(kind, _)| body["kind"] == *kind) else {
        return refuse("invalid");
    };
    let old: Option<(String, String, String)> = db
        .query_row(
            "SELECT kind, body, secret FROM warehouses WHERE project = ?1 AND environment = ?2",
            [project, environment],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .filter(|(old, ..): &(String, String, String)| old == kind);
    let before = old.as_ref().map(|(_, body, _)| stored(body)).transpose()?;
    let mut settings = json!({ "ids": match body["ids"].as_str() {
        Some(ids @ ("hashed" | "plain")) => ids,
        _ => return refuse("invalid"),
    }});
    for name in *names {
        let value = match (&body["settings"][*name], &before) {
            (Value::Null, Some(before)) if *kind == "https" => text(before, name),
            (value, _) => value.as_str().unwrap_or_default(),
        };
        if *name == "url" {
            check_url(value)?;
        } else {
            check_part(name, value)?;
        }
        settings[*name] = value.into();
    }
    // Whoever changes the place must know the secret, or it could be sent to a place of theirs.
    let same = before.is_some_and(|before| {
        ["url", "account", "user"]
            .iter()
            .all(|name| before[*name] == settings[*name])
    });
    let secret = match (body["secret"].as_str(), &old) {
        (Some(secret), _) if secret.len() <= 16_384 => secret,
        (None, Some((_, _, secret))) if same => secret,
        // An own receiver may need none.
        (None, _) if *kind == "https" => "",
        _ => return refuse("secret-needed"),
    };
    match *kind {
        "bigquery" | "snowflake" if key_of(kind, secret).is_err() => return refuse("invalid-key"),
        // They are part of a header.
        "clickhouse" | "https" if secret.chars().any(char::is_control) => {
            return refuse("invalid");
        }
        _ => {}
    }
    let active = body.get("active").is_none_or(|active| active == true);
    // Rows that wait follow the new choice too. Nothing makes a hash readable again.
    let plain = "SELECT 1 FROM warehouses
        WHERE project = ?1 AND environment = ?2 AND body ->> '$.ids' = 'plain'";
    if settings["ids"] == "hashed" && db.prepare_cached(plain)?.exists([project, environment])? {
        hash_waiting(db, project, environment)?;
    }
    db.execute(
        "INSERT INTO warehouses (project, environment, kind, body, secret, active, next_ms)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT DO UPDATE SET kind = ?3, body = ?4, secret = ?5, active = ?6, next_ms = ?7,
           tries = 0, error = NULL",
        params![
            project,
            environment,
            kind,
            settings.to_string(),
            secret,
            active,
            bound(now)
        ],
    )?;
    Ok(
        json!({ "project": project, "environment": environment, "warehouse": kind, "active": active }),
    )
}

fn hash_waiting(db: &Connection, project: &str, environment: &str) -> Outcome<()> {
    let waiting = db
        .prepare_cached(
            "SELECT id, body FROM warehouse_rows WHERE project = ?1 AND environment = ?2",
        )?
        .query_map([project, environment], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<Vec<(i64, String)>, _>>()?;
    let mut update = db.prepare_cached("UPDATE warehouse_rows SET body = ?2 WHERE id = ?1")?;
    for (id, body) in waiting {
        let mut row = stored(&body)?;
        for name in ["subject_id", "anonymous_id"] {
            if let Some(plain) = row[name].as_str() {
                row[name] = hex_of(&Sha256::digest(plain)).into();
            }
        }
        update.execute(params![id, row.to_string()])?;
    }
    Ok(())
}

/// Forgets the connection and what waits. The table stays as it is.
pub fn remove(db: &Connection, project: &str, environment: &str) -> Outcome {
    let sql = "DELETE FROM warehouses WHERE project = ?1 AND environment = ?2";
    if db.execute(sql, [project, environment])? == 0 {
        return refuse("not-found");
    }
    Ok(json!({ "project": project, "environment": environment }))
}

/// Sends a row that says it is a test, soon and before others are tried again.
pub fn test(db: &Connection, project: &str, environment: &str, now: u64) -> Outcome {
    let changed = db.execute(
        "UPDATE warehouses SET next_ms = ?3, tries = 0, error = NULL
         WHERE project = ?1 AND environment = ?2 AND active",
        params![project, environment, bound(now)],
    )?;
    if changed == 0 {
        return refuse("not-found");
    }
    let row = json!({ "event": "$test", "source": "server" });
    add(db, project, environment, &[(row, bound(now))], now)?;
    Ok(json!({ "project": project, "environment": environment }))
}

fn add(
    db: &Connection,
    project: &str,
    environment: &str,
    rows: &[(Value, i64)],
    now: u64,
) -> Outcome<()> {
    let batch = secret()?[..16].to_owned();
    let mut insert = db.prepare_cached(
        "INSERT INTO warehouse_rows (project, environment, body) VALUES (?1, ?2, json_set(?3,
           '$.at', strftime('%Y-%m-%dT%H:%M:%fZ', ?4 / 1000.0, 'unixepoch'),
           '$.received_at', strftime('%Y-%m-%dT%H:%M:%fZ', ?5 / 1000.0, 'unixepoch')))",
    )?;
    for (i, (row, at)) in rows.iter().enumerate() {
        let mut row = row.clone();
        row["event_id"] = format!("{batch}-{i}").into();
        row["project"] = project.into();
        row["environment"] = environment.into();
        insert.execute(params![
            project,
            environment,
            row.to_string(),
            at,
            bound(now)
        ])?;
    }
    let lost = db.execute(
        "DELETE FROM warehouse_rows WHERE project = ?1 AND environment = ?2 AND id <= (
           SELECT id FROM warehouse_rows WHERE project = ?1 AND environment = ?2
           ORDER BY id DESC LIMIT 1 OFFSET ?3)",
        params![project, environment, WAITING],
    )?;
    if lost > 0 {
        db.execute(
            "UPDATE warehouses SET lost = lost + ?3 WHERE project = ?1 AND environment = ?2",
            params![project, environment, lost as i64],
        )?;
    }
    Ok(())
}

impl Control<'_> {
    /// Queues checked exposures and events, if this environment has a warehouse.
    pub(crate) fn forward(
        &self,
        scope: &Scope,
        exposures: &[Value],
        events: &[Value],
        source: &str,
        when: impl Fn(&Value) -> Outcome<i64>,
    ) -> Outcome<()> {
        let body: Option<String> = self
            .db
            .prepare_cached(
                "SELECT body FROM warehouses WHERE project = ?1 AND environment = ?2 AND active",
            )?
            .query_row([&scope.project, &scope.environment], |row| row.get(0))
            .optional()?;
        let Some(body) = body else {
            return Ok(());
        };
        let hashed = stored(&body)?["ids"] != "plain";
        let mut unrecorded = self
            .db
            .prepare_cached("SELECT 1 FROM unrecorded WHERE project = ?1 AND feature = ?2")?;
        let mut rows = Vec::new();
        // Which of both it is depends on the list it came in, not on the fields that somebody sent.
        let all = exposures.iter().map(|one| (one, true));
        for (one, seen) in all.chain(events.iter().map(|one| (one, false))) {
            let mut row = json!({ "source": source });
            if seen {
                let feature = text(one, "feature");
                if unrecorded.exists([scope.project.as_str(), feature])? {
                    continue;
                }
                let value = &one["value"];
                let value = value
                    .as_str()
                    .map_or_else(|| value.to_string(), str::to_owned);
                row["event"] = "$exposure".into();
                row["feature"] = feature.into();
                row["rule"] = text(one, "ruleId").into();
                // A warehouse refuses a row that is too long, and with it all the others.
                row["variant"] = value.chars().take(VARIANT).collect::<String>().into();
            } else {
                row["event"] = text(one, "name").into();
                if let Some(value) = one["value"].as_f64() {
                    row["amount"] = value.into();
                }
            }
            for (from, to) in [
                ("subjectId", "subject_id"),
                ("anonymousId", "anonymous_id"),
                ("tenantId", "tenant_id"),
            ] {
                if let Some(id) = one[from].as_str() {
                    // Whoever has the ids can still join both, with the same hash.
                    row[to] = match hashed && from != "tenantId" {
                        true => hex_of(&Sha256::digest(id)),
                        false => id.to_owned(),
                    }
                    .into();
                }
            }
            rows.push((row, when(one)?));
        }
        add(self.db, &scope.project, &scope.environment, &rows, self.now)
    }
}

/// Rows for one warehouse, taken for some time so that nobody else sends them.
struct Batch {
    project: String,
    environment: String,
    kind: String,
    body: Value,
    secret: String,
    tries: usize,
    last: i64,
    rows: Vec<Value>,
}

fn take(db: &mut Connection, now: u64) -> Outcome<Vec<Batch>> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let mut batches = Vec::new();
    {
        let mut due = tx.prepare_cached(
            "SELECT project, environment, kind, body, secret, tries FROM warehouses AS w
             WHERE active AND next_ms <= ?1 AND EXISTS (SELECT 1 FROM warehouse_rows AS r
               WHERE r.project = w.project AND r.environment = w.environment)",
        )?;
        let mut found = due.query([bound(now)])?;
        while let Some(row) = found.next()? {
            batches.push(Batch {
                project: row.get(0)?,
                environment: row.get(1)?,
                kind: row.get(2)?,
                body: stored(&row.get::<_, String>(3)?)?,
                secret: row.get(4)?,
                tries: usize::try_from(row.get::<_, i64>(5)?).unwrap_or(usize::MAX),
                last: 0,
                rows: Vec::new(),
            });
        }
    }
    for batch in &mut batches {
        let mut statement = tx.prepare_cached(
            "SELECT id, body FROM warehouse_rows WHERE project = ?1 AND environment = ?2
             ORDER BY id LIMIT ?3",
        )?;
        let mut rows = statement.query(params![batch.project, batch.environment, ROWS])?;
        while let Some(row) = rows.next()? {
            batch.last = row.get(0)?;
            batch.rows.push(stored(&row.get::<_, String>(1)?)?);
        }
        tx.execute(
            "UPDATE warehouses SET next_ms = ?3 WHERE project = ?1 AND environment = ?2",
            params![batch.project, batch.environment, bound(now + 2 * LEASE)],
        )?;
    }
    tx.commit()?;
    Ok(batches)
}

/// Rows that arrived are gone from here. Others stay, and are tried again after a while.
fn finish(
    db: &mut Connection,
    batch: &Batch,
    now: u64,
    outcome: Result<(), String>,
) -> Outcome<()> {
    let place = [&batch.project, &batch.environment];
    let tx = db.transaction()?;
    match outcome {
        Ok(()) => {
            tx.execute(
                "DELETE FROM warehouse_rows WHERE project = ?1 AND environment = ?2 AND id <= ?3",
                params![place[0], place[1], batch.last],
            )?;
            let full = batch.rows.len() as i64 == ROWS;
            tx.execute(
                "UPDATE warehouses SET sent = sent + ?3, last_ms = ?4, next_ms = ?5, tries = 0,
                 error = NULL WHERE project = ?1 AND environment = ?2",
                params![
                    place[0],
                    place[1],
                    batch.rows.len() as i64,
                    bound(now),
                    bound(if full { now } else { now + PAUSE })
                ],
            )?;
        }
        Err(error) => {
            let wait = WAITS[batch.tries.min(3)];
            // Somebody may have changed the connection meanwhile. Then it is tried at once.
            tx.execute(
                "UPDATE warehouses SET next_ms = ?3, tries = tries + 1, error = ?4
                 WHERE project = ?1 AND environment = ?2 AND secret = ?5 AND body = ?6",
                params![
                    place[0],
                    place[1],
                    bound(now + wait),
                    error,
                    batch.secret,
                    batch.body.to_string()
                ],
            )?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Where the services are. Tests have their own.
pub struct Services {
    pub google: String,
    /// `{}` stands for the account.
    pub snowflake: String,
}

impl Default for Services {
    fn default() -> Self {
        Self {
            google: "https://bigquery.googleapis.com".into(),
            snowflake: "https://{}.snowflakecomputing.com".into(),
        }
    }
}

fn unpadded(bytes: &[u8]) -> String {
    let text = base64(bytes).replace('+', "-").replace('/', "_");
    text.trim_end_matches('=').into()
}

/// A token that the key signs, valid for some minutes.
fn token(key: &KeyPair, header: Value, mut claims: Value, now: u64) -> Result<String, String> {
    claims["iat"] = (now / 1_000).into();
    claims["exp"] = (now / 1_000 + 600).into();
    let message = [header, claims]
        .map(|part| unpadded(part.to_string().as_bytes()))
        .join(".");
    let mut signature = vec![0; key.public().modulus_len()];
    key.sign(
        &RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        message.as_bytes(),
        &mut signature,
    )
    .map_err(|_| "the private key cannot sign")?;
    Ok(format!("{message}.{}", unpadded(&signature)))
}

/// What Snowflake calls the fingerprint: a hash of the key in the form `SubjectPublicKeyInfo`.
fn fingerprint(key: &KeyPair) -> String {
    fn part(tag: u8, content: &[u8]) -> Vec<u8> {
        let mut all = vec![tag];
        match content.len() {
            short @ ..0x80 => all.push(short as u8),
            length => {
                let bytes = (length as u32).to_be_bytes();
                let used = &bytes[bytes.iter().take_while(|byte| **byte == 0).count()..];
                all.push(0x80 | used.len() as u8);
                all.extend(used);
            }
        }
        all.extend(content);
        all
    }
    // The object identifier of RSA, and no parameters.
    let kind = b"\x30\x0d\x06\x09\x2a\x86\x48\x86\xf7\x0d\x01\x01\x01\x05\x00";
    let bits = [&[0], key.public().as_ref()].concat();
    let all = part(0x30, &[&kind[..], &part(0x03, &bits)].concat());
    format!("SHA256:{}", base64(&Sha256::digest(all)))
}

/// Sends rows. Trying again is safe where the warehouse knows the id of a row or of a request.
fn send(web: &Web, services: &Services, batch: &Batch, now: u64) -> Result<(), String> {
    let part = |name: &str| text(&batch.body, name);
    let lines = || -> String {
        let all = batch.rows.iter().map(|row| format!("{row}\n"));
        all.collect()
    };
    match batch.kind.as_str() {
        "clickhouse" => {
            let names = COLUMNS.map(|(name, _)| name).join("%2C");
            let url = format!(
                "{}/?query=INSERT%20INTO%20{}.{}%20({names})%20FORMAT%20JSONEachRow\
                 &date_time_input_format=best_effort",
                part("url").trim_end_matches('/'),
                part("database"),
                part("table"),
            );
            let headers = [
                ("x-clickhouse-user", part("user")),
                ("x-clickhouse-key", &batch.secret),
                ("content-type", "application/x-ndjson"),
            ];
            web.post(&url, &headers, lines()).map(drop)
        }
        "bigquery" => {
            let account: Value = serde_json::from_str(&batch.secret).unwrap_or_default();
            let email = text(&account, "client_email");
            let token = token(
                &key_of("bigquery", &batch.secret)?,
                json!({ "alg": "RS256", "typ": "JWT", "kid": account["private_key_id"] }),
                json!({ "iss": email, "sub": email, "aud": "https://bigquery.googleapis.com/" }),
                now,
            )?;
            let url = format!(
                "{}/bigquery/v2/projects/{}/datasets/{}/tables/{}/insertAll",
                services.google,
                part("project"),
                part("dataset"),
                part("table")
            );
            let rows: Vec<_> = batch
                .rows
                .iter()
                .map(|row| json!({ "insertId": row["event_id"], "json": row }))
                .collect();
            let headers = [
                ("authorization", format!("Bearer {token}")),
                ("content-type", "application/json".into()),
            ];
            let headers = headers.each_ref().map(|(name, value)| (*name, &value[..]));
            let answer = web.post(&url, &headers, json!({ "rows": rows }).to_string())?;
            // One wrong row refuses all of them, with a status that says it went well.
            let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
            match answer["insertErrors"]
                .as_array()
                .and_then(|all| all.first())
            {
                None => Ok(()),
                Some(first) => Err(format!("BigQuery refused a row: {}", first["errors"][0])),
            }
        }
        "snowflake" => {
            let key = key_of("snowflake", &batch.secret)?;
            // A locator can have a region behind it, which is no part of the name.
            let (account, user) = (part("account"), part("user").to_uppercase());
            let short = account.split('.').next().unwrap_or(account).to_uppercase();
            let name = format!("{short}.{user}");
            let token = token(
                &key,
                json!({ "alg": "RS256", "typ": "JWT" }),
                json!({ "iss": format!("{name}.{}", fingerprint(&key)), "sub": name }),
                now,
            )?;
            // The same rows have the same id, so Snowflake does not insert them twice.
            let first = batch.rows.first().map_or("", |row| text(row, "event_id"));
            let id = hex_of(&Sha256::digest(format!("{first} {}", batch.rows.len())));
            let url = format!(
                "{}/api/v2/statements?requestId={}-{}-4{}-8{}-{}&retry=true",
                services.snowflake.replace("{}", account),
                &id[..8],
                &id[8..12],
                &id[13..16],
                &id[17..20],
                &id[20..32]
            );
            let names = COLUMNS.map(|(name, _)| name).join(", ");
            let values = COLUMNS.map(|(name, types)| format!("value:{name}::{}", types[2]));
            let statement = format!(
                "INSERT INTO {} ({names}) SELECT {} FROM TABLE(FLATTEN(INPUT => PARSE_JSON(?)))",
                part("table"),
                values.join(", ")
            );
            let body = json!({
                "statement": statement,
                "timeout": 30,
                "database": part("database").to_uppercase(),
                "schema": part("schema").to_uppercase(),
                "warehouse": part("warehouse").to_uppercase(),
                "role": part("role").to_uppercase(),
                "bindings": { "1": { "type": "TEXT", "value": json!(batch.rows).to_string() } },
            });
            let headers = [
                ("authorization", format!("Bearer {token}")),
                (
                    "x-snowflake-authorization-token-type",
                    "KEYPAIR_JWT".to_owned(),
                ),
                ("accept", "application/json".into()),
                ("content-type", "application/json".into()),
            ];
            let headers = headers.each_ref().map(|(name, value)| (*name, &value[..]));
            web.post(&url, &headers, body.to_string()).map(drop)
        }
        _ => {
            let mut headers = vec![("content-type", "application/x-ndjson")];
            if !batch.secret.is_empty() {
                headers.push(("authorization", &batch.secret));
            }
            web.post(part("url"), &headers, lines()).map(drop)
        }
    }
}

/// One round: sends to each warehouse that is due. The database is free meanwhile.
pub fn deliver(
    web: &Web,
    services: &Services,
    now: &(dyn Fn() -> u64 + Sync),
    server: &Server,
) -> Outcome<()> {
    let batches = take(&mut server.database(), now())?;
    std::thread::scope(|scope| {
        let started: Vec<_> = batches
            .iter()
            .map(|batch| {
                (
                    batch,
                    scope.spawn(move || send(web, services, batch, now())),
                )
            })
            .collect();
        for (batch, one) in started {
            let outcome = one.join().unwrap_or_else(|_| Err("internal".into()));
            finish(&mut server.database(), batch, now(), outcome)?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_cannot_change_a_statement() {
        for name in ["", "a b", "a;b", "a\"b", "a`b", "a/b", "a.b"] {
            assert!(check_part("table", name).is_err(), "{name}");
        }
        assert!(check_part("table", "gate_events").is_ok());
        assert!(check_part("account", "org-account.eu-central-1").is_ok());
        assert!(check_part("account", "evil.example/x").is_err());
    }
}
