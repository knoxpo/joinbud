//! CMP-03, CMP-04 and the DELTA-00x checks: what the analyzer reports, and what it refuses to
//! guess about.
use delta_analysis::{Plan, Severity, analyze, render};
use std::path::Path;

fn report(source: &str) -> delta_analysis::Report {
    analyze(Path::new("fixture.ts"), source)
}
fn plans(source: &str) -> Vec<Plan> {
    report(source)
        .computeds
        .into_iter()
        .map(|c| c.plan)
        .collect()
}
fn codes(source: &str) -> Vec<&'static str> {
    report(source)
        .findings
        .into_iter()
        .map(|f| f.code)
        .collect()
}
fn fixed(names: &[&str]) -> Plan {
    Plan::Static {
        dependencies: names.iter().map(|n| n.to_string()).collect(),
    }
}
fn dynamic(source: &str) -> Vec<String> {
    match plans(source).pop() {
        Some(Plan::Dynamic { reasons }) => reasons,
        other => panic!("expected a dynamic plan, got {other:?}"),
    }
}

const HEAD: &str = "import { signal, computed, effect } from '@joinbud/delta';\n\
                    import { collection } from '@joinbud/delta/collections';\n\
                    const price = signal(100);\nconst quantity = signal(5);\n";

#[test]
fn a_computed_with_unconditional_reads_is_static() {
    let source = format!("{HEAD}const subtotal = computed(() => price() * quantity() + price());");
    assert_eq!(plans(&source), [fixed(&["price", "quantity"])]);
    // A computed over another computed, and pure Math, stay static.
    let source = format!(
        "{HEAD}const base = computed(() => price() * quantity());\n\
         const tax = computed(function () {{ return Math.round(base() * 0.18); }});"
    );
    assert_eq!(
        plans(&source),
        [fixed(&["price", "quantity"]), fixed(&["base"])]
    );
}

#[test]
fn conditional_reads_and_unknown_calls_are_dynamic() {
    let reasons = dynamic(&format!(
        "{HEAD}const wholesale = signal(false);\n\
         const amount = computed(() => (wholesale() ? price() : quantity()));"
    ));
    assert_eq!(
        reasons,
        [
            "`price` is read conditionally",
            "`quantity` is read conditionally"
        ]
    );
    for (body, expected) in [
        ("price() && quantity()", "`quantity` is read conditionally"),
        (
            "{ if (price() > 1) return quantity(); return 0; }",
            "`quantity` is read conditionally",
        ),
        (
            "{ let t = 0; for (const x of [1]) t += price(); return t; }",
            "`price` is read conditionally",
        ),
        ("helper(price())", "calls `helper`, which may read signals"),
        (
            "price().toFixed(2)",
            "calls `.toFixed(...)`, which may read signals",
        ),
        ("[1].map(() => price())", "`price` is read conditionally"),
        ("42", "reads no signal that is bound in this module"),
    ] {
        let reasons = dynamic(&format!(
            "{HEAD}declare function helper(n: number): number;\nconst c = computed(() => {body});"
        ));
        assert!(reasons.iter().any(|r| r == expected), "{body}: {reasons:?}");
    }
}

#[test]
fn only_real_delta_imports_are_recognised() {
    // A local function with the same name is not Delta's.
    assert!(
        plans("function computed(f: () => number) { return f; }\nconst c = computed(() => 1);")
            .is_empty()
    );
    assert!(
        plans("import { computed } from 'other-library';\nconst c = computed(() => 1);").is_empty()
    );
    // A parameter that shadows the import is not Delta's either.
    let source = format!(
        "{HEAD}function build(computed: (f: () => number) => number) {{ return computed(() => price()); }}"
    );
    assert!(plans(&source).is_empty());
    // A type-only import brings no runtime binding.
    assert!(plans("import type { computed } from '@joinbud/delta';\ndeclare const computed: any;\ncomputed(() => 1);").is_empty());
    // Renamed and namespace imports are followed.
    let renamed = "import { signal as s, computed as derive } from '@joinbud/delta';\nconst a = s(1);\nconst b = derive(() => a());";
    assert_eq!(plans(renamed), [fixed(&["a"])]);
    let namespace = "import * as delta from '@joinbud/delta';\nconst a = delta.signal(1);\nconst b = delta.computed(() => a());";
    assert_eq!(plans(namespace), [fixed(&["a"])]);
    // A reassignable binding may hold anything later: its call is an unknown call.
    let reasons = dynamic(
        "import { signal, computed } from '@joinbud/delta';\nlet a = signal(1);\nconst b = computed(() => a());",
    );
    assert_eq!(reasons, ["calls `a`, which may read signals"]);
    // A signal shadowed by a local of the same name is not read.
    let shadowed = format!(
        "{HEAD}const c = computed(() => {{ const price = () => 1; return price() + quantity(); }});"
    );
    assert_eq!(
        dynamic(&shadowed),
        ["calls `price`, which may read signals"]
    );
}

#[test]
fn run_time_errors_are_reported_before_run_time() {
    let items = format!(
        "{HEAD}const items = collection({{ key: (row: {{ id: string; n: number }}) => row.id }});\n\
         const big = items.filter((row) => row.n > 2);\n"
    );
    // DELTA-001: an operator created inside a tracked callback, on a collection or a view.
    assert_eq!(
        codes(&format!(
            "{items}const c = computed(() => items.filter((row) => row.n > 1).size());"
        )),
        ["DELTA-001"]
    );
    assert_eq!(
        codes(&format!(
            "{items}effect(() => {{ big.groupBy((row) => row.id); }});"
        )),
        ["DELTA-001"]
    );
    assert!(codes(&format!("{items}const total = items.sum((row) => row.n);\nconst c = computed(() => total() + big.size());")).is_empty());
    // DELTA-002: a selector that reads a signal; `peek` and captured values are fine.
    let selector = format!(
        "{items}const a = items.sum((row) => row.n * price());\nconst b = big.groupBy((row) => (quantity() ? row.id : '')).count();"
    );
    let found = report(&selector).findings;
    assert_eq!(
        found.iter().map(|f| f.code).collect::<Vec<_>>(),
        ["DELTA-002", "DELTA-002"]
    );
    assert!(found.iter().all(|f| f.severity == Severity::Warning));
    assert!(found[0].message.contains("`price`"));
    assert!(codes(&format!("{items}const rate = price.peek();\nconst a = items.sum((row) => row.n * rate * price.peek());")).is_empty());
    // DELTA-003: an async computed.
    assert_eq!(
        codes(&format!("{HEAD}const c = computed(async () => price());")),
        ["DELTA-003"]
    );
    // DELTA-004: a write inside a computed; an effect may write.
    assert_eq!(
        codes(&format!(
            "{HEAD}const c = computed(() => {{ quantity.set(1); return price(); }});"
        )),
        ["DELTA-004"]
    );
    assert!(
        codes(&format!(
            "{HEAD}effect(() => {{ quantity.update((n) => n + price()); }});"
        ))
        .is_empty()
    );
}

#[test]
fn positions_point_at_user_source_and_unparsable_files_report_nothing() {
    let source = "import { signal, computed } from '@joinbud/delta';\n\nconst naïve = signal(1);\n  const c = computed(async () => naïve());\n";
    let report = report(source);
    assert_eq!(
        (report.computeds[0].line, report.computeds[0].column),
        (4, 13)
    );
    // The column counts characters, not bytes: `naïve` on line 3 is five characters.
    assert_eq!(
        (report.findings[0].line, report.findings[0].column),
        (4, 22)
    );
    let text = render("src/a.ts", &report);
    assert!(text.starts_with("src/a.ts:4:22 error DELTA-003 "), "{text}");
    assert!(text.contains("src/a.ts:4:13 computed dynamic: "), "{text}");

    let broken = super_broken();
    assert!(!broken.parsed && broken.findings.is_empty() && broken.computeds.is_empty());
    assert_eq!(
        render("b.ts", &broken),
        "b.ts: not analyzed (syntax error)\n"
    );
    // A file that does not import Delta is parsed and left alone.
    let other = analyze(
        Path::new("c.tsx"),
        "export const App = () => <div>{1}</div>;",
    );
    assert!(other.parsed && other.findings.is_empty() && other.computeds.is_empty());
}

fn super_broken() -> delta_analysis::Report {
    report("import { computed } from '@joinbud/delta';\nconst = computed(() => ;")
}
