# Threads versus Go and Rust

The same programs in Go, in Rust, in compiled JavaScript with `Thread`, and in
compiled JavaScript with a pool of `Worker`s. `NAME.mjs` says what a program
does, and the Go is in `NAME.go` or `micro.go`. It needs Linux, Go, Cargo,
`bun install` at the root of the repository, and a checkout of VS Code as input.
The first run takes a few minutes more, to fill `.cache`.

```sh
bun run.mjs --corpus=path/to/vscode --bun=path/to/bun --quick
bun run.mjs --corpus=path/to/vscode --bun=path/to/bun --cores=4 parse tasks
```

| Option                | Meaning                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `--quick`             | About two minutes: a quarter of the work, 2 and 4 cores, fewer runs, no control rows. Compare it only with other quick runs |
| `--cores=1,2,4,8`     | Each run is confined to this many CPUs, its collector included                                                              |
| `--variants=`         | Some of `go-serial,tuned-serial,serial,rust-serial,go,tuned,threads,workers,rust`                                           |
| `--runs=5`            | Runs of each variant, interleaved                                                                                           |
| `--retries=0`         | Further rounds for the variants that other processes disturbed                                                              |
| `--max-threads=2000`  | A row that needs more live `Thread`s is reported as unsupported                                                             |
| `--compile-flag=FLAG` | Passed to `bun compile`, such as `--aot-symbols`                                                                            |
| `--gogc=N`            | Replaces each row's `GOGC` for tuned Go. -1 is off                                                                          |
| `--timeout=60`        | Seconds for one run                                                                                                         |
| `--json=FILE`         | Appends every run, with its phases, page faults and the load. `--report=FILE` prints the tables again                       |
| `--keep=DIR`          | Keeps the executables and prints their command lines                                                                        |
| `--root=DIR`          | The checkout of Bun that has `node_modules` and `test`, for Prettier                                                        |

## Rules

- All variants use the same algorithm, and must print the same checksum.
- Wall and CPU time cover the work. Starting the process and loading an input
  that stays in memory come before the clock. Peak RSS covers everything.
- **Go** is written the usual way and has the default settings. **Threads** has
  the same structure, with a `Thread` for each goroutine.
- **Tuned Go** has PGO, `GOAMD64=v3` and a `GOGC` for each row, and may use
  pools, batches, slabs, shards, xsync and fasthttp. Where starting or waking a
  task is what a row measures, it keeps its goroutines and channels. The
  `-pooled` and `-batched` control rows give Threads a pool and batches too.
- **Rust** shows what the hardware allows, and has no part in the verdict. It
  has the freedoms of tuned Go, with Rayon, Tokio and mimalloc. Its serial
  version is the same program on one core.
- **Workers** are running, and each has its copy of the input, before the clock
  starts. They use shared memory, batches and flat encodings where those help.
- Only Workers import `lib/pool.mjs`, because that slows some programs even when
  it is unused. Their speedup includes that cost. In a program that has Workers,
  `--compile-flag=--conditions=pool` imports it into the other variants too.
- The serial versions run on one core, and the JavaScript has no threads built
  in. A speedup is over the serial version in the same language, so slower code
  gets a better speedup for the same overhead.
- In `trees`, tuned Go allocates a parent before its children, so its walk reads
  memory in order. The others allocate the children first.
- In `dag`, each language uses the sort of its own library.
- `spawn` and `ping` do no work, and are fastest on one core. `fanout` and
  `handoff` do work that is equally fast in both languages. Winning them on time
  takes a speedup of 1.4 on two cores, and of 2 on more.
- Threads win a row on time if their slowest run beats the fastest run of either
  Go, and on memory if their largest peak RSS is below the smallest of either.
- The scheduler's rows (`blocked`, `spawn`, `fanout`, `ping` and `handoff`), the
  control rows and the applications each have their own geometric mean. It
  never has `prettier`. It leaves out a row that failed, is unsupported or was
  not run, so check the count beside it.

"Cores available" is the time of a run's CPUs that other processes left alone.
If that is under 85%, it is what a spinning process gets right afterwards. A run
that is still under 85% counts as disturbed.
