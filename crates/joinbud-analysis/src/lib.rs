//! Static facts shared by the native compiler and interactive editor analysis.
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]

/// Compatibility version of the serialized analyzer facts exposed to tooling.
pub const ANALYZER_VERSION: u32 = 1;

use oxc_allocator::Allocator;
use oxc_ast::ast::Statement;
use oxc_parser::Source;
use oxc_span::SourceType;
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

/// Inspect a TS, TSX or JavaScript source without resolving or executing its imports.
/// Only static import declarations on a syntactically complete module produce confirmed facts.
pub fn analyze(path: &Path, text: &str) -> Analysis {
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(path).unwrap_or_else(|_| SourceType::tsx());
    let parsed = Source::from_str(text, source_type, &allocator).parse();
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
    use super::*;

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
