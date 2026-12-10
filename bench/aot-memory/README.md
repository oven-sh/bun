# Memory of compiled programs

Ten programs made of npm packages, built with `bun compile`. Linux only.

```sh
bun build.ts /tmp/work before <a bun>
bun build.ts /tmp/work after <another bun>
bun build.ts /tmp/work smol <another bun> --compile-exec-argv=--smol
bun run.ts /tmp/work before after smol smol,BUN_JSC_heapPacerTimeWeight=0.4 --runs=5 --idle=20
```

Two things about a local build change what is measured. It has no order file until `bun run orderfile` and another link. With a local WebKit it links the system's `libicudata.so`, whose 30 MB a copy relocation puts into anonymous memory: link the `.a` files in `scripts/build/bun.ts`.

## Switches

| Variable                             | When  | What it does                                                                                                                                                                                    |
| ------------------------------------ | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BUN_JSC_heapPacerTimeWeight`        | run   | Percent of memory that one percent of time is worth. 4 by default, and `--smol` takes an eighth. 0, or a heap size set by hand, turns the pacer off                                             |
| `BUN_JSC_blockCompressionDelayMS`    | run   | Experimental. Compresses blocks of the heap that nothing touches, up to 437 MB of them. It can deadlock with the sampling profiler, and aborts in a process that has reached `vm.max_map_count` |
| `BUN_JSC_useAOTSparseInstanceFields` | build | Experimental. Fields that a constructor gives no value lie outside the object. Unlike the back end's options, a release build takes it from the environment                                     |

Compression, and mapping the executable page by page under `--smol`, need userfaultfd. Both are off in a hardened build and under any seccomp filter, as in a default Docker container. Once a program has started a Worker, `--smol` no longer unmaps pages that it has used.

## Results

Linux 6.18 x64, 16 cores, 125 GB, LTO, trimmable, ordered. Medians of five runs. "limit" is `--smol`, `--aot-order` recorded from the same run, sparse fields, a weight of 0.4 and a compression delay of 1000. The weights were chosen on these same programs.

Anonymous memory is in parentheses. The rest is pages of files, which stay in the page cache when they are unmapped.

Peak RSS, MiB:

|          |    before |   default |  `--smol` |     limit |
| -------- | --------: | --------: | --------: | --------: |
| tsc      | 676 (637) | 551 (516) | 486 (466) | 447 (408) |
| prettier | 154 (126) |   71 (48) |   45 (32) |   40 (29) |
| eslint   |  120 (85) |   76 (45) |   45 (28) |   38 (23) |
| babel    | 148 (114) |   85 (56) |   55 (39) |   46 (31) |
| terser   | 218 (191) | 148 (126) |  107 (96) |  103 (92) |
| tui      |  132 (96) |   75 (42) |   39 (21) |   31 (14) |
| next     |  119 (61) |   85 (30) |   52 (22) |   44 (20) |
| express  |   47 (16) |   37 (10) |    21 (7) |    19 (7) |
| fastify  |   50 (16) |   40 (10) |    22 (7) |    21 (7) |
| hono     |   37 (13) |    25 (6) |    13 (4) |    12 (4) |

RSS after 20 idle seconds, MiB:

|         |    before |   default |  `--smol` |     limit |
| ------- | --------: | --------: | --------: | --------: |
| tsc     | 617 (578) | 505 (469) | 455 (451) | 154 (151) |
| tui     |   51 (15) |   47 (13) |   15 (12) |    12 (9) |
| next    |   78 (20) |   74 (19) |   22 (18) |   20 (16) |
| express |    37 (6) |    33 (5) |     9 (5) |     8 (5) |
| fastify |    40 (6) |    36 (6) |     9 (6) |     9 (5) |
| hono    |    27 (3) |    22 (3) |     6 (3) |     6 (3) |

Geometric means, against "before":

|                | `--smol` before | default | `--smol` | limit |
| -------------- | --------------: | ------: | -------: | ----: |
| peak RSS       |            0.94 |    0.66 |     0.41 |  0.36 |
| peak anonymous |            0.83 |    0.54 |     0.37 |  0.33 |
| idle RSS       |            0.98 |    0.88 |     0.30 |  0.23 |
| idle anonymous |            0.94 |    0.92 |     0.87 |  0.66 |
| wall time      |            1.01 |    1.02 |     1.21 |  1.56 |
| CPU time       |            1.01 |    1.01 |     1.21 |  1.72 |
| p99 latency    |            1.05 |    1.06 |     1.44 |  1.67 |

## Tried and left out

- Slowing decompression down, so that a full collection cannot bring the whole heap back at once: tsc peaked at 244 MiB, in six times the time.
- Sweeping and purging after every collection without `--smol`: the same peak, and a longer p99.

## Layout profiles

```sh
bun build.ts /tmp/work plain <a bun>
bun build.ts /tmp/work recording <a bun> --aot-record-order
bun run.ts /tmp/work recording,TRAINING=1,BUN_AOT_LAYOUT_OUT=/tmp/work/%w.layouts --runs=1 --idle=0
bun build.ts /tmp/work packed <a bun> --aot-order=/tmp/work/%w.layouts
gc=BUN_JSC_heapPacerTimeWeight=0,BUN_JSC_minimumGCPauseMS=0.3
bun run.ts /tmp/work plain,$gc packed,$gc --runs=9 --idle=0
```

`$gc` is the collector as it was before the pacer. With `TRAINING` these five read other sources than are measured, though tsc reads the same declarations of the standard library and of Node.js. The advice was developed on these five.

The live heap is the most that `BUN_JSC_logGC=1` reports with a full collection every 2 MB (tsc: 24 MB), so it does not depend on when the collector would run. The peak does: under the same rules the small heaps of prettier, eslint and babel are collected more often.

|          | live heap, MiB | peak RSS, MiB |      CPU, s | collections |
| -------- | -------------: | ------------: | ----------: | ----------: |
| tsc      |      397 → 253 |     669 → 536 | 4.88 → 4.25 |       7 → 7 |
| prettier |    16.6 → 11.8 |      156 → 99 | 1.46 → 1.39 |     31 → 35 |
| eslint   |    12.2 → 10.9 |     118 → 101 | 0.76 → 0.75 |     18 → 25 |
| babel    |    19.9 → 16.3 |     144 → 125 | 2.87 → 2.86 |     48 → 51 |
| terser   |    66.3 → 49.1 |     215 → 180 | 1.87 → 1.79 |       6 → 6 |

The other five programs do not change. With a made-up profile (`aot-order v1`, then `H random 1`) these five print the same, and take 1.35 times the memory and 1.9 times the CPU.

## `Exact` and `Value`

Without the types → with them. No profile, `$gc` as above, Linux x64 with LTO, the median of nine runs.

`particles.ts`, for each particle:

| particles |    bytes | create, ns |  read, ns | replace, ns |
| --------: | -------: | ---------: | --------: | ----------: |
|     1,000 | 105 → 72 |  8.9 → 6.3 | 1.6 → 1.5 |   4.5 → 4.6 |
| 1,000,000 | 108 → 76 |    65 → 48 | 8.8 → 5.6 |    22 → 7.3 |

`value-forms.ts` times other ways to use a value in such a loop. Spreading a variable takes 3.8 → 4.1 ns, and destructuring a tuple 5.2 → 3.3 ns.

meriyah, from its TypeScript sources, parsing `three.webgpu.js` with `ranges` and `loc`. Its base node type is `Exact`, and `loc` and `range` are `Value`s. That takes about 20 lines, and its `source` option had to go, because a `Value` holds no string. Every node has four such objects, so this is a favorable case.

| live heap, MiB | peak RSS, MiB | parse, ms | read every position, ms | `JSON.stringify`, ms |
| -------------: | ------------: | --------: | ----------------------: | -------------------: |
|    65.0 → 22.7 |       99 → 54 |   91 → 63 |                31 → 2.9 |            363 → 297 |

Two less favorable cases. marked 18.2.1 lexes Bun's documentation, with its token types `Exact` and no `Value`. @adobe/css-tools 4.3.3 parses `bulma.css`, with an `Exact` that holds two `Value`s in place of its class `Position`. Its `addParent` reads every property by a computed key, which makes an object of each value. In the last row it skips `position`, with and without the types.

|                     | live heap, MiB | parse, ms | `JSON.stringify`, ms |
| ------------------- | -------------: | --------: | -------------------: |
| marked              |    30.5 → 27.7 | 180 → 179 |              80 → 77 |
| css-tools           |    4.37 → 4.14 |   38 → 43 |            9.2 → 9.7 |
| css-tools, skipping |    4.37 → 3.26 |   36 → 35 |           9.3 → 11.0 |
