# Ordinary programs for the ahead-of-time compiler

33 programs that were written once and never tuned: 13 small applications (`app-*`) and 20 uses of npm packages (`lib-*`). They tell whether a change to the compiler or the collector helps in general. Do not rewrite one to make it faster.

```sh
bun install
taskset -c 3 bun run.ts [--only=<regex>] [--runs=3] jit:/path/to/bun aot:/path/to/bun aot:/path/to/other/bun
```

Each argument is a column, compared with the first. A cell is the best time in ms and the least peak RSS in MB. Linux only.

| Mode      | What runs                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------ |
| `jit`     | A bundle of the source. With a second core it compiles there.                                    |
| `aot`     | The compiled program.                                                                            |
| `threads` | The same, with one `Thread` started and joined first.                                            |
| `escaped` | The same, with a `console.log` of every top-level name that never runs. Few types can be proven. |

The inputs in `data/` are made from files of this repository at the first run, so compare only numbers taken with the same `data/` and `node_modules/`.
