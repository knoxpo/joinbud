//! The command tree end to end: dispatch, help, suggestions, exit codes and `joinbud gate`.
use std::path::{Path, PathBuf};
use std::process::Command;

struct Outcome {
    code: i32,
    out: String,
    err: String,
}

fn joinbud(cwd: &Path, args: &[&str]) -> Outcome {
    let output = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .args(args)
        .current_dir(cwd)
        .env_remove("FORCE_COLOR")
        .output()
        .expect("joinbud runs");
    Outcome {
        code: output.status.code().expect("an exit code"),
        out: String::from_utf8(output.stdout).expect("utf-8"),
        err: String::from_utf8(output.stderr).expect("utf-8"),
    }
}

/// An empty directory without a `package.json`, removed at the end.
struct Scratch(PathBuf);
impl Scratch {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("joinbud-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&path).expect("scratch");
        Self(path)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn help_works_at_every_level_without_a_project() {
    let dir = Scratch::new("help");
    for (args, text) in [
        (&[][..], "Components"),
        (&["--help"], "joinbud <component> --help"),
        (&["gate", "--help"], "simulate"),
        (&["native", "-h"], "server build"),
        (&["routes", "help"], "inspect"),
        (&["gate", "publish", "--help"], "--lift-kill-switch"),
        (
            &["gate", "publish", "a", "b", "--help"],
            "joinbud gate publish <manifest>",
        ),
        (&["dev", "--help"], "joinbud app dev [options]"),
        (&["app", "dev", "-h"], "--bundler vite|bun"),
        (&["server", "--help"], "joinbud native server run"),
        (
            &["native", "server", "build", "--help"],
            "server build <entry>",
        ),
    ] {
        let Outcome { code, out, err } = joinbud(&dir.0, args);
        assert_eq!((code, err.as_str()), (0, ""), "{args:?}");
        assert!(out.contains(text), "{args:?}: {out}");
    }
}

#[test]
fn wrong_usage_exits_with_2_and_suggests_a_near_name() {
    let dir = Scratch::new("usage");
    std::fs::write(dir.0.join("package.json"), "{}").expect("write");
    for (args, text) in [
        (&["gat"][..], "Did you mean joinbud gate?"),
        (&["biuld"], "Did you mean joinbud build?"),
        (&["frobnicate"], "Unknown command joinbud frobnicate. Run"),
        (&["gate"], "Choose a command of joinbud gate."),
        (&["gate", "valdate"], "Did you mean joinbud gate validate?"),
        (
            &["native", "server", "biuld"],
            "Did you mean joinbud native server build?",
        ),
        (&["server"], "or joinbud native server run"),
        (&["lsp"], "joinbud lsp --stdio"),
        (&["routes", "generate", "x"], "Use joinbud routes"),
        (&["delta", "explain"], "usage: joinbud delta explain"),
        (&["compute", "check"], "usage: joinbud compute check"),
        (
            &["build", "--bundler", "webpack"],
            "Unknown bundler webpack",
        ),
        (&["check", "--fast"], "Unknown check option --fast"),
        (&["test", "x"], "Run joinbud test --help"),
        (&["dev", "--target", "ios"], "Unknown target ios"),
        (&["native", "dev", "--target", "web"], "Leave out --target"),
    ] {
        let Outcome { code, out, err } = joinbud(&dir.0, args);
        assert_eq!((code, out.as_str()), (2, ""), "{args:?}: {err}");
        assert!(err.contains(text), "{args:?}: {err}");
    }
}

#[test]
fn a_failure_exits_with_1_and_a_short_form_does_the_same_as_the_full_one() {
    let dir = Scratch::new("failure");
    std::fs::write(dir.0.join("package.json"), "{}").expect("write");
    for args in [
        &["check"][..],
        &["analyze"],
        &["test"],
        &["doctor", "--editor", "x"],
    ] {
        let short = joinbud(&dir.0, args);
        let full = joinbud(&dir.0, &[&["app"], args].concat());
        assert_eq!((short.code, &short.err), (full.code, &full.err), "{args:?}");
        assert_ne!(short.code, 0, "{args:?}");
    }
    assert_eq!(joinbud(&dir.0, &["analyze"]).code, 1);
    // `native build` is `build --target native`.
    let short = joinbud(&dir.0, &["build", "--target", "native"]);
    let full = joinbud(&dir.0, &["native", "build"]);
    assert_eq!((short.code, short.err), (1, full.err));
}

#[test]
fn gate_runs_the_projects_own_package_and_passes_on_its_exit_code() {
    let dir = Scratch::new("gate");
    let missing = joinbud(&dir.0, &["gate", "doctor"]);
    assert_eq!(missing.code, 1);
    assert!(missing.err.contains("npm install @joinbud/gate"));
    let json = joinbud(&dir.0, &["gate", "doctor", "--json"]);
    let report: serde_json::Value = serde_json::from_str(&json.err).expect("JSON");
    assert!(report["error"].is_string() && report["issues"].is_array());

    let package = dir.0.join("node_modules/@joinbud/gate/dist");
    std::fs::create_dir_all(&package).expect("package");
    std::fs::write(
        package.join("cli.js"),
        "const args = process.argv.slice(2);\nconsole.log(JSON.stringify(args));\n\
         console.error('explained');\nprocess.exit(Number(args[1]));\n",
    )
    .expect("write");
    // Found from a directory inside the project too, where relative paths still apply.
    let inside = dir.0.join("config");
    std::fs::create_dir_all(&inside).expect("directory");
    for code in [0, 1, 2] {
        let result = joinbud(&inside, &["gate", "generate", &code.to_string(), "a b"]);
        assert_eq!(result.code, code);
        assert_eq!(result.out, format!("[\"generate\",\"{code}\",\"a b\"]\n"));
        assert_eq!(result.err, "explained\n");
    }
}

#[test]
fn gate_init_prepares_a_directory_once_and_needs_nothing_installed() {
    let dir = Scratch::new("init");
    let read = |file: &str| std::fs::read_to_string(dir.0.join(file)).expect(file);
    assert_eq!(joinbud(&dir.0, &["gate", "init", "x"]).code, 2);
    std::fs::write(
        dir.0.join("package.json"),
        r#"{"name":"@acme/shop","type":"module","devDependencies":{"typescript":"6"}}"#,
    )
    .expect("write");
    std::fs::write(dir.0.join("pnpm-lock.yaml"), "").expect("write");
    let first = joinbud(&dir.0, &["gate", "init"]);
    assert_eq!((first.code, first.err.as_str()), (0, ""));
    assert!(
        first.out.contains("pnpm add @joinbud/gate"),
        "{}",
        first.out
    );
    assert!(
        first
            .out
            .contains("validate gate/features.ts gate/draft.json")
    );
    let draft: serde_json::Value = serde_json::from_str(&read("gate/draft.json")).expect("JSON");
    assert_eq!(draft["project"], "@acme/shop");

    std::fs::write(dir.0.join("gate/draft.json"), "mine").expect("write");
    let again = joinbud(&dir.0, &["gate", "init"]);
    assert_eq!(again.code, 1);
    assert!(again.err.contains("already exists"), "{}", again.err);
    assert_eq!(read("gate/draft.json"), "mine");

    let common = dir.0.join("common");
    std::fs::create_dir(&common).expect("directory");
    std::fs::write(common.join("package.json"), r#"{"type":"commonjs"}"#).expect("write");
    std::fs::write(common.join("tsconfig.json"), "{}").expect("write");
    assert_eq!(joinbud(&common, &["gate", "init"]).code, 0);
    assert!(common.join("gate/features.mts").is_file());

    // Without TypeScript or a package.json.
    let plain = dir.0.join("plain");
    std::fs::create_dir(&plain).expect("directory");
    let report = joinbud(&plain, &["gate", "init", "--json"]);
    let report: serde_json::Value = serde_json::from_str(&report.out).expect("JSON");
    assert_eq!(report["files"][0], "gate/features.mjs");
    assert!(read("plain/gate/draft.json").contains("\"project\": \"plain\""));
}

#[test]
fn gate_serves_and_backs_up_without_a_project() {
    let dir = Scratch::new("serve");
    for args in [
        &["gate", "serve", "--port", "1"][..],
        &["gate", "serve", "--listen", "0.0.0.0:0"],
        &["gate", "backup"],
    ] {
        assert_eq!(joinbud(&dir.0, args).code, 2, "{args:?}");
    }
    assert_eq!(joinbud(&dir.0, &["gate", "backup", "copy.db"]).code, 1);

    let mut server = Command::new(env!("CARGO_BIN_EXE_joinbud"))
        .args(["gate", "serve", "--listen", "127.0.0.1:0"])
        .current_dir(&dir.0)
        .stdout(std::process::Stdio::piped())
        .spawn()
        .expect("joinbud runs");
    let mut first = String::new();
    // Kept until the end, because the server prints more after the first line.
    let mut output = std::io::BufReader::new(server.stdout.take().expect("stdout"));
    std::io::BufRead::read_line(&mut output, &mut first).expect("the address");
    let backup = joinbud(&dir.0, &["gate", "backup", "copy.db"]);
    server.kill().expect("stop");
    server.wait().expect("stopped");
    assert!(first.contains("http://localhost:"), "{first}");
    assert_eq!((backup.code, backup.err.as_str()), (0, ""));
    assert!(dir.0.join("copy.db").is_file());
}
