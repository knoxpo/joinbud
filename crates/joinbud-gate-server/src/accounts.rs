//! People, their sign-in, API keys, and the projects they manage. The rules for features are in
//! `control`; this file decides who a caller is and which scopes exist.
use crate::control::{
    Control, Parts, build, check_integer, check_text, hash_of, private_dependency, problems, sha256,
};
use crate::handler::{Reply, Request, decode, read_body};
use crate::hooks;
use crate::identities::set_seen;
use crate::insight;
use crate::measure;
use crate::pipelines;
use crate::repeats;
use crate::roles::{self, KEY_ROLES, ROLES};
use crate::segments::{SHARED, are_shared, set_shared};
use crate::store::{Failure, Scope, Stream, json as stored, refuse};
use crate::warehouse;
use joinbud_gate::validate_manifest;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

const MINUTE: u64 = 60_000;
const HOUR: u64 = 60 * MINUTE;
/// A session ends after this time without a request.
const IDLE: u64 = 12 * HOUR;
/// A session ends after this time in any case.
pub const SESSION: u64 = 7 * 24 * HOUR;
const LINK: u64 = 72 * HOUR;
const MIN_PASSWORD: usize = 12;

type Outcome<T = Value> = Result<T, Failure>;

/// 256 random bits in hexadecimal.
pub fn secret() -> Outcome<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|error| Failure::Broken(error.to_string()))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

fn digest(password: &str, salt: &str) -> Outcome<String> {
    let mut key = [0; 32];
    // Argon2id with 19 MiB and two passes, as OWASP recommends.
    argon2::Argon2::default()
        .hash_password_into(password.as_bytes(), salt.as_bytes(), &mut key)
        .map_err(|error| Failure::Broken(error.to_string()))?;
    Ok(key.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Hash of a new password. Slow on purpose, so call it before you lock the database.
pub fn hash_password(password: Option<&Value>) -> Outcome<String> {
    let password = password.and_then(Value::as_str).unwrap_or_default();
    if password.chars().count() < MIN_PASSWORD || password.len() > 1024 {
        return refuse("weak-password");
    }
    let salt = secret()?;
    Ok(format!("1:{salt}:{}", digest(password, &salt)?))
}

/// Whether a password fits a stored hash. Takes as long without one, so that the time does not
/// tell whether an account exists.
pub fn check_password(password: &str, hash: Option<&str>) -> Outcome<bool> {
    let mut parts = hash.unwrap_or("1:no such account:").split(':').skip(1);
    let (salt, expected) = (
        parts.next().unwrap_or_default(),
        parts.next().unwrap_or_default(),
    );
    let found = digest(password.get(..1024).unwrap_or(password), salt)?;
    // The comparison looks at every byte.
    let differences = found
        .bytes()
        .zip(expected.bytes())
        .fold(0, |all, (a, b)| all | (a ^ b));
    Ok(found.len() == expected.len() && differences == 0)
}

/// Name of an account as it is stored.
pub fn user_name(value: Option<&Value>) -> Outcome<String> {
    let name = value
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    // Without a colon it can never be mistaken for a key.
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || b"._@+-".contains(&byte);
    if name.is_empty() || name.len() > 64 || !name.bytes().all(allowed) {
        return refuse("invalid");
    }
    Ok(name)
}

/// Name of a project or an environment, which is also part of addresses.
fn place_name(value: Option<&Value>) -> Outcome<&str> {
    let name = value.and_then(Value::as_str).unwrap_or_default();
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || b"._-".contains(&byte);
    if name.len() > 64
        || !name.starts_with(|first: char| first.is_ascii_alphanumeric())
        || !name.bytes().all(allowed)
    {
        return refuse("invalid");
    }
    Ok(name)
}

fn exists(db: &Connection, sql: &str, values: &[&dyn rusqlite::ToSql]) -> Outcome<bool> {
    Ok(db.prepare_cached(sql)?.exists(values)?)
}

/// Whether nobody can administer the server yet.
pub fn needs_setup(db: &Connection) -> Outcome<bool> {
    let sql = "SELECT 1 FROM users WHERE admin AND NOT disabled AND password IS NOT NULL";
    Ok(!exists(db, sql, &[])?)
}

/// Creates a code that sets a password once, replacing an older one. Without a name it is for
/// the first administrator.
pub fn create_link(db: &Connection, user: Option<&str>, now: u64) -> Outcome<String> {
    let code = secret()?;
    db.execute(
        "DELETE FROM links WHERE user IS ?1 OR expires_ms < ?2",
        params![user, now as i64],
    )?;
    let row = params![sha256(code.as_bytes()), user, (now + LINK) as i64];
    db.execute("INSERT INTO links VALUES (?1, ?2, ?3)", row)?;
    let page = if user.is_some() { "join" } else { "setup" };
    // Browsers do not send the part after the hash, so the code reaches no access log.
    Ok(format!("/{page}#code={code}"))
}

/// Records what somebody changed outside of features.
pub fn record(db: &Connection, now: u64, actor: &str, action: &str, detail: &Value) -> Outcome<()> {
    db.execute(
        "INSERT INTO journal (at_ms, actor, action, detail) VALUES (?1, ?2, ?3, ?4)",
        params![now as i64, actor, action, detail.to_string()],
    )?;
    Ok(())
}

/// Starts a session and returns its secret, which is stored only as a hash.
pub fn start_session(db: &Connection, user: &str, now: u64) -> Outcome<String> {
    let id = secret()?;
    db.execute(
        "DELETE FROM sessions WHERE seen_ms < ?1 OR created_ms < ?2",
        [
            now.saturating_sub(IDLE) as i64,
            now.saturating_sub(SESSION) as i64,
        ],
    )?;
    let row = params![sha256(id.as_bytes()), user, now as i64];
    db.execute("INSERT INTO sessions VALUES (?1, ?2, ?3, ?3)", row)?;
    Ok(id)
}

/// Account of a session that has not ended.
pub fn session_user(db: &Connection, id: &str, now: u64) -> Outcome<Option<String>> {
    let hash = sha256(id.as_bytes());
    let found: Option<(String, i64)> = db
        .prepare_cached(
            "SELECT user, seen_ms FROM sessions JOIN users ON name = user
             WHERE hash = ?1 AND NOT disabled AND seen_ms >= ?2 AND created_ms >= ?3",
        )?
        .query_row(
            params![
                hash,
                now.saturating_sub(IDLE) as i64,
                now.saturating_sub(SESSION) as i64
            ],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some((user, seen)) = found else {
        return Ok(None);
    };
    // Once in a while is enough, and spares a write for each request.
    if seen as u64 + MINUTE < now {
        db.execute(
            "UPDATE sessions SET seen_ms = ?1 WHERE hash = ?2",
            params![now as i64, hash],
        )?;
    }
    Ok(Some(user))
}

pub fn end_session(db: &Connection, id: &str) -> Outcome<()> {
    db.execute(
        "DELETE FROM sessions WHERE hash = ?1",
        [sha256(id.as_bytes())],
    )?;
    Ok(())
}

/// Subject of an API key.
pub fn key_subject(db: &Connection, key: &str) -> Outcome<Option<String>> {
    let mut statement = db.prepare_cached("SELECT 'key:' || id FROM keys WHERE hash = ?1")?;
    Ok(statement
        .query_row([sha256(key.as_bytes())], |row| row.get(0))
        .optional()?)
}

/// Stored password hash of an account that may sign in.
pub fn password_of(db: &Connection, user: &str) -> Outcome<Option<String>> {
    let mut statement =
        db.prepare_cached("SELECT password FROM users WHERE name = ?1 AND NOT disabled")?;
    Ok(statement
        .query_row([user], |row| row.get(0))
        .optional()?
        .flatten())
}

/// Uses a code: creates the first administrator, or sets the password of an account. Returns
/// the name.
pub fn use_link(db: &Connection, now: u64, body: &Value, password: &str) -> Outcome<String> {
    let code = body["code"].as_str().unwrap_or_default();
    let found: Option<Option<String>> = db
        .query_row(
            "DELETE FROM links WHERE hash = ?1 AND expires_ms >= ?2 RETURNING user",
            params![sha256(code.as_bytes()), now as i64],
            |row| row.get(0),
        )
        .optional()?;
    let Some(user) = found else {
        return refuse("invalid-link");
    };
    let (name, action) = if let Some(name) = user {
        db.execute(
            "UPDATE users SET password = ?1 WHERE name = ?2",
            [password, &name],
        )?;
        db.execute("DELETE FROM sessions WHERE user = ?1", [&name])?;
        (name, "password.set")
    } else {
        if !needs_setup(db)? {
            return refuse("invalid-link");
        }
        let name = user_name(body.get("name"))?;
        db.execute(
            "INSERT INTO users (name, password, admin) VALUES (?1, ?2, 1)
             ON CONFLICT (name) DO UPDATE SET password = ?2, admin = 1, disabled = 0",
            [&name, password],
        )?;
        (name, "setup")
    };
    record(db, now, &name, action, &json!({}))?;
    Ok(name)
}

/// Replaces a password and ends every other session of the account.
pub fn set_password(
    db: &Connection,
    now: u64,
    user: &str,
    hash: &str,
    session: &str,
) -> Outcome<()> {
    db.execute(
        "UPDATE users SET password = ?1 WHERE name = ?2",
        [hash, user],
    )?;
    db.execute(
        "DELETE FROM sessions WHERE user = ?1 AND hash <> ?2",
        [user, &sha256(session.as_bytes())],
    )?;
    record(db, now, user, "password.set", &json!({}))
}

pub fn is_admin(db: &Connection, user: &str) -> Outcome<bool> {
    exists(
        db,
        "SELECT 1 FROM users WHERE name = ?1 AND admin AND NOT disabled",
        &[&user],
    )
}

/// Name and rights of a signed-in person.
pub fn describe(db: &Connection, user: &str) -> Outcome {
    Ok(json!({ "name": user, "admin": is_admin(db, user)? }))
}

/// Whether somebody may change the definitions: an organization admin of all environments.
fn defines(db: &Connection, user: &str, project: &str) -> Outcome<bool> {
    exists(
        db,
        "SELECT 1 FROM grants WHERE subject = ?1 AND project = ?2 AND environment = ''
         AND tenant IN ('', '*') AND role = 'organization-admin'",
        &[&user, &project],
    )
}

/// Every place of a project where something was published.
fn published(db: &Connection, project: &str) -> Outcome<Vec<Scope>> {
    let mut statement = db.prepare_cached(
        "SELECT DISTINCT environment, tenant FROM revisions WHERE project = ?1
         ORDER BY environment, tenant",
    )?;
    let rows = statement.query_map([project], |row| {
        Ok(Scope {
            project: project.into(),
            environment: row.get(0)?,
            tenant: Some(row.get(1)?).filter(|tenant: &String| !tenant.is_empty()),
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn may_read(db: &Connection, user: &str, scope: &Scope) -> Outcome<bool> {
    Ok(roles::granted(db, user, scope)?.contains(&"read"))
}

/// Whether somebody may read the definitions, as in any environment.
fn reads(db: &Connection, user: &str, project: &str) -> Outcome<bool> {
    let sql = "SELECT name FROM environments WHERE project = ?1";
    for environment in names(db, sql, &[&project])? {
        let scope = Scope {
            project: project.into(),
            environment,
            tenant: None,
        };
        if may_read(db, user, &scope)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn collect_attributes(condition: &Value, found: &mut BTreeSet<String>) {
    match condition {
        Value::Array(list) => list.iter().for_each(|one| collect_attributes(one, found)),
        Value::Object(parts) => {
            if let Some(name) = parts.get("attribute").and_then(Value::as_str) {
                found.insert(name.into());
                return;
            }
            parts
                .values()
                .for_each(|one| collect_attributes(one, found));
        }
        _ => {}
    }
}

/// Published rules and segments that use an attribute, by its name, in the environments somebody
/// may read. Shared segments are in the environment `*`.
/// Without an environment, the conditions of a lab in the definitions. Tenants have no conditions.
fn attribute_uses(db: &Connection, user: &str, project: &str) -> Outcome {
    let mut uses: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    let mut add = |what: (&str, &str), environment: Option<&str>, conditions: &[&Value]| {
        let mut found = BTreeSet::new();
        for condition in conditions {
            collect_attributes(condition, &mut found);
        }
        for name in found {
            let place = json!({ what.0: what.1, "environment": environment });
            uses.entry(name).or_default().push(place);
        }
    };
    if defines(db, user, project)? || reads(db, user, project)? {
        let sql = "SELECT manifest FROM projects WHERE name = ?1";
        let text: String = db.query_row(sql, [project], |row| row.get(0))?;
        for (feature, definition) in stored(&text)?["features"].as_object().into_iter().flatten() {
            add(
                ("feature", feature),
                None,
                &[&definition["labs"]["eligibility"]],
            );
        }
    }
    for scope in published(db, project)? {
        if scope.tenant.is_some() || !may_read(db, user, &scope)? {
            continue;
        }
        let newest = (Stream { db, scope: &scope }).newest()?.unwrap_or_default();
        for (feature, policy) in newest["content"].as_object().into_iter().flatten() {
            let rules = policy["ruleAssignments"].as_array();
            let mut conditions = vec![&policy["eligibility"], &policy["entitlement"]];
            conditions.extend(rules.into_iter().flatten().map(|rule| &rule["if"]));
            add(("feature", feature), Some(&scope.environment), &conditions);
        }
        for (name, segment) in newest["segments"].as_object().into_iter().flatten() {
            add(
                ("segment", name),
                Some(&scope.environment),
                &[&segment["if"]],
            );
        }
    }
    Ok(json!(uses))
}

/// Decides whether the uses of a feature are counted from now on. Earlier counts stay.
fn set_recorded(db: &Connection, project: &str, body: &Value) -> Outcome {
    let feature = check_text(body.get("feature"), 256)?;
    let Some(recorded) = body["recorded"].as_bool() else {
        return refuse("invalid");
    };
    if recorded {
        let sql = "DELETE FROM unrecorded WHERE project = ?1 AND feature = ?2";
        db.execute(sql, [project, feature])?;
    } else if exists(
        db,
        "SELECT 1 FROM projects, json_each(manifest, '$.features') WHERE name = ?1 AND key = ?2",
        &[&project, &feature],
    )? {
        let sql = "INSERT OR IGNORE INTO unrecorded VALUES (?1, ?2)";
        db.execute(sql, [project, feature])?;
    } else {
        return refuse("not-found");
    }
    Ok(json!({ "project": project, "feature": feature, "recorded": recorded }))
}

/// Tests that one environment can have, and bytes that one can have.
const TESTS: usize = 200;
const TEST_BYTES: usize = 32 * 1024;

/// Checks the person a test describes, with the values expected for them. Whether the values fit
/// their features is seen when the test runs, because definitions change after it is saved.
fn check_test(body: &Value) -> Outcome<()> {
    let within = |value: &Value, names: &[&str]| {
        value
            .as_object()
            .is_some_and(|parts| parts.keys().all(|name| names.contains(&name.as_str())))
    };
    let context = &body["context"];
    let known = [
        "subjectId",
        "anonymousId",
        "tenantId",
        "channel",
        "capabilities",
        "attributes",
        "nowMs",
    ];
    let expected = body["expect"]
        .as_object()
        .is_some_and(|all| !all.is_empty());
    let map = |value: &Value| value.is_null() || value.is_object();
    if !within(body, &["context", "preferences", "expect"])
        || !within(context, &known)
        || !expected
        || !map(&body["preferences"])
        || !map(&context["attributes"])
        || body.to_string().len() > TEST_BYTES
    {
        return refuse("invalid");
    }
    for name in &known[..4] {
        if let Some(value) = context.get(*name) {
            check_text(Some(value), 256)?;
        }
    }
    if let Some(time) = context.get("nowMs") {
        check_integer(Some(time), 0, 8_640_000_000_000_000)?;
    }
    match &context["capabilities"] {
        Value::Null => {}
        Value::Array(list) => {
            for one in list {
                check_text(Some(one), 256)?;
            }
        }
        _ => return refuse("invalid"),
    }
    Ok(())
}

/// Lists, saves or removes the tests of an environment. One that names a tenant is only for people
/// who may read that tenant, because its values reveal what the tenant configured.
fn tests(
    db: &Connection,
    request: &Request<'_>,
    by: &str,
    scope: &Scope,
    name: Option<&str>,
) -> Outcome {
    let of = |tenant: String| Scope {
        tenant: Some(tenant).filter(|tenant| !tenant.is_empty()),
        ..scope.clone()
    };
    let place = [&scope.project, &scope.environment];
    if !may_read(db, by, scope)? {
        return refuse("denied");
    }
    let Some(name) = name else {
        if request.method != "GET" {
            return refuse("not-found");
        }
        let mut statement = db.prepare_cached(
            "SELECT name, tenant, body, saved_by, at_ms FROM tests
             WHERE project = ?1 AND environment = ?2 ORDER BY name",
        )?;
        let rows = statement
            .query_map(place, |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, i64>(4)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let mut list = Vec::new();
        for (name, tenant, body, saved_by, at) in rows {
            if may_read(db, by, &of(tenant))? {
                let mut test = stored(&body)?;
                test["name"] = name.into();
                test["savedBy"] = saved_by.into();
                test["atMs"] = at.into();
                list.push(test);
            }
        }
        return Ok(list.into());
    };
    if !roles::granted(db, by, scope)?.contains(&"draft") {
        return refuse("denied");
    }
    let old: Option<String> = db
        .query_row(
            "SELECT tenant FROM tests WHERE project = ?1 AND environment = ?2 AND name = ?3",
            [&scope.project, &scope.environment, name],
            |row| row.get(0),
        )
        .optional()?;
    // Somebody who cannot see a test must not replace it either.
    if let Some(tenant) = &old
        && !may_read(db, by, &of(tenant.clone()))?
    {
        return refuse("exists");
    }
    let detail =
        json!({ "project": scope.project, "environment": scope.environment, "test": name });
    let action = match request.method {
        "PUT" => {
            check_text(Some(&name.into()), 128)?;
            let body = read_body(request)?;
            check_test(&body)?;
            let tenant = body["context"]["tenantId"].as_str().unwrap_or_default();
            if !may_read(db, by, &of(tenant.into()))? {
                return refuse("denied");
            }
            let sql = "SELECT 1 FROM environments WHERE project = ?1 AND name = ?2";
            if !exists(db, sql, &[place[0], place[1]])? {
                return refuse("not-found");
            }
            let count: i64 = db.query_row(
                "SELECT COUNT(*) FROM tests WHERE project = ?1 AND environment = ?2",
                place,
                |row| row.get(0),
            )?;
            if old.is_none() && count >= TESTS as i64 {
                return refuse("limit");
            }
            db.execute(
                "INSERT OR REPLACE INTO tests VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    scope.project,
                    scope.environment,
                    name,
                    tenant,
                    body.to_string(),
                    by,
                    request.now as i64
                ],
            )?;
            "test.save"
        }
        "DELETE" if old.is_some() => {
            db.execute(
                "DELETE FROM tests WHERE project = ?1 AND environment = ?2 AND name = ?3",
                [&scope.project, &scope.environment, name],
            )?;
            "test.remove"
        }
        _ => return refuse("not-found"),
    };
    record(db, request.now, by, action, &detail)?;
    Ok(json!({}))
}

fn names(db: &Connection, sql: &str, values: &[&dyn rusqlite::ToSql]) -> Outcome<Vec<String>> {
    let mut statement = db.prepare_cached(sql)?;
    let rows = statement.query_map(values, |row| row.get(0))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Projects somebody has a role in and open ones, or all of them for an administrator.
fn overview(db: &Connection, user: &str) -> Outcome {
    let admin = is_admin(db, user)?;
    let mut projects = Vec::new();
    for project in names(
        db,
        "SELECT name FROM projects WHERE ?2 OR open
         OR EXISTS (SELECT 1 FROM grants WHERE subject = ?1 AND project = name) ORDER BY name",
        &[&user, &admin],
    )? {
        let mut statement = db.prepare_cached(
            // Shared segments need what the strictest environment does.
            "SELECT name, iif(name = '*', MAX(approvals) OVER (), approvals),
               iif(name = '*', MAX(reviewed_members) OVER (), reviewed_members),
               (SELECT json_object('days', days, 'attributes', json(attributes)) FROM seen
                WHERE project = ?1 AND environment = name)
             FROM environments WHERE project = ?1 ORDER BY rowid",
        )?;
        let environments = statement
            .query_map([&project], |row| {
                let mut place = json!({
                    "name": row.get::<_, String>(0)?,
                    "approvals": row.get::<_, i64>(1)?,
                    "reviewedMembers": row.get::<_, bool>(2)?,
                });
                // How it keeps the people it sees, if it does.
                if let Some(seen) = row.get::<_, Option<String>>(3)? {
                    place["seen"] = serde_json::from_str(&seen).unwrap_or_default();
                }
                Ok(place)
            })?
            .collect::<Result<Vec<_>, _>>()?;
        // Not an environment, but the segments that all of them share.
        let (shared, environments): (Vec<_>, Vec<_>) = environments
            .into_iter()
            .partition(|one: &Value| one["name"] == SHARED);
        let tenants = names(
            db,
            "SELECT name FROM tenants WHERE project = ?1 AND (?3 OR EXISTS
               (SELECT 1 FROM grants WHERE subject = ?2 AND grants.project = ?1
                AND tenant IN ('*', name))) ORDER BY name",
            &[&project, &user, &admin],
        )?;
        let (owner, open, stale_days) = db.query_row(
            "SELECT owner, open, stale_days FROM projects WHERE name = ?1",
            [&project],
            |row| {
                Ok((
                    row.get::<_, Option<String>>(0)?,
                    row.get::<_, bool>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            },
        )?;
        projects.push(json!({
            "name": project,
            "owner": owner,
            "open": open,
            "staleDays": stale_days,
            "environments": environments,
            "sharedSegments": shared.first(),
            "tenants": tenants,
            "defines": defines(db, user, &project)?,
        }));
    }
    Ok(json!({ "projects": projects, "roles": ROLES, "keyRoles": KEY_ROLES }))
}

pub fn grants(db: &Connection, subject: &str) -> Outcome<Vec<Value>> {
    let mut statement = db.prepare_cached(
        "SELECT project, environment, tenant, role FROM grants WHERE subject = ?1
         ORDER BY project, environment, tenant, role",
    )?;
    let rows = statement.query_map([subject], |row| {
        Ok(json!({
            "project": row.get::<_, String>(0)?,
            "environment": row.get::<_, String>(1)?,
            "tenant": row.get::<_, String>(2)?,
            "role": row.get::<_, String>(3)?,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Gives a role. An empty environment stands for all, an empty tenant for the project itself and
/// `*` for the project with every tenant.
fn grant(db: &Connection, subject: &str, body: &Value, allowed: &[&str]) -> Outcome {
    let text = |name: &str| body[name].as_str().unwrap_or_default();
    let (project, environment) = (text("project"), text("environment"));
    let (tenant, role) = (text("tenant"), text("role"));
    if !allowed.contains(&role) || (role == "tenant-admin" && tenant.is_empty()) {
        return refuse("invalid");
    }
    let known = exists(
        db,
        "SELECT 1 FROM projects WHERE name = ?1
         AND (?2 = '' OR EXISTS (SELECT 1 FROM environments WHERE project = ?1 AND name = ?2))
         AND (?3 IN ('', '*') OR EXISTS (SELECT 1 FROM tenants WHERE project = ?1 AND name = ?3))",
        &[&project, &environment, &tenant],
    )?;
    if !known {
        return refuse("not-found");
    }
    db.execute(
        "INSERT OR IGNORE INTO grants VALUES (?1, ?2, ?3, ?4, ?5)",
        [subject, project, environment, tenant, role],
    )?;
    Ok(json!({
        "subject": subject, "project": project, "environment": environment, "tenant": tenant,
        "role": role,
    }))
}

/// Checks new definitions against everything that is published, and stores them.
fn define(db: &Connection, now: u64, project: &str, body: &Value) -> Outcome<(Value, Value)> {
    let old: String = db.query_row(
        "SELECT manifest FROM projects WHERE name = ?1",
        [project],
        |row| row.get(0),
    )?;
    let old = stored(&old)?;
    if body["digest"] != hash_of(&old).as_str() {
        return refuse("conflict");
    }
    let definitions = &body["definitions"];
    let manifest = validate_manifest(definitions)
        .map_err(|error| Failure::Refused("invalid", problems(error)))?;
    if let Some(feature) = private_dependency(&manifest) {
        // Clients could not decide the public feature.
        let issue = json!({ "path": format!("features.{feature}.requires"), "code": "visibility" });
        return Err(Failure::Refused("invalid", vec![issue]));
    }
    let mut unfit = Vec::new();
    for scope in published(db, project)? {
        let Some(newest) = (Stream { db, scope: &scope }).newest()? else {
            continue;
        };
        let part = |name: &str| newest[name].as_object().cloned().unwrap_or_default();
        let (_, issues) = build(
            &scope,
            &manifest,
            1,
            &Parts {
                content: &part("content"),
                segments: &newest["config"]["segments"],
                kills: &part("kills"),
            },
            None,
            now,
        );
        unfit.extend(issues.into_iter().map(|mut issue| {
            issue["environment"] = scope.environment.as_str().into();
            if let Some(tenant) = &scope.tenant {
                issue["tenantId"] = tenant.as_str().into();
            }
            issue
        }));
    }
    if !unfit.is_empty() {
        unfit.truncate(100);
        return Err(Failure::Refused("in-use", unfit));
    }
    db.execute(
        "UPDATE projects SET manifest = ?1 WHERE name = ?2",
        [&definitions.to_string(), project],
    )?;
    // A feature that returns later is recorded again.
    db.execute(
        "DELETE FROM unrecorded WHERE project = ?1 AND feature NOT IN
         (SELECT key FROM projects, json_each(manifest, '$.features') WHERE name = ?1)",
        [project],
    )?;
    let keys = |definitions: &Value| {
        definitions["features"]
            .as_object()
            .cloned()
            .unwrap_or_default()
    };
    let (before, after) = (keys(&old), keys(definitions));
    let only = |some: &Map<String, Value>, other: &Map<String, Value>| {
        some.keys()
            .filter(|key| !other.contains_key(*key))
            .cloned()
            .collect::<Vec<_>>()
    };
    let changed = after
        .iter()
        .filter(|(key, one)| before.get(*key).is_some_and(|old| old != *one));
    let detail = json!({
        "project": project,
        "added": only(&after, &before),
        "removed": only(&before, &after),
        "changed": changed.map(|(key, _)| key).collect::<Vec<_>>(),
    });
    Ok((json!({ "digest": hash_of(definitions) }), detail))
}

/// Answers a request below `/admin` from a signed-in person. `path` starts after that.
pub fn handle(db: &Connection, request: &Request<'_>, by: &str) -> Outcome<Reply> {
    let now = request.now;
    let parts = request
        .path
        .split('/')
        .map(decode)
        .collect::<Result<Vec<_>, _>>()?;
    let parts: Vec<&str> = parts.iter().map(String::as_str).skip(1).collect();
    let method = request.method;
    // What everybody with a role may use.
    match (method, &parts[..]) {
        ("GET", ["overview"]) => return overview(db, by).map(Reply::ok),
        ("GET", ["access", project, environment, rest @ ..]) if rest.len() < 2 => {
            let scope = Scope {
                project: (*project).into(),
                environment: (*environment).into(),
                tenant: rest.first().map(|tenant| (*tenant).to_owned()),
            };
            return Ok(Reply::ok(roles::granted(db, by, &scope)?.into()));
        }
        (_, ["projects", project, "definitions"]) => {
            let may = defines(db, by, project)?;
            if !may && (method != "GET" || !reads(db, by, project)?) {
                return refuse("denied");
            }
            if method == "GET" {
                let sql = "SELECT manifest FROM projects WHERE name = ?1";
                let text: String = db.query_row(sql, [project], |row| row.get(0))?;
                let definitions = stored(&text)?;
                let digest = hash_of(&definitions);
                return Ok(Reply::ok(
                    json!({ "definitions": definitions, "digest": digest }),
                ));
            }
            if method == "PUT" {
                let (answer, detail) = define(db, now, project, &read_body(request)?)?;
                record(db, now, by, "definitions.change", &detail)?;
                return Ok(Reply::ok(answer));
            }
        }
        ("GET", ["projects", project, "metrics"]) => {
            if !defines(db, by, project)? && !reads(db, by, project)? {
                return refuse("denied");
            }
            return measure::list_metrics(db, project).map(Reply::ok);
        }
        ("PUT" | "DELETE", ["projects", project, "metrics", name]) => {
            if !defines(db, by, project)? {
                return refuse("denied");
            }
            let (action, detail) = if method == "PUT" {
                let body = read_body(request)?;
                (
                    "metric.save",
                    measure::save_metric(db, project, name, &body)?,
                )
            } else {
                ("metric.remove", measure::remove_metric(db, project, name)?)
            };
            record(db, now, by, action, &detail)?;
            return Ok(Reply::ok(json!({})));
        }
        ("GET", ["projects", project, "pipelines"]) => {
            if !defines(db, by, project)? && !reads(db, by, project)? {
                return refuse("denied");
            }
            return pipelines::list_pipelines(db, project).map(Reply::ok);
        }
        ("PUT" | "DELETE", ["projects", project, "pipelines", name]) => {
            if !defines(db, by, project)? {
                return refuse("denied");
            }
            let (action, detail) = if method == "PUT" {
                let body = read_body(request)?;
                (
                    "pipeline.save",
                    pipelines::save_pipeline(db, project, name, &body)?,
                )
            } else {
                (
                    "pipeline.remove",
                    pipelines::remove_pipeline(db, project, name)?,
                )
            };
            record(db, now, by, action, &detail)?;
            return Ok(Reply::ok(json!({})));
        }
        (_, ["projects", project, "releases", rest @ ..]) => {
            // Each environment decides what somebody may do there.
            let control = Control { db, by, now };
            let answer = match (method, rest) {
                ("GET", []) => control.releases(project),
                ("POST", []) => control.start_release(project, &read_body(request)?),
                ("POST", [id, "continue"]) => {
                    read_body(request).and_then(|_| control.continue_release(project, id))
                }
                ("POST", [id, "stop"]) => control.stop_release(project, id, &read_body(request)?),
                _ => refuse("not-found"),
            };
            return answer.map(Reply::ok);
        }
        ("GET", ["projects", project, "attributes"]) => {
            return attribute_uses(db, by, project).map(Reply::ok);
        }
        ("GET", ["projects", project, "audit"]) => {
            return insight::audit(db, by, project, request.query).map(Reply::ok);
        }
        ("GET", ["projects", project, "actors", rest @ ..]) if rest.len() < 2 => {
            if !defines(db, by, project)? && !reads(db, by, project)? {
                return refuse("denied");
            }
            return match rest.first() {
                Some(name) => insight::actor(db, by, project, name),
                None => insight::actors(db, by, project),
            }
            .map(Reply::ok);
        }
        ("GET", ["projects", project, "calendar"]) => {
            if !defines(db, by, project)? && !reads(db, by, project)? {
                return refuse("denied");
            }
            let wanted = insight::Filters::read(request.query)?;
            let time = |name: &str| wanted.number(name).map(Value::from);
            let (since, until) = (time("since"), time("until"));
            return repeats::calendar(db, by, project, since.as_ref(), until.as_ref(), now)
                .map(Reply::ok);
        }
        // Only a calculation, for whoever is signed in.
        ("POST", ["repeats"]) => {
            return repeats::preview(&read_body(request)?, now).map(Reply::ok);
        }
        ("GET", ["projects", project, "changes"]) => {
            if !defines(db, by, project)? && !reads(db, by, project)? {
                return refuse("denied");
            }
            return insight::changes(db, by, project).map(Reply::ok);
        }
        ("GET", ["projects", project, "unrecorded"]) => {
            if !defines(db, by, project)? && !reads(db, by, project)? {
                return refuse("denied");
            }
            let sql = "SELECT feature FROM unrecorded WHERE project = ?1 ORDER BY feature";
            return Ok(Reply::ok(names(db, sql, &[project])?.into()));
        }
        ("PUT", ["projects", project, "unrecorded"]) => {
            if !defines(db, by, project)? {
                return refuse("denied");
            }
            let detail = set_recorded(db, project, &read_body(request)?)?;
            record(db, now, by, "recording.change", &detail)?;
            return Ok(Reply::ok(json!({})));
        }
        (
            _,
            [
                "projects",
                project,
                "environments",
                environment,
                "tests",
                rest @ ..,
            ],
        ) if rest.len() < 2 => {
            let scope = Scope {
                project: (*project).into(),
                environment: (*environment).into(),
                tenant: None,
            };
            return tests(db, request, by, &scope, rest.first().copied()).map(Reply::ok);
        }
        _ => {}
    }
    if !is_admin(db, by)? {
        return refuse("denied");
    }
    if method == "GET" {
        return match &parts[..] {
            ["users"] => list_users(db),
            ["keys"] => list_keys(db),
            ["projects", project, "hooks"] => hooks::list(db, project),
            [
                "projects",
                project,
                "environments",
                environment,
                "warehouse",
            ] => warehouse::read(db, project, environment).map(|one| json!({ "warehouse": one })),
            ["journal"] => journal(db, &insight::Filters::read(request.query)?),
            _ => refuse("not-found"),
        }
        .map(Reply::ok);
    }
    let body = read_body(request)?;
    let (action, detail, answer) = match (method, &parts[..]) {
        ("POST", ["projects"]) => create_project(db, by, &body)?,
        ("PUT", ["projects", project]) => {
            let Some(open) = body["open"].as_bool() else {
                return refuse("invalid");
            };
            let owner = match &body["owner"] {
                Value::Null => None,
                name => Some(user_name(Some(name))?),
            };
            let stale = match body.get("staleDays") {
                None => None,
                days => Some(check_integer(days, 1, 3_650)? as i64),
            };
            require_project(db, project)?;
            if let Some(owner) = &owner
                && !exists(db, "SELECT 1 FROM users WHERE name = ?1", &[owner])?
            {
                return refuse("not-found");
            }
            db.execute(
                "UPDATE projects SET owner = ?2, open = ?3, stale_days = ifnull(?4, stale_days)
                 WHERE name = ?1",
                params![project, owner, open, stale],
            )?;
            let mut detail = json!({ "project": project, "owner": owner, "open": open });
            if let Some(days) = stale {
                detail["staleDays"] = days.into();
            }
            ("project.change", detail, json!({}))
        }
        ("PUT", ["projects", project, "environments", name]) => {
            let approvals = check_integer(body.get("approvals"), 0, 20)?;
            let reviewed = match body.get("reviewedMembers") {
                None => None,
                Some(Value::Bool(reviewed)) => Some(*reviewed),
                _ => return refuse("invalid"),
            };
            require_project(db, project)?;
            let name = json!(name);
            if name != SHARED || !are_shared(db, project)? {
                place_name(Some(&name))?;
            }
            db.execute(
                "INSERT INTO environments (project, name, approvals, reviewed_members)
                 VALUES (?1, ?2, ?3, ifnull(?4, 0))
                 ON CONFLICT (project, name) DO UPDATE
                 SET approvals = ?3, reviewed_members = ifnull(?4, reviewed_members)",
                params![project, name.as_str(), approvals as i64, reviewed],
            )?;
            let mut detail =
                json!({ "project": project, "environment": name, "approvals": approvals });
            if let Some(reviewed) = reviewed {
                detail["reviewedMembers"] = reviewed.into();
            }
            ("environment.set", detail, json!({}))
        }
        ("PUT", ["projects", project, "environments", name, "seen"]) => {
            let detail = set_seen(db, project, name, &body, now)?;
            ("seen.change", detail, json!({}))
        }
        ("PUT", ["projects", project, "segments"]) => {
            let Some(shared) = body["shared"].as_bool() else {
                return refuse("invalid");
            };
            require_project(db, project)?;
            set_shared(db, project, shared)?;
            let detail = json!({ "project": project, "shared": shared });
            ("segments.change", detail, json!({}))
        }
        ("POST", ["projects", project, "hooks"]) => {
            require_project(db, project)?;
            let (detail, answer) = hooks::save(db, project, None, &body)?;
            ("webhook.save", detail, answer)
        }
        ("PUT", ["projects", project, "hooks", id]) => {
            let (detail, answer) = hooks::save(db, project, Some(id), &body)?;
            ("webhook.save", detail, answer)
        }
        ("DELETE", ["projects", project, "hooks", id]) => {
            ("webhook.remove", hooks::remove(db, project, id)?, json!({}))
        }
        ("POST", ["projects", project, "hooks", id, "test"]) => (
            "webhook.test",
            hooks::test(db, project, id, by, now)?,
            json!({}),
        ),
        (
            "PUT",
            [
                "projects",
                project,
                "environments",
                environment,
                "warehouse",
            ],
        ) => {
            let detail = warehouse::save(db, project, environment, &body, now)?;
            ("warehouse.save", detail, json!({}))
        }
        (
            "DELETE",
            [
                "projects",
                project,
                "environments",
                environment,
                "warehouse",
            ],
        ) => {
            let detail = warehouse::remove(db, project, environment)?;
            ("warehouse.remove", detail, json!({}))
        }
        (
            "POST",
            [
                "projects",
                project,
                "environments",
                environment,
                "warehouse",
                "test",
            ],
        ) => {
            let detail = warehouse::test(db, project, environment, now)?;
            ("warehouse.test", detail, json!({}))
        }
        ("POST", ["projects", project, "tenants"]) => {
            let name = check_text(body.get("name"), 256)?;
            // These have a meaning in roles or in addresses.
            if ["*", ".", ".."].contains(&name) {
                return refuse("invalid");
            }
            require_project(db, project)?;
            let sql = "INSERT OR IGNORE INTO tenants VALUES (?1, ?2)";
            if db.execute(sql, [project, name])? == 0 {
                return refuse("exists");
            }
            (
                "tenant.create",
                json!({ "project": project, "tenant": name }),
                json!({}),
            )
        }
        ("POST", ["users"]) => {
            let name = user_name(body.get("name"))?;
            let admin = body["admin"] == true;
            let sql = "INSERT OR IGNORE INTO users (name, admin) VALUES (?1, ?2)";
            if db.execute(sql, params![name, admin])? == 0 {
                return refuse("exists");
            }
            let link = create_link(db, Some(&name), now)?;
            (
                "user.create",
                json!({ "user": name, "admin": admin }),
                json!({ "link": link }),
            )
        }
        ("PUT", ["users", name]) => {
            let (Some(admin), Some(disabled)) =
                (body["admin"].as_bool(), body["disabled"].as_bool())
            else {
                return refuse("invalid");
            };
            let sql = "UPDATE users SET admin = ?2, disabled = ?3 WHERE name = ?1";
            if db.execute(sql, params![name, admin, disabled])? == 0 {
                return refuse("not-found");
            }
            if needs_setup(db)? {
                return refuse("last-admin");
            }
            if disabled {
                db.execute("DELETE FROM sessions WHERE user = ?1", [name])?;
                db.execute("DELETE FROM links WHERE user = ?1", [name])?;
            }
            (
                "user.change",
                json!({ "user": name, "admin": admin, "disabled": disabled }),
                json!({}),
            )
        }
        ("POST", ["users", name, "link"]) => {
            if !exists(
                db,
                "SELECT 1 FROM users WHERE name = ?1 AND NOT disabled",
                &[name],
            )? {
                return refuse("not-found");
            }
            let link = create_link(db, Some(name), now)?;
            (
                "user.link",
                json!({ "user": name }),
                json!({ "link": link }),
            )
        }
        ("POST", ["users", name, "roles"]) => {
            if !exists(db, "SELECT 1 FROM users WHERE name = ?1", &[name])? {
                return refuse("not-found");
            }
            ("role.grant", grant(db, name, &body, ROLES)?, json!({}))
        }
        ("DELETE", ["users", name, "roles"]) => {
            let text = |field: &str| body[field].as_str().unwrap_or_default();
            let gone = db.execute(
                "DELETE FROM grants WHERE subject = ?1 AND project = ?2 AND environment = ?3
                 AND tenant = ?4 AND role = ?5",
                [
                    name,
                    text("project"),
                    text("environment"),
                    text("tenant"),
                    text("role"),
                ],
            )?;
            if gone == 0 {
                return refuse("not-found");
            }
            let mut detail = body.clone();
            detail["subject"] = (*name).into();
            ("role.revoke", detail, json!({}))
        }
        ("POST", ["keys"]) => {
            let name = check_text(body.get("name"), 64)?;
            // A key that leaks reaches one environment.
            check_text(body.get("environment"), 256)?;
            let id = secret()?[..16].to_owned();
            let key = format!("gate_{}", secret()?);
            db.execute(
                "INSERT INTO keys VALUES (?1, ?2, ?3, ?4, ?5)",
                params![id, name, sha256(key.as_bytes()), by, now as i64],
            )?;
            let mut detail = grant(db, &format!("key:{id}"), &body, KEY_ROLES)?;
            detail["name"] = name.into();
            ("key.create", detail, json!({ "id": id, "key": key }))
        }
        ("DELETE", ["keys", id]) => {
            if db.execute("DELETE FROM keys WHERE id = ?1", [id])? == 0 {
                return refuse("not-found");
            }
            db.execute("DELETE FROM grants WHERE subject = 'key:' || ?1", [id])?;
            (
                "key.revoke",
                json!({ "subject": format!("key:{id}") }),
                json!({}),
            )
        }
        _ => return refuse("not-found"),
    };
    record(db, now, by, action, &detail)?;
    Ok(Reply::ok(answer))
}

fn require_project(db: &Connection, name: &str) -> Outcome<()> {
    if exists(db, "SELECT 1 FROM projects WHERE name = ?1", &[&name])? {
        Ok(())
    } else {
        refuse("not-found")
    }
}

/// A new project has an environment to try things in, and one that needs a review.
fn create_project(
    db: &Connection,
    by: &str,
    body: &Value,
) -> Outcome<(&'static str, Value, Value)> {
    let name = place_name(body.get("name"))?;
    // `defineFeatures` uses this identifier unless the code says otherwise.
    let id = body
        .get("id")
        .map_or(Ok("default"), |id| check_text(Some(id), 256))?;
    let definitions = json!({ "schemaVersion": 1, "id": id, "attributes": {}, "features": {} });
    let sql = "INSERT OR IGNORE INTO projects (name, manifest, owner) VALUES (?1, ?2, ?3)";
    if db.execute(sql, [name, &definitions.to_string(), by])? == 0 {
        return refuse("exists");
    }
    for (environment, approvals) in [("development", 0), ("production", 1)] {
        db.execute(
            "INSERT INTO environments (project, name, approvals) VALUES (?1, ?2, ?3)",
            params![name, environment, approvals],
        )?;
    }
    db.execute(
        "INSERT INTO grants VALUES (?1, ?2, '', '*', 'organization-admin')",
        [by, name],
    )?;
    Ok(("project.create", json!({ "project": name }), json!({})))
}

fn list_users(db: &Connection) -> Outcome {
    let mut statement =
        db.prepare("SELECT name, admin, disabled, password IS NULL FROM users ORDER BY name")?;
    let users = statement
        .query_map([], |row| {
            Ok(json!({
                "name": row.get::<_, String>(0)?,
                "admin": row.get::<_, bool>(1)?,
                "disabled": row.get::<_, bool>(2)?,
                "invited": row.get::<_, bool>(3)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let with_roles = users.into_iter().map(|mut user| {
        user["grants"] = grants(db, user["name"].as_str().unwrap_or_default())?.into();
        Ok(user)
    });
    with_roles.collect()
}

fn list_keys(db: &Connection) -> Outcome {
    let mut statement =
        db.prepare("SELECT id, name, created_by, created_ms FROM keys ORDER BY created_ms, id")?;
    let keys = statement
        .query_map([], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "name": row.get::<_, String>(1)?,
                "createdBy": row.get::<_, String>(2)?,
                "createdMs": row.get::<_, i64>(3)?,
            }))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let with_roles = keys.into_iter().map(|mut key| {
        let subject = format!("key:{}", key["id"].as_str().unwrap_or_default());
        key["grants"] = grants(db, &subject)?.into();
        Ok(key)
    });
    with_roles.collect()
}

/// The newest 100 entries before an identifier that fit the filters.
fn journal(db: &Connection, wanted: &insight::Filters) -> Outcome {
    let mut statement = db.prepare(
        "SELECT id, at_ms, actor, action, detail FROM journal WHERE id < ?1
         AND (?2 = '[]' OR actor IN (SELECT value FROM json_each(?2)))
         AND (?3 = '[]' OR action IN (SELECT value FROM json_each(?3)))
         AND at_ms >= ?4 AND at_ms < ?5
         ORDER BY id DESC LIMIT 100",
    )?;
    let one_of = |name: &str| json!(wanted.values(name)).to_string();
    let limit = |name: &str| wanted.number(name);
    let rows = statement
        .query_map(
            params![
                limit("before").unwrap_or(i64::MAX),
                one_of("actor"),
                one_of("action"),
                limit("since").unwrap_or(0),
                limit("until").unwrap_or(i64::MAX),
            ],
            |row| {
                let entry = json!({
                    "id": row.get::<_, i64>(0)?,
                    "atMs": row.get::<_, i64>(1)?,
                    "actor": row.get::<_, String>(2)?,
                    "action": row.get::<_, String>(3)?,
                });
                Ok((entry, row.get::<_, String>(4)?))
            },
        )?
        .collect::<Result<Vec<_>, _>>()?;
    let entries = rows.into_iter().map(|(mut entry, detail)| {
        entry["detail"] = stored(&detail)?;
        Ok(entry)
    });
    entries.collect()
}
