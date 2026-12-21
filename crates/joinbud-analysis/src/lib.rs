//! Static facts shared by the native compiler and interactive editor analysis.
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]

/// Compatibility version of the serialized analyzer facts exposed to tooling.
pub const ANALYZER_VERSION: u32 = 1;

use oxc_allocator::Allocator;
use oxc_ast::ast::Statement;
use oxc_parser::Source;
use oxc_span::SourceType;
use std::borrow::Cow;
use std::collections::BTreeSet;
use std::path::Path;

/// Facts about one immutable source snapshot. Byte offsets and lengths use UTF-8.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Analysis {
    /// Length of the input in bytes, including any line terminators.
    pub utf8_bytes: usize,
    /// Number of source lines excluding an empty line after a final newline.
    pub lines: usize,
    /// Sorted unique static Joinbud package imports, or unknown for an incomplete parse.
    pub imports: Option<Vec<String>>,
}

/// Stack reserved for threads that parse or walk source text.
///
/// The parser and the syntax tree visitors recurse once per nesting level and a stack
/// overflow aborts the process, so a deeply nested or long chained expression in a source
/// file would take down the compiler or the language server. Sources are capped at 1 MiB;
/// this reserve covers that worst case. The pages are committed only when touched.
pub const ANALYSIS_STACK_BYTES: usize = 1 << 30;

/// Run `work` on a thread with [`ANALYSIS_STACK_BYTES`] of stack and return its result.
/// Every entry point that reaches the parser goes through this.
pub fn on_analysis_stack<T: Send>(work: impl FnOnce() -> T + Send) -> T {
    std::thread::scope(|scope| {
        std::thread::Builder::new()
            .stack_size(ANALYSIS_STACK_BYTES)
            .spawn_scoped(scope, work)
            .expect("analysis thread")
            .join()
            .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
    })
}

/// Deepest bracket nesting the analyzer parses. Parse time grows with the square of the
/// nesting depth of parentheses (a megabyte of them takes minutes), and no hand-written or
/// bundled module comes near this.
pub const MAX_NESTING: usize = 10_000;

/// The source to hand to the parser: `text`, or a stand-in that fails to parse when its
/// brackets nest deeper than [`MAX_NESTING`]. Callers already report a syntax error and keep
/// the last good result. The count is lexical, so brackets inside strings and comments count.
pub(crate) fn bounded(text: &str) -> &str {
    let (mut depth, mut deepest) = (0usize, 0usize);
    for byte in text.bytes() {
        match byte {
            b'(' | b'[' | b'{' => {
                depth += 1;
                deepest = deepest.max(depth);
            }
            b')' | b']' | b'}' => depth = depth.saturating_sub(1),
            _ => {}
        }
    }
    if deepest > MAX_NESTING {
        "/* brackets nest too deeply to analyze */ ("
    } else {
        text
    }
}

/// `text` with any `@decorator` functions in check mode: decorators blanked to spaces of the same
/// UTF-8 length and a tail of checking calls, so it parses and every authored byte offset is
/// unchanged.
/// Text without decorated functions is returned as is.
pub(crate) fn checkable<'t>(path: &Path, text: &'t str) -> Cow<'t, str> {
    if !text.contains('@') {
        return Cow::Borrowed(text);
    }
    let lowered = joinbud_decorators::lower_with(path, text, joinbud_decorators::Mode::Check);
    if lowered.edits.is_empty() {
        return Cow::Borrowed(text);
    }
    // Check mode blanks decorators to the same UTF-16 length, for editors. This analyzer reports
    // UTF-8 offsets into the authored text, so blank by bytes instead: every authored byte offset
    // then stays valid, even with non-ASCII text inside a decorator.
    let mut code = String::with_capacity(lowered.code.len());
    let mut at = 0;
    for edit in &lowered.edits {
        let (start, end) = (edit.start as usize, edit.end as usize);
        code.push_str(&text[at..start]);
        if start == end {
            code.push_str(&edit.text);
        } else {
            for c in text[start..end].chars() {
                match c {
                    '\n' | '\r' => code.push(c),
                    c => code.extend(std::iter::repeat_n(' ', c.len_utf8())),
                }
            }
        }
        at = end;
    }
    code.push_str(&text[at..]);
    Cow::Owned(code)
}

/// Inspect a TS, TSX or JavaScript source without resolving or executing its imports.
/// Only static import declarations on a syntactically complete module produce confirmed facts.
pub fn analyze(path: &Path, text: &str) -> Analysis {
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(path).unwrap_or_else(|_| SourceType::tsx());
    let checked = checkable(path, text);
    let parsed = Source::from_str(bounded(&checked), source_type, &allocator).parse();
    let imports = parsed.diagnostics.is_empty().then(|| {
        let mut imports = BTreeSet::new();
        for statement in &parsed.program.body {
            if let Statement::ImportDeclaration(import) = statement {
                let Some(module) = import.source.value.as_str() else {
                    continue;
                };
                if module.starts_with("@joinbud/") {
                    imports.insert(module.to_owned());
                }
            }
        }
        imports.into_iter().collect()
    });
    Analysis {
        utf8_bytes: text.len(),
        lines: text.lines().count(),
        imports,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn checkable_keeps_utf8_offsets_with_non_ascii_decorators() {
        let text = "@path('/café/ü')\nexport function f() {}\nf();\n";
        let checked = super::checkable(std::path::Path::new("a.ts"), text);
        let tail = text.find("export").unwrap();
        assert_eq!(&checked[tail..text.len()], &text[tail..]);
        assert!(checked[..tail].trim().is_empty());
    }

    use super::*;

    #[test]
    fn deep_nesting_is_refused_before_parsing() {
        let deep = format!(
            "x={}1{}",
            "(".repeat(MAX_NESTING + 1),
            ")".repeat(MAX_NESTING + 1)
        );
        assert!(analyze(Path::new("a.ts"), &deep).imports.is_none());
        let wide = format!("x=[{}]", "(1),".repeat(MAX_NESTING + 1));
        assert!(analyze(Path::new("a.ts"), &wide).imports.is_some());
    }

    #[test]
    fn parses_actual_tsx_imports_and_rejects_incomplete_source() {
        let source = r#"
            // import '@joinbud/invalid';
            const label = "import '@joinbud/fake'";
            import type { ReadonlySignal } from '@joinbud/signals';
            export const control = <button>{label}</button>;
        "#;
        let facts = analyze(Path::new("panel.tsx"), source);
        assert_eq!(facts.imports, Some(vec!["@joinbud/signals".into()]));
        assert_eq!(analyze(Path::new("broken.ts"), "import {").imports, None);
    }
}

pub mod compute;
pub mod di_project;
pub mod route_project;
pub mod routes;
pub mod transform;

// Examine literal objects whose own-member values and lookup semantics are known.
pub(crate) fn properties<'a, 'b>(
    object: &'b oxc_ast::ast::ObjectExpression<'a>,
) -> Option<std::collections::BTreeMap<String, &'b oxc_ast::ast::Expression<'a>>> {
    use oxc_ast::ast::{ObjectPropertyKind, PropertyKey};
    let mut fields = std::collections::BTreeMap::new();
    for prop in &object.properties {
        let ObjectPropertyKind::ObjectProperty(p) = prop else {
            return None;
        };
        let key = match &p.key {
            PropertyKey::StaticIdentifier(i) => i.name.as_str(),
            PropertyKey::StaticStringLiteral(s) => s.value.as_str()?,
            _ => return None,
        };
        if key == "__proto__" {
            return None;
        }
        fields.insert(key.into(), &p.value);
    }
    Some(fields)
}
