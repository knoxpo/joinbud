//! JB-DI-005: an explicit service or token that the application injects (`inject`, `useInject`,
//! `injector.get`) but never provides.
//!
//! A whole-project fact, so it is computed over the same graph `joinbud check` and the editor
//! load. Keys are the project's own `token()`, `service()` and `@injectable` factories (through
//! `serviceOf`), followed across relative imports and re-exports. A key counts as provided when
//! any `providers` list, `providers={...}` attribute or `withProviders(...)` names it.
//!
//! The check only reports what it can prove. A root service is never reported, and if any
//! provider list cannot be read statically (a call, a computed `provide`), it reports nothing.
//!
//! JB-DI-006: services whose factories inject each other on every call, so resolving any of
//! them always throws `Injection cycle`. Only injections a factory reaches unconditionally
//! count (not inside a nested function, branch, loop, `try` or after an early exit), and a
//! cycle is dropped when any member is registered with `provide:` anywhere, because that
//! registration can replace its factory.
use crate::route_project::resolve_module;
use oxc_allocator::Allocator;
use oxc_ast::ast::*;
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Source;
use oxc_semantic::{Scoping, SemanticBuilder};
use oxc_span::{GetSpan, SourceType, Span};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

/// One JB-DI-005 finding.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NeverProvided {
    /// Module containing the `inject` or `useInject` call.
    pub file: PathBuf,
    /// The injected key expression, in UTF-8 bytes of the authored text.
    pub span: Span,
    /// The rule code, `JB-DI-005`.
    pub code: &'static str,
    /// What is wrong and how to fix it.
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Policy {
    Root,
    Explicit,
    Unknown,
}

/// A top-level name in one module, or `serviceOf(name)`.
#[derive(Clone, Debug)]
enum Ref {
    Name(String),
    ServiceOf(String),
}

#[derive(Clone, Debug)]
enum Item {
    Key(Ref),
    /// An array of providers by name, spread or passed whole.
    List(String),
    Unknown,
}

#[derive(Clone, Debug)]
enum Decl {
    Token,
    Service(Policy),
    ServiceOf(String),
    Factory(Policy),
    Array(Vec<Item>),
}

#[derive(Clone, Debug)]
enum Export {
    Local(String),
    From(String, String),
}

#[derive(Clone, Debug, Default)]
struct Facts {
    /// Local name → (module specifier, imported name).
    imports: HashMap<String, (String, String)>,
    exports: HashMap<String, Export>,
    decls: HashMap<String, Decl>,
    provided: Vec<Item>,
    uses: Vec<(Span, Ref)>,
    /// Keys named by `provide:` anywhere: a registration that can replace a factory.
    replaced: Vec<Ref>,
    /// Top-level factory name → the keys it injects on every call, with each call's span.
    injects: HashMap<String, Vec<(Span, Ref)>>,
}

/// Facts per module, reused while its text is the same `Arc`.
type Cached = BTreeMap<PathBuf, (Arc<str>, Arc<Facts>)>;
static CACHE: Mutex<Cached> = Mutex::new(BTreeMap::new());

fn facts(path: &Path, text: &Arc<str>) -> Arc<Facts> {
    if let Some((cached, f)) = CACHE.lock().unwrap().get(path)
        && Arc::ptr_eq(cached, text)
    {
        return f.clone();
    }
    let f = Arc::new(inspect(path, text));
    CACHE
        .lock()
        .unwrap()
        .insert(path.to_owned(), (text.clone(), f.clone()));
    f
}

fn inspect(path: &Path, text: &str) -> Facts {
    let checked = crate::checkable(path, text);
    let alloc = Allocator::default();
    let kind = SourceType::from_path(path).unwrap_or_else(|_| SourceType::tsx());
    let parsed = Source::from_str(crate::bounded(&checked), kind, &alloc).parse();
    if !parsed.diagnostics.is_empty() {
        // An unparsable module may provide anything; the caller treats this as unknown.
        return Facts {
            provided: vec![Item::Unknown],
            ..Facts::default()
        };
    }
    let program = &parsed.program;
    let semantic = SemanticBuilder::new().build(program).semantic;
    let mut out = Facts::default();
    for stmt in &program.body {
        if let Statement::ImportDeclaration(import) = stmt {
            for spec in import.specifiers.iter().flatten() {
                let imported = match spec {
                    ImportDeclarationSpecifier::ImportSpecifier(s) => s.imported.name().to_string(),
                    ImportDeclarationSpecifier::ImportDefaultSpecifier(_) => "default".into(),
                    ImportDeclarationSpecifier::ImportNamespaceSpecifier(_) => "*".into(),
                };
                out.imports.insert(
                    spec.local().name.to_string(),
                    (
                        import.source.value.as_str().unwrap_or_default().to_string(),
                        imported,
                    ),
                );
            }
        }
    }
    let mut v = Collector {
        scope: semantic.scoping(),
        out: &mut out,
    };
    for stmt in &program.body {
        v.top_level(stmt);
    }
    v.visit_program(program);
    out
}

fn named(key: &PropertyKey<'_>, name: &str) -> bool {
    matches!(key, PropertyKey::StaticIdentifier(k) if k.name == name)
}

struct Collector<'s> {
    scope: &'s Scoping,
    out: &'s mut Facts,
}

impl Collector<'_> {
    /// The `@joinbud/*` export an identifier is bound to by a top-level import.
    fn api(&self, expr: &Expression<'_>) -> Option<(&str, &str)> {
        let Expression::Identifier(id) = expr.get_inner_expression() else {
            return None;
        };
        let (module, name) = self.out.imports.get(id.name.as_str())?;
        module
            .starts_with("@joinbud/")
            .then_some((module.as_str(), name.as_str()))
    }
    fn is(&self, expr: &Expression<'_>, module: &str, name: &str) -> bool {
        self.api(expr) == Some((module, name))
    }
    /// A reference to a top-level binding of this module, by name.
    fn top(&self, expr: &Expression<'_>) -> Option<String> {
        let Expression::Identifier(id) = expr.get_inner_expression() else {
            return None;
        };
        let symbol = self
            .scope
            .get_reference(id.reference_id.get()?)
            .symbol_id()?;
        (self.scope.symbol_scope_id(symbol) == self.scope.root_scope_id())
            .then(|| id.name.to_string())
    }
    fn key(&self, expr: &Expression<'_>) -> Option<Ref> {
        if let Expression::CallExpression(call) = expr.get_inner_expression()
            && self.is(&call.callee, "@joinbud/di", "serviceOf")
        {
            return call
                .arguments
                .first()
                .and_then(Argument::as_expression)
                .and_then(|a| self.top(a))
                .map(Ref::ServiceOf);
        }
        self.top(expr).map(Ref::Name)
    }
    fn policy(&self, options: Option<&Argument<'_>>) -> Policy {
        let Some(arg) = options else {
            return Policy::Explicit;
        };
        let Some(Expression::ObjectExpression(obj)) =
            arg.as_expression().map(Expression::get_inner_expression)
        else {
            return Policy::Unknown;
        };
        for prop in &obj.properties {
            let ObjectPropertyKind::ObjectProperty(p) = prop else {
                return Policy::Unknown;
            };
            if !named(&p.key, "providedIn") {
                continue;
            }
            return match p.value.get_inner_expression() {
                Expression::StringLiteral(s) if s.value.as_str() == Some("root") => Policy::Root,
                Expression::NullLiteral(_) => Policy::Explicit,
                _ => Policy::Unknown,
            };
        }
        Policy::Explicit
    }
    fn items(&self, expr: &Expression<'_>) -> Vec<Item> {
        match expr.get_inner_expression() {
            Expression::ArrayExpression(array) => array
                .elements
                .iter()
                .map(|el| match el {
                    ArrayExpressionElement::SpreadElement(s) => {
                        self.top(&s.argument).map_or(Item::Unknown, Item::List)
                    }
                    ArrayExpressionElement::Elision(_) => Item::Unknown,
                    el => el.as_expression().map_or(Item::Unknown, |e| self.item(e)),
                })
                .collect(),
            other => vec![self.top(other).map_or(Item::Unknown, Item::List)],
        }
    }
    fn item(&self, expr: &Expression<'_>) -> Item {
        let expr = expr.get_inner_expression();
        if let Expression::CallExpression(call) = expr
            && self.is(&call.callee, "@joinbud/di", "override")
        {
            return call
                .arguments
                .first()
                .and_then(Argument::as_expression)
                .map_or(Item::Unknown, |e| self.item(e));
        }
        if let Expression::ObjectExpression(obj) = expr {
            for prop in &obj.properties {
                if let ObjectPropertyKind::ObjectProperty(p) = prop
                    && named(&p.key, "provide")
                {
                    return self.key(&p.value).map_or(Item::Unknown, Item::Key);
                }
            }
            return Item::Unknown;
        }
        self.key(expr).map_or(Item::Unknown, Item::Key)
    }
    fn top_level(&mut self, stmt: &Statement<'_>) {
        let (declaration, exported) = match stmt {
            Statement::ExportFromDeclaration(e) => {
                let source = e.source.value.as_str().unwrap_or_default().to_string();
                for spec in &e.specifiers {
                    self.out.exports.insert(
                        spec.exported.name().to_string(),
                        Export::From(source.clone(), spec.local.name().to_string()),
                    );
                }
                return;
            }
            Statement::ExportNamedDeclaration(e) => {
                for spec in &e.specifiers {
                    self.out.exports.insert(
                        spec.exported.name().to_string(),
                        Export::Local(spec.local.name().to_string()),
                    );
                }
                return;
            }
            Statement::ExportDeclaration(e) => (&e.declaration, true),
            Statement::VariableDeclaration(_) | Statement::FunctionDeclaration(_) => {
                match stmt.as_declaration() {
                    Some(d) => (d, false),
                    None => return,
                }
            }
            Statement::ExpressionStatement(s) => {
                self.decorated(&s.expression);
                return;
            }
            _ => return,
        };
        match declaration {
            Declaration::VariableDeclaration(vars) => {
                for d in &vars.declarations {
                    let BindingPattern::BindingIdentifier(id) = &d.id else {
                        continue;
                    };
                    let name = id.name.to_string();
                    if exported {
                        self.out
                            .exports
                            .insert(name.clone(), Export::Local(name.clone()));
                    }
                    let Some(init) = &d.init else { continue };
                    let decl = match init.get_inner_expression() {
                        Expression::ArrayExpression(_) => Some(Decl::Array(self.items(init))),
                        Expression::CallExpression(call) => {
                            if self.is(&call.callee, "@joinbud/di", "token") {
                                Some(Decl::Token)
                            } else if self.is(&call.callee, "@joinbud/di", "service") {
                                if let Some(f) =
                                    call.arguments.first().and_then(Argument::as_expression)
                                {
                                    let found = self.straight(f);
                                    self.out.injects.insert(name.clone(), found);
                                }
                                Some(Decl::Service(self.policy(call.arguments.get(1))))
                            } else if self.is(&call.callee, "@joinbud/di", "serviceOf") {
                                match self.key(init) {
                                    Some(Ref::ServiceOf(f)) => Some(Decl::ServiceOf(f)),
                                    _ => None,
                                }
                            } else {
                                None
                            }
                        }
                        _ => None,
                    };
                    if let Some(decl) = decl {
                        self.out.decls.insert(name, decl);
                    }
                }
            }
            Declaration::FunctionDeclaration(f) => {
                if let Some(id) = &f.id {
                    if exported {
                        self.out
                            .exports
                            .insert(id.name.to_string(), Export::Local(id.name.to_string()));
                    }
                    // An `@injectable` function is its own factory.
                    if let Some(body) = &f.body {
                        let found = self.straight_body(&body.statements);
                        self.out.injects.insert(id.name.to_string(), found);
                    }
                }
            }
            _ => {}
        }
    }
    /// The `inject(K)` calls a factory makes on every call.
    fn straight(&self, factory: &Expression<'_>) -> Vec<(Span, Ref)> {
        match factory.get_inner_expression() {
            Expression::ArrowFunctionExpression(f) => match &f.body {
                ArrowFunctionBody::FunctionBody(body) => self.straight_body(&body.statements),
                concise => {
                    let mut v = Straight {
                        c: self,
                        found: vec![],
                    };
                    if let Some(e) = concise.as_expression() {
                        v.visit_expression(e);
                    }
                    v.found
                }
            },
            Expression::FunctionExpression(f) => f
                .body
                .as_ref()
                .map_or_else(Vec::new, |b| self.straight_body(&b.statements)),
            _ => vec![],
        }
    }
    fn straight_body(&self, statements: &[Statement<'_>]) -> Vec<(Span, Ref)> {
        let mut v = Straight {
            c: self,
            found: vec![],
        };
        for stmt in statements {
            // Anything after a statement that can branch or leave early may not run.
            if !matches!(
                stmt,
                Statement::VariableDeclaration(_)
                    | Statement::ExpressionStatement(_)
                    | Statement::ReturnStatement(_)
            ) {
                break;
            }
            v.visit_statement(stmt);
            if matches!(stmt, Statement::ReturnStatement(_)) {
                break;
            }
        }
        v.found
    }
    /// The check-mode tail `;__jbDecorate(f, [injectable(...)], meta)` of a decorated function.
    fn decorated(&mut self, expr: &Expression<'_>) {
        let Expression::CallExpression(call) = expr.get_inner_expression() else {
            return;
        };
        if !self.is(&call.callee, "@joinbud/decorators", "__jbDecorate") {
            return;
        }
        let (Some(Expression::Identifier(f)), Some(Expression::ArrayExpression(list))) = (
            call.arguments.first().and_then(Argument::as_expression),
            call.arguments
                .get(1)
                .and_then(Argument::as_expression)
                .map(Expression::get_inner_expression),
        ) else {
            return;
        };
        for el in &list.elements {
            if let Some(Expression::CallExpression(d)) =
                el.as_expression().map(Expression::get_inner_expression)
                && self.is(&d.callee, "@joinbud/di", "injectable")
            {
                let policy = self.policy(d.arguments.first());
                self.out
                    .decls
                    .insert(f.name.to_string(), Decl::Factory(policy));
            }
        }
    }
}

impl<'a> Visit<'a> for Collector<'_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let arg = call.arguments.first().and_then(Argument::as_expression);
        // `injector.get(K)` too: the argument must still resolve to one of the project's keys.
        let get = matches!(&call.callee, Expression::StaticMemberExpression(m) if m.property.name == "get");
        if (get
            || self.is(&call.callee, "@joinbud/di", "inject")
            || self.is(&call.callee, "@joinbud/react", "useInject"))
            && let Some(arg) = arg
            && let Some(key) = self.key(arg)
        {
            self.out.uses.push((arg.span(), key));
        }
        if self.is(&call.callee, "@joinbud/react", "withProviders")
            && let Some(arg) = arg
        {
            let items = self.items(arg);
            self.out.provided.extend(items);
        }
        walk::walk_call_expression(self, call);
    }
    fn visit_object_property(&mut self, p: &ObjectProperty<'a>) {
        if named(&p.key, "provide")
            && let Some(key) = self.key(&p.value)
        {
            self.out.replaced.push(key);
        }
        if named(&p.key, "providers") {
            let items = self.items(&p.value);
            self.out.provided.extend(items);
        }
        walk::walk_object_property(self, p);
    }
    fn visit_jsx_attribute(&mut self, a: &JSXAttribute<'a>) {
        if let JSXAttributeName::Identifier(n) = &a.name
            && n.name == "providers"
        {
            let items = match &a.value {
                Some(JSXAttributeValue::ExpressionContainer(c)) => c
                    .expression
                    .as_expression()
                    .map_or(vec![Item::Unknown], |e| self.items(e)),
                _ => vec![Item::Unknown],
            };
            self.out.provided.extend(items);
        }
        walk::walk_jsx_attribute(self, a);
    }
}

/// Collects `inject(K)` calls that run whenever the enclosing code runs: it does not enter
/// nested functions, the arms of a branch, the right side of `&&`/`||`/`??` or optional calls.
struct Straight<'c, 's> {
    c: &'c Collector<'s>,
    found: Vec<(Span, Ref)>,
}
impl<'a> Visit<'a> for Straight<'_, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if call.optional {
            return;
        }
        if self.c.is(&call.callee, "@joinbud/di", "inject")
            && let Some(arg) = call.arguments.first().and_then(Argument::as_expression)
            && let Some(key) = self.c.key(arg)
        {
            // An options object may make it optional or look elsewhere; only a bare call counts.
            if call.arguments.len() == 1 {
                self.found.push((arg.span(), key));
            }
        }
        walk::walk_call_expression(self, call);
    }
    fn visit_function(&mut self, _: &Function<'a>, _: oxc_semantic::ScopeFlags) {}
    fn visit_arrow_function_expression(&mut self, _: &ArrowFunctionExpression<'a>) {}
    fn visit_class(&mut self, _: &Class<'a>) {}
    fn visit_conditional_expression(&mut self, e: &ConditionalExpression<'a>) {
        self.visit_expression(&e.test);
    }
    fn visit_logical_expression(&mut self, e: &LogicalExpression<'a>) {
        self.visit_expression(&e.left);
    }
    fn visit_chain_expression(&mut self, _: &ChainExpression<'a>) {}
}

type Key = (PathBuf, String);
/// Each factory's key → its module and the keys it always injects, with the call spans.
type Edges = BTreeMap<Key, (PathBuf, Vec<(Span, Key)>)>;

struct Project<'p> {
    files: &'p BTreeMap<PathBuf, Arc<Facts>>,
}

impl Project<'_> {
    fn resolve(&self, from: &Path, spec: &str) -> Option<&PathBuf> {
        let target = resolve_module(from, spec, |p| self.files.contains_key(p))?;
        self.files.get_key_value(&target).map(|(k, _)| k)
    }
    /// The canonical key a top-level name of `file` stands for, if it is a project DI key.
    fn key(&self, file: &Path, name: &str, depth: u8) -> Option<(Key, Policy)> {
        if depth > 16 {
            return None;
        }
        let facts = self.files.get(file)?;
        match facts.decls.get(name) {
            Some(Decl::Token) => return Some(((file.to_owned(), name.into()), Policy::Explicit)),
            Some(Decl::Service(p) | Decl::Factory(p)) => {
                return Some(((file.to_owned(), name.into()), *p));
            }
            Some(Decl::ServiceOf(f)) => return self.factory(file, f, depth + 1),
            Some(Decl::Array(_)) => return None,
            None => {}
        }
        let (spec, imported) = facts.imports.get(name)?;
        let target = self.resolve(file, spec)?;
        self.exported(target, imported, depth + 1)
    }
    fn exported(&self, file: &Path, name: &str, depth: u8) -> Option<(Key, Policy)> {
        match self.files.get(file)?.exports.get(name)? {
            Export::Local(local) => self.key(file, local, depth + 1),
            Export::From(spec, inner) => {
                let target = self.resolve(file, spec)?;
                self.exported(target, inner, depth + 1)
            }
        }
    }
    /// The key `serviceOf(name)` gives: the `@injectable` function's own.
    fn factory(&self, file: &Path, name: &str, depth: u8) -> Option<(Key, Policy)> {
        self.key(file, name, depth)
    }
    fn reference(&self, file: &Path, r: &Ref) -> Option<(Key, Policy)> {
        match r {
            Ref::Name(n) => self.key(file, n, 0),
            Ref::ServiceOf(n) => self.factory(file, n, 0),
        }
    }
    /// The array a name refers to: a top-level `const` array here or through imports.
    fn list(&self, file: &Path, name: &str, depth: u8) -> Option<(&Path, &[Item])> {
        if depth > 16 {
            return None;
        }
        let (path, facts) = self.files.get_key_value(file)?;
        if let Some(Decl::Array(items)) = facts.decls.get(name) {
            return Some((path, items));
        }
        let (spec, imported) = facts.imports.get(name)?;
        let target = self.resolve(file, spec)?;
        match self.files.get(target)?.exports.get(imported)? {
            Export::Local(local) => self.list(target, local, depth + 1),
            Export::From(..) => None,
        }
    }
    /// Adds every key `items` provides; `false` when one cannot be read.
    fn provide(&self, file: &Path, items: &[Item], into: &mut HashSet<Key>, depth: u8) -> bool {
        if depth > 16 {
            return false;
        }
        for item in items {
            match item {
                // A key from a package, or a name that is not a DI key, has nothing to prove.
                Item::Key(r) => {
                    if let Some((key, _)) = self.reference(file, r) {
                        into.insert(key);
                    }
                }
                Item::List(name) => match self.list(file, name, 0) {
                    Some((at, inner)) => {
                        if !self.provide(at, inner, into, depth + 1) {
                            return false;
                        }
                    }
                    None => return false,
                },
                Item::Unknown => return false,
            }
        }
        true
    }
}

/// JB-DI-005 and JB-DI-006 findings for the loaded project `files`, as `joinbud check`, the
/// build input graph and the editor report them.
pub fn findings(files: &BTreeMap<PathBuf, (Arc<str>, Option<i32>)>) -> Vec<NeverProvided> {
    let mut found = never_provided(files);
    found.extend(cycles(files));
    found
}

/// JB-DI-006 findings: services whose factories always inject each other.
pub fn cycles(files: &BTreeMap<PathBuf, (Arc<str>, Option<i32>)>) -> Vec<NeverProvided> {
    let facts: BTreeMap<PathBuf, Arc<Facts>> = files
        .iter()
        .map(|(path, (text, _))| (path.clone(), facts(path, text)))
        .collect();
    let project = Project { files: &facts };
    // An unreadable provider list may replace any factory.
    let mut provided = HashSet::new();
    for (file, f) in &facts {
        if !project.provide(file, &f.provided, &mut provided, 0) {
            return Vec::new();
        }
    }
    let mut replaced = HashSet::new();
    for (file, f) in &facts {
        for r in &f.replaced {
            if let Some((key, _)) = project.reference(file, r) {
                replaced.insert(key);
            }
        }
    }
    // key → (file holding the factory, the injections it always makes, resolved).
    let mut edges: Edges = BTreeMap::new();
    for (file, f) in &facts {
        for (name, calls) in &f.injects {
            let Some((key, _)) = project.key(file, name, 0) else {
                continue;
            };
            if key.0 != *file || replaced.contains(&key) {
                continue;
            }
            let targets = calls
                .iter()
                .filter_map(|(span, r)| Some((*span, project.reference(file, r)?.0)))
                .collect();
            edges.insert(key, (file.clone(), targets));
        }
    }
    let mut found = Vec::new();
    let mut reported: HashSet<Key> = HashSet::new();
    for start in edges.keys() {
        if reported.contains(start) {
            continue;
        }
        // Depth-first from `start`, following the first injection that leads back to it.
        let mut path: Vec<(Key, Span)> = vec![];
        if walk_cycle(&edges, start, start, &mut path, &mut HashSet::new()) {
            let names: Vec<&str> = path.iter().map(|(k, _)| k.1.as_str()).collect();
            let (first, span) = &path[0];
            found.push(NeverProvided {
                file: edges[first].0.clone(),
                span: *span,
                code: "JB-DI-006",
                message: format!(
                    "Injection cycle: {} -> {}. These factories inject each other on every call, so resolving any of them fails. Inject one of them lazily, inside a function, or provide one with useValue or useFactory.",
                    names.join(" -> "),
                    names[0]
                ),
            });
            reported.extend(path.into_iter().map(|(k, _)| k));
        }
    }
    found
}

fn walk_cycle(
    edges: &Edges,
    start: &Key,
    at: &Key,
    path: &mut Vec<(Key, Span)>,
    seen: &mut HashSet<Key>,
) -> bool {
    if !seen.insert(at.clone()) {
        return false;
    }
    let Some((_, targets)) = edges.get(at) else {
        return false;
    };
    for (span, next) in targets {
        path.push((at.clone(), *span));
        if next == start || walk_cycle(edges, start, next, path, seen) {
            return true;
        }
        path.pop();
    }
    false
}

/// JB-DI-005 findings for the loaded project `files` (absolute path → authored text).
pub fn never_provided(files: &BTreeMap<PathBuf, (Arc<str>, Option<i32>)>) -> Vec<NeverProvided> {
    let facts: BTreeMap<PathBuf, Arc<Facts>> = files
        .iter()
        .map(|(path, (text, _))| (path.clone(), facts(path, text)))
        .collect();
    let project = Project { files: &facts };
    let mut provided = HashSet::new();
    for (file, f) in &facts {
        if !project.provide(file, &f.provided, &mut provided, 0) {
            return Vec::new();
        }
    }
    let mut found = Vec::new();
    for (file, f) in &facts {
        for (span, r) in &f.uses {
            let Some((key, Policy::Explicit)) = project.reference(file, r) else {
                continue;
            };
            if provided.contains(&key) {
                continue;
            }
            found.push(NeverProvided {
                file: file.clone(),
                span: *span,
                code: "JB-DI-005",
                message: format!(
                    "{} is injected here but never provided. List it in a providers array, an InjectionProvider or withProviders, or give it providedIn: 'root'.",
                    key.1
                ),
            });
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(files: &[(&str, &str)]) -> Vec<(String, String)> {
        let map = files
            .iter()
            .map(|(p, t)| (PathBuf::from(p), (Arc::<str>::from(*t), None)))
            .collect();
        never_provided(&map)
            .into_iter()
            .map(|f| {
                let text = files
                    .iter()
                    .find(|(p, _)| Path::new(p) == f.file)
                    .unwrap()
                    .1;
                let at = &text[f.span.start as usize..f.span.end as usize];
                (format!("{}:{at}", f.file.display()), f.code.to_owned())
            })
            .collect()
    }

    const SERVICES: &str = "import { injectable, serviceOf, token } from '@joinbud/di';
export const ApiUrl = token<string>('ApiUrl');
@injectable()
export function createCart() { return { items: [] }; }
@injectable({ providedIn: 'root' })
export function createClock() { return { now: () => 1 }; }
export const Cart = serviceOf(createCart);
export const Clock = serviceOf(createClock);
";
    const BADGE: &str = "import { useInject } from '@joinbud/react';
import { inject } from '@joinbud/di';
import { ApiUrl, Cart, Clock } from './services.ts';
export function Badge() { useInject(Cart); useInject(Clock); return inject(ApiUrl); }
";

    #[test]
    fn explicit_keys_used_and_never_provided() {
        assert_eq!(
            run(&[("/app/services.ts", SERVICES), ("/app/badge.tsx", BADGE)]),
            [
                ("/app/badge.tsx:Cart".into(), "JB-DI-005".into()),
                ("/app/badge.tsx:ApiUrl".into(), "JB-DI-005".into()),
            ]
        );
    }

    #[test]
    fn provided_by_jsx_with_providers_and_imported_arrays() {
        let app = "import { InjectionProvider, withProviders } from '@joinbud/react';
import { Badge } from './badge.tsx';
import { base } from './providers.ts';
import { Cart } from './services.ts';
export const Shop = withProviders([Cart], Badge);
export const App = () => <InjectionProvider providers={[...base]}><Shop /></InjectionProvider>;
";
        let providers = "import { ApiUrl } from './services.ts';
export const base = [{ provide: ApiUrl, useValue: '/api' }];
";
        assert_eq!(
            run(&[
                ("/app/services.ts", SERVICES),
                ("/app/badge.tsx", BADGE),
                ("/app/app.tsx", app),
                ("/app/providers.ts", providers),
            ]),
            Vec::<(String, String)>::new()
        );
    }

    #[test]
    fn a_provider_list_that_cannot_be_read_silences_the_check() {
        let app = "import { createInjector } from '@joinbud/di';
import { makeProviders } from './elsewhere.ts';
export const root = createInjector({ providers: makeProviders() });
";
        assert!(
            run(&[
                ("/app/services.ts", SERVICES),
                ("/app/badge.tsx", BADGE),
                ("/app/app.ts", app)
            ])
            .is_empty()
        );
    }

    #[test]
    fn services_through_serviceof_inline_and_reexports() {
        let index = "export { Cart } from './services.ts';\n";
        let user = "import { inject, serviceOf } from '@joinbud/di';
import { Cart } from './index.ts';
import { createCart } from './services.ts';
inject(Cart); inject(serviceOf(createCart));
";
        assert_eq!(
            run(&[
                ("/app/services.ts", SERVICES),
                ("/app/index.ts", index),
                ("/app/user.ts", user),
            ]),
            [
                ("/app/user.ts:Cart".into(), "JB-DI-005".into()),
                (
                    "/app/user.ts:serviceOf(createCart)".into(),
                    "JB-DI-005".into()
                ),
            ]
        );
    }

    fn cycles_of(files: &[(&str, &str)]) -> Vec<String> {
        let map = files
            .iter()
            .map(|(p, t)| (PathBuf::from(p), (Arc::<str>::from(*t), None)))
            .collect();
        cycles(&map).into_iter().map(|f| f.message).collect()
    }

    const A: &str = "import { inject, service } from '@joinbud/di';
import { B } from './b.ts';
export const A = service(() => ({ b: inject(B) }), { name: 'A', providedIn: 'root' });
";
    const B: &str = "import { inject, service } from '@joinbud/di';
import { A } from './a.ts';
export const B = service(() => { const a = inject(A); return { a }; }, { name: 'B', providedIn: 'root' });
";

    #[test]
    fn services_that_always_inject_each_other_form_a_cycle() {
        let found = cycles_of(&[("/app/a.ts", A), ("/app/b.ts", B)]);
        assert_eq!(found.len(), 1, "{found:?}");
        assert!(
            found[0].starts_with("Injection cycle: A -> B -> A."),
            "{found:?}"
        );
    }

    #[test]
    fn lazy_conditional_or_replaced_injections_are_not_cycles() {
        for b in [
            // Inside a nested function: resolved later, not while constructing.
            "import { inject, service } from '@joinbud/di';
import { A } from './a.ts';
export const B = service(() => ({ a: () => inject(A) }), { name: 'B', providedIn: 'root' });
",
            // Behind a branch or after an early exit.
            "import { inject, service } from '@joinbud/di';
import { A } from './a.ts';
export const B = service(() => { if (Math.random()) return {}; return { a: inject(A) }; }, { name: 'B', providedIn: 'root' });
",
            "import { inject, service } from '@joinbud/di';
import { A } from './a.ts';
export const B = service(() => ({ a: globalThis.flag ? inject(A) : null }), { name: 'B', providedIn: 'root' });
",
            // With options: optional or a different lookup.
            "import { inject, service } from '@joinbud/di';
import { A } from './a.ts';
export const B = service(() => ({ a: inject(A, { optional: true }) }), { name: 'B', providedIn: 'root' });
",
        ] {
            assert!(cycles_of(&[("/app/a.ts", A), ("/app/b.ts", b)]).is_empty(), "{b}");
        }
        // A registration elsewhere can replace B's factory, as a test would.
        let test = "import { createInjector } from '@joinbud/di';
import { B } from './b.ts';
export const injector = createInjector({ providers: [{ provide: B, useValue: {} }] });
";
        assert!(
            cycles_of(&[("/app/a.ts", A), ("/app/b.ts", B), ("/app/b.test.ts", test)]).is_empty()
        );
    }
}
