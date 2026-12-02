# prove-kernels

Machine-checked proofs about the hand-written kernels in `src/highway` and `src/jsc/bindings/highway_*.cpp`. Each run compiles the current sources, runs the machine code on symbolic values, and has SMT solvers decide the obligations. The proofs hold for any input, any sizes and any number of iterations, if the precondition of the kernel holds.

```sh
pip install z3-solver bitwuzla capstone pyelftools   # and cargo, clang, ld.lld, llvm-cxxfilt, qemu-aarch64 on the PATH
./prove.py                                  # everything, which takes hours
./prove.py find --binary ../../build/release/bun   # some kernels, whose code has to be in that file too
./prove.py overlap --list                   # the code, with the names of places
./prove.py overlap --only 'a source'        # some obligations, with counterexamples
./prove.py x64:find --mutants               # which changes to the code or the precondition go unnoticed
./selftest.py                               # the prover against kernels with known defects
```

`PROVE_BUILD_DIR`, `PROVE_TIMEOUT` (seconds) and `PROVE_SOLVER=z3` (in place of Bitwuzla) change the defaults. Rust crates need `build/debug/codegen` from a build of Bun, or `BUN_CODEGEN_DIR`.

## What is proved for each kernel

- Loads and stores are within the regions of the kernel, aligned as the instruction needs it, and on the stack not below the stack pointer.
- Nothing uninitialized (undeclared registers, the stack, slack behind the output, undefined flags) gets into an address, a jump, a result, a struct or initialized output.
- Registers, flags, memory and the stack are only changed as the `asm!` block declares, or the calling convention allows. Instructions are within the target features of the function.
- It terminates, and the postcondition holds.

Each run also checks that every path is feasible and every instruction is on one, and compares every encoding with the processor on random states, with accesses next to unmapped pages.

## Adding a kernel

A module in `kernels/` has a function `kernels()` that yields `Kernel`s.

1. **Code.** `rust_image()` or `clang_image()`, then `asm_blocks("<file>:<function>")` or `function("<symbol>", ...)`. A `Probe` gets constants and offsets from the compiler, and can add items that instantiate inline functions. `static()` gets a table.
2. **Regions** (`prover/memory.py`). `Hostile`: another value with each load. `Tape`: output, with the address up to which it is initialized. `Table`: rows with an invariant. `Struct`: fields that are tracked, or constant. Make pointers from the `base` or `end` of a region: that is how an access finds the region against which it is checked.
3. **Precondition.** Set registers and fields, and return the other conditions by name.
4. **Cuts.** One with a variant in each loop, and one wherever many paths meet. What all paths to a cut agree on is kept, so an invariant only has to describe what changes. Calls within the code are followed in the context of each caller. Where a query is slow, add a cut that `forget`s a value but for a lemma. `cell == term` in an invariant replaces the cell. An invariant has to have the same shape for all states: raise `NoProof` otherwise.
5. **Instructions** that are missing are an error. Add them to the module of the processor, without looking into the values of operands.

## Comparing with a specification

`kernels/*_rfc.py` work on numbers and on terms. `*_reference.py` decode files with them, and compare with the reference library. `kernels/*_exact.py` add to the kernels that they compute the same, if the input does not change: uninterpreted functions stand for the run of the specification, `given` has instances of their definitions, and `prover/contents.py` has memory whose contents count.

## Checking contracts at run time

A `Site` says which expressions in the source the symbols of a kernel stand for. With `RUSTC_WRAPPER=$(./prove.py zstd --monitor x64)`, programs evaluate the precondition and the postcondition around each `asm!` block, but for what is initialized, and abort if one does not hold.

## What is trusted

- The preconditions, and that writable regions overlap with nothing. Nothing is mapped in the last 4 GB of the address space, and the stack has `stack_size` bytes of room.
- `prover/engine.py` and `prover/memory.py` (tested by `selftest.py` and the mutants), the semantics and Capstone (tested against the processor), `prover/integers.py` (spot-checked with each use), the simplifier of z3, and the solvers.
- That the compiler honors the operands of a block. Speculative execution, timing and unwinding are not modeled.

## C++ and Rust

`prove_ir.py` does the same for compiled code. It runs the LLVM IR that clang and rustc hand to the optimizer, in which variables, loops and calls are as in the source. A safe wrapper is proved together with the kernel that it calls, so the precondition is the invariant of its types.

```sh
./prove_ir.py                               # everything, about a day of CPU time
./prove_ir.py '^deflate_parse:.*N_AVX2'     # some kernels
./prove_ir.py 'seek/x64' --only invariant   # some obligations, with counterexamples
./prove_ir.py seek --mutants --sample 100
./selftest_ir.py
```

On top of the above, nothing is undefined: flags like `nsw` and `inbounds`, attributes like `dereferenceable` and `range`, `llvm.assume`, `unreachable`, lifetimes, and the types of calls from one language to the other are obligations. So are panics, unless `may_panic` or `panics` allow them. `PROVE_RUSTFLAGS='-Coverflow-checks=on -Zub-checks=yes'` is for hardened builds.

A module in `kernels/` has a function `functions()` that yields names and functions that make `Kernel`s (`prover/ir/engine.py`).

1. **Code.** `clang_module()`, and `rust_module()` with `#[unsafe(no_mangle)]` functions that call what is to be proved. `layout()` gets offsets from the debug info.
2. **Regions** have parts (`prover/ir/memory.py`): `Hostile`, optionally with an invariant for all cells, `Partial` for output, `Bytes` and `Struct` for what is small, `Cells` for arrays. `ForAll` says what holds for all cells, or what is initialized.
3. **Cuts** are found by the text of a line: `Loop`, `Return`, `Cut`, or `Note`, which only sets ghosts and proves lemmas. Loops that end after a few turns need none. `state["name"]` is a variable. What a `ForAll` says about a cell is known once the cell is read, by the code or by a lemma. `OptimizedLoop` is for the IR that the optimizer leaves.
4. **Contracts** stand in for functions that are not followed. A `Stage` (`prover/ir/staged.py`) is one that is proved, for functions that pass arrays on to each other, and so is a `Step` (`kernels/zstd_ladder/world.py`). Blocks of assembly are run as machine code (`prover/ir/assembly.py`). With `prover/ir/modular.py`, each is what is proved elsewhere: a `Spec` for a function, or a `Kernel` of `prove.py` with its `Site`.
5. **Replays.** `replays()` yields functions that are run on numbers, to compare the memory with what the compiled code leaves.

Each run also checks that all code is reached but for the lines in `dead`.

Trusted: LLVM from there on (that it keeps the meaning, and does not repeat a load of memory that another thread changes), `prover/ir` (tested by `selftest_ir.py`, the mutants, the replays, and a comparison of each instruction with the processor and with `llubi`), and the choice of a target by Highway. Nothing is mapped in the first 4 KB. With `masks_hide`, uninitialized memory is `undef` and not `poison`, so a mask gets rid of it. Not checked: `noalias`, type-based aliasing, `noundef` on vectors, and the size of the stack. What a kernel takes for granted beyond that is marked `ASSUMED`.

## Rust without `unsafe`

`prover/ir/safe.py` trusts the types instead: it does not check accesses, takes memory that is not tracked for anything, and can skip functions. That is for what types do not say. A `Spec` is proved for a function and relied on by its callers.

## The Brotli decoder

| Kernels                           | Code                            | What is proved                                                                                            |
| --------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `brotli_enter`, `brotli_lengths`  | the assembly                    | the list at the top                                                                                       |
| `brotli_wrappers`, `brotli_lists` | `src/highway/brotli_decoder.rs` | safe callers cannot break the preconditions, which `prover/boundary.py` takes from the former             |
| `brotli_commands`                 | the assembly                    | it does what `brotli_rfc.py` says, if the input does not change and the tables are those for prefix codes |
| `brotli_trees`                    | `src/brotli/decoder`            | they are, for all complete codes                                                                          |
| `brotli_window`                   | the same                        | what was in the window before decides nothing and does not get out                                        |
| `brotli_panics`                   | the same                        | no panics in release builds, but for the lines in `UNPROVED`                                              |

```sh
./brotli_reference.py <streams>             # brotli_rfc.py against libbrotli
./brotli_leaks.py                           # brotli_window against changes that make it leak
RUSTC_WRAPPER=$(./brotli_monitor.py x64) cargo build ...   # a decoder that checks the assumptions as it runs
```

More kinds of regions are in `prover/buffers.py` and `prover/contents.py`. Facts about all rows or bytes are uninterpreted functions, of which `Cut.given` assumes instances.

Also assumed: the window does not straddle 2^63, the table of distances is not in the last 64 GB, and allocations are below 2^56 bytes. Not proved: that loops in `src/brotli/decoder` other than those of `brotli_trees` end, that symbols are within the alphabet and in order, that simple codes are complete, that context maps name trees that exist, and that the Rust paths decode what the RFC says. Memory safety needs none of these.

## The other codecs

"Safe" is the list at the top, for the wrapper together with the kernel, any safe caller, and input that changes between loads. It does not say that the output is valid.

| Kernels                                                            | Code                                   | What is proved                                                                           |
| ------------------------------------------------------------------ | -------------------------------------- | ---------------------------------------------------------------------------------------- |
| `deflate`, `deflate_codes`, `deflate_parse`, `zlib`, `checksums`   | `highway_{deflate,zlib,checksums}.cpp` | safe                                                                                     |
| `brotli_quick`, `brotli_encoder`                                   | `highway_brotli{_quick,}.cpp`          | safe. The assertions of the wrappers may fail                                            |
| `zstd_search`, `zstd_ladder`, `zstd_encoder`                       | `highway_zstd{_stages,_ladder,}.cpp`   | safe                                                                                     |
| `inflate`                                                          | `highway_inflate.cpp`                  | safe                                                                                     |
| `zstd_sequences_*`, `zstd_literals`, `zstd_checksum`, `zstd_rust*` | `src/highway/unzstd`                   | safe                                                                                     |
| `zstd_*_exact`, `zstd_rust_pipeline`                               | the same                               | each part does what `zstd_rfc.py` says, but for how Huffman streams are split into lanes |

Argued and not checked: that what is proved for one of several tables, arrays or places holds for all, the models of the allocator and of `std::fill`, and the links from one module to another. The proofs depend on `-fwrapv` and `-fwrapv-pointer` where `scripts/build/flags.ts` has them.
