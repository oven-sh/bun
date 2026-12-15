# npm packages on Threads

What a Thread costs unmodified packages, and how a pool of Threads compares with a pool of Workers. Every side is compiled.
Needs Linux, `cc`, `go`, `perf`, a checkout of VS Code for the inputs, and a release build.

```sh
bun install
bun inputs.mjs path/to/vscode
bun run.mjs --bun=path/to/bun --cores=1 trees graphology fastify
bun run.mjs --bun=path/to/old --bun=path/to/new --cores=2,4,8 markdown katex
```

| Cores   | Variant   | Where the work runs                                  |
| ------- | --------- | ---------------------------------------------------- |
| 1       | `serial`  | In a program without threads                         |
| 1       | `thread`  | On one Thread                                        |
| 1       | `beside`  | On the main thread, after one Thread has been joined |
| 2, 4, 8 | `workers` | In a pool of Workers                                 |
| 2, 4, 8 | `threads` | In a pool of Threads                                 |

Each line has medians, and their ratios to the first line of its group. Huge pages are off.

- **ms** leaves out start-up and the building of a structure. For Fastify it is the time of 100,000 requests.
- **MB** is peak RSS. Each run starts a copy that was just written, which maps more of the file than an installed one.
- **G** is billions of user instructions, of the whole process.
- `settings.json` has the number of jobs, and each side's best `[pool, batch, message form]` on one machine. The number of jobs grows with the cores, so the times do not show scaling.
- `trees` is that of `../versus-go`, on one core only.
- Fastify has an instance and a port for each core, with 32 connections each, and **busy** is the number of cores that it used. With Threads, the main thread first sends a request to one more instance, which counts in MB.
- A kept one-core Fastify prints its URL and waits for `ENDLESS=1 ./load URL`.

| Option            | Effect                                                           |
| ----------------- | ---------------------------------------------------------------- |
| `--runs=N`        | Runs of each side, interleaved. The default is 5.                |
| `--compile-flag=` | Passed to `bun compile`, such as `--aot-testing=ShareEverything` |
| `--check`         | Compares a hash of each whole result of a library, which is slow |
| `--light`         | The main thread hardly reads the results                         |
| `--keep`          | Keeps the executables in `.cache` and prints how to run them     |
