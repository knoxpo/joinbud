//! Tab completion. `joinbud completion <shell>` prints a script that asks `joinbud __complete` for
//! candidates, which come from the command table. A new command completes without a new script.
use super::components::{self, COMPONENTS, Command, TOOLS, usage};
use super::features::{self, FEATURES};
use super::workspace::{Package, Workspace};
use super::{forms, ui};
use std::io;

pub(crate) const SHELLS: [&str; 4] = ["bash", "zsh", "fish", "powershell"];

const BASH: &str = r#"_joinbud() {
  # Everything before the cursor, without splitting at `=` as COMP_WORDS does.
  local line="${COMP_LINE:0:COMP_POINT}" words
  IFS=$' \t' read -ra words <<< "$line"
  [[ "$line" == *[[:space:]] ]] && words+=("")
  local found="$(command joinbud __complete "${words[@]:1}" 2>/dev/null | cut -f1)"
  # Set afterwards: Bash 3 joins the words of a slice when IFS has no space.
  local IFS=$'\n'
  COMPREPLY=($found)
  # Bash replaces only what follows the `=`.
  [[ "${words[${#words[@]}-1]}" == --*=* ]] && COMPREPLY=("${COMPREPLY[@]#*=}")
  return 0
}
complete -o default -F _joinbud joinbud
"#;
const ZSH: &str = r#"#compdef joinbud
_joinbud() {
  local -a lines items
  lines=("${(@f)$(command joinbud __complete "${(@)words[2,CURRENT]}" 2>/dev/null)}")
  local line name
  for line in $lines; do
    name="${${line%%$'\t'*}//:/\\:}"
    [[ "$line" == *$'\t'* ]] && name+=":${line#*$'\t'}"
    items+=("$name")
  done
  if (( ${#items} )); then
    _describe 'joinbud' items
  else
    _files
  fi
}
if [[ "${funcstack[1]}" == _joinbud ]]; then
  _joinbud "$@"
else
  (( $+functions[compdef] )) || { autoload -Uz compinit && compinit }
  compdef _joinbud joinbud
fi
"#;
const FISH: &str = r#"function __joinbud_complete
    set -l words (commandline -opc) (commandline -ct)
    set -l found (command joinbud __complete $words[2..-1] 2>/dev/null)
    if test (count $found) -gt 0
        printf '%s\n' $found
    else
        __fish_complete_path (commandline -ct)
    end
end
complete -c joinbud -f -a '(__joinbud_complete)'
"#;
const POWERSHELL: &str = r#"Register-ArgumentCompleter -Native -CommandName joinbud -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)
    $words = @($commandAst.CommandElements | Select-Object -Skip 1 |
        Where-Object { $_.Extent.StartOffset -lt $cursorPosition } | ForEach-Object { "$_" })
    # An empty last argument would be dropped, so the word at the cursor is passed by option.
    if ($wordToComplete -ne '') { $words = @($words | Select-Object -SkipLast 1) }
    joinbud __complete "--word=$wordToComplete" @words 2>$null | ForEach-Object {
        $name, $about = $_ -split "`t", 2
        [System.Management.Automation.CompletionResult]::new($name, $name, 'ParameterValue', $about)
    }
}
"#;

/// `joinbud completion <shell>`.
pub(crate) fn run(args: &[&str]) -> io::Result<()> {
    let script = match args {
        ["bash"] => BASH,
        ["zsh"] => ZSH,
        ["fish"] => FISH,
        ["powershell"] => POWERSHELL,
        _ => {
            return Err(usage(format!(
                "Name the shell: joinbud completion {}",
                SHELLS.join("|")
            )));
        }
    };
    print!("{script}");
    Ok(())
}

/// `joinbud __complete <word>... <word at the cursor>`: one `name`
/// or `name<tab>description` on each line.
pub(crate) fn complete(args: &[&str]) {
    let (before, word) = match args {
        [first, before @ ..] if first.starts_with("--word=") => {
            (before, first.trim_start_matches("--word="))
        }
        [before @ .., word] => (before, *word),
        [] => (args, ""),
    };
    for (name, about) in candidates(before, word) {
        match about.as_str() {
            "" => println!("{name}"),
            about => println!("{name}\t{about}"),
        }
    }
}

type Candidate = (String, String);

/// What can follow the words before the cursor. Empty means a file, which the shell completes.
fn candidates(before: &[&str], word: &str) -> Vec<Candidate> {
    // What follows `--` belongs to another tool.
    if before.contains(&"--") {
        return Vec::new();
    }
    // `--name=val` is completed as `--name` and then `val`.
    let (inline, option, value) = match word.split_once('=') {
        Some((name, value)) if name.starts_with("--") => (true, Some(name), value),
        _ => (false, before.last().copied(), word),
    };
    let (component, path, command) = place(before);
    if let Some(option) = option.filter(|option| option.starts_with("--"))
        && let Some(values) = values(option, command)
    {
        return values
            .into_iter()
            .filter(|(name, _)| name.starts_with(value))
            .map(|(name, about)| match inline {
                true => (format!("{option}={name}"), about),
                false => (name, about),
            })
            .collect();
    }
    let mut found: Vec<Candidate> = Vec::new();
    let mut offer = |name: &str, about: &str| found.push((name.to_owned(), about.to_owned()));
    match (component, command) {
        (_, Some(command)) if word.starts_with('-') => {
            for (name, about) in command.options {
                if let Some(name) = name.split(' ').next().filter(|name| name.starts_with("--")) {
                    let name = name.split(['[', '=']).next().unwrap_or(name);
                    if !before.contains(&name) {
                        offer(name, about);
                    }
                }
            }
            shared(&mut offer);
        }
        (_, Some(command)) => arguments(component, command, &mut offer),
        (Some(name), None) => {
            let component = COMPONENTS.iter().find(|c| c.name == name);
            for command in component.into_iter().flat_map(|c| c.commands) {
                // After `native server`, only the word that follows it.
                let full = command.name();
                let words: Vec<_> = full.split(' ').collect();
                if words.len() > path.len() && words[..path.len()] == path[..] {
                    offer(words[path.len()], command.about);
                }
            }
            offer("--help", "Print the commands");
        }
        (None, None) if path.is_empty() => {
            for component in COMPONENTS {
                if components::OPTIONAL.contains(&component.name) {
                    for command in component.commands {
                        offer(&command.name(), command.about);
                    }
                } else {
                    offer(component.name, component.about);
                }
            }
            offer("run", "Open the last successful native build");
            offer("server", "Build or run the native HTTP API server");
            for tool in TOOLS {
                let name = tool.usage.split(' ').next().unwrap_or(tool.usage);
                offer(name, tool.about);
            }
            offer("app", COMPONENTS[0].about);
            offer("--help", "Print every component and command");
        }
        (None, None) => {}
    }
    found.retain(|(name, _)| name.starts_with(word));
    let mut seen = Vec::new();
    found.retain(|(name, _)| {
        let new = !seen.contains(name);
        seen.push(name.clone());
        new
    });
    found
}

/// Where the words before the cursor lead: the component, the words of a command so far, and the
/// command when they name one.
fn place<'a>(before: &[&'a str]) -> (Option<&'static str>, Vec<&'a str>, Option<&'static Command>) {
    let mut words = Vec::new();
    let mut iter = before.iter().copied();
    while let Some(word) = iter.next() {
        if word == "--project" {
            iter.next();
        } else if word.starts_with('-') {
            break;
        } else {
            words.push(word);
        }
    }
    let Some(first) = words.first().copied() else {
        return (None, words, None);
    };
    let (component, rest) = match COMPONENTS.iter().find(|c| c.name == first) {
        Some(component) => (Some(component), words[1..].to_vec()),
        None => (components::short(first), words.clone()),
    };
    let Some(component) = component else {
        let tool = TOOLS.iter().find(|tool| tool.name() == first);
        return (None, words, tool);
    };
    let command = component.commands.iter().find(|command| {
        let name = command.name();
        let name: Vec<_> = name.split(' ').collect();
        rest.len() >= name.len() && rest[..name.len()] == name[..]
    });
    (Some(component.name), rest, command)
}

/// The values of an option, or `None` when it takes none. Nothing to offer means a file.
fn values(option: &str, command: Option<&Command>) -> Option<Vec<Candidate>> {
    let plain = |names: &mut dyn Iterator<Item = String>| {
        names.map(|name| (name, String::new())).collect::<Vec<_>>()
    };
    if option == "--project" {
        let workspace = Workspace::find(&std::env::current_dir().ok()?);
        return Some(plain(
            &mut workspace
                .iter()
                .flat_map(|workspace| workspace.packages.iter().map(Package::name))
                .filter(|name| is_plain(name)),
        ));
    }
    let (_, spec) = command?
        .options
        .iter()
        .filter_map(|(usage, _)| usage.split_once(' '))
        .find(|(name, _)| *name == option)?;
    if spec == "<feature,...>" {
        return Some(plain(&mut FEATURES.iter().map(|f| f.name.to_owned())));
    }
    // `web|native` lists the values. `<file>` describes one.
    Some(if spec.starts_with('<') {
        Vec::new()
    } else {
        plain(&mut spec.split('|').map(str::to_owned))
    })
}

/// Whether a shell reads `name` as one plain word. Package names come from files of the repository,
/// and an accepted suggestion becomes part of a command.
fn is_plain(name: &str) -> bool {
    name.chars()
        .all(|c| c.is_ascii_alphanumeric() || "@/._-".contains(c))
}

fn shared(offer: &mut impl FnMut(&str, &str)) {
    for (usage, about) in ui::SHARED {
        offer(usage.split([' ', ',']).next().unwrap_or(usage), about);
    }
}

fn arguments(component: Option<&str>, command: &Command, offer: &mut impl FnMut(&str, &str)) {
    let project = || Package::current().ok();
    match (component, command.name().as_str()) {
        (Some("project"), name @ ("add" | "init")) => {
            let project = project();
            for feature in FEATURES {
                let there = project.as_ref().is_some_and(|p| feature.installed(p));
                if !there || name == "init" {
                    offer(feature.name, feature.about);
                }
            }
        }
        (Some("project"), "remove") => {
            for feature in project().iter().flat_map(features::installed) {
                offer(feature.name, feature.about);
            }
        }
        (Some("forms"), "add") => {
            for kind in forms::KINDS {
                offer(kind, "Form UI widget");
            }
        }
        (None, "completion") => {
            for shell in SHELLS {
                offer(shell, "");
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(before: &[&str], word: &str) -> Vec<String> {
        candidates(before, word)
            .into_iter()
            .map(|(n, _)| n)
            .collect()
    }

    #[test]
    fn every_command_and_option_of_the_table_completes() {
        for component in COMPONENTS {
            assert!(
                names(&[], component.name).contains(&component.name.to_owned())
                    || component.name == "project"
            );
            for command in component.commands {
                let name = command.name();
                let mut words = vec![component.name];
                for word in name.split(' ') {
                    assert!(names(&words, "").contains(&word.to_owned()), "{name}");
                    words.push(word);
                }
                let options = names(&words, "--");
                for (option, _) in command.options {
                    let option = option.split([' ', '[']).next().unwrap();
                    assert!(
                        !option.starts_with("--") || options.contains(&option.to_owned()),
                        "{name} {option}"
                    );
                }
            }
        }
    }

    #[test]
    fn completes_short_forms_and_values() {
        assert_eq!(names(&[], "bui"), ["build"]);
        assert_eq!(names(&["dev"], "--bun"), ["--bundler"]);
        assert_eq!(names(&["dev", "--bundler"], ""), ["vite", "bun"]);
        assert_eq!(names(&["build"], "--target=n"), ["--target=native"]);
        assert_eq!(names(&["server"], ""), ["build", "run", "--help"]);
        assert_eq!(names(&["--project", "web", "nati"], ""), [""; 0]);
        assert_eq!(names(&["completion"], "z"), ["zsh"]);
        assert_eq!(names(&["forms", "add"], "rich"), ["rich-text"]);
        // A file, which the shell completes.
        assert!(names(&["gate", "validate"], "").is_empty());
        assert!(names(&["gate", "publish", "a", "b", "--to"], "").is_empty());
        assert!(names(&["dev", "--"], "").is_empty());
    }
}
