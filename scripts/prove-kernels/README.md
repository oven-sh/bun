# prove-kernels

The hot loops of Bun's zlib, Brotli and zstd codecs are SIMD C++, assembly and `unsafe` Rust, without bounds checks. This tool proves that they do not need any.

A test tries some inputs, and a fuzzer tries many. This covers **all** inputs, sizes and numbers of iterations, including those that take a hash collision or a race with another thread. Nothing here ships. [CI](#in-ci) runs it for the kernels that a pull request changes.

## How it works

1. **Compile** the current sources: to machine code for `asm!` blocks (`prove.py`), and to LLVM IR for C++ and Rust (`prove_ir.py`).
2. **Run the code on unknowns.** `len` is not 100 but "any 64-bit number", so each address becomes a formula. Each load from the input gives another unknown value, even from the same address.
3. **Collect obligations.** Each load, store, shift, addition that must not overflow, and so on gives a claim like "this address is within that buffer".
4. **Ask an SMT solver** (Bitwuzla, z3) for values that break the claim. It either finds some, or shows that there are none.

A loop cannot be run an unknown number of times, so somebody has to write down an **invariant**, which holds at the start of each turn, and a **variant**, which gets smaller with each turn. The prover checks that the invariant holds on entry, and that one turn from _any_ state in which it holds is safe and restores it. That is induction. Most of `kernels/` is invariants. They are checked, not believed: a wrong one fails the proof.

A kernel is proved together with its safe Rust wrapper in `src/highway`, called with arbitrary arguments. So the `// SAFETY:` comments there are what gets checked, and the codecs on top, which forbid `unsafe`, cannot break them.

## An example

`Repeat()` in `highway_zlib.cpp` copies a match that overlaps itself, and writes beyond `len` on purpose:

```cpp
do {
    hn::StoreU(first, d, to);
    hn::StoreU(second, d, to + second_at);
    to += step;
} while (to < end);
```

`kernels/zlib.py` says that `to` is in front of the end, that all in front of it is initialized, and that it grows:

```python
def repeats(s):
    to = s.offset("to", out)
    return {"to": ULT(to, s["len"]), "written": ForAll(out, lambda at: at < to)}

Loop("hn::StoreU(first, d, to);", repeats, lambda s: ~s.offset("to", out))
```

```console
$ ./prove_ir.py '^zlib:copy_match/x64'
zlib:copy_match/x64-checks-on: 1304 instructions, 4 cuts (10 s)
  546 obligations: ok (5 s)
  all code is reached: ok (1 s)
  the instructions of crate.ll act as in LLVM and on x64: ok (6 s)
  the instructions of highway_zlib.cpp.ll act as in LLVM and on x64: ok (5 s)
```

What `'^zlib:copy'` makes of some bugs:

| Change                                  | Result                                                             |
| --------------------------------------- | ------------------------------------------------------------------ |
| `to + second_at + 8`                    | `refuted: ... highway_zlib.cpp:70>56 ...: store is in to`          |
| `step = 33`, which skips a byte         | `refuted: ... invariant: written`                                  |
| `step = 0`, which hangs                 | `refuted: ... the variant gets smaller`                            |
| `hn::Set(d, *from ^ 1)`, the wrong byte | **`ok`**: safe, but not correct. That is left to tests and fuzzing |

## What is proved

**Safe**: for any safe caller and any input, also one that another thread changes,

- all loads and stores are in bounds,
- nothing is undefined behavior,
- nothing uninitialized gets into an address, a branch or the output,
- it terminates.

**Exact**: it computes what a transcription of the RFC (`kernels/*_rfc.py`) computes.

After a change to a file, run its row. Each covers x64 and arm64, and all SIMD targets that have code. Times are for two cores.

| Code                                                                      | Property                                                              | Command                                                                | Hours      |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------- |
| `highway_deflate.cpp`                                                     | safe                                                                  | `./prove_ir.py '^deflate'`                                             | 3          |
| `highway_zlib.cpp`, `highway_checksums.cpp`                               | safe                                                                  | `./prove_ir.py '^(zlib\|checksums)'`                                   | 0.3        |
| `highway_inflate.cpp`                                                     | safe                                                                  | `./prove_ir.py '^inflate'`                                             | 3          |
| `highway_brotli_quick.cpp` (quality 0-9)                                  | safe                                                                  | `./prove_ir.py '^brotli_quick'`                                        | 4          |
| `highway_brotli.cpp` (10-11)                                              | safe                                                                  | `./prove_ir.py '^brotli_encoder'`                                      | 0.2        |
| `highway_zstd_stages.cpp` (level 1-4, entropy coding), `highway_zstd.cpp` | safe                                                                  | `./prove_ir.py '^zstd_(search\|encoder)'`                              | 3          |
| `highway_zstd_ladder.cpp` (5-22)                                          | safe                                                                  | `./prove_ir.py '^zstd_ladder'`                                         | 4          |
| `src/highway/brotli_decoder*`                                             | safe, the command loop is exact                                       | `./prove.py '^brotli'` and `./prove_ir.py '^brotli_(wrappers\|lists)'` | 4          |
| `src/brotli/decoder`                                                      | tables are right, old output does not leak, no panics but for 5 lines | `./prove_ir.py '^brotli_(trees\|window\|panics)'`                      | 1          |
| `src/highway/unzstd`                                                      | safe, exact but for how Huffman streams are split                     | `./prove.py '^zstd'` and `./prove_ir.py '^zstd_rust'`                  | 24 or more |

## What is not proved

- That encoders write valid streams, or that a decoder as a whole follows its RFC.
- The safe Rust around the kernels (but for the row above), and the bindings in `src/runtime` and `src/http`.
- That the Brotli 2-9 encoder never trips an `assert!` of its wrapper, and `Words::shared`, `Spare::size` and `Drop` in that.
- Stack sizes, timing and speculative execution.
- Other systems than Linux, and the precompiled header. The flags are in `prover/flags.json`, which a source lint compares with those of the build.

## Why believe it

A green run is only as good as the prover (`prover/`, 9,000 lines), the solvers, LLVM's optimizer, five assumptions marked `ASSUMED`, and some steps that are argued by hand. [INTERNALS.md](INTERNALS.md) lists them. Against mistakes:

| Mistake                                                     | Check                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| The prover gets an instruction wrong                        | Each run compares those it used with the CPU, QEMU and LLVM's interpreter |
| Assumptions contradict each other, so that anything follows | Each run checks that all code can be reached                              |
| The prover overlooks a kind of bug                          | `./selftest.py` and `./selftest_ir.py` have functions with known defects  |
| A specification asks for too little                         | `--mutants` changes instructions, and lists what goes unnoticed           |
| The RFC is transcribed wrongly                              | `./*_reference.py` decode files with it, and compare with the C library   |

## Running it

On Linux x64, after `bun bd`, with LLVM's tools, `qemu-aarch64` and an arm64 sysroot in `/usr/aarch64-linux-gnu`:

```sh
pip install -r requirements.txt
./prove_ir.py '^zlib:copy_match/x64' --module zlib
```

The argument is a regular expression for the names of kernels. `--module` saves compiling what other files in `kernels/` are about. The exit code is 0 if all is proved. With `PROVE_CACHE=<directory>/<file>`, what has been proved once is not proved again. `PROVE_TIMEOUT` (seconds for a query), `PROVE_RETRIES`, `PROVE_BUILD_DIR` (one for each run at a time), `PROVE_SOLVER=z3` and `BUN_CODEGEN_DIR` change the defaults.

## In CI

`.github/workflows/prove-kernels.yml` runs `./ci.py plan`, then `./ci.py prove <shard>` on up to six machines. Both also work locally, and `PROVE_MODULES=<pattern>` narrows the plan.

| Left out      | If it has been proved with the same                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| A kernel      | LLVM IR, text of the lines that have code, specification, prover, compilers, solvers and version of Highway |
| An obligation | formula, solvers and code that asks them (`DECIDERS` in `prover/proved.py`)                                 |

So a comment costs only the plan, and a change to `prover/` or a compiler runs all kernels, but only asks the solvers what is new.

- Runs hand the hashes on as artifacts, whose origin is known, unlike that of an entry in the cache of GitHub Actions. `main` and forks only take them from `main`. A branch in this repository also takes its own, so who can push can fake a green check, until `main` proves it again.
- What is `unknown` is tried with four times the time, and then with z3. If it stays unknown the job fails. Running it again goes on from there.
- `minutes.txt` has the time for a kernel, from the first pattern that matches. It only serves to balance the shards.
- A weekly run covers what `paths` leaves out: `bun_core`, which the Brotli decoder uses, `Cargo.toml` and the headers of Ubuntu. "Run workflow" proves everything from scratch.
- Most runners have no AVX-512. After adding such an instruction to the prover, run its row on a processor that has.

## When it fails

| Output                       | Meaning                                                                           |
| ---------------------------- | --------------------------------------------------------------------------------- |
| `refuted`                    | A bug, or an invariant that is too weak                                           |
| `unknown`                    | The solver ran out of time. Add a cut or a lemma                                  |
| `the cut ... is not reached` | Cuts are found by the text of a line. It has changed, or all paths fail before it |
| `not reached`                | Dead code (add it to `dead`), or an assumption that is too strong                 |
| `NotImplementedError`        | An instruction that the prover does not know yet                                  |

`--only` shows the values:

```console
$ ./prove_ir.py '^zlib:copy_match/x64' --only 'store is'
    refuted: n1 highway_zlib.cpp:70>55 -> zlib.rs:236>54 highway_zlib.cpp:70>56 x86_128-inl.h:2314: store is in to
      distance = 0x1e
      len = 0x11f
      n1:88%to.addr+0 = 0x11e
```

That is the path from the cut in line 55 to the call stack behind the arrow. The values are a state that the invariant allows, which a real run may never be in. If so, add what is missing to the invariant, or have the code enforce it.
