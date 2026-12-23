//! JoinBud features in a project: `joinbud init`, `add`, `remove` and `update`.
//!
//! [`FEATURES`] is the one place a feature is registered. The pickers, completion, `create --with`
//! and `doctor` read it. Every change is a plan first: it is shown, confirmed, then run. Packages
//! are changed by the project's own package manager, and source code is never edited.
use super::app::{self, err};
use super::components::{near, usage};
use super::packages::{self, Manager};
use super::ui::{self, Paint, Stream};
use super::workspace::{Package, Workspace};
use super::{prompt, workspace};
use serde_json::{Value, json};
use std::io;
use std::path::{Path, PathBuf};
use std::{env, fs};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const DOCS: &str = "https://joinbud.knoxpo.com/docs/";

pub(crate) struct Feature {
    /// What the command line calls it, and the name of its main package.
    pub(crate) name: &'static str,
    pub(crate) about: &'static str,
    /// The package that connects it to a framework the project already uses.
    adapters: &'static [(&'static str, &'static str)],
    /// A package it does not work without.
    peer: Option<&'static str>,
    setup: Option<Setup>,
    /// Its guide, after [`DOCS`].
    guide: &'static str,
}

/// Files a feature starts with, written by another command.
struct Setup {
    command: &'static [&'static str],
    about: &'static str,
    /// Any of these means that it has been done.
    done: &'static [&'static str],
}

const REACT: &[(&str, &str)] = &[("react", "react")];

const fn feature(name: &'static str, about: &'static str, guide: &'static str) -> Feature {
    Feature {
        name,
        about,
        adapters: &[],
        peer: None,
        setup: None,
        guide,
    }
}

pub(crate) const FEATURES: &[Feature] = &[
    Feature {
        adapters: &[
            ("react", "gate-react"),
            ("vue", "gate-vue"),
            ("svelte", "gate-svelte"),
            ("@angular/core", "gate-angular"),
        ],
        setup: Some(Setup {
            command: &["gate", "init"],
            about: "writes definitions and a first draft into gate/",
            done: &["gate"],
        }),
        ..feature("gate", "Typed feature flags", "gate/")
    },
    Feature {
        adapters: &[
            ("react", "delta-react"),
            ("preact", "delta-preact"),
            ("vue", "delta-vue"),
            ("@angular/core", "delta-angular"),
        ],
        ..feature("delta", "Signals and incremental collections", "delta/")
    },
    Feature {
        adapters: REACT,
        peer: Some("react"),
        setup: Some(Setup {
            command: &["forms", "init"],
            about: "writes the shared Form UI entry into src/form-ui/",
            done: &["src/form-ui"],
        }),
        ..feature("forms", "Typed forms with validation", "forms/")
    },
    Feature {
        adapters: REACT,
        ..feature("router", "Typed routes, guards and resolvers", "routing/")
    },
    Feature {
        adapters: REACT,
        ..feature(
            "di",
            "Services with scopes and lifecycles",
            "dependency-injection/",
        )
    },
    feature("resource", "Async data with cancellation", "resources/"),
    feature(
        "compute",
        "Rust functions compiled to WebAssembly",
        "compute/",
    ),
    feature("decorators", "Decorators on plain functions", "decorators/"),
    feature(
        "workspace",
        "Panes and tabs for desktop-style apps",
        "workspaces/",
    ),
    feature("devtools", "Runtime inspection in development", "compiler/"),
];

impl Feature {
    pub(crate) fn package(&self) -> String {
        format!("@joinbud/{}", self.name)
    }
    pub(crate) fn installed(&self, project: &Package) -> bool {
        project.depends_on(&self.package())
    }
    /// The packages this feature needs in `project`.
    fn packages(&self, project: &Package) -> Vec<String> {
        let mut packages = vec![self.package()];
        for (framework, adapter) in self.adapters {
            // @joinbud/react reads signals itself.
            let covered = *adapter == "delta-react" && project.depends_on("@joinbud/react");
            if project.depends_on(framework) && !covered {
                packages.push(format!("@joinbud/{adapter}"));
            }
        }
        packages
    }
    fn pending_setup(&self, project: &Package) -> Option<&Setup> {
        self.setup.as_ref().filter(|setup| {
            !setup
                .done
                .iter()
                .any(|path| project.dir.join(path).exists())
        })
    }
    fn dev(&self) -> bool {
        self.name == "devtools"
    }
}

/// The features of this project, in the order of the table.
pub(crate) fn installed(project: &Package) -> Vec<&'static Feature> {
    FEATURES.iter().filter(|f| f.installed(project)).collect()
}

/// The feature a person named, as `gate` or `@joinbud/gate`.
pub(crate) fn named(name: &str) -> io::Result<&'static Feature> {
    let short = name.strip_prefix("@joinbud/").unwrap_or(name);
    FEATURES.iter().find(|f| f.name == short).ok_or_else(|| {
        let names = || FEATURES.iter().map(|f| f.name.to_owned());
        let hint =
            near(short, names()).map_or(String::new(), |name| format!(" Did you mean {name}?"));
        usage(format!(
            "Unknown feature {name}.{hint} The features are {}.",
            names().collect::<Vec<_>>().join(", ")
        ))
    })
}

/// The manifest of a package as `dir` resolves it, and where it is.
pub(crate) fn resolve(dir: &Path, name: &str) -> Option<(PathBuf, Value)> {
    dir.ancestors().find_map(|dir| {
        let dir = dir.join("node_modules").join(name);
        Some((dir.clone(), Package::read(&dir)?.manifest))
    })
}

/// Peers of an installed package that are not optional.
pub(crate) fn peers(manifest: &Value) -> impl Iterator<Item = &str> {
    manifest["peerDependencies"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, _)| name.as_str())
        .filter(|name| manifest["peerDependenciesMeta"][name]["optional"] != true)
}

#[derive(Default)]
struct Options<'a> {
    names: Vec<&'a str>,
    yes: bool,
    dry_run: bool,
    json: bool,
    archives: Option<&'a str>,
}

impl<'a> Options<'a> {
    fn parse(verb: &str, args: &[&'a str]) -> io::Result<Self> {
        let mut options = Self::default();
        let mut iter = args.iter().copied();
        while let Some(arg) = iter.next() {
            match arg {
                "--yes" => options.yes = true,
                "--dry-run" => options.dry_run = true,
                "--json" => options.json = true,
                "--packages" if matches!(verb, "add" | "init") => {
                    options.archives = Some(
                        iter.next()
                            .ok_or_else(|| usage("--packages needs a directory"))?,
                    );
                }
                flag if flag.starts_with('-') => {
                    return Err(usage(format!("Unknown {verb} option {flag}")));
                }
                name => options.names.push(name),
            }
        }
        Ok(options)
    }
}

/// What a command is about to do.
struct Plan {
    title: String,
    project: Package,
    manager: Manager,
    /// Local archives to copy into the project before `commands`.
    copies: Vec<(PathBuf, PathBuf)>,
    /// Package manager commands, in order.
    commands: Vec<Vec<String>>,
    /// JoinBud commands that write the first files, after the packages are there.
    setup: Vec<&'static Setup>,
    notes: Vec<String>,
}

impl Plan {
    fn is_empty(&self) -> bool {
        self.commands.is_empty() && self.setup.is_empty()
    }
    fn show(&self) {
        let p = Paint::new(Stream::Out);
        let place = Workspace::find(&self.project.dir)
            .map(|workspace| format!(" ({})", workspace.path_of(&self.project)))
            .unwrap_or_default();
        println!(
            "\n  {} {}{}\n",
            p.bold(&self.title),
            p.bold(&self.project.name()),
            p.dim(&place)
        );
        for command in &self.commands {
            println!("    {}", p.cyan(&command.join(" ")));
        }
        for setup in &self.setup {
            println!(
                "    {}  {}",
                p.cyan(&format!("joinbud {}", setup.command.join(" "))),
                p.dim(setup.about)
            );
        }
        for note in &self.notes {
            println!("  {}", p.dim(note));
        }
        println!();
    }
    /// Shows the plan, asks, and runs it. Returns whether it ran.
    fn carry_out(&self, options: &Options, extra: Value) -> io::Result<bool> {
        let run = !options.dry_run && !self.is_empty();
        if !options.json {
            self.show();
        }
        if run && !options.yes {
            if !prompt::allowed() {
                return Err(usage(
                    "Nothing was changed. Add --yes to run this plan, or --dry-run to only see it",
                ));
            }
            if !prompt::confirm("Run this?")? {
                println!("Nothing was changed.");
                return Ok(false);
            }
        }
        if run {
            for (source, copy) in &self.copies {
                fs::create_dir_all(copy.parent().expect("a file in a directory"))?;
                fs::copy(source, copy)?;
            }
            for command in &self.commands {
                packages::run(&self.project.dir, command, options.json)?;
            }
            for setup in &self.setup {
                let mut words = vec![env::current_exe()?.to_string_lossy().into_owned()];
                words.extend(setup.command.iter().map(|word| (*word).to_owned()));
                run_self(&self.project.dir, &words, options.json)?;
            }
        }
        if options.json {
            let setup: Vec<_> = self
                .setup
                .iter()
                .map(|setup| [&["joinbud"], setup.command].concat())
                .collect();
            let mut report = json!({
                "project": self.project.name(),
                "directory": self.project.dir,
                "packageManager": self.manager.name(),
                "commands": self.commands,
                "setup": setup,
                "notes": self.notes,
                "changed": run,
            });
            for (key, value) in extra.as_object().into_iter().flatten() {
                report[key] = value.clone();
            }
            println!("{}", serde_json::to_string_pretty(&report)?);
        }
        Ok(run)
    }
}

/// Runs another command of this CLI. Unlike a package manager, it is a path and never a script.
fn run_self(dir: &Path, words: &[String], quiet: bool) -> io::Result<()> {
    let mut command = std::process::Command::new(&words[0]);
    command.args(&words[1..]).current_dir(dir);
    if quiet {
        command.stdout(std::process::Stdio::from(io::stderr()));
    }
    if command.status()?.success() {
        Ok(())
    } else {
        Err(err(format!(
            "The packages are installed, but joinbud {} failed",
            words[1..].join(" ")
        )))
    }
}

/// `joinbud init`: features for an existing project, or a new application where there is none.
fn init(args: &[&str]) -> io::Result<()> {
    if app::app_root().is_ok() {
        return add("init", args);
    }
    if !args.is_empty() || !prompt::allowed() {
        return Err(usage(
            "There is no package.json here. Create an application with joinbud create <dir>",
        ));
    }
    app::run(&["create"])
}

fn add(verb: &str, args: &[&str]) -> io::Result<()> {
    let options = Options::parse(verb, args)?;
    let project = Package::current()?;
    let chosen: Vec<&Feature> = if options.names.is_empty() {
        let missing: Vec<_> = FEATURES
            .iter()
            .enumerate()
            .filter(|(_, feature)| !feature.installed(&project))
            .map(|(i, feature)| (i, feature.name, feature.about))
            .collect();
        if missing.is_empty() {
            ui::success("This project has every feature");
            return Ok(());
        }
        if !prompt::allowed() {
            return Err(usage(format!(
                "Name the features to add: joinbud {verb} <feature>... They are {}",
                missing
                    .iter()
                    .map(|(_, name, _)| *name)
                    .collect::<Vec<_>>()
                    .join(", ")
            )));
        }
        prompt::several("Which features?", &missing, true)?
            .into_iter()
            .map(|i| &FEATURES[i])
            .collect()
    } else {
        options
            .names
            .iter()
            .map(|name| named(name))
            .collect::<io::Result<_>>()?
    };
    for feature in &chosen {
        if let Some(peer) = feature.peer.filter(|peer| !project.depends_on(peer)) {
            return Err(err(format!(
                "{} needs {peer}, which {} does not depend on. Nothing was changed",
                feature.name,
                project.name()
            )));
        }
    }
    let manager = Manager::of(&project.dir);
    let mut notes = Vec::new();
    let mut groups = [(false, Vec::new()), (true, Vec::new())];
    for feature in &chosen {
        let missing: Vec<_> = feature
            .packages(&project)
            .into_iter()
            .filter(|package| !project.depends_on(package))
            .collect();
        if missing.is_empty() {
            notes.push(format!("{} is already installed", feature.name));
        }
        let (_, group) = &mut groups[usize::from(feature.dev())];
        for package in missing {
            if !group.contains(&package) {
                group.push(package);
            }
        }
    }
    let mut copies = Vec::new();
    let mut commands = Vec::new();
    for (dev, group) in groups {
        if group.is_empty() {
            continue;
        }
        let mut specs = Vec::new();
        for package in group {
            let Some(from) = options.archives else {
                specs.push(format!("{package}@^{VERSION}"));
                continue;
            };
            let file = format!(
                "{}-{VERSION}.tgz",
                package.trim_start_matches('@').replace('/', "-")
            );
            let source = env::current_dir()?.join(from).join(&file);
            if !source.is_file() {
                return Err(err(format!("Missing local package {}", source.display())));
            }
            specs.push(format!("{package}@file:./.joinbud/packages/{file}"));
            copies.push((source, project.dir.join(".joinbud/packages").join(file)));
        }
        commands.push(manager.add(&project.dir, &specs, dev));
    }
    let setup: Vec<_> = chosen
        .iter()
        .filter_map(|feature| feature.pending_setup(&project))
        .collect();
    if commands.is_empty() && setup.is_empty() && !options.json {
        ui::success(&notes.join(". "));
        return Ok(());
    }
    let names: Vec<_> = chosen.iter().map(|feature| feature.name).collect();
    let plan = Plan {
        title: format!("Add {} to", names.join(", ")),
        project,
        manager,
        copies,
        commands,
        setup,
        notes,
    };
    if plan.carry_out(&options, json!({ "features": names }))? && !options.json {
        let p = Paint::new(Stream::Out);
        println!();
        ui::success(&format!("Added {}", names.join(", ")));
        for feature in chosen {
            if feature.name == "decorators" {
                let line = if plan.project.depends_on("@joinbud/vite")
                    || plan.project.depends_on("@joinbud/bun")
                {
                    "Set decorators: true in joinbud({ ... }) of your bundler configuration"
                } else {
                    "Add decorators() from '@joinbud/decorators/vite' to the plugins of Vite"
                };
                println!("  {line}");
            }
            println!("  {}", p.cyan(&format!("{DOCS}{}", feature.guide)));
        }
    }
    Ok(())
}

fn remove(args: &[&str]) -> io::Result<()> {
    let options = Options::parse("remove", args)?;
    let project = Package::current()?;
    let present = installed(&project);
    if present.is_empty() {
        return Err(err(format!("{} has no JoinBud feature", project.name())));
    }
    let chosen: Vec<&Feature> = if options.names.is_empty() {
        if !prompt::allowed() {
            return Err(usage(format!(
                "Name the features to remove: joinbud remove <feature>... Installed: {}",
                present
                    .iter()
                    .map(|f| f.name)
                    .collect::<Vec<_>>()
                    .join(", ")
            )));
        }
        let items: Vec<_> = present
            .iter()
            .enumerate()
            .map(|(i, feature)| (i, feature.name, feature.about))
            .collect();
        prompt::several("Which features?", &items, true)?
            .into_iter()
            .map(|i| present[i])
            .collect()
    } else {
        options
            .names
            .iter()
            .map(|name| named(name))
            .collect::<io::Result<_>>()?
    };
    if let Some(feature) = chosen.iter().find(|feature| !feature.installed(&project)) {
        return Err(err(format!(
            "{} does not depend on {}. Nothing was changed",
            project.name(),
            feature.package()
        )));
    }
    let (packages, notes) = removable(&project, &chosen);
    if packages.is_empty() {
        return Err(err(format!("{}. Nothing was changed", notes.join(". "))));
    }
    let imports = importing(&project.dir, &packages);
    let manager = Manager::of(&project.dir);
    let commands = vec![manager.remove(&project.dir, &packages)];
    let names: Vec<_> = chosen.iter().map(|feature| feature.name).collect();
    let mut plan = Plan {
        title: format!("Remove {} from", names.join(", ")),
        project,
        manager,
        copies: Vec::new(),
        commands,
        setup: Vec::new(),
        notes,
    };
    if !imports.is_empty() {
        let shown = imports
            .iter()
            .take(10)
            .cloned()
            .collect::<Vec<_>>()
            .join(", ");
        let more = match imports.len().saturating_sub(10) {
            0 => String::new(),
            more => format!(" and {more} more"),
        };
        plan.notes.push(format!(
            "Still imported, and will stop working: {shown}{more}"
        ));
    }
    plan.notes.push("Your files stay as they are".into());
    let extra = json!({ "features": names, "imports": imports });
    if plan.carry_out(&options, extra)? && !options.json {
        println!();
        ui::success(&format!("Removed {}", names.join(", ")));
    }
    Ok(())
}

/// The packages that leave with `chosen`, and why others of them stay.
fn removable(project: &Package, chosen: &[&Feature]) -> (Vec<String>, Vec<String>) {
    let mut packages: Vec<String> = Vec::new();
    for (name, ..) in project.dependencies() {
        let owned = chosen.iter().any(|feature| {
            let adapter = feature
                .adapters
                .iter()
                .any(|(_, adapter)| name.strip_prefix("@joinbud/") == Some(adapter));
            name == feature.package()
                || adapter
                // Other parts of the same product, such as @joinbud/gate-server.
                || name.starts_with(&format!("{}-", feature.package()))
        });
        if owned && !packages.iter().any(|package| package == name) {
            packages.push(name.to_owned());
        }
    }
    let mut notes = Vec::new();
    // Something that stays can need something else that stays, so repeat until nothing changes.
    loop {
        let needed = packages.iter().enumerate().find_map(|(i, package)| {
            let feature = installed(project).into_iter().find(|feature| {
                !chosen.iter().any(|gone| gone.name == feature.name)
                    && feature.packages(project).contains(package)
            });
            let by = feature.map(|feature| feature.name.to_owned()).or_else(|| {
                project
                    .dependencies()
                    .map(|(name, ..)| name)
                    .filter(|name| name.starts_with("@joinbud/"))
                    .filter(|name| !packages.iter().any(|package| package == name))
                    .find(|name| {
                        resolve(&project.dir, name)
                            .is_some_and(|(_, manifest)| peers(&manifest).any(|p| p == package))
                    })
                    .map(str::to_owned)
            });
            by.map(|by| (i, by))
        });
        let Some((i, by)) = needed else {
            return (packages, notes);
        };
        notes.push(format!(
            "{} stays, because {by} needs it",
            packages.remove(i)
        ));
    }
}

/// Source files that import one of `packages`, relative to `dir`.
// ponytail: looks for the quoted name, so a comment counts too. The analyzer if that misleads.
fn importing(dir: &Path, packages: &[String]) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, needles: &[String], found: &mut Vec<String>) {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() {
                // A nested package is a project of its own.
                if !name.starts_with('.')
                    && !matches!(&*name, "node_modules" | "dist" | "build" | "target")
                    && !path.join("package.json").is_file()
                {
                    walk(root, &path, needles, found);
                }
            } else if kind.is_file()
                && path.extension().is_some_and(|extension| {
                    [
                        "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte",
                        "css",
                    ]
                    .iter()
                    .any(|known| extension == *known)
                })
                && fs::read_to_string(&path)
                    .is_ok_and(|text| needles.iter().any(|needle| text.contains(needle)))
            {
                let path = path.strip_prefix(root).unwrap_or(&path);
                found.push(path.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    let needles: Vec<_> = packages
        .iter()
        .flat_map(|package| {
            ['\'', '"'].into_iter().flat_map(move |quote| {
                [
                    format!("{quote}{package}{quote}"),
                    format!("{quote}{package}/"),
                ]
            })
        })
        .collect();
    let mut found = Vec::new();
    walk(dir, dir, &needles, &mut found);
    found.sort();
    found
}

/// The three numbers of a version, without a range operator or a prerelease.
pub(crate) fn numbers(version: &str) -> Option<[u64; 3]> {
    let version = version.trim_start_matches(['^', '~', '>', '=', 'v', ' ']);
    let mut parts = version.split(['-', '+']).next()?.split('.');
    let numbers = [parts.next()?, parts.next()?, parts.next()?].map(str::parse);
    match numbers {
        [Ok(major), Ok(minor), Ok(patch)] => Some([major, minor, patch]),
        _ => None,
    }
}

fn update(args: &[&str]) -> io::Result<()> {
    let options = Options::parse("update", args)?;
    if let Some(name) = options.names.first() {
        return Err(usage(format!(
            "The JoinBud packages share one version, so update moves all of them. Leave out {name}"
        )));
    }
    let project = Package::current()?;
    let target = numbers(VERSION);
    let wanted = format!("^{VERSION}");
    let (mut groups, mut notes) = ([(false, Vec::new()), (true, Vec::new())], Vec::new());
    let mut current = 0;
    for (name, spec, dev) in project.dependencies() {
        if !name.starts_with("@joinbud/") {
            continue;
        }
        let Some(declared) = numbers(spec) else {
            notes.push(format!("{name} is {spec}, which update leaves alone"));
            continue;
        };
        let there = resolve(&project.dir, name)
            .and_then(|(_, manifest)| numbers(manifest["version"].as_str()?));
        if Some(declared.max(there.unwrap_or_default())) > target {
            return Err(err(format!(
                "{name} is newer than this CLI, which is {VERSION}. Update the CLI first: {}",
                cli_update()
            )));
        }
        if Some(declared) == target && there == target {
            current += 1;
        } else {
            groups[usize::from(dev)].1.push(format!("{name}@{wanted}"));
        }
    }
    let manager = Manager::of(&project.dir);
    let commands: Vec<_> = groups
        .into_iter()
        .filter(|(_, specs)| !specs.is_empty())
        .map(|(dev, specs)| manager.add(&project.dir, &specs, dev))
        .collect();
    if commands.is_empty() && !options.json {
        for note in &notes {
            println!("{note}");
        }
        match (current, notes.len()) {
            (0, 0) => println!("{} has no JoinBud package", project.name()),
            (0, _) => {}
            _ => ui::success(&format!("The JoinBud packages are at {VERSION}")),
        }
        return Ok(());
    }
    let plan = Plan {
        title: format!("Update the JoinBud packages to {VERSION} in"),
        project,
        manager,
        copies: Vec::new(),
        commands,
        setup: Vec::new(),
        notes,
    };
    if plan.carry_out(&options, json!({ "version": VERSION }))? && !options.json {
        println!();
        ui::success(&format!("Updated to {VERSION}"));
    }
    Ok(())
}

/// How a person updates this CLI, judged by where it runs from.
pub(crate) fn cli_update() -> &'static str {
    let npm = env::current_exe().is_ok_and(|path| {
        path.components()
            .any(|component| component.as_os_str() == "node_modules")
    });
    if npm {
        "npm install -g @joinbud/cli@latest"
    } else {
        "curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh | sh"
    }
}

pub(crate) fn run(args: &[&str]) -> io::Result<()> {
    match args {
        ["init", rest @ ..] => init(rest),
        ["add", rest @ ..] => add("add", rest),
        ["remove", rest @ ..] => remove(rest),
        ["update", rest @ ..] => update(rest),
        _ => Err(usage("Choose a command of joinbud project.")),
    }
}

/// Which project a `joinbud project` command is for, at the root of a workspace.
pub(crate) fn scope(command: &str) -> workspace::Scope {
    if matches!(command, "add" | "init") {
        workspace::Scope::Package
    } else {
        workspace::Scope::Project
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(manifest: Value) -> Package {
        Package {
            dir: PathBuf::from("/nowhere"),
            manifest,
        }
    }

    #[test]
    fn a_feature_brings_the_adapter_of_the_framework_in_use() {
        let gate = named("@joinbud/gate").unwrap();
        let of = |framework: &str| {
            gate.packages(&project(json!({ "dependencies": { framework: "1" } })))
        };
        assert_eq!(of("react"), ["@joinbud/gate", "@joinbud/gate-react"]);
        assert_eq!(of("svelte"), ["@joinbud/gate", "@joinbud/gate-svelte"]);
        assert_eq!(of("express"), ["@joinbud/gate"]);
        let delta = named("delta").unwrap();
        let framework = project(json!({ "dependencies": { "react": "1", "@joinbud/react": "1" } }));
        assert_eq!(delta.packages(&framework), ["@joinbud/delta"]);
        assert!(
            named("gat")
                .err()
                .unwrap()
                .to_string()
                .contains("Did you mean gate?")
        );
    }

    #[test]
    fn removing_a_feature_keeps_what_another_one_needs() {
        let app = project(json!({ "dependencies": {
            "react": "1", "@joinbud/react": "1", "@joinbud/router": "1", "@joinbud/forms": "1",
            "@joinbud/gate": "1", "@joinbud/gate-react": "1", "@joinbud/gate-server": "1"
        }}));
        let of = |name: &str| removable(&app, &[named(name).unwrap()]);
        assert_eq!(
            of("gate").0,
            [
                "@joinbud/gate",
                "@joinbud/gate-react",
                "@joinbud/gate-server"
            ]
        );
        let (packages, notes) = of("router");
        assert_eq!(packages, ["@joinbud/router"]);
        assert_eq!(notes, ["@joinbud/react stays, because forms needs it"]);
    }

    #[test]
    fn reads_the_numbers_of_a_version() {
        assert_eq!(numbers("^0.4.0"), Some([0, 4, 0]));
        assert_eq!(numbers(">=1.12.3-beta.1"), Some([1, 12, 3]));
        for other in [
            "workspace:*",
            "catalog:",
            "file:./x-0.4.0.tgz",
            "latest",
            "*",
        ] {
            assert_eq!(numbers(other), None, "{other}");
        }
    }
}
