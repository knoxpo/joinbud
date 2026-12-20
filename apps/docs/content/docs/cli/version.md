# joinbud version

Print version information or a usage summary.

```sh
joinbud --version
joinbud --help
```

## Flags

| Flag        | Effect                    |
| ----------- | ------------------------- |
| `--version` | Print version information |
| `--help`    | Print a usage summary     |

## Behaviour

```sh
$ joinbud --version
joinbud 0.1.0 (analyzer 1, 3f2a9c1b7d4e release)
```

The output lists the CLI version, the analyzer version, the source revision the binary was built from and the build profile. A revision ending in `-dirty` was built from uncommitted changes.

## Exit status

0.
