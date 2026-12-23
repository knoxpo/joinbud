//! The command tree: `joinbud <component> <command>`.
//!
//! [`COMPONENTS`] is the one place a component is registered. Dispatch, every help screen and the
//! suggestions for mistyped names read it.
use super::{app, compute, delta, doctor, editor, forms, gate, routes, ui};
use std::fmt;
use std::io;

/// One command of a component.
pub(crate) struct Command {
    /// What follows the component. The leading words, up to the first argument, are its name.
    pub(crate) usage: &'static str,
    /// What it does, in one line.
    pub(crate) about: &'static str,
    /// Arguments and options that need an explanation.
    pub(crate) options: &'static [(&'static str, &'static str)],
}

impl Command {
    pub(crate) fn name(&self) -> String {
        self.words().collect::<Vec<_>>().join(" ")
    }
    fn words(&self) -> impl Iterator<Item = &'static str> {
        self.usage
            .split(' ')
            .take_while(|word| word.starts_with(|c: char| c.is_ascii_lowercase()))
    }
}

/// A product or area with commands of its own.
pub(crate) struct Component {
    pub(crate) name: &'static str,
    pub(crate) about: &'static str,
    pub(crate) commands: &'static [Command],
    /// Runs a command listed above. Receives everything after the component's name.
    run: fn(&[&str]) -> io::Result<()>,
}

const fn command(
    usage: &'static str,
    about: &'static str,
    options: &'static [(&'static str, &'static str)],
) -> Command {
    Command {
        usage,
        about,
        options,
    }
}

const TARGET: (&str, &str) = (
    "--target web|native",
    "Override joinbud.target of package.json",
);
const ENTRY: (&str, &str) = (
    "--entry <file>",
    "Override the native entry of package.json",
);
const MODULE: (&str, &str) = (
    "--native-module <file>",
    "Compile this TypeScript module to Rust (native)",
);
const BUNDLER: (&str, &str) = ("--bundler vite|bun", "Bundler of a web app (default vite)");
const DATA: (&str, &str) = ("--data <file>", "Database file (default: gate.db)");
const JSON: (&str, &str) = ("--json", "Print JSON");
const NOW: (&str, &str) = (
    "--now <ms>",
    "Time to evaluate at, in Unix milliseconds (default: the clock)",
);
const MANIFEST: (&str, &str) = (
    "<manifest>",
    "Definitions: a .json file, or a module that exports them",
);
const EXPECT: (&str, &str) = (
    "--expect <revision>",
    "Revision you believe is in effect (0: no file yet)",
);

/// Every component, in the order the help lists them.
pub(crate) const COMPONENTS: &[Component] = &[
    Component {
        name: "app",
        about: "Create, develop, build and ship an app (the word app is optional)",
        commands: &[
            command(
                "create <dir> [--target web|native] [--link | --packages <dir>]",
                "Scaffold a web or native app",
                &[
                    ("--target web|native", "What to create (default web)"),
                    ("--link", "Link the packages of a development install"),
                    ("--packages <dir>", "Use local package archives"),
                ],
            ),
            command(
                "dev [options]",
                "Start the development server with hot replacement",
                &[
                    BUNDLER,
                    TARGET,
                    ENTRY,
                    MODULE,
                    ("...", "Other options go to the development server"),
                ],
            ),
            command(
                "check [options]",
                "Validate routes, providers and TypeScript",
                &[TARGET, ENTRY, MODULE],
            ),
            command("test", "Run the application's test script", &[]),
            command(
                "build [options]",
                "Check, then build for production into dist/",
                &[BUNDLER, TARGET, ENTRY, MODULE],
            ),
            command(
                "preview [options]",
                "Serve the production build locally",
                &[("...", "Options go to vite preview")],
            ),
            command(
                "analyze [--json]",
                "Explain asset sizes and provider decisions",
                &[JSON, TARGET],
            ),
            command("bench", "Run and record the bench script", &[]),
            command(
                "package --target bun [--out <dir>]",
                "Package dist/ as a static Bun server",
                &[("--out <dir>", "Output directory (default joinbud-bun)")],
            ),
            command(
                "doctor [--editor]",
                "Check Bun, TypeScript, Vite, the compiler, compute and native tools",
                &[("--editor", "Check what an editor extension needs")],
            ),
        ],
        run: |args| match args {
            ["check", rest @ ..] => app::check_command(rest),
            ["doctor", "--editor"] => doctor::run(),
            _ => app::run(args),
        },
    },
    Component {
        name: "routes",
        about: "Typed route contracts",
        commands: &[
            command("generate", "Write .joinbud/routes.ts", &[]),
            command("check", "Verify the saved .joinbud/routes.ts", &[]),
            command("inspect [--json]", "List routes and their outlets", &[JSON]),
        ],
        run: routes::run,
    },
    Component {
        name: "forms",
        about: "Form widgets that you own and edit",
        commands: &[
            command(
                "init",
                "Set up a shared Form UI entry in the application",
                &[],
            ),
            command(
                "add <kind> [--as <name>]",
                "Copy an editable Form UI widget into the application",
                &[("--as <name>", "Folder and variant name (default: the kind)")],
            ),
        ],
        run: forms::run,
    },
    Component {
        name: "native",
        about: "Desktop apps in a GPUI window, and native HTTP servers",
        commands: &[
            command(
                "dev [options]",
                "Open the app and apply changes as you save",
                &[ENTRY, MODULE],
            ),
            command(
                "check [options]",
                "Run the native analysis and TypeScript",
                &[ENTRY, MODULE],
            ),
            command(
                "build [options]",
                "Build a new generation under .joinbud/native",
                &[ENTRY, MODULE],
            ),
            command(
                "analyze [options]",
                "Report the elements, classes and imports the app uses",
                &[JSON, ENTRY, MODULE],
            ),
            command("run", "Open the last successful native build", &[]),
            command(
                "doctor",
                "Check Node.js, Rust and the platform graphics tools",
                &[],
            ),
            command(
                "server build <entry>",
                "Build the native HTTP API server",
                &[],
            ),
            command(
                "server run [--listen <address>] [--timeout-ms <n>]",
                "Run the last server build",
                &[
                    (
                        "--listen <address>",
                        "Address and port (default 127.0.0.1:3000)",
                    ),
                    ("--timeout-ms <n>", "Longest time of one call"),
                ],
            ),
        ],
        run: app::native_command,
    },
    Component {
        name: "delta",
        about: "Checks for @joinbud/delta code",
        commands: &[command(
            "explain [--json] <file>...",
            "Report mistakes and explain how each computed value updates",
            &[JSON],
        )],
        run: delta::run,
    },
    Component {
        name: "compute",
        about: "Rust functions compiled to WebAssembly",
        commands: &[
            command(
                "check <crate-dir>...",
                "Verify Rust compute exports and generated bindings",
                &[],
            ),
            command(
                "inspect <crate-dir>... [--json]",
                "List Rust compute exports as TypeScript sees them",
                &[JSON],
            ),
            command(
                "build <crate-dir>... [--out <file>] [--optimize[=<wasm-opt>]]",
                "Link every Rust export into one .wasm",
                &[
                    ("--out <file>", "Output file"),
                    ("--optimize[=<wasm-opt>]", "Run wasm-opt on the result"),
                ],
            ),
        ],
        run: compute::run,
    },
    Component {
        name: "gate",
        about: "Feature flag configuration files",
        // `gate::tests` compares these usage lines with the TypeScript that runs them.
        // `init` and `gate::SERVER` are native.
        commands: &[
            command(
                "init",
                "Add definitions and a first draft to this directory",
                &[JSON],
            ),
            command(
                "serve",
                "Start a server with a web console, storage and sign-in",
                &[
                    DATA,
                    (
                        "--listen <address>",
                        "Address and port (default: 127.0.0.1:4680)",
                    ),
                    (
                        "--public-url <url>",
                        "Address people open. Required when other machines can connect",
                    ),
                    (
                        "--trust-proxy",
                        "Take the address of callers from X-Forwarded-For",
                    ),
                ],
            ),
            command(
                "reset-password <name>",
                "Print a link that sets a new password on that server",
                &[DATA],
            ),
            command(
                "backup <file>",
                "Copy the database of that server while it runs",
                &[DATA],
            ),
            command(
                "validate <manifest> <config>",
                "Check a configuration against the definitions",
                &[MANIFEST, JSON],
            ),
            command(
                "explain <manifest> <config> <feature> --context <file> [--now <ms>]",
                "Show how one decision is made",
                &[
                    MANIFEST,
                    ("--context <file>", "JSON file with the context to evaluate"),
                    NOW,
                    JSON,
                ],
            ),
            command(
                "diff <old> <new>",
                "List changed policies, and rollouts that move people",
                &[JSON],
            ),
            command(
                "simulate <manifest> <old> <new> --contexts <file> [--now <ms>]",
                "List the decisions that change for given contexts",
                &[
                    MANIFEST,
                    ("--contexts <file>", "JSON file with a list of contexts"),
                    NOW,
                    JSON,
                ],
            ),
            command(
                "publish <manifest> <draft> --to <file> --expect <revision> [--lift-kill-switch <feature>]...",
                "Validate a draft and put it into effect",
                &[
                    MANIFEST,
                    ("--to <file>", "Published file to replace"),
                    EXPECT,
                    (
                        "--lift-kill-switch <feature>",
                        "Allow the draft to drop this kill switch",
                    ),
                    JSON,
                ],
            ),
            command(
                "rollback <manifest> <file> --to-revision <n> --expect <revision>",
                "Publish the policies of an earlier revision again",
                &[
                    MANIFEST,
                    ("--to-revision <n>", "Revision to restore"),
                    EXPECT,
                    JSON,
                ],
            ),
            command(
                "stale <manifest> [config] [--now <ms>]",
                "List features that are due for review or removal",
                &[MANIFEST, NOW, JSON],
            ),
            command(
                "doctor",
                "Check the JavaScript runtime and whether this directory can be published to",
                &[JSON],
            ),
            command(
                "generate <manifest>",
                "Print the definitions as canonical JSON",
                &[MANIFEST, JSON],
            ),
        ],
        run: gate::run,
    },
];

/// Commands that belong to no component.
pub(crate) const TOOLS: &[Command] = &[
    command("lsp --stdio", "Run the language server for editors", &[]),
    command("--version", "Print version and build details", &[]),
];

/// Wrong usage. The process exits with 2, where a failed command exits with 1.
#[derive(Debug)]
pub(crate) struct Usage(pub(crate) String);
impl fmt::Display for Usage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Usage {}

/// A program that already explained why it failed, with the exit code to pass on.
#[derive(Debug)]
pub(crate) struct Status(pub(crate) u8);
impl fmt::Display for Status {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "exit code {}", self.0)
    }
}
impl std::error::Error for Status {}

/// An error of wrong usage.
pub(crate) fn usage(message: impl Into<String>) -> io::Error {
    io::Error::other(Usage(message.into()))
}

fn component(name: &str) -> Option<&'static Component> {
    COMPONENTS.iter().find(|component| component.name == name)
}

/// Commands whose name starts with the given words, or is the start of them. `server` finds
/// `server build` and `server run`, and `server run` finds one of them.
fn matching(commands: &'static [Command], args: &[&str]) -> Vec<&'static Command> {
    commands
        .iter()
        .filter(|command| {
            !args.is_empty()
                && command
                    .words()
                    .zip(args.iter().filter(|arg| !is_help(arg)))
                    .all(|(word, arg)| word == *arg)
        })
        .collect()
}

fn is_help(arg: &str) -> bool {
    matches!(arg, "--help" | "-h")
}

/// Edits (one letter added, removed or replaced) that turn `a` into `b`.
fn distance(a: &str, b: &str) -> usize {
    let mut row: Vec<usize> = (0..=b.chars().count()).collect();
    for (i, x) in a.chars().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in b.chars().enumerate() {
            let replaced = diagonal + usize::from(x != y);
            diagonal = row[j + 1];
            row[j + 1] = replaced.min(diagonal + 1).min(row[j] + 1);
        }
    }
    row[b.chars().count()]
}

fn unknown(args: &[&str], names: impl Iterator<Item = String>, prefix: &str) -> io::Error {
    let near = names
        .map(|name| {
            let words = name.split(' ').count().min(args.len());
            (distance(&args[..words].join(" "), &name), name)
        })
        // A short name is near almost anything, so it allows fewer edits.
        .filter(|(edits, name)| *edits <= (name.len() / 2).min(2))
        .min();
    let hint = near.map_or(String::new(), |(_, name)| {
        format!(" Did you mean {prefix} {name}?")
    });
    usage(format!(
        "Unknown command {prefix} {}.{hint} Run {prefix} --help for the list.",
        args[0]
    ))
}

/// Runs a component's command, or prints its help. `args` follow the component's name.
fn run(component: &'static Component, args: &[&str]) -> io::Result<()> {
    let prefix = format!("joinbud {}", component.name);
    if args.is_empty() {
        eprint!("{}", ui::component_help(component, ui::Stream::Err));
        return Err(usage(format!("Choose a command of {prefix}.")));
    }
    if is_help(args[0]) || args == ["help"] {
        print!("{}", ui::component_help(component, ui::Stream::Out));
        return Ok(());
    }
    let found = matching(component.commands, args);
    if found.is_empty() {
        return Err(unknown(
            args,
            component.commands.iter().map(Command::name),
            &prefix,
        ));
    }
    // What follows `--` belongs to the tool that the command starts.
    if args
        .iter()
        .take_while(|arg| **arg != "--")
        .any(|arg| is_help(arg))
    {
        for command in found {
            print!("{}", ui::command_help(&prefix, command));
        }
        return Ok(());
    }
    if let [_, _, ..] = found[..] {
        let forms: Vec<_> = found
            .iter()
            .map(|command| format!("{prefix} {}", command.usage))
            .collect();
        return Err(usage(format!("Use {}", forms.join(" or "))));
    }
    (component.run)(args)
}

/// Runs what the user typed after `joinbud`.
pub(crate) fn dispatch(args: &[&str]) -> io::Result<()> {
    match args {
        [] | ["--help" | "-h" | "help"] => {
            print!("{}", ui::help());
            return Ok(());
        }
        ["--version"] => {
            println!(
                "joinbud {} (analyzer {}, {} {})",
                env!("CARGO_PKG_VERSION"),
                joinbud_analysis::ANALYZER_VERSION,
                env!("JOINBUD_BUILD_REVISION"),
                env!("JOINBUD_BUILD_PROFILE"),
            );
            return Ok(());
        }
        ["lsp", "--stdio"] => return editor::run(io::stdin().lock(), io::stdout()),
        ["lsp", ..] => return Err(usage("Use joinbud lsp --stdio")),
        [name, rest @ ..] => {
            if let Some(component) = component(name) {
                return run(component, rest);
            }
        }
    }
    // The short forms: `joinbud dev` is `joinbud app dev`, and `run` and `server` exist only for
    // native apps.
    let short = |name: &str| {
        component(name).filter(|component| !matching(component.commands, &args[..1]).is_empty())
    };
    if let Some(app) = short("app") {
        return run(app, args);
    }
    if matches!(args[0], "run" | "server")
        && let Some(native) = short("native")
    {
        return run(native, args);
    }
    let names = COMPONENTS
        .iter()
        .map(|component| component.name.to_owned())
        .chain(
            component("app")
                .into_iter()
                .flat_map(|app| app.commands.iter().map(Command::name)),
        )
        .chain(["run", "server", "lsp"].map(str::to_owned));
    Err(unknown(args, names, "joinbud"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_is_named_by_its_leading_words() {
        let native = component("native").unwrap();
        let names: Vec<_> = native.commands.iter().map(Command::name).collect();
        assert!(names.contains(&"server build".to_owned()));
        assert!(names.contains(&"dev".to_owned()));
        assert_eq!(matching(native.commands, &["server"]).len(), 2);
        assert_eq!(matching(native.commands, &["server", "--help"]).len(), 2);
        assert_eq!(matching(native.commands, &["server", "run", "x"]).len(), 1);
        assert!(matching(native.commands, &["server", "walk"]).is_empty());
    }

    #[test]
    fn names_are_unique() {
        for component in COMPONENTS {
            assert_eq!(
                COMPONENTS
                    .iter()
                    .filter(|c| c.name == component.name)
                    .count(),
                1
            );
            for command in component.commands {
                assert_eq!(
                    matching(component.commands, &[&command.name()]).len(),
                    usize::from(!command.name().contains(' ')),
                    "{}",
                    command.usage
                );
            }
        }
        // A component named like an app command would hide the short form.
        let app = component("app").unwrap();
        for command in app.commands {
            assert!(component(&command.name()).is_none(), "{}", command.usage);
        }
    }

    #[test]
    fn suggestions_are_near_names_only() {
        let of = |args: &[&str], component: &Component| {
            unknown(
                args,
                component.commands.iter().map(Command::name),
                "joinbud x",
            )
            .to_string()
        };
        let gate = component("gate").unwrap();
        assert!(of(&["valdate", "a"], gate).contains("Did you mean joinbud x validate?"));
        assert!(!of(&["frobnicate"], gate).contains("Did you mean"));
        let native = component("native").unwrap();
        assert!(of(&["server", "biuld"], native).contains("Did you mean joinbud x server build?"));
        assert_eq!(distance("kitten", "sitting"), 3);
        assert_eq!(distance("", "é"), 1);
    }
}
