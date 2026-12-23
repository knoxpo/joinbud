//! Release pipelines: steps that bring one value of a feature to more and more people.
//!
//! A release acts for whoever started it, with their permissions of that moment. Each step is a
//! change request, so it never goes around a review. Everything that a release did not expect stops
//! it, and it takes nothing back by itself.
use crate::accounts::secret;
use crate::control::{
    Control, Fields, Outcome, Step, check_integer, check_text, content_revision, entry, fields,
    problem,
};
use crate::measure::check_name;
use crate::segments::SHARED;
use crate::store::{Failure, Scope, bound, json as parsed, refuse};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};

const HOUR: u64 = 3_600_000;
/// Rules that a release writes. The second one is for people whom it has not reached.
const RULE: &str = "release";
const REST: &str = "before-release";

/// Lists, saves or removes the pipelines of a project. Returns what the journal says for a change.
pub fn list_pipelines(db: &Connection, project: &str) -> Outcome {
    let mut statement =
        db.prepare_cached("SELECT name, body FROM pipelines WHERE project = ?1 ORDER BY name")?;
    let rows = statement
        .query_map([project], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let list = rows.into_iter().map(|(name, body)| {
        let mut pipeline = parsed(&body)?;
        pipeline["name"] = name.into();
        Ok(pipeline)
    });
    list.collect::<Outcome<Vec<_>>>().map(Value::from)
}

pub fn save_pipeline(db: &Connection, project: &str, name: &str, body: &Value) -> Outcome {
    check_name(name)?;
    let identity = match body["identity"].as_str() {
        Some(identity @ ("subjectId" | "anonymousId" | "tenantId")) => identity,
        _ => return refuse("invalid"),
    };
    let Some(steps) = body["steps"]
        .as_array()
        .filter(|steps| (1..=20).contains(&steps.len()))
    else {
        return refuse("invalid");
    };
    let steps = steps.iter().map(|step| check_step(db, project, step));
    let steps = steps.collect::<Outcome<Vec<_>>>()?;
    let count: i64 = db.query_row(
        "SELECT COUNT(*) FROM pipelines WHERE project = ?1 AND name <> ?2",
        [project, name],
        |row| row.get(0),
    )?;
    if count >= 50 {
        return refuse("limit");
    }
    let pipeline = json!({ "identity": identity, "steps": steps });
    db.execute(
        "INSERT INTO pipelines VALUES (?1, ?2, ?3)
         ON CONFLICT (project, name) DO UPDATE SET body = ?3",
        params![project, name, pipeline.to_string()],
    )?;
    Ok(json!({ "project": project, "pipeline": name }))
}

/// Releases have a copy of their steps, so they go on without their pipeline.
pub fn remove_pipeline(db: &Connection, project: &str, name: &str) -> Outcome {
    let sql = "DELETE FROM pipelines WHERE project = ?1 AND name = ?2";
    if db.execute(sql, [project, name])? == 0 {
        return refuse("not-found");
    }
    Ok(json!({ "project": project, "pipeline": name }))
}

fn check_step(db: &Connection, project: &str, step: &Value) -> Outcome {
    let environment = check_text(step.get("environment"), 256)?;
    let known = db
        .prepare_cached("SELECT 1 FROM environments WHERE project = ?1 AND name = ?2")?
        .exists([project, environment])?;
    if !known || environment == SHARED {
        return refuse("not-found");
    }
    let to = match &step["to"] {
        Value::String(to) if to == "everyone" => json!("everyone"),
        to => match (to.get("shareBps"), to.get("segment")) {
            (share @ Some(_), None) => json!({ "shareBps": check_integer(share, 1, 9_999)? }),
            (None, segment @ Some(_)) => json!({ "segment": check_text(segment, 128)? }),
            _ => return refuse("invalid"),
        },
    };
    let hours = match step.get("hours") {
        None => 0,
        hours => check_integer(hours, 0, 8_760)?,
    };
    let person = step.get("person").is_some_and(|person| person == true);
    Ok(json!({ "environment": environment, "to": to, "hours": hours, "person": person }))
}

/// The policy of a feature after a step. Values of single people stay in front of the release, and
/// what everybody got before it stays behind it, for the others.
fn released(feature: &str, policy: &Value, step: &Value, release: &Value) -> Outcome {
    let mut policy = fields(policy);
    let path = format!("features.{feature}");
    let taken = |path: String| {
        Err(Failure::Refused(
            "invalid",
            vec![problem(path, "authority")],
        ))
    };
    if policy.contains_key("enforce") {
        return taken(format!("{path}.enforce"));
    }
    let mut rules = match policy.remove("ruleAssignments") {
        Some(Value::Array(rules)) => rules,
        _ => Vec::new(),
    };
    let id = |rule: &Value| rule["id"].as_str().unwrap_or_default().to_owned();
    if let Some(rule) = rules
        .iter()
        .find(|rule| id(rule).starts_with("experiment-"))
    {
        return taken(format!("{path}.ruleAssignments.{}", id(rule)));
    }
    let assign = policy.remove("assign");
    let is_override = |rule: &Value| {
        id(rule)
            .strip_prefix("override-")
            .is_some_and(|number| number.parse::<u32>().is_ok())
    };
    let known = rules.iter().position(|rule| id(rule) == RULE);
    let at = match (known, &assign) {
        (Some(at), _) => at,
        // A value for everybody came before every rule.
        (None, Some(_)) => 0,
        (None, None) => rules.iter().take_while(|rule| is_override(rule)).count(),
    };
    rules.retain(|rule| id(rule) != RULE);
    if let Some(value) = assign {
        rules.retain(|rule| id(rule) != REST);
        rules.insert(at, json!({ "id": REST, "value": value }));
    }
    let value = &release["value"];
    let rule = match &step["to"] {
        Value::String(_) => {
            rules.retain(|rule| id(rule) != REST);
            if at == 0 {
                policy.insert("assign".into(), value.clone());
                None
            } else {
                Some(json!({ "id": RULE, "value": value }))
            }
        }
        to if to.get("segment").is_some() => {
            Some(json!({ "id": RULE, "if": { "segment": to["segment"] }, "value": value }))
        }
        to => Some(json!({
            "id": RULE,
            // The key stays the same, so whoever is in stays in when the share grows.
            "rollout": {
                "key": format!("{RULE}-{feature}"),
                "identity": release["identity"],
                "percentageBps": to["shareBps"],
                "value": value,
            },
        })),
    };
    if let Some(rule) = rule {
        rules.insert(at, rule);
    }
    if !rules.is_empty() {
        policy.insert("ruleAssignments".into(), rules.into());
    }
    Ok(policy.into())
}

struct Release {
    id: i64,
    project: String,
    feature: String,
    status: String,
    /// What was started, and how far it is.
    body: Value,
}

const COLUMNS: &str = "SELECT id, project, feature, status, body FROM releases";

fn releases(db: &Connection, rest: &str, with: &[&dyn rusqlite::ToSql]) -> Outcome<Vec<Release>> {
    let mut statement = db.prepare_cached(&format!("{COLUMNS} {rest}"))?;
    let rows = statement.query_map(with, |row| {
        let release = Release {
            id: row.get(0)?,
            project: row.get(1)?,
            feature: row.get(2)?,
            status: row.get(3)?,
            body: Value::Null,
        };
        Ok((release, row.get::<_, String>(4)?))
    })?;
    let mut all = Vec::new();
    for row in rows {
        let (mut release, body) = row?;
        release.body = parsed(&body)?;
        all.push(release);
    }
    Ok(all)
}

fn running(db: &Connection, project: &str, id: &str) -> Outcome<Release> {
    let id: i64 = id.parse().or_else(|_| refuse("not-found"))?;
    let rest = "WHERE id = ?1 AND project = ?2";
    match releases(db, rest, &[&id, &project])?.pop() {
        Some(release) if release.status == "running" => Ok(release),
        Some(_) => refuse("conflict"),
        None => refuse("not-found"),
    }
}

impl Release {
    fn text(&self, name: &str) -> &str {
        self.body[name].as_str().unwrap_or_default()
    }

    fn at(&self) -> usize {
        self.body["step"].as_u64().unwrap_or_default() as usize
    }

    /// The step after so many others.
    fn step(&self, after: usize) -> Option<&Value> {
        self.body["steps"].get(self.at() + after)
    }

    fn scope(&self, environment: &str) -> Scope {
        Scope {
            project: self.project.clone(),
            environment: environment.into(),
            tenant: None,
        }
    }

    /// Where the current step is.
    fn place(&self) -> Scope {
        let step = self.step(0).unwrap_or(&Value::Null);
        self.scope(step["environment"].as_str().unwrap_or_default())
    }

    fn save(&self, db: &Connection) -> Outcome<()> {
        db.execute(
            "UPDATE releases SET status = ?2, body = ?3 WHERE id = ?1",
            params![self.id, self.status, self.body.to_string()],
        )?;
        Ok(())
    }

    fn to_json(&self) -> Value {
        let mut all = self.body.clone();
        if let Some(parts) = all.as_object_mut() {
            for name in ["before", "after", "policies", "digest"] {
                parts.remove(name);
            }
        }
        all["id"] = self.id.to_string().into();
        all["feature"] = self.feature.as_str().into();
        all["status"] = self.status.as_str().into();
        all
    }
}

impl Control<'_> {
    fn log_release(&self, release: &Release, action: &str, reason: &str) -> Outcome<()> {
        let mut entry = entry(action, "draft");
        entry.insert("feature".into(), release.feature.as_str().into());
        entry.insert("pipeline".into(), release.text("pipeline").into());
        entry.insert("release".into(), release.id.to_string().into());
        if !reason.is_empty() {
            entry.insert("reason".into(), reason.into());
        }
        let step = Step {
            entry,
            ..Step::default()
        };
        self.act(&release.place(), step)
    }

    fn newest(&self, scope: &Scope) -> Outcome {
        Ok(self.stream(scope).newest()?.unwrap_or_default())
    }

    /// Writes the change request of the current step, and publishes it if nobody has to approve it.
    fn enter_step(&self, release: &mut Release) -> Outcome<()> {
        let scope = release.place();
        self.enter("draft", &scope)?;
        let current = self.newest(&scope)?;
        let mut content = fields(&current["content"]);
        let before = content.get(&release.feature).cloned().unwrap_or_default();
        let step = release.step(0).unwrap_or(&Value::Null);
        let after = released(&release.feature, &before, step, &release.body)?;
        content.insert(release.feature.clone(), after.clone());
        release.body["before"] = before.clone();
        release.body["after"] = after.clone();
        if before == after {
            self.enter_wait(release);
            return Ok(());
        }
        let id = &secret()?[..32];
        let name: String = release.feature.chars().take(80).collect();
        let (at, all) = (release.at() + 1, release.body["steps"].as_array());
        let title = format!("Release {name}: step {at} of {}", all.map_or(0, Vec::len));
        let about = format!("From the pipeline {}.", release.text("pipeline"));
        let body = json!({ "features": content, "title": title, "description": about });
        let draft = self.create_draft(&scope, id, &body)?;
        if let Value::Array(issues) = self.validate(&scope, id)?["issues"].take()
            && !issues.is_empty()
        {
            return Err(Failure::Refused("invalid", issues));
        }
        release.body["stage"] = "review".into();
        release.body["draftId"] = id.into();
        release.body["digest"] = draft["digest"].clone();
        self.review(release).map(drop)
    }

    /// After the current step was published.
    fn enter_wait(&self, release: &mut Release) {
        let environment = release.place().environment;
        release.body["policies"][environment] = release.body["after"].clone();
        release.body["stage"] = "wait".into();
        release.body["sinceMs"] = self.now.into();
    }

    /// Looks after the change request of the current step. Says whether something changed.
    fn review(&self, release: &mut Release) -> Outcome<bool> {
        let scope = release.place();
        let id = release.text("draftId").to_owned();
        let draft = self.find(&scope, &id)?;
        let current = self.newest(&scope)?;
        let content = fields(&current["content"]);
        let policy = content.get(&release.feature).unwrap_or(&Value::Null);
        match draft["status"].as_str() {
            Some("published") if *policy == release.body["after"] => {
                self.enter_wait(release);
                return Ok(true);
            }
            Some("open") if *policy == release.body["before"] => {}
            Some("archived") => return refuse("closed"),
            _ => return refuse("changed"),
        }
        // Only what the release wrote itself goes on with the rights of whoever started it.
        if draft["digest"] != release.body["digest"] {
            return refuse("changed");
        }
        let revision = (!current.is_null()).then_some(&current);
        if draft["base"] != content_revision(revision) {
            // Other features changed. An approval was for the content before that.
            let mut content = content;
            content.insert(release.feature.clone(), release.body["after"].clone());
            // Its segments and repeating times are the ones of now, or publishing would undo what changed in them.
            let mut body = json!({
                "features": content,
                "segments": fields(&current["segments"]),
                "repeats": fields(&current["repeats"]),
                "members": {},
                "digest": draft["digest"],
            });
            for name in ["title", "description"] {
                body[name] = draft[name].clone();
            }
            release.body["digest"] = self.update_draft(&scope, &id, &body)?["digest"].take();
            return Ok(true);
        }
        let approved = draft["approvals"].as_array().map_or(0, Vec::len);
        if approved < self.approvals(&scope)? || draft.get("schedule").is_some() {
            return Ok(false);
        }
        match self.enter("publish", &scope) {
            Ok(()) => {}
            // Somebody else has to publish it.
            Err(Failure::Refused("denied", _)) => return Ok(false),
            Err(error) => return Err(error),
        }
        let reason = format!("Release with the pipeline {}", release.text("pipeline"));
        let digest = release.body["digest"].clone();
        self.publish_draft(&scope, &id, &reason, None, Some(&digest))?;
        self.enter_wait(release);
        Ok(true)
    }

    /// Refuses with the reason why a release cannot go on.
    fn undisturbed(&self, release: &Release) -> Outcome<()> {
        let place = release.place();
        // Whoever started it needs the permission still.
        self.enter("draft", &place)?;
        let policies = fields(&release.body["policies"]);
        let mut places: Vec<Scope> = policies.keys().map(|name| release.scope(name)).collect();
        if !policies.contains_key(&place.environment) {
            places.push(place.clone());
        }
        let reviewed = release.text("stage") == "review";
        for scope in places {
            if self.alerts(&scope, &release.feature)? > 0 {
                return refuse("unhealthy");
            }
            let current = self.newest(&scope)?;
            if current["kills"].get(&release.feature).is_some() {
                return refuse("killed");
            }
            // The review looks at its own environment.
            if reviewed && scope.environment == place.environment {
                continue;
            }
            let policy = current["content"].get(&release.feature);
            if policy != policies.get(&scope.environment) {
                return refuse("changed");
            }
        }
        Ok(())
    }

    /// One look at a release. Says whether something changed.
    fn advance(&self, release: &mut Release) -> Outcome<bool> {
        self.undisturbed(release)?;
        match release.text("stage") {
            "review" => self.review(release),
            "wait" => {
                let step = release.step(0).unwrap_or(&Value::Null);
                let hours = step["hours"].as_u64().unwrap_or_default();
                let since = release.body["sinceMs"].as_u64().unwrap_or_default();
                if self.now < since + hours * HOUR {
                    return Ok(false);
                }
                if step["person"] == true {
                    release.body["stage"] = "person".into();
                    self.log_release(release, "release.wait", "")?;
                } else {
                    self.next(release)?;
                }
                Ok(true)
            }
            _ => Ok(false),
        }
    }

    fn next(&self, release: &mut Release) -> Outcome<()> {
        if release.step(1).is_none() {
            release.status = "done".into();
            release.body["endedMs"] = self.now.into();
            return self.log_release(release, "release.finish", "");
        }
        release.body["step"] = (release.at() + 1).into();
        self.enter_step(release)
    }

    fn stop(&self, release: &mut Release, why: &str, reason: &str) -> Outcome<()> {
        release.status = "stopped".into();
        release.body["endedMs"] = self.now.into();
        release.body["why"] = why.into();
        if !reason.is_empty() {
            release.body["reason"] = reason.into();
        }
        let (place, id) = (release.place(), release.text("draftId"));
        if release.text("stage") == "review" && self.find(&place, id)?["status"] == "open" {
            self.close(&place, id)?;
        }
        let said = if reason.is_empty() { why } else { reason };
        self.log_release(release, "release.stop", said)?;
        release.save(self.db)
    }

    /// Releases of a project, the newest first, to whoever may read all environments of one.
    pub fn releases(&self, project: &str) -> Outcome {
        let rest = "WHERE project = ?1 ORDER BY id DESC LIMIT 200";
        let mut all = Vec::new();
        'releases: for release in releases(self.db, rest, &[&project])? {
            for step in release.body["steps"].as_array().into_iter().flatten() {
                let name = step["environment"].as_str().unwrap_or_default();
                match self.enter("read", &release.scope(name)) {
                    Ok(()) => {}
                    Err(Failure::Refused(..)) => continue 'releases,
                    Err(error) => return Err(error),
                }
            }
            all.push(release.to_json());
        }
        Ok(all.into())
    }

    /// Starts a release. Whoever does it may propose changes in all of its environments.
    pub fn start_release(&self, project: &str, body: &Value) -> Outcome {
        let feature = check_text(body.get("feature"), 256)?;
        let name = check_text(body.get("pipeline"), 64)?;
        let Some(value) = body.get("value") else {
            return refuse("invalid");
        };
        let pipeline: Option<String> = self
            .db
            .query_row(
                "SELECT body FROM pipelines WHERE project = ?1 AND name = ?2",
                [project, name],
                |row| row.get(0),
            )
            .optional()?;
        // Who has no right in the project does not learn which pipelines there are.
        let Some(pipeline) = pipeline else {
            return refuse("denied");
        };
        let mut state: Fields = fields(&parsed(&pipeline)?);
        for (name, value) in [
            ("pipeline", json!(name)),
            ("value", value.clone()),
            ("by", self.by.into()),
            ("startedMs", self.now.into()),
            ("step", 0.into()),
            ("policies", json!({})),
        ] {
            state.insert(name.into(), value);
        }
        let mut release = Release {
            id: 0,
            project: project.into(),
            feature: feature.into(),
            status: "running".into(),
            body: state.into(),
        };
        for step in release.body["steps"].as_array().into_iter().flatten() {
            let scope = release.scope(step["environment"].as_str().unwrap_or_default());
            self.enter("draft", &scope)?;
        }
        if self.manifest_json(&release.place())?["features"]
            .get(feature)
            .is_none()
        {
            return refuse("not-found");
        }
        let rest = "WHERE project = ?1 AND feature = ?2 AND status = 'running'";
        if !releases(self.db, rest, &[&project, &feature])?.is_empty() {
            return refuse("conflict");
        }
        release.id = self.db.query_row(
            "INSERT INTO releases (project, feature, status, body) VALUES (?1, ?2, 'running', '{}')
             RETURNING id",
            [project, feature],
            |row| row.get(0),
        )?;
        self.log_release(&release, "release.start", "")?;
        self.enter_step(&mut release)?;
        // What is wrong in this environment already is said now, and not after some seconds.
        self.undisturbed(&release)?;
        release.save(self.db)?;
        Ok(release.to_json())
    }

    /// Lets a release go on that waits for a person.
    pub fn continue_release(&self, project: &str, id: &str) -> Outcome {
        let mut release = running(self.db, project, id)?;
        let next = release.step(1).or(release.step(0)).unwrap_or(&Value::Null);
        let scope = release.scope(next["environment"].as_str().unwrap_or_default());
        self.enter("publish", &scope)?;
        if release.text("stage") != "person" {
            return refuse("conflict");
        }
        self.log_release(&release, "release.continue", "")?;
        let by = release.text("by").to_owned();
        let starter = Control { by: &by, ..*self };
        starter.undisturbed(&release)?;
        starter.next(&mut release)?;
        release.save(self.db)?;
        Ok(release.to_json())
    }

    /// Stops a release. Whom it reached keeps the value.
    pub fn stop_release(&self, project: &str, id: &str, body: &Value) -> Outcome {
        let mut release = running(self.db, project, id)?;
        let place = release.place();
        let permission = if release.text("by") == self.by {
            "draft"
        } else {
            "publish"
        };
        self.enter(permission, &place)?;
        let reason = check_text(body.get("reason"), 2_000)?;
        self.stop(&mut release, "person", reason)?;
        Ok(release.to_json())
    }
}

/// Moves every running release on, each in a transaction of its own.
pub fn run(db: &mut Connection, now: u64) -> Outcome<()> {
    let ids: Vec<i64> = releases(db, "WHERE status = 'running'", &[])?
        .iter()
        .map(|release| release.id)
        .collect();
    for id in ids {
        let mut tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let rest = "WHERE id = ?1 AND status = 'running'";
        let Some(mut release) = releases(&tx, rest, &[&id])?.pop() else {
            continue;
        };
        let by = release.text("by").to_owned();
        let part = tx.savepoint()?;
        let control = Control {
            db: &part,
            by: &by,
            now,
        };
        let before = release.body.clone();
        match control.advance(&mut release) {
            Ok(false) => continue,
            Ok(true) => {
                release.save(&part)?;
                part.commit()?;
            }
            Err(Failure::Refused(why, _)) => {
                // What this step did so far is undone, and the ones before it are not.
                part.finish()?;
                release.body = before;
                release.status = "running".into();
                Control {
                    db: &tx,
                    by: &by,
                    now,
                }
                .stop(&mut release, why, "")?;
            }
            Err(broken) => return Err(broken),
        }
        tx.commit()?;
    }
    Ok(())
}

/// Forgets what ended long ago.
pub fn clean(db: &Connection, now: u64) -> Outcome<()> {
    let old = bound(now.saturating_sub(400 * 24 * HOUR));
    db.prepare_cached(
        "DELETE FROM releases WHERE status <> 'running' AND body ->> 'endedMs' < ?1",
    )?
    .execute([old])?;
    Ok(())
}
