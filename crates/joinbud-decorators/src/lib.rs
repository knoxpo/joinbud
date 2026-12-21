//! Lowers `@decorator` syntax on plain functions, which TypeScript, Oxc and esbuild reject, to a
//! runtime `__jbDecorate(fn, decorators, meta)` call from `@joinbud/decorators`.
//!
//! A byte scanner finds decorator groups that precede a function and blanks them to spaces, so
//! Oxc can parse the text with every offset unchanged. Each group then attaches to the top-level
//! function statement that starts where the group's lookahead ended.
use oxc_allocator::Allocator;
use oxc_ast::{AstKind, ast::*};
use oxc_parser::Source;
use oxc_semantic::SemanticBuilder;
use oxc_span::{GetSpan, SourceType, Span};
use std::{collections::HashSet, path::Path};

/// A diagnostic in the shape of `joinbud-analysis`'s `Problem`; offsets refer to the original text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Problem {
    pub code: &'static str,
    pub span: Span,
    pub message: String,
}

/// Replace `start..end` of the original text with `text`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Edit {
    pub start: u32,
    pub end: u32,
    pub text: String,
    /// Parts of `text` copied from the source, as `(offset in text, source start, length)` in
    /// bytes, so a source map can point at the decorator instead of the insertion point.
    pub copies: Vec<(u32, u32, u32)>,
}

#[derive(Debug)]
pub struct Lowered {
    pub code: String,
    pub edits: Vec<Edit>,
    pub diagnostics: Vec<Problem>,
}

const IMPORT: &str = "import { __jbDecorate } from '@joinbud/decorators';";

/// How [`lower_with`] rewrites a decorated function.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// For bundlers: the function becomes `const f = __jbDecorate(function f() {…}, …)`.
    Runtime,
    /// For type checkers and editors: the function stays exactly as written (same text,
    /// positions, hoisting and type, which `FunctionDecorator<F>` keeps), the decorators become
    /// spaces of the same UTF-16 length, and `;__jbDecorate(f, [...], meta);` lines appended
    /// at the end of the file check them. Every authored UTF-16 offset is unchanged.
    Check,
}

pub fn lower(file: &Path, source: &str) -> Lowered {
    lower_with(file, source, Mode::Runtime)
}

pub fn lower_with(file: &Path, source: &str, mode: Mode) -> Lowered {
    let unchanged = || Lowered {
        code: source.to_owned(),
        edits: Vec::new(),
        diagnostics: Vec::new(),
    };
    let groups = scan(source.as_bytes());
    if groups.is_empty() {
        return unchanged();
    }
    let mut blank = source.as_bytes().to_vec();
    for g in &groups {
        for b in &mut blank[g.start..g.end] {
            if *b != b'\n' {
                *b = b' ';
            }
        }
    }
    // Only ASCII ranges that start and end on ASCII bytes were blanked whole, so this holds.
    let blank = String::from_utf8(blank).expect("blanking keeps UTF-8");

    let alloc = Allocator::default();
    let kind = SourceType::from_path(file).unwrap_or_else(|_| SourceType::tsx());
    let parsed = Source::from_str(&blank, kind, &alloc).parse();
    if !parsed.diagnostics.is_empty() {
        // ponytail: the downstream parser reports the syntax error on the untouched text.
        return unchanged();
    }
    let program = &parsed.program;
    let semantic = SemanticBuilder::new()
        .with_build_nodes(true)
        .build(program)
        .semantic;
    let (scoping, nodes) = (semantic.scoping(), semantic.nodes());

    let overloaded: HashSet<&str> = program
        .body
        .iter()
        .filter_map(|s| top_function(s).map(|(f, _)| f))
        .filter(|f| f.body.is_none() && !f.declare)
        .filter_map(|f| f.id.as_ref().map(|id| id.name.as_str()))
        .collect();

    let module = quote(&file.to_string_lossy());
    let mut edits = Vec::new();
    let mut diagnostics = Vec::new();
    let mut lowered_any = false;
    for g in &groups {
        let span = Span::new(g.start as u32, g.end as u32);
        let unsupported = |why: &str| Problem {
            code: "JB-DEC-001",
            span,
            message: format!(
                "A decorator can only apply to a top-level function with a body; {why}."
            ),
        };
        let found = program
            .body
            .iter()
            .find(|s| s.span().start as usize == g.target)
            .and_then(|s| top_function(s).map(|(f, form)| (s.span(), f, form)));
        let problem = match (&g.kind, found) {
            (Target::Variable, _) => Some(unsupported("this is a variable or arrow function")),
            (Target::Function, None) => Some(unsupported("this function is nested")),
            (Target::Function, Some((_, f, _))) if f.declare => {
                Some(unsupported("this is a `declare function`"))
            }
            (Target::Function, Some((_, f, _))) if f.body.is_none() => {
                Some(unsupported("this is an overload signature"))
            }
            (Target::Function, Some((_, f, _)))
                if f.id
                    .as_ref()
                    .is_some_and(|id| overloaded.contains(id.name.as_str())) =>
            {
                Some(unsupported("this function has overload signatures"))
            }
            (Target::Function, Some((_, f, _))) if mode == Mode::Check => {
                edits.push(Edit {
                    start: span.start,
                    end: span.end,
                    text: keep_lines(&source[g.start..g.end]),
                    copies: Vec::new(),
                });
                // An anonymous default export has no name to pass; still check the decorators.
                let (open, close) = match &f.id {
                    Some(id) => (
                        format!(";__jbDecorate({}, [", id.name),
                        format!(
                            "], {{ kind: 'function', name: '{}', module: {module} }});",
                            id.name
                        ),
                    ),
                    None => (";[".to_owned(), "];".to_owned()),
                };
                // At the end of the file (function declarations hoist), so every authored UTF-16
                // offset is unchanged; tsserver and LSP clients convert positions through offsets.
                let (mut text, copies) = decorator_list(source, &g.decorators, &open);
                text.push_str(&close);
                let eof = source.len() as u32;
                edits.push(Edit {
                    start: eof,
                    end: eof,
                    text: format!("\n{text}"),
                    copies: copies
                        .into_iter()
                        .map(|(at, from, len)| (at + 1, from, len))
                        .collect(),
                });
                lowered_any = true;
                None
            }
            (Target::Function, Some((stmt, f, form))) => {
                let name = f.id.as_ref().map_or("default", |id| id.name.as_str());
                // Keep every byte of the function at its original line and column, so stack
                // traces stay right even where a bundler ignores source maps (Bun): the prefix
                // takes the decorators' place, `export ` becomes spaces, the rest goes after.
                let prefix = match form {
                    Form::Plain => format!("const {name} = __jbDecorate("),
                    Form::Export => format!("export const {name} = __jbDecorate("),
                    Form::Default => "export default __jbDecorate(".to_owned(),
                };
                edits.push(Edit {
                    start: span.start,
                    end: stmt.start,
                    text: {
                        let gap = &source[g.start..g.target];
                        // Same line: the line's columns shift anyway, so add no padding.
                        if gap.contains('\n') {
                            prefix + &keep_lines(gap)
                        } else {
                            prefix
                        }
                    },
                    copies: Vec::new(),
                });
                if stmt.start < f.span.start {
                    edits.push(Edit {
                        start: stmt.start,
                        end: f.span.start,
                        text: " ".repeat((f.span.start - stmt.start) as usize),
                        copies: Vec::new(),
                    });
                }
                let (mut text, copies) = decorator_list(source, &g.decorators, ", [");
                text.push_str(&format!(
                    "], {{ kind: 'function', name: '{name}', module: {module} }});"
                ));
                edits.push(Edit {
                    start: stmt.end,
                    end: stmt.end,
                    text,
                    copies,
                });
                lowered_any = true;
                if let Some(id) = &f.id {
                    for r in scoping.get_resolved_references(id.symbol_id()) {
                        let node = nodes.get_node(r.node_id());
                        let at = node.kind().span();
                        let deferred = scoping
                            .scope_ancestors(node.scope_id())
                            .any(|s| scoping.scope_flags(s).is_function());
                        let exported =
                            matches!(nodes.parent_kind(r.node_id()), AstKind::ExportSpecifier(_));
                        if at.start < span.start && !r.is_type() && !deferred && !exported {
                            diagnostics.push(Problem {
                                code: "JB-DEC-002",
                                span: at,
                                message: format!(
                                    "`{name}` is used before its declaration; a decorated function does not hoist."
                                ),
                            });
                        }
                    }
                }
                None
            }
        };
        if let Some(p) = problem {
            diagnostics.push(p);
            // Drop the decorators so the rest of the pipeline parses; the diagnostic fails the build.
            edits.push(Edit {
                start: span.start,
                end: span.end,
                text: keep_lines(&source[g.start..g.end]),
                copies: Vec::new(),
            });
        }
    }
    // A module that already imports `__jbDecorate` (to call it by hand) needs no second import.
    let imported = scoping
        .find_binding(scoping.root_scope_id(), "__jbDecorate".into())
        .is_some();
    if lowered_any && !imported {
        // After the last line: imports hoist, and no authored position moves.
        let at = source.len() as u32;
        edits.push(Edit {
            start: at,
            end: at,
            text: format!("\n{IMPORT}\n"),
            copies: Vec::new(),
        });
    }
    edits.sort_by_key(|e| (e.start, e.end));
    let mut code = String::with_capacity(source.len() + 128);
    let mut at = 0;
    for e in &edits {
        code.push_str(&source[at..e.start as usize]);
        code.push_str(&e.text);
        at = e.end as usize;
    }
    code.push_str(&source[at..]);
    diagnostics.sort_by_key(|p| p.span.start);
    Lowered {
        code,
        edits,
        diagnostics,
    }
}

/// `start` followed by the decorator expressions, comma separated, and where each was copied from.
fn decorator_list(
    source: &str,
    decorators: &[(usize, usize)],
    start: &str,
) -> (String, Vec<(u32, u32, u32)>) {
    let mut text = String::from(start);
    let mut copies = Vec::new();
    for (i, &(s, e)) in decorators.iter().enumerate() {
        if i > 0 {
            text.push_str(", ");
        }
        copies.push((text.len() as u32, s as u32, (e - s) as u32));
        text.push_str(&source[s..e]);
    }
    (text, copies)
}

/// Blanks `text` to spaces but keeps its line breaks, so every line keeps its width.
fn keep_lines(text: &str) -> String {
    text.chars()
        .flat_map(|c| match c {
            '\n' | '\r' => [Some(c), None],
            // Same UTF-16 length, so editors' offsets still line up.
            c if c.len_utf16() == 2 => [Some(' '), Some(' ')],
            _ => [Some(' '), None],
        })
        .flatten()
        .collect()
}

enum Form {
    Plain,
    Export,
    Default,
}

fn top_function<'a, 'b>(s: &'b Statement<'a>) -> Option<(&'b Function<'a>, Form)> {
    match s {
        Statement::FunctionDeclaration(f) => Some((f, Form::Plain)),
        Statement::ExportDeclaration(e) => match &e.declaration {
            Declaration::FunctionDeclaration(f) => Some((f, Form::Export)),
            _ => None,
        },
        Statement::ExportDefaultDeclaration(e) => match &e.declaration {
            ExportDefaultDeclarationKind::FunctionDeclaration(f) => Some((f, Form::Default)),
            _ => None,
        },
        _ => None,
    }
}

fn quote(s: &str) -> String {
    let mut out = String::from("'");
    for c in s.chars() {
        match c {
            '\\' | '\'' => {
                out.push('\\');
                out.push(c);
            }
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            _ => out.push(c),
        }
    }
    out.push('\'');
    out
}

// ---- scanner -------------------------------------------------------------------------------

#[derive(Debug)]
enum Target {
    Function,
    Variable,
}

#[derive(Debug)]
struct Group {
    start: usize,
    end: usize,
    /// Expression ranges, without the `@`, in source order.
    decorators: Vec<(usize, usize)>,
    /// First byte of the declaration the group decorates.
    target: usize,
    kind: Target,
}

/// Words after which `/` starts a regex rather than a division.
const BEFORE_REGEX: &[&str] = &[
    "return",
    "typeof",
    "case",
    "do",
    "else",
    "in",
    "of",
    "new",
    "delete",
    "void",
    "throw",
    "yield",
    "await",
    "instanceof",
];

fn is_ident(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b >= 0x80
}

fn ident_end(b: &[u8], mut i: usize) -> usize {
    while i < b.len() && is_ident(b[i]) {
        i += 1;
    }
    i
}

/// Skips whitespace and comments.
fn trivia(b: &[u8], mut i: usize) -> usize {
    loop {
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        match (b.get(i), b.get(i + 1)) {
            (Some(b'/'), Some(b'/')) => i = line_end(b, i),
            (Some(b'/'), Some(b'*')) => i = block_end(b, i),
            _ => return i,
        }
    }
}

fn line_end(b: &[u8], i: usize) -> usize {
    b[i..]
        .iter()
        .position(|&c| c == b'\n')
        .map_or(b.len(), |p| i + p)
}

fn block_end(b: &[u8], i: usize) -> usize {
    b[i + 2..]
        .windows(2)
        .position(|w| w == b"*/")
        .map_or(b.len(), |p| i + 2 + p + 2)
}

fn string_end(b: &[u8], mut i: usize) -> usize {
    let q = b[i];
    i += 1;
    while i < b.len() {
        match b[i] {
            b'\\' => i += 2,
            b'\n' => return i,
            c if c == q => return i + 1,
            _ => i += 1,
        }
    }
    b.len()
}

/// From inside a template, returns the index after its closing backtick, or after a `${`, which
/// pushes a brace counter.
fn template_end(b: &[u8], mut i: usize, stack: &mut Vec<u32>) -> usize {
    while i < b.len() {
        match b[i] {
            b'\\' => i += 2,
            b'`' => return i + 1,
            b'$' if b.get(i + 1) == Some(&b'{') => {
                stack.push(0);
                return i + 2;
            }
            _ => i += 1,
        }
    }
    b.len()
}

fn regex_end(b: &[u8], mut i: usize) -> usize {
    let mut class = false;
    i += 1;
    while i < b.len() {
        match b[i] {
            b'\\' => i += 2,
            b'[' => (class, i) = (true, i + 1),
            b']' => (class, i) = (false, i + 1),
            b'/' if !class => return ident_end(b, i + 1),
            b'\n' => return i,
            _ => i += 1,
        }
    }
    b.len()
}

/// From an opening `(`, returns the index after its matching `)`.
fn parens_end(b: &[u8], mut i: usize) -> Option<usize> {
    let mut depth = 0u32;
    while i < b.len() {
        match b[i] {
            b'(' | b'[' | b'{' => (depth, i) = (depth + 1, i + 1),
            b')' | b']' | b'}' => {
                depth -= 1;
                i += 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            b'\'' | b'"' => i = string_end(b, i),
            // ponytail: a template in decorator args ends at its next backtick; nested `${`…`}` templates there are not followed.
            b'`' => {
                i = b[i + 1..]
                    .iter()
                    .position(|&c| c == b'`')
                    .map(|p| i + p + 2)?
            }
            b'/' if b.get(i + 1) == Some(&b'/') => i = line_end(b, i),
            b'/' if b.get(i + 1) == Some(&b'*') => i = block_end(b, i),
            _ => i += 1,
        }
    }
    None
}

fn scan(b: &[u8]) -> Vec<Group> {
    let mut groups = Vec::new();
    let mut templates: Vec<u32> = Vec::new();
    let mut regex_ok = true;
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        match c {
            b'/' if b.get(i + 1) == Some(&b'/') => i = line_end(b, i),
            b'/' if b.get(i + 1) == Some(&b'*') => i = block_end(b, i),
            b'/' if regex_ok => (i, regex_ok) = (regex_end(b, i), false),
            b'\'' | b'"' => (i, regex_ok) = (string_end(b, i), false),
            b'`' => (i, regex_ok) = (template_end(b, i + 1, &mut templates), false),
            b'{' => {
                if let Some(t) = templates.last_mut() {
                    *t += 1;
                }
                (i, regex_ok) = (i + 1, true);
            }
            b'}' if templates.last() == Some(&0) => {
                templates.pop();
                (i, regex_ok) = (template_end(b, i + 1, &mut templates), false);
            }
            b'}' => {
                if let Some(t) = templates.last_mut() {
                    *t -= 1;
                }
                (i, regex_ok) = (i + 1, true);
            }
            b'@' => {
                match group(b, i) {
                    Some(g) => {
                        i = g.end;
                        groups.push(g);
                    }
                    None => i += 1,
                }
                regex_ok = true;
            }
            b')' | b']' => (i, regex_ok) = (i + 1, false),
            c if is_ident(c) => {
                let e = ident_end(b, i);
                regex_ok = BEFORE_REGEX.contains(&std::str::from_utf8(&b[i..e]).unwrap_or(""));
                i = e;
            }
            c if c.is_ascii_whitespace() => i += 1,
            _ => (i, regex_ok) = (i + 1, true),
        }
    }
    groups
}

/// A run of `@expr` decorators at `at`, if it precedes a declaration this crate handles.
/// Decorators before anything else (classes, members, parameters) are left for TypeScript.
fn group(b: &[u8], at: usize) -> Option<Group> {
    let mut decorators = Vec::new();
    let mut i = at;
    while b.get(i) == Some(&b'@') {
        let s = trivia(b, i + 1);
        let mut j;
        if b.get(s) == Some(&b'(') {
            j = parens_end(b, s)?;
        } else {
            j = ident_end(b, s);
            if j == s {
                return None;
            }
            loop {
                let k = trivia(b, j);
                if b.get(k) != Some(&b'.') {
                    break;
                }
                let k = trivia(b, k + 1);
                j = ident_end(b, k);
                if j == k {
                    return None;
                }
            }
            let k = trivia(b, j);
            if b.get(k) == Some(&b'(') {
                j = parens_end(b, k)?;
            }
        }
        decorators.push((s, j));
        i = trivia(b, j);
    }
    let target = i;
    let kind = loop {
        let e = ident_end(b, i);
        match &b[i..e] {
            b"export" | b"default" | b"declare" | b"async" => i = trivia(b, e),
            b"function" => break Target::Function,
            b"const" | b"let" | b"var" => break Target::Variable,
            _ => return None,
        }
    };
    Some(Group {
        start: at,
        end: decorators.last()?.1,
        decorators,
        target,
        kind,
    })
}

/// [`lower`] as JSON `{edits, diagnostics}` with UTF-8 byte offsets, for the WASM and Node-API
/// bindings, which both hand it to `packages/decorators/src/lower.ts`.
pub fn lower_json(file: &Path, source: &str, mode: Mode) -> String {
    let lowered = lower_with(file, source, mode);
    let mut json = String::from("{\"edits\":[");
    for (i, e) in lowered.edits.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        json.push_str(&format!(
            "{{\"start\":{},\"end\":{},\"text\":",
            e.start, e.end
        ));
        json_quote(&mut json, &e.text);
        json.push_str(",\"copies\":[");
        for (i, (at, from, len)) in e.copies.iter().enumerate() {
            if i > 0 {
                json.push(',');
            }
            json.push_str(&format!("[{at},{from},{len}]"));
        }
        json.push_str("]}");
    }
    json.push_str("],\"diagnostics\":[");
    for (i, d) in lowered.diagnostics.iter().enumerate() {
        if i > 0 {
            json.push(',');
        }
        json.push_str(&format!(
            "{{\"code\":\"{}\",\"start\":{},\"end\":{},\"message\":",
            d.code, d.span.start, d.span.end
        ));
        json_quote(&mut json, &d.message);
        json.push('}');
    }
    json.push_str("]}");
    json
}

fn json_quote(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

#[cfg(target_arch = "wasm32")]
mod wasm;
