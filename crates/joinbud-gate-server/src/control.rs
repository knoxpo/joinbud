//! The control plane of `packages/gate/server/src/control.ts`, on SQLite. Both replay the
//! fixtures in `spec/gate/v1/control`, so a rule that changes here changes there too.
//!
//! The caller runs each action in one transaction that locks the database for writing. Nothing
//! can come between reading the state, deciding and writing, so there is nothing to try again.
use crate::roles;
use crate::store::{self, Failure, Scope, Stream, refuse};
use joinbud_gate::{
    Candidate, Manifest, canonical_json, diff_policies, equal, simulate, validate_config,
    validate_manifest, validate_tenant_config,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};

type Fields = Map<String, Value>;
type Outcome<T = Value> = Result<T, Failure>;

const PAGE: i64 = 100;
const MAX_INTEGER: u64 = 9_007_199_254_740_991;
/// Latest time a JavaScript `Date` can hold, which is also the limit in a configuration.
const LATEST: u64 = 8_640_000_000_000_000;
const STATES: [&str; 5] = ["initializing", "ready", "degraded", "stale", "closed"];

pub fn sha256(data: &[u8]) -> String {
    let bytes = Sha256::digest(data);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// SHA-256 of a document in canonical form.
pub fn hash_of(document: &Value) -> String {
    sha256(canonical_json(document).as_bytes())
}

fn problem(path: impl Into<String>, code: &str) -> Value {
    json!({ "path": path.into(), "code": code })
}

pub fn problems(error: joinbud_gate::Error) -> Vec<Value> {
    let issues = error.issues.into_iter();
    issues
        .map(|issue| problem(issue.path, issue.code.as_str()))
        .collect()
}

/// Whether text consists of nothing but what JavaScript trims.
fn blank(text: &str) -> bool {
    text.chars()
        .all(|c| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// Milliseconds.
const DAY: u64 = 86_400_000;

pub fn check_text(value: Option<&Value>, max: usize) -> Outcome<&str> {
    match value.and_then(Value::as_str) {
        Some(text) if !blank(text) && text.encode_utf16().count() <= max => Ok(text),
        _ => refuse("invalid"),
    }
}

pub fn check_integer(value: Option<&Value>, min: u64, max: u64) -> Outcome<u64> {
    match value.and_then(Value::as_u64) {
        Some(number) if (min..=max).contains(&number) => Ok(number),
        _ => refuse("invalid"),
    }
}

fn number(value: &Value) -> u64 {
    value.as_u64().unwrap_or_default()
}

/// Reads an object, or an empty one for anything else.
fn fields(value: &Value) -> Fields {
    value.as_object().cloned().unwrap_or_default()
}

/// Revision number of an optional revision, 0 for none.
fn revision_of(revision: Option<&Value>) -> u64 {
    revision.map_or(0, |revision| number(&revision["revision"]))
}

fn content_revision(revision: Option<&Value>) -> u64 {
    revision.map_or(0, |revision| number(&revision["contentRevision"]))
}

/// Newest content, which must be what the caller knows if the caller says so.
fn base_of(current: Option<&Value>, known: Option<&Value>) -> Outcome<u64> {
    let base = content_revision(current);
    if known.is_some() && check_integer(known, 0, MAX_INTEGER)? != base {
        return refuse("conflict");
    }
    Ok(base)
}

fn without_schedule(mut draft: Value) -> Value {
    if let Some(fields) = draft.as_object_mut() {
        fields.remove("schedule");
    }
    draft
}

/// Writes the title and the description of a draft. A missing one stays, an empty one goes.
fn describe(draft: &mut Value, body: &Value) -> Outcome<()> {
    let Some(fields) = draft.as_object_mut() else {
        return Ok(());
    };
    for (name, max) in [("title", 256), ("description", 4_096)] {
        match body.get(name) {
            None => {}
            Some(text) if text == "" => drop(fields.remove(name)),
            text => drop(fields.insert(name.into(), check_text(text, max)?.into())),
        }
    }
    Ok(())
}

fn revision(
    number: u64,
    content_revision: u64,
    content: Value,
    kills: Value,
    config: Value,
) -> Value {
    json!({
        "revision": number,
        "contentRevision": content_revision,
        "content": content,
        "kills": kills,
        "config": config,
    })
}

/// Configuration for engines from reviewed content and kill switches, and what is wrong with it.
pub fn build(
    scope: &Scope,
    manifest: &Manifest,
    number: u64,
    content: &Fields,
    kills: &Fields,
    rollback_of: Option<u64>,
    now: u64,
) -> (Value, Vec<Value>) {
    let mut features = content.clone();
    let mut lost = Vec::new();
    for (feature, kill) in kills {
        let until = kill.get("untilMs").and_then(Value::as_u64);
        let definition = manifest.definition(feature);
        let governed = |definition: &Value| {
            scope.tenant.is_none() || !definition["authority"]["tenant"].is_null()
        };
        if !definition.is_some_and(governed) {
            // Including it would make engines refuse everything. Leaving it out lifts it for
            // engines that still have the old definitions, so somebody has to decide that.
            if until.is_none_or(|until| until > now) {
                let code = if definition.is_some() {
                    "authority"
                } else {
                    "unknown-feature"
                };
                lost.push(problem(format!("features.{feature}"), code));
            }
            continue;
        }
        let mut policy = features.get(feature).map(fields).unwrap_or_default();
        if scope.tenant.is_some() {
            policy.insert("deny".into(), true.into());
        } else {
            policy.insert("killSwitch".into(), true.into());
            if let Some(until) = until {
                policy.insert("killSwitchUntilMs".into(), until.into());
            }
        }
        features.insert(feature.clone(), policy.into());
    }
    let mut config = scope.to_json();
    config["schemaVersion"] = 1.into();
    config["revision"] = number.into();
    config["manifestId"] = manifest.id().into();
    config["issuedAtMs"] = now.into();
    if let Some(revision) = rollback_of {
        config["rollbackOf"] = revision.into();
    }
    config["features"] = features.into();
    let checked = match scope.tenant {
        None => validate_config(manifest, &config).map(drop),
        Some(_) => validate_tenant_config(manifest, &config).map(drop),
    };
    let mut issues = checked.map_err(problems).err().unwrap_or_default();
    lost.retain(|issue| issues.iter().all(|known| known["path"] != issue["path"]));
    issues.extend(lost);
    (config, issues)
}

/// Validates the content of a draft, which cannot contain kill switches.
fn reviewable(
    scope: &Scope,
    manifest: &Manifest,
    content: Option<&Value>,
    now: u64,
) -> Outcome<Fields> {
    let Some(content) = content.and_then(Value::as_object) else {
        return Err(Failure::Refused(
            "invalid",
            vec![problem("features", "type")],
        ));
    };
    let (_, mut issues) = build(scope, manifest, 1, content, &Fields::new(), None, now);
    for (feature, policy) in content {
        for name in ["killSwitch", "killSwitchUntilMs"] {
            if policy.get(name).is_some() {
                issues.push(problem(format!("features.{feature}.{name}"), "authority"));
            }
        }
    }
    if issues.is_empty() {
        Ok(content.clone())
    } else {
        Err(Failure::Refused("invalid", issues))
    }
}

/// Removes what a client must not see.
fn client_config(manifest: &Manifest, mut config: Value) -> Outcome {
    private_dependency(manifest).map_or(Ok(()), |key| {
        Err(Failure::Broken(format!(
            "public feature {key} depends on a private one"
        )))
    })?;
    if let Some(features) = config["features"].as_object_mut() {
        features.retain(|key, _| is_public(manifest, key));
    }
    Ok(config)
}

fn is_public(manifest: &Manifest, key: &str) -> bool {
    manifest
        .definition(key)
        .is_some_and(|definition| definition["visibility"] == "client-resolved")
}

/// A client-resolved feature whose decision needs one that clients cannot see.
pub fn private_dependency(manifest: &Manifest) -> Option<&str> {
    let group = |key| {
        manifest
            .definition(key)
            .map(|definition| &definition["group"]["name"])
    };
    manifest.keys().find(|key| {
        let definition = manifest.definition(key);
        let requires = definition.and_then(|definition| definition["requires"].as_array());
        let needs_secret = requires
            .into_iter()
            .flatten()
            .any(|needed| !is_public(manifest, needed["feature"].as_str().unwrap_or_default()));
        let own = group(key).filter(|name| name.is_string());
        let grouped = own.is_some()
            && manifest
                .keys()
                .any(|other| group(other) == own && !is_public(manifest, other));
        is_public(manifest, key) && (needs_secret || grouped)
    })
}

/// One request: who asks, when, and in which transaction.
pub struct Control<'a> {
    pub db: &'a Connection,
    pub by: &'a str,
    pub now: u64,
}

/// What an action writes besides the fields every audit entry has.
#[derive(Default)]
struct Step {
    entry: Fields,
    revision: Option<Value>,
    draft: Option<Value>,
}

fn entry(action: &str, permission: &str) -> Fields {
    fields(&json!({ "action": action, "permission": permission, "outcome": "done" }))
}

impl<'a> Control<'a> {
    /// Checks the scope and the permission. No stream is read before this passes.
    fn enter(&self, permission: &str, scope: &Scope) -> Outcome<()> {
        for part in [
            Some(&scope.project),
            Some(&scope.environment),
            scope.tenant.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            check_text(Some(&part.as_str().into()), 256)?;
        }
        if roles::granted(self.db, self.by, scope)?.contains(&permission) {
            Ok(())
        } else {
            refuse("denied")
        }
    }

    fn stream<'s>(&'s self, scope: &'s Scope) -> Stream<'s> {
        Stream { db: self.db, scope }
    }

    /// Definitions of a scope. Not found when the environment or the tenant does not exist.
    fn manifest_json(&self, scope: &Scope) -> Outcome {
        let text: Option<String> = self
            .db
            .query_row(
                "SELECT manifest FROM projects JOIN environments ON project = projects.name
                 WHERE projects.name = ?1 AND environments.name = ?2
                 AND (?3 IS NULL OR EXISTS
                   (SELECT 1 FROM tenants WHERE project = ?1 AND tenants.name = ?3))",
                params![scope.project, scope.environment, scope.tenant],
                |row| row.get(0),
            )
            .optional()?;
        text.map_or_else(|| refuse("not-found"), |text| store::json(&text))
    }

    // ponytail: parses and validates the definitions for every request; keep them in memory by
    // digest if thousands of features make this slow.
    fn manifest_of(&self, scope: &Scope) -> Outcome<Manifest> {
        validate_manifest(&self.manifest_json(scope)?)
            .map_err(|error| Failure::Broken(format!("stored definitions: {error}")))
    }

    fn approvals(&self, scope: &Scope) -> Outcome<usize> {
        let count: Option<i64> = self
            .db
            .query_row(
                "SELECT approvals FROM environments WHERE project = ?1 AND name = ?2",
                params![scope.project, scope.environment],
                |row| row.get(0),
            )
            .optional()?;
        count
            .and_then(|count| usize::try_from(count).ok())
            .map_or_else(|| refuse("not-found"), Ok)
    }

    fn find(&self, scope: &Scope, id: &str) -> Outcome {
        check_text(Some(&id.into()), 256)?;
        self.stream(scope)
            .draft(id)?
            .map_or_else(|| refuse("not-found"), Ok)
    }

    fn open(&self, scope: &Scope, id: &str) -> Outcome {
        let draft = self.find(scope, id)?;
        if draft["status"] == "open" {
            Ok(draft)
        } else {
            refuse("conflict")
        }
    }

    /// Writes an audit entry and what it describes.
    fn act(&self, scope: &Scope, step: Step) -> Outcome<()> {
        let stream = self.stream(scope);
        let (last, current) = (stream.last()?, stream.newest()?);
        let Step {
            mut entry,
            revision,
            draft,
        } = step;
        let mut put = |name: &str, value: Value| {
            entry.insert(name.into(), value);
        };
        if let Some(draft) = &draft {
            put("draftId", draft["id"].clone());
            put("digest", draft["digest"].clone());
        }
        if let Some(revision) = &revision {
            let before = current
                .as_ref()
                .map(|one| fields(&one["config"]["features"]));
            let after = fields(&revision["config"]["features"]);
            put("revision", revision["revision"].clone());
            put("revisionHash", hash_of(revision).into());
            put(
                "changes",
                diff_policies(&before.unwrap_or_default(), &after).into(),
            );
        }
        put(
            "seq",
            (last.as_ref().map_or(0, |last| number(&last["seq"])) + 1).into(),
        );
        put("atMs", self.now.into());
        put("actor", self.by.into());
        put("scope", scope.to_json());
        put("priorRevision", revision_of(current.as_ref()).into());
        put(
            "previousHash",
            last.map_or_else(|| "".into(), |last| last["hash"].clone()),
        );
        let mut audit = Value::Object(entry);
        audit["hash"] = hash_of(&audit).into();
        stream.commit(&audit, revision.as_ref(), draft.as_ref())
    }

    /// Writes a draft and returns it.
    fn save(&self, scope: &Scope, entry: Fields, draft: Value) -> Outcome {
        let step = Step {
            entry,
            draft: Some(draft.clone()),
            revision: None,
        };
        self.act(scope, step)?;
        Ok(draft)
    }

    /// Writes a revision, and returns it with the problems of what was published earlier.
    fn release(&self, scope: &Scope, step: Step, issues: Vec<Value>) -> Outcome {
        let revision = step.revision.clone();
        self.act(scope, step)?;
        Ok(json!({ "revision": revision, "issues": issues }))
    }

    pub fn manifest(&self, scope: &Scope) -> Outcome {
        self.enter("read", scope)?;
        self.manifest_json(scope)
    }

    /// One revision, or the newest.
    pub fn revision(&self, scope: &Scope, revision: Option<&Value>) -> Outcome {
        self.enter("read", scope)?;
        let stream = self.stream(scope);
        let found = match revision {
            None => stream.newest()?,
            number => stream.revision(check_integer(number, 1, MAX_INTEGER)?)?,
        };
        found.map_or_else(|| refuse("not-found"), Ok)
    }

    /// Newest configuration without the policies clients must not see.
    pub fn client(&self, scope: &Scope) -> Outcome {
        self.enter("client", scope)?;
        let manifest = self.manifest_of(scope)?;
        match self.stream(scope).newest()? {
            Some(mut revision) => client_config(&manifest, revision["config"].take()),
            None => refuse("not-found"),
        }
    }

    pub fn revisions(&self, scope: &Scope, before: Option<&Value>) -> Outcome {
        self.enter("read", scope)?;
        let before = match before {
            None => MAX_INTEGER,
            number => check_integer(number, 0, MAX_INTEGER)?,
        };
        Ok(self.stream(scope).revisions(before, PAGE)?.into())
    }

    /// The newest 100 audit entries, or up to 100 after `after`.
    pub fn audit(&self, scope: &Scope, after: Option<&Value>) -> Outcome {
        self.enter("audit", scope)?;
        let stream = self.stream(scope);
        let after = match after {
            None => {
                let last = stream.last()?.map_or(0, |last| number(&last["seq"]));
                last.saturating_sub(PAGE as u64)
            }
            number => check_integer(number, 0, MAX_INTEGER)?,
        };
        Ok(stream.audit(after, PAGE)?.into())
    }

    /// Recomputes the audit chain, and compares publications with their reviews.
    pub fn verify_audit(&self, scope: &Scope) -> Outcome {
        self.enter("audit", scope)?;
        let stream = self.stream(scope);
        let newest = revision_of(stream.newest()?.as_ref());
        let broken = |seq: u64| Ok(json!({ "ok": false, "seq": seq }));
        let place = scope.to_json();
        let (mut seq, mut previous) = (0, String::new());
        let mut known = revision(0, 0, json!({}), json!({}), Value::Null);
        let mut authors: HashSet<(String, String)> = HashSet::new();
        let mut reviews: HashSet<(String, String, String)> = HashSet::new();
        let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
        loop {
            let entries = stream.audit(seq, PAGE)?;
            if entries.is_empty() {
                break;
            }
            for mut entry in entries {
                seq += 1;
                let hash = entry.as_object_mut().and_then(|entry| entry.remove("hash"));
                let hash = hash.as_ref().map(text).unwrap_or_default();
                if entry["seq"] != seq
                    || entry["previousHash"] != previous.as_str()
                    || !equal(&entry["scope"], &place)
                    || hash_of(&entry) != hash
                {
                    return broken(seq);
                }
                let (draft, actor) = (text(&entry["draftId"]), text(&entry["actor"]));
                match entry["action"].as_str() {
                    Some("draft.create" | "draft.update") => {
                        authors.insert((draft.clone(), actor));
                    }
                    Some("draft.approve") => {
                        reviews.insert((draft.clone(), text(&entry["digest"]), actor));
                    }
                    _ => {}
                }
                if let Some(published) = entry.get("revision") {
                    let Some(found) = stream.revision(number(published))? else {
                        return broken(seq);
                    };
                    if entry["revisionHash"] != hash_of(&found).as_str() {
                        return broken(seq);
                    }
                    // The database may have been changed between the review and the publication.
                    let base = &known["contentRevision"];
                    let sound = if let Some(feature) = entry.get("feature") {
                        // An emergency changes one kill switch and nothing else.
                        let others = |revision: &Value| {
                            let mut kills = fields(&revision["kills"]);
                            kills.remove(feature.as_str().unwrap_or_default());
                            Value::Object(kills)
                        };
                        equal(&others(&found), &others(&known))
                            && equal(&found["content"], &known["content"])
                            && equal(&found["contentRevision"], base)
                    } else {
                        equal(&found["kills"], &known["kills"])
                            && equal(&found["contentRevision"], published)
                            && if let Some(target) = entry.get("rollbackOf") {
                                let target = stream.revision(number(target))?;
                                target.is_some_and(|one| equal(&one["content"], &found["content"]))
                            } else {
                                let digest = text(&entry["digest"]);
                                let reviewed = json!({ "base": base, "content": found["content"] });
                                hash_of(&reviewed) == digest
                                    && entry["approvals"].as_array().is_some_and(|list| {
                                        list.iter().all(|approval| {
                                            let by = text(&approval["by"]);
                                            !authors.contains(&(draft.clone(), by.clone()))
                                                && reviews.contains(&(
                                                    draft.clone(),
                                                    digest.clone(),
                                                    by,
                                                ))
                                        })
                                    })
                            }
                    };
                    if !sound {
                        return broken(seq);
                    }
                    known = found;
                }
                previous = hash;
            }
        }
        if newest > revision_of(Some(&known)) {
            return broken(seq + 1);
        }
        Ok(json!({ "ok": true, "length": seq, "hash": previous }))
    }

    pub fn draft(&self, scope: &Scope, id: &str) -> Outcome {
        self.enter("read", scope)?;
        self.find(scope, id)
    }

    pub fn drafts(&self, scope: &Scope) -> Outcome {
        self.enter("read", scope)?;
        Ok(self.stream(scope).drafts()?.into())
    }

    /// Up to 100 published and archived drafts, the last one closed first. `closedAtMs` says when,
    /// and `position` is the place in this list to continue from.
    pub fn closed_drafts(&self, scope: &Scope, before: Option<&Value>) -> Outcome {
        self.enter("read", scope)?;
        let before = match before {
            None => MAX_INTEGER,
            number => check_integer(number, 0, MAX_INTEGER)?,
        };
        Ok(self.stream(scope).closed_drafts(before, PAGE)?.into())
    }

    pub fn create_draft(&self, scope: &Scope, id: &str, body: &Value) -> Outcome {
        self.enter("draft", scope)?;
        let manifest = self.manifest_of(scope)?;
        let content = reviewable(scope, &manifest, body.get("features"), self.now)?;
        let stream = self.stream(scope);
        if stream.draft(id)?.is_some() {
            return refuse("conflict");
        }
        if stream.drafts()?.len() >= PAGE as usize {
            return refuse("limit");
        }
        let base = base_of(stream.newest()?.as_ref(), body.get("base"))?;
        let mut draft = json!({
            "id": id,
            "status": "open",
            "base": base,
            "digest": hash_of(&json!({ "base": base, "content": content })),
            "content": content,
            "authors": [self.by],
            "approvals": [],
        });
        describe(&mut draft, body)?;
        self.save(scope, entry("draft.create", "draft"), draft)
    }

    pub fn update_draft(&self, scope: &Scope, id: &str, body: &Value) -> Outcome {
        self.enter("draft", scope)?;
        let manifest = self.manifest_of(scope)?;
        let content = reviewable(scope, &manifest, body.get("features"), self.now)?;
        let old = self.open(scope, id)?;
        if body.get("digest") != Some(&old["digest"]) {
            return refuse("conflict");
        }
        let current = self.stream(scope).newest()?;
        let base = base_of(current.as_ref(), body.get("base"))?;
        let mut draft = without_schedule(old);
        draft["base"] = base.into();
        draft["digest"] = hash_of(&json!({ "base": base, "content": content })).into();
        draft["content"] = content.into();
        draft["approvals"] = json!([]);
        if let Some(authors) = draft["authors"].as_array_mut()
            && authors.iter().all(|author| author != self.by)
        {
            authors.push(self.by.into());
        }
        describe(&mut draft, body)?;
        self.save(scope, entry("draft.update", "draft"), draft)
    }

    pub fn archive_draft(&self, scope: &Scope, id: &str) -> Outcome {
        self.enter("draft", scope)?;
        let mut draft = without_schedule(self.open(scope, id)?);
        draft["status"] = "archived".into();
        self.save(scope, entry("draft.archive", "draft"), draft)
    }

    /// Checks a draft against the current definitions and compares it with the newest content.
    pub fn validate(&self, scope: &Scope, id: &str) -> Outcome {
        self.enter("read", scope)?;
        let draft = self.find(scope, id)?;
        let manifest = self.manifest_of(scope)?;
        let current = self.stream(scope).newest()?.unwrap_or_default();
        let content = fields(&draft["content"]);
        let kills = fields(&current["kills"]);
        let (_, issues) = build(scope, &manifest, 1, &content, &kills, None, self.now);
        let changes = diff_policies(&fields(&current["content"]), &content);
        Ok(json!({ "issues": issues, "changes": changes }))
    }

    /// Configuration of a revision, without policies that no longer fit the definitions.
    fn usable(&self, scope: &Scope, manifest: &Manifest, published: &Value) -> Value {
        let mut content = fields(&published["content"]);
        let kills = fields(&published["kills"]);
        let number = revision_of(Some(published));
        loop {
            let (config, issues) = build(scope, manifest, number, &content, &kills, None, self.now);
            let paths: Vec<String> = issues
                .iter()
                .map(|issue| format!("{}.", issue["path"].as_str().unwrap_or_default()))
                .collect();
            // The path may also be that of a longer name, so each candidate is checked alone.
            let unfit: Vec<String> = content
                .iter()
                .filter(|(key, policy)| {
                    let alone = Fields::from_iter([((*key).clone(), (*policy).clone())]);
                    let prefix = format!("features.{key}.");
                    paths.iter().any(|path| path.starts_with(&prefix))
                        && !build(
                            scope,
                            manifest,
                            number,
                            &alone,
                            &Fields::new(),
                            None,
                            self.now,
                        )
                        .1
                        .is_empty()
                })
                .map(|(key, _)| key.clone())
                .collect();
            if unfit.is_empty() {
                return config;
            }
            for key in unfit {
                content.remove(&key);
            }
        }
    }

    /// Shows which decisions a draft would change.
    pub fn simulate(&self, scope: &Scope, id: &str, body: &Value) -> Outcome {
        self.enter("simulate", scope)?;
        let contexts = match body.get("contexts").and_then(Value::as_array) {
            Some(list) if list.len() <= PAGE as usize => list,
            _ => return refuse("invalid"),
        };
        let mut inputs = Vec::new();
        for context in contexts {
            for name in ["subjectId", "anonymousId", "tenantId"] {
                // Each rollout hashes the identity, so a long one multiplies the work.
                let identity = context
                    .get(name)
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                if identity.encode_utf16().count() > 256 {
                    return refuse("invalid");
                }
            }
            let mut input = fields(context);
            input.insert("environment".into(), scope.environment.as_str().into());
            if let Some(tenant) = &scope.tenant {
                input.insert("tenantId".into(), tenant.as_str().into());
            }
            inputs.push(Value::Object(input));
        }
        let draft = self.find(scope, id)?;
        let manifest = self.manifest_of(scope)?;
        let current = self.stream(scope).newest()?;
        let content = fields(&draft["content"]);
        let kills = current
            .as_ref()
            .map(|one| fields(&one["kills"]))
            .unwrap_or_default();
        let next = revision_of(current.as_ref()) + 1;
        let (config, _) = build(scope, &manifest, next, &content, &kills, None, self.now);
        let project = Scope {
            tenant: None,
            ..scope.clone()
        };
        let shared = |config: &Value| {
            validate_config(&manifest, config)
                .map_err(|error| Failure::Refused("invalid", problems(error)))
        };
        let local = |config: &Value| {
            validate_tenant_config(&manifest, config).or_else(|_| refuse("invalid"))
        };
        let (mut before, mut after) = (Candidate::default(), Candidate::default());
        if let Some(tenant) = &scope.tenant {
            // Decisions reveal the policy of the project.
            self.enter("read", &project)?;
            if let Some(base) = self.stream(&project).newest()? {
                before.config = Some(shared(&self.usable(&project, &manifest, &base))?);
                after.config = before.config.clone();
            }
            if inputs.is_empty() {
                return Ok(json!([]));
            }
            if let Some(current) = &current {
                let usable = self.usable(scope, &manifest, current);
                before.tenants.insert(tenant.clone(), local(&usable)?);
            }
            after.tenants.insert(tenant.clone(), local(&config)?);
        } else {
            let mut tenants = HashMap::new();
            for input in &inputs {
                let Some(tenant) = input.get("tenantId") else {
                    continue;
                };
                let name = check_text(Some(tenant), 256)?.to_owned();
                // Decisions reveal what the tenant configured.
                let place = Scope {
                    tenant: Some(name.clone()),
                    ..scope.clone()
                };
                self.enter("read", &place)?;
                if !tenants.contains_key(&name)
                    && let Some(found) = self.stream(&place).newest()?
                {
                    tenants.insert(name, local(&self.usable(&place, &manifest, &found))?);
                }
            }
            if inputs.is_empty() {
                return Ok(json!([]));
            }
            if let Some(current) = &current {
                before.config = Some(shared(&self.usable(scope, &manifest, current))?);
            }
            after.config = Some(shared(&config)?);
            before.tenants = tenants.clone();
            after.tenants = tenants;
        }
        match simulate(&manifest, &scope.project, &inputs, &before, &after) {
            Ok(changes) => Ok(changes.into()),
            Err(error) => Err(Failure::Refused("invalid", problems(error))),
        }
    }

    pub fn approve(&self, scope: &Scope, id: &str, body: &Value) -> Outcome {
        self.enter("approve", scope)?;
        let note = match body.get("note") {
            None => None,
            note => Some(check_text(note, 2_000)?),
        };
        let mut draft = self.open(scope, id)?;
        if body.get("digest") != Some(&draft["digest"]) {
            return refuse("conflict");
        }
        let lists = |list: &Value, by: &dyn Fn(&Value) -> bool| {
            list.as_array().is_some_and(|list| list.iter().any(by))
        };
        if lists(&draft["authors"], &|author| author == self.by) {
            return refuse("own-draft");
        }
        if lists(&draft["approvals"], &|approval| approval["by"] == self.by) {
            return refuse("conflict");
        }
        let mut approval = json!({ "by": self.by, "atMs": self.now });
        let mut entry = entry("draft.approve", "approve");
        if let Some(note) = note {
            approval["note"] = note.into();
            entry.insert("reason".into(), note.into());
        }
        if let Some(approvals) = draft["approvals"].as_array_mut() {
            approvals.push(approval);
        }
        self.save(scope, entry, draft)
    }

    pub fn publish(&self, scope: &Scope, id: &str, body: &Value) -> Outcome {
        self.enter("publish", scope)?;
        let expected = check_integer(body.get("expectedRevision"), 0, MAX_INTEGER)?;
        let reason = check_text(body.get("reason"), 2_000)?;
        self.publish_draft(scope, id, reason, Some(expected), body.get("digest"))
    }

    fn publish_draft(
        &self,
        scope: &Scope,
        id: &str,
        reason: &str,
        expected: Option<u64>,
        digest: Option<&Value>,
    ) -> Outcome {
        let manifest = self.manifest_of(scope)?;
        let current = self.stream(scope).newest()?;
        let draft = self.open(scope, id)?;
        if expected.is_some_and(|expected| expected != revision_of(current.as_ref()))
            || digest.is_some_and(|digest| *digest != draft["digest"])
            // Publishing a draft written for older content would silently undo what came since.
            || draft["base"] != content_revision(current.as_ref())
        {
            return refuse("conflict");
        }
        // Approval is for exact content, so make sure that this is it.
        let reviewed = json!({ "base": draft["base"], "content": draft["content"] });
        if draft["digest"] != hash_of(&reviewed).as_str() {
            return Err(Failure::Refused(
                "invalid",
                vec![problem("digest", "invalid-value")],
            ));
        }
        if draft["approvals"].as_array().map_or(0, Vec::len) < self.approvals(scope)? {
            return refuse("approval-required");
        }
        let next = revision_of(current.as_ref()) + 1;
        let kills = current.map_or_else(|| json!({}), |mut current| current["kills"].take());
        let content = draft["content"].clone();
        let (config, issues) = build(
            scope,
            &manifest,
            next,
            &fields(&content),
            &fields(&kills),
            None,
            self.now,
        );
        if !issues.is_empty() {
            return Err(Failure::Refused("invalid", issues));
        }
        let mut entry = entry("publish", "publish");
        entry.insert("reason".into(), reason.into());
        entry.insert("approvals".into(), draft["approvals"].clone());
        let mut draft = without_schedule(draft);
        draft["status"] = "published".into();
        let revision = Some(revision(next, next, content, kills, config));
        self.release(
            scope,
            Step {
                entry,
                revision,
                draft: Some(draft),
            },
            issues,
        )
    }

    /// Plans the publication of a draft, or cancels that without `atMs`.
    pub fn schedule(&self, scope: &Scope, id: &str, body: &Value) -> Outcome {
        self.enter("publish", scope)?;
        let at = match body.get("atMs") {
            None => None,
            at => Some(check_integer(at, 0, LATEST)?),
        };
        let reason = check_text(body.get("reason"), 2_000)?;
        let mut draft = without_schedule(self.open(scope, id)?);
        if body
            .get("digest")
            .is_some_and(|digest| *digest != draft["digest"])
        {
            return refuse("conflict");
        }
        if let Some(at) = at {
            draft["schedule"] = json!({ "atMs": at, "by": self.by, "reason": reason });
        }
        let action = if at.is_some() {
            "draft.schedule"
        } else {
            "draft.unschedule"
        };
        let mut entry = entry(action, "publish");
        entry.insert("reason".into(), reason.into());
        self.save(scope, entry, draft)
    }

    pub fn rollback(&self, scope: &Scope, body: &Value) -> Outcome {
        self.enter("rollback", scope)?;
        let to = check_integer(body.get("to"), 1, MAX_INTEGER)?;
        let expected = check_integer(body.get("expectedRevision"), 0, MAX_INTEGER)?;
        let reason = check_text(body.get("reason"), 2_000)?;
        let manifest = self.manifest_of(scope)?;
        let stream = self.stream(scope);
        let (Some(mut target), Some(mut current)) = (stream.revision(to)?, stream.newest()?) else {
            return refuse("not-found");
        };
        if revision_of(Some(&current)) != expected {
            return refuse("conflict");
        }
        let (content, kills) = (target["content"].take(), current["kills"].take());
        let next = expected + 1;
        let (config, issues) = build(
            scope,
            &manifest,
            next,
            &fields(&content),
            &fields(&kills),
            Some(to),
            self.now,
        );
        if !issues.is_empty() {
            return Err(Failure::Refused("invalid", issues));
        }
        let mut entry = entry("rollback", "rollback");
        entry.insert("reason".into(), reason.into());
        entry.insert("rollbackOf".into(), to.into());
        let revision = Some(revision(next, next, content, kills, config));
        self.release(
            scope,
            Step {
                entry,
                revision,
                draft: None,
            },
            issues,
        )
    }

    /// Switches a feature off at once, or lifts that again. Needs no review.
    pub fn emergency(&self, scope: &Scope, body: &Value) -> Outcome {
        self.enter("emergency", scope)?;
        let feature = check_text(body.get("feature"), 256)?;
        let reason = check_text(body.get("reason"), 2_000)?;
        let Some(killed) = body.get("killed").and_then(Value::as_bool) else {
            return refuse("invalid");
        };
        let manifest = self.manifest_of(scope)?;
        let mut kill = json!({});
        if let Some(until) = body.get("untilMs") {
            kill["untilMs"] = check_integer(Some(until), self.now + 1, LATEST)?.into();
            if !killed || scope.tenant.is_some() {
                return refuse("invalid");
            }
        }
        if killed {
            let Some(definition) = manifest.definition(feature) else {
                return refuse("not-found");
            };
            if scope.tenant.is_some() && definition["authority"]["tenant"].is_null() {
                let issue = problem(format!("features.{feature}"), "authority");
                return Err(Failure::Refused("invalid", vec![issue]));
            }
        }
        let current = self.stream(scope).newest()?.unwrap_or_default();
        let mut kills = fields(&current["kills"]);
        let old = kills.remove(feature);
        if killed {
            kills.insert(feature.into(), kill);
        } else if old.is_none() {
            return refuse("not-found");
        }
        let next = number(&current["revision"]) + 1;
        let content = fields(&current["content"]);
        let (config, issues) = build(scope, &manifest, next, &content, &kills, None, self.now);
        let action = if killed {
            "emergency.kill"
        } else {
            "emergency.restore"
        };
        let mut entry = entry(action, "emergency");
        entry.insert("reason".into(), reason.into());
        entry.insert("feature".into(), feature.into());
        let unchanged = number(&current["contentRevision"]);
        let revision = Some(revision(
            next,
            unchanged,
            content.into(),
            kills.into(),
            config,
        ));
        self.release(
            scope,
            Step {
                entry,
                revision,
                draft: None,
            },
            issues,
        )
    }

    pub fn report(&self, scope: &Scope, body: &Value) -> Outcome<()> {
        self.enter("report", scope)?;
        self.manifest_json(scope)?;
        let client = check_text(body.get("client"), 256)?;
        let Some(state) = body["state"]
            .as_str()
            .filter(|state| STATES.contains(state))
        else {
            return refuse("invalid");
        };
        let mut report = json!({ "client": client, "state": state, "atMs": self.now });
        if let Some(revision) = body.get("revision") {
            report["revision"] = check_integer(Some(revision), 1, MAX_INTEGER)?.into();
        }
        self.stream(scope).report(&report)
    }

    /// Adds uses of features that an application counted, to today. Features without a definition
    /// are left out, because an application can be newer than the definitions here.
    pub fn use_features(&self, scope: &Scope, body: &Value) -> Outcome<()> {
        self.enter("report", scope)?;
        let manifest = self.manifest_json(scope)?;
        let Some(uses) = body["uses"].as_object().filter(|uses| uses.len() <= 1_000) else {
            return refuse("invalid");
        };
        let mut known = Vec::new();
        for (feature, count) in uses {
            let count = check_integer(Some(count), 1, 1_000_000)?;
            if manifest["features"].get(feature).is_some() {
                known.push((feature.as_str(), count));
            }
        }
        let source = roles::source(self.db, self.by, scope)?;
        self.stream(scope).add_uses(self.now / DAY, source, &known)
    }

    /// Uses of each feature on the last days, oldest first. The last one is today. Those of an
    /// environment include its tenants for somebody who may read all of them. `sources` has the
    /// sums by where they come from.
    pub fn usage(&self, scope: &Scope, days: Option<&Value>) -> Outcome {
        self.enter("read", scope)?;
        self.manifest_json(scope)?;
        let days = match days {
            None => 30,
            number => check_integer(number, 1, store::USAGE_DAYS)?,
        };
        let today = self.now / DAY;
        let before = today as i64 - days as i64;
        // `*` is no name of a tenant, so only a role for all of them matches.
        let all = Scope {
            tenant: Some("*".into()),
            ..scope.clone()
        };
        let tenants =
            scope.tenant.is_none() && roles::granted(self.db, self.by, &all)?.contains(&"read");
        let mut features: BTreeMap<String, Vec<i64>> = BTreeMap::new();
        let mut sources: BTreeMap<String, BTreeMap<String, i64>> = BTreeMap::new();
        for (feature, day, source, uses) in self.stream(scope).uses(before, tenants)? {
            let name = if source.is_empty() {
                "unknown".into()
            } else {
                source
            };
            *sources
                .entry(feature.clone())
                .or_default()
                .entry(name)
                .or_default() += uses;
            let list = features
                .entry(feature)
                .or_insert_with(|| vec![0; days as usize]);
            // A clock that was set back leaves days that are still to come.
            if let Some(slot) = list.get_mut((day - before - 1) as usize) {
                *slot += uses;
            }
        }
        Ok(json!({ "todayMs": today * DAY, "features": features, "sources": sources }))
    }

    /// Summarizes the reports of the last period.
    pub fn propagation(&self, scope: &Scope, period: Option<&Value>) -> Outcome {
        self.enter("read", scope)?;
        let period = match period {
            None => 300_000,
            number => check_integer(number, 1, MAX_INTEGER)?,
        };
        let stream = self.stream(scope);
        let newest = stream.newest()?;
        let reports = stream.reports(self.now as i64 - period as i64)?;
        let count = |name: &dyn Fn(&Value) -> String| {
            let mut totals: BTreeMap<String, u64> = BTreeMap::new();
            for report in &reports {
                *totals.entry(name(report)).or_default() += 1;
            }
            totals
        };
        let is_current = |report: &&Value| {
            newest
                .as_ref()
                .is_some_and(|newest| report["revision"] == newest["revision"])
        };
        let mut answer = json!({
            "revision": revision_of(newest.as_ref()),
            "clients": reports.len(),
            "current": reports.iter().filter(is_current).count(),
            "states": count(&|report| report["state"].as_str().unwrap_or_default().into()),
            "revisions": count(&|report| {
                report.get("revision").map_or_else(|| "none".into(), Value::to_string)
            }),
        });
        if let Some(newest) = &newest {
            answer["publishedAtMs"] = newest["config"]["issuedAtMs"].clone();
        }
        Ok(answer)
    }
}

/// Publishes the drafts that are due, each in a transaction of its own. Whoever scheduled one
/// needs the permission still. A draft that cannot be published loses its schedule, which the
/// audit log records as failed. A failing database keeps the schedule for the next run.
pub fn run_due(db: &mut Connection, now: u64) -> Outcome<Vec<(Scope, Value)>> {
    let mut published = Vec::new();
    for (scope, id) in store::due(db, now)? {
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let Some(draft) = (Stream {
            db: &tx,
            scope: &scope,
        })
        .draft(&id)?
        else {
            continue;
        };
        let schedule = &draft["schedule"];
        // Another process may have published or changed it meanwhile.
        if draft["status"] != "open" || schedule["atMs"].as_u64().is_none_or(|at| at > now) {
            continue;
        }
        let by = schedule["by"].as_str().unwrap_or_default();
        let reason = schedule["reason"].as_str().unwrap_or_default();
        let control = Control { db: &tx, by, now };
        // Nothing is written before the last check, so a refusal leaves nothing behind.
        let outcome = control
            .enter("publish", &scope)
            .and_then(|()| control.publish_draft(&scope, &id, reason, None, None));
        match outcome {
            Ok(result) => published.push((scope, result)),
            Err(Failure::Refused(..)) => {
                let mut entry = entry("publish", "publish");
                entry.insert("outcome".into(), "failed".into());
                entry.insert("reason".into(), reason.into());
                control.save(&scope, entry, without_schedule(draft.clone()))?;
            }
            Err(broken) => return Err(broken),
        }
        tx.commit()?;
    }
    Ok(published)
}
