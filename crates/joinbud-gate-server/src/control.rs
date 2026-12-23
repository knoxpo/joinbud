//! The control plane of `packages/gate/server/src/control.ts`, on SQLite. Both replay the
//! fixtures in `spec/gate/v1/control`, so a rule that changes here changes there too.
//!
//! The caller runs each action in one transaction that locks the database for writing. Nothing
//! can come between reading the state, deciding and writing, so there is nothing to try again.
use crate::repeats;
use crate::roles;
use crate::segments::{
    SHARED, Segments, carried, emptied, expanded, replaced, replaces_current, restored,
};
use crate::store::{self, Failure, Scope, Stream, refuse};
use joinbud_gate::{
    Candidate, Manifest, canonical_json, diff_policies, diff_segments, equal, simulate,
    used_segments, validate_config, validate_manifest, validate_tenant_config,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

pub type Fields = Map<String, Value>;
pub type Outcome<T = Value> = Result<T, Failure>;

const PAGE: i64 = 100;
const MAX_INTEGER: u64 = 9_007_199_254_740_991;
/// Latest time a JavaScript `Date` can hold, which is also the limit in a configuration.
pub const LATEST: u64 = 8_640_000_000_000_000;
const STATES: [&str; 5] = ["initializing", "ready", "degraded", "stale", "closed"];

pub fn sha256(data: &[u8]) -> String {
    let bytes = Sha256::digest(data);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// SHA-256 of a document in canonical form.
pub fn hash_of(document: &Value) -> String {
    sha256(canonical_json(document).as_bytes())
}

pub fn problem(path: impl Into<String>, code: &str) -> Value {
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

pub fn number(value: &Value) -> u64 {
    value.as_u64().unwrap_or_default()
}

/// Reads an object, or an empty one for anything else.
pub fn fields(value: &Value) -> Fields {
    value.as_object().cloned().unwrap_or_default()
}

/// Revision number of an optional revision, 0 for none.
pub fn revision_of(revision: Option<&Value>) -> u64 {
    revision.map_or(0, |revision| number(&revision["revision"]))
}

pub fn content_revision(revision: Option<&Value>) -> u64 {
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

/// What people review: the content, with `segments`, proposed `members` and `repeats` when there
/// are some.
fn reviewed(source: &Value) -> Fields {
    let mut parts = Fields::from_iter([("content".to_owned(), fields(&source["content"]).into())]);
    for name in ["segments", "members", "repeats"] {
        let part = fields(&source[name]);
        if !part.is_empty() {
            parts.insert(name.into(), part.into());
        }
    }
    parts
}

/// Digest of what people review.
fn digest_of(base: &Value, parts: &Fields) -> String {
    let mut parts = parts.clone();
    parts.insert("base".into(), base.clone());
    hash_of(&parts.into())
}

/// What a configuration is made of.
pub struct Parts<'a> {
    pub content: &'a Fields,
    /// Segments by name, or null for none. Not checked before.
    pub segments: &'a Value,
    pub kills: &'a Fields,
}

/// Configuration for engines from reviewed content and kill switches, and what is wrong with it.
pub fn build(
    scope: &Scope,
    manifest: &Manifest,
    number: u64,
    parts: &Parts<'_>,
    rollback_of: Option<u64>,
    now: u64,
) -> (Value, Vec<Value>) {
    let mut features = parts.content.clone();
    let mut lost = Vec::new();
    for (feature, kill) in parts.kills {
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
    let segments = Some(parts.segments).filter(|segments| {
        !segments.is_null() && segments.as_object().is_none_or(|all| !all.is_empty())
    });
    config["schemaVersion"] = if segments.is_some() { 2 } else { 1 }.into();
    config["revision"] = number.into();
    config["manifestId"] = manifest.id().into();
    config["issuedAtMs"] = now.into();
    if let Some(revision) = rollback_of {
        config["rollbackOf"] = revision.into();
    }
    if let Some(segments) = segments {
        config["segments"] = segments.clone();
    }
    config["features"] = features.into();
    let checked = match scope.tenant {
        None => validate_config(manifest, &emptied(&config)).map(drop),
        Some(_) => validate_tenant_config(manifest, &config).map(drop),
    };
    let mut issues = checked.map_err(problems).err().unwrap_or_default();
    lost.retain(|issue| issues.iter().all(|known| known["path"] != issue["path"]));
    issues.extend(lost);
    (config, issues)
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
    let Some(Value::Object(mut segments)) = config
        .as_object_mut()
        .and_then(|config| config.remove("segments"))
    else {
        return Ok(config);
    };
    let used: HashSet<String> = {
        let policies = config["features"]
            .as_object()
            .into_iter()
            .flat_map(Map::values);
        let used = used_segments(&segments, policies);
        used.into_iter().map(Into::into).collect()
    };
    // Publishing refuses this already. Everybody could read who is in the list.
    if let Some(name) = used.iter().find(|name| {
        segments
            .get(*name)
            .is_some_and(|one| one.get("identity").is_some())
    }) {
        return Err(Failure::Broken(format!(
            "a public feature uses the list {name}"
        )));
    }
    segments.retain(|name, _| used.contains(name));
    for segment in segments.values_mut().filter_map(Value::as_object_mut) {
        segment.remove("description");
    }
    config["schemaVersion"] = json!(if segments.is_empty() { 1 } else { 2 });
    if !segments.is_empty() {
        config["segments"] = segments.into();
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
pub struct Step {
    pub entry: Fields,
    pub revision: Option<Value>,
    pub draft: Option<Value>,
}

pub fn entry(action: &str, permission: &str) -> Fields {
    fields(&json!({ "action": action, "permission": permission, "outcome": "done" }))
}

impl<'a> Control<'a> {
    /// Checks the scope and the permission. No stream is read before this passes.
    pub fn enter(&self, permission: &str, scope: &Scope) -> Outcome<()> {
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

    pub fn stream<'s>(&'s self, scope: &'s Scope) -> Stream<'s> {
        Stream { db: self.db, scope }
    }

    /// Definitions of a scope. Not found when the environment or the tenant does not exist.
    pub fn manifest_json(&self, scope: &Scope) -> Outcome {
        if scope.environment == SHARED && scope.tenant.is_some() {
            return refuse("not-found");
        }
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
    pub fn manifest_of(&self, scope: &Scope) -> Outcome<Manifest> {
        validate_manifest(&self.manifest_json(scope)?)
            .map_err(|error| Failure::Broken(format!("stored definitions: {error}")))
    }

    pub(crate) fn approvals(&self, scope: &Scope) -> Outcome<usize> {
        let count: Option<i64> = self
            .db
            .query_row(
                // Shared segments reach every environment, so the strictest one decides.
                "SELECT (SELECT MAX(approvals) FROM environments
                         WHERE project = ?1 AND ?2 IN (name, '*'))
                 FROM environments WHERE project = ?1 AND name = ?2",
                params![scope.project, scope.environment],
                |row| row.get(0),
            )
            .optional()?;
        count
            .and_then(|count| usize::try_from(count).ok())
            .map_or_else(|| refuse("not-found"), Ok)
    }

    pub(crate) fn find(&self, scope: &Scope, id: &str) -> Outcome {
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
    pub fn act(&self, scope: &Scope, step: Step) -> Outcome<()> {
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
            let old = current.as_ref().map(|one| &one["config"]["segments"]);
            let new = fields(&revision["config"]["segments"]);
            let changes = diff_segments(&old.map(fields).unwrap_or_default(), &new);
            if !changes.is_empty() {
                put("segmentChanges", changes.into());
            }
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
        stream.commit(&audit, revision.as_ref(), draft.as_ref())?;
        self.tell(scope, &audit, draft.as_ref())?;
        match revision {
            Some(revision) => self.follow_experiments(scope, &fields(&revision["content"])),
            None => Ok(()),
        }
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

    /// Validates what a draft proposes, which cannot contain kill switches. Without segments or
    /// members in the request, `kept` has those that stay.
    fn reviewable(
        &self,
        scope: &Scope,
        manifest: &Manifest,
        body: &Value,
        kept: &Value,
    ) -> Outcome<Fields> {
        let Some(content) = body.get("features").and_then(Value::as_object) else {
            return Err(Failure::Refused(
                "invalid",
                vec![problem("features", "type")],
            ));
        };
        let part = |name: &str| match &body[name] {
            Value::Null => kept[name].clone(),
            given => given.clone(),
        };
        let (segments, mut members) = (part("segments"), fields(&part("members")));
        if body["members"].is_null() {
            members.retain(|name, _| segments.get(name).is_some());
        }
        let none = Fields::new();
        let mut parts = Parts {
            content,
            segments: &segments,
            kills: &none,
        };
        let around = self.segments_of(scope, &none, &Value::Null, &none)?;
        let shared = Value::Object(around.all);
        if around.shared.is_some() {
            parts.segments = &shared;
        }
        let repeats = part("repeats");
        let mut wrong = Vec::new();
        if scope.tenant.is_some() || scope.environment == SHARED {
            // A tenant has no windows, and segments have none either.
            if !fields(&repeats).is_empty() {
                wrong.push(problem("repeats", "authority"));
            }
        } else {
            wrong = repeats::overlay(content, &repeats, manifest, self.now).1;
        }
        let (_, mut issues) = build(scope, manifest, 1, &parts, None, self.now);
        issues.extend(wrong);
        for (feature, policy) in content {
            for name in ["killSwitch", "killSwitchUntilMs"] {
                if policy.get(name).is_some() {
                    issues.push(problem(format!("features.{feature}.{name}"), "authority"));
                }
            }
        }
        issues.extend(self.segment_issues(scope, content, &fields(&segments), &members)?);
        issues.extend(self.experiment_issues(scope, content)?);
        if issues.is_empty() {
            Ok(reviewed(&json!({
                "content": content, "segments": segments, "members": members, "repeats": repeats,
            })))
        } else {
            Err(Failure::Refused("invalid", issues))
        }
    }

    /// A revision with its configuration, and what is wrong with that. `from` has the content,
    /// the segments of its own and the kill switches.
    pub fn compose(
        &self,
        scope: &Scope,
        manifest: &Manifest,
        (number, content_revision): (u64, u64),
        from: &Value,
        segments: &Segments,
        rollback_of: Option<u64>,
    ) -> (Value, Vec<Value>) {
        let (content, kills) = (fields(&from["content"]), fields(&from["kills"]));
        let repeats = fields(&from["repeats"]);
        let (timed, wrong) =
            repeats::overlay(&content, &repeats.clone().into(), manifest, self.now);
        let parts = Parts {
            content: &timed,
            segments: &segments.all.clone().into(),
            kills: &kills,
        };
        let (config, mut issues) = build(scope, manifest, number, &parts, rollback_of, self.now);
        issues.extend(wrong);
        let mut revision = json!({
            "revision": number,
            "contentRevision": content_revision,
            "content": content,
            "kills": kills,
            "config": config,
        });
        let own = fields(&from["segments"]);
        if !own.is_empty() {
            revision["segments"] = own.into();
        }
        if !repeats.is_empty() {
            revision["repeats"] = repeats.into();
        }
        segments.describe(&mut revision);
        (revision, issues)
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
        let mut known = json!({ "revision": 0, "contentRevision": 0, "content": {}, "kills": {} });
        let content = |revision: &Value| {
            let mut parts = reviewed(revision);
            parts.remove("members");
            parts
        };
        let same = |a: &Fields, b: &Fields| equal(&a.clone().into(), &b.clone().into());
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
                    let unreviewed = same(&content(&found), &content(&known))
                        && equal(&found["contentRevision"], base);
                    let others = |revision: &Value, part: &str, name: &Value| {
                        let mut rest = fields(&revision[part]);
                        rest.remove(name.as_str().unwrap_or_default());
                        rest
                    };
                    let kills = same(&fields(&found["kills"]), &fields(&known["kills"]));
                    let segments = fields(&found["segments"]);
                    let mut members = carried(&segments, &known, &fields(&entry["members"]));
                    let sound = if let Some(feature) = entry.get("feature") {
                        // An emergency changes one kill switch and nothing else.
                        unreviewed
                            && same(
                                &others(&found, "kills", feature),
                                &others(&known, "kills", feature),
                            )
                    } else if let Some(segment) = entry.get("segment") {
                        // New members of one list, which the entry counts.
                        members = others(&known, "members", segment);
                        let list = &found["members"][segment.as_str().unwrap_or_default()];
                        members.insert(text(segment), list.clone());
                        unreviewed && kills && equal(&list["count"], &entry["count"])
                    } else if entry["action"] == "repeat.next" {
                        // The windows follow from the times, which are what they were.
                        unreviewed && kills
                    } else if entry["action"] == "segments.share" {
                        unreviewed && kills && equal(&found["shared"], &entry["shared"])
                    } else if let Some(target) = entry.get("rollbackOf") {
                        let target = stream.revision(number(target))?.unwrap_or_default();
                        members = restored(&segments, &known, &target).0;
                        kills
                            && equal(&found["contentRevision"], published)
                            && same(&content(&found), &content(&target))
                    } else {
                        let digest = text(&entry["digest"]);
                        let mut proposed = content(&found);
                        if let Some(members) = entry.get("members") {
                            proposed.insert("members".into(), members.clone());
                        }
                        kills
                            && equal(&found["contentRevision"], published)
                            && digest_of(base, &proposed) == digest
                            && entry["approvals"].as_array().is_some_and(|list| {
                                list.iter().all(|approval| {
                                    let by = text(&approval["by"]);
                                    !authors.contains(&(draft.clone(), by.clone()))
                                        && reviews.contains(&(draft.clone(), digest.clone(), by))
                                })
                            })
                    };
                    if let Some(shared) = found.get("shared") {
                        let place = Scope {
                            environment: SHARED.into(),
                            ..scope.clone()
                        };
                        let source = self.stream(&place).revision(number(shared))?;
                        members = fields(&source.unwrap_or_default()["members"]);
                    }
                    let sound = sound && same(&members, &fields(&found["members"]));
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
        let stream = self.stream(scope);
        let current = stream.newest()?;
        // Members of now stay by themselves, and are nothing that somebody proposes.
        let kept = json!({
            "segments": current.as_ref().map(|one| &one["segments"]),
            "repeats": current.as_ref().map(|one| &one["repeats"]),
        });
        let parts = self.reviewable(scope, &manifest, body, &kept)?;
        if stream.draft(id)?.is_some() {
            return refuse("conflict");
        }
        if stream.drafts()?.len() >= PAGE as usize {
            return refuse("limit");
        }
        let base = base_of(current.as_ref(), body.get("base"))?;
        let members = fields(parts.get("members").unwrap_or_default());
        let replaces = replaced(&members, current.as_ref(), &Value::Null, &body["replaces"])?;
        let mut draft = json!({
            "id": id,
            "status": "open",
            "base": base,
            "digest": digest_of(&base.into(), &parts),
            "authors": [self.by],
            "approvals": [],
        });
        for (name, part) in parts {
            draft[name] = part;
        }
        if !replaces.is_empty() {
            draft["replaces"] = replaces.into();
        }
        describe(&mut draft, body)?;
        self.save(scope, entry("draft.create", "draft"), draft)
    }

    pub fn update_draft(&self, scope: &Scope, id: &str, body: &Value) -> Outcome {
        self.enter("draft", scope)?;
        let manifest = self.manifest_of(scope)?;
        let kept = self.stream(scope).draft(id)?.unwrap_or_default();
        let parts = self.reviewable(scope, &manifest, body, &kept)?;
        let old = self.open(scope, id)?;
        if body.get("digest") != Some(&old["digest"]) {
            return refuse("conflict");
        }
        let current = self.stream(scope).newest()?;
        let base = base_of(current.as_ref(), body.get("base"))?;
        // What the draft keeps may be older than the content it is based on from now on. Whoever
        // does not say which segments or times they want would undo what others published.
        let newest = current.as_ref().unwrap_or(&Value::Null);
        let outdated =
            |name: &str| body[name].is_null() && fields(&old[name]) != fields(&newest[name]);
        if old["base"] != base && ["segments", "repeats"].into_iter().any(outdated) {
            return refuse("conflict");
        }
        let members = fields(parts.get("members").unwrap_or_default());
        let replaces = replaced(&members, current.as_ref(), &old, &body["replaces"])?;
        let mut draft = without_schedule(old);
        draft["base"] = base.into();
        draft["digest"] = digest_of(&base.into(), &parts).into();
        if let Some(fields) = draft.as_object_mut() {
            fields.remove("segments");
            fields.remove("members");
            fields.remove("replaces");
            fields.remove("repeats");
            fields.extend(parts);
            if !replaces.is_empty() {
                fields.insert("replaces".into(), replaces.into());
            }
        }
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
        self.close(scope, id)
    }

    pub(crate) fn close(&self, scope: &Scope, id: &str) -> Outcome {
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
        let (own, proposed) = (fields(&draft["segments"]), fields(&draft["members"]));
        let segments = self.segments_of(scope, &own, &current, &proposed)?;
        let mut from = draft.clone();
        from["kills"] = current["kills"].clone();
        let (_, mut issues) = self.compose(scope, &manifest, (1, 1), &from, &segments, None);
        issues.extend(self.unfit(scope, &manifest, &segments)?);
        let changes = diff_policies(&fields(&current["content"]), &fields(&draft["content"]));
        let mut answer = json!({ "issues": issues, "changes": changes });
        let changes = diff_segments(&fields(&current["segments"]), &own);
        if !changes.is_empty() {
            answer["segmentChanges"] = changes.into();
        }
        let (old, new) = (fields(&current["repeats"]), fields(&draft["repeats"]));
        let names: BTreeSet<&String> = old.keys().chain(new.keys()).collect();
        let changes: Vec<Value> = names
            .into_iter()
            .filter(|name| old.get(*name) != new.get(*name))
            .map(|name| {
                let mut change = json!({ "feature": name });
                for (side, all) in [("before", &old), ("after", &new)] {
                    if let Some(repeat) = all.get(name) {
                        change[side] = repeat.clone();
                    }
                }
                change
            })
            .collect();
        if !changes.is_empty() {
            answer["repeatChanges"] = changes.into();
        }
        if !proposed.is_empty() {
            answer["memberChanges"] = self.member_changes(scope, &current, &proposed)?;
        }
        Ok(answer)
    }

    /// Configuration of a revision with its members, without policies and segments that no
    /// longer fit the definitions.
    fn usable(&self, scope: &Scope, manifest: &Manifest, published: &Value) -> Outcome {
        let (mut content, _) = repeats::overlay(
            &fields(&published["content"]),
            &published["repeats"],
            manifest,
            self.now,
        );
        let mut segments = fields(&published["config"]["segments"]);
        let (kills, none) = (fields(&published["kills"]), Fields::new());
        let number = revision_of(Some(published));
        let make = |content: &Fields, segments: &Fields, kills: &Fields| {
            let parts = Parts {
                content,
                segments: &segments.clone().into(),
                kills,
            };
            build(scope, manifest, number, &parts, None, self.now)
        };
        loop {
            let (config, issues) = make(&content, &segments, &kills);
            let paths: Vec<String> = issues
                .iter()
                .map(|issue| format!("{}.", issue["path"].as_str().unwrap_or_default()))
                .collect();
            let at = |prefix: String| paths.iter().any(|path| path.starts_with(&prefix));
            let fit = segments.len();
            segments.retain(|name, _| !at(format!("segments.{name}.")));
            if segments.len() < fit {
                continue;
            }
            // The path may also be that of a longer name, so each candidate is checked alone.
            let unfit: Vec<String> = content
                .iter()
                .filter(|(key, policy)| {
                    let alone = Fields::from_iter([((*key).clone(), (*policy).clone())]);
                    at(format!("features.{key}.")) && !make(&alone, &segments, &none).1.is_empty()
                })
                .map(|(key, _)| key.clone())
                .collect();
            if unfit.is_empty() {
                return expanded(self.db, scope, &config, &published["members"]);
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
        let next = revision_of(current.as_ref()) + 1;
        let now = current.clone().unwrap_or_default();
        let (own, proposed) = (fields(&draft["segments"]), fields(&draft["members"]));
        let segments = self.segments_of(scope, &own, &now, &proposed)?;
        let mut from = draft.clone();
        from["kills"] = now["kills"].clone();
        let (revision, _) = self.compose(scope, &manifest, (next, next), &from, &segments, None);
        let (config, members) = (&revision["config"], &revision["members"]);
        let config = expanded(self.db, scope, config, members)?;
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
                before.config = Some(shared(&self.usable(&project, &manifest, &base)?)?);
                after.config = before.config.clone();
            }
            if inputs.is_empty() {
                return Ok(json!([]));
            }
            if let Some(current) = &current {
                let usable = self.usable(scope, &manifest, current)?;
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
                    tenants.insert(name, local(&self.usable(&place, &manifest, &found)?)?);
                }
            }
            if inputs.is_empty() {
                return Ok(json!([]));
            }
            if let Some(current) = &current {
                before.config = Some(shared(&self.usable(scope, &manifest, current)?)?);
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

    pub(crate) fn publish_draft(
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
            || !replaces_current(&draft, current.as_ref().unwrap_or(&Value::Null))
        {
            return refuse("conflict");
        }
        // Approval is for exact content, so make sure that this is it.
        if draft["digest"] != digest_of(&draft["base"], &reviewed(&draft)).as_str() {
            return Err(Failure::Refused(
                "invalid",
                vec![problem("digest", "invalid-value")],
            ));
        }
        if draft["approvals"].as_array().map_or(0, Vec::len) < self.approvals(scope)? {
            return refuse("approval-required");
        }
        let next = revision_of(current.as_ref()) + 1;
        let current = current.unwrap_or_default();
        let (own, proposed) = (fields(&draft["segments"]), fields(&draft["members"]));
        let segments = self.segments_of(scope, &own, &current, &proposed)?;
        let mut from = draft.clone();
        from["kills"] = current["kills"].clone();
        let (revision, mut issues) =
            self.compose(scope, &manifest, (next, next), &from, &segments, None);
        if segments.shared.is_none() {
            let content = fields(&draft["content"]);
            issues.extend(self.segment_issues(scope, &content, &own, &segments.members)?);
        }
        issues.extend(self.experiment_issues(scope, &fields(&draft["content"]))?);
        if !issues.is_empty() {
            return Err(Failure::Refused("invalid", issues));
        }
        let mut entry = entry("publish", "publish");
        entry.insert("reason".into(), reason.into());
        entry.insert("approvals".into(), draft["approvals"].clone());
        if !proposed.is_empty() {
            entry.insert("members".into(), proposed.into());
        }
        let mut draft = without_schedule(draft);
        draft["status"] = "published".into();
        let step = Step {
            entry,
            revision: Some(revision),
            draft: Some(draft),
        };
        let answer = self.release(scope, step, issues)?;
        self.share(scope, "publish")?;
        Ok(answer)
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
        let (Some(target), Some(current)) = (stream.revision(to)?, stream.newest()?) else {
            return refuse("not-found");
        };
        if revision_of(Some(&current)) != expected {
            return refuse("conflict");
        }
        let own = fields(&target["segments"]);
        let mut segments = self.segments_of(scope, &own, &current, &Fields::new())?;
        let mut from = target.clone();
        from["kills"] = current["kills"].clone();
        let mut lost = Vec::new();
        if segments.shared.is_none() {
            let (members, then) = restored(&own, &current, &target);
            lost = self.forgotten(scope, &then)?;
            segments.members = members;
        }
        let next = expected + 1;
        let (revision, mut issues) =
            self.compose(scope, &manifest, (next, next), &from, &segments, Some(to));
        issues.extend(lost);
        issues.extend(self.experiment_issues(scope, &fields(&target["content"]))?);
        if !issues.is_empty() {
            return Err(Failure::Refused("invalid", issues));
        }
        let mut entry = entry("rollback", "rollback");
        entry.insert("reason".into(), reason.into());
        entry.insert("rollbackOf".into(), to.into());
        let step = Step {
            entry,
            revision: Some(revision),
            draft: None,
        };
        let answer = self.release(scope, step, issues)?;
        self.share(scope, "rollback")?;
        Ok(answer)
    }

    /// Switches a feature off at once, or lifts that again. Needs no review.
    pub fn emergency(&self, scope: &Scope, body: &Value) -> Outcome {
        self.enter("emergency", scope)?;
        let feature = check_text(body.get("feature"), 256)?;
        let reason = check_text(body.get("reason"), 2_000)?;
        let Some(killed) = body.get("killed").and_then(Value::as_bool) else {
            return refuse("invalid");
        };
        let until = match body.get("untilMs") {
            None => None,
            Some(_) if !killed || scope.tenant.is_some() => return refuse("invalid"),
            until => Some(check_integer(until, self.now + 1, LATEST)?),
        };
        self.switch(scope, feature, killed, until, reason, "emergency")
    }

    /// Uses the kill switch of a feature, for whoever may do it because of `permission`.
    pub(crate) fn switch(
        &self,
        scope: &Scope,
        feature: &str,
        killed: bool,
        until: Option<u64>,
        reason: &str,
        permission: &str,
    ) -> Outcome {
        let manifest = self.manifest_of(scope)?;
        let kill = until.map_or_else(|| json!({}), |until| json!({ "untilMs": until }));
        if scope.environment == SHARED {
            return refuse("not-found");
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
        let own = fields(&current["segments"]);
        let segments = self.segments_of(scope, &own, &current, &Fields::new())?;
        let mut from = current.clone();
        from["kills"] = kills.into();
        let numbers = (next, content_revision(Some(&current)));
        let (revision, issues) = self.compose(scope, &manifest, numbers, &from, &segments, None);
        let action = if killed {
            "emergency.kill"
        } else {
            "emergency.restore"
        };
        let mut entry = entry(action, permission);
        entry.insert("reason".into(), reason.into());
        entry.insert("feature".into(), feature.into());
        self.release(
            scope,
            Step {
                entry,
                revision: Some(revision),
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
        let mut tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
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
        // An environment can refuse shared segments after others got them.
        let part = tx.savepoint()?;
        let control = Control { db: &part, by, now };
        let outcome = control
            .enter("publish", &scope)
            .and_then(|()| control.publish_draft(&scope, &id, reason, None, None));
        match outcome {
            Ok(result) => {
                part.commit()?;
                published.push((scope, result));
            }
            Err(Failure::Refused(..)) => {
                part.finish()?;
                let mut entry = entry("publish", "publish");
                entry.insert("outcome".into(), "failed".into());
                entry.insert("reason".into(), reason.into());
                let control = Control { db: &tx, by, now };
                control.save(&scope, entry, without_schedule(draft.clone()))?;
            }
            Err(broken) => return Err(broken),
        }
        tx.commit()?;
    }
    Ok(published)
}
