//! Zed host adapter for starting the native Joinbud server over stdio.
//! Framework analysis lives in the native tool and is independent of this component.
#![deny(missing_docs)]
use zed_extension_api::{self as zed, LanguageServerId, Result, Worktree, settings::LspSettings};

struct Joinbud;

impl zed::Extension for Joinbud {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        server: &LanguageServerId,
        worktree: &Worktree,
    ) -> Result<zed::Command> {
        // `lsp.joinbud.binary.path` wins over PATH, matching Zed's built-in servers. Arguments
        // stay fixed: the adapter never forwards configurable argv to the native process.
        let binary = LspSettings::for_worktree(server.as_ref(), worktree)
            .ok()
            .and_then(|s| s.binary);
        let command = binary
            .as_ref()
            .and_then(|b| b.path.clone())
            .or_else(|| worktree.which("joinbud"))
            .ok_or_else(|| {
                "No native joinbud executable: put it on PATH or set lsp.joinbud.binary.path, then run joinbud doctor --editor.".to_string()
            })?;
        Ok(zed::Command {
            command,
            args: vec!["lsp".into(), "--stdio".into()],
            env: binary
                .and_then(|b| b.env)
                .map(|env| env.into_iter().collect())
                .unwrap_or_default(),
        })
    }
}

// The host macro owns the generated ABI entry point and its signature.
#[allow(missing_docs)]
mod registration {
    use super::Joinbud;
    zed_extension_api::register_extension!(Joinbud);
}
