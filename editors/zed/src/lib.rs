//! Zed host adapter for starting the native Joinbud server over stdio.
//! Framework analysis lives in the native tool and is independent of this component.
#![deny(missing_docs)]
use std::fs;
use zed_extension_api::{self as zed, LanguageServerId, Result, Worktree};

/// Repository whose GitHub Releases publish the native CLI archives.
const REPOSITORY: &str = "knoxpo/joinbud";

struct Joinbud {
    /// Path of a downloaded CLI, reused for the rest of the session.
    downloaded: Option<String>,
}

/// Release archive target triple for the host Zed is running on.
fn target_triple() -> Result<&'static str> {
    let (os, arch) = zed::current_platform();
    Ok(match (os, arch) {
        (zed::Os::Mac, zed::Architecture::Aarch64) => "aarch64-apple-darwin",
        (zed::Os::Mac, zed::Architecture::X8664) => "x86_64-apple-darwin",
        (zed::Os::Linux, zed::Architecture::Aarch64) => "aarch64-unknown-linux-gnu",
        (zed::Os::Linux, zed::Architecture::X8664) => "x86_64-unknown-linux-gnu",
        (zed::Os::Windows, zed::Architecture::X8664) => "x86_64-pc-windows-msvc",
        _ => return Err("Joinbud publishes no CLI build for this platform".into()),
    })
}

impl Joinbud {
    /// Download the latest released CLI when none is on the worktree's PATH.
    fn download(&mut self, server: &LanguageServerId) -> Result<String> {
        if let Some(path) = &self.downloaded
            && fs::metadata(path).is_ok_and(|m| m.is_file())
        {
            return Ok(path.clone());
        }
        zed::set_language_server_installation_status(
            server,
            &zed::LanguageServerInstallationStatus::CheckingForUpdate,
        );
        let release = zed::latest_github_release(
            REPOSITORY,
            zed::GithubReleaseOptions {
                require_assets: true,
                pre_release: false,
            },
        )?;
        let target = target_triple()?;
        let windows = target.ends_with("msvc");
        let name = format!(
            "joinbud-{}-{target}.{}",
            release.version,
            if windows { "zip" } else { "tar.gz" }
        );
        let asset = release
            .assets
            .iter()
            .find(|a| a.name == name)
            .ok_or_else(|| format!("Release {} has no asset {name}", release.version))?;
        let directory = format!("joinbud-{}", release.version);
        let binary = format!("{directory}/joinbud{}", if windows { ".exe" } else { "" });
        if !fs::metadata(&binary).is_ok_and(|m| m.is_file()) {
            zed::set_language_server_installation_status(
                server,
                &zed::LanguageServerInstallationStatus::Downloading,
            );
            zed::download_file(
                &asset.download_url,
                &directory,
                if windows {
                    zed::DownloadedFileType::Zip
                } else {
                    zed::DownloadedFileType::GzipTar
                },
            )?;
            zed::make_file_executable(&binary)?;
            zed::make_file_executable(&format!(
                "{directory}/joinbud-compiler{}",
                if windows { ".exe" } else { "" }
            ))?;
            // Keep only the release that was just installed.
            for entry in fs::read_dir(".").map_err(|e| e.to_string())?.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with("joinbud-") && name != directory {
                    fs::remove_dir_all(entry.path()).ok();
                }
            }
        }
        zed::set_language_server_installation_status(
            server,
            &zed::LanguageServerInstallationStatus::None,
        );
        self.downloaded = Some(binary.clone());
        Ok(binary)
    }
}

impl zed::Extension for Joinbud {
    fn new() -> Self {
        Self { downloaded: None }
    }

    fn language_server_command(
        &mut self,
        server: &LanguageServerId,
        worktree: &Worktree,
    ) -> Result<zed::Command> {
        // A CLI on PATH wins, so a development install always runs the local build.
        let command = match worktree.which("joinbud") {
            Some(path) => path,
            None => self.download(server).map_err(|e| {
                format!("No joinbud executable on PATH and the download failed: {e}")
            })?,
        };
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
