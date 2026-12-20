//! Terminal presentation for human-facing CLI output, in the style of Vite and Bun.
//!
//! Colour and symbols appear only when the stream is a terminal, `NO_COLOR` is unset and
//! `TERM` is not `dumb`; `FORCE_COLOR` turns them on for piped output. Piped and CI output
//! stays plain text, so scripts and tests that read it are unaffected. Machine-readable
//! output (`--json`, `--version`, the LSP transport) never goes through this module.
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

/// The `joinbud --help` screen.
pub(crate) fn help() -> String {
    let p = Paint::new(Stream::Out);
    let groups: &[(&str, &[(&str, &str)])] = &[
        (
            "Create",
            &[(
                "create <dir> [--target native] [--link]",
                "Scaffold a web or native app (--packages DIR: local archives)",
            )],
        ),
        (
            "Develop",
            &[
                (
                    "dev [--bundler vite|bun]",
                    "Start the development server with hot replacement",
                ),
                (
                    "check [--entry FILE]",
                    "Validate routes, providers and TypeScript",
                ),
                ("test", "Run the application's test script"),
                (
                    "routes generate|check",
                    "Write or verify .joinbud/routes.ts",
                ),
                ("routes inspect [--json]", "List routes and their outlets"),
                (
                    "forms init",
                    "Set up a shared Form UI entry in the application",
                ),
                (
                    "forms add <kind> [--as NAME]",
                    "Copy an editable Form UI widget into the application",
                ),
                (
                    "compute check <crate-dir>...",
                    "Verify Rust compute exports and generated bindings",
                ),
                (
                    "compute inspect <crate-dir>... [--json]",
                    "List Rust compute exports as TypeScript sees them",
                ),
                (
                    "compute build <crate-dir>... [--out <file>]",
                    "Link every Rust export into one .wasm (joinbud build links only those in use)",
                ),
            ],
        ),
        (
            "Build and ship",
            &[
                (
                    "build [--bundler vite|bun]",
                    "Check, then build for production into dist/",
                ),
                ("preview", "Serve the production build locally"),
                (
                    "analyze [--json]",
                    "Explain asset sizes and provider decisions",
                ),
                ("bench", "Run and record the bench script"),
                (
                    "package --target bun [--out DIR]",
                    "Package dist/ as a static Bun server",
                ),
            ],
        ),
        (
            "Native desktop (--target native, or set by joinbud create)",
            &[
                (
                    "dev | build | check | analyze",
                    "Run with the app's @joinbud/native and Node.js 24",
                ),
                ("run", "Open the last successful native build"),
                ("server build <entry>", "Build the native HTTP API server"),
                (
                    "server run [--listen ADDR]",
                    "Run the last server build (default 127.0.0.1:3000)",
                ),
            ],
        ),
        (
            "Tooling",
            &[
                (
                    "doctor [--editor]",
                    "Check Bun, TypeScript, Vite, the compiler, compute and native tools",
                ),
                ("lsp --stdio", "Run the language server for editors"),
                ("--version", "Print version and build details"),
            ],
        ),
    ];
    let mut out = format!(
        "\n  {} {}  {}\n\n  {}  joinbud {}\n",
        p.bold_green("joinbud"),
        p.green(&format!("v{}", env!("CARGO_PKG_VERSION"))),
        p.dim("The application suite for TypeScript"),
        p.bold("Usage"),
        p.cyan("<command> [options]"),
    );
    // One column for every command, sized to the longest, so descriptions line up.
    let width = groups
        .iter()
        .flat_map(|(_, rows)| rows.iter().map(|(command, _)| command.len()))
        .max()
        .unwrap_or(0)
        + 2;
    for (title, rows) in groups {
        out.push_str(&format!("\n  {}\n", p.bold(title)));
        for (command, about) in *rows {
            // Pad before painting so escape codes do not skew the columns.
            let padded = format!("{command:<width$}");
            out.push_str(&format!("    {} {}\n", p.cyan(&padded), p.dim(about)));
        }
    }
    out.push_str(&format!(
        "\n  {}  {}\n",
        p.bold("Docs"),
        p.cyan("https://knoxpo.github.io/joinbud/")
    ));
    out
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
    fn plain_paint_has_no_escape_codes() {
        let plain = Paint(false);
        assert_eq!(plain.green("ok"), "ok");
        assert_eq!(plain.error_label(), "joinbud:");
        assert!(Paint(true).green("ok").starts_with("\x1b[32m"));
    }

    #[test]
    fn help_lists_every_command_in_aligned_rows() {
        let text = help();
        for command in [
            "create <dir>",
            "dev",
            "check [--entry FILE]",
            "build",
            "preview",
            "analyze [--json]",
            "bench",
            "package --target bun",
            "doctor [--editor]",
            "routes inspect",
            "compute check <crate-dir>...",
            "compute inspect <crate-dir>... [--json]",
            "compute build <crate-dir>... [--out <file>]",
            "lsp --stdio",
            "create <dir> [--target native]",
            "dev | build | check | analyze",
            "run",
            "server build <entry>",
            "server run [--listen ADDR]",
        ] {
            assert!(text.contains(command), "help is missing {command}");
        }
    }
}
