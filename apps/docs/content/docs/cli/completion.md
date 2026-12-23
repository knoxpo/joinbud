# joinbud completion

Complete commands, options, features and project names with the Tab key.

```sh
joinbud completion bash|zsh|fish|powershell
```

## Set up

The command prints a script for your shell. Load it from the profile of the shell, then open a new terminal.

| Shell      | Add this                                                           | To this file                 |
| ---------- | ------------------------------------------------------------------ | ---------------------------- |
| Zsh        | `eval "$(joinbud completion zsh)"`                                 | `~/.zshrc`, after `compinit` |
| Bash       | `eval "$(joinbud completion bash)"`                                | `~/.bashrc`                  |
| Fish       | `joinbud completion fish \| source`                                | `~/.config/fish/config.fish` |
| PowerShell | `joinbud completion powershell \| Out-String \| Invoke-Expression` | The file in `$PROFILE`       |

## Behaviour

The script asks `joinbud` for suggestions each time you press Tab, so it stays correct when you update the CLI. It suggests:

- components and commands, with a description where the shell shows one;
- the options of a command, and values such as `--target web` or `--target native`;
- features for [`joinbud add`](features.md), and the installed ones for `joinbud remove`;
- the projects of a [monorepo](monorepos.md) for `--project`.

Where a command takes a file, your shell completes file names as usual.

## Exit status

0, or 2 when the shell is missing or unknown.
