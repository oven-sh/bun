# Memory of compiled programs

Builds 14 programs on real npm packages with `bun compile`, runs them, and compares builds or settings. Every column must give the same answers. Needs Linux, `wrk` and `node`.

```sh
bun bench/compiler/memory/run.ts prepare
bun bench/compiler/memory/run.ts build before <bun>
bun bench/compiler/memory/run.ts build after <bun>
bun bench/compiler/memory/run.ts run before after after,BUN_OPTIONS=--smol --rounds 5
```

A column is a label, then environment variables. `%n` in a variable or a build flag becomes the name of the program. `--only <regex>` picks programs.

| Metric                 | What it is                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `peak`, `mean`         | Resident MB while it works                                                                            |
| `idle`                 | Resident MB 15 s after the work                                                                       |
| `peakAnon`, `idleAnon` | The part that no file backs. The rest is page cache, which processes share and the kernel can reclaim |
| `time`, `cpu`          | Milliseconds, or for a server microseconds per request                                                |
| `p99`, `start`         | Milliseconds of latency with 32 connections, and to the first response                                |
| `wake`                 | Milliseconds for the first answer after being idle                                                    |

To build with layout profiles:

```sh
bun bench/compiler/memory/run.ts run after,BUN_JSC_aotLayoutProfilePath=$PWD/%n.layouts --rounds 1 --idle 0
bun bench/compiler/memory/run.ts build packed <bun> -- --aot-order=$PWD/%n.layouts
```

## Settings

| Variable                             | Default | What it does                                                                                                              |
| ------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `BUN_JSC_useFootprintController`     | 1       | 0 turns off all of the below. So does setting a heap size or growth factor                                                |
| `BUN_JSC_footprintPrice`             | 0.2     | Percent of time to spend on one percent less memory                                                                       |
| `BUN_JSC_footprintPriceOfSmallHeap`  | 1       | The same under `--smol`                                                                                                   |
| `BUN_JSC_heapHibernationDelay`       | 3       | Under `--smol`: seconds of quiet before the main thread's heap is collected and compressed. 0 is never                    |
| `BUN_JSC_useHeapCompression`         | 1       | Needs `userfaultfd` (Linux 5.11), and is off under a seccomp filter. A full collection or `heapStats()` restores the heap |
| `BUN_JSC_unmapUnusedExecutablePages` | 1       | Under `--smol`. Lowers `peak`, `mean` and `idle`, but the pages stay in the page cache                                    |

While most of the heap is compressed, idle full collections within five minutes of the last one are skipped, so finalizers of old objects run later.

## Traps

The controller goes by the clock. Turn it off to count instructions.

A plain `release-local` build adds about 80 MB to every row:

- Linked to the system's shared ICU, it copies 30 MB of ICU data into anonymous memory at startup. Link ICU statically.
- It has no linker order and keeps the CLI and the JIT. Run `bun run orderfile`, and build with `--trimmable=on`.
