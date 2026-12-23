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

/// How many answers fit in a window of `rows` rows below the question and its frame.
///
/// A list is redrawn by moving up over the old one, which stops at the top of the window. A
/// longer list would be printed again at every key.
fn visible(rows: u16) -> usize {
    usize::from(rows).saturating_sub(6).clamp(1, 12)
}

/// One answer from a list of (value, label, hint). A list that does not fit scrolls, and typing
/// filters it.
pub(crate) fn select<T: Clone + Eq>(
    question: &str,
    items: &[(T, impl Display, impl Display)],
) -> io::Result<T> {
    let height = visible(console::Term::stderr().size().0);
    if items.len() <= height {
        return cancelled(cliclack::select(question).items(items).interact());
    }
    cancelled(
        cliclack::select(format!("{question} (type to filter)"))
            .items(items)
            .max_rows(height)
            .filter_mode()
            .interact(),
    )
}

/// Several answers from a list of (value, label, description).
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
    let (rows, columns) = console::Term::stderr().size();
    // One row for each answer: the frame before the text takes five columns.
    let line = |name: &str, about: &str| {
        let text = format!("{name:<width$}  {about}");
        console::truncate_str(&text, usize::from(columns).saturating_sub(6), "…").into_owned()
    };
    let items: Vec<_> = items
        .iter()
        .map(|(value, name, about)| (value.clone(), line(name, about), ""))
        .collect();
    cancelled(
        cliclack::multiselect(format!("{question} (space selects, enter confirms)"))
            .items(&items)
            .required(required)
            .max_rows(visible(rows))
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

#[cfg(test)]
mod tests {
    use super::visible;

    #[test]
    fn a_list_never_outgrows_the_window() {
        assert_eq!(visible(3), 1);
        assert_eq!(visible(15), 9);
        assert_eq!(visible(200), 12);
    }
}
