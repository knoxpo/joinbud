//! `joinbud delta explain` end to end: output, JSON and exit status.
use std::process::Command;

const FIXTURE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../delta-analysis/fixtures/invoice.ts"
);

fn joinbud(args: &[&str]) -> (bool, String, String) {
    let output = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .args(args)
        .output()
        .expect("joinbud runs");
    (
        output.status.success(),
        String::from_utf8(output.stdout).expect("utf-8"),
        String::from_utf8(output.stderr).expect("utf-8"),
    )
}

#[test]
fn explain_reports_findings_and_fails_on_errors() {
    let (ok, out, err) = joinbud(&["delta", "explain", FIXTURE]);
    assert!(!ok, "an error-level finding fails the command");
    assert!(out.contains(":24:31 error DELTA-001 "), "{out}");
    assert!(out.contains(":22:52 warning DELTA-002 "), "{out}");
    assert!(
        out.contains(":17:14 computed static, reads subtotal, discountMinor"),
        "{out}"
    );
    assert!(
        out.contains(":19:15 computed dynamic: `base` is read conditionally"),
        "{out}"
    );
    assert!(err.contains("1 error in Delta code"), "{err}");
}

#[test]
fn explain_json_is_machine_readable_and_warnings_alone_pass() {
    let (_, out, _) = joinbud(&["delta", "explain", "--json", FIXTURE]);
    assert!(
        out.contains(r#""plan":"static""#) && out.contains(r#""code":"DELTA-001""#),
        "{out}"
    );

    let clean = std::env::temp_dir().join(format!("delta-explain-{}.ts", std::process::id()));
    std::fs::write(
        &clean,
        "import { signal } from '@joinbud/delta';\nimport { collection } from '@joinbud/delta/collections';\n\
         const rate = signal(2);\nconst items = collection({ key: (row: { id: string }) => row.id });\n\
         export const scaled = items.sum(() => rate());\n",
    )
    .expect("write fixture");
    let (ok, out, _) = joinbud(&["delta", "explain", clean.to_str().expect("path")]);
    let _ = std::fs::remove_file(&clean);
    assert!(ok, "a warning does not fail the command");
    assert!(out.contains("warning DELTA-002"), "{out}");

    let (ok, _, err) = joinbud(&["delta", "explain"]);
    assert!(!ok && err.contains("usage: joinbud delta explain"), "{err}");
}
