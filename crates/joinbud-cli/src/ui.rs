//! Terminal presentation for human-facing CLI output, in the style of Vite and Bun.
//!
//! Colour and symbols appear only when the stream is a terminal, `NO_COLOR` is unset and
//! `TERM` is not `dumb`; `FORCE_COLOR` turns them on for piped output. Piped and CI output
//! stays plain text, so scripts and tests that read it are unaffected. Machine-readable
//! output (`--json`, `--version`, the LSP transport) never goes through this module.
use super::components::{COMPONENTS, Command, Component, TOOLS};
use std::io::IsTerminal;
use std::time::Duration;

/// Which standard stream a line is written to; each is checked for a terminal separately.
#[derive(Clone, Copy)]
pub(crate) enum Stream {
    Out,
    Err,
}

pub(crate) fn styled(stream: Stream) -> bool {
    let set = |name: &str| std::env::var_os(name).is_some_and(|value| !value.is_empty());
    if set("NO_COLOR") || std::env::var("TERM").is_ok_and(|term| term == "dumb") {
        return false;
    }
    if std::env::var("FORCE_COLOR").is_ok_and(|value| !value.is_empty() && value != "0") {
        return true;
    }
    match stream {
        Stream::Out => std::io::stdout().is_terminal(),
        Stream::Err => std::io::stderr().is_terminal(),
    }
}

/// A palette bound to one stream: every method returns plain text when styling is off.
#[derive(Clone, Copy)]
pub(crate) struct Paint(bool);

impl Paint {
    pub(crate) fn new(stream: Stream) -> Self {
        Self(styled(stream))
    }
    pub(crate) fn on(self) -> bool {
        self.0
    }
    fn wrap(self, code: &str, text: &str) -> String {
        if self.0 {
            format!("\x1b[{code}m{text}\x1b[0m")
        } else {
            text.to_owned()
        }
    }
    pub(crate) fn bold(self, text: &str) -> String {
        self.wrap("1", text)
    }
    pub(crate) fn dim(self, text: &str) -> String {
        self.wrap("2", text)
    }
    pub(crate) fn green(self, text: &str) -> String {
        self.wrap("32", text)
    }
    pub(crate) fn bold_green(self, text: &str) -> String {
        self.wrap("1;32", text)
    }
    pub(crate) fn red(self, text: &str) -> String {
        self.wrap("31", text)
    }
    pub(crate) fn cyan(self, text: &str) -> String {
        self.wrap("36", text)
    }
    pub(crate) fn yellow(self, text: &str) -> String {
        self.wrap("33", text)
    }
    /// Error label: a red badge on a terminal, `joinbud:` when piped (as editors expect).
    pub(crate) fn error_label(self) -> String {
        if self.0 {
            "\x1b[1;41;97m ERROR \x1b[0m".to_owned()
        } else {
            "joinbud:".to_owned()
        }
    }
}

/// `✓ message` on a terminal, the bare message otherwise.
pub(crate) fn success(message: &str) {
    let p = Paint::new(Stream::Out);
    if p.on() {
        println!("{} {message}", p.green("✓"));
    } else {
        println!("{message}");
    }
}

/// `✗ label: message` on stderr; `label: message` when piped.
pub(crate) fn failure(label: &str, message: &dyn std::fmt::Display) {
    let p = Paint::new(Stream::Err);
    if p.on() {
        eprintln!("{} {} {message}", p.red("✗"), p.bold(label));
    } else {
        eprintln!("{label}: {message}");
    }
}

/// A dimmed follow-up line such as a hint; omitted from plain output unless `always`.
pub(crate) fn hint(message: &str, always: bool) {
    let p = Paint::new(Stream::Out);
    if p.on() {
        println!("  {}", p.dim(message));
    } else if always {
        println!("{message}");
    }
}

/// Vite-style durations: `840ms`, then `1.42s`.
pub(crate) fn duration(elapsed: Duration) -> String {
    let ms = elapsed.as_millis();
    if ms < 1000 {
        format!("{ms}ms")
    } else {
        format!("{:.2}s", elapsed.as_secs_f64())
    }
}

/// Human file sizes in decimal kilobytes, as Vite reports them.
pub(crate) fn size(bytes: u64) -> String {
    if bytes < 1000 {
        format!("{bytes} B")
    } else if bytes < 1_000_000 {
        format!("{:.2} kB", bytes as f64 / 1000.0)
    } else {
        format!("{:.2} MB", bytes as f64 / 1_000_000.0)
    }
}

/// Options that every command accepts.
pub(crate) const SHARED: &[(&str, &str)] = &[
    (
        "--project <name>",
        "Run in this project of the workspace, by name or directory",
    ),
    (
        "--all",
        "Run in every project: check, test, build, doctor, update",
    ),
    ("--help, -h", "Explain a component or a command"),
];

/// The bud, one letter for each pixel. `assets/logo.svg` is the original.
const LOGO: [&str; 20] = [
    ".llll...........ggg.",
    ".lllllll.....gggggg.",
    "..llllllll.gggggggg.",
    "...lllllll.ggggggg..",
    ".....llllllggggg....",
    "......yyyyyyyy......",
    "....hhhyyyyyyyyy....",
    "...hhyyyyyyyyyyyy...",
    "..hhyyyyyyyyyyyyyy..",
    "..hyyyyyyyyyyyyyyo..",
    ".yyyyewyyyyyyewyyyo.",
    ".yyyyeeyyyyyyeeyyyo.",
    ".yyyyeeyyyyyyeeyyyo.",
    ".yppppyyeyyeyyppppo.",
    ".yppppyyyeeyyyppppo.",
    "..yyyyyyyyyyyyyyoo..",
    "..oyyyyyyyyyyyyooo..",
    "...oooyyyyyyooooo...",
    "....oooooooooooo....",
    "......oooooooo......",
];

/// The colour of a pixel: 24-bit, and the nearest of the 256 colours.
fn ink(pixel: u8, exact: bool) -> Option<&'static str> {
    let (rgb, indexed) = match pixel {
        b'l' => ("2;70;192;138", "5;78"),
        b'g' => ("2;31;157;107", "5;36"),
        b'h' => ("2;253;246;216", "5;230"),
        b'y' => ("2;246;227;164", "5;222"),
        b'o' => ("2;233;196;106", "5;179"),
        b'p' => ("2;244;163;168", "5;217"),
        b'e' => ("2;15;61;46", "5;22"),
        b'w' => ("2;255;255;255", "5;231"),
        _ => return None,
    };
    Some(if exact { rgb } else { indexed })
}

/// The logo in half blocks: every character shows two pixels, one above the other.
fn logo(exact: bool) -> Vec<String> {
    LOGO.chunks(2)
        .map(|rows| {
            let mut line = String::new();
            for (above, below) in rows[0].bytes().zip(rows[1].bytes()) {
                line.push_str(&match (ink(above, exact), ink(below, exact)) {
                    (None, None) => " ".to_owned(),
                    (Some(above), None) => format!("\x1b[38;{above}m▀\x1b[0m"),
                    (None, Some(below)) => format!("\x1b[38;{below}m▄\x1b[0m"),
                    (Some(above), Some(below)) => {
                        format!("\x1b[38;{above};48;{below}m▀\x1b[0m")
                    }
                });
            }
            line
        })
        .collect()
}

/// The logo with `details` beside it, or `None` where it cannot be shown: piped output, a
/// terminal without colour or a narrow window.
pub(crate) fn banner(details: &[String]) -> Option<String> {
    let columns = console::Term::stdout().size_checked()?.1;
    if !styled(Stream::Out) || !std::io::stdout().is_terminal() || columns < 64 {
        return None;
    }
    let exact = std::env::var("COLORTERM")
        .is_ok_and(|value| matches!(value.as_str(), "truecolor" | "24bit"))
        || std::env::var_os("WT_SESSION").is_some();
    let logo = logo(exact);
    let start = logo.len().saturating_sub(details.len()) / 2;
    Some(
        logo.iter()
            .enumerate()
            .map(|(i, line)| {
                let detail = i.checked_sub(start).and_then(|i| details.get(i));
                format!("  {line}    {}\n", detail.map_or("", String::as_str))
            })
            .collect(),
    )
}

fn heading(p: Paint) -> String {
    format!(
        "\n  {} {}  {}\n",
        p.bold_green("joinbud"),
        p.green(&format!("v{}", env!("CARGO_PKG_VERSION"))),
        p.dim("The application suite for TypeScript"),
    )
}

/// A titled list with aligned descriptions; empty without rows.
fn section(p: Paint, title: &str, rows: &[(String, &str)], width: usize) -> String {
    if rows.is_empty() {
        return String::new();
    }
    let mut out = format!("\n  {}\n", p.bold(title));
    for (name, about) in rows {
        // Pad before painting so escape codes do not skew the columns.
        let padded = format!("{name:<width$}");
        out.push_str(&format!("    {}  {}\n", p.cyan(&padded), p.dim(about)));
    }
    out
}

fn width(rows: &[(String, &str)]) -> usize {
    rows.iter().map(|(name, _)| name.len()).max().unwrap_or(0)
}

/// The `joinbud --help` screen.
pub(crate) fn help() -> String {
    let p = Paint::new(Stream::Out);
    let components: Vec<_> = COMPONENTS
        .iter()
        .map(|c| (c.name.to_owned(), c.about))
        .collect();
    let app: Vec<_> = COMPONENTS
        .iter()
        .filter(|c| c.name == "app")
        .flat_map(|c| c.commands)
        .map(|c| (c.name(), c.about))
        .chain([(
            "run, server".to_owned(),
            "Short for joinbud native run and joinbud native server",
        )])
        .collect();
    let tools: Vec<_> = TOOLS
        .iter()
        .map(|c| (c.usage.to_owned(), c.about))
        .collect();
    let project: Vec<_> = COMPONENTS
        .iter()
        .filter(|c| c.name == "project")
        .flat_map(|c| c.commands)
        .map(|c| (c.name(), c.about))
        .collect();
    let shared: Vec<_> = SHARED
        .iter()
        .map(|(usage, about)| ((*usage).to_owned(), *about))
        .collect();
    let width = [&components, &app, &project, &tools, &shared]
        .map(|rows| width(rows))
        .into_iter()
        .max()
        .unwrap_or(0);
    format!(
        "{}\n  {}  joinbud {}\n{}{}{}{}{}\n  Run {} or {} for details.\n\n  {}  {}\n",
        super::menu::banner().unwrap_or_else(|| heading(p)),
        p.bold("Usage"),
        p.cyan("<component> <command> [options]"),
        section(p, "Components", &components, width),
        section(p, "App commands, which need no component", &app, width),
        section(p, "Features of a project", &project, width),
        section(p, "Tools", &tools, width),
        section(p, "Options of every command", &shared, width),
        p.cyan("joinbud <component> --help"),
        p.cyan("joinbud <component> <command> --help"),
        p.bold("Docs"),
        p.cyan("https://joinbud.knoxpo.com/docs/cli/")
    )
}

/// The `joinbud <component> --help` screen.
pub(crate) fn component_help(component: &Component, stream: Stream) -> String {
    let p = Paint::new(stream);
    let rows: Vec<_> = component
        .commands
        .iter()
        .map(|c| (c.name(), c.about))
        .collect();
    format!(
        "\n  {}\n\n  {}  joinbud {} {}\n{}\n  Run {} for its options.\n",
        component.about,
        p.bold("Usage"),
        component.name,
        p.cyan("<command> [options]"),
        section(p, "Commands", &rows, width(&rows)),
        p.cyan(&format!("joinbud {} <command> --help", component.name)),
    )
}

/// The `joinbud <component> <command> --help` screen. `prefix` is what precedes the command.
pub(crate) fn command_help(prefix: &str, command: &Command) -> String {
    let p = Paint::new(Stream::Out);
    let rows: Vec<_> = command
        .options
        .iter()
        .map(|(name, about)| ((*name).to_owned(), *about))
        .collect();
    format!(
        "\n  {}\n\n  {}  {prefix} {}\n{}\n",
        command.about,
        p.bold("Usage"),
        p.cyan(command.usage),
        section(p, "Options", &rows, width(&rows)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_durations_and_sizes_like_vite() {
        assert_eq!(duration(Duration::from_millis(840)), "840ms");
        assert_eq!(duration(Duration::from_millis(1420)), "1.42s");
        assert_eq!(size(512), "512 B");
        assert_eq!(size(14_230), "14.23 kB");
        assert_eq!(size(2_500_000), "2.50 MB");
    }

    #[test]
    fn the_logo_is_drawn_in_known_colours() {
        for row in LOGO {
            assert_eq!(row.len(), 20, "{row}");
            assert!(row.bytes().all(|p| p == b'.' || ink(p, true).is_some()));
        }
        assert_eq!(logo(true).len(), 10);
        assert!(!logo(false).concat().contains(";2;"));
    }

    #[test]
    fn plain_paint_has_no_escape_codes() {
        let plain = Paint(false);
        assert_eq!(plain.green("ok"), "ok");
        assert_eq!(plain.error_label(), "joinbud:");
        assert!(Paint(true).green("ok").starts_with("\x1b[32m"));
    }

    #[test]
    fn help_names_every_component_and_command() {
        let text = help();
        for component in COMPONENTS {
            assert!(text.contains(&format!("    {} ", component.name)));
            let own = component_help(component, Stream::Out);
            for command in component.commands {
                assert!(own.contains(&format!("    {} ", command.name())));
                let detail = command_help("joinbud x", command);
                assert!(detail.contains(&format!("joinbud x {}", command.usage)));
                for (option, about) in command.options {
                    assert!(detail.contains(option) && detail.contains(about));
                }
            }
        }
        for command in [
            "create",
            "dev",
            "package",
            "run, server",
            "add",
            "update",
            "lsp --stdio",
            "completion",
            "--version",
            "--project <name>",
        ] {
            assert!(
                text.contains(&format!("    {command} ")),
                "help is missing {command}"
            );
        }
    }
}
