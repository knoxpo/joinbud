//! `joinbud delta explain`: static checks and plan explanations for `@joinbud/delta` code.
use std::io::{self, Write};
use std::path::Path;

/// `joinbud delta explain [--json] <file>...`
///
/// Prints one line per finding and per `computed`, or a JSON object keyed by file. Fails when
/// any file has an error-level finding, so it can gate a commit; warnings do not fail.
pub(crate) fn run(args: &[&str]) -> io::Result<()> {
    let (json, files): (Vec<&str>, Vec<&str>) = match args {
        ["explain", rest @ ..] => rest.iter().partition(|arg| **arg == "--json"),
        _ => {
            return Err(super::components::usage(
                "usage: joinbud delta explain [--json] <file>...",
            ));
        }
    };
    if files.is_empty() {
        return Err(super::components::usage(
            "usage: joinbud delta explain [--json] <file>...",
        ));
    }
    let mut errors = 0usize;
    let mut reports = serde_json::Map::new();
    let mut text = String::new();
    for file in files {
        let source = std::fs::read_to_string(file)
            .map_err(|error| io::Error::other(format!("{file}: {error}")))?;
        let report = delta_analysis::analyze(Path::new(file), &source);
        errors += report
            .findings
            .iter()
            .filter(|finding| finding.severity == delta_analysis::Severity::Error)
            .count();
        text += &delta_analysis::render(file, &report);
        reports.insert(
            file.to_string(),
            serde_json::to_value(&report).map_err(io::Error::other)?,
        );
    }
    let mut out = io::stdout().lock();
    if json.is_empty() {
        out.write_all(text.as_bytes())?;
    } else {
        writeln!(out, "{}", serde_json::Value::Object(reports))?;
    }
    if errors > 0 {
        return Err(io::Error::other(format!(
            "{errors} error{} in Delta code",
            if errors == 1 { "" } else { "s" }
        )));
    }
    Ok(())
}
