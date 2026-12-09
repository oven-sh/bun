# Dough

An experiment: Bun, JavaScriptCore included, in a language that is meant to be memory-safe and that Bun itself compiles. The language is a subset of TypeScript with ownership and proofs, and programs have no `unsafe`. The name is a placeholder.

**Not for use in production, and no boundary for hostile scripts or peers.** Nothing of Bun's build, tests or releases depends on this directory, and it is not a plan for them.

| | |
|---|---|
| `LANGUAGE.md`, `examples/` | the language |
| `tests/HOLES.md` | what is open in its guarantee |
| `NOTICES.md` | code and data of others |

| directory | lines | |
|---|---:|---|
| `compiler/` | 94,000 | Dough to C: checker, prover, optimizer, specializer, verifiers |
| `lib/`, `runtime/` | 89,000 | strings, collections, allocator, collector, system calls, and the library for ordinary TypeScript |
| `nucleus/` | 5,900 | the C that all programs are built on |
| `engine/` | 312,000 | JavaScript, WebAssembly, the APIs of Node, Bun and the web |
| `bun/` | 436,000 | the C compiler, network, crypto, compression, and what translated Rust calls. Much of it is translated |
| `bun/src/` | 2,134,000 | What Bun has written in Rust, in the same files |
| `tools/` | 21,000 | the build, the generators of tables, and specimens of files |
| `tests/`, `bench/` | 28,000 | programs that the engine runs while the build is trained |

Test suites, fuzzers, further documents and `tools/from-rust`, the translator that has made `bun/src`, `bun/cc`, `bun/icu`, `bun/encoders` and `bun/zstd/exact`, are not in this tree. Comments name them here and there.

## Limits

- It has been written by Claude, and nobody from outside has reviewed it. TLS, HTTP/2, QUIC, the cryptography and the JavaScript engine are all new code.
- Safety is the aim and has not been shown. It rests on trusted code: some 37,000 lines in `nucleus/`, `lib/` and the compiler, and the C compiler with 110,000 more. There are holes, and wrong results.
- What cannot be proved is tested, and a failed test ends the process.
- N-API, `bun:ffi`, `Bun.mmap` and C files that are imported or run are outside of the guarantee. So is what another program of the same user writes into the cache of compiled code.
- Code, heap and the first stack are at fixed addresses. It must not be made set-user-ID.
- First runs use machine code that the nucleus puts together from checked pieces. Later runs load what has been compiled in the background, which takes processor time and leaves files in a cache.
- `bun build --compile --aot` runs the program that it compiles, confined, to see what it does.
- Linux on x86-64 with glibc. The code for arm64 has only run in an emulator.
- It does not do all that Bun does. `bun file.c` and imports of C files take a second when they are not in the cache.
