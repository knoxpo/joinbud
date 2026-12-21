//! Conservative source edits proven from Oxc symbol identity. Byte offsets refer to the exact
//! original text; the Vite adapter maps those edits onto the author's sources.
use oxc_allocator::Allocator;
use oxc_ast::ast::*;
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Source;
use oxc_semantic::{Scoping, SemanticBuilder, SymbolId};
use oxc_span::{GetSpan, SourceType, Span};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    path::Path,
};

#[derive(Clone)]
pub(crate) struct Problem {
    pub(crate) code: &'static str,
    pub(crate) span: Span,
    pub(crate) message: String,
}
impl Problem {
    fn new(code: &'static str, span: Span, message: &str) -> Self {
        Self {
            code,
            span,
            message: message.into(),
        }
    }
}

struct Transform<'s> {
    scope: &'s Scoping,
    imports: HashMap<SymbolId, (String, String)>,
    edits: Vec<Value>,
    providers: Vec<Value>,
    retained: bool,
    hooks: BTreeMap<&'static str, String>,
    errors: Vec<Problem>,
    recognized: BTreeSet<u32>,
    /// Exported services of this module that a whole-program proof closed, with the members
    /// other modules take from them.
    closed: BTreeMap<String, Vec<String>>,
    /// What this module does with each binding it imports by name, for that proof.
    uses: Vec<Value>,
    /// Exported services whose members could be pruned if the program proves closed.
    services: Vec<String>,
    /// Edits that wrap constant `group`/`variant` shapes in `formPlan` (ADR-23, A4). Kept apart
    /// from `edits` so a plugin applies them only in builds with the forms area on.
    form_plans: Vec<Value>,
    /// One report unit per `group`/`variant` call: planned (`aot`) or left to run time.
    forms: Vec<Value>,
}
impl Transform<'_> {
    fn bound(&self, expr: &Expression<'_>) -> Option<(&str, &str)> {
        let (id, member) = match expr.get_inner_expression() {
            Expression::Identifier(id) => (id, None),
            Expression::StaticMemberExpression(m) => {
                let Expression::Identifier(id) = m.object.get_inner_expression() else {
                    return None;
                };
                (id, Some(m.property.name.as_str()))
            }
            _ => return None,
        };
        let sym = self
            .scope
            .get_reference(id.reference_id.get()?)
            .symbol_id()?;
        let (module, name) = self.imports.get(&sym)?;
        match member {
            Some(n) if name == "*" => Some((module, self.api_name(n)?)),
            None => Some((module, name)),
            _ => None,
        }
    }
    fn api_name(&self, name: &str) -> Option<&'static str> {
        [
            "signal",
            "computed",
            "inject",
            "token",
            "service",
            "createInjector",
            "override",
        ]
        .into_iter()
        .find(|n| *n == name)
    }
    fn edit(&mut self, span: Span, text: &str) {
        self.edits
            .push(json!({"start":span.start,"end":span.end,"text":text}))
    }
    fn hook(&mut self, name: &'static str) -> String {
        if let Some(n) = self.hooks.get(name) {
            return n.clone();
        }
        let mut n = format!("__joinbud_{name}");
        while self.scope.symbol_names().any(|s| s == n)
            || self
                .scope
                .root_unresolved_references()
                .keys()
                .any(|s| s.as_str() == n)
        {
            n.push('_')
        }
        self.hooks.insert(name, n.clone());
        n
    }
    fn provider(&mut self, d: &VariableDeclarator<'_>, file: &Path) {
        let (BindingPattern::BindingIdentifier(id), Some(Expression::CallExpression(call))) =
            (&d.id, d.init.as_ref().map(Expression::get_inner_expression))
        else {
            return;
        };
        let api = match self.bound(&call.callee) {
            Some(("@joinbud/di", api @ ("token" | "service"))) => api,
            Some(("@joinbud/signals" | "@joinbud/delta", "computed")) => "computed",
            _ => return,
        };
        let safe = match api {
            // Nothing runs until a computed is read, so creating one is inert when its only
            // argument is the function itself.
            "computed" => {
                call.arguments.len() == 1
                    && matches!(
                        call.arguments[0]
                            .as_expression()
                            .map(Expression::get_inner_expression),
                        Some(
                            Expression::ArrowFunctionExpression(_)
                                | Expression::FunctionExpression(_)
                        )
                    )
            }
            "token" => {
                call.arguments.len() == 1
                    && matches!(
                        call.arguments[0]
                            .as_expression()
                            .map(Expression::get_inner_expression),
                        Some(Expression::StringLiteral(_))
                    )
            }
            _ => {
                call.arguments.len() == 2
                    && matches!(
                        call.arguments[0]
                            .as_expression()
                            .map(Expression::get_inner_expression),
                        Some(
                            Expression::ArrowFunctionExpression(_)
                                | Expression::FunctionExpression(_)
                        )
                    )
                    && matches!(call.arguments[1].as_expression().map(Expression::get_inner_expression),Some(Expression::ObjectExpression(o)) if o.properties.iter().all(|p|matches!(p,ObjectPropertyKind::ObjectProperty(f) if matches!(&f.key,PropertyKey::StaticIdentifier(k) if matches!(k.name.as_str(),"name"|"providedIn")) && matches!(f.value.get_inner_expression(),Expression::StringLiteral(_)|Expression::NullLiteral(_)))))
            }
        };
        // The annotation says only that the call itself does nothing observable, which holds
        // whoever refers to the result. The bundler drops the descriptor when no retained code
        // does (A-30), together with whatever only its factory reached.
        let reason = if self.retained {
            "dynamic lexical lookup"
        } else if !safe {
            "observable or unproven argument evaluation"
        } else {
            "inert descriptor; removed when no retained code refers to it"
        };
        let prune = !self.retained && safe;
        self.providers.push(json!({"key":format!("{}#{}",file.display(),id.name),"action":if prune{"pure-descriptor"}else{"retain"},"reason":reason}));
        if prune {
            self.edit(
                Span::new(call.span.start, call.span.start),
                "/* @__PURE__ */",
            )
        }
    }
    fn component(&mut self, func: &Function<'_>) {
        let Some(body) = &func.body else { return };
        if !body.directives.iter().any(|d| d.directive == "use joinbud") {
            return;
        }
        self.recognized.insert(body.span.start);
        let mut stable = HashSet::new();
        let fail = |at: Span, why: &str| Problem::new("JB-REACT-001", at, why);
        if func.r#async
            || func.generator
            || func
                .id
                .as_ref()
                .is_none_or(|id| !id.name.starts_with(|c: char| c.is_ascii_uppercase()))
        {
            self.errors.push(fail(
                func.span,
                "mark a synchronous named component declaration",
            ));
            return;
        }
        // Leading `const` declarations whose every initializer is `signal`, `inject` or
        // `computed` become hooks. Everything after them is the render: it may hold more local
        // bindings, early returns, conditionals and loops, and runs inside one render observer.
        fn api_of<'b, 'a>(
            transform: &Transform<'_>,
            d: &'b VariableDeclarator<'a>,
        ) -> Option<(&'static str, &'b CallExpression<'a>)> {
            let Some(Expression::CallExpression(c)) =
                d.init.as_ref().map(Expression::get_inner_expression)
            else {
                return None;
            };
            let api = match transform.bound(&c.callee)? {
                ("@joinbud/signals" | "@joinbud/delta", "signal") => "useSignal",
                ("@joinbud/di", "inject") => "useInject",
                ("@joinbud/signals" | "@joinbud/delta", "computed") => "useState",
                _ => return None,
            };
            Some((api, c))
        }
        let hooks = body
            .statements
            .iter()
            .take_while(|s| matches!(s, Statement::VariableDeclaration(decl) if decl.kind == VariableDeclarationKind::Const && decl.declarations.iter().all(|d| api_of(self, d).is_some())))
            .count();
        let (lead, tail) = body.statements.split_at(hooks);
        if tail.is_empty() {
            self.errors.push(fail(
                body.span,
                "component must finish with a render expression",
            ));
            return;
        }
        for statement in lead {
            let Statement::VariableDeclaration(decl) = statement else {
                unreachable!()
            };
            for d in &decl.declarations {
                let Some((api, c)) = api_of(self, d) else {
                    unreachable!()
                };
                if c.optional
                    || c.arguments.len() != 1
                    || !matches!(&d.id, BindingPattern::BindingIdentifier(_))
                {
                    self.errors.push(fail(
                        c.span,
                        "lowered hook requires one argument and a simple binding",
                    ));
                    return;
                }
                let mut check = RenderCalls {
                    transform: self,
                    prohibited: None,
                };
                check.visit_argument(&c.arguments[0]);
                if let Some(at) = check.prohibited {
                    self.errors
                        .push(fail(at, "nested hook or state allocation in initializer"));
                    return;
                }
                let hook = self.hook(api);
                if api == "useState" {
                    let allowed = c.arguments[0]
                        .as_expression()
                        .and_then(|e| match e.get_inner_expression() {
                            Expression::ArrowFunctionExpression(f)
                                if !f.r#async && f.params.items.is_empty() =>
                            {
                                f.get_expression()
                            }
                            _ => None,
                        })
                        .is_some_and(|expr| stable_calculation(expr, self.scope, &stable));
                    if !allowed {
                        self.errors.push(fail(c.span,"computed may capture only preceding stable signal bindings; derive fresh props in the render expression"));
                        return;
                    }
                    self.edit(
                        Span::new(c.span.start, c.span.start),
                        &format!("{hook}(() => "),
                    );
                    self.edit(Span::new(c.span.end, c.span.end), ")[0]");
                } else {
                    self.edit(c.callee.span(), &hook)
                }
                if matches!(api, "useState" | "useSignal")
                    && let BindingPattern::BindingIdentifier(id) = &d.id
                    && let Some(sym) = id.symbol_id.get()
                {
                    stable.insert(sym);
                }
            }
        }
        let mut check = RenderCalls {
            transform: self,
            prohibited: None,
        };
        for statement in tail {
            check.visit_statement(statement);
        }
        if let Some(at) = check.prohibited {
            self.errors.push(fail(at,"hooks, injected services and local signal allocation require unconditional top-level bindings"));
            return;
        }
        // Moving the render into an arrow would hide hoisted declarations from the hook
        // arguments above them.
        if let Some(hoisted) = tail.iter().find(|s| {
            matches!(
                s,
                Statement::FunctionDeclaration(_) | Statement::ClassDeclaration(_)
            ) || matches!(s, Statement::VariableDeclaration(d) if d.kind == VariableDeclarationKind::Var)
        }) {
            self.errors.push(fail(
                hoisted.span(),
                "declare helpers outside the component, or as const bindings",
            ));
            return;
        }
        // React Compiler cannot infer external signal mutation. Opt only this lowered function
        // out of its memoization; sibling components remain eligible for React compilation.
        if !body.directives.iter().any(|d| d.directive == "use no memo") {
            let at = body.directives.last().unwrap().span.end;
            self.edit(Span::new(at, at), "\n'use no memo';\n");
        }
        let hook = self.hook("useRenderValue");
        if let [Statement::ReturnStatement(ret)] = tail
            && let Some(render) = &ret.argument
        {
            let sp = render.span();
            self.edit(Span::new(sp.start, sp.start), &format!("{hook}(() => ("));
            self.edit(Span::new(sp.end, sp.end), "))");
        } else {
            let start = tail[0].span().start;
            let end = tail[tail.len() - 1].span().end;
            self.edit(
                Span::new(start, start),
                &format!("return {hook}(() => {{\n"),
            );
            self.edit(Span::new(end, end), "\n});");
        }
    }
}
#[derive(Default)]
struct Marked(BTreeSet<u32>);
impl<'a> Visit<'a> for Marked {
    fn visit_function_body(&mut self, b: &FunctionBody<'a>) {
        if b.directives.iter().any(|d| d.directive == "use joinbud") {
            self.0.insert(b.span.start);
        }
        walk::walk_function_body(self, b)
    }
}
fn stable_calculation(expr: &Expression<'_>, scope: &Scoping, stable: &HashSet<SymbolId>) -> bool {
    let safe = |e: &Expression<'_>| stable_calculation(e, scope, stable);
    match expr.get_inner_expression() {
        Expression::NumericLiteral(_)
        | Expression::StringLiteral(_)
        | Expression::BooleanLiteral(_)
        | Expression::NullLiteral(_)
        | Expression::BigIntLiteral(_) => true,
        Expression::CallExpression(c) if !c.optional && c.arguments.is_empty() => {
            matches!(c.callee.get_inner_expression(),Expression::Identifier(id) if id.reference_id.get().and_then(|r|scope.get_reference(r).symbol_id()).is_some_and(|s|stable.contains(&s)))
        }
        Expression::BinaryExpression(b) => safe(&b.left) && safe(&b.right),
        Expression::LogicalExpression(b) => safe(&b.left) && safe(&b.right),
        Expression::ConditionalExpression(c) => {
            safe(&c.test) && safe(&c.consequent) && safe(&c.alternate)
        }
        _ => false,
    }
}
struct RenderCalls<'a, 's> {
    transform: &'a Transform<'s>,
    prohibited: Option<Span>,
}
impl<'a> Visit<'a> for RenderCalls<'_, '_> {
    fn visit_call_expression(&mut self, c: &CallExpression<'a>) {
        let name = match c.callee.get_inner_expression() {
            Expression::Identifier(i) => Some(i.name.as_str()),
            Expression::StaticMemberExpression(m) => Some(m.property.name.as_str()),
            _ => None,
        };
        if matches!(
            self.transform.bound(&c.callee),
            Some(
                ("@joinbud/di", "inject")
                    | ("@joinbud/signals" | "@joinbud/delta", "signal" | "computed")
            )
        ) || self.transform.bound(&c.callee).is_some_and(|(_, n)| {
            n.strip_prefix("use")
                .and_then(|s| s.chars().next())
                .is_some_and(char::is_uppercase)
        }) || name.is_some_and(|n| {
            n.strip_prefix("use")
                .and_then(|s| s.chars().next())
                .is_some_and(char::is_uppercase)
        }) {
            self.prohibited = Some(c.span)
        }
        walk::walk_call_expression(self, c);
    }
}
/// Derive source edits and provider retention decisions without invoking application code.
/// Marked components use one render observer, independent of the number of dynamic signal reads.
///
/// # Errors
/// Fails on invalid source or unsupported marked component syntax. No partial edits are returned.
pub fn transform(file: &Path, source: &str) -> Result<Value, String> {
    transform_closed(file, source, BTreeMap::new())
}

/// [`transform`], given the exported services of this module that the build proved closed:
/// every module that imports one only injects it and reads the named members listed.
///
/// # Errors
/// As [`transform`].
pub fn transform_closed(
    file: &Path,
    source: &str,
    closed: BTreeMap<String, Vec<String>>,
) -> Result<Value, String> {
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
        return Err(format!(
            "JB-SYNTAX in {}: {}",
            file.display(),
            parsed.diagnostics[0]
        ));
    }
    let program = &parsed.program;
    let sem = SemanticBuilder::new_compiler().build(program).semantic;
    let mut out = inspect(file, program, sem.scoping(), closed);
    if !out.errors.is_empty() {
        return Err(out
            .errors
            .iter()
            .map(|p| format!("{} at byte {}: {}", p.code, p.span.start, p.message))
            .collect::<Vec<_>>()
            .join("\n"));
    }
    if !out.hooks.is_empty() {
        let after = program.directives.last().map_or_else(
            || program.hashbang.as_ref().map_or(0, |h| h.span.end),
            |d| d.span.end,
        );
        let spec = out
            .hooks
            .iter()
            .filter(|(n, _)| **n != "useState")
            .map(|(n, a)| format!("{n} as {a}"))
            .collect::<Vec<_>>()
            .join(", ");
        let state = out.hooks.get("useState").map_or(String::new(), |alias| {
            format!("import {{ useState as {alias} }} from 'react';\n")
        });
        out.edit(
            Span::new(after, after),
            &format!("\nimport {{ {spec} }} from '@joinbud/react';\n{state}"),
        );
    }
    if !out.form_plans.is_empty() {
        let after = program.directives.last().map_or_else(
            || program.hashbang.as_ref().map_or(0, |h| h.span.end),
            |d| d.span.end,
        );
        let name = unique_name(out.scope, "__joinbud_formPlan");
        for edit in &mut out.form_plans {
            let text = edit["text"]
                .as_str()
                .unwrap_or_default()
                .replace("\u{0}", &name);
            edit["text"] = text.into();
        }
        out.form_plans.push(json!({"start":after,"end":after,"text":format!("\nimport {{ formPlan as {name} }} from '@joinbud/forms';\n")}));
    }
    Ok(
        json!({"edits":out.edits,"providers":out.providers,"uses":out.uses,"services":out.services,"formPlans":out.form_plans,"forms":out.forms}),
    )
}

/// Run the same rules on an already parsed, symbol-resolved editor snapshot.
pub(crate) fn diagnostics(file: &Path, program: &Program<'_>, scope: &Scoping) -> Vec<Problem> {
    inspect(file, program, scope, BTreeMap::new()).errors
}

fn inspect<'s>(
    file: &Path,
    program: &Program<'_>,
    scope: &'s Scoping,
    closed: BTreeMap<String, Vec<String>>,
) -> Transform<'s> {
    let mut out = Transform {
        scope,
        imports: HashMap::new(),
        edits: vec![],
        providers: vec![],
        retained: scope
            .root_unresolved_references()
            .keys()
            .any(|id| id.as_str() == "eval"),
        hooks: BTreeMap::new(),
        errors: vec![],
        recognized: BTreeSet::new(),
        closed,
        uses: vec![],
        services: vec![],
        form_plans: vec![],
        forms: vec![],
    };
    for stmt in &program.body {
        if let Statement::ImportDeclaration(i) = stmt
            && !i.import_kind.is_type()
            && let Some(module) = i.source.value.as_str()
        {
            for spec in i.specifiers.iter().flatten() {
                let (id, name) = match spec {
                    ImportDeclarationSpecifier::ImportSpecifier(s) if !s.import_kind.is_type() => {
                        (&s.local, s.imported.name().to_string())
                    }
                    ImportDeclarationSpecifier::ImportNamespaceSpecifier(s) => {
                        (&s.local, "*".into())
                    }
                    _ => continue,
                };
                if let Some(sym) = id.symbol_id.get() {
                    out.imports.insert(sym, (module.into(), name));
                }
            }
        }
    }
    for stmt in &program.body {
        match stmt {
            Statement::ExportDeclaration(e) => match &e.declaration {
                Declaration::FunctionDeclaration(f) => out.component(f),
                Declaration::VariableDeclaration(v) => {
                    for d in &v.declarations {
                        out.provider(d, file)
                    }
                }
                _ => {}
            },
            Statement::FunctionDeclaration(f) => out.component(f),
            Statement::VariableDeclaration(v) => {
                for d in &v.declarations {
                    out.provider(d, file)
                }
            }
            Statement::ExportDefaultDeclaration(e) => {
                if let ExportDefaultDeclarationKind::FunctionDeclaration(f) = &e.declaration {
                    out.component(f)
                }
            }
            _ => {}
        }
    }
    out.prune_members(program, file);
    let mut marked = Marked::default();
    marked.visit_program(program);
    for start in marked.0.difference(&out.recognized) {
        out.errors.push(Problem::new(
            "JB-REACT-001",
            Span::new(*start, *start + 1),
            "only named top-level component functions support use joinbud",
        ));
    }
    for directive in &program.directives {
        if directive.directive == "use joinbud" {
            out.errors.push(Problem::new(
                "JB-REACT-001",
                directive.span,
                "place use joinbud inside a supported component function",
            ));
        }
    }
    if out
        .imports
        .values()
        .any(|(module, _)| module == "@joinbud/forms")
    {
        let mut plans = FormPlans {
            transform: &out,
            file,
            edits: vec![],
            units: vec![],
        };
        plans.visit_program(program);
        let (edits, units) = (plans.edits, plans.units);
        out.form_plans = edits;
        out.forms = units;
    }
    if out
        .imports
        .values()
        .any(|(module, _)| module == "@joinbud/di")
    {
        let multi = local_multi(&out, program);
        let mut checker = DiCalls {
            transform: &out,
            multi,
            findings: Vec::new(),
        };
        checker.visit_program(program);
        out.errors.extend(checker.findings);
    }
    out
}

/// The object a service factory returns, when the factory is nothing but that object: an
/// arrow with an expression body, or a single `return`. Anything more could hold the object
/// under a name.
fn factory_object<'b, 'a>(factory: &'b Expression<'a>) -> Option<&'b ObjectExpression<'a>> {
    let body = match factory.get_inner_expression() {
        Expression::ArrowFunctionExpression(f) => match &f.body {
            ArrowFunctionBody::FunctionBody(body) => body,
            concise => return object_literal(concise.as_expression()?),
        },
        Expression::FunctionExpression(f) => f.body.as_ref()?,
        _ => return None,
    };
    let [Statement::ReturnStatement(only)] = body.statements.as_slice() else {
        return None;
    };
    object_literal(only.argument.as_ref()?)
}

fn object_literal<'b, 'a>(value: &'b Expression<'a>) -> Option<&'b ObjectExpression<'a>> {
    match value.get_inner_expression() {
        Expression::ObjectExpression(o) => Some(o),
        _ => None,
    }
}

#[derive(Default)]
struct Mentions {
    this: bool,
}
impl<'a> Visit<'a> for Mentions {
    fn visit_this_expression(&mut self, _: &ThisExpression) {
        self.this = true;
    }
}

/// Every way this module reaches the instances of its private services (PRD 14.6).
struct ServiceUse<'a, 's> {
    transform: &'a Transform<'s>,
    services: &'a HashSet<SymbolId>,
    /// `inject(S)` calls seen, and how many of them sit where only a member is taken.
    injects: HashMap<SymbolId, (usize, usize)>,
    members: HashMap<SymbolId, BTreeSet<String>>,
    /// `const s = inject(S)`: the local and the service it holds.
    aliases: HashMap<SymbolId, SymbolId>,
    /// Per identifier symbol: how often it is the object of a static member access, and of what.
    accessed: HashMap<SymbolId, (usize, BTreeSet<String>)>,
}
impl ServiceUse<'_, '_> {
    fn injected(&self, call: &CallExpression<'_>) -> Option<SymbolId> {
        let Some(("@joinbud/di", "inject")) = self.transform.bound(&call.callee) else {
            return None;
        };
        let Expression::Identifier(id) = call
            .arguments
            .first()?
            .as_expression()?
            .get_inner_expression()
        else {
            return None;
        };
        let sym = self
            .transform
            .scope
            .get_reference(id.reference_id.get()?)
            .symbol_id()?;
        self.services.contains(&sym).then_some(sym)
    }
    fn instance(&self, expr: &Expression<'_>) -> Option<SymbolId> {
        match expr.get_inner_expression() {
            Expression::CallExpression(call) => self.injected(call),
            _ => None,
        }
    }
}
impl<'a> Visit<'a> for ServiceUse<'_, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Some(service) = self.injected(call) {
            self.injects.entry(service).or_default().0 += 1;
        }
        walk::walk_call_expression(self, call)
    }
    fn visit_static_member_expression(&mut self, member: &StaticMemberExpression<'a>) {
        let name = member.property.name.to_string();
        if let Some(service) = self.instance(&member.object) {
            self.injects.entry(service).or_default().1 += 1;
            self.members.entry(service).or_default().insert(name);
        } else if let Expression::Identifier(id) = member.object.get_inner_expression()
            && let Some(sym) = id
                .reference_id
                .get()
                .and_then(|r| self.transform.scope.get_reference(r).symbol_id())
        {
            let seen = self.accessed.entry(sym).or_default();
            seen.0 += 1;
            seen.1.insert(name);
        }
        walk::walk_static_member_expression(self, member)
    }
    fn visit_variable_declarator(&mut self, d: &VariableDeclarator<'a>) {
        if let Some(service) = d.init.as_ref().and_then(|init| self.instance(init)) {
            match &d.id {
                BindingPattern::BindingIdentifier(local) => {
                    if let Some(sym) = local.symbol_id.get() {
                        self.aliases.insert(sym, service);
                        self.injects.entry(service).or_default().1 += 1;
                    }
                }
                BindingPattern::ObjectPattern(pattern) if pattern.rest.is_none() => {
                    let keys: Option<Vec<String>> = pattern
                        .properties
                        .iter()
                        .map(|p| match &p.key {
                            PropertyKey::StaticIdentifier(k) => Some(k.name.to_string()),
                            _ => None,
                        })
                        .collect();
                    if let Some(keys) = keys {
                        self.members.entry(service).or_default().extend(keys);
                        self.injects.entry(service).or_default().1 += 1;
                    }
                }
                _ => {}
            }
        }
        walk::walk_variable_declarator(self, d)
    }
}

impl Transform<'_> {
    /// A-31: blank the members of a private service that nothing can reach. The proof is
    /// closed over one module: the descriptor is not exported, every reference to it is the
    /// argument of `inject`, and every instance obtained that way is only ever asked for a
    /// named member. Anything else retains the whole object and says why. The key stays, so
    /// the object keeps its shape; only the initializer goes.
    fn prune_members(&mut self, program: &Program<'_>, file: &Path) {
        let mut found = Vec::new();
        // Named imports: what this module does with each is reported, so the build can prove
        // a service exported elsewhere closed.
        let mut imported = Vec::new();
        for stmt in &program.body {
            let (v, exported) = match stmt {
                Statement::VariableDeclaration(v) => (v, false),
                Statement::ExportDeclaration(e) => match &e.declaration {
                    Declaration::VariableDeclaration(v) => (v, true),
                    _ => continue,
                },
                Statement::ExportFromDeclaration(e) => {
                    // `export { S } from './m'` hands S on to anyone.
                    for spec in &e.specifiers {
                        self.uses.push(json!({"source":e.source.value.as_str(),"name":spec.local.name().to_string(),"escape":true}));
                    }
                    continue;
                }
                Statement::ExportAllDeclaration(e) => {
                    self.uses
                        .push(json!({"source":e.source.value.as_str(),"name":"*","escape":true}));
                    continue;
                }
                Statement::ImportDeclaration(i) if !i.import_kind.is_type() => {
                    for spec in i.specifiers.iter().flatten() {
                        let source = i.source.value.as_str().unwrap_or_default().to_string();
                        match spec {
                            ImportDeclarationSpecifier::ImportSpecifier(s)
                                if !s.import_kind.is_type() =>
                            {
                                if let Some(sym) = s.local.symbol_id.get() {
                                    imported.push((sym, source, s.imported.name().to_string()));
                                }
                            }
                            ImportDeclarationSpecifier::ImportNamespaceSpecifier(_) => self
                                .uses
                                .push(json!({"source":source,"name":"*","escape":true})),
                            _ => {}
                        }
                    }
                    continue;
                }
                _ => continue,
            };
            for d in &v.declarations {
                if let (
                    BindingPattern::BindingIdentifier(id),
                    Some(Expression::CallExpression(call)),
                ) = (&d.id, d.init.as_ref().map(Expression::get_inner_expression))
                    && let Some(("@joinbud/di", "service")) = self.bound(&call.callee)
                    && let Some(sym) = id.symbol_id.get()
                    && let Some(factory) = call.arguments.first().and_then(|a| a.as_expression())
                {
                    if exported {
                        self.services.push(id.name.to_string());
                        // Exported: anyone may hold it, unless the build proved otherwise.
                        if !self.closed.contains_key(id.name.as_str()) {
                            continue;
                        }
                    }
                    found.push((sym, id.name.to_string(), factory_object(factory)));
                }
            }
        }
        if found.is_empty() && imported.is_empty() {
            return;
        }
        let services: HashSet<SymbolId> = found
            .iter()
            .map(|f| f.0)
            .chain(imported.iter().map(|i| i.0))
            .collect();
        let mut uses = ServiceUse {
            transform: self,
            services: &services,
            injects: HashMap::new(),
            members: HashMap::new(),
            aliases: HashMap::new(),
            accessed: HashMap::new(),
        };
        uses.visit_program(program);
        let ServiceUse {
            injects,
            members,
            aliases,
            accessed,
            ..
        } = uses;
        // For one descriptor: how often it is referenced, how often injected, how often only
        // a member is taken, whether every held instance is only asked for members, and which.
        let scope = self.scope;
        let usage = |sym: SymbolId| {
            let (calls, taken) = injects.get(&sym).copied().unwrap_or_default();
            let references = scope.get_resolved_reference_ids(sym).len();
            let mut used = members.get(&sym).cloned().unwrap_or_default();
            let mut held = true;
            for (local, _) in aliases.iter().filter(|(_, service)| **service == sym) {
                let (count, names) = accessed.get(local).cloned().unwrap_or_default();
                held &= count == scope.get_resolved_reference_ids(*local).len();
                used.extend(names);
            }
            (references, calls, taken, held, used)
        };
        for (sym, source, name) in imported {
            let (references, calls, taken, held, used) = usage(sym);
            if references == 0 {
                continue;
            }
            let escape = self.retained || calls != references || taken != calls || !held;
            self.uses.push(if escape {
                json!({"source":source,"name":name,"escape":true})
            } else {
                json!({"source":source,"name":name,"members":used})
            });
        }
        for (sym, name, object) in found {
            let name_key = format!("{}#{}", file.display(), name);
            let key = &name_key;
            let (references, calls, taken, held, mut used) = usage(sym);
            let elsewhere = self.closed.get(name.as_str()).cloned();
            used.extend(elsewhere.iter().flatten().cloned());
            let mut this = Mentions::default();
            if let Some(object) = object {
                this.visit_object_expression(object);
            }
            // A named field or a named method. Getters, setters, spreads and computed keys are not.
            let plain = |p: &ObjectPropertyKind<'_>| match p {
                ObjectPropertyKind::ObjectProperty(f) => {
                    matches!(f.key, PropertyKey::StaticIdentifier(_))
                }
                ObjectPropertyKind::MethodProperty(m) => {
                    m.kind == ObjectMethodKind::Method
                        && matches!(m.key, PropertyKey::StaticIdentifier(_))
                }
                ObjectPropertyKind::SpreadProperty(_) => false,
            };
            let reason = if self.retained {
                Some("dynamic lexical lookup")
            } else if references == 0 && elsewhere.is_none() {
                // Nothing injects it; the descriptor decision above already covers it.
                continue;
            } else if calls != references {
                Some("the descriptor is referenced outside inject")
            } else if taken != calls || !held {
                Some("an instance escapes or is used as a whole")
            } else {
                match object {
                    None => Some("the factory is not a single object literal"),
                    Some(o) if !o.properties.iter().all(plain) => {
                        Some("getters, spreads or computed keys make the shape observable")
                    }
                    Some(_) if this.this => Some("members reach each other through this"),
                    Some(_) => None,
                }
            };
            if let Some(reason) = reason {
                self.providers
                    .push(json!({"key":format!("{key}.*"),"action":"retain","reason":reason}));
                continue;
            }
            for property in object.into_iter().flat_map(|o| &o.properties) {
                let (span, key, inert) = match property {
                    ObjectPropertyKind::ObjectProperty(f) => (
                        f.span,
                        &f.key,
                        matches!(
                            f.value.get_inner_expression(),
                            Expression::ArrowFunctionExpression(_)
                                | Expression::FunctionExpression(_)
                                | Expression::StringLiteral(_)
                                | Expression::NumericLiteral(_)
                                | Expression::BooleanLiteral(_)
                                | Expression::NullLiteral(_)
                        ),
                    ),
                    ObjectPropertyKind::MethodProperty(m) => (m.span, &m.key, true),
                    ObjectPropertyKind::SpreadProperty(_) => continue,
                };
                let PropertyKey::StaticIdentifier(id) = key else {
                    continue;
                };
                if used.contains(id.name.as_str()) {
                    continue;
                }
                let member = format!("{key}.{}", id.name, key = name_key);
                if inert {
                    self.providers.push(json!({"key":member,"action":"prune-member","reason":if elsewhere.is_some(){"no reachable access in a closed program"}else{"no reachable access in a closed module"}}));
                    self.edit(span, &format!("{}: void 0", id.name));
                } else {
                    self.providers.push(json!({"key":member,"action":"retain","reason":"the initializer may have effects"}));
                }
            }
        }
    }
}

/// Whether each token or service this module declares at top level is multi, when the call
/// proves it: `token(name)` and `service(...)` are single, `token(name, { multi: true })` multi.
fn local_multi(out: &Transform<'_>, program: &Program<'_>) -> HashMap<SymbolId, bool> {
    let mut found = HashMap::new();
    for stmt in &program.body {
        let declarations = match stmt {
            Statement::VariableDeclaration(v) => v,
            Statement::ExportDeclaration(e) => match &e.declaration {
                Declaration::VariableDeclaration(v) => v,
                _ => continue,
            },
            _ => continue,
        };
        for d in &declarations.declarations {
            let (BindingPattern::BindingIdentifier(id), Some(Expression::CallExpression(call))) =
                (&d.id, d.init.as_ref().map(Expression::get_inner_expression))
            else {
                continue;
            };
            let Some(sym) = id.symbol_id.get() else {
                continue;
            };
            let multi = match out.bound(&call.callee) {
                Some(("@joinbud/di", "service")) => Some(false),
                Some(("@joinbud/di", "token")) => match call.arguments.get(1) {
                    None => Some(false),
                    Some(arg) => match arg.as_expression().map(Expression::get_inner_expression) {
                        Some(Expression::ObjectExpression(o)) => {
                            crate::properties(o).and_then(|f| {
                                match f.get("multi").map(|e| e.get_inner_expression()) {
                                    Some(Expression::BooleanLiteral(b)) => Some(b.value),
                                    _ => None,
                                }
                            })
                        }
                        _ => None,
                    },
                },
                _ => None,
            };
            if let Some(multi) = multi {
                found.insert(sym, multi);
            }
        }
    }
    found
}

/// A name not bound anywhere in the module, starting from `base`.
fn unique_name(scope: &Scoping, base: &str) -> String {
    let mut n = base.to_string();
    while scope.symbol_names().any(|s| s == n)
        || scope
            .root_unresolved_references()
            .keys()
            .any(|s| s.as_str() == n)
    {
        n.push('_');
    }
    n
}

/// Finds `group({...})` and `variant(d, {...})` calls whose member keys are all written out,
/// and wraps each in `formPlan(shape, 1, [keys])`. `\u{0}` stands for the helper's local name
/// until the module's free names are known.
struct FormPlans<'a, 's> {
    transform: &'a Transform<'s>,
    file: &'a Path,
    edits: Vec<Value>,
    units: Vec<Value>,
}
impl<'a> Visit<'a> for FormPlans<'_, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let members = match self.transform.bound(&call.callee) {
            Some(("@joinbud/forms", "group")) if call.arguments.len() == 1 => Some(0),
            Some(("@joinbud/forms", "variant")) if call.arguments.len() == 2 => Some(1),
            _ => None,
        };
        if let Some(index) = members {
            let unit = format!("{}#{}", self.file.display(), call.span.start);
            let keys = match call.arguments[index]
                .as_expression()
                .map(Expression::get_inner_expression)
            {
                Some(Expression::ObjectExpression(o)) => o
                    .properties
                    .iter()
                    .map(|p| match p {
                        ObjectPropertyKind::ObjectProperty(f) => match &f.key {
                            PropertyKey::StaticIdentifier(k) => Some(k.name.to_string()),
                            PropertyKey::StaticStringLiteral(k) => {
                                k.value.as_str().map(str::to_string)
                            }
                            _ => None,
                        },
                        _ => None,
                    })
                    .collect::<Option<Vec<_>>>()
                    .filter(|keys| {
                        // A repeated or `__proto__` key changes what the object holds.
                        let unique: HashSet<_> = keys.iter().collect();
                        unique.len() == keys.len() && !keys.iter().any(|k| k == "__proto__")
                    }),
                _ => None,
            };
            match keys {
                Some(keys) => {
                    self.edits.push(json!({"start":call.span.start,"end":call.span.start,"text":"\u{0}("}));
                    self.edits.push(json!({"start":call.span.end,"end":call.span.end,"text":format!(", 1, {})", serde_json::to_string(&keys).unwrap_or_default())}));
                    self.units.push(json!({"unit":unit,"mode":"aot","reason":null}));
                }
                None => self.units.push(json!({"unit":unit,"mode":"jit","reason":"members are not a literal object of named keys"})),
            }
        }
        walk::walk_call_expression(self, call);
    }
}

struct DiCalls<'a, 's> {
    transform: &'a Transform<'s>,
    /// [`local_multi`] of this module.
    multi: HashMap<SymbolId, bool>,
    findings: Vec<Problem>,
}
impl DiCalls<'_, '_> {
    fn symbol(&self, expr: &Expression<'_>) -> Option<(SymbolId, String)> {
        let Expression::Identifier(id) = expr.get_inner_expression() else {
            return None;
        };
        let sym = self
            .transform
            .scope
            .get_reference(id.reference_id.get()?)
            .symbol_id()?;
        Some((sym, id.name.to_string()))
    }
    /// The key of one provider entry, whether the entry is a multi contribution (`None` when
    /// not literal) and whether it replaces an earlier one, as `createInjector` reads it.
    fn entry(
        &self,
        expr: &Expression<'_>,
        replacing: bool,
    ) -> Option<(SymbolId, String, Option<bool>, bool)> {
        match expr.get_inner_expression() {
            Expression::Identifier(_) => {
                let (sym, name) = self.symbol(expr)?;
                Some((sym, name, Some(false), replacing))
            }
            Expression::ObjectExpression(o) => {
                let fields = crate::properties(o)?;
                let (sym, name) = self.symbol(fields.get("provide")?)?;
                let multi = match fields.get("multi").map(|e| e.get_inner_expression()) {
                    None => Some(false),
                    Some(Expression::BooleanLiteral(b)) => Some(b.value),
                    Some(_) => None,
                };
                Some((sym, name, multi, replacing))
            }
            Expression::CallExpression(call)
                if !replacing
                    && call.arguments.len() == 1
                    && self.transform.bound(&call.callee) == Some(("@joinbud/di", "override")) =>
            {
                self.entry(call.arguments[0].as_expression()?, true)
            }
            _ => None,
        }
    }
    /// JB-DI-003 and JB-DI-004: the conflicts `createInjector` throws for a provider list,
    /// found in the entries the compiler can read. Spreads and computed entries are skipped,
    /// which can hide a conflict but never invents one.
    fn conflicts(&mut self, providers: &ArrayExpression<'_>) {
        let mut seen = HashSet::new();
        for element in &providers.elements {
            let Some(expr) = element.as_expression() else {
                continue;
            };
            let Some((sym, name, multi, replacing)) = self.entry(expr, false) else {
                continue;
            };
            let span = expr.span();
            if replacing && multi == Some(true) {
                self.findings.push(Problem::new(
                    "JB-DI-004",
                    span,
                    &format!("Cannot override a multi contribution: {name}."),
                ));
            } else if let (Some(&declared), Some(multi)) = (self.multi.get(&sym), multi)
                && declared != multi
            {
                self.findings.push(Problem::new(
                    "JB-DI-004",
                    span,
                    &format!("Cannot mix single and multi providers for {name}."),
                ));
            } else if !replacing && multi == Some(false) && seen.contains(&sym) {
                self.findings.push(Problem::new(
                    "JB-DI-003",
                    span,
                    &format!(
                        "Duplicate provider: {name}. Wrap the later entry in override() to replace the earlier one."
                    ),
                ));
            }
            seen.insert(sym);
        }
    }
}
impl<'a> Visit<'a> for DiCalls<'_, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let object = |i: usize| match call
            .arguments
            .get(i)?
            .as_expression()?
            .get_inner_expression()
        {
            Expression::ObjectExpression(o) => Some(o),
            _ => None,
        };
        match self.transform.bound(&call.callee) {
            Some(("@joinbud/di", "inject")) => {
                if let Some(opt) = object(1)
                    && let Some(fields) = crate::properties(opt)
                {
                    let on = |key: &str| matches!(fields.get(key).map(|e|e.get_inner_expression()),Some(Expression::BooleanLiteral(v)) if v.value);
                    if on("self") && (on("skipSelf") || on("includeParent")) {
                        self.findings.push(Problem::new("JB-DI-001",opt.span,"A self-only injection cannot skip its owner or include parent contributions."));
                    }
                }
            }
            Some(("@joinbud/di", "createInjector")) => {
                if let Some(opts) = object(0).and_then(|o| crate::properties(o))
                    && let Some(Expression::ArrayExpression(providers)) =
                        opts.get("providers").map(|e| e.get_inner_expression())
                {
                    for p in &providers.elements {
                        if let Some(Expression::ObjectExpression(def)) =
                            p.as_expression().map(Expression::get_inner_expression)
                            && let Some(fields) = crate::properties(def)
                            && fields.contains_key("provide")
                            && !fields.contains_key("replacement")
                            && ["useValue", "useFactory", "useExisting"]
                                .iter()
                                .filter(|k| fields.contains_key(**k))
                                .count()
                                != 1
                        {
                            self.findings.push(Problem::new("JB-DI-002",def.span,"A provider registration must choose exactly one of useValue, useFactory or useExisting."));
                        }
                    }
                    self.conflicts(providers);
                }
            }
            _ => {}
        }
        walk::walk_call_expression(self, call)
    }
}
