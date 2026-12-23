//! What `joinbud` shows on its own: the logo beside this folder's details, and what to do here.
use super::features;
use super::packages::Manager;
use super::ui::{self, Paint, Stream};
use super::workspace::{Package, Workspace};
use super::{components, prompt};
use std::io;

/// The version and what is in this folder.
fn details() -> Vec<String> {
    let p = Paint::new(Stream::Out);
    let mut lines = vec![
        format!(
            "{} {}",
            p.bold_green("joinbud"),
            p.green(&format!("v{}", env!("CARGO_PKG_VERSION")))
        ),
        p.dim("The application suite for TypeScript"),
        String::new(),
    ];
    let mut row = |label: &str, value: &str| {
        lines.push(format!("{} {value}", p.dim(&format!("{label:<10}"))));
    };
    row(
        "Build",
        &format!(
            "{} {}",
            env!("JOINBUD_BUILD_REVISION"),
            env!("JOINBUD_BUILD_PROFILE")
        ),
    );
    if let Ok(project) = Package::current() {
        row("Project", &project.name());
        let manager = Manager::of(&project.dir).name();
        match Workspace::find(&project.dir) {
            Some(workspace) => row(
                "Workspace",
                &format!("{manager}, {} packages", workspace.packages.len()),
            ),
            None => row("Packages", manager),
        }
        let names: Vec<_> = features::installed(&project)
            .iter()
            .map(|feature| feature.name)
            .collect();
        if !names.is_empty() {
            row("Features", &names.join(", "));
        }
    }
    lines
}

/// The logo with details beside it, on a terminal that can show it.
pub(crate) fn banner() -> Option<String> {
    ui::banner(&details()).map(|banner| format!("\n{banner}"))
}

pub(crate) fn print_logo() {
    if let Some(banner) = banner() {
        println!("{banner}");
    }
}

/// `joinbud` without a command: choose one.
pub(crate) fn run() -> io::Result<()> {
    print_logo();
    let project = Package::current().ok();
    let workspace = project
        .as_ref()
        .and_then(|project| Workspace::find(&project.dir));
    let at_root = |project: &Package| workspace.as_ref().is_some_and(|w| w.root == project.dir);
    let projects = workspace.as_ref().map_or(0, |w| w.projects().len());
    let mut items: Vec<(&[&str], &str, &str)> = Vec::new();
    match &project {
        Some(project) => {
            if project.is_app() || (at_root(project) && projects > 0) {
                items.push((&["dev"], "Start the development server", "joinbud dev"));
                items.push((&["check"], "Check the code", "joinbud check"));
            }
            items.push((&["add"], "Add a feature", "joinbud add"));
            if project.uses_joinbud() || (at_root(project) && projects > 0) {
                items.push((&["remove"], "Remove a feature", "joinbud remove"));
                items.push((&["update"], "Update the JoinBud packages", "joinbud update"));
            }
            if at_root(project) {
                items.push((&["create"], "Create an application", "joinbud create"));
            }
        }
        None => items.push((&["create"], "Create an application", "joinbud create")),
    }
    items.push((
        &["doctor"],
        "Check this machine and project",
        "joinbud doctor",
    ));
    items.push((&["help"], "Show every command", "joinbud help"));
    let chosen = prompt::select("What do you want to do?", &items)?;
    components::dispatch(chosen)
}
