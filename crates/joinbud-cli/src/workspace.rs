//! Monorepos: the packages of an npm, pnpm, Yarn or Bun workspace, and which of them a command
//! runs in.
use super::components::{Status, usage};
use super::{prompt, ui};
use serde_json::Value;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::{env, fs};

/// A directory with a `package.json`.
pub(crate) struct Package {
    pub(crate) dir: PathBuf,
    pub(crate) manifest: Value,
}

impl Package {
    pub(crate) fn read(dir: &Path) -> Option<Self> {
        let manifest = serde_json::from_slice(&fs::read(dir.join("package.json")).ok()?).ok()?;
        Some(Self {
            dir: dir.to_owned(),
            manifest,
        })
    }
    /// The package at or above the current directory.
    pub(crate) fn current() -> io::Result<Self> {
        let root = super::app::app_root()?;
        let manifest = super::app::read_json(&root.join("package.json"))?;
        Ok(Self {
            dir: root,
            manifest,
        })
    }
    pub(crate) fn name(&self) -> String {
        self.manifest["name"]
            .as_str()
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .or_else(|| Some(self.dir.file_name()?.to_string_lossy().into_owned()))
            .unwrap_or_default()
    }
    /// Direct dependencies as (name, requested version, whether it is a development dependency).
    pub(crate) fn dependencies(&self) -> impl Iterator<Item = (&str, &str, bool)> {
        [("dependencies", false), ("devDependencies", true)]
            .into_iter()
            .filter_map(|(section, dev)| Some((self.manifest[section].as_object()?, dev)))
            .flat_map(|(entries, dev)| {
                entries.iter().map(move |(name, version)| {
                    (name.as_str(), version.as_str().unwrap_or(""), dev)
                })
            })
    }
    pub(crate) fn depends_on(&self, name: &str) -> bool {
        self.dependencies()
            .any(|(dependency, ..)| dependency == name)
    }
    /// Whether JoinBud commands have something to do here. The CLI alone does not count: a
    /// workspace root often installs it for every package.
    pub(crate) fn uses_joinbud(&self) -> bool {
        self.manifest["joinbud"].is_object()
            || self
                .dependencies()
                .any(|(name, ..)| name.starts_with("@joinbud/") && name != "@joinbud/cli")
    }
    /// Whether this is an application rather than a library or tool that uses one feature.
    pub(crate) fn is_app(&self) -> bool {
        self.manifest["joinbud"].is_object()
            || self.depends_on("@joinbud/vite")
            || self.depends_on("@joinbud/bun")
    }
    fn has_script(&self, name: &str) -> bool {
        self.manifest["scripts"][name].is_string()
    }
}

pub(crate) struct Workspace {
    pub(crate) root: PathBuf,
    /// The packages the patterns match, sorted by directory, without the root.
    pub(crate) packages: Vec<Package>,
}

impl Workspace {
    /// The workspace at or above `from`.
    pub(crate) fn find(from: &Path) -> Option<Self> {
        let (root, patterns) = from
            .ancestors()
            .find_map(|dir| Some((dir, patterns(dir)?)))?;
        let (excluded, included): (Vec<_>, Vec<_>) = patterns
            .iter()
            .partition(|pattern| pattern.starts_with('!'));
        let expand_all = |patterns: &[&String]| {
            let mut found = Vec::new();
            for pattern in patterns {
                let segments: Vec<_> = pattern
                    .trim_start_matches('!')
                    .split('/')
                    .filter(|segment| !matches!(*segment, "" | "."))
                    .collect();
                expand(root, &segments, &mut found);
            }
            found
        };
        let excluded = expand_all(&excluded);
        let mut dirs = expand_all(&included);
        dirs.retain(|dir| !excluded.contains(dir) && dir != root);
        dirs.sort();
        dirs.dedup();
        Some(Self {
            root: root.to_owned(),
            packages: dirs.iter().filter_map(|dir| Package::read(dir)).collect(),
        })
    }
    pub(crate) fn contains(&self, dir: &Path) -> bool {
        self.packages.iter().any(|package| package.dir == dir)
    }
    /// How a package is shown: its directory inside the workspace.
    pub(crate) fn path_of(&self, package: &Package) -> String {
        relative(&self.root, &package.dir)
    }
    /// The root, when it is a project itself, and the packages.
    pub(crate) fn projects(&self) -> Vec<Package> {
        let mut projects: Vec<_> = Package::read(&self.root)
            .into_iter()
            .chain(self.packages.iter().filter_map(|p| Package::read(&p.dir)))
            .collect();
        projects.retain(Package::uses_joinbud);
        projects
    }
    /// The packages that `--project <wanted>` can mean.
    fn named(&self, wanted: &str) -> Vec<&Package> {
        let by = |test: &dyn Fn(&Package) -> bool| {
            self.packages
                .iter()
                .filter(|package| test(package))
                .collect::<Vec<_>>()
        };
        // The most exact reading wins, so that a full name is never ambiguous.
        let exact = by(&|package| package.name() == wanted);
        if !exact.is_empty() {
            return exact;
        }
        let path = wanted.trim_start_matches("./").trim_end_matches('/');
        let at = by(&|package| self.path_of(package) == path);
        if !at.is_empty() {
            return at;
        }
        by(&|package| {
            package.name().rsplit('/').next() == Some(wanted)
                || package.dir.file_name().is_some_and(|name| name == wanted)
        })
    }
}

fn relative(root: &Path, dir: &Path) -> String {
    let path = dir.strip_prefix(root).unwrap_or(dir).to_string_lossy();
    if path.is_empty() {
        ".".into()
    } else {
        path.replace('\\', "/")
    }
}

/// The package patterns a workspace root declares.
fn patterns(dir: &Path) -> Option<Vec<String>> {
    if let Some(patterns) = fs::read_to_string(dir.join("pnpm-workspace.yaml"))
        .ok()
        .and_then(|text| pnpm_packages(&text))
    {
        return Some(patterns);
    }
    let manifest = Package::read(dir)?.manifest;
    let workspaces = &manifest["workspaces"];
    let list = workspaces
        .as_array()
        .or_else(|| workspaces["packages"].as_array())?;
    Some(
        list.iter()
            .filter_map(|pattern| pattern.as_str().map(str::to_owned))
            .collect(),
    )
}

/// The `packages` list of `pnpm-workspace.yaml`.
// ponytail: reads the two list forms of YAML, not anchors or multi-line strings. A YAML parser if
// a real workspace file needs them.
fn pnpm_packages(text: &str) -> Option<Vec<String>> {
    let clean = |item: &str| {
        let item = item.trim();
        let quoted = ['\'', '"'].into_iter().find_map(|quote| {
            let rest = item.strip_prefix(quote)?;
            rest.split(quote).next()
        });
        quoted
            .unwrap_or_else(|| item.split(" #").next().unwrap_or("").trim())
            .to_owned()
    };
    let mut lines = text.lines();
    let first = lines.find_map(|line| line.strip_prefix("packages:"))?;
    let inline = first.trim();
    if let Some(list) = inline.strip_prefix('[') {
        let list = list.split(']').next().unwrap_or("");
        return Some(
            list.split(',')
                .map(clean)
                .filter(|item| !item.is_empty())
                .collect(),
        );
    }
    Some(
        lines
            .map(str::trim_start)
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
            .map_while(|line| line.strip_prefix("- ").map(clean))
            .collect(),
    )
}

/// Adds the packages under `dir` that a pattern matches.
// ponytail: `*` and `**` only, without braces. Add them when a workspace uses them.
fn expand(dir: &Path, segments: &[&str], found: &mut Vec<PathBuf>) {
    let Some((segment, rest)) = segments.split_first() else {
        if dir.join("package.json").is_file() {
            found.push(dir.to_owned());
        }
        return;
    };
    if !segment.contains('*') {
        return expand(&dir.join(segment), rest, found);
    }
    let deep = *segment == "**";
    if deep {
        expand(dir, rest, found);
    }
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        // `file_type` does not follow links, so a link cannot make this endless.
        if name.starts_with('.')
            || name == "node_modules"
            || !entry.file_type().is_ok_and(|kind| kind.is_dir())
        {
            continue;
        }
        if deep {
            expand(&entry.path(), segments, found);
        } else if wildcard(segment, &name) {
            expand(&entry.path(), rest, found);
        }
    }
}

/// Whether `name` matches a pattern in which `*` stands for any text.
fn wildcard(pattern: &str, name: &str) -> bool {
    match pattern.split_once('*') {
        None => pattern == name,
        Some((start, rest)) => name.strip_prefix(start).is_some_and(|tail| {
            (0..=tail.len())
                .filter(|&at| tail.is_char_boundary(at))
                .any(|at| wildcard(rest, &tail[at..]))
        }),
    }
}

/// The options that every command accepts, taken out of its arguments.
#[derive(Default)]
pub(crate) struct Selection<'a> {
    pub(crate) project: Option<&'a str>,
    pub(crate) all: bool,
    pub(crate) rest: Vec<&'a str>,
}

impl<'a> Selection<'a> {
    pub(crate) fn parse(args: &[&'a str]) -> io::Result<Self> {
        let mut selection = Self::default();
        let mut iter = args.iter().copied();
        while let Some(arg) = iter.next() {
            match arg {
                // The rest belongs to the tool that the command starts.
                "--" => {
                    selection.rest.push(arg);
                    selection.rest.extend(iter.by_ref());
                }
                "--all" => selection.all = true,
                "--project" => {
                    selection.project = Some(
                        iter.next()
                            .ok_or_else(|| usage("--project needs a name or a directory"))?,
                    );
                }
                _ => match arg.strip_prefix("--project=") {
                    Some(name) => selection.project = Some(name),
                    None => selection.rest.push(arg),
                },
            }
        }
        if selection.all && selection.project.is_some() {
            return Err(usage("Use either --all or --project, not both"));
        }
        Ok(selection)
    }
}

static ENTERED: AtomicBool = AtomicBool::new(false);

/// Makes the project that `--project` names the current directory.
pub(crate) fn enter(wanted: &str) -> io::Result<()> {
    let here = env::current_dir()?;
    let path = here.join(wanted);
    let workspace = Workspace::find(&here);
    let dir = match &workspace {
        Some(workspace) => match workspace.named(wanted)[..] {
            [package] => package.dir.clone(),
            [] if path.join("package.json").is_file() => path,
            [] => {
                return Err(usage(format!(
                    "No project {wanted}. {}",
                    listed(workspace, &workspace.packages)
                )));
            }
            ref several => {
                let paths: Vec<_> = several.iter().map(|p| workspace.path_of(p)).collect();
                return Err(usage(format!(
                    "{wanted} can be {}. Name the directory.",
                    paths.join(" or ")
                )));
            }
        },
        None if path.join("package.json").is_file() => path,
        None => {
            return Err(usage(format!(
                "No project {wanted}: this directory is not in a workspace, and {wanted} has no package.json"
            )));
        }
    };
    ENTERED.store(true, Ordering::Relaxed);
    env::set_current_dir(dir)
}

fn listed(workspace: &Workspace, packages: &[Package]) -> String {
    let paths: Vec<_> = packages.iter().map(|p| workspace.path_of(p)).collect();
    if paths.is_empty() {
        "The workspace has no packages.".into()
    } else {
        format!("The workspace has {}.", paths.join(", "))
    }
}

/// What a command can run in.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Scope {
    /// One project that uses JoinBud.
    Project,
    /// One package, whether it uses JoinBud or not.
    Package,
}

/// At the root of a workspace, asks which project a command is for and goes there. Anywhere else,
/// and when the root is a project itself, it changes nothing.
pub(crate) fn choose(command: &str, scope: Scope) -> io::Result<()> {
    if ENTERED.load(Ordering::Relaxed) {
        return Ok(());
    }
    let Ok(current) = Package::current() else {
        return Ok(());
    };
    // `test` and `bench` run a script, which any root can have.
    let script = matches!(command, "test" | "bench") && current.has_script(command);
    if current.uses_joinbud() || script {
        return Ok(());
    }
    let Some(workspace) = Workspace::find(&current.dir).filter(|w| w.root == current.dir) else {
        return Ok(());
    };
    let mut candidates = match scope {
        Scope::Project => workspace.projects(),
        Scope::Package => workspace
            .packages
            .iter()
            .filter_map(|p| Package::read(&p.dir))
            .collect(),
    };
    let index = match candidates.len() {
        // Without a candidate, the command itself explains what it misses here.
        0 => return Ok(()),
        1 if scope == Scope::Project => 0,
        _ if prompt::allowed() => {
            let items: Vec<_> = candidates
                .iter()
                .enumerate()
                .map(|(i, p)| (i, p.name(), workspace.path_of(p)))
                .collect();
            prompt::select("Which project?", &items)?
        }
        _ => {
            return Err(usage(format!(
                "This is the root of a workspace. Choose a project with --project <name>. {}",
                listed(&workspace, &candidates)
            )));
        }
    };
    let chosen = candidates.swap_remove(index);
    let p = ui::Paint::new(ui::Stream::Err);
    if p.on() {
        eprintln!("{}", p.dim(&format!("In {}", workspace.path_of(&chosen))));
    }
    env::set_current_dir(chosen.dir)
}

/// Runs the same command in every JoinBud project of the workspace, one after another.
// ponytail: in the order of their directories. Turborepo or Nx when projects build on each other.
pub(crate) fn all(args: &[&str]) -> io::Result<()> {
    let name = args.first().copied().unwrap_or("");
    let name = if name == "app" || name == "project" {
        args.get(1).copied().unwrap_or("")
    } else {
        name
    };
    if !["check", "test", "build", "doctor", "update"].contains(&name) {
        return Err(usage(
            "--all works with check, test, build, doctor and update",
        ));
    }
    if args.iter().any(|arg| matches!(*arg, "--json" | "--editor")) {
        return Err(usage(
            "--all prints one report for each project. For JSON, use --project <name>",
        ));
    }
    let workspace = Workspace::find(&env::current_dir()?).ok_or_else(|| {
        usage("--all needs a workspace: no directory above this one declares one")
    })?;
    let mut projects = workspace.projects();
    if name == "test" {
        projects.retain(|project| project.has_script("test"));
    }
    if projects.is_empty() {
        return Err(super::app::err(format!(
            "No project of this workspace can {name}: none uses JoinBud"
        )));
    }
    let p = ui::Paint::new(ui::Stream::Out);
    let mut failed = Vec::new();
    for project in &projects {
        let path = workspace.path_of(project);
        println!("\n{} {}", p.bold(&project.name()), p.dim(&path));
        let status = Command::new(env::current_exe()?)
            .args(args)
            .current_dir(&project.dir)
            .status()?;
        if !status.success() {
            failed.push(path);
        }
    }
    println!();
    if failed.is_empty() {
        ui::success(&format!("{name} passed in {} projects", projects.len()));
        return Ok(());
    }
    ui::failure(
        &format!("{name} failed in {} of {}", failed.len(), projects.len()),
        &failed.join(", "),
    );
    Err(io::Error::other(Status(1)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_list_forms_of_pnpm() {
        let block = "# all\npackages:\n  # apps\n  - 'apps/*'\n\n  - \"libs/**\"\n  - tools/x # one\n  - '!libs/old'\ncatalog:\n  react: 19\n";
        assert_eq!(
            pnpm_packages(block).unwrap(),
            ["apps/*", "libs/**", "tools/x", "!libs/old"]
        );
        assert_eq!(
            pnpm_packages("packages: ['a', \"b/*\", c]\n").unwrap(),
            ["a", "b/*", "c"]
        );
        assert_eq!(pnpm_packages("packages:\n- a\n- b\n").unwrap(), ["a", "b"]);
        assert!(pnpm_packages("onlyBuiltDependencies:\n  - esbuild\n").is_none());
    }

    #[test]
    fn a_star_stands_for_any_text() {
        for (pattern, name, matches) in [
            ("*", "web", true),
            ("app-*", "app-web", true),
            ("app-*", "web", false),
            ("*-kit", "ui-kit", true),
            ("a*b*c", "a1b2c", true),
            ("a*b*c", "a1c", false),
        ] {
            assert_eq!(wildcard(pattern, name), matches, "{pattern} {name}");
        }
    }

    #[test]
    fn shared_options_stop_at_the_separator() {
        let args = ["dev", "--project=web", "--host", "--", "--all", "--project"];
        let selection = Selection::parse(&args).unwrap();
        assert_eq!(selection.project, Some("web"));
        assert!(!selection.all);
        assert_eq!(
            selection.rest,
            ["dev", "--host", "--", "--all", "--project"]
        );
        assert!(Selection::parse(&["check", "--project"]).is_err());
        assert!(Selection::parse(&["check", "--all", "--project", "x"]).is_err());
    }
}
