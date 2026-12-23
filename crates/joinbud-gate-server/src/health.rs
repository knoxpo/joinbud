//! Which features cause trouble, as monitoring systems say it. A feature is unhealthy as long as
//! one of the alerts about it is.
use crate::control::{Control, Outcome, Step, check_text, entry};
use crate::store::{Scope, refuse};
use rusqlite::params;
use serde_json::{Map, Value, json};

/// Alerts in one request, and kept for one feature.
const ALERTS: usize = 200;
const KEPT: i64 = 50;

impl Control<'_> {
    /// Trouble belongs to an environment, and not to a tenant.
    fn enter_health(&self, permission: &str, scope: &Scope) -> Outcome<Value> {
        self.enter(permission, scope)?;
        if scope.tenant.is_some() || scope.environment == crate::segments::SHARED {
            return refuse("not-found");
        }
        self.manifest_json(scope)
    }

    /// Unhealthy features, and those that are switched off when they become unhealthy.
    pub fn health(&self, scope: &Scope) -> Outcome {
        self.enter_health("read", scope)?;
        let place = [&scope.project, &scope.environment];
        let mut statement = self.db.prepare_cached(
            "SELECT feature, reason, at_ms FROM alerts WHERE project = ?1 AND environment = ?2
             ORDER BY feature, at_ms",
        )?;
        let rows = statement.query_map(place, |row| {
            Ok((
                row.get::<_, String>(0)?,
                json!({ "reason": row.get::<_, String>(1)?, "sinceMs": row.get::<_, i64>(2)? }),
            ))
        })?;
        let mut features = Map::new();
        for row in rows {
            let (feature, alert) = row?;
            let all = features.entry(feature).or_insert_with(|| json!([]));
            if let Some(all) = all.as_array_mut() {
                all.push(alert);
            }
        }
        let mut statement = self.db.prepare_cached(
            "SELECT feature FROM guards WHERE project = ?1 AND environment = ?2 ORDER BY feature",
        )?;
        let guarded = statement
            .query_map(place, |row| row.get(0))?
            .collect::<Result<Vec<String>, _>>()?;
        Ok(json!({ "features": features, "guarded": guarded }))
    }

    /// Whether a feature is switched off by itself when it becomes unhealthy. It takes whoever
    /// may do that by hand.
    pub fn guard(&self, scope: &Scope, feature: &str, body: &Value) -> Outcome {
        let manifest = self.enter_health("emergency", scope)?;
        let Some(on) = body["on"].as_bool() else {
            return refuse("invalid");
        };
        if on && manifest["features"].get(feature).is_none() {
            return refuse("not-found");
        }
        let sql = if on {
            "INSERT OR IGNORE INTO guards VALUES (?1, ?2, ?3)"
        } else {
            "DELETE FROM guards WHERE project = ?1 AND environment = ?2 AND feature = ?3"
        };
        let place = params![scope.project, scope.environment, feature];
        if self.db.execute(sql, place)? > 0 {
            let mut entry = entry("health.guard", "emergency");
            entry.insert("feature".into(), feature.into());
            entry.insert("guarded".into(), on.into());
            self.act(
                scope,
                Step {
                    entry,
                    ..Step::default()
                },
            )?;
        }
        Ok(json!({}))
    }

    /// Takes one message about a feature, or the alerts that Alertmanager and Grafana send. Theirs
    /// name the feature in the label `feature`, and the others are left out.
    pub fn report_health(&self, scope: &Scope, body: &Value) -> Outcome {
        let manifest = self.enter_health("health", scope)?;
        let known = |feature: &str| manifest["features"].get(feature).is_some();
        let Some(alerts) = body.get("alerts") else {
            let feature = check_text(body.get("feature"), 256)?;
            let Some(healthy) = body["healthy"].as_bool() else {
                return refuse("invalid");
            };
            if !known(feature) {
                return refuse("not-found");
            }
            let reason = match body.get("reason") {
                None => "",
                reason => check_text(reason, 2_000)?,
            };
            let source = match body.get("source") {
                None if healthy => None,
                None => Some(""),
                source => Some(check_text(source, 256)?),
            };
            self.set_health(scope, feature, source, healthy, reason)?;
            return Ok(json!({ "used": 1 }));
        };
        let Some(alerts) = alerts.as_array().filter(|all| all.len() <= ALERTS) else {
            return refuse("invalid");
        };
        let mut used = 0;
        for alert in alerts {
            let text =
                |part: &str, name: &str| alert[part][name].as_str().filter(|s| !s.is_empty());
            let Some(feature) = text("labels", "feature").filter(|feature| known(feature)) else {
                continue;
            };
            let healthy = match alert["status"].as_str() {
                Some("firing") => false,
                Some("resolved") => true,
                _ => return refuse("invalid"),
            };
            let name = text("labels", "alertname").unwrap_or_default();
            let reason = text("annotations", "summary")
                .or(text("annotations", "description"))
                .unwrap_or(name);
            let reason: String = reason.chars().take(500).collect();
            let source = alert["fingerprint"].as_str().unwrap_or(name);
            let source: String = source.chars().take(256).collect();
            self.set_health(scope, feature, Some(&source), healthy, &reason)?;
            used += 1;
        }
        Ok(json!({ "used": used }))
    }

    /// How many alerts there are about a feature.
    pub(crate) fn alerts(&self, scope: &Scope, feature: &str) -> Outcome<i64> {
        let mut statement = self.db.prepare_cached(
            "SELECT COUNT(*) FROM alerts WHERE project = ?1 AND environment = ?2 AND feature = ?3",
        )?;
        let place = params![scope.project, scope.environment, feature];
        Ok(statement.query_row(place, |row| row.get(0))?)
    }

    /// Notes one alert, or that it is over. Without a source all of them are over. Only a change
    /// of the feature itself is written down and told.
    fn set_health(
        &self,
        scope: &Scope,
        feature: &str,
        source: Option<&str>,
        healthy: bool,
        reason: &str,
    ) -> Outcome<()> {
        let before = self.alerts(scope, feature)?;
        let place = params![
            scope.project,
            scope.environment,
            feature,
            source,
            reason,
            self.now as i64
        ];
        if healthy {
            self.db
                .prepare_cached(
                    "DELETE FROM alerts WHERE project = ?1 AND environment = ?2 AND feature = ?3
                     AND (?4 IS NULL OR source = ?4)",
                )?
                .execute(&place[..4])?;
        } else if before < KEPT {
            self.db
                .prepare_cached(
                    "INSERT INTO alerts VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT DO UPDATE SET reason = ?5",
                )?
                .execute(place)?;
        }
        let after = self.alerts(scope, feature)?;
        if (before == 0) == (after == 0) {
            return Ok(());
        }
        let mut entry = entry("health.change", "health");
        entry.insert("feature".into(), feature.into());
        entry.insert("healthy".into(), healthy.into());
        if !reason.is_empty() {
            entry.insert("reason".into(), reason.into());
        }
        self.act(
            scope,
            Step {
                entry,
                ..Step::default()
            },
        )?;
        let guarded = self
            .db
            .prepare_cached(
                "SELECT 1 FROM guards WHERE project = ?1 AND environment = ?2 AND feature = ?3",
            )?
            .exists(params![scope.project, scope.environment, feature])?;
        let current = self.stream(scope).newest()?.unwrap_or_default();
        // A kill switch with an end lapses while the feature may still cause trouble.
        let off = current["kills"]
            .get(feature)
            .is_some_and(|kill| kill.get("untilMs").is_none());
        if healthy || !guarded || off {
            return Ok(());
        }
        let reason = match reason {
            "" => "Unhealthy".into(),
            reason => format!("Unhealthy: {reason}"),
        };
        self.switch(scope, feature, true, None, &reason, "health")
            .map(drop)
    }
}
