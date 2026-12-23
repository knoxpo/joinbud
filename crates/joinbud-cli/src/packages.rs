//! The project's package manager: which one it is, and the commands it understands.
use super::app::err;
use super::workspace::{Package, Workspace};
use std::io;
use std::path::Path;
use std::process::{Command, Stdio};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Manager {
    Npm,
    Pnpm,
    /// Yarn 1, which has its own option for a workspace root.
    YarnClassic,
    Yarn,
    Bun,
}

impl Manager {
    /// The manager of the workspace that `dir` belongs to, or of the nearest directory that says.
    pub(crate) fn of(dir: &Path) -> Self {
        let workspace = Workspace::find(dir).filter(|workspace| {
            // Asked about a directory inside a package, or one that is about to exist.
            dir.ancestors().any(|dir| workspace.contains(dir))
                || !dir.join("package.json").is_file()
        });
        let from = workspace.as_ref().map_or(dir, |workspace| &workspace.root);
        from.ancestors()
            .find_map(Self::declared)
            .unwrap_or(Self::Npm)
    }
    /// What the files of one directory say: `packageManager`, then a lockfile.
    fn declared(dir: &Path) -> Option<Self> {
        let field = Package::read(dir)
            .and_then(|package| Some(package.manifest["packageManager"].as_str()?.to_owned()));
        if let Some((name, version)) = field.as_deref().and_then(|field| field.split_once('@')) {
            match name {
                "npm" => return Some(Self::Npm),
                "pnpm" => return Some(Self::Pnpm),
                "bun" => return Some(Self::Bun),
                "yarn" if version.starts_with("1.") => return Some(Self::YarnClassic),
                "yarn" => return Some(Self::Yarn),
                _ => {}
            }
        }
        let has = |file: &str| dir.join(file).is_file();
        if has("bun.lock") || has("bun.lockb") {
            Some(Self::Bun)
        } else if has("pnpm-lock.yaml") {
            Some(Self::Pnpm)
        } else if has("yarn.lock") {
            // Later versions write a YAML file that starts with `__metadata`.
            let text = std::fs::read_to_string(dir.join("yarn.lock")).unwrap_or_default();
            Some(if text.contains("yarn lockfile v1") {
                Self::YarnClassic
            } else {
                Self::Yarn
            })
        } else if has("package-lock.json") {
            Some(Self::Npm)
        } else {
            None
        }
    }
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Npm => "npm",
            Self::Pnpm => "pnpm",
            Self::YarnClassic | Self::Yarn => "yarn",
            Self::Bun => "bun",
        }
    }
    /// Adds packages to the project in `dir`.
    pub(crate) fn add(self, dir: &Path, specs: &[String], dev: bool) -> Vec<String> {
        let mut words = vec![if self == Self::Npm { "install" } else { "add" }];
        if dev {
            words.push("-D");
        }
        self.words(dir, words, specs)
    }
    pub(crate) fn remove(self, dir: &Path, names: &[String]) -> Vec<String> {
        let verb = if self == Self::Npm {
            "uninstall"
        } else {
            "remove"
        };
        self.words(dir, vec![verb], names)
    }
    pub(crate) fn install(self) -> Vec<String> {
        vec![self.name().into(), "install".into()]
    }
    fn words(self, dir: &Path, mut words: Vec<&str>, names: &[String]) -> Vec<String> {
        // pnpm and Yarn 1 refuse to change a workspace root without being told to.
        if Workspace::find(dir).is_some_and(|workspace| workspace.root == dir) {
            match self {
                Self::Pnpm => words.push("-w"),
                Self::YarnClassic => words.push("-W"),
                _ => {}
            }
        }
        std::iter::once(self.name().to_owned())
            .chain(words.into_iter().map(str::to_owned))
            .chain(names.iter().cloned())
            .collect()
    }
}

/// Runs a package manager command in `dir`. `quiet` keeps stdout free for a JSON report.
pub(crate) fn run(dir: &Path, words: &[String], quiet: bool) -> io::Result<()> {
    let program = match words[0].as_str() {
        // On Windows these three are scripts, which only start under their full name.
        name if cfg!(windows) && name != "bun" => format!("{name}.cmd"),
        name => name.to_owned(),
    };
    let mut command = Command::new(program);
    command.args(&words[1..]).current_dir(dir);
    if quiet {
        command.stdout(Stdio::from(io::stderr()));
    }
    let status = command.status().map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => err(format!(
            "This project uses {}, which is not on your PATH",
            words[0]
        )),
        _ => error,
    })?;
    if status.success() {
        Ok(())
    } else {
        Err(err(format!("{} failed ({status})", words.join(" "))))
    }
}
