//! `joinbud gate`: `init` is native, because it runs before anything is installed, and so are the
//! commands of the self-hosted server, which needs neither Node nor a project. The other commands
//! run in the project's own `@joinbud/gate`: the rules for policies have one
//! implementation, and it is the version the application uses.
use super::components::{Status, usage};
use super::ui;
use serde_json::{Value, json};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

const DEFINITIONS: &str = "import { defineFeatures } from '@joinbud/gate';

// Your application and the joinbud gate commands both read these definitions.
export const definitions = defineFeatures({
  'app.example': { kind: 'boolean', default: false, safeDefault: false },
});
";
/// Commands of the self-hosted server.
const SERVER: [&str; 3] = ["serve", "reset-password", "backup"];
const DRAFT: &str = "gate/draft.json";

/// How the project's package manager adds the package, judged by the nearest lockfile.
fn install(directory: &Path) -> &'static str {
    directory
        .ancestors()
        .find_map(|parent| {
            [
                ("bun.lock", "bun add @joinbud/gate"),
                ("bun.lockb", "bun add @joinbud/gate"),
                ("pnpm-lock.yaml", "pnpm add @joinbud/gate"),
                ("yarn.lock", "yarn add @joinbud/gate"),
                ("package-lock.json", "npm install @joinbud/gate"),
            ]
            .into_iter()
            .find(|(lockfile, _)| parent.join(lockfile).is_file())
        })
        .map_or("npm install @joinbud/gate", |(_, command)| command)
}

fn init(args: &[&str]) -> io::Result<()> {
    let as_json = match args {
        [] => false,
        ["--json"] => true,
        _ => return Err(usage("usage: joinbud gate init [--json]")),
    };
    let directory = std::env::current_dir()?;
    let package: Value = match fs::read_to_string("package.json") {
        Ok(text) => serde_json::from_str(&text)
            .map_err(|error| io::Error::other(format!("package.json is not valid: {error}")))?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => Value::Null,
        Err(error) => return Err(error),
    };
    let typescript = Path::new("tsconfig.json").is_file()
        || ["dependencies", "devDependencies"]
            .iter()
            .any(|section| package[section]["typescript"].is_string());
    // Outside a `module` package, Node refuses the `import` of a `.ts` file or warns about it.
    let definitions = match (typescript, package["type"] == "module") {
        (true, true) => "gate/features.ts",
        (true, false) => "gate/features.mts",
        _ => "gate/features.mjs",
    };
    let project = package["name"]
        .as_str()
        .filter(|name| !name.is_empty())
        .or_else(|| directory.file_name()?.to_str())
        .unwrap_or("app");
    // Written by hand to keep the order of the guides.
    let draft = format!(
        "{{\n  \"schemaVersion\": 1,\n  \"revision\": 1,\n  \"project\": {},\n  \"environment\": \"production\",\n  \"manifestId\": \"default\",\n  \"features\": {{}}\n}}\n",
        json!(project)
    );
    for file in [
        "gate/features.ts",
        "gate/features.mts",
        "gate/features.mjs",
        DRAFT,
    ] {
        if Path::new(file).symlink_metadata().is_ok() {
            return Err(io::Error::other(format!(
                "{file} already exists, so nothing was written"
            )));
        }
    }
    fs::create_dir_all("gate")?;
    for (file, text) in [(definitions, DEFINITIONS), (DRAFT, draft.as_str())] {
        fs::File::create_new(file)?.write_all(text.as_bytes())?;
    }
    let mut next = Vec::new();
    if script().is_err() {
        next.push(install(&directory).to_owned());
    }
    next.push(format!("joinbud gate validate {definitions} {DRAFT}"));
    next.push(format!(
        "joinbud gate publish {definitions} {DRAFT} --to gate/live.json --expect 0"
    ));
    if as_json {
        println!("{}", json!({ "files": [definitions, DRAFT], "next": next }));
        return Ok(());
    }
    println!("Created {definitions} and {DRAFT}. Next:");
    for command in next {
        ui::hint(&command, true);
    }
    Ok(())
}

fn script() -> io::Result<PathBuf> {
    let directory = std::env::current_dir()?;
    directory
        .ancestors()
        .map(|directory| directory.join("node_modules/@joinbud/gate/dist/cli.js"))
        .find(|path| path.is_file())
        .ok_or_else(|| {
            io::Error::other(format!(
                "joinbud gate runs the project's own @joinbud/gate, which is not installed here. Add it to the project with {}",
                install(&directory)
            ))
        })
}

pub(crate) fn run(args: &[&str]) -> io::Result<()> {
    if let ["init", rest @ ..] = args {
        return init(rest);
    }
    if SERVER.contains(&args[0]) {
        let args = args.iter().map(|&arg| arg.to_owned());
        return joinbud_gate_server::run(args).map_err(|error| match error {
            joinbud_gate_server::Error::Usage(message) => usage(message),
            joinbud_gate_server::Error::Failed(message) => io::Error::other(message),
        });
    }
    let script = script()?;
    let start = |runtime: &str| Command::new(runtime).arg(&script).args(args).status();
    let status = match start("node") {
        Err(error) if error.kind() == io::ErrorKind::NotFound => start("bun"),
        result => result,
    }
    .map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => {
            io::Error::other("joinbud gate needs Node.js or Bun on your PATH")
        }
        _ => error,
    })?;
    if status.success() {
        return Ok(());
    }
    // The command has explained itself already.
    Err(io::Error::other(Status(
        status
            .code()
            .and_then(|code| u8::try_from(code).ok())
            .unwrap_or(1),
    )))
}

#[cfg(test)]
mod tests {
    /// Help and suggestions come from the table, so it must list what the TypeScript accepts.
    #[test]
    fn the_table_matches_the_commands_in_typescript() {
        let source = include_str!("../../../packages/gate/core/src/cli.ts");
        let gate = super::super::components::COMPONENTS
            .iter()
            .find(|component| component.name == "gate")
            .unwrap();
        let commands: Vec<_> = gate
            .commands
            .iter()
            .filter(|command| {
                let name = command.name();
                name != "init" && !super::SERVER.contains(&name.as_str())
            })
            .collect();
        for command in &commands {
            assert!(
                source.contains(&format!("'{}'", command.usage)),
                "{}",
                command.usage
            );
        }
        assert_eq!(source.matches("    usage:").count(), commands.len());
    }
}
