//! Metrics, experiments and what people did in them.
//!
//! An experiment is a rule that shares people out among values. It runs from the publication that
//! brings the rule to the one that takes it away, so starting and ending go through a review. For
//! each person the server keeps a hash, the first value they saw, and totals for each metric.
use crate::control::{Control, Fields, Outcome, Step, check_integer, check_text, entry, problem};
use crate::roles;
use crate::segments::SHARED;
use crate::stats::{Sample, compare, split_chance};
use crate::store::{Failure, Scope, bound, json as parsed, refuse};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const DAY: u64 = 86_400_000;
/// Exposures and events of one request.
const MOST: usize = 1_000;
/// Experiments of an environment, and people in one, from clients and from servers.
const EXPERIMENTS: i64 = 200;
const PEOPLE: i64 = 1_000_000;
/// Days for which the data of people stays after the end. The result stays longer.
const KEPT: u64 = 30;
const LARGEST: f64 = 1e12;
const KINDS: [&str; 4] = ["happened", "count", "sum", "mean"];
const IDENTITIES: [&str; 3] = ["subjectId", "anonymousId", "tenantId"];

/// Lists, saves or removes what a project measures. Returns what the journal says for a change.
pub fn list_metrics(db: &Connection, project: &str) -> Outcome {
    let mut statement =
        db.prepare_cached("SELECT name, body FROM metrics WHERE project = ?1 ORDER BY name")?;
    let rows = statement
        .query_map([project], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let list = rows.into_iter().map(|(name, body)| {
        let mut metric = parsed(&body)?;
        metric["name"] = name.into();
        Ok(metric)
    });
    list.collect::<Outcome<Vec<_>>>().map(Value::from)
}

pub fn save_metric(db: &Connection, project: &str, name: &str, body: &Value) -> Outcome {
    check_name(name)?;
    let mut metric = json!({ "event": check_text(body.get("event"), 128)? });
    for (field, allowed) in [("kind", &KINDS[..]), ("goal", &["up", "down"][..])] {
        match body[field].as_str() {
            Some(value) if allowed.contains(&value) => metric[field] = value.into(),
            _ => return refuse("invalid"),
        }
    }
    if let Some(text) = body.get("description") {
        metric["description"] = check_text(Some(text), 2_000)?.into();
    }
    let count: i64 = db.query_row(
        "SELECT COUNT(*) FROM metrics WHERE project = ?1 AND name <> ?2",
        [project, name],
        |row| row.get(0),
    )?;
    if count >= 200 {
        return refuse("limit");
    }
    db.execute(
        "INSERT INTO metrics VALUES (?1, ?2, ?3)
         ON CONFLICT (project, name) DO UPDATE SET body = ?3",
        params![project, name, metric.to_string()],
    )?;
    Ok(json!({ "project": project, "metric": name }))
}

/// Experiments have a copy of their metrics, so nothing is lost with one.
pub fn remove_metric(db: &Connection, project: &str, name: &str) -> Outcome {
    let sql = "DELETE FROM metrics WHERE project = ?1 AND name = ?2";
    if db.execute(sql, [project, name])? == 0 {
        return refuse("not-found");
    }
    Ok(json!({ "project": project, "metric": name }))
}

/// Forgets people some time after their experiment, and what prevents that a request counts twice.
pub fn clean(db: &Connection, now: u64) -> Outcome<()> {
    for table in ["exposures", "totals"] {
        db.prepare_cached(&format!(
            "DELETE FROM {table} WHERE experiment IN
               (SELECT id FROM experiments WHERE status = 'ended' AND ended_ms < ?1)"
        ))?
        .execute([bound(now.saturating_sub(KEPT * DAY))])?;
    }
    db.prepare_cached("DELETE FROM batches WHERE at_ms < ?1")?
        .execute([bound(now.saturating_sub(DAY))])?;
    Ok(())
}

/// The name is part of the id of a rule and of an address.
pub(crate) fn check_name(name: &str) -> Outcome<()> {
    let allowed = |byte: u8| byte.is_ascii_alphanumeric() || b"_-".contains(&byte);
    if name.is_empty() || name.len() > 64 || !name.bytes().all(allowed) {
        return refuse("invalid");
    }
    Ok(())
}

struct Experiment {
    id: i64,
    name: String,
    status: String,
    body: Value,
    started: Option<i64>,
    ended: Option<i64>,
    people: i64,
    clients: i64,
    servers: i64,
    salt: Vec<u8>,
}

impl Experiment {
    fn rule_id(&self) -> String {
        rule_id(&self.name)
    }

    fn feature(&self) -> &str {
        self.body["feature"].as_str().unwrap_or_default()
    }

    /// Whether a rule of this experiment is in the content of a revision.
    fn found_in<'a>(&self, content: &'a Fields) -> Option<&'a Value> {
        let rules = content.get(self.feature())?["ruleAssignments"].as_array()?;
        rules
            .iter()
            .find(|rule| rule["id"] == self.rule_id().as_str())
    }

    /// Nobody can find out from the database who somebody is without trying ids, and one person is
    /// somebody else in every experiment.
    fn person(&self, who: &Value) -> Option<[u8; 16]> {
        let id = who[self.body["identity"].as_str()?].as_str()?;
        let mut hash = Sha256::new();
        hash.update(&self.salt);
        hash.update(id.as_bytes());
        hash.finalize()[..16].try_into().ok()
    }

    fn to_json(&self) -> Value {
        let mut all = self.body.clone();
        all["name"] = self.name.as_str().into();
        all["status"] = self.status.as_str().into();
        all["people"] = self.people.into();
        all["rule"] = rule_of(&self.name, &self.body);
        for (name, at) in [("startedMs", self.started), ("endedMs", self.ended)] {
            if let Some(at) = at {
                all[name] = at.into();
            }
        }
        all
    }
}

fn rule_id(name: &str) -> String {
    format!("experiment-{name}")
}

/// The rule that shares people out. People outside of the share get what the next rules say.
fn rule_of(name: &str, body: &Value) -> Value {
    let share = body["shareBps"].as_u64().unwrap_or_default();
    let variants = body["variants"].as_array().into_iter().flatten();
    let allocations: Vec<_> = variants
        .map(|variant| {
            let weight = variant["weightBps"].as_u64().unwrap_or_default() * share / 10_000;
            json!({ "weightBps": weight, "value": variant["value"] })
        })
        .collect();
    let mut rule = json!({
        "id": rule_id(name),
        "rollout": {
            "key": rule_id(name),
            "identity": body["identity"],
            "allocations": allocations,
        },
    });
    if let Some(condition) = body.get("if") {
        rule["if"] = condition.clone();
    }
    rule
}

/// What an experiment consists of, checked. Whether its rule fits the feature is checked with the
/// change request that starts it.
fn check_experiment(db: &Connection, scope: &Scope, manifest: &Value, body: &Value) -> Outcome {
    let feature = check_text(body.get("feature"), 256)?;
    if manifest["features"].get(feature).is_none() {
        return refuse("invalid");
    }
    let mut checked = json!({
        "feature": feature,
        "hypothesis": check_text(body.get("hypothesis"), 2_000)?,
        "shareBps": check_integer(body.get("shareBps"), 1, 10_000)?,
        "days": check_integer(body.get("days"), 1, 365)?,
    });
    match body["identity"].as_str() {
        Some(identity) if IDENTITIES.contains(&identity) => checked["identity"] = identity.into(),
        _ => return refuse("invalid"),
    }
    if let Some(condition) = body.get("if") {
        checked["if"] = condition.clone();
    }
    let list = |name: &str, least: usize| match body[name].as_array() {
        Some(list) if (least..=10).contains(&list.len()) => Ok(list),
        _ => refuse("invalid"),
    };
    let mut variants: Vec<Value> = Vec::new();
    let mut total = 0;
    for variant in list("variants", 2)? {
        let weight = check_integer(variant.get("weightBps"), 1, 9_999)?;
        let Some(value) = variant.get("value") else {
            return refuse("invalid");
        };
        if variants.iter().any(|other| other["value"] == *value) {
            return refuse("invalid");
        }
        total += weight;
        variants.push(json!({ "value": value, "weightBps": weight }));
    }
    if total != 10_000 {
        return refuse("invalid");
    }
    checked["variants"] = variants.into();
    let allocations = &rule_of("", &checked)["rollout"]["allocations"];
    let nobody = |one: &Value| one["weightBps"] == 0;
    if allocations.as_array().into_iter().flatten().any(nobody) {
        return refuse("invalid");
    }
    let known = list_metrics(db, &scope.project)?;
    let mut metrics: Vec<Value> = Vec::new();
    for name in list("metrics", 1)? {
        let known = known.as_array().into_iter().flatten();
        match known.into_iter().find(|metric| metric["name"] == *name) {
            Some(metric) if !metrics.contains(metric) => metrics.push(metric.clone()),
            _ => return refuse("invalid"),
        }
    }
    checked["metrics"] = metrics.into();
    Ok(checked)
}

impl Control<'_> {
    fn experiments_of(&self, scope: &Scope, only: Option<&str>) -> Outcome<Vec<Experiment>> {
        if scope.tenant.is_some() || scope.environment == SHARED {
            return Ok(Vec::new());
        }
        let mut statement = self.db.prepare_cached(
            "SELECT id, name, status, body, started_ms, ended_ms, people, salt, clients, servers FROM experiments
             WHERE project = ?1 AND environment = ?2 AND (?3 IS NULL OR name = ?3)
             ORDER BY id DESC",
        )?;
        let rows = statement
            .query_map(params![scope.project, scope.environment, only], |row| {
                Ok((
                    Experiment {
                        id: row.get(0)?,
                        name: row.get(1)?,
                        status: row.get(2)?,
                        body: Value::Null,
                        started: row.get(4)?,
                        ended: row.get(5)?,
                        people: row.get(6)?,
                        clients: row.get(8)?,
                        servers: row.get(9)?,
                        salt: row.get(7)?,
                    },
                    row.get::<_, String>(3)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        let read = |(mut one, body): (Experiment, String)| {
            one.body = parsed(&body)?;
            Ok(one)
        };
        rows.into_iter().map(read).collect()
    }

    fn experiment_of(&self, scope: &Scope, name: &str) -> Outcome<Experiment> {
        let found = self.experiments_of(scope, Some(name))?.pop();
        found.map_or_else(|| refuse("not-found"), Ok)
    }

    pub fn experiments(&self, scope: &Scope) -> Outcome {
        self.enter("read", scope)?;
        self.manifest_json(scope)?;
        let all = self.experiments_of(scope, None)?;
        Ok(all.iter().map(Experiment::to_json).collect())
    }

    /// Plans an experiment, or changes one that has not started.
    pub fn save_experiment(&self, scope: &Scope, name: &str, body: &Value) -> Outcome {
        self.enter("draft", scope)?;
        if scope.tenant.is_some() || scope.environment == SHARED {
            return refuse("not-found");
        }
        check_name(name)?;
        let manifest = self.manifest_json(scope)?;
        let checked = check_experiment(self.db, scope, &manifest, body)?;
        let known = self.experiments_of(scope, None)?;
        match known.iter().find(|one| one.name == name) {
            Some(one) if one.status != "planned" => return refuse("conflict"),
            None if known.len() as i64 >= EXPERIMENTS => return refuse("limit"),
            _ => {}
        }
        let mut salt = [0; 32];
        getrandom::fill(&mut salt).map_err(|error| Failure::Broken(error.to_string()))?;
        self.db.execute(
            "INSERT INTO experiments (project, environment, name, status, body, salt)
             VALUES (?1, ?2, ?3, 'planned', ?4, ?5)
             ON CONFLICT (project, environment, name) DO UPDATE SET body = ?4",
            params![
                scope.project,
                scope.environment,
                name,
                checked.to_string(),
                salt
            ],
        )?;
        self.note(scope, "experiment.save", name)?;
        Ok(self.experiment_of(scope, name)?.to_json())
    }

    pub fn remove_experiment(&self, scope: &Scope, name: &str) -> Outcome {
        self.enter("draft", scope)?;
        let found = self.experiment_of(scope, name)?;
        if found.status == "running" {
            return refuse("conflict");
        }
        self.db
            .execute("DELETE FROM experiments WHERE id = ?1", [found.id])?;
        self.note(scope, "experiment.remove", name)?;
        Ok(json!({}))
    }

    fn note(&self, scope: &Scope, action: &str, name: &str) -> Outcome<()> {
        let mut entry = entry(action, "draft");
        entry.insert("experiment".into(), name.into());
        let step = Step {
            entry,
            revision: None,
            draft: None,
        };
        self.act(scope, step)
    }

    /// Nobody can change the split of an experiment that people are in, only end it.
    pub(crate) fn experiment_issues(&self, scope: &Scope, content: &Fields) -> Outcome<Vec<Value>> {
        let mut issues = Vec::new();
        for one in self.experiments_of(scope, None)? {
            let changed = |rule: &Value| *rule != rule_of(&one.name, &one.body);
            if one.status != "ended" && one.found_in(content).is_some_and(changed) {
                let path = format!(
                    "features.{}.ruleAssignments.{}",
                    one.feature(),
                    one.rule_id()
                );
                issues.push(problem(path, "authority"));
            }
        }
        Ok(issues)
    }

    /// Starts and ends experiments with what is published.
    pub(crate) fn follow_experiments(&self, scope: &Scope, content: &Fields) -> Outcome<()> {
        for one in self.experiments_of(scope, None)? {
            match (one.status.as_str(), one.found_in(content)) {
                ("planned", Some(rule)) if *rule == rule_of(&one.name, &one.body) => {
                    self.db.execute(
                        "UPDATE experiments SET status = 'running', started_ms = ?2 WHERE id = ?1",
                        [one.id, bound(self.now)],
                    )?;
                }
                ("running", None) => {
                    let results = json!({
                        "all": self.measure(&one, false)?,
                        "server": self.measure(&one, true)?,
                    });
                    self.db.execute(
                        "UPDATE experiments SET status = 'ended', ended_ms = ?2, results = ?3
                         WHERE id = ?1",
                        params![one.id, bound(self.now), results.to_string()],
                    )?;
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Takes what people saw and did. Anything that belongs to no running experiment is dropped, so
    /// an application can send all it has.
    pub fn measured(&self, scope: &Scope, body: &Value) -> Outcome {
        self.enter("report", scope)?;
        if scope.tenant.is_some() {
            return refuse("not-found");
        }
        self.manifest_json(scope)?;
        let list = |name: &str| match &body[name] {
            Value::Null => Ok(&[][..]),
            Value::Array(all) if all.len() <= MOST => Ok(&all[..]),
            _ => refuse("invalid"),
        };
        let (exposures, events) = (list("exposures")?, list("events")?);
        let when = |one: &Value| {
            let ago = match one.get("agoMs") {
                None => 0,
                ago => check_integer(ago, 0, DAY)?,
            };
            Ok::<_, Failure>(bound(self.now.saturating_sub(ago)))
        };
        // The whole request is checked first, whether an experiment needs it or not.
        for one in exposures {
            check_text(one.get("feature"), 256)?;
            check_text(one.get("ruleId"), 256)?;
            if one.get("value").is_none() {
                return refuse("invalid");
            }
        }
        for one in events {
            check_text(one.get("name"), 128)?;
            match one.get("value").map(Value::as_f64) {
                None => {}
                Some(Some(value)) if value.abs() <= LARGEST => {}
                _ => return refuse("invalid"),
            }
        }
        for one in exposures.iter().chain(events) {
            when(one)?;
            for name in IDENTITIES {
                if let Some(id) = one.get(name) {
                    check_text(Some(id), 256)?;
                }
            }
        }
        if let Some(batch) = body.get("batch") {
            let new = self.db.execute(
                "INSERT INTO batches VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO NOTHING",
                params![
                    scope.project,
                    scope.environment,
                    check_text(Some(batch), 64)?,
                    bound(self.now)
                ],
            )?;
            if new == 0 {
                return Ok(json!({ "counted": 0 }));
            }
        }
        // Somebody who is signed in counts like a client, because their browser sent it.
        let source = match roles::source(self.db, self.by, scope)? {
            "server" => "server",
            _ => "client",
        };
        self.forward(scope, exposures, events, source, when)?;
        let mut counted = 0;
        for one in self.experiments_of(scope, None)? {
            if one.status == "running" {
                counted += self.expose(&one, exposures, source, when)?;
                counted += self.total(&one, events, source, when)?;
            }
        }
        Ok(json!({ "counted": counted }))
    }

    fn expose(
        &self,
        experiment: &Experiment,
        exposures: &[Value],
        source: &str,
        when: impl Fn(&Value) -> Outcome<i64>,
    ) -> Outcome<usize> {
        let variants = experiment.body["variants"].as_array();
        let place = |value: &Value| {
            variants.and_then(|all| all.iter().position(|one| one["value"] == *value))
        };
        let rule = experiment.rule_id();
        let (mut counted, mut people) = (0, experiment.people);
        // Clients cannot use up the room of servers.
        let known = match source {
            "server" => experiment.servers,
            _ => experiment.clients,
        };
        let mut here = known;
        for one in exposures {
            if one["feature"] != experiment.feature() || one["ruleId"] != rule.as_str() {
                continue;
            }
            let (Some(person), Some(variant)) = (experiment.person(one), place(&one["value"]))
            else {
                continue;
            };
            // A clock that is a little off must not lose the first people.
            let at = when(one)?.max(experiment.started.unwrap_or_default());
            let place = params![experiment.id, person, variant as i64, at, source];
            let old = self
                .db
                .prepare_cached(
                    "UPDATE exposures SET several = several OR variant <> ?3,
                       first_ms = MIN(first_ms, ?4)
                     WHERE experiment = ?1 AND person = ?2 AND source = ?5",
                )?
                .execute(place)?;
            if old == 0 {
                if here >= PEOPLE {
                    continue;
                }
                let other = self
                    .db
                    .prepare_cached(
                        "SELECT 1 FROM exposures WHERE experiment = ?1 AND person = ?2",
                    )?
                    .exists(params![experiment.id, person])?;
                people += i64::from(!other);
                here += 1;
                self.db
                    .prepare_cached("INSERT INTO exposures VALUES (?1, ?2, ?3, ?4, ?5, 0)")?
                    .execute(place)?;
            }
            counted += 1;
        }
        if here > known {
            let column = if source == "server" {
                "servers"
            } else {
                "clients"
            };
            self.db.execute(
                &format!("UPDATE experiments SET people = ?2, {column} = ?3 WHERE id = ?1"),
                [experiment.id, people, here],
            )?;
        }
        Ok(counted)
    }

    /// Counts events of people who are in the experiment, from the time they came into it.
    fn total(
        &self,
        experiment: &Experiment,
        events: &[Value],
        source: &str,
        when: impl Fn(&Value) -> Outcome<i64>,
    ) -> Outcome<usize> {
        let mut insert = self.db.prepare_cached(
            "INSERT INTO totals SELECT ?1, ?2, ?3,
               CASE WHEN ?4 <> 'server' THEN ?4 WHEN MAX(source = 'server') THEN ?4 ELSE 'mixed' END,
               1, ?5
             FROM exposures WHERE experiment = ?1 AND person = ?2 AND first_ms <= ?6
             HAVING COUNT(*) > 0
             ON CONFLICT DO UPDATE SET events = events + 1, total = total + ?5",
        )?;
        let metrics = experiment.body["metrics"].as_array();
        let mut counted = 0;
        for one in events {
            let Some(person) = experiment.person(one) else {
                continue;
            };
            for (i, metric) in metrics.into_iter().flatten().enumerate() {
                let value = one["value"].as_f64();
                let needs = metric["kind"] == "sum" || metric["kind"] == "mean";
                if metric["event"] != one["name"] || needs && value.is_none() {
                    continue;
                }
                counted += insert.execute(params![
                    experiment.id,
                    person,
                    i as i64,
                    source,
                    value.unwrap_or_default(),
                    when(one)?
                ])?;
            }
        }
        Ok(counted)
    }

    /// One experiment with its results, maybe only from what servers sent.
    pub fn experiment(&self, scope: &Scope, name: &str, servers: bool) -> Outcome {
        self.enter("read", scope)?;
        let one = self.experiment_of(scope, name)?;
        let mut answer = one.to_json();
        answer["results"] = match one.status.as_str() {
            "planned" => return Ok(answer),
            "running" => self.measure(&one, servers)?,
            _ => {
                let text: String = self.db.query_row(
                    "SELECT results FROM experiments WHERE id = ?1",
                    [one.id],
                    |row| row.get(0),
                )?;
                parsed(&text)?[if servers { "server" } else { "all" }].take()
            }
        };
        Ok(answer)
    }

    fn measure(&self, experiment: &Experiment, servers: bool) -> Outcome {
        let none = Vec::new();
        let variants = experiment.body["variants"].as_array().unwrap_or(&none);
        let metrics = experiment.body["metrics"].as_array().unwrap_or(&none);
        let place = params![experiment.id, servers];
        // People who saw two values say nothing about either.
        let mut people = vec![0_u64; variants.len()];
        let mut days: BTreeMap<i64, Vec<u64>> = BTreeMap::new();
        let (mut several, mut sources) = (0, json!({ "client": 0, "server": 0 }));
        // What a server says about somebody comes before what a client says.
        let seen = "SELECT * FROM exposures AS one WHERE experiment = ?1 AND (source = 'server'
             OR NOT ?2 AND NOT EXISTS (SELECT 1 FROM exposures WHERE experiment = ?1
               AND person = one.person AND source = 'server'))";
        let mut statement = self.db.prepare_cached(&format!(
            "SELECT variant, first_ms / 86400000, several, source, COUNT(*) FROM ({seen})
             GROUP BY 1, 2, 3, 4"
        ))?;
        let mut rows = statement.query(place)?;
        while let Some(row) = rows.next()? {
            let (variant, day): (usize, i64) = (row.get::<_, i64>(0)? as usize, row.get(1)?);
            let (moved, source, count): (bool, String, i64) =
                (row.get(2)?, row.get(3)?, row.get(4)?);
            let known = sources[&source].as_i64().unwrap_or_default();
            sources[&source] = (known + count).into();
            if moved {
                several += count;
            } else if let Some(all) = people.get_mut(variant) {
                *all += count as u64;
                days.entry(day).or_insert_with(|| vec![0; variants.len()])[variant] += count as u64;
            }
        }
        let mut statement = self.db.prepare_cached(&format!(
            "SELECT variant, COUNT(*), SUM(v), SUM(v * v) FROM (
               SELECT variant, CASE ?4 WHEN 'happened' THEN 1.0 WHEN 'count' THEN SUM(events) + 0.0
                 WHEN 'sum' THEN SUM(total) ELSE SUM(total) / SUM(events) END AS v
               FROM totals JOIN ({seen}) AS seen USING (experiment, person)
               WHERE experiment = ?1 AND metric = ?3 AND NOT several
                 AND (NOT ?2 OR totals.source = 'server')
               GROUP BY variant, person)
             GROUP BY variant"
        ))?;
        let mut measured = Vec::new();
        for (i, metric) in metrics.iter().enumerate() {
            let kind = metric["kind"].as_str().unwrap_or_default();
            let mut samples: Vec<_> = people.iter().map(|&n| Sample::of(n, 0.0, 0.0)).collect();
            if kind == "mean" {
                samples.fill(Sample::default());
            }
            let mut rows = statement.query(params![experiment.id, servers, i as i64, kind])?;
            while let Some(row) = rows.next()? {
                let variant = row.get::<_, i64>(0)? as usize;
                // An average is about those who have a value, and the others about everybody.
                let count = match kind {
                    "mean" => row.get::<_, i64>(1)? as u64,
                    _ => people.get(variant).copied().unwrap_or_default(),
                };
                if let Some(sample) = samples.get_mut(variant) {
                    *sample = Sample::of(count, row.get(2)?, row.get(3)?);
                }
            }
            let groups = samples.iter().enumerate().map(|(i, &sample)| {
                let mut group = json!({ "people": sample.people, "mean": sample.mean });
                let found = (i > 0).then(|| compare(sample, samples[0], kind == "happened"));
                if let Some(found) = found.flatten() {
                    let better = if metric["goal"] == "down" {
                        1.0 - found.above
                    } else {
                        found.above
                    };
                    let (difference, low, high) = found.difference;
                    group["better"] = better.into();
                    group["difference"] = json!([difference, low, high]);
                    if let Some((lift, low, high)) = found.lift {
                        group["lift"] = json!([lift, low, high]);
                    }
                }
                group
            });
            let mut all = metric.clone();
            all["groups"] = groups.collect();
            measured.push(all);
        }
        let rule = rule_of(&experiment.name, &experiment.body);
        let shares = rule["rollout"]["allocations"]
            .as_array()
            .into_iter()
            .flatten();
        let shares = shares.map(|one| one["weightBps"].as_f64().unwrap_or_default());
        let weights: Vec<f64> = shares.collect();
        Ok(json!({
            "people": people,
            "several": several,
            "full": !servers && experiment.clients >= PEOPLE || experiment.servers >= PEOPLE,
            "splitChance": split_chance(&people, &weights),
            "sources": sources,
            "days": days.into_iter().map(|(day, counts)| json!([day, counts])).collect::<Vec<_>>(),
            "metrics": measured,
        }))
    }
}
