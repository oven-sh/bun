# fuzz-compression

libFuzzer targets for `src/{zlib,deflate,brotli,zstd}`, their wrappers in
`src/highway` and the kernels in `src/jsc/bindings/highway_*.cpp`. The C
libraries are the reference. Runs on Linux x64, and arm64 code in `qemu-aarch64`.

| Target                          | Checks                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `inflate`, `unbrotli`, `unzstd` | Same status, bytes and input consumed as the C library, call by call, mostly for generated streams |
| `deflate`, `brotli`, `zstd`     | The C library decodes it, after each flush and within the window; same bytes whatever memory held  |
| `*_kernels`                     | The safe wrappers are sound for any arguments                                                      |
| `zstd_blocks`                   | Entropy coding of sequences that no search would find                                              |
| `deflate_long`                  | One stream of more than 4 GiB for each file. Run with `-timeout=0 -rss_limit_mb=0`                 |

A test case is a small program for a generator, with options at its end.
`test/js/node/zlib/fuzzed/*.ts` mirror the generators of the encoder targets and
their random numbers, so what the bytes mean must not change.

## Build

Needs `vendor/highway` and `build/debug/codegen` (or `BUN_CODEGEN_DIR`) from a
build of Bun, LLVM's tools in `PATH`, and `g++-aarch64-linux-gnu`. Everything
goes to `build/fuzz-compression` (or `FUZZ_OUT`).

```sh
cd scripts/fuzz-compression
# Sources of zlib 1.4, zstd 1.5.7, Brotli 1.1.0 and compiler-rt/lib/fuzzer
bun libraries.ts ~/zlib ~/zstd ~/brotli ~/llvm-project/compiler-rt/lib/fuzzer
bun build.ts asan-gaps deflate # one mode
bun build.ts all               # modes.ts, about four CPU hours
```

A mode is made of these parts. Unless it is `release` or `plain`, it has debug
assertions and overflow checks.

| Part                   | Adds                                                                         |
| ---------------------- | ---------------------------------------------------------------------------- |
| `checked`              | Nothing. The quickest                                                        |
| `cmp`                  | Guidance by comparisons, and the standard library's checks for unsafe code   |
| `release`              | No assertions, numbers wrap                                                  |
| `plain`                | The same without guidance, for Valgrind, mutants and coverage                |
| `lto`, `arm64`, `m1`   | Cross-language LTO as shipped, arm64, and the features of Apple's CPUs       |
| `guard`                | A page that faults behind each allocation, for assembly                      |
| `asan`, `msan`, `tsan` | Sanitizers. `msan` runs portable code in place of the decoders' assembly     |
| `race`                 | The input changes right before loads, repeatably                             |
| `gaps`                 | `asan`: gaps between the arrays in scratch memory. `msan`: forgets leftovers |
| `weak`                 | Hashes collide, tags pass                                                    |
| `chance`               | Chance decides in place of heuristics in zstd's searches                     |
| `small`                | What takes gigabytes in Brotli and zstd comes early                          |
| `roundtrip`            | The check of `BUN_INTERNAL_CHECK_COMPRESSION`                                |
| `asm`                  | Guidance by branches in assembly. Prints how many were reached               |
| `coverage`             | For `llvm-cov`                                                               |

Some of them change a copy of the code (`patches.ts`). The build fails if a
change does not apply any more.

| Variable                                             | Effect                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `FUZZ_CPU=nehalem\|westmere\|haswell\|zen3\|skylake` | Hides features of the CPU                                                            |
| `FUZZ_GUARD=front`                                   | Guards the start of allocations                                                      |
| `FUZZ_RACE=1`                                        | Another thread changes the input                                                     |
| `FUZZ_SIGNALS=1` (10 in qemu)                        | Signals overwrite what is below the stack                                            |
| `FUZZ_CPU=no-aes\|no-bf16`, `QEMU_CPU`               | The same for arm64                                                                   |
| `FUZZ_HASH=1`                                        | Prints results that have to be the same on all CPUs. The decoders' kernels have none |
| `FUZZ_HASH=all`                                      | Also what depends on the kernel, like bytes behind the output, for mutants           |
| `FUZZ_DUMP=<directory>`                              | Writes what a test case stands for, and where Brotli's wrappers refuse it            |
| `FUZZ_QUALITIES=0,1`, `FUZZ_MAX_LOG=20`              | Brotli: narrows the choice, and needs a corpus of its own                            |
| `FUZZ_MIN_LEVEL=5`                                   | zstd: likewise                                                                       |

## Run

```sh
bun run.ts 0,1,2,3                       # all of modes.ts, in turns, until the file STOP exists
bun run.ts 0,1 'flate.*san' --seconds 60 # jobs are called <target>.<mode>.<settings>
bun run.ts 0,1,2,3 --replay              # the corpus, once
bun run.ts 0 '\.(checked|guard-race)' --minimize
```

Failures go to `crashes/`, runs and CPU seconds to `stats.tsv`. No corpus is
checked in. The first line of a log has the command: to repeat a failure, pass
the file in place of the corpus. `--minimize` moves the old one to `set-aside/`.

```sh
bun run.ts 0,1,2,3 '^zstd\.plain-coverage(\.|$)' --replay
cd ../../build/fuzz-compression
llvm-profdata merge -o zstd.profdata profiles/zstd.plain-coverage.*
llvm-cov report -instr-profile=zstd.profdata plain-coverage/zstd

FUZZ_CPU=haswell valgrind plain/unzstd corpus/unzstd/*

# Changes one instruction at a time. Each that `survives` is redundant, or a hole in the tests.
FUZZ_HASH=all bun ../../scripts/fuzz-compression/mutate.ts plain-guard/deflate 'deflate::N_AVX2' --sample 300 -- {} -runs=0 -shuffle=0 corpus/deflate
```

## Known deviations from the C libraries

- zlib: none, if it is built with `INFLATE_STRICT`, which refuses distances
  beyond the window in the header. Input left after an error is not compared.
- Brotli: a call that fails may write a few bytes less, and report -10 for -9.
  Input left after an error is not compared. -17 is as in 1.2. There, 1.1 may
  hang, which shows as a timeout in `ProcessCommands`.
- zstd: refuses more (`may_slip_through` in `src/bin/unzstd.rs`). The error may
  differ if the output is too small as well. Both accept offsets beyond the
  window while the bytes are there, but not up to the same point.

## Not covered

- The callers in `src/runtime` and `src/http`, Windows and macOS, real arm64
  hardware, SafeStack, and `llvm-cov` for arm64.
- `race` sees neither assembly nor `bun_core`, and without `asan` no loads of
  more than 16 bytes. Only `FUZZ_RACE` does.
- Sanitizers do not see assembly: that is left to `guard` and Valgrind.
- Streams of gigabytes, but for `deflate_long`, `small` and a large
  `FUZZ_MAX_LOG`.
- What `brotli_quick`, `find_matches`, `find_switches` and the kernels of the
  DEFLATE and Brotli decoders make of arguments that no codec passes. Only
  memory errors count there.
- Speed and compression ratio.
