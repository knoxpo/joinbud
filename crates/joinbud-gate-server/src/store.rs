//! The database: one SQLite file. Everything one request writes is one transaction.
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde_json::Value;
use std::path::Path;

/// Raised by one with every change of the tables below.
const VERSION: i64 = STEPS.len() as i64;

/// An absent tenant is stored as empty text, which is no valid name.
const TABLES: &str = "
CREATE TABLE audit (
  project TEXT NOT NULL, environment TEXT NOT NULL, tenant TEXT NOT NULL,
  seq INTEGER NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY (project, environment, tenant, seq)) STRICT;
CREATE TABLE revisions (
  project TEXT NOT NULL, environment TEXT NOT NULL, tenant TEXT NOT NULL,
  revision INTEGER NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY (project, environment, tenant, revision)) STRICT;
CREATE TABLE drafts (
  position INTEGER PRIMARY KEY,
  project TEXT NOT NULL, environment TEXT NOT NULL, tenant TEXT NOT NULL,
  id TEXT NOT NULL, status TEXT NOT NULL, due_ms INTEGER, body TEXT NOT NULL,
  UNIQUE (project, environment, tenant, id)) STRICT;
CREATE INDEX due ON drafts (due_ms) WHERE status = 'open' AND due_ms IS NOT NULL;
CREATE TABLE reports (
  project TEXT NOT NULL, environment TEXT NOT NULL, tenant TEXT NOT NULL,
  client TEXT NOT NULL, at_ms INTEGER NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY (project, environment, tenant, client)) STRICT;
CREATE TABLE projects (name TEXT PRIMARY KEY, manifest TEXT NOT NULL) STRICT;
CREATE TABLE environments (
  project TEXT NOT NULL REFERENCES projects, name TEXT NOT NULL,
  approvals INTEGER NOT NULL CHECK (approvals >= 0),
  PRIMARY KEY (project, name)) STRICT;
CREATE TABLE tenants (
  project TEXT NOT NULL REFERENCES projects, name TEXT NOT NULL,
  PRIMARY KEY (project, name)) STRICT;
CREATE TABLE users (
  name TEXT PRIMARY KEY, password TEXT, admin INTEGER NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users,
  created_ms INTEGER NOT NULL, seen_ms INTEGER NOT NULL) STRICT;
CREATE TABLE links (
  hash TEXT PRIMARY KEY, user TEXT UNIQUE REFERENCES users, expires_ms INTEGER NOT NULL) STRICT;
CREATE TABLE keys (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL, created_ms INTEGER NOT NULL) STRICT;
CREATE TABLE grants (
  subject TEXT NOT NULL, project TEXT NOT NULL REFERENCES projects,
  environment TEXT NOT NULL, tenant TEXT NOT NULL, role TEXT NOT NULL,
  PRIMARY KEY (subject, project, environment, tenant, role)) STRICT;
CREATE TABLE journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL,
  actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL) STRICT;
";

/// Since version 2. A day is counted from 1970, in UTC.
const USAGE: &str = "
CREATE TABLE usage (
  project TEXT NOT NULL, environment TEXT NOT NULL, tenant TEXT NOT NULL,
  feature TEXT NOT NULL, day INTEGER NOT NULL, uses INTEGER NOT NULL,
  PRIMARY KEY (project, environment, tenant, feature, day)) STRICT;
";
/// Since version 3. Everybody with an account may read an open project, but not its tenants.
/// The owner is a name to ask, and has no rights from it.
const PROJECT_SETTINGS: &str = "
ALTER TABLE projects ADD COLUMN owner TEXT REFERENCES users;
ALTER TABLE projects ADD COLUMN open INTEGER NOT NULL DEFAULT 0;
UPDATE projects SET owner = (
  SELECT users.name FROM journal JOIN users ON users.name = actor
  WHERE action = 'project.create' AND json_extract(detail, '$.project') = projects.name);
";
/// Since version 4. The source of uses is `client`, `server`, or empty where it is not known.
/// The tenant of a test repeats the one in its body, and decides who may see the test.
const SOURCES_AND_TESTS: &str = "
CREATE TABLE counted (
  project TEXT NOT NULL, environment TEXT NOT NULL, tenant TEXT NOT NULL,
  feature TEXT NOT NULL, day INTEGER NOT NULL, source TEXT NOT NULL, uses INTEGER NOT NULL,
  PRIMARY KEY (project, environment, tenant, feature, day, source)) STRICT;
INSERT INTO counted SELECT project, environment, tenant, feature, day, '', uses FROM usage;
DROP TABLE usage;
ALTER TABLE counted RENAME TO usage;
CREATE TABLE unrecorded (
  project TEXT NOT NULL REFERENCES projects, feature TEXT NOT NULL,
  PRIMARY KEY (project, feature)) STRICT;
CREATE TABLE tests (
  project TEXT NOT NULL, environment TEXT NOT NULL, name TEXT NOT NULL, tenant TEXT NOT NULL,
  body TEXT NOT NULL, saved_by TEXT NOT NULL, at_ms INTEGER NOT NULL,
  PRIMARY KEY (project, environment, name),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT;
";
/// Since version 5. Drafts closed before have no time, and are ordered as they were made.
const CLOSED_DRAFTS: &str = "
ALTER TABLE projects ADD COLUMN stale_days INTEGER NOT NULL DEFAULT 30;
ALTER TABLE drafts ADD COLUMN closed_ms INTEGER;
CREATE INDEX closed ON drafts (project, environment, tenant, ifnull(closed_ms, 0), position)
  WHERE status <> 'open';
";
/// Since version 6. The environment `*` holds the segments that all others share. Lists of members
/// are stored by hash where they belong, and `waiting` has changes to them that other systems sent.
const SEGMENTS: &str = "
ALTER TABLE environments ADD COLUMN reviewed_members INTEGER NOT NULL DEFAULT 0;
CREATE TABLE lists (
  project TEXT NOT NULL REFERENCES projects, environment TEXT NOT NULL, hash TEXT NOT NULL,
  count INTEGER NOT NULL, at_ms INTEGER NOT NULL, ids TEXT NOT NULL,
  PRIMARY KEY (project, environment, hash)) STRICT;
CREATE TABLE waiting (
  id INTEGER PRIMARY KEY, project TEXT NOT NULL REFERENCES projects, environment TEXT NOT NULL,
  segment TEXT NOT NULL, at_ms INTEGER NOT NULL, by TEXT NOT NULL,
  change TEXT NOT NULL, ids TEXT NOT NULL) STRICT;
CREATE INDEX waits ON waiting (project, environment, segment);
";
/// Since version 7. An environment keeps the people it sees only with a row in `seen`.
const IDENTITIES: &str = "
CREATE TABLE seen (
  project TEXT NOT NULL, environment TEXT NOT NULL, days INTEGER NOT NULL,
  attributes TEXT NOT NULL, PRIMARY KEY (project, environment),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT;
CREATE TABLE identities (
  project TEXT NOT NULL, environment TEXT NOT NULL, id TEXT NOT NULL, tenant TEXT NOT NULL,
  first_ms INTEGER NOT NULL, seen_ms INTEGER NOT NULL, attributes TEXT NOT NULL,
  PRIMARY KEY (project, environment, id),
  FOREIGN KEY (project, environment) REFERENCES seen ON DELETE CASCADE) STRICT;
CREATE INDEX last_seen ON identities (project, environment, seen_ms);
";
/// Since version 8. People are only known by a hash, which differs for each experiment. What clients
/// and servers say about a person is kept apart, because everybody can read the key of a client.
/// The source of a total is `mixed` when a server counted somebody whom only clients had seen.
const MEASURES: &str = "
CREATE TABLE metrics (
  project TEXT NOT NULL REFERENCES projects, name TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY (project, name)) STRICT;
CREATE TABLE experiments (
  id INTEGER PRIMARY KEY, project TEXT NOT NULL, environment TEXT NOT NULL, name TEXT NOT NULL,
  status TEXT NOT NULL, body TEXT NOT NULL, salt BLOB NOT NULL,
  started_ms INTEGER, ended_ms INTEGER, people INTEGER NOT NULL DEFAULT 0,
  clients INTEGER NOT NULL DEFAULT 0, servers INTEGER NOT NULL DEFAULT 0, results TEXT,
  UNIQUE (project, environment, name),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT;
CREATE TABLE exposures (
  experiment INTEGER NOT NULL REFERENCES experiments ON DELETE CASCADE, person BLOB NOT NULL,
  variant INTEGER NOT NULL, first_ms INTEGER NOT NULL, source TEXT NOT NULL,
  several INTEGER NOT NULL,
  PRIMARY KEY (experiment, person, source)) STRICT, WITHOUT ROWID;
CREATE TABLE totals (
  experiment INTEGER NOT NULL REFERENCES experiments ON DELETE CASCADE, person BLOB NOT NULL,
  metric INTEGER NOT NULL, source TEXT NOT NULL, events INTEGER NOT NULL, total REAL NOT NULL,
  PRIMARY KEY (experiment, person, metric, source)) STRICT, WITHOUT ROWID;
CREATE TABLE batches (
  project TEXT NOT NULL, environment TEXT NOT NULL, id TEXT NOT NULL, at_ms INTEGER NOT NULL,
  PRIMARY KEY (project, environment, id),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT, WITHOUT ROWID;
CREATE INDEX batch_times ON batches (at_ms);
";
/// Since version 9. A message without `next_ms` arrived or was given up. A feature with alerts is
/// unhealthy, and one in `guards` is then switched off. A release has a copy of its pipeline.
const HOOKS: &str = "
CREATE TABLE hooks (
  id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects, name TEXT NOT NULL,
  url TEXT NOT NULL, format TEXT NOT NULL, events TEXT NOT NULL, environments TEXT NOT NULL,
  secret TEXT NOT NULL, active INTEGER NOT NULL) STRICT;
CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, hook TEXT NOT NULL REFERENCES hooks ON DELETE CASCADE,
  event TEXT NOT NULL, data TEXT NOT NULL, at_ms INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0, next_ms INTEGER, status INTEGER, error TEXT) STRICT;
CREATE INDEX of_hook ON deliveries (hook, id);
CREATE INDEX to_send ON deliveries (next_ms) WHERE next_ms IS NOT NULL;
CREATE TABLE alerts (
  project TEXT NOT NULL, environment TEXT NOT NULL, feature TEXT NOT NULL, source TEXT NOT NULL,
  reason TEXT NOT NULL, at_ms INTEGER NOT NULL,
  PRIMARY KEY (project, environment, feature, source),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT;
CREATE TABLE guards (
  project TEXT NOT NULL, environment TEXT NOT NULL, feature TEXT NOT NULL,
  PRIMARY KEY (project, environment, feature),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT;
CREATE TABLE pipelines (
  project TEXT NOT NULL REFERENCES projects, name TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY (project, name)) STRICT;
CREATE TABLE releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL REFERENCES projects,
  feature TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL) STRICT;
CREATE UNIQUE INDEX one_release ON releases (project, feature) WHERE status = 'running';
";
/// Since version 10. Rows wait until the warehouse of their environment took them. `lost` counts
/// those that waited too long.
const WAREHOUSES: &str = "
CREATE TABLE warehouses (
  project TEXT NOT NULL, environment TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
  secret TEXT NOT NULL, active INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0, last_ms INTEGER, tries INTEGER NOT NULL DEFAULT 0,
  next_ms INTEGER NOT NULL, error TEXT,
  PRIMARY KEY (project, environment),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT;
CREATE TABLE warehouse_rows (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, environment TEXT NOT NULL,
  body TEXT NOT NULL,
  FOREIGN KEY (project, environment) REFERENCES warehouses ON DELETE CASCADE) STRICT;
CREATE INDEX of_warehouse ON warehouse_rows (project, environment, id);
";
const REPEATS: &str = "
CREATE TABLE turns (
  project TEXT NOT NULL, environment TEXT NOT NULL, due_ms INTEGER NOT NULL, by TEXT NOT NULL,
  PRIMARY KEY (project, environment),
  FOREIGN KEY (project, environment) REFERENCES environments) STRICT;
";
/// What brings a database from each version to the next one.
pub const STEPS: [&str; 11] = [
    TABLES,
    USAGE,
    PROJECT_SETTINGS,
    SOURCES_AND_TESTS,
    CLOSED_DRAFTS,
    SEGMENTS,
    IDENTITIES,
    MEASURES,
    HOOKS,
    WAREHOUSES,
    REPEATS,
];
/// Days for which uses are kept.
pub const USAGE_DAYS: u64 = 90;

/// Why a request had no effect.
#[derive(Debug)]
pub enum Failure {
    /// Refused, with a stable code and the problems found in policies.
    Refused(&'static str, Vec<Value>),
    /// Something is wrong with the server. The text is for its log, not for the caller.
    Broken(String),
}

impl From<rusqlite::Error> for Failure {
    fn from(error: rusqlite::Error) -> Self {
        Self::Broken(error.to_string())
    }
}

pub fn refuse<T>(code: &'static str) -> Result<T, Failure> {
    Err(Failure::Refused(code, Vec::new()))
}

/// What a stream of revisions belongs to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Scope {
    pub project: String,
    pub environment: String,
    pub tenant: Option<String>,
}

impl Scope {
    fn tenant(&self) -> &str {
        self.tenant.as_deref().unwrap_or_default()
    }

    pub fn to_json(&self) -> Value {
        let mut scope =
            serde_json::json!({ "project": self.project, "environment": self.environment });
        if let Some(tenant) = &self.tenant {
            scope["tenantId"] = tenant.as_str().into();
        }
        scope
    }
}

/// Opens the database, and creates it when it does not exist.
pub fn open(path: &Path) -> Result<Connection, Failure> {
    // The file holds sessions and targeting rules, so nobody else on the machine may read it.
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut options = std::fs::OpenOptions::new();
        options
            .create(true)
            .append(true)
            .mode(0o600)
            .open(path)
            .map_err(|error| Failure::Broken(format!("{}: {error}", path.display())))?;
    }
    prepare(Connection::open(path)?)
}

/// Brings a connection to the current version of the tables.
pub fn prepare(mut db: Connection) -> Result<Connection, Failure> {
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    db.execute_batch(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;",
    )?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    match tx.query_row("PRAGMA user_version", [], |row| row.get(0))? {
        VERSION => {}
        old @ 0..VERSION => {
            for step in &STEPS[old as usize..] {
                tx.execute_batch(step)?;
            }
            tx.pragma_update(None, "user_version", VERSION)?;
        }
        other => {
            return Err(Failure::Broken(format!(
                "the database has version {other}, and this program knows {VERSION}"
            )));
        }
    }
    tx.commit()?;
    Ok(db)
}

/// Reads a column of JSON text, which this module wrote.
pub fn json(text: &str) -> Result<Value, Failure> {
    joinbud_gate::parse_json(text).map_err(|error| Failure::Broken(format!("stored JSON: {error}")))
}

fn body(row: &Row<'_>) -> rusqlite::Result<String> {
    row.get(0)
}

/// Whether text is stored for the largest number an `i64` holds, whatever a caller asks for.
pub fn bound(number: u64) -> i64 {
    i64::try_from(number).unwrap_or(i64::MAX)
}

/// The streams of one scope.
pub struct Stream<'a> {
    pub db: &'a Connection,
    pub scope: &'a Scope,
}

impl Stream<'_> {
    fn one(&self, sql: &str, extra: &dyn rusqlite::ToSql) -> Result<Option<Value>, Failure> {
        let Scope {
            project,
            environment,
            ..
        } = self.scope;
        let mut statement = self.db.prepare_cached(sql)?;
        let found = statement
            .query_row(
                params![project, environment, self.scope.tenant(), extra],
                body,
            )
            .optional()?;
        found.as_deref().map(json).transpose()
    }

    fn many(&self, sql: &str, from: i64, limit: i64) -> Result<Vec<Value>, Failure> {
        let Scope {
            project,
            environment,
            ..
        } = self.scope;
        let mut statement = self.db.prepare_cached(sql)?;
        let rows = statement.query_map(
            params![project, environment, self.scope.tenant(), from, limit],
            body,
        )?;
        rows.map(|row| json(&row?)).collect()
    }

    pub fn last(&self) -> Result<Option<Value>, Failure> {
        self.one(
            "SELECT body FROM audit WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND seq > ?4 ORDER BY seq DESC LIMIT 1",
            &0,
        )
    }

    /// Up to `limit` audit entries after `seq`, in order.
    pub fn audit(&self, seq: u64, limit: i64) -> Result<Vec<Value>, Failure> {
        self.many(
            "SELECT body FROM audit WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND seq > ?4 ORDER BY seq LIMIT ?5",
            bound(seq),
            limit,
        )
    }

    /// The newest revision.
    pub fn newest(&self) -> Result<Option<Value>, Failure> {
        Ok(self.revisions(u64::MAX, 1)?.pop())
    }

    pub fn revision(&self, number: u64) -> Result<Option<Value>, Failure> {
        self.one(
            "SELECT body FROM revisions WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND revision = ?4",
            &bound(number),
        )
    }

    /// Up to `limit` revisions older than `before`, newest first.
    pub fn revisions(&self, before: u64, limit: i64) -> Result<Vec<Value>, Failure> {
        self.many(
            "SELECT body FROM revisions WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND revision < ?4 ORDER BY revision DESC LIMIT ?5",
            bound(before),
            limit,
        )
    }

    pub fn draft(&self, id: &str) -> Result<Option<Value>, Failure> {
        self.one(
            "SELECT body FROM drafts WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND id = ?4",
            &id,
        )
    }

    /// Open drafts, oldest first.
    pub fn drafts(&self) -> Result<Vec<Value>, Failure> {
        self.many(
            "SELECT body FROM drafts WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND status = 'open' AND position > ?4 ORDER BY position LIMIT ?5",
            0,
            -1,
        )
    }

    /// Drafts that are not open any more, the last closed first. A position says when one was
    /// closed and, below that, in which order they were made.
    pub fn closed_drafts(&self, before: u64, limit: i64) -> Result<Vec<Value>, Failure> {
        // ponytail: two drafts closed in the same millisecond at the border of a page can hide one.
        self.many(
            "SELECT json_set(body, '$.closedAtMs', closed_ms) FROM drafts
             WHERE project = ?1 AND environment = ?2 AND tenant = ?3 AND status <> 'open'
             AND ifnull(closed_ms, 0) < ?4
             ORDER BY ifnull(closed_ms, 0) DESC, position DESC LIMIT ?5",
            bound(before),
            limit,
        )
    }

    /// Adds an audit entry with what changed. The caller's transaction makes this one step, and
    /// the primary key refuses a second entry in the same position.
    pub fn commit(
        &self,
        audit: &Value,
        revision: Option<&Value>,
        draft: Option<&Value>,
    ) -> Result<(), Failure> {
        let Scope {
            project,
            environment,
            ..
        } = self.scope;
        let tenant = self.scope.tenant();
        self.db.execute(
            "INSERT INTO audit VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                project,
                environment,
                tenant,
                audit["seq"].as_i64(),
                audit.to_string()
            ],
        )?;
        if let Some(revision) = revision {
            let number = revision["revision"].as_i64();
            self.db.execute(
                "INSERT INTO revisions VALUES (?1, ?2, ?3, ?4, ?5)",
                params![project, environment, tenant, number, revision.to_string()],
            )?;
            // When the next windows of repeating times are needed, and whose name that has.
            if tenant.is_empty() {
                self.db.execute(
                    "DELETE FROM turns WHERE project = ?1 AND environment = ?2",
                    params![project, environment],
                )?;
            }
            if let Some(due) = crate::repeats::due(revision) {
                self.db.execute(
                    "INSERT INTO turns VALUES (?1, ?2, ?3, ?4)",
                    params![project, environment, due as i64, audit["actor"].as_str()],
                )?;
            }
        }
        if let Some(draft) = draft {
            self.db.execute(
                "INSERT INTO drafts (project, environment, tenant, id, status, due_ms, body)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT (project, environment, tenant, id)
                 DO UPDATE SET status = ?5, due_ms = ?6, body = ?7,
                   closed_ms = iif(?5 = 'open', NULL, ?8)",
                params![
                    project,
                    environment,
                    tenant,
                    draft["id"].as_str(),
                    draft["status"].as_str(),
                    draft["schedule"]["atMs"].as_i64(),
                    draft.to_string(),
                    audit["atMs"].as_i64(),
                ],
            )?;
        }
        Ok(())
    }

    /// Keeps the newest report of each client, and those of 10,000 clients.
    pub fn report(&self, report: &Value) -> Result<(), Failure> {
        let Scope {
            project,
            environment,
            ..
        } = self.scope;
        let tenant = self.scope.tenant();
        let (client, at) = (report["client"].as_str(), report["atMs"].as_i64());
        self.db.execute(
            "INSERT OR REPLACE INTO reports VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![project, environment, tenant, client, at, report.to_string()],
        )?;
        self.db.execute(
            "DELETE FROM reports WHERE rowid IN (
               SELECT rowid FROM reports WHERE project = ?1 AND environment = ?2 AND tenant = ?3
               ORDER BY rowid DESC LIMIT -1 OFFSET 10000)",
            params![project, environment, tenant],
        )?;
        Ok(())
    }

    pub fn reports(&self, since: i64) -> Result<Vec<Value>, Failure> {
        self.many(
            "SELECT body FROM reports WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND at_ms >= ?4 LIMIT ?5",
            since,
            -1,
        )
    }
}

/// Uses of features by day, which applications count themselves.
impl Stream<'_> {
    /// Features whose uses are not recorded are left out.
    pub fn add_uses(&self, day: u64, source: &str, uses: &[(&str, u64)]) -> Result<(), Failure> {
        let Scope {
            project,
            environment,
            ..
        } = self.scope;
        let tenant = self.scope.tenant();
        let mut statement = self.db.prepare_cached(
            "INSERT INTO usage SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
             WHERE NOT EXISTS (SELECT 1 FROM unrecorded WHERE project = ?1 AND feature = ?4)
             ON CONFLICT DO UPDATE SET uses = uses + ?7",
        )?;
        for (feature, count) in uses {
            statement.execute(params![
                project,
                environment,
                tenant,
                feature,
                bound(day),
                source,
                bound(*count)
            ])?;
        }
        self.db.execute(
            "DELETE FROM usage WHERE project = ?1 AND environment = ?2 AND tenant = ?3
             AND day <= ?4",
            params![project, environment, tenant, bound(day) - bound(USAGE_DAYS)],
        )?;
        Ok(())
    }

    /// Feature, day, source and uses, after a day, maybe with those of all tenants.
    pub fn uses(
        &self,
        after: i64,
        tenants: bool,
    ) -> Result<Vec<(String, i64, String, i64)>, Failure> {
        let mut statement = self.db.prepare_cached(
            "SELECT feature, day, source, SUM(uses) FROM usage
             WHERE project = ?1 AND environment = ?2 AND (?5 OR tenant = ?3) AND day > ?4
             GROUP BY feature, day, source",
        )?;
        let Scope {
            project,
            environment,
            ..
        } = self.scope;
        let rows = statement
            .query_map(
                params![project, environment, self.scope.tenant(), after, tenants],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )?
            .collect::<Result<_, _>>()?;
        Ok(rows)
    }
}

/// Scopes and identifiers of the drafts that are due, earliest first.
pub fn due(db: &Connection, now: u64) -> Result<Vec<(Scope, String)>, Failure> {
    let mut statement = db.prepare_cached(
        "SELECT project, environment, tenant, id FROM drafts
         WHERE status = 'open' AND due_ms IS NOT NULL AND due_ms <= ?1 ORDER BY due_ms, position",
    )?;
    let rows = statement.query_map([bound(now)], |row| {
        let tenant: String = row.get(2)?;
        let scope = Scope {
            project: row.get(0)?,
            environment: row.get(1)?,
            tenant: Some(tenant).filter(|name| !name.is_empty()),
        };
        Ok((scope, row.get(3)?))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}
