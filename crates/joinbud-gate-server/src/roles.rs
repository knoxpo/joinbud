//! Who may do what. The same roles as `@joinbud/gate-server/roles`, and two for API keys.
use crate::store::{Failure, Scope};
use rusqlite::{Connection, params};

const EVERYTHING: &[&str] = &[
    "client",
    "read",
    "audit",
    "draft",
    "simulate",
    "approve",
    "publish",
    "rollback",
    "emergency",
    "health",
    "sync",
    "identities",
    "report",
];

/// Roles a person can have.
pub const ROLES: &[&str] = &[
    "viewer",
    "developer",
    "reviewer",
    "release-operator",
    "emergency-operator",
    "tenant-admin",
    "organization-admin",
];

/// Roles a key can have. None can write or approve a draft, because a person with a key could
/// then act as two.
pub const KEY_ROLES: &[&str] = &[
    "app-client",
    "app-server",
    "emergency-operator",
    "segment-sync",
    "monitor",
];

/// Permissions of a role. An unknown one has none.
pub fn permissions(role: &str) -> &'static [&'static str] {
    match role {
        "app-client" => &["client", "report"],
        "app-server" => &["client", "read", "report", "identify"],
        "viewer" => &["client", "read"],
        "developer" => &[
            "client",
            "read",
            "draft",
            "simulate",
            "identities",
            "report",
        ],
        "reviewer" => &["client", "read", "audit", "simulate", "approve"],
        "release-operator" => &[
            "client",
            "read",
            "audit",
            "simulate",
            "publish",
            "rollback",
            "sync",
            "identities",
        ],
        // Changes the members of lists, and sees nothing.
        "segment-sync" => &["sync"],
        // Says which features cause trouble, and sees nothing.
        "monitor" => &["health"],
        "emergency-operator" => &["client", "read", "audit", "emergency", "health"],
        "tenant-admin" => EVERYTHING.split_at(EVERYTHING.len() - 1).0,
        "organization-admin" => EVERYTHING,
        _ => &[],
    }
}

/// Permissions somebody has in exactly this scope. A role in a project reaches its tenants only
/// when it was given for `*`. A disabled person and a deleted key have none. Everybody with an
/// account can view an open project, which reaches no tenant and gives a key nothing.
pub fn granted(
    db: &Connection,
    subject: &str,
    scope: &Scope,
) -> Result<Vec<&'static str>, Failure> {
    let mut statement = db.prepare_cached(
        "SELECT role FROM grants WHERE subject = ?1 AND project = ?2
         AND environment IN ('', ?3) AND tenant IN ('*', ?4)
         AND (EXISTS (SELECT 1 FROM users WHERE name = ?1 AND disabled = 0)
           OR EXISTS (SELECT 1 FROM keys WHERE 'key:' || id = ?1))",
    )?;
    let tenant = scope.tenant.as_deref();
    let rows = statement.query_map(
        params![
            subject,
            scope.project,
            scope.environment,
            tenant.unwrap_or_default()
        ],
        |row| row.get::<_, String>(0),
    )?;
    let mut all = Vec::new();
    for role in rows {
        let role = role?;
        if role != "tenant-admin" || tenant.is_some() {
            all.extend(permissions(&role));
        }
    }
    let mut open = db.prepare_cached(
        "SELECT 1 FROM projects, users WHERE projects.name = ?1 AND open
         AND users.name = ?2 AND disabled = 0",
    )?;
    if tenant.is_none() && open.exists([&scope.project, subject])? {
        all.extend(permissions("viewer"));
    }
    all.sort_unstable();
    all.dedup();
    Ok(all)
}

/// Where uses come from that somebody reports: `client` or `server` by the role of a key, and
/// empty for a person.
pub fn source(db: &Connection, subject: &str, scope: &Scope) -> Result<&'static str, Failure> {
    let mut statement = db.prepare_cached(
        "SELECT 1 FROM grants WHERE subject = ?1 AND project = ?2 AND environment IN ('', ?3)
         AND tenant IN ('*', ?4) AND role = ?5 AND subject LIKE 'key:%'",
    )?;
    let tenant = scope.tenant.as_deref().unwrap_or_default();
    for (role, source) in [("app-server", "server"), ("app-client", "client")] {
        if statement.exists([subject, &scope.project, &scope.environment, tenant, role])? {
            return Ok(source);
        }
    }
    Ok("")
}
