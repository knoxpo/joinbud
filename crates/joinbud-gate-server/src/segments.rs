//! Members of the segments that are lists, and segments that all environments of a project share.
//!
//! A list can have many thousand members that change every hour, so reviews, revisions and the
//! audit log hold only its hash and its length. The members themselves are stored once by hash.
use crate::control::{
    Control, Fields, Outcome, Step, content_revision, entry, fields, number, problem, revision_of,
    sha256,
};
use crate::roles;
use crate::store::{Failure, Scope, refuse};
use joinbud_gate::Manifest;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

/// In the place of an environment: the segments that all environments share. It is a row like
/// that of an environment, so it has reviews, a log and roles of its own.
pub const SHARED: &str = "*";
/// The engine accepts so many in one list.
const MEMBERS: usize = 50_000;
/// Of all lists of a configuration, so that it stays below the 16 MiB an engine reads.
const ALL_MEMBERS: u64 = 500_000;
const ALL_BYTES: u64 = 12 * 1024 * 1024;
/// How long a list stays that nothing uses any more.
const KEEP: u64 = 86_400_000;
const KEEP_AT_MOST: i64 = 100;
/// Changes from other systems are collected until they pause for this long, or for the longest
/// time. Some send one request for each person, and each publication reaches every application.
const PAUSE: u64 = 10_000;
const LONGEST: u64 = 300_000;
/// Changes that may wait in one environment, and their size together.
const WAITING: i64 = 100_000;
const WAITING_BYTES: i64 = 64 * 1024 * 1024;

/// Whether a segment is a list whose members are stored here.
fn is_stored(segment: &Value) -> bool {
    segment.get("identity").is_some() && segment.get("members").is_none()
}

/// Fills lists that are stored here, for an engine or for validation.
fn filled(config: &Value, mut members: impl FnMut(&str) -> Outcome) -> Outcome {
    let mut config = config.clone();
    if let Some(segments) = config.get_mut("segments").and_then(Value::as_object_mut) {
        for (name, segment) in segments {
            if is_stored(segment) {
                segment["members"] = members(name)?;
            }
        }
    }
    Ok(config)
}

/// A configuration with empty lists, which is as valid as the one with their members.
pub fn emptied(config: &Value) -> Value {
    filled(config, |_| Ok(json!([]))).unwrap_or_default()
}

/// A configuration with the members of its lists.
pub fn expanded(db: &Connection, scope: &Scope, config: &Value, members: &Value) -> Outcome {
    filled(config, |name| {
        members[name]["hash"]
            .as_str()
            .map_or_else(|| Ok(json!([])), |hash| read(db, scope, hash))
    })
}

/// Where the lists of an environment are. A hash from another one names nothing here, so nobody
/// gets members of an environment that they may not read by proposing its hash.
const HOME: &str = "CASE WHEN EXISTS (SELECT 1 FROM environments WHERE project = ?1 AND name = '*')
  THEN '*' ELSE ?2 END";

fn read(db: &Connection, scope: &Scope, hash: &str) -> Outcome {
    let text: Option<String> = db
        .prepare_cached(&format!(
            "SELECT ids FROM lists WHERE project = ?1 AND environment = {HOME} AND hash = ?3"
        ))?
        .query_row([&scope.project, &scope.environment, hash], |row| row.get(0))
        .optional()?;
    let Some(text) = text else {
        return Err(Failure::Broken(format!("list {hash} is missing")));
    };
    serde_json::from_str(&text).map_err(|error| Failure::Broken(format!("stored list: {error}")))
}

fn stored(db: &Connection, scope: &Scope, hash: &Value) -> Outcome<bool> {
    let mut statement = db.prepare_cached(&format!(
        "SELECT 1 FROM lists WHERE project = ?1 AND environment = {HOME} AND hash = ?3"
    ))?;
    Ok(statement.exists(params![scope.project, scope.environment, hash.as_str()])?)
}

/// Reads members from a request. Repeated ones count once.
fn ids(value: Option<&Value>) -> Outcome<BTreeSet<String>> {
    let Some(list) = value.and_then(Value::as_array) else {
        return refuse("invalid");
    };
    let mut ids = BTreeSet::new();
    for id in list {
        // An engine refuses longer text, and an empty identity is nobody.
        match id.as_str() {
            Some(id) if !id.is_empty() && id.len() <= 4_096 => ids.insert(id.to_owned()),
            _ => return refuse("invalid"),
        };
    }
    Ok(ids)
}

/// Stores a list, and returns its hash and its length.
fn store(db: &Connection, scope: &Scope, now: u64, ids: &BTreeSet<String>) -> Outcome {
    if ids.len() > MEMBERS {
        return refuse("too-large");
    }
    let text = json!(ids).to_string();
    let hash = sha256(text.as_bytes());
    db.execute(
        &format!(
            "INSERT INTO lists VALUES (?1, {HOME}, ?3, ?4, ?5, ?6)
             ON CONFLICT (project, environment, hash) DO UPDATE SET at_ms = ?5"
        ),
        params![
            scope.project,
            scope.environment,
            hash,
            ids.len() as i64,
            now as i64,
            text
        ],
    )?;
    Ok(json!({ "hash": hash, "count": ids.len() }))
}

/// Deletes lists that nothing has used for a day.
fn clean(db: &Connection, project: &str, now: u64) -> Outcome<()> {
    db.execute(
        "DELETE FROM lists WHERE project = ?1 AND (environment, hash) NOT IN (
           SELECT environment, value ->> 'hash' FROM revisions AS one, json_each(body, '$.members')
           WHERE project = ?1 AND revision = (
             SELECT MAX(revision) FROM revisions WHERE project = one.project
             AND environment = one.environment AND tenant = one.tenant)
           UNION
           SELECT environment, value ->> 'hash' FROM drafts, json_each(body, '$.members')
           WHERE project = ?1 AND status = 'open'
           UNION
           SELECT environment, value FROM drafts, json_each(body, '$.replaces')
           WHERE project = ?1 AND status = 'open' AND value IS NOT NULL)
         AND (at_ms < ?2 OR rowid NOT IN (
           SELECT rowid FROM lists WHERE project = ?1 ORDER BY at_ms DESC LIMIT ?3))",
        params![project, now.saturating_sub(KEEP) as i64, KEEP_AT_MOST],
    )?;
    Ok(())
}

/// Members after a publication: those that a draft proposes, else those of now. A list whose
/// identity changed starts empty, because its members were other things.
pub fn carried(segments: &Fields, current: &Value, proposed: &Fields) -> Fields {
    let stored = segments.iter().filter(|(_, segment)| is_stored(segment));
    let members = stored.filter_map(|(name, segment)| {
        let same = current["config"]["segments"][name]["identity"] == segment["identity"];
        let now = current["members"].get(name).filter(|_| same);
        Some((name.clone(), proposed.get(name).or(now)?.clone()))
    });
    members.collect()
}

/// The lists that new members of a draft replace, by their hash, or null where there is none. An
/// author who worked with an older list than now is refused. Not part of what people review, because
/// it only prevents a publication.
pub fn replaced(
    members: &Fields,
    current: Option<&Value>,
    kept: &Value,
    given: &Value,
) -> Outcome<Fields> {
    let mut lists = Fields::new();
    for (name, list) in members {
        let now = current.map_or(&Value::Null, |current| &current["members"][name]["hash"]);
        let from = match given.get(name) {
            Some(from) if from != now => return refuse("conflict"),
            None if kept["members"].get(name) == Some(list) => &kept["replaces"][name],
            _ => now,
        };
        lists.insert(name.clone(), from.clone());
    }
    Ok(lists)
}

/// Whether the lists that a draft replaces are still those of now. Otherwise it would bring back
/// people who were removed since.
pub fn replaces_current(draft: &Value, current: &Value) -> bool {
    fields(&draft["members"])
        .keys()
        .all(|name| draft["replaces"][name] == current["members"][name]["hash"])
}

/// Members after a rollback to `target`: those of now, and for lists that exist no more those of
/// then, which are also returned alone.
pub fn restored(segments: &Fields, current: &Value, target: &Value) -> (Fields, Fields) {
    let now = carried(segments, current, &Fields::new());
    let mut then = carried(segments, target, &Fields::new());
    then.retain(|name, _| {
        let known = &current["config"]["segments"][name]["identity"];
        *known != target["config"]["segments"][name]["identity"]
    });
    let mut all = then.clone();
    all.extend(now);
    (all, then)
}

/// Segments of a new configuration, where they come from and their members.
#[derive(Default)]
pub struct Segments {
    pub all: Fields,
    pub members: Fields,
    /// Revision of the shared segments, if they are.
    pub shared: Option<u64>,
}

impl Segments {
    /// Adds what a revision says about them.
    pub fn describe(&self, revision: &mut Value) {
        if !self.members.is_empty() {
            revision["members"] = self.members.clone().into();
        }
        if let Some(shared) = self.shared {
            revision["shared"] = shared.into();
        }
    }
}

fn shared_scope(project: &str) -> Scope {
    Scope {
        project: project.into(),
        environment: SHARED.into(),
        tenant: None,
    }
}

/// Whether all environments of a project share their segments.
pub fn are_shared(db: &Connection, project: &str) -> Outcome<bool> {
    let mut statement =
        db.prepare_cached("SELECT 1 FROM environments WHERE project = ?1 AND name = '*'")?;
    Ok(statement.exists([project])?)
}

/// Whether a project has a segment, published or proposed.
fn exist(db: &Connection, project: &str) -> Outcome<bool> {
    let mut statement = db.prepare_cached(
        "SELECT 1 FROM revisions AS one WHERE project = ?1 AND body -> '$.segments' IS NOT NULL
           AND revision = (SELECT MAX(revision) FROM revisions WHERE project = one.project
             AND environment = one.environment AND tenant = one.tenant)
         UNION ALL
         SELECT 1 FROM drafts WHERE project = ?1 AND status = 'open'
           AND body -> '$.segments' IS NOT NULL",
    )?;
    Ok(statement.exists([project])?)
}

/// Decides whether environments share their segments. Only before there is one, because it would
/// otherwise be unclear whose segments and whose reviews remain.
pub fn set_shared(db: &Connection, project: &str, shared: bool) -> Outcome<()> {
    if are_shared(db, project)? == shared {
        return Ok(());
    }
    if exist(db, project)? {
        return refuse("in-use");
    }
    if shared {
        let sql = "INSERT INTO environments (project, name, approvals) VALUES (?1, '*', 1)";
        db.execute(sql, [project])?;
        return Ok(());
    }
    // Its revisions and its log stay in the database, and continue if this is switched on again.
    for sql in [
        "DELETE FROM grants WHERE project = ?1 AND environment = '*'",
        "DELETE FROM environments WHERE project = ?1 AND name = '*'",
    ] {
        db.execute(sql, [project])?;
    }
    Ok(())
}

/// What changes in a list.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Change {
    Replace,
    Add,
    Remove,
}

impl Change {
    const ALL: [(&'static str, Self); 3] = [
        ("replace", Self::Replace),
        ("add", Self::Add),
        ("remove", Self::Remove),
    ];

    fn of(name: &str) -> Option<Self> {
        let found = Self::ALL.iter().find(|(known, _)| *known == name);
        found.map(|(_, change)| *change)
    }

    fn name(self) -> &'static str {
        let found = Self::ALL.iter().find(|(_, change)| *change == self);
        found.map_or("", |(name, _)| name)
    }

    fn apply(self, ids: BTreeSet<String>, list: &mut BTreeSet<String>) {
        match self {
            Self::Replace => *list = ids,
            Self::Add => list.extend(ids),
            Self::Remove => list.retain(|id| !ids.contains(id)),
        }
    }
}

/// The changes in a request of one of these systems, as their documentation describes it.
fn changes_from(system: &str, body: &Value) -> Outcome<Vec<(Change, BTreeSet<String>)>> {
    let people = |list: &Value, field: &str| {
        let list = list.as_array().into_iter().flatten();
        ids(Some(&list.map(|one| one[field].clone()).collect()))
    };
    match system {
        "amplitude" => {
            let Some(inside) = body["in_cohort"].as_bool() else {
                return refuse("invalid");
            };
            let change = if inside { Change::Add } else { Change::Remove };
            Ok(vec![(change, people(&body["users"], "user_id")?)])
        }
        "mixpanel" => {
            let part = &body["parameters"];
            let first = part["page_info"]["page_count"].as_u64().unwrap_or(1) <= 1;
            let change = match body["action"].as_str() {
                // The other pages of a complete list follow in requests of their own.
                Some("members") if first => Change::Replace,
                Some("members" | "add_members") => Change::Add,
                Some("remove_members") => Change::Remove,
                _ => return refuse("invalid"),
            };
            Ok(vec![(
                change,
                people(&part["members"], "mixpanel_distinct_id")?,
            )])
        }
        // Twilio Segment. One event for each person, alone or as `batch`.
        "segment" => {
            let events = match body.get("batch") {
                None => vec![body],
                Some(list) => list.as_array().into_iter().flatten().collect(),
            };
            let mut changes = Vec::new();
            for event in events {
                let inside = match event["event"].as_str() {
                    Some("Audience Entered") => Some(true),
                    Some("Audience Exited") => Some(false),
                    // The trait has the name of the audience. Others may be there too, so only
                    // a single one is clear.
                    _ => {
                        let traits = event["traits"].as_object().into_iter().flatten();
                        let mut flags = traits.filter_map(|(_, value)| value.as_bool());
                        flags.next().filter(|_| flags.next().is_none())
                    }
                };
                let Some(inside) = inside else {
                    return refuse("invalid");
                };
                let change = if inside { Change::Add } else { Change::Remove };
                changes.push((change, ids(Some(&json!([event["userId"]])))?));
            }
            Ok(changes)
        }
        _ => refuse("not-found"),
    }
}

/// Changes that other systems sent, in their order.
#[derive(Default)]
struct Waiting {
    changes: Vec<(Change, BTreeSet<String>)>,
    /// Everybody who sent one of them.
    senders: BTreeSet<String>,
    /// Who sent the last one.
    last: Option<String>,
}

impl Control<'_> {
    /// Segments that a configuration of this scope has. `own` are those of its own content.
    pub(crate) fn segments_of(
        &self,
        scope: &Scope,
        own: &Fields,
        current: &Value,
        proposed: &Fields,
    ) -> Outcome<Segments> {
        if scope.tenant.is_none()
            && scope.environment != SHARED
            && are_shared(self.db, &scope.project)?
        {
            let place = shared_scope(&scope.project);
            let newest = self.stream(&place).newest()?.unwrap_or_default();
            return Ok(Segments {
                all: fields(&newest["segments"]),
                members: fields(&newest["members"]),
                shared: Some(revision_of(Some(&newest))).filter(|number| *number > 0),
            });
        }
        Ok(Segments {
            all: own.clone(),
            members: carried(own, current, proposed),
            shared: None,
        })
    }

    /// What is wrong with segments in the content of a draft, besides what an engine finds.
    pub(crate) fn segment_issues(
        &self,
        scope: &Scope,
        content: &Fields,
        segments: &Fields,
        members: &Fields,
    ) -> Outcome<Vec<Value>> {
        let mut issues = Vec::new();
        if scope.environment == SHARED {
            // The shared segments have no features.
            let keys = content.keys();
            issues.extend(keys.map(|key| problem(format!("features.{key}"), "authority")));
        } else if !segments.is_empty() && are_shared(self.db, &scope.project)? {
            issues.push(problem("segments", "authority"));
        }
        let (mut count, mut bytes) = (0, 0);
        for (name, list) in members {
            let path = format!("segments.{name}.members");
            if !segments.get(name).is_some_and(is_stored) {
                issues.push(problem(path, "unknown-field"));
                continue;
            }
            let found: Option<(i64, i64)> = self
                .db
                .query_row(
                    &format!(
                        "SELECT count, length(CAST(ids AS BLOB)) FROM lists
                         WHERE project = ?1 AND environment = {HOME} AND hash = ?3"
                    ),
                    params![scope.project, scope.environment, list["hash"].as_str()],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            // Nothing else may come along with the hash.
            let exact = |found: &(i64, i64)| {
                list["count"] == found.0 && list.as_object().is_some_and(|list| list.len() == 2)
            };
            let Some(found) = found.filter(exact) else {
                issues.push(problem(path, "invalid-value"));
                continue;
            };
            count += found.0 as u64;
            bytes += found.1 as u64;
        }
        if count > ALL_MEMBERS || bytes > ALL_BYTES {
            issues.push(problem("segments", "limit"));
        }
        Ok(issues)
    }

    /// What environments would find wrong with shared segments.
    pub(crate) fn unfit(
        &self,
        scope: &Scope,
        manifest: &Manifest,
        segments: &Segments,
    ) -> Outcome<Vec<Value>> {
        let mut issues = Vec::new();
        for (place, current) in self.sharing(scope)? {
            let numbers = (1, 1);
            let (_, found) = self.compose(&place, manifest, numbers, &current, segments, None);
            issues.extend(found.into_iter().map(|mut issue| {
                issue["environment"] = place.environment.as_str().into();
                issue
            }));
        }
        issues.truncate(100);
        Ok(issues)
    }

    /// The environments that get new shared segments, with their newest revision. Those where
    /// nothing was published yet get them with their first publication.
    fn sharing(&self, scope: &Scope) -> Outcome<Vec<(Scope, Value)>> {
        let mut found = Vec::new();
        if scope.environment != SHARED {
            return Ok(found);
        }
        let sql = "SELECT name FROM environments WHERE project = ?1 AND name <> '*'";
        let mut statement = self.db.prepare_cached(sql)?;
        let names = statement.query_map([&scope.project], |row| row.get(0))?;
        for environment in names.collect::<Result<Vec<String>, _>>()? {
            let place = Scope {
                environment,
                ..scope.clone()
            };
            if let Some(current) = self.stream(&place).newest()? {
                found.push((place, current));
            }
        }
        Ok(found)
    }

    /// How many members a draft adds to each list and removes from it.
    pub(crate) fn member_changes(
        &self,
        scope: &Scope,
        current: &Value,
        proposed: &Fields,
    ) -> Outcome {
        let list = |entry: &Value| match entry["hash"].as_str() {
            Some(hash) if stored(self.db, scope, &entry["hash"])? => {
                ids(Some(&read(self.db, scope, hash)?))
            }
            _ => Ok(BTreeSet::new()),
        };
        let mut changes = Vec::new();
        for (name, entry) in proposed {
            let (before, after) = (list(&current["members"][name])?, list(entry)?);
            changes.push(json!({
                "segment": name,
                "count": after.len(),
                "added": after.difference(&before).count(),
                "removed": before.difference(&after).count(),
            }));
        }
        Ok(changes.into())
    }

    /// Members that a rollback cannot bring back, because they have been deleted since.
    pub(crate) fn forgotten(&self, scope: &Scope, members: &Fields) -> Outcome<Vec<Value>> {
        let mut issues = Vec::new();
        for (name, list) in members {
            if !stored(self.db, scope, &list["hash"])? {
                issues.push(problem(format!("segments.{name}.members"), "missing-field"));
            }
        }
        Ok(issues)
    }

    /// Stores members for a draft, which then names them by their hash.
    pub fn upload(&self, scope: &Scope, body: &Value) -> Outcome {
        self.enter("draft", scope)?;
        self.manifest_json(scope)?;
        let list = store(self.db, scope, self.now, &ids(body.get("members"))?)?;
        clean(self.db, &scope.project, self.now)?;
        Ok(list)
    }

    /// The members that a draft proposes, for the people who review it, and those it replaces.
    pub fn draft_members(&self, scope: &Scope, id: &str, name: &str) -> Outcome {
        self.enter("read", scope)?;
        let draft = self.find(scope, id)?;
        let list = &draft["members"][name]["hash"];
        let Some(hash) = list.as_str().filter(|_| draft["status"] == "open") else {
            return refuse("not-found");
        };
        let old = &draft["replaces"][name];
        let replaces = match old.as_str() {
            Some(hash) if stored(self.db, scope, old)? => read(self.db, scope, hash)?,
            _ => json!([]),
        };
        Ok(json!({ "members": read(self.db, scope, hash)?, "replaces": replaces }))
    }

    /// The members of one list.
    pub fn members(&self, scope: &Scope, name: &str) -> Outcome {
        self.enter("read", scope)?;
        let newest = self.stream(scope).newest()?.unwrap_or_default();
        let segment = &newest["config"]["segments"][name];
        let members = if is_stored(segment) {
            match newest["members"][name]["hash"].as_str() {
                Some(hash) => read(self.db, scope, hash)?,
                None => json!([]),
            }
        } else if let Some(members) = segment.get("members") {
            members.clone()
        } else {
            return refuse("not-found");
        };
        Ok(json!({ "identity": segment["identity"], "members": members }))
    }

    /// The newest revision, after checking that the members of a list in it may change directly.
    fn changeable(&self, scope: &Scope, name: &str) -> Outcome {
        self.enter("sync", scope)?;
        let reviewed: Option<bool> = self
            .db
            .query_row(
                // Shared lists reach every environment, so the strictest one decides.
                "SELECT (SELECT MAX(reviewed_members) FROM environments
                         WHERE project = ?1 AND ?2 IN (name, '*'))
                 FROM environments WHERE project = ?1 AND name = ?2",
                [&scope.project, &scope.environment],
                |row| row.get(0),
            )
            .optional()?;
        let newest = self.stream(scope).newest()?.unwrap_or_default();
        // A shared list changes where it belongs.
        if reviewed.is_none() || !newest["segments"].get(name).is_some_and(is_stored) {
            return refuse("not-found");
        }
        if reviewed == Some(true) {
            return refuse("approval-required");
        }
        Ok(newest)
    }

    /// Replaces, adds or removes members at once, without a review.
    pub fn change_members(&self, scope: &Scope, name: &str, body: &Value) -> Outcome {
        self.changeable(scope, name)?;
        let mut changes = Vec::new();
        for (field, change) in Change::ALL {
            if body.get(field).is_some() {
                changes.push((change, ids(body.get(field))?));
            }
        }
        if changes.is_empty() {
            return refuse("invalid");
        }
        // What waits was sent before this.
        let mut waiting = self.take_waiting(scope, name)?;
        waiting.changes.extend(changes);
        self.write_members(scope, name, waiting)
    }

    /// Accepts a request of another system. Its changes are applied together with the next ones.
    pub fn receive_members(
        &self,
        scope: &Scope,
        name: &str,
        system: &str,
        body: &Value,
    ) -> Outcome {
        self.changeable(scope, name)?;
        for (change, ids) in changes_from(system, body)? {
            if ids.len() > MEMBERS {
                return refuse("too-large");
            }
            self.db.execute(
                "INSERT INTO waiting (project, environment, segment, at_ms, by, change, ids)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    scope.project,
                    scope.environment,
                    name,
                    self.now as i64,
                    self.by,
                    change.name(),
                    json!(ids).to_string()
                ],
            )?;
        }
        let (count, bytes): (i64, i64) = self.db.query_row(
            "SELECT COUNT(*), ifnull(SUM(octet_length(ids)), 0) FROM waiting
             WHERE project = ?1 AND environment = ?2",
            [&scope.project, &scope.environment],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if count > WAITING || bytes > WAITING_BYTES {
            return refuse("too-many-attempts");
        }
        // Mixpanel wants to read this, and the others read only the status.
        Ok(json!({ "action": body["action"], "status": "success" }))
    }

    /// Takes what waits for a list. Changes of a sender who may not change it any more are
    /// dropped, which the audit log records under the name of that sender.
    fn take_waiting(&self, scope: &Scope, name: &str) -> Outcome<Waiting> {
        let place = [&scope.project, &scope.environment, name];
        let mut statement = self.db.prepare_cached(
            "SELECT change, ids, by FROM waiting
             WHERE project = ?1 AND environment = ?2 AND segment = ?3 ORDER BY id",
        )?;
        let rows = statement.query_map(place, |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })?;
        let mut found = Waiting::default();
        let mut known = BTreeMap::new();
        for row in rows {
            let (change, ids, by) = row?;
            let allowed = match known.get(&by) {
                Some(allowed) => *allowed,
                None => {
                    let allowed = roles::granted(self.db, &by, scope)?.contains(&"sync");
                    known.insert(by.clone(), allowed);
                    allowed
                }
            };
            if !allowed {
                continue;
            }
            let ids = serde_json::from_str(&ids)
                .map_err(|error| Failure::Broken(format!("waiting members: {error}")))?;
            found
                .changes
                .extend(Change::of(&change).map(|change| (change, ids)));
            found.last = Some(by);
        }
        self.db.execute(
            "DELETE FROM waiting WHERE project = ?1 AND environment = ?2 AND segment = ?3",
            place,
        )?;
        for (by, allowed) in known {
            if allowed {
                found.senders.insert(by);
            } else {
                Control { by: &by, ..*self }.fail_members(scope, name, "denied")?;
            }
        }
        Ok(found)
    }

    /// Records that members did not change.
    fn fail_members(&self, scope: &Scope, name: &str, reason: &str) -> Outcome<()> {
        let mut entry = entry("segment.members", "sync");
        entry.insert("outcome".into(), "failed".into());
        entry.insert("segment".into(), name.into());
        entry.insert("reason".into(), reason.into());
        let step = Step {
            entry,
            revision: None,
            draft: None,
        };
        self.act(scope, step)
    }

    fn write_members(
        &self,
        scope: &Scope,
        name: &str,
        Waiting {
            changes, senders, ..
        }: Waiting,
    ) -> Outcome {
        let current = self.stream(scope).newest()?.unwrap_or_default();
        let old = &current["members"][name];
        let before: BTreeSet<String> = match old["hash"].as_str() {
            None => BTreeSet::new(),
            Some(hash) => ids(Some(&read(self.db, scope, hash)?))?,
        };
        let mut after = before.clone();
        for (change, ids) in changes {
            change.apply(ids, &mut after);
        }
        let added = after.difference(&before).count();
        let removed = before.difference(&after).count();
        let summary = json!({ "count": after.len(), "added": added, "removed": removed });
        if added + removed == 0 {
            return Ok(summary);
        }
        let list = store(self.db, scope, self.now, &after)?;
        // It stays for another day.
        self.db.execute(
            &format!(
                "UPDATE lists SET at_ms = ?4
                 WHERE project = ?1 AND environment = {HOME} AND hash = ?3"
            ),
            params![
                scope.project,
                scope.environment,
                old["hash"].as_str(),
                self.now as i64
            ],
        )?;
        let mut members = fields(&current["members"]);
        members.insert(name.into(), list);
        let segments = fields(&current["segments"]);
        let content = fields(&current["content"]);
        let issues = self.segment_issues(scope, &content, &segments, &members)?;
        if !issues.is_empty() {
            return Err(Failure::Refused("invalid", issues));
        }
        let mut entry = entry("segment.members", "sync");
        entry.insert("segment".into(), name.into());
        entry.insert("before".into(), before.len().into());
        for field in ["count", "added", "removed"] {
            entry.insert(field.into(), summary[field].clone());
        }
        // Several systems can keep one list, and one revision has the changes of all.
        if senders.iter().any(|sender| sender != self.by) {
            entry.insert("senders".into(), json!(senders));
        }
        let segments = Segments {
            all: segments,
            members,
            shared: None,
        };
        self.release_unreviewed(scope, entry, &current, &segments)?;
        self.share(scope, "sync")?;
        clean(self.db, &scope.project, self.now)?;
        Ok(summary)
    }

    /// Writes a revision that changes segments and nothing that was reviewed there.
    pub(crate) fn release_unreviewed(
        &self,
        scope: &Scope,
        entry: Fields,
        current: &Value,
        segments: &Segments,
    ) -> Outcome<Vec<Value>> {
        let manifest = self.manifest_of(scope)?;
        let next = number(&current["revision"]) + 1;
        let (revision, issues) = self.compose(
            scope,
            &manifest,
            (next, content_revision(Some(current))),
            current,
            segments,
            None,
        );
        self.act(
            scope,
            Step {
                entry,
                revision: Some(revision),
                draft: None,
            },
        )?;
        Ok(issues)
    }

    /// Gives every environment the newest shared segments, or none of them if one cannot use them.
    pub(crate) fn share(&self, scope: &Scope, permission: &str) -> Outcome<()> {
        let none = Fields::new();
        let mut refused = Vec::new();
        for (place, current) in self.sharing(scope)? {
            let segments = self.segments_of(&place, &none, &current, &none)?;
            let mut entry = entry("segments.share", permission);
            entry.insert("shared".into(), segments.shared.into());
            let issues = self.release_unreviewed(&place, entry, &current, &segments)?;
            refused.extend(issues.into_iter().map(|mut issue| {
                issue["environment"] = place.environment.as_str().into();
                issue
            }));
        }
        // New members do not make anything invalid that was not before.
        if permission != "sync" && !refused.is_empty() {
            refused.truncate(100);
            return Err(Failure::Refused("invalid", refused));
        }
        Ok(())
    }
}

/// Applies the changes that other systems sent, one revision for each list. A list that does not
/// accept them any more keeps its members, which the audit log records as failed.
pub fn run_waiting(db: &mut Connection, now: u64) -> Outcome<()> {
    let due: Vec<(String, String, String)> = {
        let mut statement = db.prepare_cached(
            "SELECT project, environment, segment FROM waiting
             GROUP BY project, environment, segment
             HAVING MAX(at_ms) <= ?1 OR MIN(at_ms) <= ?2",
        )?;
        let rows = statement.query_map(
            params![
                now.saturating_sub(PAUSE) as i64,
                now.saturating_sub(LONGEST) as i64
            ],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?;
        rows.collect::<Result<_, _>>()?
    };
    for (project, environment, name) in due {
        let mut tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let scope = Scope {
            project,
            environment,
            tenant: None,
        };
        let waiting = Control {
            db: &tx,
            by: "",
            now,
        }
        .take_waiting(&scope, &name)?;
        let Some(by) = waiting.last.clone() else {
            tx.commit()?;
            continue;
        };
        // A refusal can come after something was written.
        let part = tx.savepoint()?;
        let control = Control {
            db: &part,
            by: &by,
            now,
        };
        let outcome = control
            .changeable(&scope, &name)
            .and_then(|_| control.write_members(&scope, &name, waiting));
        match outcome {
            Ok(_) => part.commit()?,
            Err(Failure::Refused(code, _)) => {
                part.finish()?;
                let control = Control {
                    db: &tx,
                    by: &by,
                    now,
                };
                control.fail_members(&scope, &name, code)?;
            }
            Err(broken) => return Err(broken),
        }
        tx.commit()?;
    }
    Ok(())
}
