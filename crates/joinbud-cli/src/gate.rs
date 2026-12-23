//! `joinbud gate`: runs the commands in the project's own `@joinbud/gate`. The rules for policies
//! have one implementation, and it is the version the application uses.
use super::components::Status;
use std::io;
use std::path::PathBuf;
use std::process::Command;

fn script() -> io::Result<PathBuf> {
    std::env::current_dir()?
        .ancestors()
        .map(|directory| directory.join("node_modules/@joinbud/gate/dist/cli.js"))
        .find(|path| path.is_file())
        .ok_or_else(|| {
            io::Error::other(
                "joinbud gate runs the project's own @joinbud/gate, which is not installed here. Add it to the project, for example with npm install @joinbud/gate",
            )
        })
}

pub(crate) fn run(args: &[&str]) -> io::Result<()> {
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
        for command in gate.commands {
            assert!(
                source.contains(&format!("'{}'", command.usage)),
                "{}",
                command.usage
            );
        }
        assert_eq!(source.matches("    usage:").count(), gate.commands.len());
    }
}
