//! Native entry points for Joinbud contributor and editor tooling.
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]
mod app;
mod completion;
mod components;
mod compute;
mod delta;
mod doctor;
mod documents;
mod editor;
mod features;
mod forms;
mod gate;
mod generations;
mod menu;
mod native;
mod packages;
mod prompt;
mod routes;
mod ui;
mod wire;
mod workspace;

use std::io::{self, Write};
use std::process::ExitCode;
fn main() -> ExitCode {
    joinbud_analysis::on_analysis_stack(run)
}

/// Applies the options that every command accepts, then runs the command.
fn start(args: &[&str]) -> io::Result<()> {
    // These two pass on words that belong to someone else.
    if matches!(args.first(), Some(&("__complete" | "lsp"))) {
        return components::dispatch(args);
    }
    let selection = workspace::Selection::parse(args)?;
    if selection
        .rest
        .iter()
        .any(|arg| matches!(*arg, "--yes" | "--json"))
    {
        prompt::off();
    }
    // Help starts nothing, so it needs no project.
    let help = selection
        .rest
        .iter()
        .any(|arg| matches!(*arg, "--help" | "-h" | "help"));
    if selection.all && !help {
        return workspace::all(&selection.rest);
    }
    if let Some(project) = selection.project.filter(|_| !help) {
        workspace::enter(project)?;
    }
    components::dispatch(&selection.rest)
}

fn run() -> ExitCode {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let args: Vec<_> = args.iter().map(String::as_str).collect();
    let Err(error) = start(&args) else {
        return ExitCode::SUCCESS;
    };
    let cause = error.get_ref();
    if let Some(status) = cause.and_then(|cause| cause.downcast_ref::<components::Status>()) {
        return ExitCode::from(status.0);
    }
    let code = if cause.is_some_and(|cause| cause.is::<components::Usage>()) {
        2
    } else {
        1
    };
    // An editor closing the transport may already have disconnected its stderr reader.
    let mut stderr = io::stderr().lock();
    if args.first() == Some(&"gate") && args.contains(&"--json") {
        // The Gate commands report every failure in this form.
        let report = serde_json::json!({ "error": error.to_string(), "issues": [] });
        let _ = writeln!(stderr, "{report}");
    } else {
        // Piped stderr keeps the plain `joinbud: message` form that editors and scripts read.
        let paint = ui::Paint::new(ui::Stream::Err);
        let _ = writeln!(stderr, "{} {error}", paint.error_label());
    }
    ExitCode::from(code)
}
