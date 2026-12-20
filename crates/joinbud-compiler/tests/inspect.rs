//! Verify that the real compiler exposes the same saved TSX facts as the editor analyzer.
use joinbud_analysis::{ANALYZER_VERSION, analyze};
use joinbud_compiler::{read_frame, write_frame};
use serde_json::{Value, json};
use std::{
    path::Path,
    process::{Command, Stdio},
};

#[test]
fn native_compiler_inspect_matches_the_shared_analyzer_without_changing_metrics_reply() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_joinbud-compiler"))
        .arg("--stdio")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = child.stdout.take().unwrap();
    let source = "import '@joinbud/signals';\nconst el = <span />;";
    let expected = analyze(Path::new("view.tsx"), source);
    for (id, method) in ["hello", "analyze", "inspect"].iter().enumerate() {
        let req = json!({"protocol":1,"method":method,"sessionId":"test","requestId":id.to_string(),
            "sourceId":"view.tsx","sourceRevision":1,"buildGeneration":"test-build","environment":"client",
            "contentHash":"0".repeat(64),"optionsHash":"0".repeat(64),
            "payload":if id == 0 { json!({}) } else { json!({"source":source}) }});
        write_frame(&mut stdin, &serde_json::to_vec(&req).unwrap()).unwrap();
        let reply: Value =
            serde_json::from_slice(&read_frame(&mut stdout).unwrap().unwrap()).unwrap();
        assert_eq!(reply["requestId"], id.to_string());
        match id {
            0 => assert_eq!(reply["result"]["analyzerVersion"], ANALYZER_VERSION),
            1 => assert_eq!(
                reply["result"],
                json!({"utf8Bytes":expected.utf8_bytes,"lines":expected.lines})
            ),
            _ => assert_eq!(reply["result"]["imports"], json!(expected.imports)),
        }
    }
    drop(stdin);
    assert!(child.wait().unwrap().success());
}
