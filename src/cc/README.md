# The C compiler

`import { f } from "./file.c"`, `bun file.c`, `bun build --compile` and `cc()` of `bun:ffi` use it. It is C17 with the GNU extensions that real code and the system's headers need. It runs on, and compiles for, Linux, macOS and Windows, on x64 and ARM64.

## Crates

|                  |            |                                                                                                                          |
| ---------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| `bun_cc`         | `.`        | The compiler. It forbids `unsafe`, and reaches files and memory through `Host` and `Memory`.                             |
| `bun_cc_runtime` | `runtime/` | What runs code: it maps memory, is called by the code that has been compiled, and has the functions that the code needs. |

## How a file becomes code

```
text ── lex.rs, pp.rs ── decl.rs, stmt.rs, expr.rs, init.rs ── IR of one function ─┬─ x64.rs, arm64.rs ── baseline code
                                                                                   └─ opt/ ── optimized code
```

- **Tokens come in batches.** A Highway kernel (`highway_c.cpp`) finds where the tokens of 64 bytes start and end. One table has the identifiers, keywords, punctuators and small numbers.
- **One pass, no syntax tree.** The parser checks types and writes the IR (`ir.rs`): a list of statements, whose expressions are trees, and variables that know their scope and how often they are used. The IR of a function is dropped once its code is written.
- **The baseline** (`x64.rs`, `arm64.rs`) selects instructions over the trees. `frame.rs` gives the most used variables registers, scope by scope.
- **The platform is a value** (`target.rs`), so code can be built for any of them. `abi.rs` has the calling conventions: the IR names the register or the place on the stack of each argument, and the code generators follow it. The headers of the C library have to be installed, see `Target::directories_of_headers`, or be named in `C_INCLUDE_PATH`.
- **No object files.** `link.rs` places code and data where they run, in one reservation, so that everything is within reach of a 32-bit displacement. What the program does not define comes from the `Host`, or from what other compilers have made: `object/` reads ELF, Mach-O, COFF and archives, and `library.rs` finds them. Which members of an archive are taken has to be known ahead of all else, so a program that is linked with one is read as far as it is reached.
- **Sections only count where something is looked for in them**: the lists of constructors, and sets that have names for their bounds, like `__start_x` (`object/sets.rs`). The optimizer reaches the members of a set through a pointer about which it knows nothing. Functions in a set are left to the baseline.
- **The assembler** (`asm/`) reads the language of GNU `as`: `asm` in C, `.s` and `.S`. `x64.txt` and `arm64.txt` list the instructions. What it makes is linked like an object file. `statement.rs` chooses the registers of the operands while the function is parsed, and ties variables to them in a scope of their own. For the optimizing code generator, `late.rs` leaves the choice to it.
- **Patterns** (`asm/pattern.rs`) are lines of assembly with holes for the operands. The node `INSN` names one, and either code generator has it assembled once it knows the registers. That is all they know about vectors (`vector/`), numbers of 16 bits (`half.rs`) and intrinsics.
- **Intrinsics have no headers to read** (`intrinsic/`). A name that has not been declared is taken apart and looked up in a table, which has a pattern or a line of C for each family. `generic.txt` has the builtin functions that depend on the types of their arguments, and with them what is atomic but does not fit a register.
- **A body can be read at any time.** `Body` (`stmt.rs`) remembers where a function starts and which macros and declarations are visible there. That is what these three are made of:
  - _Compiling at the first call._ Above `MOST_BYTES_COMPILED_AT_ONCE`, in a file and the `.c` files that it names in an `#include`, a body is skipped by pairing up braces. Calls go through a slot, which first leads to the compiler.
  - _Inlining_ (`inline.rs`) reads the callee once and copies its IR into callers. `sroa.rs` then cuts structures into variables.
  - _Optimizing what is hot_ (`tier.rs`). The baseline counts calls and turns of loops. When the counter runs out, the function is read again, with the small ones that it calls, and optimized on another thread while the program goes on. A running loop is taken over at its head, an interpreter at its computed `goto`. A function that lets the address of a label go anywhere but from a static table to `goto` can only have one code, so it is optimized ahead of its first call.
- **What is said about a name counts for all its declarations** (`Said` in `decl.rs`). If it comes when something has been made of the name already, like `weak` or `section` behind a definition, the compiler starts over and knows it ahead. From a body that is skipped, such declarations are picked out at once (`Additions`), as far as its text shows `extern` or `__attribute__`.
- **The order of evaluation is settled by the parser** (`sequence.rs`) wherever it shows, so it does not change when a function is optimized. It is that of GCC on Linux and that of Clang elsewhere, as far as that is a simple rule. Calls among arguments are made from left to right everywhere.
- **A call that is the last thing to do is a jump**, unless the callee may get at the frame or is in a library, in the baseline (`tail_calls.rs`) as in the optimizer (`opt/tails.rs`). So a program needs no more stack for not being optimized yet.
- **A variable that may be read before it is set does not share its place** (`unset.rs`), nor do those of a block into which a jump leads. With other compilers they hold what the last turn has left.
- **JavaScript that is compiled ahead of time calls through entries** (`entries.rs`): host functions that convert the arguments and the result, written in C and compiled with the program.
- **What is built ahead of time is relocatable** (`relocatable.rs`): the areas of a whole program, and the places that depend on where the areas end up. All functions are optimized together, on as many threads as there are cores.
- **An executable has segments** (`segments.rs`): the areas of all its programs become constants, code, data and zeros, which `bun_exe_format` describes to the system like the rest of the file. The code has no addresses in it. What has, and the slots of what is imported, are filled in when the file is imported, and then protected unless the program may write there. On Linux the segments are mapped once more at a random address if the executable has a fixed one (`c_segments.rs` in `bun_runtime`). Without `--compile` the relocatable program is an asset, which is placed and copied when it is loaded.
- **For `bun compile` a C file is a CommonJS module** (`DataModule::CompiledC`). It counts as a native addon only if the code has a way to the engine (`functions_kept_from_engine`).

Everything is an index: a token holds a place in the one buffer that has the text of all files, a node the number of another. `Tu` is a translation unit, and `Tu::g` what they share, which the unit holds whose turn it is.

One thread at a time is in the compiler, on a stack that the runtime gives it. What may be the handler of a signal, which may have interrupted an allocator, leaves that to another thread (`aides` in `runtime/stack.rs`). What a handler calls is compiled when it is set, and all that is left if there is no telling and the program has threads (`ahead` in `runtime/program.rs`). `Work` is what the optimizer does outside of it, with a copy of what it needs to know. What calls itself for nested text looks at how much of the stack is left. What walks the IR does not have to, since `function_body` has looked at the depth.

## The optimizer

```
IR ── build, rename ── Func ── the passes in mod.rs ── lower ── place, x86_64/select, arm64/select ── Code ── alloc/ ── layout, emit
```

- **`Func` is in SSA form** (`func.rs`). What has an effect or may trap stands in a block. All else floats: it exists once, is simplified when it is made (`fold.rs`, `known.rs`), and gets its place when instructions are selected (`place/`). That takes the place of passes for common subexpressions, invariants of loops and sinking.
- **Within a block**, what takes the place of an operand is computed at once, unless it would have to wait long for its operands, and all else when it is needed. `order.rs` has seen to it that sums begin with what is there first.
- **`sweep.rs` walks the tree of dominators** with the facts that branches establish (`facts.rs`), and finds the ways that can be shortened (`thread.rs`). A pass that copies blocks writes variables (`GET`, `SET`), which `rename.rs` and `repair.rs` turn into values again.
- **What is known about a value holds wherever it can be computed**, be it in vain. A variable that has not been set on all ways counts as zero on the others, and is made so if anything may rely on it.
- **All cycles are loops.** One that is entered at several places gets a head that chooses among them (`entries.rs`), which the jump back leaves out in the end. A function that ends by calling itself becomes one as well (`tails.rs`).
- **Memory** is told apart by where an address comes from (`alias.rs`), never by types. `scalars.rs`, `loads.rs` and `stores.rs` build on that.
- **Loops take several turns at once** (`vectors/`). `flat.rs` makes choices of the branches, `steps.rs` and `memory.rs` find out what has to be checked ahead of the loop, and `stage.rs` builds the new one of patterns. The old loop stays, for the turns that are left. No store is made that the program does not make, and floating-point arithmetic keeps its order: a sum takes one lane after the other. `unroll.rs` does away with loops that take few turns.
- **Operations that are written out one by one are done at once** (`vectors/rows.rs`). It starts from stores that lie side by side, long sums and the variables of a loop. `bundles.rs` finds the values that go into one register, and `picks.rs` gets them there. A bundle is a value like any other to the code that builds the vectors of loops. The change is made if the scalars that die cost more than what is new. `bytes.rs` does the same for numbers that are put together from bytes or taken apart.
- **What is built ahead of time for x64 has such loops twice**, for SSE4.2 and for AVX2. The address of `__bun_cc_if_avx2` tells which runs. A block knows whether it `has_avx2`, and nothing that needs it leaves those that do.
- **A program may use instructions for features that it has not asked for** (`proofs.rs`). A `PROOF` stands where one of them runs, and moves ahead as far as it is sure to come. What needs the features stays in the blocks that it dominates, and a function that begins with it has them.
- **ARM64 does the work of two instructions in one.** `vectors/neon.rs` reads the text of patterns, those of the program's intrinsics too, and joins them. `neighbours.rs` brings accesses together for `arm64/pairs.rs`, but not where a load has to get what a store has just written, which takes longer with a pair.
- **All functions are looked at together** (`program.rs`): what each one reads, writes and keeps (`traits.rs`, and `library.rs` for the C library), which variables nobody writes, and what all callers pass. Callees are improved ahead of the callers into which they are inlined. The result does not depend on the number of threads.
- **Registers** (`alloc/`) are chosen greedily, with eviction and splitting by regions. The stack of the x87 counts as six registers.
- **The frame exists where it has to** (`borders.rs`), but for Windows. It may be set up and taken down at several places, each of which saves the registers that are used in between. A first guess tells the allocator where to do without them.
- **It counts on** signed integers not overflowing (unless `-fwrapv` or `optimize("wrapv")` is given), on pointers staying within their object, and on those loops ending of which C says so, as when one that counts bits becomes an instruction (`bits.rs`).
- **Floating-point arithmetic stays where it is** in functions that call what `<fenv.h>` declares, in programs that call `feenableexcept`, and with `FENV_ACCESS`, `-frounding-math` or `-ftrapping-math`.
- **A function that it cannot handle is left to the baseline.**

With debug assertions, `verify.rs` checks the `Func` between passes and `alloc/check.rs` the registers.

## Windows

- **The dialect is Microsoft's**, see `Target::follows_microsoft` and `predefined.h`. `include/windows` has the headers that come with Visual Studio rather than with the SDK.
- **The C library is `ucrtbase.dll`**, not the copy that is linked into Bun. `runtime/ucrt.rs` has what a program gets from the static libraries and the code that starts it.
- **Arguments are evaluated from left to right**, as elsewhere. Other compilers for Windows start from the right.
- **Each function that has a frame is described to the system** (`describe_frame`), which `__try`, `longjmp` and the exceptions of C++ go by.
- **The filters of `__except` and the blocks of `__finally` lie within their function**, which keeps its variables in memory and saves all registers. They are called like functions, and put the frame pointer back.

## What stays in the baseline

Functions that ask for it (`optnone`, `optimize("O0")` and the like), have `__try`, `asm goto`, assembly that counts on the frame or global register variables, return a `_Complex long double` on the x87, are very large, or give away the address of a label without having a computed `goto`. A loop that is running in a function that calls `setjmp` or has an array of variable length is not taken over. Neither is one that calls anything, once a function has been seen to test a place in the stack for being the same as another, and that function stays as well.

## What is missing

- `sysv_abi` on Windows, and results of 16 bytes that are numbers with `ms_abi` elsewhere.
- `_BitInt`, `_Decimal32` and its like, nested functions, `__seg_fs`, `__builtin_has_attribute`, OpenMP, trigraphs and warnings.
- The attributes `scalar_storage_order`, `interrupt`, `no_caller_saved_registers` and `force_align_arg_pointer`.
- Sizes of objects: `__builtin_object_size` does not know any, so `_FORTIFY_SOURCE` checks nothing.
- Errors for what only the newer versions of GCC and Clang refuse (implicit declarations, conversions between integers and pointers or between pointers to different types, `return` that does not go with the type), in macros and `inline` functions that are never used, and for many arguments of builtins and attributes.
- `musttail` with `ms_abi`, `__try`, and arguments that are passed by reference, very large or aligned to more than 16 bytes.
- Literals of blocks, and the intrinsics of 3DNow!, AMX, Key Locker, LWP, SGX, SVE, SME and TME.
- On Linux, shared libraries do not see what the program defines, and the C library keeps to its own `malloc`. A program's plain definition of `optind` and its like (`variable_of_library`) stands for that of the library, whatever its visibility.
- `_Complex __int128`, enumerations of 128 bits, bit-fields across seventeen bytes, `overloadable`, `__builtin_apply`, `restrict` as a part of types, and `preserve_most` and its like for functions that other compilers' code calls.
- Without AVX, values of `__m256` and its like that a function without `target` copies into variables. They take registers of that width.
- Of GCC: the narrow types of values of bit-fields, the smaller alignment of arrays of atomic structures, and `-fplan9-extensions`. Of Microsoft: `__unaligned`, and `__ptr32` but for its size.
- More than 718 MB of variables that are zero at first, and more than four million variables in a function, with those of what is inlined.
- `-mstackrealign` and `-fstack-clash-protection`, which are ignored. `-ffast-math` does nothing but define its macros.
- In a file that is compiled function by function: `__COUNTER__` that is made with `##`, constructors whose section has a name that a macro makes, labels from the assembly of a macro in a function that stand for a weak symbol or one of a library, and what a declaration in the body of a function says about a name for other functions if a macro makes all of it.
- FreeBSD and Android.
- More than one file and flags (`flags.rs`) but for `cc()`.
- In assembly: APX, SVE and SME, `__asm { }`, addresses in 32 bits, `.insn`, `.tfloat`, `@SIZE`, numbered labels and `.pushsection` that reach from one statement with operands to another, aliases of registers that mean something else from one function to the next, labels in functions that C knows by a name of the linker's like `end`, or that are in an inline function and named in another, and `.cfi_*`, which is ignored.
- In object files and assembly: thread-local variables, indirect functions, and exceptions on macOS.
- Of a linker: scripts but for lists of files, `--wrap`, `-rpath`, code on the stack, and sets with code of both the program and object files.
- In the optimizer: `restrict`, unrolling of loops with many turns, and `asm` that jumps to labels, aligns, or names a symbol in its text.
- Rounding modes and exceptions for what the processor cannot compute, like `_Float128`.
- Debug information, and unwind information but on Windows.

## Debt

- An index that is out of bounds is a panic, which ends the process.
- The compiler looks up symbols, so it waits for a `dlopen` on another thread, which may be waiting for the compiler if a constructor calls back. So may a function of `fopencookie` while another thread forks.
- The compiler has threads, so the C library takes locks that it would leave alone in a program without any, as in a `fork` in the handler of a signal.
- The loaders of musl and macOS call `malloc` if they do not find a symbol, so a handler of a signal that has interrupted `malloc` cannot be the first to need a weak symbol that is missing, or one of a second library.
- Threads that a shared library starts are not counted, and `_Fork` in a handler waits for a `fork` on another thread.
- The child of a system call that forks, if it is made in assembly, cannot compile if the thread that optimizes has been in the compiler. A filter for system calls that is set in assembly has to let those of the compiler pass.
- On Apple's processors a thread cannot run such code while it writes some, and a signal may find a thread of JavaScriptCore doing that.
- A program that is compiled while it runs reserves 1.5 GB of address space, and its code is writable. So are its constants, but for literals with `%n`, which `printf` refuses otherwise on macOS and with `_FORTIFY_SOURCE`. They stay read-only until the program asks `mprotect` for something else about any of its constants.
- Shared libraries see neither the symbols of a program nor, with `dl_iterate_phdr`, its memory. A collector of garbage has to be compiled or linked statically.
- What is compiled while the program runs misses an address when it gets to the code that needs it, even if the symbol has turned up since, and stays in the baseline if optimized code would need it too. It misses it at once in assembly, in a function that needs the optimizer for constants or for its place in a set, in compound literals, in static variables that are `used` or thread-local, have a label or a section, lead to labels or are read by initializers, and if the next item has come into play. The process then exits without what `atexit` has been given, and but for Windows flushes `stdout` and `stderr` only. Strict seccomp leaves no way to tell.
- A label or a `weakref` that is used ahead of the static function or variable whose name it has may miss it.
- Static variables and functions that nothing uses may name missing symbols, unless they are thread-local, have a label or a section, or do so in assembly. They are part of the program all the same, and so is what they take from archives. A table of which one member is read counts as used.
- What stays in the baseline cannot name a missing symbol in code that takes inlining to be found dead, if the program is compiled while it runs.
- Where functions are compiled at the first call, one that only works with constants for arguments (for an operand of assembly or of an intrinsic) has to be `always_inline`, or `inline` with a constraint such as `"i"` in its own text.
- `dl_iterate_phdr` tells of the code and the variables of a program, but not of its constants.
- Frames change their size when a function is optimized, which a program can tell in other ways than the one that is looked for.
- The way into the compiler takes up to 4 KB of the stack of the program.
- A program that is compiled while it runs is optimized no further once it has confined itself with seccomp, protected its code or constants, or shared its memory by `clone`.
- On the way into the compiler registers are saved on the stack, where `explicit_bzero` does not reach them.
- To find a thread-local variable of a library waits for those who are in `dl_iterate_phdr`, and its first use in a thread may allocate. On Linux it is that of the library that has been loaded first.
- The exit waits for a thread that reads from a stream that can be written too, and with musl from any but `stdin`.
- A thread keeps its copies of the thread-local variables of a program that is gone.
- In an object file `__ImageBase` is the start of the program, which is no module.

## Testing

Through `bun`, as in `test/js/bun/c`:

- `bun file.c` runs the baseline, and what is hot in optimized code.
- `BUN_DEBUG_C_OPTIMIZE_AFTER=1` optimizes a function at its first call, and a number above 15 at a turn of a loop. The program waits for it.
- A megabyte of line feeds at the end of a file has it compiled function by function.
- `bun build --target=bun file.c` makes an asset, and `--compile` segments.

With debug assertions, `BUN_DEBUG_C_OPTIMIZER` takes any number of these words:

|                        |                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `show=function[:pass]` | Prints the function behind the pass, or behind all. `*` stands for all, `(loop)` for a running loop. |
| `show=why`             | Tells for each loop whether it gets vectors, or which line of the compiler has refused.              |
| `skip=pass`            | Leaves out a pass that `mod.rs` calls `optional`.                                                    |
| `only=function`        | Leaves all others to the baseline.                                                                   |
| `limit=number`         | Makes no more changes than that, and names the last one. On a single core it finds the one at fault. |
| `crash=function`       | Panics.                                                                                              |
