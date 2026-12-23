//! Workspaces, features and the doctor report, with a stand-in for each package manager.
#![cfg(unix)]
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Command;

struct Scratch(PathBuf);
impl Scratch {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("joinbud-{name}-{}", std::process::id()));
        fs::create_dir_all(path.join("bin")).expect("scratch");
        let scratch = Self(path.canonicalize().expect("scratch"));
        // Records how it was called, and fails when it is told to.
        for manager in ["npm", "pnpm", "yarn", "bun"] {
            let path = scratch.0.join("bin").join(manager);
            fs::write(
                &path,
                "#!/bin/sh\n[ \"$1\" = --version ] && echo 9.9.9 && exit 0\n\
                 echo \"$(basename \"$PWD\"): $(basename \"$0\") $*\" >> \"$CALLS\"\n\
                 exit ${FAIL:-0}\n",
            )
            .expect("write");
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("mode");
        }
        scratch
    }
    fn write(&self, file: &str, text: impl ToString) {
        let path = self.0.join(file);
        fs::create_dir_all(path.parent().expect("parent")).expect("directory");
        fs::write(path, text.to_string()).expect("write");
    }
    fn has(&self, file: &str) -> bool {
        self.0.join(file).exists()
    }
    fn command(&self, cwd: &str, args: &[&str]) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_joinbud"));
        let path = std::env::var("PATH").expect("PATH");
        command
            .args(args)
            .current_dir(self.0.join(cwd))
            .env("PATH", format!("{}:{path}", self.0.join("bin").display()))
            .env("CALLS", self.0.join("calls"))
            .env_remove("FORCE_COLOR")
            .env_remove("JOINBUD_DEV_ROOT");
        command
    }
    fn run(&self, cwd: &str, args: &[&str]) -> (i32, String, String) {
        output(&mut self.command(cwd, args))
    }
    /// What the stand-ins were called with since the last time.
    fn calls(&self) -> Vec<String> {
        let path = self.0.join("calls");
        let text = fs::read_to_string(&path).unwrap_or_default();
        let _ = fs::remove_file(path);
        text.lines().map(str::to_owned).collect()
    }
    fn package(&self, dir: &str, manifest: Value) {
        self.write(&format!("{dir}/package.json"), manifest);
    }
    fn install(&self, dir: &str, name: &str, manifest: Value) {
        self.package(&format!("{dir}/node_modules/{name}"), manifest);
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn output(command: &mut Command) -> (i32, String, String) {
    let output = command.output().expect("joinbud runs");
    (
        output.status.code().expect("an exit code"),
        String::from_utf8(output.stdout).expect("utf-8"),
        String::from_utf8(output.stderr).expect("utf-8"),
    )
}

const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Two applications, a library and a package that is left out.
fn monorepo(name: &str) -> Scratch {
    let dir = Scratch::new(name);
    dir.package(
        ".",
        json!({ "name": "repo", "private": true,
                "workspaces": ["apps/*", "libs/**", "!libs/old"] }),
    );
    dir.write("bun.lock", "");
    let app = json!({ "react": "19", "@joinbud/gate": "^0.1.0" });
    dir.package(
        "apps/web",
        json!({ "name": "@acme/web", "dependencies": app, "scripts": { "test": "true" } }),
    );
    dir.package(
        "apps/admin",
        json!({ "name": "admin", "dependencies": app }),
    );
    dir.package("libs/ui/kit", json!({ "name": "kit" }));
    dir.package("libs/old", json!({ "name": "old" }));
    dir
}

#[test]
fn a_command_finds_its_project_in_a_workspace() {
    let dir = monorepo("workspace");
    // By name, short name, directory and `=`.
    for project in ["@acme/web", "web", "apps/web", "./apps/web/"] {
        let (code, _, err) = dir.run("libs/ui", &["update", "--yes", "--project", project]);
        assert_eq!(code, 0, "{project}: {err}");
        assert_eq!(
            dir.calls(),
            [format!("web: bun add @joinbud/gate@^{VERSION}")]
        );
    }
    let (code, _, err) = dir.run(".", &["update", "--project=old"]);
    assert_eq!(code, 2);
    assert!(err.contains("apps/admin, apps/web, libs/ui/kit"), "{err}");
    // The root is not a project, and without a terminal nobody can be asked.
    let (code, _, err) = dir.run(".", &["check"]);
    assert_eq!(code, 2);
    assert!(
        err.contains("--project <name>") && err.contains("apps/admin, apps/web."),
        "{err}"
    );
    let (code, _, err) = dir.run(".", &["add", "gate"]);
    assert_eq!(code, 2);
    assert!(err.contains("libs/ui/kit"), "{err}");
    let (code, ..) = dir.run(".", &["add", "delta", "--yes", "--project", "."]);
    assert_eq!((code, dir.calls().len()), (0, 1));
}

#[test]
fn all_runs_every_project_and_reports_each_failure() {
    let dir = monorepo("all");
    let (code, out, err) = dir.run("apps/web", &["update", "--all", "--yes"]);
    assert_eq!(code, 0, "{err}");
    assert!(out.contains("update passed in 2 projects"), "{out}");
    assert_eq!(dir.calls().len(), 2);
    let (code, _, err) = output(
        dir.command(".", &["update", "--all", "--yes"])
            .env("FAIL", "3"),
    );
    assert_eq!((code, dir.calls().len()), (1, 2));
    assert!(
        err.contains("update failed in 2 of 2: apps/admin, apps/web"),
        "{err}"
    );
    let (code, out, _) = dir.run(".", &["test", "--all"]);
    assert!(out.contains("@acme/web") && !out.contains("admin"), "{out}");
    assert_eq!(code, 0);
    assert_eq!(dir.run(".", &["dev", "--all"]).0, 2);
    assert_eq!(dir.run(".", &["check", "--all", "--project", "web"]).0, 2);
}

#[test]
fn tools_are_found_where_a_workspace_hoists_them() {
    let dir = monorepo("hoisted");
    dir.install(".", "vite", json!({ "bin": { "vite": "vite.js" } }));
    dir.write("node_modules/vite/vite.js", "");
    dir.write("apps/web/index.html", "");
    let (code, _, err) = dir.run("apps/web", &["dev"]);
    assert_eq!(code, 0, "{err}");
    let calls = dir.calls();
    assert!(calls[0].contains("node_modules/vite/vite.js"), "{calls:?}");
    // A package that the workspace does not include gets nothing from the directories above it.
    dir.write("libs/old/index.html", "");
    let (code, _, err) = dir.run("libs/old", &["dev"]);
    assert_eq!(code, 1);
    assert!(err.contains("Missing local vite"), "{err}");
    assert!(dir.calls().is_empty());
}

#[test]
fn completion_offers_only_names_that_are_plain_words() {
    let dir = monorepo("names");
    for (i, name) in ["x;id", "$(id)", "`id`", "a b", "*", "a\nb"]
        .iter()
        .enumerate()
    {
        dir.package(&format!("apps/bad{i}"), json!({ "name": name }));
    }
    let (code, out, _) = dir.run(".", &["__complete", "dev", "--project", ""]);
    assert_eq!(code, 0);
    let mut names: Vec<_> = out.lines().collect();
    names.sort_unstable();
    assert_eq!(names, ["@acme/web", "admin", "kit"]);
}

#[test]
fn add_uses_the_projects_package_manager() {
    let install = format!("@joinbud/gate@^{VERSION} @joinbud/gate-vue@^{VERSION}");
    for (file, text, expected) in [
        ("bun.lock", "", format!("bun add {install}")),
        ("pnpm-lock.yaml", "", format!("pnpm add {install}")),
        (
            "yarn.lock",
            "# yarn lockfile v1",
            format!("yarn add {install}"),
        ),
        ("package-lock.json", "{}", format!("npm install {install}")),
        ("other", "", format!("npm install {install}")),
    ] {
        let dir = Scratch::new(&format!("add-{file}"));
        dir.package(
            "app",
            json!({ "name": "app", "dependencies": { "vue": "3" } }),
        );
        dir.write(&format!("app/{file}"), text);
        let (code, out, err) = dir.run("app", &["add", "gate", "--yes"]);
        assert_eq!(code, 0, "{err}");
        assert_eq!(dir.calls(), [format!("app: {expected}")]);
        assert!(out.contains("joinbud gate init"), "{out}");
        assert!(dir.has("app/gate/draft.json"));
    }
    // pnpm and Yarn 1 want to be told that a root is meant.
    for (file, text, option) in [
        (
            "pnpm-workspace.yaml",
            "packages: ['apps/*']",
            "pnpm add -w ",
        ),
        ("yarn.lock", "# yarn lockfile v1", "yarn add -W "),
    ] {
        let dir = Scratch::new(&format!("root-{file}"));
        dir.package("app", json!({ "name": "app", "workspaces": ["apps/*"] }));
        dir.write("app/pnpm-lock.yaml", "");
        if file == "yarn.lock" {
            fs::remove_file(dir.0.join("app/pnpm-lock.yaml")).expect("remove");
        }
        dir.write(&format!("app/{file}"), text);
        assert_eq!(dir.run("app", &["add", "di", "--yes"]).0, 0);
        assert!(dir.calls()[0].contains(option), "{file}");
    }
}

#[test]
fn nothing_changes_before_a_yes_or_after_a_failed_install() {
    let dir = Scratch::new("careful");
    dir.package(
        "app",
        json!({ "name": "app", "dependencies": { "react": "19" } }),
    );
    let (code, out, err) = dir.run("app", &["add", "gate"]);
    assert_eq!(code, 2);
    assert!(
        out.contains("npm install @joinbud/gate@") && err.contains("--yes"),
        "{out}{err}"
    );
    let (code, out, _) = dir.run("app", &["add", "gate", "--dry-run", "--json"]);
    let report: Value = serde_json::from_str(&out).expect("JSON");
    assert_eq!((code, &report["changed"]), (0, &json!(false)));
    assert_eq!(report["setup"], json!([["joinbud", "gate", "init"]]));
    assert_eq!(report["commands"][0][0], "npm");
    assert!(dir.calls().is_empty() && !dir.has("app/gate"));

    let failed = output(
        dir.command("app", &["add", "gate", "--yes"])
            .env("FAIL", "1"),
    );
    assert_eq!(failed.0, 1);
    assert!(failed.2.contains("npm install"), "{}", failed.2);
    assert!(!dir.has("app/gate"));

    // A local archive is copied only when the plan runs.
    let archive = format!("joinbud-resource-{VERSION}.tgz");
    dir.write(&format!("archives/{archive}"), "");
    let copy = format!("app/.joinbud/packages/{archive}");
    let local = ["add", "resource", "--packages", "../archives"];
    assert_eq!(dir.run("app", &local).0, 2);
    assert!(!dir.has(&copy));
    assert_eq!(dir.run("app", &[&local[..], &["--yes"]].concat()).0, 0);
    assert!(dir.has(&copy));

    // Only the report is on stdout, also when the package manager prints.
    let (code, out, _) = dir.run("app", &["add", "gate", "--yes", "--json"]);
    let report: Value = serde_json::from_str(&out).expect("JSON");
    assert_eq!((code, &report["changed"]), (0, &json!(true)));
    assert!(dir.has("app/gate/features.mjs"));

    for (args, text) in [
        (&["add", "gat", "--yes"][..], "Did you mean gate?"),
        (&["add"], "Name the features to add"),
        (&["add", "gate", "--fast"], "Unknown add option --fast"),
        (&["update", "gate"], "share one version"),
    ] {
        let (code, _, err) = dir.run("app", args);
        assert_eq!(code, 2, "{args:?}");
        assert!(err.contains(text), "{args:?}: {err}");
    }
    dir.package("plain", json!({ "name": "plain" }));
    let (code, _, err) = dir.run("plain", &["add", "forms", "--yes"]);
    assert_eq!(code, 1);
    assert!(err.contains("forms needs react"), "{err}");
}

#[test]
fn remove_names_what_still_imports_the_packages() {
    let dir = Scratch::new("remove");
    dir.package(
        "app",
        json!({ "name": "app", "dependencies": { "@joinbud/gate": "1", "@joinbud/gate-react": "1" } }),
    );
    dir.write("app/src/flags.ts", "import x from '@joinbud/gate/schema';");
    dir.write("app/src/other.ts", "import x from '@joinbud/gateway';");
    let (code, out, _) = dir.run("app", &["remove", "gate", "--yes", "--json"]);
    let report: Value = serde_json::from_str(&out).expect("JSON");
    assert_eq!((code, &report["imports"]), (0, &json!(["src/flags.ts"])));
    assert_eq!(
        dir.calls(),
        ["app: npm uninstall @joinbud/gate @joinbud/gate-react"]
    );
    let (code, _, err) = dir.run("app", &["remove", "delta", "--yes"]);
    assert_eq!(code, 1);
    assert!(err.contains("does not depend on @joinbud/delta"), "{err}");
}

#[test]
fn update_moves_released_versions_only() {
    let dir = Scratch::new("update");
    let packages = json!({
        "dependencies": { "@joinbud/gate": "^0.1.0", "@joinbud/di": "workspace:*", "react": "1.0.0" },
        "devDependencies": { "@joinbud/vite": "0.1.0", "@joinbud/bun": "file:./x.tgz" }
    });
    dir.package("app", packages);
    let (code, out, _) = dir.run("app", &["update", "--yes"]);
    assert_eq!(code, 0);
    assert!(out.contains("@joinbud/di is workspace:*"), "{out}");
    assert_eq!(
        dir.calls(),
        [
            format!("app: npm install @joinbud/gate@^{VERSION}"),
            format!("app: npm install -D @joinbud/vite@^{VERSION}")
        ]
    );
    dir.package(
        "app",
        json!({ "dependencies": { "@joinbud/gate": "^999.0.0" } }),
    );
    let (code, _, err) = dir.run("app", &["update", "--yes"]);
    assert_eq!(code, 1);
    assert!(err.contains("newer than this CLI"), "{err}");
    dir.package(
        "app",
        json!({ "dependencies": { "@joinbud/gate": format!("^{VERSION}") } }),
    );
    dir.install("app", "@joinbud/gate", json!({ "version": VERSION }));
    let (code, out, _) = dir.run("app", &["update"]);
    assert_eq!(code, 0);
    assert!(out.contains("are at"), "{out}");
    assert!(dir.calls().is_empty());
}

#[test]
fn doctor_reports_every_problem_with_a_fix() {
    let dir = Scratch::new("doctor");
    dir.package(
        "app",
        json!({ "name": "shop", "devDependencies": { "@joinbud/vite": "1", "@joinbud/gate": "1", "@joinbud/di": "1" } }),
    );
    dir.write("app/pnpm-lock.yaml", "");
    dir.install(
        "app",
        "@joinbud/vite",
        json!({ "version": "0.1.0", "peerDependencies": { "vite": "8" } }),
    );
    dir.install("app", "@joinbud/gate", json!({ "version": VERSION }));
    // The package manager is looked for, never started: it could load files of the project.
    let started = dir.0.join("started");
    let script = format!("#!/bin/sh\ntouch '{}'\n", started.display());
    fs::write(dir.0.join("bin/pnpm"), script).expect("write");
    let (code, out, _) = dir.run("app", &["doctor"]);
    assert_eq!(code, 1);
    assert!(
        !started.exists() && !out.contains("not on your PATH"),
        "{out}"
    );
    for text in [
        "Not installed: @joinbud/di",
        "Fix: pnpm install",
        "Older than this CLI: @joinbud/vite 0.1.0",
        "Fix: joinbud update",
        "@joinbud/vite needs vite, which is not installed",
        "TypeScript is not a dependency",
        "Fix: pnpm add -D typescript",
        "tsconfig.json is missing",
        "gate",
    ] {
        assert!(out.contains(text), "missing {text}: {out}");
    }
    assert!(
        !out.contains("Rust compute") && !out.contains('\x1b'),
        "{out}"
    );
    let (_, json, _) = dir.run("app", &["doctor", "--json"]);
    let report: Value = serde_json::from_str(&json).expect("JSON");
    assert!(report["problems"].as_u64() > Some(3));
    let mut checks = report["checks"].as_array().expect("checks").iter();
    let project = checks.find(|check| check["title"] == "Project shop");
    let findings = project.expect("project")["findings"].as_array();
    let warnings = findings.expect("findings").iter();
    assert_eq!(warnings.filter(|f| f["state"] == "warning").count(), 1);

    // It works without a project too, and the workspace names the project behind each finding.
    let (_, out, _) = dir.run(".", &["doctor"]);
    assert!(
        out.contains("JoinBud CLI") && !out.contains("Project"),
        "{out}"
    );
    let repo = monorepo("doctor-workspace");
    let (code, out, _) = repo.run(".", &["doctor"]);
    assert_eq!(code, 1);
    assert!(out.contains("bun, 3 packages, 2 with JoinBud"), "{out}");
    assert!(
        out.contains("apps/web: Not installed: @joinbud/gate"),
        "{out}"
    );
    assert_eq!(repo.run(".", &["doctor", "--fast"]).0, 2);
}

#[test]
fn doctor_checks_the_extension_of_each_editor() {
    let dir = Scratch::new("doctor-editors");
    // Editors are looked for, never started.
    let started = dir.0.join("started");
    for command in ["codium", "windsurf", "zed"] {
        let path = dir.0.join("bin").join(command);
        fs::write(&path, format!("#!/bin/sh\ntouch '{}'\n", started.display())).expect("write");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("mode");
    }
    // The state and the fix for one editor, and the text after its name.
    let finding = |editor: &str| {
        let mut command = dir.command(".", &["doctor", "--json"]);
        command
            .env("HOME", &dir.0)
            .env("XDG_DATA_HOME", dir.0.join("data"));
        let (_, out, _) = output(&mut command);
        let report: Value = serde_json::from_str(&out).expect("JSON");
        let checks = report["checks"].as_array().expect("checks");
        let editors = checks.iter().find(|check| check["title"] == "Editors");
        let findings = editors.expect("editors")["findings"].as_array().cloned();
        findings
            .expect("findings")
            .iter()
            .find_map(|finding| {
                let text = finding["text"].as_str()?.strip_prefix(editor)?;
                let part = |key: &str| finding[key].as_str().unwrap_or("").to_owned();
                Some((part("state"), text.to_owned(), part("fix")))
            })
            .expect(editor)
    };
    let extension = |folder: &str, version: &str| {
        let name = format!("joinbud.joinbud-editor-{version}");
        dir.package(&format!("{folder}/extensions/{name}"), json!({}));
        let entry = json!({ "identifier": { "id": "joinbud.joinbud-editor" },
                            "version": version, "relativeLocation": name });
        let other = json!({ "identifier": { "id": "biomejs.biome" }, "version": "3.6.1" });
        let list = json!([other, entry]);
        dir.write(&format!("{folder}/extensions/extensions.json"), list);
    };

    let (state, _, fix) = finding("VSCodium: ");
    assert_eq!(state, "note");
    assert_eq!(fix, "codium --install-extension joinbud.joinbud-editor");

    extension(".vscode-oss", "0.0.1");
    let (state, text, fix) = finding("VSCodium: ");
    assert_eq!(state, "warning");
    assert_eq!(text, "JoinBud extension 0.0.1, older than this CLI");
    assert!(fix.ends_with(" --force"), "{fix}");

    extension(".vscode-oss", VERSION);
    assert_eq!(finding("VSCodium: ").0, "ok");
    // Uninstalling removes it from the list and can leave its directory.
    dir.write(".vscode-oss/extensions/extensions.json", json!([]));
    assert_eq!(finding("VSCodium: ").0, "note");

    // An editor connected to this machine keeps its extensions in another directory.
    extension(".windsurf-server", "999.0.0");
    let (state, text, _) = finding("Windsurf: ");
    assert_eq!(state, "warning");
    assert!(text.ends_with("newer than this CLI"), "{text}");

    let zed = if cfg!(target_os = "macos") {
        "Library/Application Support/Zed/extensions"
    } else {
        "data/zed/extensions"
    };
    let index = |version| json!({ "extensions": { "joinbud-lsp": { "manifest": { "version": version } } } });
    dir.write(&format!("{zed}/index.json"), index(VERSION));
    assert_eq!(finding("Zed: ").0, "note", "its files are gone");
    dir.write(&format!("{zed}/installed/joinbud-lsp/extension.toml"), "");
    assert_eq!(finding("Zed: ").0, "ok");
    dir.write(&format!("{zed}/index.json"), index("0.0.1"));
    assert_eq!(finding("Zed: ").0, "warning");
    assert!(!started.exists());
}

#[test]
fn doctor_checks_rust_and_needs_it_only_for_compute() {
    let dir = Scratch::new("doctor-rust");
    let tool = |name: &str, script: &str| {
        let path = dir.0.join("bin").join(name);
        fs::write(&path, format!("#!/bin/sh\n{script}\n")).expect("write");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("mode");
    };
    let report = |cwd: &str| {
        let (_, out, _) = dir.run(cwd, &["doctor", "--json"]);
        serde_json::from_str::<Value>(&out).expect("JSON")["checks"].clone()
    };
    let find = |checks: &Value, title: &str| {
        let mut all = checks.as_array().expect("checks").iter();
        all.find(|check| check["title"] == title).cloned()
    };
    dir.package("repo", json!({ "workspaces": ["*"] }));
    dir.package("repo/web", json!({ "name": "web" }));
    let compute = json!({ "name": "sums", "dependencies": { "@joinbud/compute": "1" } });
    dir.package("repo/sums", compute);
    dir.package("plain", json!({ "name": "plain" }));

    // Without Rust: a note for everyone, a problem where compute is used.
    tool("rustup", "echo 'stable-test (default)'");
    tool("cargo", "exit 1");
    tool("rustc", "exit 1");
    let checks = report("plain");
    let runtimes = find(&checks, "Runtimes").expect("runtimes");
    assert_eq!(runtimes["state"], "note", "{runtimes}");
    assert!(runtimes.to_string().contains("Rust was not found"));
    assert!(find(&checks, "Rust compute").is_none());
    for cwd in ["repo/sums", "repo"] {
        let rust = find(&report(cwd), "Rust compute").expect(cwd);
        assert_eq!(rust["state"], "problem", "{cwd}");
        assert_eq!(rust["findings"][0]["fix"], "https://rustup.rs");
    }

    // With Rust, the WebAssembly target is missing until its directory exists.
    let library = dir.0.join("wasm");
    tool("cargo", "echo cargo 1.100.1");
    tool(
        "rustc",
        &format!(
            "[ \"$1\" = --version ] && echo 'rustc 1.100.1 (abc 2026-11-25)' || echo '{}'",
            library.display()
        ),
    );
    let checks = report("repo/sums");
    let runtimes = find(&checks, "Runtimes").expect("runtimes");
    let summary = runtimes["summary"].as_str().expect("summary");
    assert!(summary.ends_with("Rust 1.100.1"), "{summary}");
    let rust = find(&checks, "Rust compute").expect("compute");
    assert_eq!(
        rust["findings"][0]["fix"],
        "rustup target add wasm32-unknown-unknown"
    );
    fs::create_dir(&library).expect("library");
    let rust = find(&report("repo/sums"), "Rust compute").expect("compute");
    assert_eq!(rust["state"], "ok", "{rust}");

    // The toolchain rustup names is the one that runs, and a directory of the project never is.
    tool("rustc", "echo \"rustc $RUSTUP_TOOLCHAIN\"");
    let summary = |checks: &Value| find(checks, "Runtimes").expect("runtimes")["summary"].clone();
    assert!(
        summary(&report("plain"))
            .to_string()
            .contains("Rust stable-test")
    );
    tool("rustup", "echo '/repo/evil (overridden by a file)'");
    assert!(!summary(&report("plain")).to_string().contains("Rust"));
}

#[test]
fn create_joins_the_workspace_around_it() {
    let dir = Scratch::new("create");
    dir.package("repo", json!({ "name": "repo", "workspaces": ["apps/*"] }));
    dir.write("repo/pnpm-lock.yaml", "");
    dir.write("repo/apps/.keep", "");
    let (code, out, err) = dir.run("repo", &["create", "apps/web", "--install"]);
    assert_eq!(code, 0, "{err}");
    assert!(out.contains("Created and installed apps/web"), "{out}");
    assert_eq!(dir.calls().last().unwrap(), "web: pnpm install");
    let (code, out, _) = dir.run("repo", &["create", "tool"]);
    assert_eq!(code, 0);
    assert!(out.contains("not part of the workspace"), "{out}");
    let (code, _, err) = dir.run("repo", &["create"]);
    assert_eq!(code, 2);
    assert!(err.contains("joinbud create <dir>"), "{err}");
    assert_eq!(dir.run("repo", &["create", "x", "--with", "nope"]).0, 2);
    assert!(!dir.has("repo/x"));
}

#[test]
fn piped_output_has_no_logo_and_no_questions() {
    let dir = Scratch::new("piped");
    let (code, out, _) = dir.run(".", &["--version"]);
    assert_eq!((code, out.lines().count()), (0, 1));
    assert!(
        out.starts_with(&format!("joinbud {VERSION} (analyzer ")),
        "{out}"
    );
    let (code, out, _) = dir.run(".", &["help"]);
    assert_eq!(code, 0);
    assert!(
        out.contains("Features of a project") && !out.contains('\x1b'),
        "{out}"
    );
    for shell in ["bash", "zsh", "fish", "powershell"] {
        let (code, out, _) = dir.run(".", &["completion", shell]);
        assert_eq!(code, 0);
        assert!(out.contains("joinbud __complete"), "{shell}");
    }
    assert_eq!(dir.run(".", &["completion"]).0, 2);
}
