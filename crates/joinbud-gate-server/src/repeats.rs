//! Features that are available at repeating times, such as every Friday evening.
//!
//! Applications know only windows. So the server writes the next one into the configuration, and
//! the one after it as soon as that is over. An application needs no time zones for this, and
//! decides by itself when a window opens and closes.
use crate::control::{Control, Fields, LATEST, check_integer, entry, fields, number, problem};
use crate::insight::Places;
use crate::store::{Failure, Scope, json as stored, refuse};
use joinbud_gate::Manifest;
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::collections::HashMap;

const DAY: i64 = 86_400;
const WEEK: i64 = 7 * 1_440;
/// Times of one feature.
const TIMES: usize = 20;
/// Days that a calendar shows at most, and its entries.
const RANGE: u64 = 100 * 86_400_000;
const ENTRIES: usize = 2_000;

type Outcome<T = Value> = Result<T, Failure>;

/// Days since 1970 of a date, and the year of such a day. Both are from Howard Hinnant's
/// "chrono-compatible low-level date algorithms".
fn days_of(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year.rem_euclid(400);
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}

fn year_of(days: i64) -> i64 {
    // A guess that is never too late, also before 1970.
    let guess = 1970 + days.div_euclid(366).min(days.div_euclid(365));
    (guess..)
        .find(|year| days_of(year + 1, 1, 1) > days)
        .unwrap_or(guess)
}

/// Monday is 1, and Sunday is 7.
const fn weekday(days: i64) -> i64 {
    (days + 3).rem_euclid(7) + 1
}

/// When a rule of a time zone changes the clock, as POSIX writes it.
enum Turn {
    /// The day of the year from 1 to 365, without the 29th of February.
    Julian(i64),
    /// The day of the year from 0 to 365.
    Day(i64),
    /// Month, week from 1 to 5 where 5 is the last one, and day where Sunday is 0.
    Month(i64, i64, i64),
}

impl Turn {
    fn day(&self, year: i64) -> i64 {
        let first = days_of(year, 1, 1);
        match *self {
            Self::Day(day) => first + day,
            Self::Julian(day) => {
                let leap = days_of(year, 3, 1) - first == 60;
                first + day - 1 + i64::from(leap && day >= 60)
            }
            Self::Month(month, week, day) => {
                let start = days_of(year, month, 1);
                let found = start + (day - weekday(start) % 7).rem_euclid(7) + (week - 1) * 7;
                let next = days_of(year + month / 12, month % 12 + 1, 1);
                if found < next { found } else { found - 7 }
            }
        }
    }
}

/// The rule for all times after the last change that a file lists. Offsets are in seconds.
struct Rule {
    standard: i64,
    summer: Option<(i64, [(Turn, i64); 2])>,
}

impl Rule {
    /// Reads text such as `CET-1CEST,M3.5.0,M10.5.0/3`.
    fn read(text: &str) -> Option<Self> {
        fn name(text: &str) -> Option<&str> {
            if let Some(rest) = text.strip_prefix('<') {
                return rest.split_once('>').map(|(_, rest)| rest);
            }
            let rest = text.trim_start_matches(|one: char| one.is_ascii_alphabetic());
            (rest.len() < text.len()).then_some(rest)
        }
        /// Hours, minutes and seconds, as seconds, and what comes after them.
        fn clock(text: &str) -> Option<(i64, &str)> {
            let end = text
                .find(|one: char| !one.is_ascii_digit() && !"+-:".contains(one))
                .unwrap_or(text.len());
            let (own, rest) = text.split_at(end);
            let (sign, own) = own.strip_prefix('-').map_or((1, own), |own| (-1, own));
            let mut seconds = 0;
            for (part, unit) in own.trim_start_matches('+').split(':').zip([3_600, 60, 1]) {
                seconds += part.parse::<i64>().ok()? * unit;
            }
            Some((sign * seconds, rest))
        }
        fn turn(text: &str) -> Option<(Turn, i64)> {
            let (day, at) = text.split_once('/').unwrap_or((text, "2"));
            let (at, _) = clock(at)?;
            let turn = if let Some(rest) = day.strip_prefix('M') {
                let mut parts = rest.split('.').map(|part| part.parse().ok());
                Turn::Month(parts.next()??, parts.next()??, parts.next()??)
            } else if let Some(day) = day.strip_prefix('J') {
                Turn::Julian(day.parse().ok()?)
            } else {
                Turn::Day(day.parse().ok()?)
            };
            Some((turn, at))
        }
        // The sign says how far UTC is ahead.
        let (behind, rest) = clock(name(text)?)?;
        let standard = -behind;
        if rest.is_empty() {
            return Some(Self {
                standard,
                summer: None,
            });
        }
        let (zone, turns) = rest.split_once(',')?;
        let offset = match name(zone)? {
            "" => standard + 3_600,
            own => -clock(own)?.0,
        };
        let (start, end) = turns.split_once(',')?;
        Some(Self {
            standard,
            summer: Some((offset, [turn(start)?, turn(end)?])),
        })
    }

    fn offset(&self, utc: i64) -> i64 {
        let Some((summer, [start, end])) = &self.summer else {
            return self.standard;
        };
        let year = year_of((utc + self.standard).div_euclid(DAY));
        let start = start.0.day(year) * DAY + start.1 - self.standard;
        let end = end.0.day(year) * DAY + end.1 - summer;
        // On the southern half of the earth, summer goes over the end of the year.
        let on = if start < end {
            (start..end).contains(&utc)
        } else {
            !(end..start).contains(&utc)
        };
        if on { *summer } else { self.standard }
    }
}

/// How far the clocks of a place are ahead of UTC, in seconds.
pub struct Zone {
    /// When the offset changes, and what it is from then on.
    changes: Vec<(i64, i64)>,
    first: i64,
    rule: Option<Rule>,
}

impl Zone {
    /// Reads a time zone from the files of the system, which it keeps up to date.
    pub fn load(name: &str) -> Option<Self> {
        if name == "UTC" {
            return Some(Self {
                changes: Vec::new(),
                first: 0,
                rule: None,
            });
        }
        // The name becomes a path, so it must not lead to another folder.
        let sound = name.len() <= 64
            && name.split('/').all(|part| {
                part.starts_with(|one: char| one.is_ascii_alphabetic())
                    && part
                        .bytes()
                        .all(|one| one.is_ascii_alphanumeric() || b"_-+".contains(&one))
            });
        if !sound {
            return None;
        }
        let bytes = std::fs::read(format!("/usr/share/zoneinfo/{name}")).ok()?;
        Self::read(&bytes)
    }

    /// Reads a file as RFC 9636 describes it, in version 2 or later.
    fn read(bytes: &[u8]) -> Option<Self> {
        let header = |bytes: &[u8]| -> Option<[usize; 6]> {
            if bytes.get(..4)? != b"TZif" || *bytes.get(4)? < b'2' {
                return None;
            }
            let mut counts = [0; 6];
            for (i, count) in counts.iter_mut().enumerate() {
                let part = bytes.get(20 + i * 4..24 + i * 4)?.try_into().ok()?;
                *count = u32::from_be_bytes(part) as usize;
            }
            Some(counts)
        };
        let [utc, standard, leaps, times, types, chars] = header(bytes)?;
        let size = times * 5 + types * 6 + chars + leaps * 8 + standard + utc;
        let bytes = bytes.get(44 + size..)?;
        let [utc, standard, leaps, times, types, chars] = header(bytes)?;
        let bytes = bytes.get(44..)?;
        let (moments, bytes) = bytes.split_at_checked(times * 8)?;
        let (kinds, bytes) = bytes.split_at_checked(times)?;
        let (offsets, bytes) = bytes.split_at_checked(types * 6)?;
        let offset = |kind: usize| -> Option<i64> {
            let part = offsets.get(kind * 6..kind * 6 + 4)?.try_into().ok()?;
            Some(i32::from_be_bytes(part).into())
        };
        let changes = moments
            .as_chunks::<8>()
            .0
            .iter()
            .zip(kinds)
            .map(|(at, kind)| Some((i64::from_be_bytes(*at), offset((*kind).into())?)))
            .collect::<Option<Vec<_>>>()?;
        let end = bytes.get(chars + leaps * 12 + standard + utc..)?;
        let text = std::str::from_utf8(end).ok()?.trim_matches('\n');
        let rule = if text.is_empty() {
            None
        } else {
            Some(Rule::read(text)?)
        };
        Some(Self {
            changes,
            first: offset(0)?,
            rule,
        })
    }

    fn offset(&self, utc: i64) -> i64 {
        let after = self.changes.partition_point(|(at, _)| *at <= utc);
        match (&self.rule, after.checked_sub(1)) {
            (Some(rule), _) if after == self.changes.len() => rule.offset(utc),
            (_, Some(last)) => self.changes[last].1,
            (_, None) => self.first,
        }
    }

    /// The moment when clocks show this time. Of two such moments it is the earlier one, and for
    /// a time that is left out in spring, it is as long after the change as that time says.
    fn moment(&self, local: i64) -> i64 {
        let early = local - self.offset(local - DAY);
        let late = local - self.offset(local + DAY);
        if self.offset(early) == local - early {
            early
        } else if self.offset(late) == local - late {
            late
        } else {
            early
        }
    }
}

/// Minutes of a day from text such as `18:30`.
fn minutes(value: &Value) -> Option<i64> {
    let (hours, minutes) = value.as_str()?.split_once(':')?;
    let two = |text: &str, most: i64| {
        let digits = text.len() == 2 && text.bytes().all(|one| one.is_ascii_digit());
        text.parse()
            .ok()
            .filter(|number: &i64| digits && *number < most)
    };
    Some(two(hours, 24)? * 60 + two(minutes, 60)?)
}

/// Repeating times: for each weekday when they start, and how many minutes later they end.
struct Repeat {
    zone: Zone,
    times: Vec<(i64, i64, i64)>,
}

impl Repeat {
    /// What `{ zone, times: [{ days, from, to }] }` says, or the name and the code of what is
    /// wrong. An end that is not after the start is on the next day.
    fn read(value: &Value) -> Result<Self, (&'static str, &'static str)> {
        let known = |value: &Value, names: &[&str]| {
            let all = value.as_object();
            all.is_some_and(|all| all.keys().all(|name| names.contains(&name.as_str())))
        };
        if !known(value, &["zone", "times"]) {
            return Err(("", "type"));
        }
        let zone = value["zone"].as_str().and_then(Zone::load);
        let zone = zone.ok_or(("zone", "unknown-zone"))?;
        let wrong = ("times", "invalid-value");
        let list = value["times"].as_array().ok_or(wrong)?;
        if list.is_empty() || list.len() > TIMES {
            return Err(wrong);
        }
        let mut times = Vec::new();
        for one in list {
            let (from, to) = (minutes(&one["from"]), minutes(&one["to"]));
            let (Some(from), Some(to)) = (from, to) else {
                return Err(wrong);
            };
            let days = one["days"].as_array().ok_or(wrong)?;
            if !known(one, &["days", "from", "to"]) || days.is_empty() || days.len() > 7 {
                return Err(wrong);
            }
            let length = if to > from {
                to - from
            } else {
                to + 1_440 - from
            };
            for day in days {
                let day = day.as_i64().filter(|day| (1..=7).contains(day));
                times.push((day.ok_or(wrong)?, from, length));
            }
        }
        // Without a pause it is no repetition, and there would be no end to wait for.
        let covered = |minute: i64| {
            times.iter().any(|(day, from, length)| {
                (minute - (day - 1) * 1_440 - from).rem_euclid(WEEK) < *length
            })
        };
        if (0..WEEK).all(covered) {
            return Err(("times", "always"));
        }
        Ok(Self { zone, times })
    }

    /// Windows that end after `from` and start before `to`, in milliseconds. Those that touch are
    /// one.
    fn between(&self, from: u64, to: u64) -> Vec<(u64, u64)> {
        let day = |ms: u64| {
            let utc = (ms / 1_000) as i64;
            (utc + self.zone.offset(utc)).div_euclid(DAY)
        };
        let mut all = Vec::new();
        // A window has less than a week, so these days have every part of those at the edges.
        for date in day(from) - 8..=day(to) + 8 {
            for (weekday_, start, length) in &self.times {
                if weekday(date) == *weekday_ {
                    let start = date * DAY + start * 60;
                    let end = self.zone.moment(start + length * 60);
                    let start = self.zone.moment(start);
                    if start < end {
                        all.push((start.max(0) as u64 * 1_000, end.max(0) as u64 * 1_000));
                    }
                }
            }
        }
        all.sort_unstable();
        let mut joined: Vec<(u64, u64)> = Vec::new();
        for (start, end) in all {
            match joined.last_mut() {
                Some(last) if start <= last.1 => last.1 = last.1.max(end),
                _ => joined.push((start, end)),
            }
        }
        joined.retain(|(start, end)| *end > from && *start < to);
        joined
    }
}

/// The part of a window that is in the limits of a policy.
fn within((start, end): (u64, u64), policy: &Value) -> Option<(u64, u64)> {
    let limit = |name: &str| policy["window"][name].as_u64();
    let start = start.max(limit("startMs").unwrap_or_default());
    let end = end.min(limit("endMs").unwrap_or(u64::MAX));
    (start < end).then_some((start, end))
}

/// The present window of a feature, or the next one. None if the policy ends before that.
fn next(repeat: &Repeat, policy: &Value, now: u64) -> Option<(u64, u64)> {
    let from = now.max(policy["window"]["startMs"].as_u64().unwrap_or_default());
    // Clocks that change can leave out a time, so look some weeks ahead.
    let ahead = repeat.between(from, from.saturating_add(5 * 7 * 86_400_000));
    ahead.into_iter().find_map(|window| within(window, policy))
}

/// Gives features with repeating times their next window, and says what is wrong.
pub fn overlay(
    content: &Fields,
    repeats: &Value,
    manifest: &Manifest,
    now: u64,
) -> (Fields, Vec<Value>) {
    let (mut content, mut issues) = (content.clone(), Vec::new());
    let mut wrong = |path: String, code: &str| issues.push(problem(path, code));
    let none = Fields::new();
    if !repeats.is_null() && !repeats.is_object() {
        wrong("repeats".into(), "type");
    }
    for (feature, repeat) in repeats.as_object().unwrap_or(&none) {
        let path = format!("repeats.{feature}");
        if manifest.definition(feature).is_none() {
            wrong(path, "unknown-feature");
            continue;
        }
        let mut policy = content.get(feature).map(fields).unwrap_or_default();
        let known = Value::Object(policy.clone());
        // What cannot be calculated any more keeps the feature off, not on.
        let window = match Repeat::read(repeat) {
            Ok(repeat) => next(&repeat, &known, now),
            Err((part, code)) => {
                let dot = if part.is_empty() { "" } else { "." };
                wrong(format!("{path}{dot}{part}"), code);
                None
            }
        };
        policy.insert(
            "window".into(),
            window.map_or_else(
                || json!({ "endMs": now }),
                |(start, end)| json!({ "startMs": start, "endMs": end }),
            ),
        );
        content.insert(feature.clone(), policy.into());
    }
    (content, issues)
}

/// When the first of these windows is over, so that the next one is needed.
pub fn due(revision: &Value) -> Option<u64> {
    let now = number(&revision["config"]["issuedAtMs"]);
    let features = &revision["config"]["features"];
    let repeats = revision["repeats"].as_object()?;
    let ends = repeats
        .keys()
        .filter_map(|feature| features[feature]["window"]["endMs"].as_u64());
    ends.filter(|end| *end > now).min()
}

/// Writes the next windows of all environments where one is over, each in its own transaction.
pub fn run(db: &mut Connection, now: u64) -> Outcome<()> {
    let due: Vec<(String, String)> = {
        let mut statement =
            db.prepare_cached("SELECT project, environment FROM turns WHERE due_ms <= ?1")?;
        let rows = statement.query_map([now as i64], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    for (project, environment) in due {
        let scope = Scope {
            project,
            environment,
            tenant: None,
        };
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        // Another process may have done it meanwhile.
        let by: Option<String> = {
            let mut statement = tx.prepare_cached(
                "SELECT by FROM turns WHERE project = ?1 AND environment = ?2 AND due_ms <= ?3",
            )?;
            let place = params![scope.project, scope.environment, now as i64];
            let mut rows = statement.query(place)?;
            rows.next()?.map(|row| row.get(0)).transpose()?
        };
        let Some(by) = by else {
            continue;
        };
        let control = Control {
            db: &tx,
            by: &by,
            now,
        };
        if let Some(current) = control.stream(&scope).newest()? {
            let none = Fields::new();
            let own = fields(&current["segments"]);
            let segments = control.segments_of(&scope, &own, &current, &none)?;
            let entry = entry("repeat.next", "publish");
            control.release_unreviewed(&scope, entry, &current, &segments)?;
        }
        tx.commit()?;
    }
    Ok(())
}

/// What is planned in a project from `since` until `until`, for the places that somebody may read:
/// change requests that publish themselves, windows of features and rules, repeating times, and
/// kill switches that end. Repeating times that are over are left out, because nobody knows here
/// since when somebody has wanted them.
pub fn calendar(
    db: &Connection,
    by: &str,
    project: &str,
    since: Option<&Value>,
    until: Option<&Value>,
    now: u64,
) -> Outcome {
    let since = check_integer(since, 0, LATEST)?;
    let until = check_integer(until, since, since + RANGE)?;
    let inside = |at: Option<u64>| at.filter(|at| (since..until).contains(at));
    let mut places = Places {
        db,
        by,
        project,
        permission: "read",
        known: HashMap::new(),
    };
    let mut entries: Vec<Value> = Vec::new();
    let mut statement = db.prepare_cached(
        "SELECT environment, tenant, body FROM drafts
         WHERE project = ?1 AND due_ms >= ?2 AND due_ms < ?3 AND status = 'open'",
    )?;
    let mut rows = statement.query(params![project, since as i64, until as i64])?;
    while let Some(row) = rows.next()? {
        let place: (String, String) = (row.get(0)?, row.get(1)?);
        if !places.allow(place.clone())? {
            continue;
        }
        let draft = stored(&row.get::<_, String>(2)?)?;
        let mut one = json!({
            "kind": "publish", "environment": place.0, "atMs": draft["schedule"]["atMs"],
            "draft": draft["id"], "by": draft["schedule"]["by"],
        });
        if !place.1.is_empty() {
            one["tenant"] = place.1.into();
        }
        if !draft["title"].is_null() {
            one["title"] = draft["title"].clone();
        }
        entries.push(one);
    }
    let mut environments = db.prepare_cached("SELECT name FROM environments WHERE project = ?1")?;
    let names = environments
        .query_map([project], |row| row.get(0))?
        .collect::<Result<Vec<String>, _>>()?;
    for environment in names {
        if !places.allow((environment.clone(), String::new()))? {
            continue;
        }
        let scope = Scope {
            project: project.into(),
            environment: environment.clone(),
            tenant: None,
        };
        let control = Control { db, by, now: since };
        let Some(revision) = control.stream(&scope).newest()? else {
            continue;
        };
        let mut add = |kind: &str, at: u64, more: Value| {
            let mut one = json!({ "kind": kind, "environment": environment, "atMs": at });
            for (name, value) in fields(&more) {
                one[name] = value;
            }
            entries.push(one);
        };
        let repeats = fields(&revision["repeats"]);
        for (feature, repeat) in &repeats {
            let Ok(repeat) = Repeat::read(repeat) else {
                continue;
            };
            let policy = &revision["content"][feature];
            for window in repeat.between(since, until) {
                if let Some((start, end)) = within(window, policy)
                    && end > since.max(now)
                    && start < until
                {
                    let more = json!({ "feature": feature, "endMs": end });
                    add("repeat", start, more);
                }
            }
        }
        for (feature, policy) in fields(&revision["content"]) {
            let mut edges = |window: &Value, rule: &Value| {
                for (kind, name) in [("start", "startMs"), ("end", "endMs")] {
                    if let Some(at) = inside(window[name].as_u64()) {
                        let mut more = json!({ "feature": feature });
                        if !rule.is_null() {
                            more["rule"] = rule.clone();
                        }
                        add(kind, at, more);
                    }
                }
            };
            edges(&policy["window"], &Value::Null);
            for list in ["rules", "ruleAssignments"] {
                for rule in policy[list].as_array().into_iter().flatten() {
                    edges(&rule["window"], &rule["id"]);
                }
            }
        }
        for (feature, kill) in fields(&revision["kills"]) {
            if let Some(at) = inside(kill["untilMs"].as_u64()) {
                add("restore", at, json!({ "feature": feature }));
            }
        }
    }
    entries.sort_by_key(|one| number(&one["atMs"]));
    let more = entries.len() > ENTRIES;
    entries.truncate(ENTRIES);
    Ok(json!({ "entries": entries, "more": more }))
}

/// The next windows of repeating times that somebody is about to choose, to check them.
pub fn preview(repeat: &Value, now: u64) -> Outcome {
    match Repeat::read(repeat) {
        Ok(repeat) => {
            let next = repeat.between(now, now.saturating_add(5 * 7 * 86_400_000));
            let next = next.iter().take(5);
            Ok(next
                .map(|(start, end)| json!({ "atMs": start, "endMs": end }))
                .collect())
        }
        Err(("zone", _)) => refuse("unknown-zone"),
        Err((_, "always")) => refuse("always"),
        Err(_) => refuse("invalid"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Offsets that Python's `zoneinfo` gives for the same moments.
    const KNOWN: &[(&str, i64, i64)] = &[
        ("Europe/Berlin", 790_128_000, 3_600),
        ("Europe/Berlin", 805_766_400, 7_200),
        ("Europe/Berlin", 1_768_435_200, 3_600),
        ("Europe/Berlin", 1_784_073_600, 7_200),
        ("Europe/Berlin", 2_683_584_000, 3_600),
        ("Europe/Berlin", 2_699_222_400, 7_200),
        ("Europe/Berlin", 2_374_102_799, 3_600),
        ("Europe/Berlin", 2_374_102_800, 7_200),
        ("Europe/Berlin", 2_392_851_599, 7_200),
        ("Europe/Berlin", 2_392_851_600, 3_600),
        ("America/New_York", 790_128_000, -18_000),
        ("America/New_York", 805_766_400, -14_400),
        ("America/New_York", 1_768_435_200, -18_000),
        ("America/New_York", 1_784_073_600, -14_400),
        ("America/New_York", 2_683_584_000, -18_000),
        ("America/New_York", 2_699_222_400, -14_400),
        ("America/New_York", 2_372_914_799, -18_000),
        ("America/New_York", 2_372_914_800, -14_400),
        ("America/New_York", 2_393_474_399, -14_400),
        ("America/New_York", 2_393_474_400, -18_000),
        ("Australia/Sydney", 790_128_000, 39_600),
        ("Australia/Sydney", 805_766_400, 36_000),
        ("Australia/Sydney", 1_768_435_200, 39_600),
        ("Australia/Sydney", 1_784_073_600, 36_000),
        ("Australia/Sydney", 2_683_584_000, 39_600),
        ("Australia/Sydney", 2_699_222_400, 36_000),
        ("Australia/Sydney", 2_374_675_199, 39_600),
        ("Australia/Sydney", 2_374_675_200, 36_000),
        ("Australia/Sydney", 2_390_399_999, 36_000),
        ("Australia/Sydney", 2_390_400_000, 39_600),
        ("Asia/Kolkata", 790_128_000, 19_800),
        ("Asia/Kolkata", 805_766_400, 19_800),
        ("Asia/Kolkata", 1_768_435_200, 19_800),
        ("Asia/Kolkata", 1_784_073_600, 19_800),
        ("Asia/Kolkata", 2_683_584_000, 19_800),
        ("Asia/Kolkata", 2_699_222_400, 19_800),
        ("America/Nuuk", 790_128_000, -10_800),
        ("America/Nuuk", 805_766_400, -7_200),
        ("America/Nuuk", 1_768_435_200, -7_200),
        ("America/Nuuk", 1_784_073_600, -3_600),
        ("America/Nuuk", 2_683_584_000, -7_200),
        ("America/Nuuk", 2_699_222_400, -3_600),
        ("America/Nuuk", 2_374_102_799, -7_200),
        ("America/Nuuk", 2_374_102_800, -3_600),
        ("America/Nuuk", 2_392_851_599, -3_600),
        ("America/Nuuk", 2_392_851_600, -7_200),
        ("Africa/Casablanca", 790_128_000, 0),
        ("Africa/Casablanca", 805_766_400, 0),
        ("Africa/Casablanca", 1_768_435_200, 3_600),
        ("Africa/Casablanca", 1_784_073_600, 3_600),
        ("Africa/Casablanca", 2_683_584_000, 0),
        ("Africa/Casablanca", 2_699_222_400, 0),
        ("Pacific/Apia", 790_128_000, -39_600),
        ("Pacific/Apia", 805_766_400, -39_600),
        ("Pacific/Apia", 1_768_435_200, 46_800),
        ("Pacific/Apia", 1_784_073_600, 46_800),
        ("Pacific/Apia", 2_683_584_000, 46_800),
        ("Pacific/Apia", 2_699_222_400, 46_800),
        ("America/Sao_Paulo", 790_128_000, -7_200),
        ("America/Sao_Paulo", 805_766_400, -10_800),
        ("America/Sao_Paulo", 1_768_435_200, -10_800),
        ("America/Sao_Paulo", 1_784_073_600, -10_800),
        ("America/Sao_Paulo", 2_683_584_000, -10_800),
        ("America/Sao_Paulo", 2_699_222_400, -10_800),
        ("Asia/Tehran", 790_128_000, 12_600),
        ("Asia/Tehran", 805_766_400, 16_200),
        ("Asia/Tehran", 1_768_435_200, 12_600),
        ("Asia/Tehran", 1_784_073_600, 12_600),
        ("Asia/Tehran", 2_683_584_000, 12_600),
        ("Asia/Tehran", 2_699_222_400, 12_600),
        ("Australia/Lord_Howe", 790_128_000, 39_600),
        ("Australia/Lord_Howe", 805_766_400, 37_800),
        ("Australia/Lord_Howe", 1_768_435_200, 39_600),
        ("Australia/Lord_Howe", 1_784_073_600, 37_800),
        ("Australia/Lord_Howe", 2_683_584_000, 39_600),
        ("Australia/Lord_Howe", 2_699_222_400, 37_800),
        ("Australia/Lord_Howe", 2_374_671_599, 39_600),
        ("Australia/Lord_Howe", 2_374_671_600, 37_800),
        ("Australia/Lord_Howe", 2_390_398_199, 37_800),
        ("Australia/Lord_Howe", 2_390_398_200, 39_600),
        ("Europe/Dublin", 790_128_000, 0),
        ("Europe/Dublin", 805_766_400, 3_600),
        ("Europe/Dublin", 1_768_435_200, 0),
        ("Europe/Dublin", 1_784_073_600, 3_600),
        ("Europe/Dublin", 2_683_584_000, 0),
        ("Europe/Dublin", 2_699_222_400, 3_600),
        ("Europe/Dublin", 2_374_102_799, 0),
        ("Europe/Dublin", 2_374_102_800, 3_600),
        ("Europe/Dublin", 2_392_851_599, 3_600),
        ("Europe/Dublin", 2_392_851_600, 0),
    ];

    #[test]
    fn zones_are_those_of_the_system() {
        for (name, at, offset) in KNOWN {
            let zone = Zone::load(name).unwrap_or_else(|| panic!("{name}"));
            assert_eq!(zone.offset(*at), *offset, "{name} at {at}");
        }
        for name in ["", "../UTC", "/etc/passwd", "Europe/../UTC", "Nowhere", "."] {
            assert!(Zone::load(name).is_none(), "{name}");
        }
        assert!(Zone::read(b"TZif2").is_none());
    }

    #[test]
    fn dates_are_right_in_every_year() {
        let mut days = days_of(1960, 1, 1);
        for year in 1960..2200 {
            let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
            assert_eq!(days_of(year, 1, 1), days);
            assert_eq!(days_of(year, 3, 1), days + 59 + i64::from(leap));
            assert_eq!(year_of(days), year);
            days += 365 + i64::from(leap);
            assert_eq!(year_of(days - 1), year);
        }
        // The first day of 1970 was a Thursday.
        assert_eq!(weekday(0), 4);
    }

    fn windows(times: Value, from: &str, days: u64) -> Vec<String> {
        let value = json!({ "zone": "Europe/Berlin", "times": times });
        let repeat = Repeat::read(&value).unwrap_or_else(|(_, code)| panic!("{code}"));
        let parts: Vec<i64> = from.split('-').map(|part| part.parse().unwrap()).collect();
        let start = (days_of(parts[0], parts[1], parts[2]) * DAY) as u64 * 1_000;
        let say = |ms: u64| {
            let minutes = (ms / 60_000) as i64 - start as i64 / 60_000;
            let (day, minute) = (minutes.div_euclid(1_440), minutes.rem_euclid(1_440));
            format!("{day} {:02}:{:02}", minute / 60, minute % 60)
        };
        let found = repeat.between(start, start + days * 86_400_000);
        let found = found.into_iter();
        found
            .map(|(start, end)| format!("{} - {}", say(start), say(end)))
            .collect()
    }

    #[test]
    fn times_follow_the_clocks_of_a_place() {
        // Berlin is one hour ahead in winter, and two from 29 March 2026.
        let evening = json!([{ "days": [6, 7], "from": "18:00", "to": "22:00" }]);
        assert_eq!(
            windows(evening, "2026-03-28", 2),
            ["0 17:00 - 0 21:00", "1 16:00 - 1 20:00"]
        );
        let night = json!([{ "days": [5], "from": "22:00", "to": "02:00" }]);
        assert_eq!(windows(night, "2026-01-02", 7), ["0 21:00 - 1 01:00"]);
        // Parts that touch are one window, over the end of the week too.
        let weekend = json!([
            { "days": [5], "from": "18:00", "to": "00:00" },
            { "days": [6, 7], "from": "00:00", "to": "00:00" },
            { "days": [1], "from": "00:00", "to": "06:00" },
        ]);
        assert_eq!(windows(weekend, "2026-01-02", 7), ["0 17:00 - 3 05:00"]);
        // This time does not exist on 29 March, and is there twice on 25 October.
        let morning = json!([{ "days": [7], "from": "02:30", "to": "04:00" }]);
        assert_eq!(
            windows(morning.clone(), "2026-03-29", 1),
            ["0 01:30 - 0 02:00"]
        );
        assert_eq!(windows(morning, "2026-10-25", 1), ["0 00:30 - 0 03:00"]);
    }

    #[test]
    fn times_that_make_no_sense_are_refused() {
        let code = |times: Value| {
            let value = json!({ "zone": "UTC", "times": times });
            Repeat::read(&value).err().map(|(_, code)| code)
        };
        let whole = json!([{ "days": [1, 2, 3, 4, 5, 6, 7], "from": "00:00", "to": "00:00" }]);
        assert_eq!(code(whole), Some("always"));
        for wrong in [
            json!([]),
            json!([{ "days": [], "from": "00:00", "to": "01:00" }]),
            json!([{ "days": [8], "from": "00:00", "to": "01:00" }]),
            json!([{ "days": [1], "from": "24:00", "to": "01:00" }]),
            json!([{ "days": [1], "from": "+1:00", "to": "01:00" }]),
            json!([{ "days": [1], "from": "00:00", "to": "01:00", "more": 1 }]),
        ] {
            assert_eq!(code(wrong), Some("invalid-value"));
        }
    }
}
