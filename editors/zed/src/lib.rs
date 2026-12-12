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
        let command = worktree.which("joinbud").ok_or_else(|| {
            "No native joinbud executable on PATH. Build the CLI and run joinbud doctor --editor.".to_string()
        })?;
        Ok(zed::Command {
            command,
            args: vec!["lsp".into(), "--stdio".into()],
            env: Vec::new(),
        })
    }
}

// The host macro owns the generated ABI entry point and its signature.
#[allow(missing_docs)]
mod registration {
    use super::Joinbud;
    zed_extension_api::register_extension!(Joinbud);
}
