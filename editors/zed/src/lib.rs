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
        // `lsp.joinbud.binary.path` wins over PATH, matching Zed's built-in servers. Project
        // settings can set it too, so a path inside the worktree is refused (LSP-18): a cloned
        // repository must not choose the executable. Argv is fixed and no env is forwarded.
        let configured = LspSettings::for_worktree(server.as_ref(), worktree)
            .ok()
            .and_then(|s| s.binary)
            .and_then(|b| b.path);
        if let Some(path) = &configured
            && (!path.starts_with('/')
                || path.contains("..")
                || path.starts_with(&worktree.root_path()))
        {
            return Err(format!(
                "lsp.joinbud.binary.path must be an absolute path outside the project: {path}"
            ));
        }
        let command = configured
            .or_else(|| worktree.which("joinbud"))
            .ok_or_else(|| {
                "No native joinbud executable: put it on PATH or set lsp.joinbud.binary.path, then run joinbud doctor --editor.".to_string()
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
