//! Route facts from explicit, import-resolved Joinbud calls. Unknown authoring expressions
//! leave a collection open for additional IDs and never prove an unknown-target error.
use super::properties;
use oxc_allocator::Allocator;
use oxc_ast::ast::*;
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Source;
use oxc_semantic::{Scoping, SemanticBuilder, SymbolId};
use oxc_span::SourceType;
use std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
};

/// An occurrence of a literal in the authored UTF-8 document, excluding its quotes.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Literal {
    /// Value of the string literal after JavaScript decoding.
    pub value: String,
    /// Inclusive first byte inside the string delimiters.
    pub start: usize,
    /// Exclusive end offset before the closing delimiter.
    pub end: usize,
}
/// Properties known for a declaration inside its statically connected route collection.
#[derive(Clone, Debug)]
pub struct Route {
    /// Physical module containing the declaration, including imported lazy children.
    pub file: PathBuf,
    /// Whether this declaration is a top-level mount in this collection.
    pub root: bool,
    /// ID of the declaration owning this outlet, or None for a root outlet.
    pub owner: Option<String>,
    /// Authored stable route ID and its source location.
    pub id: Literal,
    /// Effective pattern including inline parent paths.
    pub path: String,
    /// Path exactly as authored on this declaration.
    pub pattern: String,
    /// Parent-owned outlet, defaulting to primary.
    pub outlet: String,
    /// Query keys declared here or inherited from inline parents.
    pub query: Vec<String>,
    /// Lazy owner IDs to load in order for a cold link to this declaration.
    pub lazy_ancestors: Vec<String>,
    /// Source documentation attached to the authored route object.
    pub docs: Option<String>,
    /// Literal `entryEnvironment`: `client` marks a client-only entry decision; `shared` otherwise.
    pub entry_environment: String,
    /// Whether the component is a `loadComponent` lazy boundary.
    pub lazy_component: bool,
    /// Policy fields declared on this route (`canMatch`, `canActivate`, `resolve`, ...).
    pub policies: Vec<String>,
}
/// Resolved location of an authored route or recognized use.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Site {
    /// Absolute source module path.
    pub file: PathBuf,
    /// Exact source position and decoded value.
    pub literal: Literal,
    /// Whether the site declares the target.
    pub declaration: bool,
}
/// Framework finding from the static analysis shared by CLI and editor.
#[derive(Clone, Debug)]
pub struct Finding {
    /// Stable framework diagnostic code.
    pub code: &'static str,
    /// Explanation of a proven conflict.
    pub message: String,
    /// Location of the conflicting declaration or use.
    pub site: Site,
}
/// A statically recognized parent selector passed to the matcher's outlet URL builder.
#[derive(Clone, Debug)]
pub enum OutletOwner {
    /// The application-level outlet namespace.
    Root,
    /// The selected declaration's child outlets.
    Route(String),
    /// The selected declaration's child outlets, falling back to root when unmatched.
    RouteOrRoot(String),
}
impl OutletOwner {
    /// Whether a route is mounted beneath a possible parent of this outlet operation.
    #[must_use]
    pub fn includes(&self, owner: Option<&str>) -> bool {
        match self {
            Self::Root => owner.is_none(),
            Self::Route(id) => owner == Some(id.as_str()),
            Self::RouteOrRoot(id) => owner.is_none() || owner == Some(id.as_str()),
        }
    }
}
/// One resolved collection and the references proven to use its matcher.
#[derive(Clone, Debug, Default)]
pub struct Collection {
    /// Path of the file containing this definition.
    pub file: PathBuf,
    /// Literal declarations in authoring order.
    pub routes: Vec<Route>,
    /// Whether all declared routes in this collection were statically enumerated.
    pub closed: bool,
    /// Reference sites resolved to this collection via matcher identity.
    pub uses: Vec<Site>,
    /// Native matcher outlet uses with a proven owner in this collection.
    pub outlet_uses: Vec<(Site, OutletOwner)>,
    /// Source modules contributing declarations, including empty or dynamic groups.
    pub declaration_files: std::collections::BTreeSet<PathBuf>,
    /// Export names that denote this exact route collection in its authoring module.
    pub exports: Vec<String>,
    child_groups: Vec<ChildGroup>,
}
#[derive(Clone, Debug)]
struct ChildGroup {
    owner: String,
    path: String,
    query: Vec<String>,
    lazy_owner: Option<String>,
    target: Binding,
}
/// Shared route catalog and findings for a single reachable package graph.
#[derive(Debug, Default)]
pub struct Catalog {
    /// Independent routers remain separate even when their IDs have identical spelling.
    pub collections: Vec<Collection>,
    /// Findings with the same codes in the compiler and the language server.
    pub findings: Vec<Finding>,
    /// Literal occurrences used to avoid unsafe refactors when an ID appears outside recognized calls.
    pub literals: BTreeMap<PathBuf, Vec<Literal>>,
    /// Whether dynamic navigation or incomplete source prevents a closed-world ID refactor.
    pub uncertain_uses: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
enum Binding {
    Local(SymbolId),
    Import(String, String),
}
#[derive(Clone, Copy)]
enum Receiver {
    Matcher,
    Navigation,
    Plan,
}
#[derive(Clone)]
struct OutletUse {
    matcher: Binding,
    plan: Binding,
    owner: OutletOwner,
    name: Literal,
}
#[derive(Clone, Default)]
pub(crate) struct Module {
    imports: HashMap<SymbolId, (String, String)>,
    exports: HashMap<String, SymbolId>,
    collections: HashMap<SymbolId, Collection>,
    unbound: Vec<Collection>,
    matchers: HashMap<SymbolId, Binding>,
    navigations: HashMap<SymbolId, Binding>,
    plans: HashMap<SymbolId, Binding>,
    references: Vec<(Receiver, Binding, Literal)>,
    outlets: Vec<OutletUse>,
    framework_findings: Vec<Finding>,
    pub(crate) relative: Vec<String>,
    literals: Vec<Literal>,
    uncertain_uses: bool,
}
fn literal(s: &StringLiteral<'_>) -> Option<Literal> {
    Some(Literal {
        value: s.value.as_str()?.to_owned(),
        start: s.span.start as usize + 1,
        end: s.span.end as usize - 1,
    })
}
fn field_literal(fields: &BTreeMap<String, &Expression<'_>>, name: &str) -> Option<Literal> {
    match fields.get(name)?.get_inner_expression() {
        Expression::StringLiteral(s) => literal(s),
        _ => None,
    }
}

fn declarations(
    array: &ArrayExpression<'_>,
    parent: &str,
    inherited: &[String],
    owner: Option<&str>,
    collector: &Collector<'_, '_>,
    out: &mut Collection,
) {
    for item in &array.elements {
        let Some(Expression::ObjectExpression(obj)) =
            item.as_expression().map(Expression::get_inner_expression)
        else {
            out.closed = false;
            continue;
        };
        let Some(fields) = properties(obj) else {
            out.closed = false;
            continue;
        };
        let (Some(id), Some(pattern)) =
            (field_literal(&fields, "id"), field_literal(&fields, "path"))
        else {
            out.closed = false;
            continue;
        };
        let path = [parent.trim_end_matches('/'), pattern.value.as_str()]
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join("/");
        let mut query = inherited.to_vec();
        if let Some(Expression::ObjectExpression(o)) =
            fields.get("query").map(|v| v.get_inner_expression())
            && let Some(keys) = properties(o)
        {
            query.extend(keys.into_keys());
            query.sort();
            query.dedup();
        }
        let docs = collector.source[..obj.span.start as usize]
            .trim_end()
            .strip_suffix("*/")
            // Look only as far back as this comment's opener. Searching the whole file for
            // the last doc comment made a module of plain-commented routes quadratic.
            .and_then(|s| s.rfind("/*").map(|at| &s[at..]))
            .and_then(|s| s.strip_prefix("/**"))
            .map(str::trim)
            .filter(|s| !s.contains("*/"))
            .map(|s| {
                s.lines()
                    .map(|l| l.trim().trim_start_matches('*').trim())
                    .collect::<Vec<_>>()
                    .join(" ")
            });
        out.routes.push(Route {
            file: collector.file.into(),
            root: owner.is_none(),
            owner: owner.map(str::to_owned),
            id: id.clone(),
            lazy_ancestors: Vec::new(),
            path: format!("/{path}"),
            pattern: pattern.value.clone(),
            outlet: field_literal(&fields, "outlet").map_or_else(|| "primary".into(), |v| v.value),
            query: query.clone(),
            docs,
            entry_environment: field_literal(&fields, "entryEnvironment")
                .map_or_else(|| "shared".into(), |v| v.value),
            lazy_component: fields.contains_key("loadComponent"),
            policies: [
                "canMatch",
                "canActivate",
                "canActivateChild",
                "canDeactivate",
                "resolve",
            ]
            .iter()
            .filter(|k| fields.contains_key(**k))
            .map(|k| (*k).to_owned())
            .collect(),
        });
        if let Some(load) = fields.get("loadChildren") {
            if let Some(target) = collector.lazy_binding(load) {
                out.child_groups.push(ChildGroup {
                    owner: id.value.clone(),
                    path: path.clone(),
                    query: query.clone(),
                    lazy_owner: Some(id.value.clone()),
                    target,
                });
            } else {
                out.closed = false;
            }
        }
        if let Some(children) = fields.get("children") {
            match children.get_inner_expression() {
                Expression::ArrayExpression(arr) => {
                    declarations(arr, &path, &query, Some(&id.value), collector, out)
                }
                value => {
                    if let Some(target) = collector.binding(value) {
                        out.child_groups.push(ChildGroup {
                            owner: id.value.clone(),
                            path: path.clone(),
                            query: query.clone(),
                            lazy_owner: None,
                            target,
                        });
                    } else {
                        out.closed = false;
                    }
                }
            }
        }
    }
}

struct Collector<'a, 's> {
    scoping: &'s Scoping,
    source: &'a str,
    file: &'s Path,
    module: Module,
    calls: HashMap<u32, SymbolId>,
}
impl Collector<'_, '_> {
    fn symbol(&self, id: &IdentifierReference<'_>) -> Option<SymbolId> {
        self.scoping
            .get_reference(id.reference_id.get()?)
            .symbol_id()
    }
    fn binding(&self, e: &Expression<'_>) -> Option<Binding> {
        let Expression::Identifier(id) = e.get_inner_expression() else {
            return None;
        };
        let sym = self.symbol(id)?;
        Some(match self.module.imports.get(&sym) {
            Some((m, n)) => Binding::Import(m.clone(), n.clone()),
            None => Binding::Local(sym),
        })
    }
    fn lazy_binding(&self, value: &Expression<'_>) -> Option<Binding> {
        let Expression::ArrowFunctionExpression(load) = value.get_inner_expression() else {
            return None;
        };
        let body = load.get_expression()?.get_inner_expression();
        if let Some(b) = self.binding(body) {
            return Some(b);
        }
        // Follow only literal dynamic imports with a statically selected module export.
        let (import, export) = match body {
            Expression::StaticMemberExpression(m) => {
                let Expression::AwaitExpression(a) = m.object.get_inner_expression() else {
                    return None;
                };
                (&a.argument, m.property.name.as_str())
            }
            Expression::CallExpression(c) => {
                let Expression::StaticMemberExpression(then) = c.callee.get_inner_expression()
                else {
                    return None;
                };
                if then.property.name != "then" {
                    return None;
                }
                let Expression::ArrowFunctionExpression(cb) =
                    c.arguments.first()?.as_expression()?.get_inner_expression()
                else {
                    return None;
                };
                let Expression::StaticMemberExpression(m) =
                    cb.get_expression()?.get_inner_expression()
                else {
                    return None;
                };
                let Expression::Identifier(id) = m.object.get_inner_expression() else {
                    return None;
                };
                let BindingPattern::BindingIdentifier(arg) = &cb.params.items.first()?.pattern
                else {
                    return None;
                };
                if self.symbol(id) != arg.symbol_id.get() {
                    return None;
                }
                (&then.object, m.property.name.as_str())
            }
            _ => return None,
        };
        let Expression::ImportExpression(imp) = import.get_inner_expression() else {
            return None;
        };
        let Expression::StringLiteral(src) = imp.source.get_inner_expression() else {
            return None;
        };
        Some(Binding::Import(src.value.as_str()?.into(), export.into()))
    }
    fn outlet_owner(&self, e: &Expression<'_>, plan: &Binding) -> Option<OutletOwner> {
        match e.get_inner_expression() {
            Expression::NullLiteral(_) => Some(OutletOwner::Root),
            Expression::LogicalExpression(b)
                if b.operator == LogicalOperator::Coalesce
                    && matches!(b.right.get_inner_expression(), Expression::NullLiteral(_)) =>
            {
                match self.outlet_owner(&b.left, plan)? {
                    OutletOwner::Route(id) => Some(OutletOwner::RouteOrRoot(id)),
                    _ => None,
                }
            }
            Expression::CallExpression(c) => {
                let Expression::StaticMemberExpression(m) = c.callee.get_inner_expression() else {
                    return None;
                };
                if m.property.name != "get" || self.binding(&m.object).as_ref() != Some(plan) {
                    return None;
                }
                let Expression::StringLiteral(s) =
                    c.arguments.first()?.as_expression()?.get_inner_expression()
                else {
                    return None;
                };
                Some(OutletOwner::Route(s.value.as_str()?.into()))
            }
            _ => None,
        }
    }
    fn api(&self, e: &Expression<'_>, name: &str) -> bool {
        let binding = match e.get_inner_expression() {
            Expression::StaticMemberExpression(m) if m.property.name == name => {
                self.binding(&m.object).map(|b| (b, "*"))
            }
            _ => self.binding(e).map(|b| (b, name)),
        };
        matches!(binding,Some((Binding::Import(m,n), expected)) if m=="@joinbud/router" && n==expected)
    }
}

impl<'a> Visit<'a> for Collector<'a, '_> {
    fn visit_string_literal(&mut self, s: &StringLiteral<'a>) {
        if let Some(value) = literal(s) {
            self.module.literals.push(value);
        }
    }
    fn visit_variable_declaration(&mut self, v: &VariableDeclaration<'a>) {
        if v.kind == VariableDeclarationKind::Const {
            for d in &v.declarations {
                let BindingPattern::BindingIdentifier(i) = &d.id else {
                    continue;
                };
                let (Some(sym), Some(init)) = (i.symbol_id.get(), d.init.as_ref()) else {
                    continue;
                };
                match init.get_inner_expression() {
                    Expression::CallExpression(call) if self.api(&call.callee, "defineRoutes") => {
                        self.calls.insert(call.span.start, sym);
                    }
                    Expression::CallExpression(call) => {
                        let Some(first) = call
                            .arguments
                            .first()
                            .and_then(Argument::as_expression)
                            .and_then(|e| self.binding(e))
                        else {
                            continue;
                        };
                        if self.api(&call.callee, "createRouteMatcher") {
                            self.module.matchers.insert(sym, first);
                        } else if self.api(&call.callee, "createNavigation") {
                            self.module.navigations.insert(sym, first);
                        }
                    }
                    Expression::AwaitExpression(a) => {
                        if let Expression::CallExpression(c) = a.argument.get_inner_expression()
                            && let Expression::StaticMemberExpression(m) =
                                c.callee.get_inner_expression()
                            && m.property.name == "recognize"
                            && let Some(matcher) = self.binding(&m.object)
                        {
                            self.module.plans.insert(sym, matcher);
                        }
                    }
                    _ => {}
                }
            }
        }
        walk::walk_variable_declaration(self, v)
    }
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if self.api(&call.callee, "defineRoutes") {
            let mut set = Collection {
                file: self.file.to_owned(),
                ..Default::default()
            };
            if let Some(Expression::ArrayExpression(a)) = call
                .arguments
                .first()
                .and_then(Argument::as_expression)
                .map(Expression::get_inner_expression)
            {
                set.closed = true;
                declarations(a, "", &[], None, self, &mut set);
            }
            if let Some(sym) = self.calls.get(&call.span.start) {
                self.module.collections.insert(*sym, set);
            } else {
                self.module.unbound.push(set);
            }
        } else if let Expression::StaticMemberExpression(m) = call.callee.get_inner_expression()
            && let Some(receiver) = self.binding(&m.object)
            && let Some(arg) = call.arguments.first().and_then(Argument::as_expression)
        {
            match (m.property.name.as_str(), arg.get_inner_expression()) {
                (method @ ("href" | "navigate"), Expression::ObjectExpression(o)) => {
                    if let Some(id) =
                        properties(o).and_then(|fields| field_literal(&fields, "routeId"))
                    {
                        let receiver_kind = if method == "href" {
                            Receiver::Matcher
                        } else {
                            Receiver::Navigation
                        };
                        self.module.references.push((receiver_kind, receiver, id));
                    }
                }
                ("get", Expression::StringLiteral(s)) => {
                    if let Some(id) = literal(s) {
                        self.module.references.push((Receiver::Plan, receiver, id));
                    }
                }
                ("outletHref", _) => {
                    let get_arg = |i: usize| {
                        call.arguments
                            .get(i)
                            .and_then(Argument::as_expression)
                            .map(Expression::get_inner_expression)
                    };
                    if let Some(plan) = self.binding(arg)
                        && let Some(owner) = get_arg(1).and_then(|e| self.outlet_owner(e, &plan))
                        && let Some(Expression::StringLiteral(s)) = get_arg(2)
                        && let Some(name) = literal(s)
                    {
                        self.module.outlets.push(OutletUse {
                            matcher: receiver,
                            plan,
                            owner,
                            name,
                        });
                    }
                }
                _ => {}
            }
        }
        if let Expression::StaticMemberExpression(m) = call.callee.get_inner_expression()
            && matches!(m.property.name.as_str(), "href" | "navigate" | "get")
            && !call
                .arguments
                .first()
                .and_then(Argument::as_expression)
                .is_some_and(|a| match a.get_inner_expression() {
                    Expression::StringLiteral(_) => true,
                    Expression::ObjectExpression(o) => properties(o)
                        .and_then(|f| field_literal(&f, "routeId"))
                        .is_some(),
                    _ => false,
                })
        {
            self.module.uncertain_uses = true;
        }
        walk::walk_call_expression(self, call)
    }
    fn visit_import_expression(&mut self, e: &ImportExpression<'a>) {
        if let Expression::StringLiteral(s) = e.source.get_inner_expression()
            && let Some(name) = s.value.as_str()
            && name.starts_with('.')
        {
            self.module.relative.push(name.to_owned());
        }
        walk::walk_import_expression(self, e)
    }
}

pub(crate) fn inspect(file: &Path, source: &str) -> Module {
    let checked = crate::checkable(file, source);
    let source: &str = &checked;
    let alloc = Allocator::default();
    let parsed = Source::from_str(
        crate::bounded(source),
        SourceType::from_path(file).unwrap_or_else(|_| SourceType::tsx()),
        &alloc,
    )
    .parse();
    if !parsed.diagnostics.is_empty() {
        return Module {
            uncertain_uses: true,
            ..Module::default()
        };
    }
    let program = &parsed.program;
    let semantic = SemanticBuilder::new_compiler().build(program).semantic;
    let mut module = Module {
        framework_findings: crate::transform::diagnostics(file, program, semantic.scoping())
            .into_iter()
            .map(|p| Finding {
                code: p.code,
                message: p.message,
                site: Site {
                    file: file.into(),
                    literal: Literal {
                        value: String::new(),
                        start: p.span.start as usize,
                        end: p.span.end as usize,
                    },
                    declaration: false,
                },
            })
            .collect(),
        ..Module::default()
    };
    // Gather imports up front: ES modules bind imported names independently of their statement order.
    for s in &program.body {
        match s {
            Statement::ImportDeclaration(i) => {
                let Some(name) = i.source.value.as_str() else {
                    continue;
                };
                if name.starts_with('.') && !i.import_kind.is_type() {
                    module.relative.push(name.to_owned());
                }
                if i.import_kind.is_type() {
                    continue;
                }
                for spec in i.specifiers.iter().flatten() {
                    let (local, export) = match spec {
                        ImportDeclarationSpecifier::ImportSpecifier(s)
                            if !s.import_kind.is_type() =>
                        {
                            (&s.local, s.imported.name().to_string())
                        }
                        ImportDeclarationSpecifier::ImportNamespaceSpecifier(s) => {
                            (&s.local, "*".into())
                        }
                        _ => continue,
                    };
                    if let Some(sym) = local.symbol_id.get() {
                        module.imports.insert(sym, (name.into(), export));
                    }
                }
            }
            Statement::ExportDeclaration(e) => {
                if let Declaration::VariableDeclaration(v) = &e.declaration {
                    for d in &v.declarations {
                        if let BindingPattern::BindingIdentifier(i) = &d.id
                            && let Some(sym) = i.symbol_id.get()
                        {
                            module.exports.insert(i.name.to_string(), sym);
                        }
                    }
                }
            }
            Statement::ExportFromDeclaration(e) => {
                if let Some(n) = e.source.value.as_str()
                    && n.starts_with('.')
                {
                    module.relative.push(n.into());
                }
            }
            _ => {}
        }
    }
    let mut c = Collector {
        source,
        file,
        scoping: semantic.scoping(),
        module,
        calls: HashMap::new(),
    };
    c.visit_program(program);
    c.module
}

fn resolve<'a>(
    file: &'a Path,
    b: &Binding,
    modules: &'a BTreeMap<PathBuf, Module>,
) -> Option<(&'a Path, SymbolId)> {
    match b {
        Binding::Local(s) => Some((file, *s)),
        Binding::Import(m, n) => {
            let path = super::route_project::resolve_module(file, m, |p| modules.contains_key(p))?;
            let (path, module) = modules.get_key_value(&path)?;
            Some((path, *module.exports.get(n)?))
        }
    }
}

fn expand(
    set: &Collection,
    modules: &BTreeMap<PathBuf, Module>,
    stack: &mut Vec<(PathBuf, SymbolId)>,
    budget: &mut usize,
) -> Collection {
    let mut out = set.clone();
    out.declaration_files.insert(set.file.clone());
    for binding in &set.child_groups {
        let (prefix, keys, child) = (&binding.path, &binding.query, &binding.target);
        let Some((file, symbol)) = resolve(&set.file, child, modules) else {
            out.closed = false;
            continue;
        };
        let key = (file.to_owned(), symbol);
        let Some(group) = modules[file].collections.get(&symbol) else {
            out.closed = false;
            continue;
        };
        if stack.len() >= 64 || stack.contains(&key) || *budget < group.routes.len().max(1) {
            out.closed = false;
            continue;
        }
        *budget -= group.routes.len().max(1);
        stack.push(key);
        let child = expand(group, modules, stack, budget);
        stack.pop();
        out.closed &= child.closed;
        out.declaration_files.extend(child.declaration_files);
        for mut r in child.routes {
            if r.root {
                r.owner = Some(binding.owner.clone());
                r.root = false;
            }
            if let Some(owner) = &binding.lazy_owner {
                r.lazy_ancestors.insert(0, owner.clone());
            }
            r.path = format!(
                "/{}",
                [prefix.trim_matches('/'), r.path.trim_matches('/')]
                    .into_iter()
                    .filter(|x| !x.is_empty())
                    .collect::<Vec<_>>()
                    .join("/")
            );
            r.query.extend(keys.iter().cloned());
            r.query.sort();
            r.query.dedup();
            out.routes.push(r);
        }
    }
    out.child_groups.clear();
    out
}
pub(crate) fn index(modules: BTreeMap<PathBuf, Module>) -> Catalog {
    let mut uses: HashMap<(PathBuf, SymbolId), Vec<Site>> = HashMap::new();
    let mut outlets: HashMap<_, Vec<_>> = HashMap::new();
    let matcher_id = |file: &Path,
                      receiver: &Binding,
                      kind: Receiver|
     -> Option<(PathBuf, SymbolId)> {
        let (file, sym) = resolve(file, receiver, &modules)?;
        let matcher = match kind {
            Receiver::Matcher => (file, sym),
            Receiver::Navigation => resolve(file, modules[file].navigations.get(&sym)?, &modules)?,
            Receiver::Plan => resolve(file, modules[file].plans.get(&sym)?, &modules)?,
        };
        Some((matcher.0.into(), matcher.1))
    };
    let collection = |matcher: &(PathBuf, SymbolId)| {
        let (file, sym) = matcher;
        let (origin, group) = resolve(file, modules[file].matchers.get(sym)?, &modules)?;
        Some((origin.to_owned(), group))
    };
    for (file, module) in &modules {
        let site = |literal: &Literal| Site {
            file: file.clone(),
            literal: literal.clone(),
            declaration: false,
        };
        for (kind, receiver, literal) in &module.references {
            if let Some(key) = matcher_id(file, receiver, *kind).and_then(|m| collection(&m)) {
                uses.entry(key).or_default().push(site(literal));
            }
        }
        for outlet in &module.outlets {
            let matcher = matcher_id(file, &outlet.matcher, Receiver::Matcher);
            if matcher == matcher_id(file, &outlet.plan, Receiver::Plan)
                && let Some(key) = matcher.and_then(|m| collection(&m))
            {
                outlets
                    .entry(key)
                    .or_default()
                    .push((site(&outlet.name), outlet.owner.clone()));
            }
        }
    }
    let mut result = Catalog::default();
    for (file, module) in &modules {
        result.uncertain_uses |= module.uncertain_uses;
        result
            .findings
            .extend(module.framework_findings.iter().cloned());
        result
            .literals
            .insert(file.clone(), module.literals.clone());
        let mut sets: Vec<_> = module
            .collections
            .iter()
            .map(|(key, c)| {
                let mut c = expand(c, &modules, &mut vec![(file.clone(), *key)], &mut 8192);
                c.exports = module
                    .exports
                    .iter()
                    .filter(|(_, s)| *s == key)
                    .map(|(name, _)| name.clone())
                    .collect();
                c.exports.sort();
                c.outlet_uses = outlets.remove(&(file.clone(), *key)).unwrap_or_default();
                c.uses = uses.remove(&(file.clone(), *key)).unwrap_or_default();
                c
            })
            .collect();
        sets.extend(
            module
                .unbound
                .iter()
                .map(|c| expand(c, &modules, &mut Vec::new(), &mut 8192)),
        );
        sets.sort_by_key(|c| c.routes.first().map(|r| r.id.start));
        for set in sets {
            let mut ids = HashMap::new();
            for route in &set.routes {
                if ids.insert(route.id.value.clone(), route.id.start).is_some() {
                    result.findings.push(Finding {
                        code: "JB-ROUTE-001",
                        message: format!(
                            "Duplicate route ID '{}' in this route collection.",
                            route.id.value
                        ),
                        site: Site {
                            file: route.file.clone(),
                            literal: route.id.clone(),
                            declaration: true,
                        },
                    });
                }
            }
            if set.closed {
                for site in &set.uses {
                    if !ids.contains_key(&site.literal.value) {
                        result.findings.push(Finding {
                            code: "JB-ROUTE-002",
                            message: format!(
                                "No route named '{}' in the bound route collection.",
                                site.literal.value
                            ),
                            site: site.clone(),
                        });
                    }
                }
            }
            result.collections.push(set);
        }
    }
    result.findings.sort_by(|a, b| {
        (&a.site.file, a.site.literal.start, a.code).cmp(&(
            &b.site.file,
            b.site.literal.start,
            b.code,
        ))
    });
    result
        .findings
        .dedup_by(|a, b| a.site == b.site && a.code == b.code);
    result
}

/// Read a file-convention metadata object without executing its module.
/// Optional `id` must be a static literal. The file convention owns its structural properties.
///
/// # Errors
/// Returns an explanation when syntax, structural ownership or the exported shape cannot be verified.
pub fn companion_id(file: &Path, source: &str) -> Result<Option<String>, String> {
    let checked = crate::checkable(file, source);
    let source: &str = &checked;
    let alloc = Allocator::default();
    let parsed = Source::from_str(
        crate::bounded(source),
        SourceType::from_path(file).map_err(|e| e.to_string())?,
        &alloc,
    )
    .parse();
    if !parsed.diagnostics.is_empty() {
        return Err("invalid route metadata syntax".into());
    }
    for stmt in &parsed.program.body {
        if let Statement::ExportDeclaration(e) = stmt
            && let Declaration::VariableDeclaration(decl) = &e.declaration
        {
            for binding in &decl.declarations {
                if let BindingPattern::BindingIdentifier(id) = &binding.id
                    && id.name == "route"
                {
                    let Some(Expression::ObjectExpression(obj)) =
                        binding.init.as_ref().map(Expression::get_inner_expression)
                    else {
                        return Err("export const route must be a static object".into());
                    };
                    let fields = properties(obj).ok_or(
                        "computed keys and spreads cannot establish route metadata ownership",
                    )?;
                    if [
                        "path",
                        "outlet",
                        "children",
                        "loadChildren",
                        "loadComponent",
                        "component",
                        "__proto__",
                    ]
                    .iter()
                    .any(|k| fields.contains_key(*k))
                    {
                        return Err(
                            "route metadata conflicts with a file-owned structural field".into(),
                        );
                    }
                    if fields.contains_key("id") {
                        return field_literal(&fields, "id")
                            .filter(|l| !l.value.is_empty())
                            .map(|l| Some(l.value))
                            .ok_or("route id must be a nonempty string literal".into());
                    }
                    return Ok(None);
                }
            }
        }
    }
    Err("route.ts must export const route = { ... }".into())
}

/// Check that a convention page or layout has a parseable default export.
/// # Errors
/// Fails when the module is invalid or a component loader cannot obtain its default export.
pub fn check_page(file: &Path, source: &str) -> Result<(), String> {
    let checked = crate::checkable(file, source);
    let source: &str = &checked;
    let alloc = Allocator::default();
    let parsed = Source::from_str(
        crate::bounded(source),
        SourceType::from_path(file).map_err(|e| e.to_string())?,
        &alloc,
    )
    .parse();
    if !parsed.diagnostics.is_empty()
        || !parsed
            .program
            .body
            .iter()
            .any(|s| matches!(s, Statement::ExportDefaultDeclaration(_)))
    {
        return Err(format!(
            "{} requires a valid default component export",
            file.display()
        ));
    }
    Ok(())
}
