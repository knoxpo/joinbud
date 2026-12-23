//! The only place that asks questions.
//!
//! A question needs a person: both ends must be a terminal, and `CI`, `JOINBUD_NO_INPUT`, `--yes`
//! and `--json` turn questions off. Everything that is asked can also be given as an argument.
use super::components::Status;
use std::fmt::Display;
use std::io::{self, IsTerminal};
use std::sync::atomic::{AtomicBool, Ordering};

static OFF: AtomicBool = AtomicBool::new(false);

/// Turns questions off for the rest of the process.
pub(crate) fn off() {
    OFF.store(true, Ordering::Relaxed);
}

/// Whether a question can be asked.
pub(crate) fn allowed() -> bool {
    let set = |name: &str| {
        std::env::var(name).is_ok_and(|value| !matches!(value.as_str(), "" | "0" | "false"))
    };
    !OFF.load(Ordering::Relaxed)
        && !set("CI")
        && !set("JOINBUD_NO_INPUT")
        && !std::env::var("TERM").is_ok_and(|term| term == "dumb")
        && io::stdin().is_terminal()
        && io::stderr().is_terminal()
}

/// Esc and Ctrl+C end the command before it changed anything.
fn cancelled<T>(answer: io::Result<T>) -> io::Result<T> {
    answer.map_err(|error| {
        if error.kind() != io::ErrorKind::Interrupted {
            return error;
        }
        // The question already says that it was cancelled. The exit code of a program that Ctrl+C stopped.
        io::Error::other(Status(130))
    })
}

/// One answer from a list of (value, label, hint).
pub(crate) fn select<T: Clone + Eq>(
    question: &str,
    items: &[(T, impl Display, impl Display)],
) -> io::Result<T> {
    cancelled(cliclack::select(question).items(items).interact())
}

/// Several answers from a list of (value, label, description), all visible at once.
pub(crate) fn several<T: Clone + Eq>(
    question: &str,
    items: &[(T, &str, &str)],
    required: bool,
) -> io::Result<Vec<T>> {
    let width = items
        .iter()
        .map(|(_, name, _)| name.len())
        .max()
        .unwrap_or(0);
    let items: Vec<_> = items
        .iter()
        .map(|(value, name, about)| (value.clone(), format!("{name:<width$}  {about}"), ""))
        .collect();
    cancelled(
        cliclack::multiselect(format!("{question} (space selects, enter confirms)"))
            .items(&items)
            .required(required)
            .interact(),
    )
}

pub(crate) fn confirm(question: &str) -> io::Result<bool> {
    cancelled(cliclack::confirm(question).initial_value(true).interact())
}

/// A line of text that `valid` accepts.
pub(crate) fn text(
    question: &str,
    default: &str,
    valid: impl Fn(&String) -> Result<(), String> + 'static,
) -> io::Result<String> {
    cancelled(
        cliclack::input(question)
            .default_input(default)
            .placeholder(default)
            .validate(valid)
            .interact(),
    )
}
