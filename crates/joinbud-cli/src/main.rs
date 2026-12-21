//! Native entry points for Joinbud contributor and editor tooling.
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]
mod app;
mod compute;
mod delta;
mod doctor;
mod documents;
mod editor;
mod forms;
mod generations;
mod native;
mod routes;
mod ui;
mod wire;

use std::io::{self, Write};
use std::process::ExitCode;
fn main() -> ExitCode {
    joinbud_analysis::on_analysis_stack(run)
}

fn run() -> ExitCode {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let result = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["routes", action @ ("generate" | "check")] => joinbud_compiler::generate::routes(
            &std::env::current_dir().unwrap_or_default(),
            *action == "check",
        )
        .map(|g| {
            ui::success(&format!(
                "Route generation {} (.joinbud/routes.ts)",
                g.revision
            ))
        }),
        ["routes", "inspect"] => routes::inspect(false),
        ["routes", "inspect", "--json"] => routes::inspect(true),
        ["check", rest @ ..] => app::check_command(rest),
        ["lsp", "--stdio"] => editor::run(io::stdin().lock(), io::stdout()),
        ["doctor", "--editor"] => doctor::run(),
        ["compute", rest @ ..] => compute::run(rest),
        ["forms", rest @ ..] => forms::run(rest),
        ["delta", rest @ ..] => delta::run(rest),
        ["--version"] => {
            println!(
                "joinbud {} (analyzer {}, {} {})",
                env!("CARGO_PKG_VERSION"),
                joinbud_analysis::ANALYZER_VERSION,
                env!("JOINBUD_BUILD_REVISION"),
                env!("JOINBUD_BUILD_PROFILE"),
            );
            Ok(())
        }
        remaining => app::run(remaining),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            // An editor closing the transport may already have disconnected its stderr reader.
            // Piped stderr keeps the plain `joinbud: message` form that editors and scripts read.
            let paint = ui::Paint::new(ui::Stream::Err);
            let mut stderr = io::stderr().lock();
            let _ = writeln!(stderr, "{} {error}", paint.error_label());

            ExitCode::FAILURE
        }
    }
}
