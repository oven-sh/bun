# The C compiler

`import { f } from "./file.c"`, `bun file.c`, `bun build --compile` and `cc()` of `bun:ffi` use it. It is C17 with the GNU extensions that real code and the system's headers need. It runs on, and compiles for, Linux, macOS and Windows, on x64 and ARM64.

## Crates

|                  |            |                                                                                                                          |
| ---------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| `bun_cc`         | `.`        | The compiler. It forbids `unsafe`, and reaches files, memory and the back end through `Host`, `Memory` and `Backend`.    |
| `bun_cc_runtime` | `runtime/` | What runs code: it maps memory, is called by the code that has been compiled, and has the functions that the code needs. |

## How a file becomes code

```
text ── lex.rs, pp.rs ── decl.rs, stmt.rs, expr.rs, init.rs ── IR of one function ─┬─ x64.rs, arm64.rs ── baseline code
                                                                                   └─ runtime/backend.rs ── optimized code
```

- **Tokens come in batches.** A Highway kernel (`highway_c.cpp`) finds where the tokens of 64 bytes start and end. One table has the identifiers, keywords, punctuators and small numbers.
- **One pass, no syntax tree.** The parser checks types and writes the IR (`ir.rs`): a list of statements, whose expressions are trees, and variables that know their scope and how often they are used. The IR of a function is dropped once its code is written.
- **The baseline** (`x64.rs`, `arm64.rs`) selects instructions over the trees. `frame.rs` gives the most used variables registers, scope by scope.
- **The platform is a value** (`target.rs`), so code can be built for any of them. `abi.rs` has the calling conventions: the IR names the register or the place on the stack of each argument, and the code generators follow it. The headers of the C library have to be installed, see `Target::directories_of_headers`, or be named in `C_INCLUDE_PATH`.
- **No object files.** `link.rs` places code and data where they run, in one reservation, so that everything is within reach of a 32-bit displacement. What the program does not define comes from the `Host`, or from what other compilers have made: `object/` reads ELF, Mach-O, COFF and archives, and `library.rs` finds them.
- **The assembler** (`asm/`) reads the language of GNU `as`: `asm` in C, `.s` and `.S`. `x64.txt` and `arm64.txt` list the instructions. What it makes is linked like an object file. `statement.rs` chooses the registers of the operands while the function is parsed, and ties variables to them in a scope of their own. For the optimizing code generator, `late.rs` leaves the choice to it.
- **Patterns** (`asm/pattern.rs`) are lines of assembly with holes for the operands. The node `INSN` names one, and either code generator has it assembled once it knows the registers. That is all they know about vectors (`vector/`), numbers of 16 bits (`half.rs`) and intrinsics.
- **Intrinsics have no headers to read** (`intrinsic/`). A name that has not been declared is taken apart and looked up in a table, which has a pattern or a line of C for each family. `generic.txt` has the builtin functions that depend on the types of their arguments, and with them what is atomic but does not fit a register.
- **A body can be read at any time.** `Body` (`stmt.rs`) remembers where a function starts and which macros and declarations are visible there. That is what these three are made of:
  - _Compiling at the first call._ Above `MOST_BYTES_COMPILED_AT_ONCE`, in a file and the `.c` files that it names in an `#include`, a body is skipped by pairing up braces. Calls go through a slot, which first leads to the compiler.
  - _Inlining_ (`inline.rs`) reads the callee once and copies its IR into callers. `sroa.rs` then cuts structures into variables.
  - _Optimizing what is hot_ (`tier.rs`). The baseline counts calls and turns of loops. When the counter runs out, the function is read again, with inlining, and handed to the back end of JavaScriptCore's ahead-of-time compiler (`aot/c` and `aot/machine` in oven-sh/WebKit). A running loop is taken over at its head, an interpreter at its computed `goto`.
- **JavaScript that is compiled ahead of time calls through entries** (`entries.rs`): host functions that convert the arguments and the result, written in C and compiled with the program.
- **What is built ahead of time is relocatable** (`relocatable.rs`): the areas of a whole program, and the places that depend on where the areas end up. All functions go to the back end, on as many threads as there are cores, unless the code is for another kind of processor.
- **An executable has segments** (`segments.rs`): the areas of all its programs become constants, code, data and zeros, which `bun_exe_format` describes to the system like the rest of the file. The code has no addresses in it. What has, and the slots of what is imported, are filled in when the file is imported, and then protected unless the program may write there. On Linux the segments are mapped once more at a random address if the executable has a fixed one (`c_segments.rs` in `bun_runtime`). Without `--compile` the relocatable program is an asset, which is placed and copied when it is loaded.
- **For `bun compile` a C file is a CommonJS module** (`DataModule::CompiledC`). It counts as a native addon only if the code has a way to the engine (`functions_kept_from_engine`).

Everything is an index: a token holds a place in the one buffer that has the text of all files, a node the number of another. `Tu` is a translation unit, and `Tu::g` what they share, which the unit holds whose turn it is.

One thread at a time is in the compiler, on a stack that the runtime gives it. What calls itself for nested text looks at how much of the stack is left. What walks the IR does not have to, since `function_body` has looked at the depth.

## Windows

- **The dialect is Microsoft's**, see `Target::follows_microsoft` and `predefined.h`. `include/windows` has the headers that come with Visual Studio rather than with the SDK.
- **The C library is `ucrtbase.dll`**, not the copy that is linked into Bun. `runtime/ucrt.rs` has what a program gets from the static libraries and the code that starts it.
- **Each function that has a frame is described to the system** (`describe_frame`), which `__try`, `longjmp` and the exceptions of C++ go by.
- **The filters of `__except` and the blocks of `__finally` lie within their function**, which keeps its variables in memory and saves all registers. They are called like functions, and put the frame pointer back.

## What stays in the baseline

Functions that have `__try`, `asm goto` or assembly that counts on the frame, call `setjmp`, compute with a `long double` that is wider than `double`, are very large, take variable arguments on ARM64 Windows, pass a structure of more than 256 bytes, have a `case` range of more than 512 values, or let the address of a label go anywhere but from a static table to `goto`.

## What is missing

- `__float128`, `_BitInt`, `_Decimal32` and its like, nested functions, trigraphs, warnings, and many of the errors that a compiler owes for invalid programs.
- Literals of blocks, and the intrinsics of AMX, SVE and SME.
- FreeBSD and Android.
- More than one file and flags (`flags.rs`) but for `cc()`.
- In assembly: SVE and SME, `__asm { }`, addresses in 32 bits, and `.cfi_*`, which is ignored.
- In object files and assembly: thread-local variables, indirect functions, and exceptions on macOS.
- Optimized code for another kind of processor, optimizing in the background, debug information, and unwind information but on Windows.

## Debt

- The back end reads the IR in place and trusts it. A mistake in `bun_cc` cannot damage memory there, but it can in the back end, as it can in the code that comes out.
- An index that is out of bounds is a panic, which ends the process.
- A signal handler that is compiled or optimized while it runs has the compiler allocate memory, which the code that was interrupted may be doing too.
- On Apple's processors a thread cannot run such code while it writes some, and a signal may find a thread of JavaScriptCore doing that.
- A program that is compiled while it runs reserves 1.5 GB of address space, and its code is writable.
- `dl_iterate_phdr` does not know where the segments of an executable have moved, and libraries do not see the symbols of a program.
- The numbers of thread-local variables are not given back.
- In an object file `__ImageBase` is the start of the program, which is no module.

## Testing

Through `bun`, as in `test/js/bun/c`:

- `bun file.c` runs the baseline, and what is hot in optimized code.
- `BUN_DEBUG_C_OPTIMIZE_AFTER=1` optimizes a function at its first call, and a number above 15 at a turn of a loop.
- A megabyte of line feeds at the end of a file has it compiled function by function.
- `bun build --target=bun file.c` makes an asset, and `--compile` segments.
