# joinbud version

Print version information or a usage summary.

```sh
joinbud --version
joinbud --help
joinbud <component> --help
joinbud <component> <command> --help
```

## Flags

| Flag           | Effect                                                                         |
| -------------- | ------------------------------------------------------------------------------ |
| `--version`    | Print version information                                                      |
| `--help`, `-h` | Print the components, the commands of a component, or the options of a command |

## Behaviour

```sh
$ joinbud --version
joinbud 0.1.0 (analyzer 1, 3f2a9c1b7d4e release)
```

The output lists the CLI version, the analyzer version, the source revision the binary was built from and the build profile. A revision ending in `-dirty` was built from uncommitted changes.

`--help` works anywhere and starts nothing. For a command, it lists the arguments and options.

## Exit status

0.
