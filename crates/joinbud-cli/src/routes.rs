//! Interactive requests and the saved-graph checker share the same route catalog.
use crate::documents::{Encoding, Position};
use joinbud_analysis::{
    route_project::{self, Cache, Overlays, ProjectRoutes},
    routes::{Collection, Finding, Literal, Site},
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    hash::{DefaultHasher, Hash, Hasher},
    io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use url::Url;

pub(crate) struct Request {
    pub method: String,
    pub params: Value,
    pub workspace: PathBuf,
    pub cache: Arc<Mutex<Cache>>,
    pub overlays: Overlays,
    pub encoding: Encoding,
    pub can_edit: bool,
    pub entry: Option<PathBuf>,
}
fn package_root(file: &Path, workspace: &Path) -> Option<PathBuf> {
    file.parent()?
        .ancestors()
        .take_while(|p| p.starts_with(workspace))
        .find(|p| p.join("package.json").is_file())
        .map(Path::to_owned)
}
fn pos(text: &str, byte: usize, encoding: Encoding) -> Value {
    let mut line = 0;
    let mut character = 0;
    let mut chars = text[..byte].chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                line += 1;
                character = 0;
            }
            '\n' => {
                line += 1;
                character = 0
            }
            _ => character += encoding.units(c),
        }
    }
    json!({"line":line,"character":character})
}
fn range(text: &str, lit: &Literal, enc: Encoding) -> Value {
    json!({"start":pos(text,lit.start,enc),"end":pos(text,lit.end,enc)})
}
fn loc(project: &ProjectRoutes, file: &Path, lit: &Literal, enc: Encoding) -> Value {
    json!({"uri":Url::from_file_path(file).expect("absolute project file").as_str(),"range":range(&project.files[file].0,lit,enc)})
}
fn diagnostic(f: &Finding, project: &ProjectRoutes, enc: Encoding) -> Value {
    json!({"source":"joinbud","severity":1,"code":f.code,"message":f.message,"range":range(&project.files[&f.site.file].0,&f.site.literal,enc)})
}
fn located<'a>(
    p: &'a ProjectRoutes,
    file: &Path,
    byte: usize,
) -> Option<(&'a Collection, &'a Literal, bool)> {
    let within = |l: &Literal| l.start <= byte && byte <= l.end;
    for c in &p.catalog.collections {
        if let Some(s) = c.uses.iter().find(|s| s.file == file && within(&s.literal)) {
            return Some((c, &s.literal, false));
        }
    }
    // Shared lazy definitions can occur in several composed routers. Use the authored
    // collection for a declaration hover, avoiding an arbitrary consumer's parent path.
    p.catalog
        .collections
        .iter()
        .filter(|c| c.file == file)
        .find_map(|c| {
            c.routes
                .iter()
                .find(|r| r.file == file && within(&r.id))
                .map(|r| (c, &r.id, true))
        })
}
/// Unsaved edits to any file declaring routes in this collection.
fn dirty_declarations(set: &Collection, p: &ProjectRoutes) -> bool {
    set.declaration_files.iter().any(|f| {
        p.files[f].1.is_some()
            && std::fs::read_to_string(f).ok().as_deref() != Some(p.files[f].0.as_ref())
    })
}
/// Why the saved generated contract cannot be trusted, if it cannot. Runs the saved-input
/// `routes check` at most once per request (see `Request::result`).
fn contract_problem(root: &Path) -> Option<String> {
    if !root.join("joinbud.routes.json").is_file() {
        return None;
    }
    joinbud_compiler::generate::routes(root, true)
        .err()
        .map(|e| e.to_string())
}
fn fingerprint(p: &ProjectRoutes) -> String {
    let mut h = DefaultHasher::new();
    for (file, (text, version)) in &p.files {
        file.hash(&mut h);
        text.hash(&mut h);
        version.hash(&mut h);
    }
    format!("{:016x}", h.finish())
}
pub(crate) fn empty(method: &str) -> Value {
    match method {
        "textDocument/diagnostic" => json!({"kind":"full","items":[]}),
        "textDocument/codeAction" | "textDocument/references" => json!([]),
        _ => Value::Null,
    }
}
impl Request {
    pub(crate) fn result(
        &self,
        file: &Path,
        generation: u64,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Value, (i32, String)> {
        let m = self.method.as_str();
        let resolve = matches!(m, "codeAction/resolve" | "joinbud/resolveRouteIdRename");
        let outside = || {
            if resolve {
                Err((-32801, "action source left the project".into()))
            } else {
                Ok(empty(m))
            }
        };
        let Some(root) = package_root(file, &self.workspace) else {
            return outside();
        };
        let p = match route_project::load(
            &root,
            self.entry.as_deref(),
            &self.overlays,
            &mut self.cache.lock().unwrap(),
            cancelled,
        ) {
            Ok(p) => p,
            // Project configuration problems are not request errors: editors would show a
            // popup per keystroke. `joinbud doctor --editor` and `joinbud check` report them.
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {
                return Err((-32800, e.to_string()));
            }
            Err(_) => return outside(),
        };
        if !p.files.contains_key(file) {
            return outside();
        }
        let text = &p.files[file].0;
        let enc = self.encoding;
        let problem = std::cell::OnceCell::new();
        let contract = || problem.get_or_init(|| contract_problem(&root)).as_deref();
        let pending_declarations = |set: &Collection, p: &ProjectRoutes| {
            dirty_declarations(set, p) || contract().is_some()
        };
        if m == "textDocument/diagnostic" {
            let mut items: Vec<_> = p
                .catalog
                .findings
                .iter()
                .filter(|f| f.site.file == file)
                .map(|f| diagnostic(f, &p, enc))
                .collect();
            // LSP-08: route completion is withheld while the contract is pending; say why, once,
            // on the first route ID this file declares or uses.
            let first = p.catalog.collections.iter().find_map(|c| {
                let lit = c
                    .routes
                    .iter()
                    .filter(|r| r.file == file)
                    .map(|r| &r.id)
                    .chain(c.uses.iter().filter(|u| u.file == file).map(|u| &u.literal))
                    .min_by_key(|l| l.start)?;
                pending_declarations(c, &p).then_some(lit)
            });
            if let Some(lit) = first {
                let message = match contract() {
                    Some(why) if !why.contains("stale") && !why.contains("missing") => format!(
                        "Route contract check failed: {why}. Fix it, then run `joinbud routes generate`."
                    ),
                    _ => "Route contract is pending: save, then run `joinbud routes generate`. Route completion resumes once the generated contract matches.".into(),
                };
                items.push(
                    json!({"source":"joinbud","severity":3,"code":"JB-CONTRACT-PENDING",
                    "message":message,"range":range(text,lit,enc)}),
                );
            }
            return Ok(json!({"kind":"full","resultId":fingerprint(&p),"items":items}));
        }
        let data = &self.params["data"];
        if resolve
            && (data["generation"] != generation
                || data["fingerprint"] != fingerprint(&p)
                || data["version"] != json!(p.files[file].1))
        {
            return Err((
                -32801,
                "action preview is stale; request fresh actions".into(),
            ));
        }
        let position = match m {
            "textDocument/codeAction" => &self.params["range"]["start"],
            "codeAction/resolve" | "joinbud/resolveRouteIdRename" => &data["position"],
            _ => &self.params["position"],
        };
        let byte = serde_json::from_value::<Position>(position.clone())
            .ok()
            .and_then(|pos| pos.offset(text, enc).ok())
            .ok_or((-32602, "invalid source position".into()))?;
        if m == "textDocument/completion" {
            for set in &p.catalog.collections {
                if let Some((site, owner)) = set.outlet_uses.iter().find(|(s, _)| {
                    s.file == file && s.literal.start <= byte && byte <= s.literal.end
                }) {
                    if pending_declarations(set, &p) {
                        return Ok(json!({"isIncomplete":true,"items":[]}));
                    }
                    let names: std::collections::BTreeSet<_> = set
                        .routes
                        .iter()
                        .filter(|r| owner.includes(r.owner.as_deref()) && r.outlet != "primary")
                        .map(|r| &r.outlet)
                        .collect();
                    let items = names.iter().map(|name|json!({"label":name,"kind":12,"detail":"Joinbud named outlet on this owner","textEdit":{"range":range(text,&site.literal,enc),"newText":escape_content(name,text.as_bytes()[site.literal.start-1])}})).collect::<Vec<_>>();
                    return Ok(json!({"isIncomplete":!set.closed,"items":items}));
                }
            }
        }
        let Some((set, literal, is_definition)) = located(&p, file, byte) else {
            return if resolve {
                Err((-32801, "action source changed".into()))
            } else {
                Ok(empty(m))
            };
        };
        let defs: Vec<_> = set
            .routes
            .iter()
            .filter(|r| r.id.value == literal.value)
            .collect();
        // A lazy declaration may be consumed by more than one independent router.
        // References and rename follow physical identity across all of its consumers.
        let consumers = || {
            p.catalog.collections.iter().filter(|c| {
                defs.first()
                    .is_some_and(|d| c.routes.iter().any(|r| r.file == d.file && r.id == d.id))
            })
        };
        let references = || {
            let mut sites: Vec<_> = consumers()
                .flat_map(|c| c.uses.iter())
                .filter(|s| s.literal.value == literal.value)
                .cloned()
                .collect();
            sites.sort_by(|a, b| (&a.file, a.literal.start).cmp(&(&b.file, b.literal.start)));
            sites.dedup();
            sites
        };
        match m {
            "joinbud/previewRouteIdRename" | "joinbud/resolveRouteIdRename" => {
                let new_name = if resolve {
                    data["replacement"].as_str()
                } else {
                    self.params["newName"].as_str()
                }
                .ok_or((-32602, "a replacement route ID is required".into()))?;
                if !self.can_edit
                    || new_name.is_empty()
                    || defs.len() != 1
                    || consumers().any(|c| {
                        !c.closed
                            || c.routes
                                .iter()
                                .filter(|r| r.id.value == literal.value)
                                .count()
                                != 1
                            || c.routes.iter().any(|r| r.id.value == new_name)
                    })
                    || p.catalog.uncertain_uses
                {
                    return Err((-32602,"rename requires a unique route, a free ID, statically enumerable uses and versioned edit support".into()));
                }
                let mut sites = references();
                sites.push(Site {
                    file: defs[0].file.clone(),
                    literal: defs[0].id.clone(),
                    declaration: true,
                });
                // An unrecognized use of the same literal may be an external reference. A scoped
                // preview is only safe when every occurrence in the reachable graph is accounted for.
                if p.catalog.literals.iter().any(|(f, ls)| {
                    ls.iter().any(|l| {
                        l.value == literal.value
                            && !sites.iter().any(|s| &s.file == f && &s.literal == l)
                    })
                }) {
                    return Err((
                        -32602,
                        "ID also occurs outside the recognized route sites".into(),
                    ));
                }
                let mut by_file: BTreeMap<&Path, Vec<Value>> = BTreeMap::new();
                for site in &sites {
                    let (source, version) = &p.files[&site.file];
                    if version.is_none() {
                        return Err((
                            -32602,
                            format!(
                                "open {} before previewing its versioned edit",
                                site.file.display()
                            ),
                        ));
                    }
                    by_file.entry(&site.file).or_default().push(json!({"range":range(source,&site.literal,enc),"newText":escape_content(new_name,source.as_bytes()[site.literal.start-1])}));
                }
                let changes=by_file.into_iter().map(|(file,edits)|json!({"textDocument":{"uri":Url::from_file_path(file).unwrap().as_str(),"version":p.files[file].1},"edits":edits})).collect::<Vec<_>>();
                let proof = json!({"uri":Url::from_file_path(file).unwrap().as_str(),"position":position,"original":literal.value,
                    "replacement":new_name,"generation":generation,"version":p.files[file].1,"fingerprint":fingerprint(&p)});
                if resolve {
                    if proof != *data {
                        return Err((-32801, "route-ID preview is stale".into()));
                    }
                    return Ok(json!({"documentChanges":changes}));
                }
                Ok(
                    json!({"title":format!("Rename {} to {}",literal.value,new_name),"preview":changes,"data":proof}),
                )
            }
            "textDocument/completion" if !is_definition => {
                // Suggestions from dirty declarations are explicitly pending. Their presence never
                // claims successful type generation or changes the normal TS service's contract.
                if pending_declarations(set, &p) {
                    return Ok(json!({"isIncomplete":true,"items":[]}));
                }
                Ok(
                    json!({"isIncomplete":!set.closed,"items":set.routes.iter().map(|r|json!({
                    "label":r.id.value,"kind":12,"detail":if root.join("joinbud.routes.json").is_file() {"Joinbud route (generated contract current)"} else {"Joinbud route"},
                    "textEdit":{"range":range(text,literal,enc),"newText":escape_content(&r.id.value,text.as_bytes()[literal.start-1])}
                })).collect::<Vec<_>>()}),
                )
            }
            "textDocument/hover" if defs.len() == 1 => {
                let r = defs[0];
                let params = r
                    .path
                    .split('/')
                    .filter_map(|s| s.strip_prefix(':'))
                    .collect::<Vec<_>>();
                let mut value = format!(
                    "{}\nPath: {}\nOutlet: {}\nParameters: {}\nQuery keys: {}",
                    r.id.value,
                    r.path,
                    r.outlet,
                    params.join(", "),
                    r.query.join(", ")
                );
                if let Some(docs) = &r.docs {
                    value.push_str(&format!("\n{docs}"));
                }
                Ok(
                    json!({"contents":{"kind":"plaintext","value":value},"range":range(text,literal,enc)}),
                )
            }
            "textDocument/definition" if defs.len() == 1 => {
                Ok(loc(&p, &defs[0].file, &defs[0].id, enc))
            }
            "textDocument/references" if defs.len() == 1 => {
                let mut refs: Vec<Value> = references()
                    .iter()
                    .map(|s| loc(&p, &s.file, &s.literal, enc))
                    .collect();
                if self.params["context"]["includeDeclaration"] == true {
                    refs.insert(0, loc(&p, &defs[0].file, &defs[0].id, enc));
                }
                Ok(json!(refs))
            }
            "textDocument/codeAction" | "codeAction/resolve"
                if self.can_edit
                    && !is_definition
                    && defs.is_empty()
                    && set.closed
                    && p.files[file].1.is_some() =>
            {
                let stamp = fingerprint(&p);
                let uri = Url::from_file_path(file).unwrap().to_string();
                let mut actions = Vec::new();
                for r in &set.routes {
                    if set
                        .routes
                        .iter()
                        .filter(|candidate| candidate.id.value == r.id.value)
                        .count()
                        != 1
                    {
                        continue;
                    }
                    let title = format!(
                        "Replace unknown route '{}' with '{}'",
                        literal.value, r.id.value
                    );
                    let data_out = json!({"uri":uri,"position":position,"original":literal.value,"replacement":r.id.value,"generation":generation,"version":p.files[file].1,"fingerprint":stamp});
                    let mut action = json!({"title":title,"kind":"quickfix","data":data_out});
                    if resolve {
                        if data_out != *data {
                            continue;
                        }
                        action["edit"] = json!({"documentChanges":[{"textDocument":{"uri":uri,"version":p.files[file].1},
                            "edits":[{"range":range(text,literal,enc),"newText":escape_content(&r.id.value,text.as_bytes()[literal.start-1])}]}]});
                        return Ok(action);
                    }
                    actions.push(action);
                }
                if resolve {
                    Err((-32801, "action is no longer applicable".into()))
                } else {
                    Ok(json!(actions))
                }
            }
            "codeAction/resolve" => Err((-32801, "action is no longer applicable".into())),
            _ => Ok(empty(m)),
        }
    }
}
fn escape_content(value: &str, quote: u8) -> String {
    let value = serde_json::to_string(value).unwrap();
    let inner = &value[1..value.len() - 1];
    if quote == b'\'' {
        inner.replace('\'', "\\'")
    } else {
        inner.to_owned()
    }
}
pub(crate) fn check(entry: Option<&Path>) -> io::Result<()> {
    let cwd = std::env::current_dir()?;
    let root = cwd
        .ancestors()
        .find(|p| p.join("package.json").is_file())
        .ok_or_else(|| io::Error::other("run check inside the application package"))?;
    let p = route_project::load(
        root,
        entry,
        &Default::default(),
        &mut Cache::default(),
        &|| false,
    )?;
    for finding in &p.catalog.findings {
        let Site { file, literal, .. } = &finding.site;
        let position = pos(&p.files[file].0, literal.start, Encoding::Utf16);
        println!(
            "{}:{}:{} {} {}",
            file.display(),
            position["line"].as_u64().unwrap() + 1,
            position["character"].as_u64().unwrap() + 1,
            finding.code,
            finding.message
        );
    }
    if p.catalog.findings.is_empty() {
        println!(
            "Checked {} reachable modules and {} explicit route collections.",
            p.files.len(),
            p.catalog.collections.len()
        );
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "{} Joinbud diagnostic(s)",
            p.catalog.findings.len()
        )))
    }
}

/// `joinbud routes inspect [--json]`: the statically analyzed route graph of this package.
/// Eligibility: `shared` entries render on the server and client; `client` entries require a
/// client-only decision, so initial SSR reports a configuration error unless a fallback exists.
pub(crate) fn inspect(json_output: bool) -> io::Result<()> {
    let cwd = std::env::current_dir()?;
    let root = cwd
        .ancestors()
        .find(|p| p.join("package.json").is_file())
        .ok_or_else(|| io::Error::other("run inspect inside the application package"))?;
    let p = route_project::load(
        root,
        None,
        &Default::default(),
        &mut Cache::default(),
        &|| false,
    )?;
    let rel = |f: &Path| f.strip_prefix(root).unwrap_or(f).display().to_string();
    let collections: Vec<_> = p
        .catalog
        .collections
        .iter()
        .filter(|c| !c.routes.is_empty())
        .map(|c| {
            json!({"file":rel(&c.file),"closed":c.closed,"routes":c.routes.iter().map(|r|json!({
                "id":r.id.value,"path":r.path,"outlet":r.outlet,"owner":r.owner,
                "lazyAncestors":r.lazy_ancestors,"lazyComponent":r.lazy_component,
                "eligibility":if r.entry_environment=="client" {"client"} else {"shared"},
                "policies":r.policies,"query":r.query,"file":rel(&r.file)
            })).collect::<Vec<_>>()})
        })
        .collect();
    let files = if root.join("joinbud.routes.json").is_file() {
        joinbud_compiler::generate::file_routes(root)?
    } else {
        Vec::new()
    };
    if json_output {
        let files: Vec<_> = files
            .iter()
            .map(|f| json!({"id":f.id,"path":f.path,"outlet":f.outlet}))
            .collect();
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({"collections":collections,"fileRoutes":files}))?
        );
        return Ok(());
    }
    for c in &p.catalog.collections {
        if c.routes.is_empty() {
            continue;
        }
        let open = if c.closed {
            ""
        } else {
            " (dynamic parts not enumerated)"
        };
        println!("{}{open}", rel(&c.file));
        for r in &c.routes {
            let lazy = match (r.lazy_ancestors.is_empty(), r.lazy_component) {
                (false, _) => format!(" lazy via {}", r.lazy_ancestors.join(" > ")),
                (true, true) => " lazy component".into(),
                _ => String::new(),
            };
            let owner = r.owner.as_deref().unwrap_or("root");
            let lane = if r.entry_environment == "client" {
                "client-only"
            } else {
                "shared"
            };
            let policies = if r.policies.is_empty() {
                String::new()
            } else {
                format!(" [{}]", r.policies.join(", "))
            };
            println!(
                "  {:<28} {:<32} outlet {}@{owner} {lane}{lazy}{policies}",
                r.id.value, r.path, r.outlet
            );
        }
    }
    if !files.is_empty() {
        println!("file-authored routes");
        for f in &files {
            println!("  {:<28} {:<32} outlet {}", f.id, f.path, f.outlet);
        }
    }
    Ok(())
}
