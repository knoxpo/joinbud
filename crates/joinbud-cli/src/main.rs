//! Native entry points for Joinbud contributor and editor tooling.
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]
mod doctor;
mod documents;
mod editor;
mod generations;
mod routes;
mod wire;

use std::io;
use std::process::ExitCode;
fn main() -> ExitCode {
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
        .map(|g| println!("Route generation {} (.joinbud/routes.ts)", g.revision)),
        ["check"] => routes::check(None),
        ["check", "--entry", entry] => routes::check(Some(std::path::Path::new(entry))),
        ["lsp", "--stdio"] => editor::run(io::stdin().lock(), io::stdout()),
        ["doctor", "--editor"] => doctor::run(),
        ["--version"] => {
            println!(
                "joinbud {} (analyzer {})",
                env!("CARGO_PKG_VERSION"),
                joinbud_analysis::ANALYZER_VERSION
            );
            Ok(())
        }
        _ => Err(io::Error::other(
            "usage: joinbud lsp --stdio | joinbud doctor --editor | joinbud check [--entry FILE] | joinbud --version",
        )),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("joinbud: {error}");
            ExitCode::FAILURE
        }
    }
}
