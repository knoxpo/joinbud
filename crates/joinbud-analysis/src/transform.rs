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
    fn provider(&mut self, d: &VariableDeclarator<'_>, exported: bool, file: &Path) {
        let (BindingPattern::BindingIdentifier(id), Some(Expression::CallExpression(call))) =
            (&d.id, d.init.as_ref().map(Expression::get_inner_expression))
        else {
            return;
        };
        let Some(("@joinbud/di", api @ ("token" | "service"))) = self.bound(&call.callee) else {
            return;
        };
        let safe = match api {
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
        let references = id
            .symbol_id
            .get()
            .map_or(1, |s| self.scope.get_resolved_reference_ids(s).len());
        let reason = if exported {
            "exported descriptor"
        } else if self.retained {
            "dynamic lexical lookup"
        } else if references > 0 {
            "referenced descriptor; runtime ownership, overrides and escapes retained"
        } else if !safe {
            "observable or unproven argument evaluation"
        } else {
            "unused private descriptor with inert arguments"
        };
        let prune = !exported && !self.retained && references == 0 && safe;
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
        let Some((Statement::ReturnStatement(ret), lead)) = body.statements.split_last() else {
            self.errors.push(fail(
                body.span,
                "component must finish with a render expression",
            ));
            return;
        };
        let Some(render) = &ret.argument else {
            self.errors
                .push(fail(ret.span, "return a pure render expression"));
            return;
        };
        for statement in lead {
            let Statement::VariableDeclaration(decl) = statement else {
                self.errors.push(fail(statement.span(),"conditional hooks or statements before the return are unsupported; use explicit hooks"));
                return;
            };
            if decl.kind != VariableDeclarationKind::Const {
                self.errors.push(fail(
                    decl.span,
                    "use top-level constant bindings for component state",
                ));
                return;
            }
            for d in &decl.declarations {
                let Some(Expression::CallExpression(c)) =
                    d.init.as_ref().map(Expression::get_inner_expression)
                else {
                    self.errors.push(fail(
                        d.span,
                        "place derived render calculations in the return expression",
                    ));
                    return;
                };
                let api = match self.bound(&c.callee) {
                    Some(("@joinbud/signals", "signal")) => "useSignal",
                    Some(("@joinbud/di", "inject")) => "useInject",
                    Some(("@joinbud/signals", "computed")) => "useState",
                    _ => {
                        self.errors.push(fail(c.span,"local initializer is outside automatic hook lowering; use explicit hooks"));
                        return;
                    }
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
        check.visit_expression(render);
        if let Some(at) = check.prohibited {
            self.errors.push(fail(at,"hooks, injected services and local signal allocation require unconditional top-level bindings"));
            return;
        }
        // React Compiler cannot infer external signal mutation. Opt only this lowered function
        // out of its memoization; sibling components remain eligible for React compilation.
        if !body.directives.iter().any(|d| d.directive == "use no memo") {
            let at = body.directives.last().unwrap().span.end;
            self.edit(Span::new(at, at), "\n'use no memo';\n");
        }
        let hook = self.hook("useRenderValue");
        let sp = render.span();
        self.edit(Span::new(sp.start, sp.start), &format!("{hook}(() => ("));
        self.edit(Span::new(sp.end, sp.end), "))");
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
            Some(("@joinbud/di", "inject") | ("@joinbud/signals", "signal" | "computed"))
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
    let mut out = inspect(file, program, sem.scoping());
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
    Ok(json!({"edits":out.edits,"providers":out.providers}))
}

/// Run the same rules on an already parsed, symbol-resolved editor snapshot.
pub(crate) fn diagnostics(file: &Path, program: &Program<'_>, scope: &Scoping) -> Vec<Problem> {
    inspect(file, program, scope).errors
}

fn inspect<'s>(file: &Path, program: &Program<'_>, scope: &'s Scoping) -> Transform<'s> {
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
                        out.provider(d, true, file)
                    }
                }
                _ => {}
            },
            Statement::FunctionDeclaration(f) => out.component(f),
            Statement::VariableDeclaration(v) => {
                for d in &v.declarations {
                    out.provider(d, false, file)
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
        .any(|(module, _)| module == "@joinbud/di")
    {
        let mut checker = DiCalls {
            transform: &out,
            findings: Vec::new(),
        };
        checker.visit_program(program);
        out.errors.extend(checker.findings);
    }
    out
}

struct DiCalls<'a, 's> {
    transform: &'a Transform<'s>,
    findings: Vec<Problem>,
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
                }
            }
            _ => {}
        }
        walk::walk_call_expression(self, call)
    }
}
