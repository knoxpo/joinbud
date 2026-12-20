//! Zed host adapter for starting the native Joinbud server over stdio.
//! Framework analysis lives in the native tool and is independent of this component.
#![deny(missing_docs)]
use zed_extension_api::{self as zed, LanguageServerId, Result, Worktree};

struct Joinbud;

impl zed::Extension for Joinbud {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _server: &LanguageServerId,
        worktree: &Worktree,
    ) -> Result<zed::Command> {
        // PATH only. `lsp.joinbud.binary.path` is deliberately unsupported: project `.zed`
        // settings merge into it, so a cloned repository could choose the executable (LSP-18),
        // and the sandboxed adapter cannot canonicalize paths to rule that out.
        server_command(worktree.which("joinbud"))
    }
}

/// Build the launch command from the worktree `PATH` lookup alone. No setting, project file
/// or environment value contributes the executable, its arguments or its environment.
fn server_command(on_path: Option<String>) -> Result<zed::Command> {
    let command = on_path.ok_or_else(|| {
        "No native joinbud executable on PATH. Build the CLI and run joinbud doctor --editor."
            .to_string()
    })?;
    Ok(zed::Command {
        command,
        args: vec!["lsp".into(), "--stdio".into()],
        env: Vec::new(),
    })
}

// Runs on the host target (`cargo test --locked` in editors/zed): the helper calls no WASM
// import. Zed enforces workspace trust before any extension server starts; the adapter's share
// of LSP-18 is that only `PATH` selects the binary and nothing else is forwarded.
#[cfg(test)]
mod tests {
    use super::server_command;

    #[test]
    fn only_the_path_lookup_selects_the_binary_with_fixed_arguments_and_no_environment() {
        let command = server_command(Some("/usr/local/bin/joinbud".into())).unwrap();
        assert_eq!(command.command, "/usr/local/bin/joinbud");
        assert_eq!(command.args, ["lsp", "--stdio"]);
        assert!(command.env.is_empty());
        assert!(
            server_command(None)
                .unwrap_err()
                .contains("doctor --editor")
        );
    }
}

// The host macro owns the generated ABI entry point and its signature.
#[allow(missing_docs)]
mod registration {
    use super::Joinbud;
    zed_extension_api::register_extension!(Joinbud);
}
