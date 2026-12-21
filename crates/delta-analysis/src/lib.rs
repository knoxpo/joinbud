//! Static checks and plan explanations for code that uses `@joinbud/delta`.
//!
//! Everything here is advice about source text. Nothing is rewritten and the runtime never
//! depends on it: a file this crate cannot parse or does not understand produces no findings.
//! A call is treated as a Delta primitive only when its callee resolves, through the module's
//! own bindings, to an import from a `@joinbud/delta` entry; a local function that happens to
//! be called `computed` is ignored.
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]

use oxc_allocator::Allocator;
use oxc_ast::ast::*;
use oxc_ast_visit::{Visit, walk};
use oxc_parser::Source;
use oxc_semantic::{ScopeFlags, Scoping, SemanticBuilder, SymbolId};
use oxc_span::{SourceType, Span};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;

/// How serious a finding is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    /// The code throws or misbehaves at run time.
    Error,
    /// The code runs but probably not as intended.
    Warning,
}

/// One problem found in a source file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Finding {
    /// Stable identifier, `DELTA-001` and up.
    pub code: &'static str,
    /// Error or warning.
    pub severity: Severity,
    /// What is wrong and what to do instead.
    pub message: String,
    /// 1-based line of the offending expression.
    pub line: u32,
    /// 1-based column, in characters.
    pub column: u32,
}

/// Whether a `computed` could run with dependencies fixed at creation.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "plan", rename_all = "lowercase")]
pub enum Plan {
    /// Every read is an unconditional call of a signal bound in this module.
    Static {
        /// The signals read, in first-read order.
        dependencies: Vec<String>,
    },
    /// The dependencies can change between runs, or cannot be seen from here.
    Dynamic {
        /// Why, one entry per cause.
        reasons: Vec<String>,
    },
}

/// The explanation of one `computed(...)` call.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Explanation {
    /// 1-based line of the call.
    pub line: u32,
    /// 1-based column, in characters.
    pub column: u32,
    /// Its plan.
    #[serde(flatten)]
    pub plan: Plan,
}

/// Everything found in one file.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Report {
    /// False when the file did not parse; then nothing else is reported.
    pub parsed: bool,
    /// Problems, in source order.
    pub findings: Vec<Finding>,
    /// One entry per `computed` call, in source order.
    pub computeds: Vec<Explanation>,
}

const MODULES: [&str; 6] = [
    "@joinbud/delta",
    "@joinbud/delta/collections",
    "@joinbud/delta/store",
    "@joinbud/delta/atoms",
    "@joinbud/delta/resources",
    "@joinbud/delta/transaction",
];
/// Functions that create a signal.
const SIGNAL_MAKERS: [&str; 6] = [
    "signal",
    "computed",
    "linkedSignal",
    "select",
    "combine",
    "mergeSignals",
];
/// Collection methods that return a signal.
const SIGNAL_METHODS: [&str; 9] = [
    "sum", "sumBig", "sumFloat", "average", "min", "max", "count", "row", "field",
];
/// Collection methods that return another collection.
const VIEW_METHODS: [&str; 7] = [
    "filter", "map", "sortBy", "limit", "join", "leftJoin", "distinct",
];
/// Methods whose function arguments are per-row selectors.
const SELECTOR_METHODS: [&str; 14] = [
    "filter", "map", "sortBy", "join", "leftJoin", "distinct", "groupBy", "sum", "sumBig",
    "sumFloat", "average", "min", "max", "count",
];
/// Callbacks that track what they read.
const TRACKED: [&str; 3] = ["computed", "effect", "watch"];

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Signal,
    Collection,
    Grouped,
}

struct Module<'s> {
    scoping: &'s Scoping,
    /// Imported binding -> (Delta module, exported name or `*`).
    imports: HashMap<SymbolId, (&'static str, String)>,
    /// `const` bindings whose initialiser is a Delta signal or collection.
    kinds: HashMap<SymbolId, Kind>,
    starts: Vec<u32>,
    text: &'s str,
}

impl Module<'_> {
    fn symbol(&self, id: &IdentifierReference<'_>) -> Option<SymbolId> {
        self.scoping
            .get_reference(id.reference_id.get()?)
            .symbol_id()
    }

    /// The Delta export an expression names: `computed`, or `ns.computed` for a namespace import.
    fn api(&self, expr: &Expression<'_>) -> Option<String> {
        match expr.get_inner_expression() {
            Expression::Identifier(id) => {
                let (_, name) = self.imports.get(&self.symbol(id)?)?;
                (name != "*").then(|| name.clone())
            }
            Expression::StaticMemberExpression(member) => {
                let Expression::Identifier(id) = member.object.get_inner_expression() else {
                    return None;
                };
                let (_, name) = self.imports.get(&self.symbol(id)?)?;
                (name == "*").then(|| member.property.name.to_string())
            }
            _ => None,
        }
    }

    /// What an expression evaluates to, when that is visible from this module alone.
    fn kind(&self, expr: &Expression<'_>) -> Option<Kind> {
        match expr.get_inner_expression() {
            Expression::Identifier(id) => self.kinds.get(&self.symbol(id)?).copied(),
            Expression::CallExpression(call) => {
                if let Some(name) = self.api(&call.callee) {
                    return if name == "collection" {
                        Some(Kind::Collection)
                    } else {
                        SIGNAL_MAKERS
                            .contains(&name.as_str())
                            .then_some(Kind::Signal)
                    };
                }
                let Expression::StaticMemberExpression(member) = call.callee.get_inner_expression()
                else {
                    return None;
                };
                let method = member.property.name.as_str();
                match self.kind(&member.object)? {
                    Kind::Collection if VIEW_METHODS.contains(&method) => Some(Kind::Collection),
                    Kind::Collection if method == "groupBy" => Some(Kind::Grouped),
                    Kind::Collection if SIGNAL_METHODS.contains(&method) => Some(Kind::Signal),
                    Kind::Grouped if matches!(method, "sum" | "sumBig" | "sumFloat" | "count") => {
                        Some(Kind::Collection)
                    }
                    _ => None,
                }
            }
            Expression::StaticMemberExpression(member) => {
                let property = member.property.name.as_str();
                (self.kind(&member.object)? == Kind::Collection
                    && matches!(property, "size" | "snapshot"))
                .then_some(Kind::Signal)
            }
            _ => None,
        }
    }

    /// The name of the signal a zero-argument call reads, if the callee is a known signal.
    fn read<'e>(&self, call: &'e CallExpression<'_>) -> Option<&'e str> {
        if !call.arguments.is_empty() || call.optional {
            return None;
        }
        let Expression::Identifier(id) = call.callee.get_inner_expression() else {
            return None;
        };
        (self.kinds.get(&self.symbol(id)?) == Some(&Kind::Signal)).then_some(id.name.as_str())
    }

    fn position(&self, span: Span) -> (u32, u32) {
        let line = self.starts.partition_point(|start| *start <= span.start) - 1;
        let start = self.starts[line] as usize;
        let column = self.text[start..span.start as usize].chars().count();
        (line as u32 + 1, column as u32 + 1)
    }
}

/// Binds `const` names to what Delta returned for them, in source order.
struct Bindings<'m, 's> {
    module: &'m mut Module<'s>,
}
impl<'a> Visit<'a> for Bindings<'_, '_> {
    fn visit_variable_declaration(&mut self, declaration: &VariableDeclaration<'a>) {
        if declaration.kind == VariableDeclarationKind::Const {
            for declarator in &declaration.declarations {
                if let BindingPattern::BindingIdentifier(id) = &declarator.id
                    && let Some(symbol) = id.symbol_id.get()
                    && let Some(init) = &declarator.init
                    && let Some(kind) = self.module.kind(init)
                {
                    self.module.kinds.insert(symbol, kind);
                }
            }
        }
        walk::walk_variable_declaration(self, declaration);
    }
}

/// A function passed as an argument.
enum Callback<'e, 'a> {
    Arrow(&'e ArrowFunctionExpression<'a>),
    Function(&'e Function<'a>),
}
impl<'a> Callback<'_, 'a> {
    fn of<'e>(argument: &'e Argument<'a>) -> Option<Callback<'e, 'a>> {
        match argument.as_expression()?.get_inner_expression() {
            Expression::ArrowFunctionExpression(arrow) => Some(Callback::Arrow(arrow)),
            Expression::FunctionExpression(function) => Some(Callback::Function(function)),
            _ => None,
        }
    }
    fn is_async(&self) -> bool {
        match self {
            Callback::Arrow(arrow) => arrow.r#async,
            Callback::Function(function) => function.r#async,
        }
    }
    fn span(&self) -> Span {
        match self {
            Callback::Arrow(arrow) => arrow.span,
            Callback::Function(function) => function.span,
        }
    }
    /// Visit the callback's own parameters and body, without treating it as a nested function.
    fn walk(&self, visitor: &mut impl Visit<'a>) {
        match self {
            Callback::Arrow(arrow) => walk::walk_arrow_function_expression(visitor, arrow),
            Callback::Function(function) => {
                walk::walk_function(visitor, function, ScopeFlags::Function)
            }
        }
    }
}

/// Walks the whole file looking for Delta calls.
struct Checker<'m, 's> {
    module: &'m Module<'s>,
    report: Report,
}
impl Checker<'_, '_> {
    fn find(&mut self, code: &'static str, severity: Severity, span: Span, message: String) {
        let (line, column) = self.module.position(span);
        self.report.findings.push(Finding {
            code,
            severity,
            message,
            line,
            column,
        });
    }
}
impl<'a> Visit<'a> for Checker<'_, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let module = self.module;
        if let Some(name) = module.api(&call.callee)
            && TRACKED.contains(&name.as_str())
        {
            // The first argument is the tracked one: for `watch` that is the source.
            if let Some(tracked) = call.arguments.first().and_then(Callback::of) {
                let (is_async, span) = (tracked.is_async(), tracked.span());
                if is_async && name == "computed" {
                    self.find(
                        "DELTA-003",
                        Severity::Error,
                        span,
                        "A computed must be synchronous: it throws at run time. Use a resource for asynchronous work.".into(),
                    );
                }
                let mut body_check = Tracked {
                    module,
                    depth: 0,
                    reads: Vec::new(),
                    reasons: Vec::new(),
                    found: Vec::new(),
                };
                tracked.walk(&mut body_check);
                for (code, span, message) in body_check.found {
                    // A write is an error only in a computed; effects may write.
                    if code == "DELTA-004" && name != "computed" {
                        continue;
                    }
                    self.find(code, Severity::Error, span, message);
                }
                if name == "computed" {
                    let (line, column) = module.position(call.span);
                    let plan = if body_check.reasons.is_empty()
                        && !body_check.reads.is_empty()
                        && !is_async
                    {
                        Plan::Static {
                            dependencies: body_check.reads,
                        }
                    } else {
                        let mut reasons = body_check.reasons;
                        if reasons.is_empty() {
                            reasons.push("reads no signal that is bound in this module".into());
                        }
                        Plan::Dynamic { reasons }
                    };
                    self.report
                        .computeds
                        .push(Explanation { line, column, plan });
                }
            }
        } else if let Expression::StaticMemberExpression(member) =
            call.callee.get_inner_expression()
            && SELECTOR_METHODS.contains(&member.property.name.as_str())
            && matches!(
                module.kind(&member.object),
                Some(Kind::Collection | Kind::Grouped)
            )
        {
            for argument in &call.arguments {
                if let Some(function) = Callback::of(argument) {
                    let mut selector = Selector {
                        module,
                        found: Vec::new(),
                    };
                    function.walk(&mut selector);
                    for (span, name) in selector.found {
                        self.find(
                            "DELTA-002",
                            Severity::Warning,
                            span,
                            format!(
                                "This selector reads the signal `{name}`. A selector depends on its row only, so later changes of `{name}` are not seen. Capture the value outside, or derive from snapshot() in a computed."
                            ),
                        );
                    }
                }
            }
        }
        walk::walk_call_expression(self, call);
    }
}

/// The body of a tracked callback: which signals it reads, and what makes that uncertain.
struct Tracked<'m, 's> {
    module: &'m Module<'s>,
    /// Greater than zero inside a branch, loop or nested function.
    depth: u32,
    reads: Vec<String>,
    reasons: Vec<String>,
    found: Vec<(&'static str, Span, String)>,
}
impl Tracked<'_, '_> {
    fn reason(&mut self, reason: String) {
        if !self.reasons.contains(&reason) {
            self.reasons.push(reason);
        }
    }
    fn nested(&mut self, walk: impl FnOnce(&mut Self)) {
        self.depth += 1;
        walk(self);
        self.depth -= 1;
    }
}
impl<'a> Visit<'a> for Tracked<'_, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        let module = self.module;
        if let Some(name) = module.read(call) {
            if self.depth > 0 {
                self.reason(format!("`{name}` is read conditionally"));
            } else if !self.reads.iter().any(|read| read == name) {
                self.reads.push(name.to_string());
            }
            return;
        }
        if let Expression::StaticMemberExpression(member) = call.callee.get_inner_expression() {
            let method = member.property.name.as_str();
            match module.kind(&member.object) {
                Some(Kind::Signal) if matches!(method, "set" | "update") => {
                    self.found.push((
                        "DELTA-004",
                        call.span,
                        "A computed cannot write a signal: this throws at run time. Write from an event handler or an effect.".into(),
                    ));
                }
                Some(Kind::Signal) if method == "peek" => {}
                Some(Kind::Collection | Kind::Grouped)
                    if VIEW_METHODS.contains(&method) || SELECTOR_METHODS.contains(&method) =>
                {
                    self.found.push((
                        "DELTA-001",
                        call.span,
                        format!(
                            "`{method}` creates a collection operator inside a tracked callback: this throws at run time, because the operator would be rebuilt on every run. Create it once, outside."
                        ),
                    ));
                }
                _ => {
                    let pure = matches!(member.object.get_inner_expression(), Expression::Identifier(id) if id.name == "Math" && module.symbol(id).is_none());
                    if !pure {
                        self.reason(format!("calls `.{method}(...)`, which may read signals"));
                    }
                }
            }
        } else if let Expression::Identifier(id) = call.callee.get_inner_expression() {
            if module.api(&call.callee).is_none() {
                self.reason(format!("calls `{}`, which may read signals", id.name));
            }
        } else {
            self.reason("calls a computed callee, which may read signals".into());
        }
        walk::walk_call_expression(self, call);
    }
    fn visit_conditional_expression(&mut self, expression: &ConditionalExpression<'a>) {
        self.visit_expression(&expression.test);
        self.nested(|this| {
            this.visit_expression(&expression.consequent);
            this.visit_expression(&expression.alternate);
        });
    }
    fn visit_logical_expression(&mut self, expression: &LogicalExpression<'a>) {
        self.visit_expression(&expression.left);
        self.nested(|this| this.visit_expression(&expression.right));
    }
    fn visit_if_statement(&mut self, statement: &IfStatement<'a>) {
        self.visit_expression(&statement.test);
        self.nested(|this| {
            this.visit_statement(&statement.consequent);
            if let Some(alternate) = &statement.alternate {
                this.visit_statement(alternate);
            }
        });
    }
    fn visit_switch_statement(&mut self, statement: &SwitchStatement<'a>) {
        self.visit_expression(&statement.discriminant);
        self.nested(|this| {
            for case in &statement.cases {
                this.visit_switch_case(case);
            }
        });
    }
    fn visit_for_statement(&mut self, statement: &ForStatement<'a>) {
        self.nested(|this| walk::walk_for_statement(this, statement));
    }
    fn visit_for_in_statement(&mut self, statement: &ForInStatement<'a>) {
        self.nested(|this| walk::walk_for_in_statement(this, statement));
    }
    fn visit_for_of_statement(&mut self, statement: &ForOfStatement<'a>) {
        self.nested(|this| walk::walk_for_of_statement(this, statement));
    }
    fn visit_while_statement(&mut self, statement: &WhileStatement<'a>) {
        self.nested(|this| walk::walk_while_statement(this, statement));
    }
    fn visit_do_while_statement(&mut self, statement: &DoWhileStatement<'a>) {
        self.nested(|this| walk::walk_do_while_statement(this, statement));
    }
    fn visit_try_statement(&mut self, statement: &TryStatement<'a>) {
        self.nested(|this| walk::walk_try_statement(this, statement));
    }
    fn visit_chain_expression(&mut self, expression: &ChainExpression<'a>) {
        self.nested(|this| walk::walk_chain_expression(this, expression));
    }
    fn visit_function(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        self.nested(|this| walk::walk_function(this, function, flags));
    }
    fn visit_arrow_function_expression(&mut self, arrow: &ArrowFunctionExpression<'a>) {
        self.nested(|this| walk::walk_arrow_function_expression(this, arrow));
    }
    fn visit_return_statement(&mut self, statement: &ReturnStatement<'a>) {
        walk::walk_return_statement(self, statement);
        // Anything after an early return runs only sometimes.
        if self.depth > 0 {
            self.reason("returns early, so later reads are conditional".into());
        }
    }
}

/// The body of a per-row selector: any signal read is a mistake.
struct Selector<'m, 's> {
    module: &'m Module<'s>,
    found: Vec<(Span, String)>,
}
impl<'a> Visit<'a> for Selector<'_, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Some(name) = self.module.read(call) {
            self.found.push((call.span, name.to_string()));
            return;
        }
        walk::walk_call_expression(self, call);
    }
}

/// Analyze one source file.
///
/// `path` chooses the syntax (TypeScript, JSX). A file with a syntax error gives
/// `parsed: false` and nothing else.
pub fn analyze(path: &Path, text: &str) -> Report {
    let allocator = Allocator::default();
    let kind = SourceType::from_path(path).unwrap_or_else(|_| SourceType::tsx());
    let parsed = Source::from_str(text, kind, &allocator).parse();
    if !parsed.diagnostics.is_empty() {
        return Report::default();
    }
    let program = &parsed.program;
    let semantic = SemanticBuilder::new().build(program).semantic;
    let mut starts = vec![0u32];
    starts.extend(
        text.bytes()
            .enumerate()
            .filter(|(_, byte)| *byte == b'\n')
            .map(|(at, _)| at as u32 + 1),
    );
    let mut module = Module {
        scoping: semantic.scoping(),
        imports: HashMap::new(),
        kinds: HashMap::new(),
        starts,
        text,
    };
    for statement in &program.body {
        let Statement::ImportDeclaration(import) = statement else {
            continue;
        };
        let Some(source) = import
            .source
            .value
            .as_str()
            .and_then(|name| MODULES.iter().find(|m| **m == name))
        else {
            continue;
        };
        if import.import_kind.is_type() {
            continue;
        }
        for specifier in import.specifiers.iter().flatten() {
            let (local, name) = match specifier {
                ImportDeclarationSpecifier::ImportSpecifier(s) if !s.import_kind.is_type() => {
                    (&s.local, s.imported.name().to_string())
                }
                ImportDeclarationSpecifier::ImportNamespaceSpecifier(s) => {
                    (&s.local, "*".to_string())
                }
                _ => continue,
            };
            if let Some(symbol) = local.symbol_id.get() {
                module.imports.insert(symbol, (*source, name));
            }
        }
    }
    if module.imports.is_empty() {
        return Report {
            parsed: true,
            ..Report::default()
        };
    }
    Bindings {
        module: &mut module,
    }
    .visit_program(program);
    let mut checker = Checker {
        module: &module,
        report: Report {
            parsed: true,
            ..Report::default()
        },
    };
    checker.visit_program(program);
    checker.report
}

/// One line per finding and per computed, `path:line:column ...`, for terminals.
pub fn render(path: &str, report: &Report) -> String {
    let mut out = String::new();
    if !report.parsed {
        return format!("{path}: not analyzed (syntax error)\n");
    }
    for finding in &report.findings {
        let severity = if finding.severity == Severity::Error {
            "error"
        } else {
            "warning"
        };
        out += &format!(
            "{path}:{}:{} {severity} {} {}\n",
            finding.line, finding.column, finding.code, finding.message
        );
    }
    for computed in &report.computeds {
        let plan = match &computed.plan {
            Plan::Static { dependencies } => format!("static, reads {}", dependencies.join(", ")),
            Plan::Dynamic { reasons } => format!("dynamic: {}", reasons.join("; ")),
        };
        out += &format!(
            "{path}:{}:{} computed {plan}\n",
            computed.line, computed.column
        );
    }
    out
}
