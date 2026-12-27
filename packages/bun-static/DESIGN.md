# Design of the static tier

This is how the tier works and why. [README.md](README.md) has its usage, results and known limits.
[DEVELOPING.md](DEVELOPING.md) has how to build, test and measure it, and the open work.

Paths are relative to this directory. `static_tier/` and `BunStaticTier*` are in `src/jsc/bindings` of the repository.

1. [Goals](#1-goals)
2. [Overview](#2-overview)
3. [The snapshot](#3-the-snapshot)
4. [Type inference](#4-type-inference)
5. [Memory management](#5-memory-management)
6. [Representation](#6-representation)
7. [Code generation](#7-code-generation)
8. [The standard library](#8-the-standard-library)
9. [Open programs and the engine](#9-open-programs-and-the-engine)
10. [Annotations and signatures](#10-annotations-and-signatures)
11. [Invariants](#11-invariants)
12. [Decisions, and what was rejected](#12-decisions-and-what-was-rejected)
13. [Weaknesses of the design](#13-weaknesses-of-the-design)

## 1. Goals

AOT (`bun compile`) removes the JIT, but its programs still start JavaScriptCore and keep their objects in its garbage-collected
heap. The static tier decides types, layouts and lifetimes during the build, as a Rust compiler does, so that a program needs neither.

| Requirement                                                                                                   | State                                                                           |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Compile unmodified JavaScript and TypeScript. Annotations may help, and need not be pleasant to write by hand | Met for a subset                                                                |
| Make machine code with the existing x64 and ARM64 back end, with no C compiler                                | Met, on Linux with glibc                                                        |
| Fall back from static code to AOT to the interpreter. `--strict` makes that a build error                     | Met, but `--strict` aborts where the need depends on the input                  |
| Fall back for one operation or function, never for the whole program                                          | Met for the main thread, but **open programs are slower than AOT**              |
| Keep static objects out of the collected heap, and wrap them when the engine needs one                        | Met with a `Proxy`. Only arrays have a cell of their own                        |
| Never abort on, or change the result of, a program that Bun runs                                              | **Not met.** The README lists the cases                                         |
| Match the first prototype: 0.59 of AOT's CPU time and 1/17 of its memory on 28 packages                       | CPU is met on the packages for development, at 0.55. **Memory is not, at 1/11** |
| Be part of `bun compile`                                                                                      | **Not started.** `cli.ts` is the only entry                                     |

### Terms

| Term           | Meaning                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| engine         | JavaScriptCore and the rest of Bun, running code that AOT compiled                                        |
| host object    | An object of the engine. Static code has a handle to it                                                   |
| class          | A set of objects that inference does not tell apart, with one layout. Not a JavaScript `class`            |
| instance       | One specialization of a function. Not an object                                                           |
| slot           | Somewhere that has one inferred type: a field of a class, its elements, a parameter, a result or a global |
| arm            | What an instruction does for one part of its operand's type                                               |
| closed         | A program in which every class has a layout of its own. Sections 3 to 8 describe those                    |
| in parts       | A program whose own code is compiled [without inference](#large-programs)                                 |
| open           | An inferred program in which some objects are dynamic (section 9)                                         |
| dynamic object | An object of the static heap that carries its keys and its prototype with it                              |
| record         | Values at fixed offsets, with no keys: the variables of a large scope, or a [proven object](#records)     |
| packed object  | A dynamic object with typed fields, by an [annotation](#annotations-in-parts) or a [guess](#packing)      |
| image          | The heap that the build left behind, and the machine code                                                 |
| prelude        | The standard library in `runtime/`, which is compiled with the program                                    |
| stand-in       | A build-time object with the member names of a host API, and next to none of its data                     |
| unit           | A function or top-level statement that was moved to the engine                                            |
| exposed, shown | Given to the engine to do anything with, or only to read during one call                                  |

## 2. Overview

The compiler is TypeScript that runs in Bun. `src/compile.ts` drives it.

```
entry
  │ bundle into one module                                       compile.ts
  ▼
Snapshot     run the initialization  ◄────────────────────┐      snapshot.ts, postpone.ts
  ▼                                                       │
Inference    types and callees, on SSA made on demand     │      infer.ts, lower.ts, ssa.ts
  ▼                                                       │
Plan         layouts, values, regions                     │      plan.ts
  ▼                                                       │
cannot be closed? ── in parts, or once more as an open one┘      engine.ts, parts/, open/
  ▼
Ownership    borrows, moves, stack allocation                    ownership.ts
  ▼
Emit         low-level IR, and the heap as bytes                 emit.ts, image.ts
  ▼
Linearize    inlining, one operation per line                    linearize.ts
  ▼
Assemble     machine code                                        `bun --static-tier --assemble`
```

The output is an ordinary Bun executable with the image appended. If anything can reach the engine,
that executable comes from `bun compile` of the bridge and the units, which starts once there is a plan, and is repeated if the bridge turns out differently. If nothing can, it comes from `bun compile` of an empty program, which leaves out the compilers and the command line. The copy of the runtime for `--check` is only kept with that flag. A Bun that was not linked for trimming is copied whole.

`build.ts` compiles both kinds ahead (`src/engines.ts`). Its bridges differ in their built-in modules and in whether they have `import.meta`, and read everything else from a string. `dist/` only has the pages that Bun lacks (`src/stored.ts`). What most programs run comes first in each (`runtime/engines.order`, which `src/train-engines.ts` writes). A build copies the smallest that will do, fills in the string, and gives the bridge the name of the entry (`static_tier/engines.h`). A program with units, workers, forks, addons, embedded files, plugins, a rare built-in module or an option of AOT still gets its own.

At run time:

1. Bun checks for an image before its C++ initializers run (`Bun__StaticTier__runBeforeInitializers`), so **the runtime must not depend on one**. With `BUN_BE_BUN` or `BUN_FEATURE_FLAG_NO_ORPHANS` set, and under AddressSanitizer, `main` does that (`src/runtime/cli/static_tier.rs` of the repository).
2. `BunStaticTier.cpp` maps the image at a fixed address and runs it on a stack of its own. The image is also in segments of the file (`src/segments.ts`), so tools keep it, and if the file cannot be opened, what the system has loaded is moved there.
3. If the program never needs the engine, the process exits there.
4. Otherwise the program is suspended and the call of step 1 **returns**. Bun starts as usual and runs `runtime/engine.js`, which takes the pending request.
5. From then on the two stacks take turns on one thread.

### Modules

A program becomes one script in one of two ways. Bun's bundler always runs first, and its script is taken unless the program's own files could tell it from Bun's loader:
by a cycle, a module on demand, an import of CommonJS, a computed name or a look at a module object, for example (`src/modules/signs.ts`). The tier's own **linker** then makes the script, with the packages in it.
A program that stays a bundle gets calls that run its CommonJS files ahead of the first ES module that could tell, or where a later graph is asked for (`src/modules/order.ts`).
Above 1 MB only the strong signs count, because the outline of parts knows the bundler's modules. A bundle above 16 MB stays, and so does one with something that only the bundler has, such as an addon, a macro or CSS.

| File                | Does                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `bundle.ts`         | Bundles again until it has nothing more to learn. What only fails when it is loaded, such as a missing optional dependency, becomes a `throw` |
| `computed.ts`       | Finds workers and the data to embed. In a bundle or a package, it gives a computed name a table of the files that it may mean                 |
| `loader.ts`         | Edits a bundle: its helpers, `let`, `const` and each file's `import.meta`. This depends on how the bundler spells its output                  |
| `sloppy.ts`         | Marks sloppy files with `"use sloppy"`, which lowering goes by, and rewrites `with`                                                           |
| `modules/`          | The linker. It transpiles each file alone, resolves the exports as the specification does, and joins the source maps                          |
| `runtime/loader.js` | What is left of loading, linking and evaluating. It is part of the program, so the snapshot runs it too                                       |

The linker is meant to cost inference nothing:

- **All ES modules share one scope**, and an import is the variable that it leads to. What the bundler has shaken out stays out, unless something turns out to use it.
- **A module whose turn is known is flat.** Its statements are the program's, so the snapshot can stop between them. So is an entry that is CommonJS.
- **Any other has its body in a function**, and its functions and simple classes outside, where the build makes them. A use that may be too early tests how far the body has come.
- **Where an imported CommonJS file requires a module, the loader takes the steps of JavaScriptCore's** (`NESTS`), with a queue for each `require`. Other programs load level by level. Except below a `require`, CommonJS files still run in the order of their imports.
- **The loader knows modules by number**, and only sees their values under a computed name. Module objects, the cache, hooks and exotic namespaces are there if the source asks for them.
  So are the paths of the build. Data of which statements only import members has no other members, unless AOT says that a computed name may find it.

**AOT decides which files a computed name brings into the executable**: the build runs `bun compile` as far as its list of inputs (`contentsByAOT`, `--aot-testing=InputsOnly`). A path that the program merely spells is not enough, since it may be that of a secret.
For a pattern in a package, for a bundle above 2 MB, and for a program that AOT refuses, the rule is the one that AOT documents: code that fits the constant parts of the name, and JSON if the name ends in `.json`.

### An example

```js
const n = process.argv.length; // Run time starts here.
class P {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}
class L {
  constructor(v, next) {
    this.v = v;
    this.next = next;
  }
}
class D {
  constructor() {
    this.peer = null;
  }
}

let l = null;
for (let i = 0; i < n; i++) l = new L(new P(i, i / 2), l);
const a = new D(),
  b = new D();
a.peer = b;
b.peer = a;
console.log(l.v.x + l.v.y, a.peer.peer === a);
```

`--explain` says, among other things:

```
value P, 12 bytes
  .x [i32] 0..536870912
  .y [f64] f64
unique L, 20 bytes
  .v [S11] P
  .next [R] null | L
traced D, 8 bytes
  gets a second owner in <top level>: `a.peer = b`
```

`P` never changes and is never compared, so it is stored inside `L`. `l` is moved into the new node, so nothing takes a second reference
to an `L`, and its owner frees it. Only `D` needs the collector.

## 3. The snapshot

Most of what makes JavaScript hard to analyze happens while modules initialize: prototypes are assembled, mixins applied and
tables built. The compiler runs that code instead of analyzing it.

The prelude and then the program run in a fresh `node:vm` realm, one top-level statement at a time. Host APIs are stand-ins, and
using one stops the run. So do calling an async function or a generator, an exception, a time limit, and about 50 MB of data. The statement that stopped has
half changed the heap, so the statements before it run again in another realm. They are `done`, and the `rest` is the program's `main`.
Later declarations of functions and simple classes are moved up into `done`.

The source is instrumented so that each closure registers its syntax node and an `eval` in its scope. That is how the compiler reads captured variables.

The resulting objects are immortal, but not immutable. A field or variable that no run-time code assigns is a constant, which is what turns
method lookups into direct calls.

A dead one would still be a root, and the first node of a linked queue would keep all later ones. So the image lists its _pieces_: storage, and the objects that are not constants anywhere.
Each time the heap has grown fourfold, or at a full collection once allocation has paid for it, a conservative search from all other roots clears the pieces that point at the heap and are not reached (`static_tier/mortal.h`).
It ends once it has reached them all, which mostly takes none of the heap. With `--check`, it runs often and clears any dead piece.
A program that spells `WeakRef` or `FinalizationRegistry`, or has an addon or `bun:ffi`, only clears a piece that starts a chain of thousands of cells, and none that a field or a variable leads to which only the build uses (`keepUnread`).

**Where the snapshot stops decides how well a program compiles.** Most classes and prototypes that are made at run time are dynamic,
and the whole of a CommonJS dependency is inside one top-level statement. Two things push the stop later:

- `--assume-env` takes each variable that is read to be unset. The executable refuses to start if one is set.
- `src/postpone.ts` rewrites the offending statement of a dependency to run when the program starts. It has to set variables only, not run under a `try`, and see nothing
  that can change later. A statement that uses those variables stops the run in turn, and is postponed too if it can be.

The realm is no sandbox. Compiling a program runs its code.

## 4. Type inference

Inference is an abstract interpretation of the whole program. It starts from "nothing runs", and types only grow until none changes.
The call graph is a result, so unreached code is never compiled. TypeScript's types are ignored, because they may be false and generated code does not check them.

### Types

A type (`src/types.ts`) is a union of:

- bits for `undefined`, `null`, each boolean, a hole, `NaN`, `-0`, integer, double, string of the image, and any string;
- a range for the integers, which is widened to fixed thresholds once it keeps growing;
- the set of strings, while they are few and known, so that a computed key is often a set of names;
- a set of classes, and the very object if there is only one.

A closed program has no "any". The worst type is a long list of classes.

### Classes

| Object                                | One class for each                                                        |
| ------------------------------------- | ------------------------------------------------------------------------- |
| `new F`                               | Prototype. For most built-ins and a `generic` constructor, also call site |
| Literal with keys                     | List of keys, as a rule                                                   |
| `{}`, array, closure                  | Place in the source, and context                                          |
| Function or prototype of the snapshot | Object                                                                    |
| Typed array                           | Kind                                                                      |

Each field has one type for the whole run. Local values are more precise: a branch narrows them through `pi` instructions.
A class also collects facts, such as `reflected`, `enumerated`, `deletes` and `attributed`. Each turns on a dynamic feature for that class only.

Constructors are tracked to find the keys that an object has before anything else can see it. Those need no check for presence, and their stores count as initialization, which
section 5 depends on.

### The fixed point

Reading a slot subscribes the instruction to it. A write that widens the slot queues its readers again. Each access or call is resolved to one arm
per class of its operand, and **the later stages read the arms instead of resolving anything again**.

An operation that needs a conversion, a run-time accessor or the engine is rewritten to call a helper of the prelude. One that cannot be compiled records an error
and has no result, so the code behind it stays unreached until the error is gone.

### Specialization

Functions of the prelude, small functions and base constructors get an instance per call site. Other functions are shared between callers, and split by the class of `this`
and, if they are variadic, by the number of arguments. Copying stops where the context is deep or an operand has many classes (`#call` in `src/infer.ts`).

Past `MAX_INSTANCES`, inference starts once more, and calls of a built-in on mixed operands then share their instances.
Past it again, past `MAX_WORK`, or once the program reaches something unsupported (`src/lookout.ts`), inference gives up and the program is compiled as an open one. An error that a wider type may lift, and any error in a program that makes a hash, first has to outlast much work. The two usual causes are a shared helper, such as a deep clone, that mixes unrelated types,
and a value from the engine (section 9).

## 5. Memory management

No reference is counted. The compiler frees what it proves an owner for, and the [collector](#tracing) takes the rest. A failed proof costs time, not correctness.
This section has the proofs of inferred programs.

| Strategy | Decided for each | In             | Condition                                                                                                                      |
| -------- | ---------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| value    | class            | `plan.ts`      | Small, never written after construction, identity never observed, and in no union except with `null`, `undefined` or a boolean |
| region   | class            | `plan.ts`      | Made inside `region()`, and not returned, thrown, or stored in anything that outlives it                                       |
| stack    | allocation       | `ownership.ts` | Not stored, captured, returned or merged with another value, here or in a callee                                               |
| unique   | class            | `emit.ts`      | No generated code takes a second reference                                                                                     |
| traced   | class            |                | The default, and all strings and dynamic objects                                                                               |

### Borrowing

Rust can borrow because it forbids changing what is aliased. JavaScript allows that, but the compiler knows every store in the program.

1. Each slot that can hold an object of an inferred class gets a bit.
2. Each instance gets the set of slots that it or its callees may overwrite.
3. A loaded value starts as a **loan**. Its `path` is the slots that it was loaded through, and its `owners` are the owned values at the start of that path.
4. Using a loan keeps its owners alive.
5. If anything may overwrite a slot on the path while the loan is live, the value becomes a second owner, and its class is traced. This repeats until every loan holds.

```js
const c = node.child; // A loan from `node`, through the slot `child`.
visit(c); // It stays a loan, unless `visit` may store to `child` of some object of that class.
```

A parameter is borrowed unless the callee stores it, in which case the caller passes ownership. An owned value is moved or dropped at its last use.
A function that only returns loans from its arguments or from globals lends its result.

The check is by slot and not by object. A linked structure that is rewired is therefore traced.

### Drops

Each unique class has a destructor, which drops what the object owns and puts its cell on a list for the next allocation. Such a program reuses the same few cells, and never has to collect.
Unique objects are in the same heap as traced ones, so **a drop may always be left out**. That is what happens to those that a traced object owns, to those in side tables, and past a fixed depth.

The collector finds the references of an inferred class in its `Outline`. A store has no barrier if its type has no reference, or if it initializes an object.

A weak collection is a Map whose keys and values a full collection treats as pairs (`static_tier/weak.h`). It overwrites the dead ones, and the Map takes those out when it is full.

### Appends

`s += x` on a local variable writes to the string itself (`src/builders.ts`). The results of appends and their phis form a web, with a hidden variable for the last string that an append made.
Any use that could keep the string clears that variable, and an append only qualifies if no other value of its web is live after it. `--without appends` leaves this out.

In parts, a JSON text of more than 128 KB that is written out at once has a margin behind it, so adding a line end does not copy it.

### Long texts

The input or the output of a program is often the largest thing in its memory, so these avoid a second copy:

- **`readFileSync` of a path reads ASCII into the string itself** (`sys_file_text`). It asks for one byte more than the size of the file, without moving the position. With any other count, it starts over in the usual way.
  In parts, a buffer is read like that too (`files.h`, `--without paths`), but only from a regular file that has blocks, since opening or reading another kind may have an effect.
- **More than 64 KB of ASCII are written from where they are** (`PlainText`), with one `writev` for a sum of a few pieces. In parts, that only holds for the console. Its other writes and its asynchronous reads still copy.
- **The stack of `text.h` becomes a mapping of its own,** which grows without a copy, and gives up its pages while a result of 512 KB or more is copied out. Getting them again is limited to 2% of the time, so a loop of such results keeps them.

## 6. Representation

### Address space

A stored reference is 32 bits, and the image needs no relocation (`static_tier/layout.h`). Only [a heap that outgrows them](#the-upper-heap) leaves the low 4 GB.

| Address       | Contents                                                            |
| ------------- | ------------------------------------------------------------------- |
| `0x2e460000`  | The runtime's large tables                                          |
| `0x30000000`  | The snapshot's heap, copied on write                                |
| `0x38000000`  | Machine code, and somewhere behind it the desk                      |
| `0x45800000`  | The cards of a program that traces                                  |
| `0x55800000`  | Allocator state, and the table of runtime functions                 |
| `0x59800000`  | The program's stack, 64 MB. Objects on it need 32-bit addresses too |
| `0x5d800000`  | The heap, 2.5 GB. About 400 MB under AddressSanitizer               |
| `0xfe000000`  | [Shared shapes](#long-strings), 32 MB                               |
| `0x100000000` | The upper heap, up to 20 GB. It is not reserved                     |

The executable and its embedded files have to end below these. They are reserved before any initializer runs, since the heap of libc may start among them.
Under AddressSanitizer all of them lie between `0x4f000000` and 2 GB, and there is no upper heap. On ARM64, a call that cannot reach its callee goes through a jump in the middle (`src/parts/island.ts`).

The heap has pages of 8 KB, each with cells of one size. Anything above 8 KB takes whole pages.
Those of the system may have up to 64 KB, as on some kernels for ARM64, and one is only given back if all of it is free. A huge page then has 32 or 512 MB, so the open end of the heap gets those from 240 MB on, or never.

### The upper heap

A heap that has no room left below 4 GB goes on above, in steps (`upper.h`). A step moves nothing, and no object changes its size.
A register, a `P` and a `V` always have the address. Only words of 32 bits in memory have other forms, which no lower address has (`references.h`):

| Word                          | Below 4 GB  | Above                                                                                                                         |
| ----------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------- |
| A cell or a key (`R`, `Key`)  | The address | Bit 1 is set, and it counts steps of 16 bytes. Strings and storage are at multiples of 32, which leaves odd keys for integers |
| The slots of an object        | The address | Like a cell. Those within the object are odd, and count from the word itself                                                  |
| The data of a string or array | The address | The high bits, which make a number below all that is mapped. The header has the other 14                                      |

- **An access is a _site_:** an ordinary load or store that a jump fits into. The first step makes each a jump to a stub that knows all forms (`sites.h`). Nothing else changes, so frames stay valid. Comparing, hashing and copying take only the word.
- **Generated code** has one operation for each access (`src/words.ts`), so the optimizer treats it like any load. `lowering.h` makes it a site. With a back end that has none, it gets a test instead.
- **The runtime** has sites in inline assembly. For a word that may be in a register, that is an instruction that does nothing, or a move on ARM64. There a branch goes only 128 MB, so its stubs lie in front of the executable. A position-independent build, and a debug build for ARM64, test a bit instead.
- **The stubs of generated code** follow it. Where that leaves them without room or out of reach, those for its first part come in front of it, at the end of the room for symbols. If that is not enough, equal sites on ARM64 call one routine.
- **No code is ever writable.** A copy of its pages is patched, made executable and moved over them with `mremap`. Where `mprotect` may not do that, the copy is a `memfd`, or without a free descriptor a System V segment. If none is allowed, the step is refused.
- **Conservative scans** try each reading of a word (`each_upper_reading`). Many ordinary numbers have one, so small cells keep away from the pages that those point at (`is_shunned`), below 4 GB too.
- **From the first step on,** there are no tours, and no new shelving or compression. So garbage alone does not start it (`plan_room`). In parts, cells then only move once two thirds of the used pages are holes (`upper_moving.h`).
- **A step that the system refuses,** as under `ulimit -v`, makes it [a full heap](#a-full-heap).

### Under a limit

A process usually reserves all of its addresses at once, and makes the whole heap writable. `ulimit -v`, `ulimit -d` and `vm.overcommit_memory=2` count that, so with any of them, or if the reservation fails, it is _lean_ (`lean.h`). The addresses and the code are the same.

- Nothing is reserved. The kernel hands out these addresses last, and one page keeps `brk` away from them. No mapping replaces another.
- The heap is mapped up to `state.heap_end`. It grows by a sixteenth, and the collector's tables with it (`growth.h`). Its gap is at most 1/32 of what is left.
- Collections are planned for `last_heap_end()`, which comes from the limits and `/proc`. It leaves room for the mark stack and a little for the rest of the process. Moves and tours only happen while there is room for their tables.
- The stack, the cards and the state are mapped as stacks, which are not data. Where addresses are short, the kernel extends them as they are touched.
- Free pieces of 2 MB become _vacant_ once they are much of what is left, or when anything else needs the room: the engine as it starts, a long text, or a cell that fits no hole. They are such stacks too, so they can still be read, and the kernel puts nothing else there. Where it does not extend stacks, the heap keeps them.
- The space for [bytes outside](#bytes-outside) never shrinks, so it only gets the addresses that the lower heap has no use for.
- A long array or text that cannot double grows by less. If the stack of texts cannot grow, the text is too long. In parts, so is a list that cannot take one more element.
- The allocator, glibc and the engine take less ahead of time.

The process that evaluates declarations for a build is never lean.

### Mitigations

These make a bug of memory a little harder to use, and cost a few system calls (`static_tier/chance.h`). They are no substitute for ASLR.

- The top of the stack is lower by up to 4 MB (18 bits), and the heap starts behind a gap of up to 512 MB.
  That is made of huge pages, less up to 63 of the heap's own, so that time and memory do not depend on it. It has 14 bits (8 behind a large prebuilt heap), but what counts against input is its width: a guess hits 1 run in 512 for each MB that the input and its copies take.
  A store to either gap faults. A load must not, since [hoisted loads](#7-code-generation) may go anywhere in the stack or the heap. A heap that has passed half of its addresses takes its gap back, but only cells that fit into it can use it.
- The runtime's buffers for text, JSON, paths and reads from pipes are on the _desk_, at any page that the code has left. Put new ones there (`Desk` in `layout.h`).
- The executable binds its imports as it starts (`bindAtOnce`), and then makes the GOT and the rest of Bun's `src/relocated.lds` read-only.
- The table of runtime functions is read-only. No page is both writable and executable, and as in AOT, `PR_SET_MDWE` keeps it so from the start (Linux 6.7; children do not inherit it).
- **Still fixed:** the code, the snapshot, the prebuilt heap, the cards and the allocator's state. All but the code are writable, and hold addresses of code or of the heap.
  So one read at a chosen address reveals the rest, and so much data that it spans the gap needs no address. Nor does what a program writes to a buffer from the build.
  Bun's own code and variables are fixed too, and in reach of a 32-bit reference. So the code is not put at a random base.
- Hashes are in the image, and so have no seed. After 64 neighbors, a search in an index goes on in steps that depend on the key and a secret of the process (`Probe` in `object.h`).
  So keys that were chosen to collide cost a constant factor. That covers properties, and `Map` and `Set` in parts. An index from the build gets it once it has grown.
  With inference, a `Map` or a `Set` has chains, and hashes its strings, numbers and BigInts with the secret once a chain has 32 entries.
  Its numbers have no such defense. They are hashed by one multiplication, whose factor spreads consecutive integers but not every stride (`hash_bits` and `hashOfBits`, which have to agree).
  If it is dynamic, the usual lookups and steps are in C++ (`chained_tables.h`), which relies on the order of its slots and leaves the rest to the prelude.

### Values

Each value gets the narrowest representation of its type.

| In a register    | Stored                    | Holds                                                                    |
| ---------------- | ------------------------- | ------------------------------------------------------------------------ |
| `B`              | 1 byte                    | A boolean                                                                |
| `i64`            | `i32` if the range allows | An integer                                                               |
| `f64`            | `f64`                     | A double                                                                 |
| `N`              | `N32` if the range allows | An integer, or a special value such as `undefined` or `NaN`              |
| `P`              | `R`, 4 bytes              | A pointer, or 0 to 4 for `undefined`, `null`, `false`, `true` and a hole |
| `V`              | 8 bytes                   | Anything: a `P`, or the bits of a double plus 2^36                       |
| `S<id>`, `O<id>` | In place                  | A value class, and its optional form                                     |

A field that always has the same value takes no space. `V` has no tag for integers, so an integer among doubles or references is converted on each access.

### Objects

```
header    [immortal:1][struct:14][flag:1][tag:16]              32 bits
object    header │ attributes? │ side table? │ fields
array     header │ length │ data │ capacity, flags │ as an object from here
string    header │ length │ data │ hash, flags     │ characters, or the owner of a view
```

The tag is the class. Dispatch is a switch on it. Only parts use the bits above it: for the struct of a packed object, and to mark one without a `Body` or a string of the region.

- **Dynamic properties** are in a side table in insertion order. Every name that the program mentions is interned in the image and compares by address. Classes that are
  enumerated or accessed by computed key have a `Description` for `static_tier/object.h`.
- **Arrays** have one representation of elements per class. Keys that are no index go to the side table. So do elements far past the end, in a class that gets a store under something other than a counter.
  They come back when there are enough of them, or for a built-in whose result is as long anyway. The others say `"use sparse"`. Gaps of up to 2^17 elements are filled with holes, until the program has made two million that way. A `length` above 2^25, or a long one in a large heap, leaves the array sparse until one element in 512 is there.
- **Symbols** are behind the image. When there are many, a conservative scan of the heap, the image and the stack finds those that can be used again (`static_tier/symbols.h`). A shared shape would keep one for good, so all but the first few thousand get none for their first eight objects. One that a ninth asks for doubles that allowance. When that room is full, new ones are cells of the heap that never move. The same scan finds those for reuse, and they get no shared shape and no cache. The bridge forgets a symbol that the scan does not find, and a weak entry goes if only such entries lead to its symbol (`drop_symbol_entries`).
  So C++ must not hold the only reference to one.
- **Strings** are in Latin-1 or UTF-16, and flat unless they are ropes. A long slice is a view. A string that keeps growing is a view of a buffer with room at its ends. `a + b + c` is one operation. One that can keep growing checks the length (`measuredOperands`). `s[i]` is never allocated, and compares by address.
- **Ropes** (`ropes.h`, `--without ropes`) are the sums of more than 8 KB that cannot be written in place, for example since a dead sum has taken the room. Reading one makes it a view, along with the earlier states that it was built from, and grows their buffer as the sums would have. That never collects, so it can happen anywhere. The first few short reads do without it, as does taking back the last characters. A sum flattens its operand by chance, which bounds the nodes and gets a growing string back into a buffer. A rope has a null address of characters: the runtime reads strings with `CHARS`, `--check` ends a program in which `DATA` meets a rope, and `parts/audit.ts` wants a test of it in generated code. `join` makes none, since that keeps pieces which would have died young. A long source finds the pattern that a profile has for it while it stays a rope (`re_recorded`).
- **A long result of `JSON.stringify`** is a rope too, in parts (`drafts.h`): the text without its long strings, and a list of those. It is measured at once. `Buffer.from`, `byteLength`, hashes and `toWellFormed` take a rope as it is, as do a few short slices and searches near its end, so the body of a request only ever exists as its bytes. If `fetch` deflates it, that goes piece by piece, on the main thread for up to 256 KB in each turn. After one has been read, the next few of its size are written out at once.
- **Closures** are objects whose fields are copies of their variables. A variable that may change after its capture is in a shared cell.
- **Generators and async functions** become a closure whose fields are the values that live across a suspension. An async function that never awaits is an ordinary one.
  An `await` in a loop does not suspend if its value is ready, a job has resumed the function, and no other job waits (`goesOn` in `runtime/loop.js`).
  A call that such an `await` makes takes the callee's second entry (`awaitedEntries`), and so do the calls that the callee awaits. It borrows the job, makes its frame and promise only if it has to wait, and otherwise returns the value. `for await` lends its job to a generator.
  A stack trace, `enterWith` or `withScope` could tell, so there is no borrowing in a program that spells one of those two, or that is open and spells `.stack`. Parts always support both, and have [futures](#futures) instead.

## 7. Code generation

`src/emit.ts` turns SSA, arms and loans into the trees of `src/lir.ts`. `src/linearize.ts` inlines and splits stack slots, since the back end does neither, and prints text.
`compileStaticCode` in WebKit's `aot/image/AOTStaticCode.cpp` hands that to AOT's back end, `aot/machine`, and links the result for the fixed address.
It knows nothing of JavaScript, and uses neither B3 nor AOT's own IR. The back end expects optimized SSA, so `AOTStaticFunction.cpp` places the phis and simplifies the branches first.
Loads are reused along the dominator tree, but the back end hoists nothing out of a loop. `t_followsCConvention` frees the registers that AOT pins.

Functions use the C calling convention. They call the C++ runtime through a table that is filled at startup. The compiler learns that table, with signatures and effects, from
`bun --static-tier --describe`, so **it only works under the Bun that it compiles for**.

- **Exceptions** set a global flag and return. Only calls that can throw, below some handler, test the flag. Elsewhere a throw goes straight to the report of an uncaught error.
  Only [code in parts](#large-programs) has unwind tables.
- **The message of an error** is put together when it is thrown (`static_tier/wording.h`). Code only has its form, and the source that it quotes is found by return address (`src/wording.ts`).
  The build asks the real built-in how it refuses a receiver.
- **Stack overflow** is checked at one call on each cycle of the call graph. The program's own checks fail 1 MB before those of the library (`LIBRARY_STACK`), so that a call of that from a full stack is not left half done.
- **A tail call** is an ordinary one until 8 MB of stack are in use. From then on, one on a ring of tail calls returns to a loop that makes it (`src/tails.ts`). In parts, the runtime's functions for calls enter that loop from the check of the stack that they make anyway, and find tail calls in the table of frames (`src/parts/tails.ts`). Only a direct call that may close a ring has a test of its own, which takes the place of the check of the stack. In a sealed program, an object that may go round a ring is only in a frame above that depth, and on the heap below it. The loop releases the region to the collector. A call that may find an object of its frame inside of another is no tail call. The functions of a ring that never returns are inferred to return `undefined`, so that they can get back to the loop.
- **Integers that could not be proven** are guessed in loops (`src/integers.ts`). The function is emitted twice, and a failed guess jumps to the same point of the general copy. An element that an innermost loop computes with is guessed to exist. Operands of arithmetic that may be anything, such as dynamic values or parts of JSON, are guessed in the same way to be numbers.
- **What does not change in an innermost loop is hoisted** in closed and open programs (`src/hoisting.ts`, `--without hoisting`). The usual paths are copied into a _track_, and a _ramp_ in front of it computes what is the same in each round, tests included. A rare path or a failed test leads to the original loop.
  The loop may never get to a load that the ramp makes, whose address may then be anything. So the ramp checks that it can be read, and the value is only used where the load was. There is no hoisting under ASan.
- **A tail call of the function itself is a jump** in parts, if the function is not cold and has nothing in its frame that the next round would overwrite (`canStartAgain` in `src/parts/tails.ts`). It checks that the callee is the same closure. With [held variables](#held-variables), it only jumps once the stack is deep.
- **A literal of constants** that is only looked into is made once, during the build (`src/tables.ts`).
- **Regular expressions** are compiled to instructions by `runtime/regexp.js`. Those that the build knows become machine code (`src/patterns.ts`), once for Latin-1 and once for UTF-16, which a pattern made at run time with the same instructions uses too. `static_tier/text.h` interprets the rest. Both skip the starts that lead into a first repetition that has failed, and machine code keeps the last failed stretch of a few more. Neither remembers anything else, so a search has a budget of about half a millisecond, plus up to a microsecond for each character of the text. Rounds of groups, returns to one of many choices, and runs that may be read again spend it, over all attempts. So does a stack that is larger than Yarr's would be. Then Yarr finishes the search (`re_hand_over`), so the tier never gives up where the engine finds a match. It is asked to keep a table of failures from the start. Much earlier, it is asked where the texts of every match leave room for one, and the search skips to there. The budget grows with the whole text because Yarr's table does, and only the early part is left for the later matches in a text that has used it up. The interpreter is no faster than Yarr, so it gets less, and hardly anything at the start for the few patterns that Yarr keeps compiled since they were handed over. Where Yarr counts turns, it is asked for a quick answer first, and the interpreter gets a whole budget if there is none. Machine code gets further budgets while it advances, if the text is too long for Yarr's table.
  A search that goes on for long skips to a text that every match has (`re_require`).
  If every match ends with the text and has no letter, it skips to the few characters at the end that a match can have (`tail`), so `/\s+$/` does not read the rest.
  In machine code, a loop of alternatives skips the characters that only lead around it (`idle`), which still count as rounds. A lookaround without choices needs no entry on the stack.
  A pattern that keeps the program busy may get an [automaton](#automata) at run time.
- **The prelude's `replace`** writes to the runtime's buffer for text from its second match on, as `join` and `JSON.stringify` do. A replacer may use that buffer too, behind what is there. Long pieces, and each 4 K characters of short ones, are added up instead. So it is with `decodeURI`.
- **JSON** is walked by the prelude, which knows the layouts. `static_tier/json_tokens.h` reads and writes its tokens. The position is in the registers of the patterns, so no code of the program may run while a text is read.

The runtime is in Bun twice, the second time for `--check`. That copy does not reuse what is dropped, and tests the [rules of the collector](#tracing).

### Automata

Backtracking reads a character once for each way through the pattern. A busy pattern gets help at run time, whether it is machine code, instructions or Yarr's (`static_tier/races.h`, `--without automata`). That is all tables, so the build is the same, and no memory becomes executable.

- **An automaton reads each character once** (`automata.h`). A state lists the ways in the order in which backtracking would try them, so it finds the same match. A move is only worked out when a text needs it. It says which earlier way each way comes from, and the captures are found by following those back from the match.
- **Lookarounds have states of their own.** Up to three lookaheads go along with the search. For any other, it stops and runs the body.
- **Backtracking does the rest,** from the first start that the automaton has not ruled out. That is the case once the first way gets to a backreference or passes a lookaround that captures, when a match may have gone beyond a high limit such as `{0,61}`, which the automaton does not count, and when there is no room or credit for a new move.
- **Clues spare most searches of a list of rules** (`clues.h`), such as routes, globs or the kinds of browsers. They are a few words, one of which each match has. The pairs of characters in a short text are noted once, and rule out each pattern whose words are not there.
- **The clock decides,** since backtracking is faster at most patterns and nothing in the source tells at which. One search in 64 to 4,096 is timed. Once a pattern might have saved about 0.2 ms, or more for a large one, it gets an automaton on trial. That races against backtracking on the same texts, at first and once in a while, and is dropped when it loses. Each loss puts off the next trial four times as long. Clues are dropped when they fail to rule out a third of the searches.
- **They are bounded.** New moves, and their memory, get a quarter of the time that backtracking would take. All automata share 2 MB, and one has 512 KB at most. A rest drops them all.

The result does not depend on the clock, with one exception: an automaton finds the match where Yarr would give up. With `--check`, each pattern gets both right away, backtracking makes each search as well, and a difference ends the program. `BUN_STATIC_STATS=patterns` counts them.

### Stack traces

An error keeps the return addresses that the frame pointers lead to. A table, which is mapped apart, is only read when the trace is looked at (`src/frames.ts`, `static_tier/frames.h`).
It has the inlined frames of each call, and what each is doing, so that those the engine would not have, such as tail calls and the inside of built-ins, are left out then.

- **Positions** follow JavaScriptCore (`src/places.ts`). No stage that edits the bundle keeps a source map: `src/origins.ts` compares the final text with the bundler's, and uses that one's map. It also undoes the bundler's renaming.
- **Jobs** in parts run from a loop in `steps.h`, which also follows plain promises and gathers them for `Promise.all` and `race`. A `yield` goes on at once if its job would be the next.
- **Async frames** in parts are found by following the running job's promise to the frames that await it. Elsewhere those have no known layout, so an open program that spells `.stack` links a small record to each promise.
- **`processTicksAndRejections`** is in a trace in parts when Bun would be in that function: from the first tick of a turn until no tick or job is left (`isDraining`). A report leaves it out.
  If the engine has to finish such a turn, an empty tick makes it enter the real one (`leaveTicks`). Other programs never show that frame.
- **A shortcut that calls back**, such as `map` in parts, has an instruction that does nothing behind that call. The walk of the stack finds the frame's key in it.
- **An evaluated function** notes its instruction in a list of its own, which is merged with the return addresses. The trace then keeps that function (`static_tier/evaluator_source.h`).
- **An error of the engine** gets the return addresses when it crosses the bridge. When Bun formats its stack, they replace the bridge's frames, and Bun prints errors from that text.
  A static error gets the engine's frames that led to the latest request, in parts and in an open program that spells `.stack`.
- **An error of the build** has its text mended. If the program takes traces apart, reading one ends the snapshot.

## 8. The standard library

Built-ins are JavaScript, so they are inferred, specialized and borrow-checked with the program. Each `new Map` gets its own key and value types, like a Rust generic.

| File                                                               | Has                                                                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `runtime/prelude.js`, `library.js`, `regexp.js`                    | The language's built-ins, and the core of `process` and `console`                                  |
| `runtime/bigint.js`, `collections.js`                              | BigInt, iterator helpers, and the newer methods of `Map` and `Set`                                 |
| `runtime/node.js`                                                  | The common parts of `Buffer`, `node:path` and `EventEmitter`                                       |
| `runtime/loop.js`                                                  | Promise jobs, `process.nextTick` and timers                                                        |
| `runtime/process.js`, `files.js`, `crypto.js`, `text.js`, `url.js` | The common parts of `process`, `console`, `node:fs`, hashes, decoders, collation and `URL`         |
| `runtime/host.js`                                                  | The static half of the bridge, symbols and `Date`                                                  |
| `runtime/spelled/`                                                 | Rarer built-ins and host APIs. A program gets a file if its source matches the pattern at the top  |
| `runtime/open/`                                                    | What an open program has instead or besides. A declaration there replaces the one of the same name |
| `runtime/engine.js`, `protocol.js`                                 | The engine's half, and what the two share                                                          |

`__native(real, ours)` leaves the real built-in in place during the build, and compiles `ours` for run time. The top of `prelude.js` explains the notation.

Work on many elements at once, such as the default sort and conversions between typed arrays, is in `static_tier/elements.h`.

A branch of the prelude that the types rule out costs nothing. **One that they do not rule out affects the program's types even if it never runs.**
`SPELLINGS` in `src/snapshot.ts` switches some rare features off unless the source text mentions them. That is a heuristic, and a computed name defeats it.

A closed program's built-ins skip the steps that only an unusual object can see, such as a pattern with its own `exec`. `src/unusual.ts` keeps a program with such an object from being closed,
and `patterns.js`, `iterators.js`, `proxies.js` and `json.js` of `runtime/open` follow the specification. In parts, the first change to `RegExp.prototype` turns the shortcuts for patterns off.

### Host APIs

A static host API takes the usual arguments, and passes the rest to the engine, which also words most errors. It is made in one of four ways:

| Way                                                                               | Used for                                                                                        | Why                                                                                  |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Prelude code over `static_tier/system.h`                                          | `URL`, collation, graphemes, hashes, files                                                      | Bun's parser, ICU and BoringSSL work without the engine, so the results are the same |
| Prelude code over `static_tier/natives`, through `callNative`                     | `Intl`, `node:zlib`, more of `node:fs` and `node:os`                                            | The system library has them already. Arguments and results are copies                |
| Prelude code alone                                                                | Timers, `EventTarget`, `AbortController`, `structuredClone`                                     | Bun's versions are made of the engine's objects                                      |
| Bun's own source in `src/js`, which `src/library.ts` puts in front of the program | `node:stream`, `node:url`, `node:querystring`, and `node:zlib` if the source uses its internals | Packages depend on their internals                                                   |

The last way, `EventTarget`, `AbortController`, `structuredClone` and `util.promisify` need dynamic objects. All but `node:url` and `node:querystring` keep a program from being closed.

The engine keeps its own streams, for files and sockets. The two sets of classes are **twins**: one crosses the bridge as the other, and their private symbols are paired,
so each side's code works on the other's streams. A change to a compiled class is repeated on its twin, as one to a host API is on the real one. Those made during the build are found by comparison, and wait for the engine to start. With `--without modules`, the program uses the engine's streams.

## 9. Open programs and the engine

No build ends in plain `bun compile`. What cannot be decided during the build goes to the first of these that can do it:

| Tier        | What                                                                              | How                                                                          |
| ----------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Static      | Classes that inference can describe                                               | Fixed layouts and direct calls                                               |
| Static      | All other objects                                                                 | Shapes and inline caches, in the same heap and the same machine code         |
| AOT         | A host API, or a built-in that the prelude lacks                                  | One request to the engine                                                    |
| AOT         | A function that an `aot` rule names, or that has one of the few unsupported forms | A unit                                                                       |
| AOT         | A worker thread                                                                   | The engine runs its modules, since static code has one thread                |
| AOT         | Another module that `fork()` starts                                               | The image has one entry, so that process never maps it (`forks.ts`)          |
| Interpreter | `eval` and `new Function`                                                         | [An evaluator over static objects](#code-from-strings), or else the engine's |

The second row is why the fallback could go. Moving hard code to the engine does not scale: its objects cross the bridge at a tenth of a microsecond or more
for each access, and they make more code hard. A dynamic object costs a few nanoseconds, and the engine does not start.

The compiler tries a closed program first, because closed inference keeps long lists of classes apart and gives the fastest code. `obstacles` in `src/engine.ts` says when that
will not do. A program that is large or [needs the system library](#small-programs) is then compiled [in parts](#large-programs). Only its prelude is open, so what this section says of the objects and the built-ins of an open program holds for it too.

Any other is open as a whole. So is one for which a flag asks, or that needs inference for an `aot` rule or the contract of `noHeap`. That attempt uses the subclasses in `src/open`, and shares everything else. If the snapshot has something that the image cannot hold, such as a changed built-in,
a third attempt runs all of the initialization at run time. An error after that fails the build.

### Escaping

There are 17 dynamic classes: object, function, array, arguments, two for handles, and the typed arrays. So "any value" is a short type like the others, and the later stages need no new kind of type.

Other classes start out as in a closed program. One **escapes**, and is replaced with a dynamic class everywhere, when:

- an instruction has no arm for it, such as `Object.setPrototypeOf` or a key that is not known;
- it meets a dynamic class in a type, which includes being stored in a dynamic object, passed to a dynamic function, thrown or sent to the engine;
- more than `MAX_CLASSES` classes meet in a type;
- its prototype escapes, or a class that holds it in a visible property.

Types are therefore bounded and a class escapes once, so inference ends without giving up. `--explain` says what escaped and why. Past `FINE_WORK` or `FINE_SOURCE` inference turns **coarse**: the program's
literals and closures start out dynamic, nothing is copied for a call site, and fast paths outside short loops are calls.

Most of the prelude is only linked in case a computed key or the engine asks for it. `src/open/heat.ts` guesses which, and that code is compact too and placed last.

Internal slots, private names and captured variables keep their inferred types inside dynamic objects, since no computed key can reach them. A promise or a generator starts as a copy of one of the prelude's `MODELS`, so a test of its shape finds its slots without a cache.
A scope with many captured variables has them in shared records, so that its closures stay small. One surviving closure keeps a whole record. Copying up to 160 variables avoids that, but made some closures 25 times as slow to make.
A private field is a hidden key that is never inherited, and a private method is a constant behind a brand (`PrivateName` in `src/scope.ts`).
Evaluations of one class differ in their keys if the build made them or the class is derived, and otherwise in the value of the brand.

A list has the target of each `WeakRef`. Between jobs, `dyn_drop_unheld` finds the targets that nothing else leads to (`runtime/open/weak.js`).
The system library puts a weak table of its collector in the place of that list.

A variable that is used as only a string or a number would be gets a copy of the statements behind it for that case (`src/open/guess.ts`).

### Dynamic objects

```
object    header │ shape │ prototype │ slots │ room │ slots in place
function  header │ shape │ prototype │ slots │ room │ info │ captures
array     header │ length │ data │ capacity │ shape │ prototype │ slots │ room
```

They are traced. `static_tier/dynamic.h` has the common operations, and calls `HOOKS` of `runtime/open/objects.js` for proxies, handles and refusals.

- **A shape** is a list of keys and attributes. It does not include the prototype, so classes that are made at run time make no new shapes. Dictionaries and prototypes have one of their own. A shape shares its list with its first successor, and a spread of many keys makes no shapes for the steps between.
- **A cache** is data, not code: a shape, a prototype and where the value is. Behind each site's one entry is a global table. Changing the keys of a prototype clears the caches of those keys only. Generated code reads both (`src/open/caches.ts`).
- **A function** has an entry that takes a callee, `this`, a count, the arguments and `new.target`. The entry calls an ordinary instance, which callers that know their callee call directly.
- **A guess** of `src/open/flow.ts` names the functions, getters and kinds of typed arrays that seem to reach an instruction. The code tests for those, and inlines a small callee or the access. Nothing depends on a guess being right.
- **An array is regular** if its storage says everything about it, which is all that the fast paths handle. One flag of its shape says that it is sparse, has elements with attributes, may inherit some,
  or has a `constructor`, an iterator or a `length` of its own. `runtime/open/arrays.js` then follows the specification. The prototypes above regular arrays are guarded: an element there, or a change to a member in `GUARDS`,
  makes **all** arrays irregular for the rest of the run. Where inference sees that coming, the program's arrays escape. In the prelude, `length` is that of the storage, and `lengthOfAny` is the property.
  A `delete` near the end of a long array that has hardly any elements left makes it sparse (`is_thin`).
- **A read** is a loan until any code runs. What a getter returned is parked in the runtime for that long.
- **A member of a built-in** is a constant, unless inference sees something that may change it. If it misses a change, that change throws a `TypeError` at run time. Besides the types, it goes by what the abandoned snapshot has changed, and by how polyfills spell their way to a built-in (`src/open/roads.ts`). The prelude goes on with the originals, except under `"use visible"`.

### Keys on the heap

A key that the program does not mention is a string of the heap, and compares by its text. No cache has one. A shape says whether it has any, so that a lookup passes most prototypes without a search (`static_tier/heap_keys.h`).

- **In a program in parts, objects share shapes with such keys,** as the rows of a table or the records of a JSON file should. So do those of an open program while its heap fills up. A shared shape has a **lasting key**: the one permanent copy of that text.
- **A step has to be earned,** since anyone may have chosen the keys and a shared shape is never freed. An object gets a shape of its own until the same step has been asked for 32 times. That number doubles with every 16 KB of such shapes and keys, so they stay below half a megabyte, and a step that is really frequent still gets its shape after any flood. A heap that fills up may spend a 256th of its size on them besides, up to 2 MB.
- **A name that is put together from constants** is replaced by a string of the image, if its variables are what the compiler expects (`src/parts/names.ts`).
- **An object that loses a key** keeps a shared shape. A private name that no code has takes the place, since the slots of parts must not move. That step is earned in the same way, and so are those that follow it once they have taken 2 MB.
- **A `for...in` over inherited keys** borrows a list that is kept by shape and prototype, until one of the prototypes changes (`static_tier/for_in.h`).
- **A `Map` or `Set` of a few entries** has no index, and hashes nothing. It has six bits of each string, taken from its length and three characters, and only compares those that match.

### Code from strings

Such code mostly works on the program's objects, so in the engine it would make a request for each access. It goes to the first of these that can take it:

| Text                                                                 | Becomes                                                                            | In                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------- |
| What `Function` is given during the build                            | Part of the source. The initialization runs again, and the program can stay closed | `src/made.ts`                                  |
| Nearly all of the language                                           | Instructions for an interpreter whose values are dynamic objects                   | `runtime/evaluator`, `static_tier/evaluator.h` |
| Whatever may be invalid, and what the evaluator gives up on (`need`) | A request. So the engine words every syntax error                                  |                                                |

It gives up on a direct `eval`, `import()`, `using`, an escape in a name, old octal and HTML syntax, a `var` that would outlive the text, a sloppy `arguments` that might be changed, and names that are declared in doubtful ways. That leaves one file of npm in 400. It also leaves a large text with many functions, one that spells what the program's built-ins lack, and one that looks like a script of its own (`texts.js`).

- **A text is compiled as a whole, before any of it runs.** `parser.js` makes a tree, `scopes.js` resolves its names, and each function becomes a _unit_: an array with its instructions and constants. The instructions are words of 16 bits for a register machine, and are trusted. Handlers and the quotes for errors are in tables behind them.
- **A variable is a register,** unless an inner function uses it or it may be read before its declaration. Then it is in the _record_ of its scope, an array in which a hole is not initialized.
- **All but the simplest operations call the prelude** (`support.js`), as compiled code does. A coroutine copies its registers into a frame like that of a compiled one, so generators, promises and contexts need no second implementation.
- **A name that the program does not spell** is in no memo, and makes a dictionary of each object that gets it. An instruction with such a name remembers where it has last found that.
- **The tree must not become dynamic,** which halves the speed of the compiler and doubles its size. That happens if a node meets any value of the program, as in an array that a nested pattern takes apart.

The evaluator is only linked if the source seems to evaluate something (`evaluates` in `src/library.ts`), or in parts, to get hold of a constructor of functions (`mayEvaluate`). A direct `eval` gets accessors for the variables around it (`src/open/eval.ts`). At the top level, that is only those that a file with such a call spells, since a setter makes a variable assigned.
With `--disallow-code-generation-from-strings`, all text goes to the engine, which refuses it.

The build looks for WebAssembly modules in the program's literals, its assets and the files that it names (`src/webassembly`), and has AOT compile them.
With the system library, that code runs without the engine (`webassembly.h`, `runtime/open/webassembly.js`), for bytes that are exactly those of such a module:

- An instance or a table is a block with JSC's layout, from the offsets in its headers. The code calls out through pointers in that block, which lead to our operations.
- The code does not check addresses. A memory reserves 8 GB, and a fault there is a trap. Its pages are mapped a second time, in the heap, for its buffer.
  Those buffers may take 1 GB of the heap's addresses. The engine makes further ones.
- The collector does not count these pages. Before a new memory, table or instance, it runs if the process has had enough page faults. The engine's runs too if much has survived.
- `describe.ts` lists the types and instructions that are supported. The engine gets other modules, and imports that do not match.
  Its version of a memory has the same addresses, so it never moves. Its version of a table or a global has the contents from then on, and ours follows it.
- Pages that are mapped twice have to be shared ones. Those count twice in RSS, and reading one allocates it. So the engine makes a `new Memory` if the build has found no module,
  or one that only the engine can run, unless one of ours imports a memory.

Without the system library, a module whose bytes are in the source is compiled with the program if it imports nothing, only computes with integers and does not grow its memory itself (`src/wasm.ts`). Each access to memory is checked.

### Large programs

Inference needs the whole program in one thread's memory. And in an application with dynamic objects, it finds few types that make up for the lack of the system library, and of a profile. So a program that cannot be closed, and has more than 1.5 MB or a use for that library, is compiled **in parts** (`src/parts`, `static_tier/parts.h`).
Only the prelude goes through inference. Unless the program is sealed, its own objects are all dynamic, and none of its code runs during the build.

| Step    | What it does                                                                                              | Where                                         |
| ------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Outline | Workers scan (`scan.ts`) for what each top-level variable is: a constant, a function, lazy, or a variable | `outline.ts`                                  |
| Lower   | Workers take about 128 KB of statements each, and make text in which a `Link` stands for each address     | `worker.ts`, `lower.ts`, `flow.ts`, `emit.ts` |
| Link    | The links get addresses in the prelude's image, the workers assemble, and the code is laid out            | `link.ts`, `assemble.ts`                      |

- **No build uses what the build of another program has left.** `skim.ts` cuts the text without parsing it. The prelude is made meanwhile from the words of the text, and again if the parts turn out to need more.
- **The prelude is linked from a stock** (`src/parts/stock`), which `build.ts` has compiled with every word spelled and every member of the system library supplied. The linker takes the procedures and built-ins that the program reaches, by the same rules as inference, and fills in what the code reads of the program: `__mentions` and the tables of `tables.ts`.
  A stock records what its compiler has taken for granted of the text. A program that differs gets a prelude of its own, from another process, which takes seconds. So does a build without the system library, and one with `--check`, `--record` or `--profile`. Without `dist/`, or with a variable such as `BUN_STATIC_VERIFY`, a build first compiles the one stock that it needs.
- **Each function is lowered once, and any thread emits it.** To save memory, between the phases (`phases.ts`) it only exists as shared words: `ir.ts` has what analyses read, and `shelf.ts` the rest.
- **The solver and the planner have one thread each, so the others work ahead.** With a profile, functions that have never run are emitted without facts, and linked once the solver has said what to [remove](#removal). Those that have hardly run do not wait for plans. Drafts of the others tell the linker what data they need. If the real ones need more of the prelude, the build starts again `--without overlap`. No proof may rely on how another function is emitted.
- **The compiler is itself compiled by AOT** (`bootstrap.ts`), since with a JIT each thread warms up alone. It therefore finds its files and Bun through `home.ts`, never through `import.meta`. The command replaces itself with the copy in `dist/`. That only interprets the program's top-level code and runs no macro, so it turns back into plain Bun for a macro, or if that code takes long. Without `dist/`, or with settings for Bun, plain Bun bundles and infers, and hands a program in parts over in a `Bundled`.
- **`build.ts` does once what depends on no program** (`dist.ts`). The name of its directory is a hash of Bun's build ID and of every file that the compiler is made of or reads, which each build takes anew. Whatever is there also has to work without it.
  The prelude mirrors its host, which is then the same as the engine: it has no `ShadowRealm`, and two classes of `node:crypto` have no number in their names.
- **A saved profile** knows a place by its declaration and the text of its line (`chunks.ts`, `anchors.ts`). Everything that it says is tested at run time.
- **Exceptions unwind by tables**, since such a frame has nothing to release. The unwinder stops at a handler or at inferred code, which tests the flag as before.
  The same notes give the names of functions and the text in error messages. They are mapped apart, with the source.
  The source is compressed in blocks of 4 KB (`src/source.ts`). A block is expanded as far as it is read, and a cache of about 300 KB keeps the excerpts (`static_tier/source.h`). The latest one stays even if it does not fit, and the room for it until the next rest.
- **A call** passes the callee, `this` and four arguments in registers. `FunctionInfo` has the entry for that, and a shared `FunctionKind` has the one for inferred code.
- **Code that runs once**, such as a module's body, has its captured variables and its closures in the image.
- **Cold code is one call for each operation.** Hot code has fast paths in line. A profile says which blocks are hot, by the most that one run has counted.
- **Without a profile, heat is guessed** (`heat.ts`). A block has a share of each call, by its branches and loops, and a function has the heat of the blocks that call it by name.
  The hottest seventh of the operations by that guess has more than half of what a typical program runs. Up to 16 MB of source all of them get fast paths, if those fit in the range of code. Beyond that, the short loops and another eighth do.
  Only the hotter of those get the longest forms. What runs once, a block that throws, the slow paths and the coldest half of a large program have leads, and the prelude inlines little outside of loops. `--without heat` turns all of this off.
- **Bargains** (`bargains.ts`) are the fast paths that save the most for each byte: tests, comparisons with strings, globals, new objects and the like. The best save thirty times as much as a read through a cache does.
  So a large program has them in most of its other blocks too, and unless a block is idle, also arithmetic, elements and the fields of predicted classes. That takes 4% more of the file and saves a tenth of the time. `--without bargains` turns them off.
- **What the same runs have needed is laid out together** (`groups.ts`): code, strings, caches, notes and the prelude's procedures.
  Within such a group, functions are in the order of their last calls.
  What has only run for declarations that the build evaluates is behind all of those, and so is a function whose calls are all inlined.
  That code is with what has never run, in the order of the source. Data is in four zones: for most runs, for some, for a few and for none.
  The lowest bit of a counter marks such a run. The codes and tables of matchers are in the order of their use, and many columns overlap.
  Patterns share their long classes, and the strings that no run has looked up have a table of their own behind a Bloom filter.
  What many runs need is read from the disk ahead, the code into huge pages, and other data only page by page (`pages.h`), so it does not take the page cache either.
  The kernel evicts such pages however hot they are, so a process that loses them twice in a minute leaves its reads to the kernel from then on.
  A run from the disk cuts its other code into mappings of 32 KB, past which the kernel does not read. In the rarer zones, the kinds of data that one function needs are mixed.
  If the file is cached in large folios, the mappings are cut so that none fits in one. That changes what is counted, not what is used, and so does `--map-by-page`.
  A _rehearsal_ (`rehearse.ts`) watches the page tables of the finished executable, and lists what its starts touch, in order: at a terminal, elsewhere, and for the engine. A thread (`ahead.h`) reads that if the file is not cached, maps it, and only then does the above. It then stays 512 KB ahead of the heap, for up to 300 ms.
  `--without pages` turns off all of these, the overlap and the move of inlined functions.
  `split.ts` also cuts the machine code of a function into pieces. The calls in a block say which runs it belongs to, and each piece has a note of its own. A function with an instruction that `x64.ts` or `arm64.ts` does not know stays whole. The weight of a block is in a `Mark`, an instruction that does nothing.
  Short branches that no run has taken, and the slow paths of checks that have always held, form a _spare_ piece. Those are laid out together, in the order of their functions. So it is in the prelude.
  `split.ts` puts the blocks in order too, so that the likely way falls through. The weights pass through the back end as stores, which it removes.
- **Calls share the moves in front of them** (`leads.ts`, `--without leads`), outside of loops in functions of which no run has repeated anything, or else where the guess says so. Such a call goes to a _lead_, which has the moves and jumps to the callee.
  That makes such code smaller, and slower if it turns out to be hot. A lead never touches the stack pointer, the frame pointer or the return address, so it is in no trace, and the unwinder and the collector do not know of it.
- **The profile gives the kinds of operands** (`seen.ts`), so a test, a comparison or a loop has only the path that it has needed, behind a guard.
- **The profile picks the patterns that get machine code** (`matchers.ts`). The shortest of the others fill what is left of the budget.
- **Sealed built-ins are not looked up** (`sealed.ts`, `sealed.h`). A call checks that its receiver is standard, and `some`, `map` and the like become loops around their callback.
- **Elsewhere such a _walk_ is a guess** (`callbacks.h`, `--without walks`), by the name of the method, if the callback is written in the call or declared. The call checks that the receiver is a plain array and that a cell still has the built-in.
  If so, a closure with few captures is in a frame of the runtime. The caller's frame has none, since the collector could not tell when that is dead. Without a profile, only a small callback gets a loop of its own, and what a loop or a pattern goes through is taken for an array too.
  Inlining more than that without a profile was tried, and only made the code larger.
- **Some literals need no allocation** (`escape.ts`). A closure that is only called is on the stack. With sealed built-ins, a constant array or object that is only read is made once, and so is such a list from `Object.keys`, for each shape. That follows the result of an inlined function into its caller, and an inlined callback of `flatMap` appends the elements of the literal that it returns. `for (const [k, v] of …)` over a table or `entries()` makes no pairs, and `f(a, ...rest)` no list for up to four arguments.
  The variables that get closures stay out of the record of a large scope, which would be a cycle.
- **The profile gives the layouts.** For each read it has the position of the key, how often the shape changed, and the function or getter that was found. Generated code checks each guess.
  Small functions are inlined from any part, whose statement the worker parses again. So a `Link` must not depend on the part.
- **A shape that the profile has seen has a fixed address** (`shapes.ts`), so an access that meets one shape is a comparison with a constant and a load or a store. The profile knows a shape by a hash,
  which is never trusted: a shape gets the address only if it has each key where code expects it. A hot read that meets many shapes uses its key's _column_, a table of positions by the address of the shape.
  In a sealed program, both also answer for a key that a plain object lacks.
- **A class declares a struct** (`structs.h`, `--without structs`), with no annotation, and with ordinary slots. Its instances start from a shape of their own, which also fixes the prototype and keeps the slots inside the object. So does the shape of a literal.
  One comparison then gives the offsets, the methods, the getters and the missing keys, and a run of stores in a constructor has one check. What code expects is checked once, when the shape is made.
  An object that stops fitting gets a plain shape. Changing a key of a prototype that code relies on _revokes_ the struct by a walk of the cells of the heap, and once eight or more walks add up to 128 MB, all structs end.
  The facts of a struct hold only behind the comparison, and a declared shape may be given to another object only if `may_have_shape` says so.
- **An object is made only on the ways that use it** (`delay.ts`, `--without delays`). A closure, a cell, a short literal or an empty table moves down to the last block that all its uses come after, but not into a loop or a `try`, nor past a suspension.
- **A variable needs no cell if nothing assigns to it once a closure has it** (`settled.ts`, `--without settling`). That goes by positions in the source.
- **Keys are defined many at a time** while nothing can see the object (`literals.ts`). That covers fields of classes, getters, and what follows a spread. `...(c && { x })` makes no second object.
- **Built-ins have shortcuts** (`builtins.h`, `dates.h`, `json.h`, `matches.h`, `numbers.h`, `paths.h`, `tables.h`, `steps.h`, `callbacks.h`, `views.h`). One takes the common case or leaves the whole call to the prelude.
  They know the order of the prelude's internal slots. Only a pointer into an object itself keeps it, so `keep` one whose shape or elements are read across an allocation.
- **The runtime steps iterators itself** (`steps.h`), for loops, patterns, spreads, `yield*`, `Array.from` and `groupBy`. A built-in one makes no result objects, even if a method of the program has returned it. In a loop, a typed array stands for its iterator as an array does.
- **Reflection asks the shape** (`reflection.h`). A shared shape keeps a summary of its keys and their attributes. A unique one keeps the few answers that a new key can update: whether it only has plain names, and whether its indices ascend (`dictionaries.h`).
  `proxies.h` calls the traps `get`, `has` and `set`, and only goes to the prelude for the invariants if the target has such a property as could break one. `sorting.h` compares the same pairs in the same order as the engine.
- **A computed key whose name is given a new symbol somewhere has a site** (`symbols.ts`). That takes the first symbol that it meets, and the code compares the key too.
- **The runtime steps iterators itself** (`steps.h`), for loops, patterns, spreads, `yield*`, `Array.from` and `groupBy`. A built-in one makes no result objects, even if a method of the program has returned it.
- **A list that is spread into a call is not copied** if the callee reads its arguments before anything can change them (`reads_at_once`).
- **A sum with a literal string is one concatenation**, as a template is (`#joinedSum` in `lower.ts`). Each operand is converted when its addition would have done so.
- **Patterns that are put together from constants are guessed** if there is no profile (`sources.ts`). The build compiles them without running the program, which finds them by their text. So a wrong guess only takes room.
- **JSON is written twice.** A draft in Latin-1 has references in place of long and wide strings, so the result gets its width and size at once. The parser follows shapes as it reads keys, and hashes only those that are new there.
- **Parsed strings are shared.** A weak table of 2,048 entries, by a hash of three samples, has those that were lately read (`shared_text`). A hit is compared in full. `Bun.JSONL` parses the bytes of a line as they are, with no text in between. A key that has lately followed the same shape takes one comparison, with its quote and its colon (`json_leaps`).
- **Long texts go to simdutf and Highway** (`is_bulk` in `vectors.h`), and short ones stay in 16-byte chunks. UTF-8 goes there 4 KB at a time (`decoding.h`). Only the escapes of JSON have versions of their own for AVX-512. `test/parts/data.js` takes a seed, and compares all of these with Bun.
- **A loop that only copies elements** (`copies.ts`) is one move if both sides are typed arrays of one kind, and runs as written otherwise.
- **Modules are a table.** A statement that `pure.ts` accepts runs at the first use of its variable, provided that its module has got that far.
- **A weak entry holds its value only while its key is held.** `rest.h` gives free pages back to the system while the program waits, and those of `malloc` whenever the heap has grown by an eighth, or up to five times a second while it works. The engine of a static program collects after 2 MB instead of 8.

### Small programs

A small program in parts would mostly consist of [the system library](#the-system-library): that doubles the time of its build, and its resident memory.
So `needs.ts` says whether the text seems to use something that only the library has. It asks a prelude without the library, and so needs no list of what that has.
A program without the library has the [host APIs](#host-apis) of an inferred one, and the engine for the rest. A wrong answer costs time and memory, but changes no result.
Such a program stays open, since even without the library it would take about a third more memory in parts.

So does one that mostly computes, although it may then start the engine: with layouts, values and ownership it can be twenty times as fast as in parts.
The build infers a program of up to 100 KB to find out. `computes.ts` looks at the loops, the recursion and the listeners outside of packages, and at what they call. At most a tenth as many operations there may be dynamic as are resolved, and none may start a child process.
If the program needs the library for more than child processes and signals, none may be dynamic, and it may only have a listener if it has nested loops or recursion, since either can mean a trip to the engine for each line, row or request.

A program that could be closed has more to lose, so it only gets the library if `Trips` finds two things outside of packages. Each run seems to make a server or to use another API of the engine, since no condition is in the way.
And each loop, recursion or repeated callback calls the engine on every turn, other than a `for await` or a loop over the arguments.
With such a server, a function that is only reached by way of the engine, as a handler is, may also have plain loops and callbacks. Those do not nest, call none of the program's functions or classes, and have no arithmetic but `++` and `--`.
Failing that, a server still gets the library if that has each API of the engine that it uses, and nothing in the whole source computes (`lightServer`). A cycle by way of the engine, as many an asynchronous handler is in, is no recursion there.
Its loops may only await their items, go over constants that are written out (up to 2,000 turns with those nested in them), delete some entries, or be plain and read records that reach the engine. Other long loops take up to six times as long in parts, and a server that starts the engine anyway takes more memory there.
`--strict`, `--without parts`, a signature file and a use of `noHeap` keep a program closed.

- **The kernel maps 64 KB around each page that is read.** So the image has the variables together, and the symbols too. Behind the other objects come the members of built-ins that only the engine has, and the paths by which that knows them.
- **Bun's own code and constants are in clusters** for the same reason (`scripts/build/trim/clusters.ts`): what most static programs use, what starts the engine, and so on. That takes a trimmable link, and an order file that names them. Clusters use up cuts of `--trim`, which `group-order.ts` mostly makes up for.
- **Each closure that the prelude makes during the build is compiled by itself,** and one with a list of arguments three times. Where a loop makes many, they leave the work to a shared function, say `"use list"`, or share all of their code (`sharedCode`).
- **Buffers that are mostly unwritten get no huge pages,** as in an inferred program. Each time the heap reaches another huge page, it looks at samples of the last (`has_blank_buffers`).

### Tracing

What has no proven owner is freed by a generational collector that marks (`static_tier/tracing.h`). No cell moves while code of the program is on the stack.

- **Garbage costs nothing.** Marks are bits beside the heap, and allocation takes the unmarked cells in the order of their addresses, without reading them.
- **A mark stays** until the next full collection once a cell is old. In parts, that takes the ends of two _epochs_, since most of what survives a collection was only in use just then. An epoch has the more collections the dearer a full one is. In a heap that only grows, one collection is enough, unless the survivors take no time to mark, like long strings. However young they are, a full collection comes once they have used most of the headroom, or half of the pages that were left.
- **A launch marks a survivor once or twice** (`pace_launch`), if the build has left a heap of over 2 MB. There is no second full collection until 10 MB are old, 24 collections have run, or the program rests. At worst, as with a linked queue, all 10 MB are garbage.
- **A store sets a bit for its 16 bytes**, without a branch, and the other collections start from the old cells with such a bit. Generated code sets all eight of a _card_, which is shorter. In parts, a card counts for two epochs.
- **Pages have 8 KB** and one size of cell. In parts, text, objects and storage each have their own. What is larger takes the lowest run of pages that fits. Bulky cells have a budget of their own, so the text of one request is collected just before the next is made, and gives that its place. If the next does not fit there, the holes are given back before the peak grows.
- **A key is answered first.** Input from a terminal, or a change of its size, puts the next collection off by 1 MB, or by up to 3 MB of free pages that are resident anyway, until the loop waits again (`sys_hurry`). One that is due then follows the answer, while the person reads it.
- **Roots are guessed, and the heap is exact.** Any word of the stack, of the runtime's `KEPT_VARIABLES` or of a card of the image may be a reference. The stack may point into a cell, or at an object that is not filled yet.
- **A wrong guess that lasts is a leak**, since it keeps whatever gets that address. So the compiler says which words of the image are texts, hashes or numbers (`holds` in `image.ts`), and a full collection of over 4 MB skips those (`is_number`). A word that nothing is said of is guessed. Storage that the image or a cache may point at starts out blank, and so do small objects and storage in parts once the heap has 64 MB, up to four times the work of the last full collection (`wipe_run`).
- **What the build has allocated is never written to for the collector**, and is only traced in a heap of over 64 MB: when that has grown fourfold, or when the full collections without a tour have taken 16 times as long.
- **The heap may outgrow what is live** by what marking costs: little for strings and buffers, and about as much again for small objects. The program stops for the whole of a collection, unless a [tour](#tours) has done most of it.
- **In parts, the clock has a say too.** A program that mostly waits gets half of that room, for at most 0.5% of the elapsed time. One that mostly collects a small heap gets a few megabytes more.
- **Numbers are read once.** A page of long arrays in which no word looks like a reference is skipped, until it has a card or a new cell.
- **The bridge and `WeakRef` ask questions of a collection.** `settle` notes what it has reached only once, and `ask` marks without certain arrays first (`static_tier/weak.h`).

The runtime has to keep to these rules:

1. **A reference is stored with a barrier**: `STORED`, `SLOT`, `ELEMENT`, `CAPTURE` or `part_store`, or `note_stores` after a copy. So is a pointer to new storage. Only filling a new cell needs none.
2. **Only the roots keep anything alive.** A reference in memory from `malloc`, or in one of the `PROCESS_VARIABLES`, has to be marked in `mark_roots`. An address that is not marked is used again. What passes through `state` is read before the next allocation, as `new.target` is, or is kept by whoever lends it, as the list of the arguments is. On the stack, `new.target` also counts in its packed form (`each_packed_target`).
3. **A collection may start wherever an object, a string or much storage is allocated**, but not in `alloc`. Storage from that lives while its object does, or by `make_permanent`.
4. **Whatever has a tag and is no string is in a page for objects**, as from `part_alloc`.
5. **An address that outlasts a job is one that the marker sees**, even if something else keeps its cell alive. So a cache in the image needs the barrier too. See "Moving".

`--check` tests these. It collects at random allocations, pins random cells as stale words would, overwrites what is free, and stops if a marked object points at an unmarked one.

Each live cell is read by exactly one of two paths: a pinned one word by word in each collection, and any other by its tag when it is first marked or has a card. So the set of pinned cells must not change once the cards are sorted out.

Only the page says whether a cell can go unread, since numbers can spell any header.

A stale word on the stack keeps garbage alive, and from a linked queue all that has been added since. So **a full collection of over 1 MB first clears the dead words** of the outermost frames (`stale.h`): 256, and one more for every four pages of the heap. So does a smaller one that was asked for, as by `Bun.gc(true)`. `--check` and the inspector do that at every collection. Any collection of over 4 MB also clears what ended calls have left below its own frame (`wipe_ended_frames`).

- For each call, the back end says which words of the frame and which saved registers may still be read, by a handler too. `stale.ts` packs that into a table. A frame whose return address is not in it is left alone.
- A word that is read again stays, whatever it holds, so the table need not know what points where.
- A slot whose address is used stays too, unless it is a `listSlot`, like the arguments of a call.
- A dead register is cleared where generated code has saved it. The runtime does not say where it saves one, so a function clears its own before any call that may allocate.

What is left are the frames of the runtime, objects in frames, and numbers that look like addresses. That matters where single strings take a good part of the heap, so a `catch` clears the stack below it once the heap is large, and a loop that carries references is not inlined into the top level or around a `try`.

### Moving

A few survivors on each page would keep all of the pages. So in parts, a full collection between two jobs may end by moving cells (`static_tier/moving.h`, `--without moving`). That happens when the program rests (`rest.h`), which also drops the cards and the ages. A busy program fills the holes anyway, so it only moves each time that much more is alive.

- **Staying is the default.** The marker lists the places where it knows a reference exactly: slots, elements, captures and the pointers to storage. To be marked in any other way, or to be hit by a guess, pins a cell. That covers the stack, the image, the runtime's variables, the bridge, what threads work on, prototypes and the keys of shapes.
- **Only a few kinds move:** plain objects, functions, arrays, cells, strings, and their storage. Typed arrays and their bytes do not, since native code holds those, and neither do large cells.
- **Only the loop of the prelude is on the stack,** so no compiled code or built-in has a hash or anything else that it has derived from an address. There is no cost between two moves.
- **A table with an object as a key is indexed again.** Any other use of an address as a hash turns moving off for good.
- **Strings have no identity.** Equal ones become one, spare room is cut off, and slices get their own characters if they are all that is left of a long text.
- **A move is bounded.** Only some megabytes of short strings and slices take part at a time, a large heap takes several rests, and a busy program spends 2% of its time on moves at most, unless its heap doubles.
- It compresses [cold strings](#cold-strings).
- **In parts, the heap starts in small pages**, since the last huge page would be half empty. Those of the first 16 MB, or 32 MB if the build has left a heap of over 2 MB, are joined with `MADV_COLLAPSE` once they fill one (`join_small_pages`). Before Linux 6.1, that is left to the kernel's background thread. While large cells that stay are filling the heap, it gets huge pages at once (`reach_huge_page`). If the build has left less than 2 MB, so does a long zeroed cell, and pages that the heap has grown past come back as huge ones if they are given back. Any that a rest or trimming has split is joined too, once it is full again. Joining gets 4% of the time at most.

While collections take under a tenth of the time, a program in parts has more of them for a smaller heap (`choose_thrift`). The first 8 MB of its headroom shrink by 7/16, and the holes that it has filled count toward the next collection, past the first megabyte, once it takes another page. This _thrift_ fades until collections take a quarter of the time, and there is none at a terminal or during a launch.

A busy program with nobody at its terminal remembers the last _crest_ of its heap (`pace_waves`), and fills the free pages that are still resident up to there before it collects. The crest sinks as the program allocates, quickly while collections take under 2% of the time, and is forgotten at a rest, or when so much dies that its pages are given back. If nothing more gets old, a heap of over 16 MB still has a full collection once 16 times its size has been allocated, or up to 1,024 times while those find it unchanged (`is_full_overdue`).

A busy program also _trims_ its heap (`pacing.h`, `--without trimming`):

- **A move makes room first,** or its lists and new pages would be the peak. It gives back as many free pages, after a young collection if there are too few. A program that mostly waits also gives back what the move has freed.
- **Pages that stay free are given back,** the highest first. That takes 16 collections that end in a full one, and a hundred times as long as it would take to get them again. A huge page that this splits is closed to the kernel, which would fill it again.
- **A rest is due by the pages that have been taken,** and not only by growth. A trimmed heap may keep its size while most of it dies.
- **Old garbage waits a third as long** once the program has started up, while old cells do die and full collections take under 3% of the time.

What is left between the peak and the rest is mostly room for new cells.

A program that reads keys from a terminal has somebody waiting for it, and is there to stay:

- **It collects less often while it loads** (`pace_spurt`). If a fifth of what it makes early on adds to its peak, it gets up to 6 MB between two collections, and does not move cells until two seconds later. That trades memory for time until the next rest.
- **It rests after a second** if its heap is a quarter larger than before any earlier rest, and under 96 MB. Other rests wait until work or time has paid for them.
- **It does not rest within a second of a key,** unless it has waited for half a minute. The early rest is an exception if keys take under 2% of the time: it begins 20 ms after one, so that it is usually over before the next.

With `--check`, nearly all that can move does so between any two jobs, and the old cell is overwritten.

### Dormant pages

Most of the heap of a waiting program is not read again for a long time, and compresses to a fifth or a quarter. So with `--with dormancy`, a rest ends by making its pages _drowsy_ (`dormant.h`): they are `PROT_NONE`, but keep their memory. Those that nothing has touched a second later are compressed one by one, in slices of a millisecond between events, and are then _dormant_. An access to either kind is a `SIGSEGV` whose handler wakes the page, in about 20 µs. Generated code and the rest of the runtime have no check for any of this. It is not the default, since it buys memory with time: about 3.5 ms for each megabyte that falls asleep, and 2.3 ms for each that wakes.

- **The system and other threads cannot take that fault.** So a page stays awake if its bytes can be reached without a look at the page: those of a typed array, of the owner of a slice, of a text that a job has, and of any text that is too long to be copied for a call.
- **A full collection leaves dormant pages alone.** Their cells keep their marks, and what they hold is in the bitmap `held`, which counts as roots. Compressing a page fills that from all words that look like addresses, so it knows nothing of layouts.
- **So garbage can linger,** at its compressed size. All pages wake for an exact collection once time has paid for that, after about 6 s for each megabyte. They also do if `held` alone keeps more than half of what they save, if the heap is half full, and for a collection that the program asks for. A complete collection waits until then.
- **Waking has a budget,** as rests do: 1% of the work and 0.1% of the time. A program that reads all of its heap every few seconds mostly stays awake.

Nothing sleeps in a heap of less than 1 MB, once the engine has started, with tours, or where the system's pages are larger than the heap's. At most 128 MB sleep, which bounds both the number of mappings and the longest pause. Stress puts pages to sleep between any two jobs. `BUN_STATIC_STATS=dormancy` counts the pages. In a debugger, pass `SIGSEGV` on to the program.

### Tours

A full collection takes about 20 ms for each 100 MB of small objects, which the clients of a server would notice. So in parts, `--with tours` adds a _tour_ (`tour.h`), which marks such a heap ahead of time, in slices of about a millisecond between jobs. The collection then starts out with its marks, and has little more to read than the roots, the weak tables and the waiting frames. It is not the default, since it can raise the peak by about a tenth.

- **It takes about half as long again as marking at once**, so it is only for a program that answers to others: one that has accepted a connection or asked for keys and whose turns are short, or one that often waits (`minds_pauses`).
- **It needs no barrier of its own.** Young collections go on meanwhile. The tour keeps a copy of the cards that they clear, and forgets the cells that they free. It goes in rounds, each of which reads what has changed during the one before. The last one is not interrupted, and the collection follows at once.
- **No slice runs amid a job.** Objects may be half made there, and each look at a stack may find a number that keeps garbage. If the program stays in one job, the tour is given up for an ordinary collection, and the next ones do without it.
- **Storage is read up to its length.** Large storage is read a page at a time, and its owner is asked for the bounds each time. A card of small storage leads to no owner, so references in its spare room are cleared.
- **Allocation sets the pace.** Slices get longer so that the tour ends before the heap has grown by about 3%. That is only an aim, and a heap that surges gets ordinary collections.
- **Young collections get shorter too**, with as little as an eighth of the allowance, as long as that is measured to cost under 2% of the elapsed time (`pace_pauses`).
- **Moving still takes one pause.** A large heap does without the moves that only close holes. While a server has clients, it _naps_ in place of a rest: it gives pages back after a tour, and rests once it has had no events for twenty times that pause.

Collections that trace the build, those for the bridge, and those of a nearly full heap (but for a nap) have no tour. Under `BUN_STATIC_STRESS`, tours begin at random, with tiny slices. `BUN_STATIC_STATS=tours` counts them.

### Cold strings

The mover compresses old strings of 768 bytes to 2 MB (`cold.h`, `--without compression`). Each becomes a rope, so nothing may take a string for flat because it was so in an earlier job.

- **When.** At rest, and whenever such text has grown by 384 KB and a 32nd of the heap, or by 1.5 MB more in the first second. One move compresses 16 MB at most. At work it is 8 MB and 2% of the time, and nothing while such text takes more than 32 MB.
- **How.** In blocks of 32 K characters, with zstd. Base64 is decoded instead. The rope keeps its hash and its sizes in UTF-8 and in JSON.
- **Most reads leave it compressed**: `JSON.stringify`, encoding, hashing, searching for a short text, and a few slices or characters. They unpack one block at a time into the same room, at about a microsecond for each KB.
- **Those get 0.5% of the elapsed time**, which may be 5% of the CPU time of a program that mostly waits. Beyond that, the strings that save least for their cost are expanded first. So text that is read every few seconds stays compressed, and text that is read all the time is flat. Any other read expands it too, and every fourth move tries again.

With `--without cold`, only a rest compresses, and every read expands.

### Long strings

A string has up to 2^31 - 1 characters. Its length is where an object has its shape, and many tests of a shape do not look at the tag.

- **Shared shapes are above all lengths,** at `SHAPES`. Those of the image and of a prebuilt heap are mapped there.
- **Unique shapes are cells,** so a length can equal one. `note_length` runs before any string or view that long exists. It clears the caches, and from then on they refuse what such a one could spell (`may_be_spelled`). Only caches compare with unique shapes.
- **Closed and open programs stop 2^16 earlier** (`tooLong` in `snapshot.ts`). Half of that lets a short addition go without a check, and the other half keeps a position plus a small constant in 32 bits. A program that mentions `MAX_STRING_LENGTH` has the exact limit.
- **A sum that grows very long stays in pieces** (`grows_in_pieces`), since doubling a buffer would take three times its size.
- **An array still ends at 2^29 elements.** What makes one in a single step throws (`needList`).

### Bytes outside

A typed array has a pointer of 64 bits where a list has its data and its capacity, so its bytes may be anywhere (`outside.h`).

- **They are cells while the heap is small.** From 512 MB in use, new ones above 8 KB go to a space of their own, and from 1.5 GB so do those from 512 bytes. That space has a random address, is mapped as it grows, and ends at 1 TB. A build and an inspection never use it. Under stress, half the arrays do.
- **A keeper stands for each block.** It is a cell of 16 bytes that never moves. The owner of the bytes marks it, and so does any word of 64 bits among the roots that points into the block. So ages, cards and tours need nothing new. The keepers are swept before the pages.
- **Blocks are paced as large cells are.** They count for what is live and for rests (`pages_in_use`), but not for the room in the heap.
- **Free blocks are joined,** and the smallest hole that fits is taken. Short blocks are cut from a run of up to 1 MB. Dirty holes go back to the system when there are too many, when they have long been of no use, and in a rest.
- **Lengths.** An `ArrayBuffer` ends at 4 GB, and a view at 2^29 elements. A closed or open program that mentions narrow views may have those up to 4 GB. Such a length may equal a shape. So no site is filled for a layout that a long view spells (`note_long_view`), and a guess of the shape alone also tests the tag. In parts they end at 2 GB, [below the shapes](#long-strings), and a longer view is the engine's, over the same bytes.

### A full heap

The heap is full at 22 GB, or when the system refuses more. Shelving and eviction come earlier, to put off [the upper heap](#the-upper-heap).

In parts, long strings can leave the heap for memory from `malloc` (`shelf.h`). `--without` `compression`, `moving` or `ropes` turns that off.

- **Shelving** makes ropes of the strings in large cells, and copies nothing. It takes a full collection between two jobs, once such text has a third of the heap, or less beside other data. When a quarter of the heap is in use, `JSON.parse` shelves its long strings at once.
- **Eviction** copies them out when an allocation finds no room, unless that would be refused anyway. It needs no collection, since only the rope has the address. Comparisons and the reads of a cold string leave it outside. Any other read brings it back until the next shelving.
- **A result of more than 1 MB asks first** (`has_room`), and throws a `RangeError` if it does not fit after all that. This covers new buffers, encodings, `join`, `repeat`, `JSON.stringify`, what `replace` adds up (`tight_sum`), and the results of those native functions that leave nothing half done (`refuses_result`). New buffers and encodings also ask outside parts. Other allocations cannot unwind, so flattening, an append, a growing array or a new object still aborts.
- **So does a long string from the engine,** before its message is started. Nothing collects on the engine's stack, so it switches to the program's for that (`program_has_room`).
- **What gathers pieces stops 16 MB early** (`isHeapNearlyFull`). A body or a web stream that is read whole is cancelled with a `RangeError`, and a codec of `node:zlib` fails with `Z_MEM_ERROR`.
- **`JSON.parse`** of more than 1 MB whose result might not fit looks at the heap after every 64 KB, and throws if that is nearly full. So does `split` after every 65,536 pieces. Lists of indices, clones and copies for the engine ask ahead or at intervals (`needRoomToGrow`).
- **Output that waits for a peer leaves the heap** once 256 MB of that are in use (`system/backlogs.js`). It goes to memory from `malloc`, where connections share equal pieces. The body of an answer of `Bun.serve` only does so from 1 GB, and if the heap would end before the memory (`should_leave_heap`).
- **A server resets clients** once a full collection leaves about an eighth of the heap (`shedding.h`). That frees what only the program holds for them, such as the chunks of a `Writable` or of an upload. It only takes connections that this thread has accepted and has not shared (`disownClient`). The kernel measures and breaks them, so each kind of server sees an ordinary reset. A Unix socket can only be ended, so its protocol has to show the cut (`markFramed`). That of HTTP/2 does not count, since a client of `node:http2` then emits `end` and no error.
  First go those whose output waits and those that have sent most, and in the last 120 MB all. Another round takes further growth, so a heap that is merely large costs no clients. It is checked between events, and a loop that takes on much work in one event stops when the count of `shedLoad` changes.
- **Sums** with one operand of more than 256 characters become ropes while a heap above 128 MB grows with them. So does a sum that makes a huge string half as long again, and one of long slices whose text has been copied four times over. A `length` without room makes the array sparse.

### Little memory

The limit is that of the tightest control group, or else the machine's memory (`natives/StaticMemory.h`). What other processes and sockets of the group use counts against it, and so does what this one has in swap. The pages of files do not, nor those that have been freed lazily. A process looks again after using a quarter of its room, and a small one that ends soon never looks. All of the following happens in the last eighth.

- **It frees what it can** (`pressure.h`): first free pages, then the garbage of both heaps. That is repeated whenever half of the rest is used, so data that is alive costs a few collections. Garbage among live cells gives no pages back, so later collections come before its holes are used up (`ceiling_bytes`).
- **It avoids second copies.** A large array gives up its old pages as it moves, and a large record of the engine stays a handle.
- **Clients wait** (`natives/StaticAdmission.h`), also when the heap is nearly full. Both event loops pass over the events that would accept a TCP client or read from a client. Writes, timers, closes and the program's own connections go on, since they free memory. For a second afterwards, only one client at a time may send more than its share, so that uploads end. The one that has got furthest comes first.
- **A client that has waited starts its timeouts again** (`wasKeptWaiting`): those of sockets, handshakes, requests and HTTP/2. The program's own timers know nothing of it.
- **No pause lasts.** What the program holds may only be freed by further input. So after 400 ms it gets another quarter of what is left. If less than 1 KB has stayed for each event, as with a cache that grows slowly, clients neither wait nor are reset. A pause also ends if the buffers of the sockets are what grows.
- **A load that fits stops waiting.** After each pause, the next one begins later, as long as that leaves twice what the program has still taken during the last (`ceiling`).
- **In the last 64th,** at most 32 MB, a pause that has not helped resets the eighth of the clients that have sent most or have most output waiting. Those that have had their answer are spared until the last quarter of that. That needs a limit at which the process would be killed, and a process that uses most of it.

One call of a parser can take most of the memory, and nothing is collected meanwhile. So a server collects both heaps **after a long turn that has kept a quarter of what was left** (`reviewTurn`), or a 16th of the limit if it has ever used half of that. If this frees little, it is repeated when the memory grows again, and up to three more times if it is cheap.

Parsed data and short slices are made for speed at first. While a heap of more than 48 MB (8 MB with little memory) keeps an eighth of what is made, short strings are shared, and parsed records and lists get no spare room (`is_frugal`).

### Twins

A long string that crosses from the engine would be in both heaps. If a copy would take more than a 16th of the memory that is left, the two share their pages instead (`twins.h`): the characters move to shared memory in steps of 2 MB, and that is mapped both at the engine's address and into a cell. The cell keeps the engine's string alive. When it is freed, malloc gets private pages again. The system counts such pages twice in the RSS, but once against a limit. There are no twins with a sanitizer, with fences, or where `mremap` is refused. A step that fails makes a copy, and no new ones are made in a process with 32,768 mappings.

By the same measure, other long texts are not there twice:

- A result of native code gives up its pages while it is copied, and the engine reads a string of the program where it is.
- Decoders read the engine's bytes in place.
- The result of a replacement stays on the stack of `text.h`, which hands over its pages.
- A text that grows gets room for all the memory that is left, which takes none until it is used.

### Many steps

A peer decides how many chunks a body has, and how many entries a form (`stepping.h`).

- **A step of a stream** is one request and one callback, if only `for await` or, outside of parts, `await reader.read()` gets its promise. The promise and the result are static, so only the chunk has a handle.
- **A step of a form** runs no code, so most need no request. In an open program, neither does waiting for a pending promise.
- **A new chunk** of up to 1000 bytes crosses as a copy, if the argument of `enqueue` or `write` is itself the call of the built-in that makes it. Any other view shares its bytes, which takes two wrappers.
- **Such a chunk comes back as a copy** if the pipes from where it went in lead only to the step or the callback that gets it. Otherwise it gets a handle, and later chunks are shared again if they are long or, in a closed program, kept.
- **Small views among very many handles** weigh next to nothing, and the search for cycles leaves them out.

### Many handles

The bridge has a pointer for each handle, and an index of ids by address (`hosts.h`). A marking constraint keeps the objects alive, and a young collection only visits those that have been added since the last one.

- **Parking.** If memory is short, a collection takes the Buffers and Uint8Arrays of less than 512 bytes that only their handles lead to, and their bytes stay in the table. Static code reads them there. One that is written or sent gets a new object. Nothing can tell, since weak keys are left out, and nothing is parked in a program that has loaded an addon or `bun:ffi`.
- **New handles have sweeps of their own** in a large table, except in parts.
- **The search for cycles** then leaves out handles whose objects lead to no others.
- **A gift is taken apart as it is read.** Its long lists lose what the program has got, and the engine collects between two portions. If that does not make up for the copies, the rest stays in the engine.

### Trays

A side table has a key for each value. While the heap of a closed program fills up and takes much of the memory, a new record gets a **tray** in its place: only the values, and a pointer to a table of keys that never changes (`trays.h`). A cache of 2,048 steps leads from such a table to the one with a further key, once that has been asked for eight times. The tables are collected like other storage. A tray looks both empty and full, so the usual reads and stores have no test for it. It becomes a table if a step is refused. Of the arrays, only a match gets one, until it has an element there.

In other programs, `{}` has room for four values. At such times, a place whose objects nearly all outgrow that gives them room for up to 16 (`fitted_object`).

### Spans

A cell of 4.1 KB takes a page of 8 KB, and one of 8.1 KB takes two. Once such cells have more than 8 MB and an eighth of the heap, new strings and bytes of 2 to 32 KB lie across runs of 9 to 15 pages, where they waste at most a ninth (`spans.h`). They have no references and never move, so the holes of a span that is half empty are given back when the heap grows or rests (`purge_spans`). A string there cannot be shelved, so long ones get their own pages again once a third of the heap is used, unless the memory will run out first.

Purging gives no addresses back, and hardly any memory if the pages of the system are larger than 4 KB. So once two thirds of the heap are used, or the heap grows past many such holes on such a system, the sweep breaks sparse spans up (`break_spans`). Only the pages of their survivors remain, and get no new cells. While there are many of those, new cells are ordinary ones.

### Turns

A closed or open program has a small heap, so it is paced differently (`static_tier/pacing.h`). The heap grows in steps of an eighth, and memory that has been touched anyway is used before the next collection. While little is alive, each collection is a full one, and no card of the heap is read. Once half of the heap has died for the second time, it may grow a quarter past its last crest, or each wave would be marked right before it dies.

Much of what one turn of an outer loop builds is dead when the next begins. `src/turns.ts` finds the loops that may allocate much in a turn. Each compares the bytes allocated at its head, and the program collects there if another such turn would not fit. A loop where a full collection frees little asks for one less and less often. When a loop first starts, the cells that were dropped last are set aside, since the frames around it may still point at them. `--without turns` leaves this out.

A loop whose turns leave most of what they make does not collect early. A large heap that is replaced bit by bit, like a cache, only gets full collections. It takes about half as much again, and marking it is up to half of the time. From 16 MB on, small cells are in huge pages, unless large ones lie among them.

### Proofs

A sealed build in parts hands the register code of all functions (`src/parts/ir.ts`) to a solver (`bun --static-tier --solve`, in `static_tier/solver`). That finds which primitives and
objects each value may be, and `src/parts/facts.ts` reads the answers: types, kinds, callees, slots, absent keys, and code that is never reached. `--without solver` turns it off.

- **Functions are reduced on all threads** (`bodies.h`) to operations on single assignments. Tests narrow the uses that they dominate, and a branch waits until its test can hold. The heap has no order,
  except that the keys which an object gets before anything sees it are certain, and in their slots.
- **Unknown is a local answer.** An object that gets to unknown code _escapes_: its properties may then be anything, its contents and prototypes escape, and a function has any caller. It keeps its identity, its kind and its private
  fields, and all its properties if it was frozen as a literal. The engine, proxies, exceptions and each operation without a rule count as unknown code.
- **Limits keep the time near linear** (`graph.h`). A set has at most 256 objects, and any more escape. So do the built-ins that one site reaches through other built-ins, getters or protocols, beyond a budget. Each use of a set hears of each member once. What is read from an object, or what iterating or awaiting it gives, is found once for the object.
- **A thread watches over it**, and ends the process when that takes more memory than it may, or the compiler has gone. A solver that does not answer fails the build, so a fuzzer notices.
- **Small generic functions are copied** for each caller or receiver (`contexts.h`), up to the size of the program. A fact holds in all copies.
- **Built-ins** come from a fresh realm and `models.txt` (`world.ts`). `builtins.h` has those that take keys or move arguments, promises, and the helpers of the bundler.
  Whatever a model says, an operand escapes if it may have or inherit an accessor under `constructor` or a well-known symbol other than its tag (`consult`). One under an index or a computed key is taken to run, and the operand escapes if that may return an object. So does a collection or generator that inherits more than ordinary names and a few listed hooks (`plain_heir`).
- **A profile only directs effort:** which callers get copies, and which functions get facts. All code is analyzed.

`BUN_STATIC_EXPLAIN=<file>` writes the first cause of each unknown (`explain.h`).

### Guards

`--without trust` keeps the solver for ownership and removal, but no code takes a fact for granted (`src/parts/guards.ts`). A wrong fact then does no harm, or ends the program with the name of a function.

- **The emitter gets no types, slots, callees or absent keys,** and checks as it does without the solver. Testing a type once where a value is fetched was tried, and ran more instructions.
- **A proof of ownership notes the facts that it rests on**, and the program tests those. It does without those that cannot be tested, such as which getters a read may run.
- **What is never reached is a trap.**
- **The solver is wary** (`is_wary`). It treats these as unknown: frozen literals, descriptors, `apply`, `bind`, changed prototypes, heirs of collections, generators, typed arrays, symbols, `arguments`, conversions, keys that a constructor assigns, and private fields of foreign objects.
- **It still trusts** the rules of ownership, the models of `lending.ts`, the seal, the types within a function, and the optimizer. An argument of a built-in is not tested for being plain, since each slow path releases the region.

### Removal

A function or a block that the solver never reaches is a call of `part_removed`, which names the function and ends the process. The strings, shapes, patterns, caches, descriptions and frames that only it needs
are left out, and the build does not evaluate it. `--keep` lists it in `removed.txt`, and `--without removal` turns this off.

- **It rests on the proof alone.** A profile has no say, but a recording that has run such code fails the build, unless that is `--without trust`. What gets to the engine, to `eval` or to any other unknown code has escaped, and so is reached. Workers have their own code in the engine.
- **The function stays a value,** with its name, its length and its source.
- **Functions that never ran are emitted before the proof is there.** Those with dead code are then withdrawn and emitted again. The linker counts who needs each link, and gives no address before that.
- **A wrong proof cannot go on into other code.** Such a function gets no other facts, so its tests stay in front of the trap. `BUN_STATIC_PLANT_REMOVAL=<name>` plants one.

### Sealed built-ins

`src/parts/models.txt` says for each built-in what it reads, converts, calls, keeps and returns. A built-in without a model is unknown code. The proofs of ownership trust only those of `lending.ts`.

- **The seal keeps the models true.** What a program spells out, such as `Array.prototype.last = f`, stays allowed and is unknown to all proofs (`unsealedIn`).
- **A model is of this runtime, not of the language.** Some built-ins leave the whole call to the engine when an operand is the engine's (`sends`), so their other operands cannot be owned.
  A string crosses the bridge by value. An object that is about to cross releases the region, and ends the program if it is in a frame. An inherited accessor may be the engine's too, so no pattern is owned.
- **A shortcut has a variant for each home of its result** (`MAKER`).
- **Some pairs of operations need nothing between them** (`idioms.ts`): a literal pattern and its `test` or `replace`, or an iterator and its spread.
- **`s += x` appends in place** where only that variable has the string (`appends.ts`). In short loops and warm code, a short string gets room to grow. In other loops it only fills the cell that a sum would have, since it may be kept.

`test/models.test.ts` holds the models against the built-ins, and `test/fuzzers/proofs/strangers.ts` does so with proxies and objects of the engine. `models.ts` beside it does so for the solver, which ignores the models that `IGNORED` of `world.ts` lists.
Copying an owned string where it may escape was tried. It made proofs depend on how a function is emitted.

### Ownership

In a sealed build in parts, a site whose objects provably die with a call does not use the collector. `--explain` says who owns the objects of each site or what is in the way,
and `--without ownership` turns it off.

- **One object is followed at a time** (`borrows.ts`). Its kind is known even where that of a variable is not: whenever a variable has this array, its `push` is the built-in. The new objects that hold it are followed
  with it, from where they are made. Any use without a rule ends the proof.
- **A summary is the inferred signature** of a function for one operand: it only borrows that, returns it, stores it into another operand, or needs it until its promise is settled. Built-ins have theirs in `models.txt`.
- **What a function returns or stores into an operand moves to its callers** (`plans.ts`), which follow it in turn. A function has up to two more variants for callers that own some of it.
- **Any other object may have been changed.** It only counts as a plain array or Map if the solver says so, or if it was made just before.
- **The profile is no evidence.** It picks the sites, and the callee for which a result is proven. Any other callee leaves its result on the heap.
- **The work is linear**, since each site and each function has a budget. A first pass runs beside the solver, and the second only repeats what its facts may help.

| Home      | Each object is dead                        | Storage                                                                |
| --------- | ------------------------------------------ | ---------------------------------------------------------------------- |
| frame     | before the site runs again                 | the stack, or registers                                                |
| region    | when the function returns, or a loop turns | young cells in piles by size, whose tops are one word that is put back |
| caller    | as the call's own site says                | the caller's frame or region                                           |
| coroutine | at a known suspension or exit              | a box that is dropped there                                            |

A home is a permission, so whatever does not fit goes to the heap.

- **The region can be released** (`region.h`). Its objects are ordinary cells, which the next ones overwrite after a drop. The piles are no roots, so a dead object keeps nothing. Forgetting a cell leaves it to the
  collector. Each collection does that, and so does each slow path of the runtime or of a shortcut. A built-in without a shortcut gets no owned object. So neither the prelude nor the engine sees what will be dropped, whatever a model says.
- **A frame cannot be released**, and is a root. So it gets no object that is converted, is given a reference, is what a loop moves on from, or goes to a built-in other than a few (`TRUSTED`).
- **One table says what can be made for an owner** (`ownedStub`). The planner only follows those makers, and the emitter only asks for the result of the instruction that has the site.
- **Each build checks the emitted lines** (`drops.ts`) against the plans, and follows each owned value to its drop within the function. One that fails is emitted again without owners, or ends a build with `--check`. It ignores conditions, so it never ends one where the object is meant to fail a test, such as that in front of an inlined getter.

`--check` overwrites what has been dropped, `BUN_STATIC_DOUBT=1` tests the proofs without using them, and `test/fuzzers/proofs` and `test/parts/lender.ts` look for wrong ones.

These proofs leave what is stored into lasting state to the collector. A field with a single owner takes a [record](#records) or an [annotation](#annotations-in-parts).

Proofs that let an object escape on a rare way, behind a release of the region, were tried and removed.

### Records

In a sealed build `--with records`, an object of which one part has every use becomes a **record**: its values at fixed offsets, with no shape, prototype or keys. A read is one load, and a method is a plain function. A record with a single
owner is **embedded** in that, and then has no header, no pointer and no allocation. `src/parts/records` rewrites the code between lowering and all else, and needs neither the profile nor the solver. `--explain` says what
became of each literal and class, and `--without embedding` leaves each record apart. Without that flag, only `types.ts` runs, and only on the parts that have owned fields.

- **Types come from unification** (`types.ts`), through variables, calls, closures, classes without `extends` or static members, arrays and maps. An instruction without a rule opens all that it touches. A private field, a captured variable and
  a top-level name that no other part mentions stay in sight even if their holder escapes.
- **An array literal is a tuple**, and so a record, while it is only taken apart or indexed by constants. Literals with different keys share one layout, which has a flag for each key that `in` asks for. A type that anything stores or captures is only a record if that is smaller than each of its objects.
- **A place owns its record** (`owners.ts`) if every store there is a move, every load a borrow, and no borrower can tell when it is overwritten. Nor may a borrower be all that keeps the owner alive across an `await` or a `yield`. A borrower of a record that never changes gets a copy instead.
- **A record in a frame has no header either.** One that is only used in place is some registers. One on the heap or in the region is a cell, with a header of 8 bytes where an object has 20.

| Owner                                                    | Where the fields are                           | A callee gets                                 |
| -------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------- |
| A field of a record                                      | In that record                                 | Their address                                 |
| A captured variable                                      | In the closure, or in the cell of the variable | Their address, or a copy if they never change |
| A private field of any object                            | Under private keys of that object              | A copy, if they never change                  |
| An array that is only pushed to, indexed and looped over | In its elements, row by row                    | A copy, if they never change                  |

These have to hold:

1. **No code outside the part sees a record**, except the few methods of arrays and maps in `BUILTINS`, which only move it or hand it to their callback. If the program adds to any built-in prototype, no array or map has records.
   Promises, generators, weak maps and many more methods once had models. Two of them were memory errors.
2. **A register with the type of a record has one of that layout, or nothing.** A test precedes each access, unless no `undefined`, `null` or hole can get there.
3. **An address inside an owner is only in registers and on the stack**, where it keeps that owner alive and in its place. It has the bits of a number, and never gets into a coroutine.
4. **An array of rows only grows**, so a row needs no second test. Its address is computed anew for each access.

With `--check`, each record starts with a stamp of its type and its identity. Every access tests it, a move clears it, and a borrow remembers it.

### Packing

Objects that escape have 8-byte slots, even where those never hold a number. With `--sealed` and a profile, such objects get the packed form of a [declared struct](#annotations-in-parts) without a declaration (`src/parts/packing.ts`, `packing.h`).
A recording notes for the shape of each finished literal or instance the types of its keys, how many were alive at once, and how often one was changed or used by other means than a name. The build guesses a struct for each that pays.

- **A guess refuses nothing.** A value that does not fit makes an ordinary object, or unpacks the packed one, as does any other change, or being a prototype. It keeps its address, and gets a `Body` of its own with slots outside. So what changes a `Body` has to get it from `own_body`.
- **So its header is no lasting proof.** Each use compares it, and the comparison only holds until a call that may change a layout. The audit checks that.
- **The solver knows nothing of it.** What that proves of values still holds. What it proves of a slot is ignored if some guessed struct has that key at that position.
- **Only a finished object is packed.** A literal is made so. An instance is copied after `new`, if the constructor does no more with `this` than to store, and no store can have run a setter.

`BUN_STATIC_PACK_ALL=1` packs whatever the recording has seen, and a higher number also lies about types.

### Optimizing parts

- **Proofs replace checks** (`proven.ts`): types, slots, absent keys, callees and dead branches. A value from memory stays boxed until it is computed with.
- **A check is made once** (the optimizer). It numbers values, keeps their ranges, and copies short blocks so that a slow path rejoins only behind the last use of what was checked.
- **Code that mostly computes has hunches** (`numbers.ts`, `--without hunches`). The uses of a register suggest a number, or an integer of so many bits. The optimizer tests that at the head of a loop, and the rounds that pass keep their numbers without boxes. A round in which a check fails ends in a second copy, and goes back to the tests, which can take 1.6 times as long as without hunches. So there is none about what may be optional, or what a profile has seen otherwise. Sums and products are of integers where their bounds show that a double is exact.
- **A store only changes its _place_** (`places.ts`): a key, a variable, the elements of arrays, their lengths, or the bytes of typed arrays. What was loaded from other places stays known, and so does the result of a whole read with several ways. A store or a call without a place changes all.
- **A small loop with hunches has a _steady lane_**, which is a second copy for the rounds behind one that has called nothing. It still knows what that round has loaded and checked. So invariant work leaves the loop, although nothing is ever moved ahead of its condition. The copy is only kept if it saves 15% of the loads and tests.
- **Built-ins that only compute are in line** behind a test of the callee: `Math` and the tests of `Number` (`math.ts`), and the methods of `DataView` and `Buffer` for one number (`binary.ts`). Without a profile that goes by the name. `Math.sin` and the like are calls that write nothing.
- **Any other loop that counts is emitted twice** (`loops.ts`), first for counters that start as integers.
- **Elements of typed arrays are read and stored in line.** Without a profile, an access has ways for the kinds that the source nearby makes. A NaN that is read takes the slow path, since its box could be a reference.
- **A switch over integers is a table**, or with a profile a search by weight, since `split.ts` cannot move the targets of a table.
- **A comparator that only subtracts is not called** for an array of numbers without NaN and -0 (`direction.ts`).
- **A closure or a literal in the frame is filled where its address is needed**, if nothing writes to it. Inlined code reads its parts from registers.
- **A literal that is only taken apart is never made** (`scalars.ts`), also as the result of an inlined function or of `filter` before `length`. Its fields are variables, and a flag says whether the register has a real value instead.
- **The profile orders the blocks of the prelude too** (`leanings.ts`, `--without leanings`). A branch that the processor has forgotten is expected to fall through. The prelude's calls to the runtime have to stay indirect: a sealed build shuts out the world through that table.
- **Only some functions check the stack** (`--without recursion`). Each cycle of calls has one that goes forward in the source or through the runtime, and only those need it. The back end can then leave out the frame.

### Predictions

Without a profile, `src/parts/predict` guesses what one would show (`--without predictions`): the kinds of values, the objects that an access meets, the functions that a call goes to, and roughly how often a function runs. It is a flow analysis of the whole program that leaves out what it cannot follow. So a prediction is never a proof, and code that relies on one has to check.

1. **Each function is summarized** as the steps by which values flow through it (`summarize.ts`, `steps.ts`). The helpers do that in parallel.
2. **The solver follows the calls from the modules** (`solve.ts`, `objects.ts`), and keeps a set of things for each local and field. The callers of a function share its sets, unless it is generic, like `map` or `inherits`. Built-ins have models (`builtins.txt`). The solver has a thread of its own, which ends before code is emitted.
3. **Lost values are guessed** (`recover.ts`) by the keys that are read from them. Then the functions that nothing has called are followed too.
4. **The sets become shares** when a function is asked about (`results.ts`, `weigh.ts`). The things that the same code makes are an _origin_. It is weighed by how many of it are likely made, and by whether it has the keys that the function reads.

Everything has a limit:

- **A set is small**, and only its first members flow on. One with more mostly mixes values that have nothing to do with each other.
- **The solver's room and work are in proportion to the summaries.** They are counted and not timed, so every build has the same predictions. If they run out, what was found is kept, and the other functions have none.
- **What could starve the rest has its own limit**: the fields that are copied, and the calls that built-ins such as `bind` and `apply` pass on.

Frequencies (`frequency.ts`) are only good for a rough order, and a function that is only reached by a guess may well be hot. `BUN_STATIC_PREDICTIONS=<regexp>` prints the predictions for the functions with such names.

### Forecasts

Without a profile, `src/parts/forecast` says what one would probably have recorded, by what is predicted of the values. The emitter asks
either through `#factsOf`, and checks both alike, so a wrong forecast costs only time. With a profile there are none.

- **The keys of an instance are found by following it through its constructor** (`instances.ts`), its base classes and the functions that it is given to. Its struct has room for the keys that every instance gets.
- **An instance under construction is expected to have one shape.** An access is then a comparison with a constant, as with a profile, and a run of stores has one check.
- **Other objects are looked up in a _roster_** (`rosters.ts`, `rosters.h`), since subclasses and later keys give them shapes that nobody can name in advance. A roster claims that a shape has certain keys in certain slots, or that it inherits a certain method or getter. Like a column, it has an entry for the low bits of a shape's address. The slow path tests the claim and then enters the shape. All accesses of a function to such an object share one check, and have constant offsets.
  Unlike the claims about a named shape, those of different rosters do not fail together. A roster takes about 50 bytes. A unique shape is entered once it is watched, and forgotten with the memos of its keys.
  The entries of different rosters overlap, so they can evict each other. The first 512 lie further apart. A _learning_ roster finds the slots of its keys at run time.
- **A call that may go to one of several inherited methods uses a _menu_,** which has the method that each shape inherits under one key. Only instances of structs get on it. Others have the site.
- **`instanceof` remembers frequent answers** by prototype and function (`descents`). It watches the prototypes, and a change that could alter an answer empties the table. Since watching takes memory, only one miss in 23 is noted.
- **A read whose shapes have the key in different places uses its column.** Where nothing is predicted, it has a site. So has one that also meets objects of unknown origin, such as JSON, beside a literal.
- **An access to an element has a way for the kinds of arrays that are predicted.** In a short loop, its slow path still has those that it would have had otherwise.
- **A miss is a call,** which costs what a site that meets many shapes does. A class may get no struct, as when it is evaluated twice, so the stores of a constructor and a method or getter in a short loop have a site to fall back on.

### Futures

In parts, what a coroutine needs has one owner, who drops it (`src/parts/futures.ts`, `static_tier/boxes.h` and `steps.h`). Jobs run in the same order and number as with promises.

- **A frame is a box.** It belongs to what it waits for, to the queue or to its generator, and is dropped when its function ends. The next one of its size takes its place. So it is with the reactions of `then`, `all` and `race`.
  A frame is not nested in its caller's, since that would then be as large as its rarest path. It sets its card once when it resumes, so its stores have no barrier.
- **A call that is awaited at once has no promise.** The caller offers its frame, and the callee takes that as its _sink_: it stores its result there and queues the frame. So does `next` of an async generator, which gives a loop the value without a result object.
  If the callee is not known, the offer depends on its description. An error or a thenable turns the sink into the promise that it stood for.
- **A generator that is iterated at once** is dropped with its frame, unless the program has given it a method that would see it.
- **A promise usually keeps one shape,** by which `steps.h` knows it. It has four slots: the state, whether it is handled, the reaction and the value. The reason of a rejected one is in place of the value, and several reactions are in a list.
  Inferred programs have other slots for those, so code for both uses `rejectionOf` and `addReaction`.

Borrows cross a suspension (`coroutines.ts`). A generator holds its operands as an iterator holds its list, and an async function may keep one if each caller up to the owner awaits it at once.
What a coroutine makes and needs across a suspension is a box in a slot of its frame, and is dropped at the first suspension or exit that does not need it.

`--without futures` leaves the promises and the generators to the collector. `test/system/jobs.js` and `futures.js` compare the order of jobs with Bun's, and `--check` overwrites what is dropped.

### Idle parameters

JavaScriptCore keeps the parameters of a function that waits, and programs count on that to keep the target of a `WeakRef`. So in a program that spells `WeakRef` or `FinalizationRegistry`, lowering puts a use of each behind every `await`.
A parameter that no other use can follow is _idle_ (`src/parts/idle.ts`, `splitCoroutine`). Only a weak reference can tell what it holds.

- **The compiler drops one that leads to no weak target or key**, by the solver's facts or the inferred types. Any object that has escaped may be one. A wrong answer can only clear a `WeakRef` early, since nothing reads the slot. Nothing can test it, so a build without trust does not ask.
- **The collector _sifts_ the others** (`static_tier/idle.h`). A frame has a bit for each idle slot, and the marker leaves those for last. The keys of weak tables behind them stay. Nothing can see or change the other dead objects,
  so the slot gets a list of the live ones that they lead to, which keeps the same targets as long as the function waits, also those of later.
- **Sifting has to pay for itself.** A young collection looks at 64 frames and a full one at two more for each page, and at more as long as that frees much. Walks that were in vain may take a sixteenth of the marker's work.

What is left is a walk over each dead object, and some memory that JavaScriptCore keeps too: all that a weak key holds, copies of lists of live objects, the arguments of frames beyond that limit, and in open programs a parameter that is assigned to.

### Prebuilt declarations

A sealed build runs the finished executable once (`src/parts/prebuilt.ts`, `static_tier/prebuilt.h`), so there is no second
evaluator to agree with. Each top-level statement is a step, with a variable that says whether the build has run it.

- **Finding what is left.** A child process tries steps until one calls the outside, makes an error, queues a job, or uses a variable
  that has no value yet or is assigned elsewhere. It then exits, which no `catch` can see. Its parent repeats the steps before,
  skips that one and forks again.
- **Changes.** Between steps, top-level variables hold holes, so the slow path of a read sees who uses them. A digest of a value
  before and after a step shows whether another module has changed it. All its users are then left, which may mean starting over.
  Named imports and top-level functions count as variables. An object is _final_ once its module has ended or has left a statement,
  and one pass at the end finds those that have changed all the same, through an alias or by a later declaration.
  A statement that stores to a final object and changes nothing is run by the build and again by each run. Leaving it would hold up its module.
- **Stores that are left** cannot be tried. `stores.ts` lists the paths that each statement may store to, as data for the build. After a pass, `StaleSteps` resolves those to objects, and
  leaves the steps that have used a variable which leads to one. It knows what they have declared and changed, so one more pass is enough.
  A parameter has a bounded summary of the paths that are stored to. Methods and closures are found in the build's heap, and what they store to is "exposed" to every statement that is left.
- **Withheld variables.** In the bundler's wrapper of a module, a variable's only assignment looks like a declaration, but a statement before it may test the variable.
  So those that follow a statement that is left start as holes, and a run copies in their values as it gets past each such statement (`withhold_variables`, `hand_over`).
- **What is kept.** The image's data replaces the original. The heap is mapped from the file, takes no new objects, and is left out of
  collections but for its weak tables. The changed words of `State` and of the runtime's variables are copied. Those are in
  sections of their own, and `malloc` uses the heap during the build. A word that points at other memory fails the build.
- **Zones.** With a profile, a last pass puts the cells that its runs can reach in front of the others (`static_tier/zones.h`), unless `--without pages`.
- **Limits.** The executable has to be at a fixed address, or nothing is kept. The bodies of CommonJS modules are left. The trial is no
  sandbox for hostile code.

### The system library

A large program nearly always uses files, processes or the network, and its first request costs it the whole engine. So a program in parts gets `runtime/system`,
which `src/system.ts` puts in front of it. That is ordinary JavaScript, compiled in parts too, and each file runs when something that it provides is first used.
A module that the program does not name is left to the engine, and so is a file with a `Spelled` pattern that it does not match (`core.top.js`).

| Layer                    | Has                                                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun's own `src/js`       | `fs`, `child_process`, `net`, `tls`, `http`, `zlib`, `tty`, `readline`, `async_hooks`, streams and `util.inspect`. A `*.build.ts` lists and patches them         |
| `runtime/system`         | What those get from native code. Also second versions of what Bun makes of the engine's objects: `fetch`, web streams, `process`, `Bun.spawn` and some of `Intl` |
| `static_tier/natives`    | Functions of numbers, strings and bytes. They call Bun's own code for files, spawning, compression, images, keys, the verification of certificates and text      |
| `runtime/open/system.js` | The event loop, the asynchronous context, and the accessors that load the library                                                                                |

- **The engine can still start at any time.** What the library lacks, and most invalid arguments, go there. Descriptors stay in the library's `epoll`, which the engine's loop watches as one of its own (`Natives::Guest`).
  So an open socket or a child goes on as it was, and later ones are static too.
- **The library has a profile of its own,** for programs that have none (`--without training`). `src/train.ts` records the programs of `bench/training`, and saves what is about the library as `runtime/system.profile`. That serves both architectures.
  Like any saved profile it only has guesses, so an edit of the library cannot make it wrong. A function that it does not know is compiled as without it. `training.test.ts` fails once it lacks a fifth of what a new one would have.
- **There is one asynchronous context, and it goes along with each message.** Each side has its own chain of stores, in which one link points to the chain of the other. The side that runs changes only its own, and the next message finds or makes the counterpart (`giveContext`, `takeContext`). Nothing is restored after a call. The engine's tasks that stand for those of the program run without a context.
- **An asynchronous call on a local file runs at once, and answers in a later turn.** That is several times cheaper than a thread, but a slow disk blocks the loop.
  `fsync`, large or recursive work, pipes, devices and other kinds of mounts go to a thread. If the machine has such a mount, each path is first followed through the kernel's cache of names, and from there only within one local mount.
  Once the calls of a burst have taken 10 ms more than handing them over would, the rest go to threads. After one that has taken more than 10 ms, all do for ten times as long, and for longer if the disk stays slow, up to 5 seconds (`InlineTime`).
  While the main thread has a listening socket, its own or the engine's, and always in a `cluster` worker, these calls go to threads (`isServing`). Those that overlap then have no order, and 16 that hang hold up the rest. As in Bun, a short `Bun.write`, `exists()`, and a `Bun.file` that is streamed or is a response stay on the loop.
  So does reading all of a file of up to 1 MB whose name and pages the kernel has in memory, and whose time of access stays (`openCached`). That takes Linux 5.12, ext4, XFS, Btrfs or F2FS, and no seccomp filter, so most containers use threads. On recent kernels the user also has to own the file or be allowed to write it.
  In its first second, and after `unref()`, a listening socket of any kind only counts during a turn in which a client has had an event, and for 100 ms after it. Without `unref()`, a client in the queue is enough.
  The engine reports none of this. The tier asks its servers about `unref()`, and looks at the events of its last wait (`lookAtEngine`). Those do not tell clients from the engine's other sockets, so all count once it has had a client.
  The loop copies what a thread has read for a server (`hasServer`), once, and only when its callback is due (`takeFile`). The threads stay about 8 MB ahead of a loop that is copying, but hardly wait for one that is busy otherwise. On AMD they write past the cache while that is faster (`Detour`). A closed or open program does such a read on a thread of the engine, but outside its heap (`readOnThread`).
- **`fetch` is a second HTTP/1.1 client** (`exchange.js`), on the main thread. A call that blocks goes on connecting and sending for it (`hooks.requests`), and a connection that the server has given up before the request is made again.
- **The classes of the web are thin, over states that the library uses directly:** `Fields` for `Headers`, `Body`, `Part` for `Blob`, and `Source` for `ReadableStream`. The public object of a state is only made when the program asks for it. A stream of known content stays a _feed_ until it has a reader, so whatever wants all of it takes it whole.
  Types, forms, `data:` URLs, decoders and compression streams use Bun's native code (`src/runtime/webcore/static_tier.rs`).
- **Both tiers have the modules of the network, and keep a few members the same** (`MIRRORED` in `protocol.js`). Once the engine has loaded one, static code tells of what differs and of each later store (`system/mirrors.js`). Until then its objects are not watched, which would slow them. The engine's objects stay ordinary ones, so once it has run other code, `check_watched` compares their words before static code goes on. A module only counts from when something other than a built-in module asks for it. A store to the engine's `process.env` is passed on at once.
- **The engine gets its own object for one of those,** once. A `Blob` is copied. An unread body, a feed, a form and both ports of a channel move, and their members then call the engine. Of a stream that has begun, the source or sink stays. Its queue and its lock move once static code has let go of them, so a native reader gets each chunk as it is enqueued, and a short queue comes back when static code locks it (`mirrors.js`). Added properties stay static. Once the engine runs scripts, both objects are watched for new ones (`OwnProperties`, `watch_real`). A change to the prototype of an interface is repeated on the engine's. Where AOT has locked that, static code reads the replacement instead (`replacements`). `test/system/web-members.js` compares the lists of members with Bun's.
- **Stdin has one stream and one reader,** which `process.stdin`, the console and the engine share (`standardInput.js`). `fileReader.js` has to follow Bun's `FileReader`: when it reads decides which input is left for others. It also reads other pipes and devices.
  Their locks pause and hold the reader, so these streams have no mirror. The engine gets a native stream that goes on where the static one is (`fileStream.js`).
- **A server of `node:http` takes Bun's own path through its module.** `connections.js` and `responses.js` stand for uWS and the native handles, over the same parser of requests. So they have to follow changes to those.
  The parser lists the events of one request at a time, and never calls back.
- **`Bun.serve` runs Bun's own uWS,** on a loop that needs no VM and never waits (`src/runtime/server/static_tier`). Its sockets are in the library's `epoll` (`us_loop_lodge`), and one timer stands for all of their events (`serving.js`). So a server goes on when the engine starts.
  The parser, the router, TLS and WebSockets are Bun's, and so are the routes of bytes and the heads of those of files. `RequestContext` needs a VM, so `exchanges.js` and `exchange.rs` are a second version.
  Almost any call into uWS can call the program back. So the library knows a server, an exchange or a WebSocket by a number that is never used again, and a stale one does nothing. What the program has not taken of a request's body stays outside the heap (`upload.rs`).
  A server with an option that `serve.js` lacks, such as HTTP/2 or an HTML route, or with an invalid one, is the engine's. If a `reload` needs the engine, a server there takes over the port (`movedserver.js`).
- **`ws.js` is under Bun's own `ws`,** with Bun's reader of frames (`frames.js`, `static_frames.rs`).
- **TLS reads from and writes to memory** (`channels.js`), so it works over any stream. A server's callbacks for names, protocols and keys run inside the handshake (`StaticTLSServers.h`).
- **`node:http2` and DNS have Bun's own protocol code** (`static_h2.rs`, `static_dns.rs`). That returns a list of events and never calls back. `sessions.js` and `resolvers.js` stand for the Rust that gives them to the engine.
- **`Bun.listen`, `Bun.connect` and `Bun.udpSocket` are second versions** (`endpoints.js`, `datagrams.js`). Options that they do not know go to the engine before any socket exists, and `upgradeTLS` gives it the descriptor.
- **`bun:sqlite` is Bun's own module over a second native half** (`sqlite.js`, `StaticDatabases.cpp`, `rows.h`), which has to follow `JSSQLStatement.cpp`. A connection cannot move to the engine, so no call is left to that. The engine has a module of its own, which `Bun.SQL` uses. So does a program that has `Bun.SQL` and may change the methods of `Database` or `Statement`.
  `finalizers.js` releases the connections and statements that have been collected. Their size brings on collections, and so does a lock that one of them holds.
- **`FileSink` and `Bun.write` are second versions** (`sinks.js`, `writes.js`). A sink may keep less than 4 KB until the end of the turn. Those bytes are in native memory, so they are written whichever tier ends the process (`streamKeep`).
- **`Bun.Glob`, `Bun.markdown.html` and the parsers of YAML, TOML, JSON5, JSONC and XML are Bun's own code** (`globs.js`, `markdown.js`, `formats.js`). A parser gives its result as JSON or as a list of tokens (`static_tier_formats.rs`). TOML with a date goes to the engine, which has `Temporal`. So does XML that is given as bytes or with options.
  Bun's writers work on the engine's values, so the library has second versions for YAML, TOML and JSON5, which read the same properties in the same order. That of XML is the engine's. The parser of `Bun.JSONL` is a second version too.
- **The channels of `diagnostics_channel` are static.** For each that has a subscriber, the engine gets one that passes on what it publishes.
- **`websocket.js` is a second client,** with the connections of `fetch` (`--without wss`). `handshake.js` leaves invalid arguments to the engine, and all of `wss:` once that leads.
- **`printer.js` is a second version of the formatter of `console` and `Bun.inspect`,** and `equality.js` one of `deepEquals`. Bun's own are written against the engine's objects, so they cannot be shared. Frames and the differences of assertions come from Bun's code. A class counts as native, with getters that are printed as their values and objects that cannot be cloned, if its functions are in `runtime/system` (`$isOfLibrary`).
  A message is put together before any of it is written. A value that only the engine can print throws `NEEDS_ENGINE`, and the engine gets the whole call. The report of an uncaught error abridges such a value instead.
- **The library and the loader go on with the original of a member that the program replaces,** as native code does (`replaced.js`, `static_tier/replaced.h`). Such a member has no memo, and the library shares no site with the program.
  The functions of modules from `src/js` see the replacement, as in Bun, except of what has a private name there. So does a function whose name ends in `ForCaller`.
  A read that misses looks at its return address. The prelude gets the original too, unless the language lets a built-in read that member for its caller. A program that replaces nothing only pays a test on the slow paths.
- **Once the engine runs, it has the listeners of `process`.** Static code emits an event itself while its own list is the same, which it compares again after the engine has counted a change.
- **Looking at a built-in does not start the engine.** The snapshot has the keys of the global object and of modules, and a function for each that the engine's has, which makes a request only when it is called.
  `loading.js` fails to find a package by itself where no directory could have it.
- **An invalid argument gets its error from the library** if `refusals.js` knows both the function and the fault. It looks at a call only once that is on its way to the engine, so a valid call pays nothing.
- **`Intl` gives ICU the skeletons that JavaScriptCore would.** Any locale or option that it does not know makes the engine's object, which also has the members that the library lacks.
  Plain options are only resolved once (`withRecent`), and the usual American numbers and dates need no ICU (`formats.h`).
- **`files.h` answers `stat`, `lstat`, `readlink` and `realpath`** of an ASCII path with the system call and nothing else (`--without paths`). No answer is kept.
  Opening a path without following links would confirm it as its own real one in half the time of asking `/proc`, but would miss its spelling in a directory that ignores case.
- **Patterns that the build could not compile go to Yarr's interpreter**, which needs no VM (`static_tier/patterns.h`).
  `new RegExp` of a source that has come before copies a kept pattern (`kept_patterns.h`). The objects of named groups have their shape in advance (`group_names.h`).
- Such a program starts after Bun has set up the process and parsed its options, not before the initializers. So an option that native code reads holds without the engine. With no options, it starts before Bun reads its payload.

#### The precompiled library

Even the smallest program in parts has 1.4 MB of the library. So `bun run build` compiles all of it once (`precompile.ts`), and a build only links the files that it has (`--without precompiled`).
It is not used with an option that changes the library's code, such as `--sealed`, `--record`, `--profile`, `--check` or `--allow-code-from-disk` (`canLink` in `system.ts`).
That only saves time: the library has the same layout and the same code if it is compiled with the program, as it is for `BUN_STATIC_VERIFY` and `BUN_STATIC_AUDIT`.

- **Each file is a part, and has the same position in every program.** Ids, claims and spans are positions, so none of them has to be rewritten. A comment fills the place of a file that is left out.
- **Nothing in a file depends on the program.** `$optional` and `import.meta` become calls of functions in front of the files, which are compiled each time. Predictions are not used in it.
  The code has a second variant for programs with time limits. The two builds must agree on all else, which finds most new dependencies on the program.
- **A helper reads the result of a step instead of taking it** (`parts/precompiled.ts`): the scan, the lowered functions, their summaries, and the machine code of each batch.
  The linker does not know of that. It is asked for the same links in the same order.
- **The back end knows nothing of relocations** (`parts/relocations.ts`). Each batch is translated with four sets of addresses, and what differs must be explained by a link and an offset.
- **A function is compiled for the program after all** if it has no such explanation, if the emitter looked at a file that the program lacks, or if the back end might treat its addresses specially: one is missing, two are equal, or one has a shorter encoding.

#### Cryptography

The library checks the shapes of the arguments, and leaves any that Bun would convert or refuse to the engine. Whether a key, a signature or a tag is valid is decided by Bun's own code:
ncrypto and `KeyObject::parse` for `node:crypto`, WebCore's algorithms for `crypto.subtle`, and Rust for passwords and tokens. Such failures need no engine.

- **No key needs a finalizer.** A `CryptoKey` or an asymmetric `KeyObject` is a Buffer that is encrypted with a key of the process, since the heap does not wipe what it frees or moves (`SealedKeys.h`).
  The 64 that were used last stay parsed. The state of a digest is a Buffer too, so only a cipher has native state.
- **A key or a cipher that gets to the engine becomes the engine's own**, by `Natives::offer`. A key that is not extractable stays so.
- **Asynchronous work goes to a thread** if it has an asymmetric key, a password or more than 80 KB (`LARGE`). The rest runs at once, and mostly answers in a later turn.
  `subtle.digest` takes no thread at any size, since the copy for one would take about as long. Nor do `subtle.generateKey` and the `hkdf` of `node:crypto`.
- **The classes that are streams come from `src/js/node/crypto.ts`.** They only load `node:stream` when something looks beyond their own prototypes.
- **The engine has** `DiffieHellman`, primes, SHAKE, BLAKE2s, DSA, the raw formats and the post-quantum kinds of `KeyObject`, encapsulation, `getPublicKey`, what is deprecated, and cloning or printing a key.

### Units

A unit's function object and the variables around it stay static, and the engine reaches them through requests. The compiler does not know which code is hot, so it moves nothing for speed.
The `aot` rule is for a dependency that mostly talks to the engine. A program that has such a rule uses the engine's modules.

A profile also orders what AOT compiles: the half of the bridge, built-in modules and workers (`parts/orders.ts`, `--without order`).

### The bridge

A message is a flat list of numbers and strings, followed by a switch of stacks. Each side serves requests while it waits for its reply, so calls nest in both directions.
`static_tier/bridge.h` converts the values, keeps the tables, and does reads, stores and calls itself. `runtime/engine.js` has the other requests. An element, a data property that was read before, and the value of a fulfilled promise need no request (`services.h`).
A job settles the engine's copy of a pending promise, and the reactions of that copy then move to the front of the engine's queue, among those that static code has added since (`reactions.h`). For that, each static one notes which of the copy's was the latest. A promise that crosses between its settling and that job settles its copy at once, and another promise holds the earlier reactions for the job.
Neither do `readUInt32LE`, `getUint32` and their kin. On an array of more than eight elements, static code runs `map`, `forEach` and six others itself (`walkHost`), and a stack trace lacks their frame.

| Value                                                    | Crosses as                                                                                                     |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Primitive                                                | A copy. Symbols keep their identity                                                                            |
| Host object                                              | A handle. Each access is a request                                                                             |
| New result of `.json()`, `.bytes()`, a query or a parser | A static copy, if the source spells such a call. `GIVERS` lists the functions that keep no reference to theirs |
| Static object                                            | A `Proxy` whose traps are requests. Its state stays static                                                     |
| Static array                                             | A `StaticTierArray` in front of such a proxy, since native code does not take a proxy for an array             |
| Static error                                             | Likewise a `StaticTierError`                                                                                   |
| Static typed array                                       | A real one over the same bytes                                                                                 |
| Static date, pattern, promise, URL or timer              | A real one, made from its state. In an open program it also gets the prototype and the properties              |
| Static event, event target, signal or hash               | A real one, which has the state from then on (`realOf`)                                                        |
| Built-in                                                 | The path by which the engine finds its own                                                                     |

Bun's printers, its deep equality and its serializer read an object's internals, so they ask for a wrapper's **likeness** (`BunStaticTierLikeness.h`): a shallow copy of the right class, which keeps its identity and crosses back as the original.
That of a plain object takes one request (`literalSender` in `runtime/host.js`). Its size counts towards the next collection.
A getter may change what has yet to be cloned, so the serializer takes the members of a likeness in runs that end where code may run (`readerOf`).

A built-in that static code has too must be recognized when the engine sends it. Looking up all of them at the start would load most of Bun's modules. So each has a **mark**, which is the name of its class or else its longest key, and is looked up when something with that mark first crosses (`identify`).
All are looked up before the program changes one or gets another realm, and before the engine can run any code but Bun's own, which might put a polyfill in the place of one.

A global variable of the program is told to the engine at each store. One that the program sets often becomes an accessor there, and one that the engine's code sets often moves there (`lendGlobal`).

The engine reports no stores. So once it may run evaluated text or code from disk, `static_tier/changes.h` **follows** its global object, and the built-ins and modules that static code has versions of (`followAll`). A closed program does without that.
Watchpoints tell of most changes, and the few words that they do not cover are compared at each switch. Static code hears of a change before it goes on (`tell_changes`), and makes it to its own version (`takeChange`). [README.md](README.md#limits) has those that it cannot make.

Each side keeps what it has sent in a table. An exposed object is released when its wrapper is collected, and the bridge forces a collection when the tables or the static heap have grown.
A handle is released when only the table still has it.
For cycles through both heaps, the forced collection first asks which static objects only the tables hold (`trace_listed`), and copies the edges among them into the engine's heap. Its collector then decides for both.
A closed program that has shown no such cycles only asks once its heaps have doubled and it has more wrappers, or more handles as weak keys (`doesWithoutTrace`).
Those objects may be most of the program's state, so the graph is first reduced to the paths among what is in the tables (`LooseGraph`): a cycle becomes one node, and so does all that only one node leads to, and dead ends are left out.
While the heaps are small, this happens much sooner, if a young collection leaves much in the tables. The size of what survives puts off the next one, so that tracing takes about a tenth of the elapsed time at most. After one that has freed little, the tables have to grow twice as much (`pace` in `runtime/engine.js`).
A busy server gets several such pauses a second, so they are kept short: the program goes on a little between the young collection, the full one, and the engine's sweep.
A wrapper that an addon has tied something to stays as long as its object (`anchor_wrapper`).
A buffer that static code gives to `ptr` of `bun:ffi` stays while the caller's frame does, as in Bun (`keep_addressed`). A frame that makes a tail call does not count. The latest megabyte of small ones stays until the turn ends (`keep_recent_bytes`), and the functions that lead to `ptr` [hold their variables](#held-variables). With `bun:ffi`, an object of the program that may lead to bytes is no value and is not on the stack, so that it keeps them.
With `node:vm`, a wrapper may hold a whole context, so the growth of the heap of the engine forces a collection too.
Any code but Bun's own may make wrappers weak keys, or give them private fields. Once the engine gets some (`note_source`), those that it has tied so stay in the same way (`anchor_tied`). If there are too many, or with `node:vm`, only a **joint collection** takes wrappers (`joint.h`, `relieveJointly`).
It marks the static heap without the tables, copies the paths among what is left into the engine's heap, and collects that. Either half may be young, and takes what is old for alive, so that short-lived cycles and contexts go without a look at a large heap.
A wrapper stays with its static object only if a new one could be told from it: if it is a weak key, has private fields or can be called. A full trace that the growth of a heap has not forced takes up to three entries that lead to very much for alive.
Any program, also a closed one, changes to joint collections once its tables keep growing next to a heap that takes about 10 ms to mark. The static half of a full one is not incremental.

Static code runs its own jobs, ticks and timers until the first request that is more than an `ask`. From then on the engine runs the event loop, with an entry of its own for each static job, tick and timer.
While it has no other microtasks, static jobs run one after another without a switch.

With the system library, the engine hears of less:

- **Timeouts** stay in the static heap, and the engine only knows when the first is due.
  `AbortSignal.timeout` only leaves its time with the loop, and the signal asks whether that has had its turn. The loop keeps the signal itself while something listens to it or once the engine has it.
- **Immediates** stay in the static queue. One entry of the engine's stands for all that were made between two switches, so both kinds keep their order.
- **When the engine gives static code a turn,** it says whether it has ticks or jobs. If not, static code runs its own, and goes on with its next timer or event, up to its first request (`finishAlone`). The engine then ends the turn. If the request came from a job, it begins with the other jobs.
- **The engine's ticks and jobs have no request below them,** as they have no script below them in Bun.
  So to run them in the middle of a turn, static code replies early and leaves its stack as it is (`pauseTurn`). The engine's loop runs them, and then resumes it (`Guest::finishTurn`). The entry and a timer that the engine has can pause too.
- **The turn in which the engine starts** goes on where it was. Static code serves the rest of its events and timeouts itself, and tells the engine which other steps are left (`Rest`, `run_static_entry`).
  That works because the static loop has the steps of Bun's: `drainJobs` follows `Run::start`, `runBatches` follows `EventLoop::tick`, and `runTimers` follows `auto_tick_active`. They decide when a rejection counts as unhandled, and what still runs after a fatal error.
- **Work that Bun does on another thread** is often done at once. Its callback is then a task (`soon`) that comes behind the next immediates. Unlike an immediate, it does not keep a loop going that has failed.
  While the engine leads, a task of its own runs them (`runTasks` in `StaticLoop.cpp`), and the events of `fetch` too. If some have arrived when a timeout of either tier is due, the turn ends first (`putTasksFirst`).
- **A dispatch** whose target crosses in a listener is finished by the engine, from the next listener on (`finish_dispatch`).
- **An event crosses without its target**, which would be 10 to 50 times slower from then on. It holds a function instead, which the getters in `Event.rs` call when the engine first asks. The static dispatch goes on, and exchanges the event's flags before each listener (`followDispatch`). A target crosses anyway once too many of its events do, or when many new targets need such a function (`Debt`).

Once an open program uses `node:vm`, which native code reports before it makes a context or sets a time limit, three things change. Wrappers are left to joint collections, since a context is found by one. A timeout unwinds the static frames above it by failing their requests.
In the parts of a program that names `node:vm`, the limit of the stack is a variable, which loops check too. The engine raises it while it wants to terminate (`setStaticStackLimit`), and the program's handlers then pass the exception on. The runtime's calls of accessors and bound functions look at it too (`call_at_limit`).
In open programs as well, so do the loops of built-ins over iterators, array-likes and sparse arrays (`stopIfLate`). They only stop 100,000 turns or 200 ms of CPU time later, since the system library uses them.
And `BunStaticTierGuard.h` does a script's reads and stores in the script's own realm, so that the traps hand it nothing of the main one.
It hands out the usual trap only for an object that is known to inherit from the main realm's `Object.prototype`, which takes one request for each new wrapper.
Plain objects and arrays say so as they cross, and that holds until any exposed object changes its prototype.
For the same reason, a copy or a likeness has no prototype of the main realm where its object has none.

The resolving functions of a thenable belong to the realm of its `then`. If that is another one, they are native functions of that realm, which pass the outcome to static code at once (`callThen`).
The engine also binds the functions of another realm, since it does not find a realm past a wrapper. It does not where a bound value crosses as a copy, which would go stale (`sendBound`).

### Held variables

An address does not keep its buffer, and compiled code forgets a variable at its last use. So in a program with `bun:ffi`, the variables that may own such bytes stay until their function returns.

- `src/addresses.ts` starts at `ptr` and at the native functions that take a pointer. It follows aliases, callers, methods, getters and the parameters that get such a function. Variables go by their scope, and properties by their name. The nearest callers come first, and a budget ends the search.
- Such a function holds its parameters, its closure, the operands beside such a call, and the variables that statements link to one. Each store to those also goes to a word of the stack, which the collector scans. So it needs no way to a return. The function is not inlined. Those of a module are global.
- A coroutine stores them again behind each suspension, which puts them in its frame. Fewer qualify for that (`isHeldWhileWaiting`), and a local one has to be read later or be given to `ptr` itself (`needsLaterRead`).
- A closure that may have an address also captures the variables of the closures beside it that take one (`shareHeld`).
- Inference drops the stores of what cannot lead to bytes. A function that only makes such calls in tail position holds nothing, nor does a file with `owned` fields.

### What a request costs inference

In an open program, whatever crosses escapes, and that is all. The rest of this section is about closed ones.

The static half is ordinary prelude code, so inference sees what the engine can do. There are three ways to call it. **Use the first that is enough.**

| Call                | Arguments               | Result                                           | Effect on types                         |
| ------------------- | ----------------------- | ------------------------------------------------ | --------------------------------------- |
| `ask`               | Primitives              | A string                                         | None on the program's objects           |
| `showTo`            | Read during the call    | Anything, unless the caller narrows it           | The arguments' classes become reflected |
| `forward`, `engine` | Kept, changed or called | Any primitive, host object or **exposed object** | Each exposed slot may hold any of those |

The last feeds on itself. A result flows into generic code, a call on it exposes more arguments, and soon most classes are in most types.
One such call on a path that never runs can exhaust inference.
So a static API narrows what the engine answers for unusual input, and `followInEngine` does that for a promise.

## 10. Annotations and signatures

The README has their syntax. They follow one rule: **a false annotation must not break memory safety.**

Those of `index.ts` are checked during the build or at run time. A type in a signature file becomes a run-time check that narrows the value, which keeps types from mixing in a
dependency without editing it.

The intended author is a tool or a model that reads `--explain` or `--propose`. The files in `bench/signatures` were written for the benchmarks.

### Annotations in parts

Once an object escapes, the solver has to assume that anything is stored in it. A declared struct moves that question to the stores: **the object itself refuses what its declaration lacks**, whoever asks.

| File                            | Does                                                           |
| ------------------------------- | -------------------------------------------------------------- |
| `src/parts/annotations.ts`      | Reads directives and signatures, and lays out the fields       |
| `src/parts/declared.ts`         | Lowers to `cast`, `packed`, `construct` and `init`             |
| `src/parts/records/declared.ts` | Checks `owned`, and turns its uses into those of hidden fields |
| `static_tier/declared.h`        | Enforces the rest, or notes what would hold                    |
| `src/parts/proposals.ts`        | Picks what to observe, and prints it                           |
| `src/parts/loans.ts`            | Checks `borrowed` with the prover of [ownership](#ownership)   |

1. **The header names the struct, for good.** The fields follow the `Body` or its decoy, whatever becomes of that, so one comparison proves their offsets and types. Only an executable that observes unpacks a declared object, and it has no such code.
2. **Code that does not know of packing cannot reach a field.** The shape lists each as an accessor, and the slots are a shared list of accessors that throw. So a shortcut that has been overlooked is an exception and not a wild store.
3. **Each store into a field follows a check of the type**, unless the solver has proven it: `#cast` in the emitter, and `write_field` for all else. The collector takes a half for a reference on that ground.
4. **Nothing sees an instance before it has all fields.** Until then they are zero, which their types may lack. `Prologue` proves that from the syntax.
5. **A `DECLARED` shape changes by private names and by sealing alone.** That covers instances and prototypes, and lets the solver treat both as frozen.
6. **A reference to an owned struct is its owner**, whose hidden fields it has become. So nothing points into a cell, and a borrow cannot dangle. The unification of [records](#records) proves that no code can tell, for which such a file is a part of its own.
7. **The runtime keeps no packed object, and no value, that it refuses.** So the prover of ownership takes `packed`, `construct`, `init` and `cast` for their ordinary forms, and such an object may be in registers, a frame or the region. Not so with `rare` fields, whose cell is in the heap.
8. **The objects of a struct share one `Body`**, which `body_of` finds, so they refuse private names and sealing too. In place of a shape they have a `DECOY`: it has no keys, no cache has it, and C++ takes it for exotic and unique.
   **Code that skips `body_of` must not use the prototype or the slots unless it has tested that word, or has ruled out accessors or `DECLARED`**, because fields are there.

The solver keeps an object for each site, as usual. A `cast` of an unknown value gives the instances that have escaped, and a read of their field is a `cast` again. A private field has a hidden key, so what it holds need not escape with the instance.
Without a proof, code compares the header that the profile has seen, or those of the few structs that have the key, or else calls the runtime.

## 11. Invariants

Generated code trusts the analyses, so a mistake in one is memory corruption. There is no formal proof. The code of parts has a verifier for its
loads and stores (`src/parts/audit.ts`) and one for its owners (`drops.ts`), and the runtime has one for reentry (`test/reentry.ts`). Inferred code, which includes the prelude, only has testing under `--check`.

1. **A type covers every value that can arrive.** That includes values that C++ stores or returns, and a key with two spellings, such as `undefined` and `"undefined"`.
2. **Whatever depends on a fact subscribes to it** with `#read`. Otherwise the result depends on the order of evaluation.
3. **`written` in `src/plan.ts` names every slot that an instruction may store to.** Borrows and value classes rest on it.
4. **A loan's path names the slot that the value really came from.** If that is unclear, the load has to be owned.
5. **`arm.safe` is about storage.** The `length` of a sparse array proves nothing.
6. **`mayThrow` covers whatever can set the exception flag.**
7. **An in-place change comes after every check that can refuse it.**
8. **A double from raw bytes is purified** before it becomes a `V`. A `NaN` with another payload would be a pointer.
9. **A `$c_` function trusts its arguments.** Generated code only checks that a string or a typed array is one. The prelude checks the rest, after any conversion that can run the program's code.
   Its own arrays may be dynamic, and then have the program's methods, so what makes instructions for the runtime uses `addTo`.
   The analyses take it to keep and overwrite no reference. One that does needs a case in `Emitter.shared`, as `host_bytes` has, or in `written`.
10. **String routines may read 16 bytes at a time past a string's end**, so the heap and the image end in padding.
11. **A message is never left half written.** `"use reserve"` gives the bridge more stack than its callers have, and all of the prelude has that during a message.
12. **No type has both a dynamic class and another class of objects.** A visible property of a dynamic object, and an argument of an entry, is never of another class.
13. **An instruction that may reach a hook, an accessor or an entry is marked `"runs"`.** It ends every loan that a store could end, and may throw.
14. **A cache keeps its prototype alive, and a watched shape is not reused** until every cache has been cleared.
15. **No JavaScript of the engine runs while a message to the program is being written**, and nothing allocates in its heap on the program's stack.
16. **Everything from `STACK_BOTTOM` to `mapped_end()` can be read, and that never falls.** Hoisted loads rest on it. A page there may be read-only or given back with `madvise`, but never unmapped or `PROT_NONE`, so there are no unreadable guard pages.

## 12. Decisions, and what was rejected

| Decision                                                                    | Reason                                                           | Price                                    |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------- |
| Inferred owners and a collector, not a borrow checker that rejects programs | Existing packages alias and mutate freely                        | Most classes of a package are traced     |
| Start the engine lazily                                                     | An empty AOT program takes about 30 MB, several times the target | A second implementation of the built-ins |
| Layouts of its own, not `JSObject`                                          | Four-byte headers and references, and values in place            | Sharing an object needs a wrapper        |
| Fixed addresses                                                             | 32-bit references, and no relocation                             | Little ASLR, one thread, 22 GB           |

| Tried                                                                                         | Outcome                                                                                                                                             |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generating C for clang                                                                        | The first prototype. It needed a C compiler and had no engine. B3's code took 13% more CPU at the switch, and being inside Bun adds a few MB        |
| Inlined copies that call the function again when a check fails                                | Removed. A missed store makes an effect happen twice                                                                                                |
| Restarting the program in AOT on an unsupported path                                          | Removed. It cannot work after the first output                                                                                                      |
| Plain `bun compile` for a program that could not be closed                                    | Removed. It was always right and as fast as AOT, but no large program was static at all                                                             |
| Moving each function with something unsupported to the engine                                 | Replaced with dynamic objects                                                                                                                       |
| Copying arrays for a list of native APIs                                                      | Each new API broke. `StaticTierArray` replaced it                                                                                                   |
| Splitting whenever it is possible                                                             | `long` ran 27 times slower than AOT, because its loop calls WebAssembly                                                                             |
| Compiling a closed program in parts, for the system library                                   | Scripts that mostly do input and output took a third of the time and memory, but loops took 3.8x of AOT, and packages gained nothing                |
| Full sparse arrays by default                                                                 | Code with `new Array(n)` ran up to 20 times slower. Counters need the `sparse` rule                                                                 |
| B3 and Air                                                                                    | Replaced by AOT's back end, which needs a quarter of the CPU time. On 46 closed benchmarks on x64, its code is 14% smaller and takes 4% more cycles |
| B3's loop versioning and unrolling, more register allocator options, a doubled inlining limit | No gain on the benchmarks                                                                                                                           |
| In parts: a moving nursery                                                                    | Not built. Most collections come amid a job, where the prelude and the runtime rely on fixed addresses                                              |
| Cheaper overflow checks on loop counters                                                      | No gain on crypto or navier-stokes                                                                                                                  |
| Limiting copies by the number of callees along a context                                      | Inference gave up as before                                                                                                                         |
| Loans that outlast dynamic reads, a larger `MAX_CLASSES`                                      | Under 1% on 14 open programs                                                                                                                        |

## 13. Weaknesses of the design

More fixes of the present kind will not remove these.

- **A dead sum keeps the room behind its left operand.** A loop that reads all of `s + a` and then appends something else to `s` copies it each time, as in the engine.
- **In a small program, most of the memory saved is the engine that did not start.** It is lost at the first request. The benefit of the layouts shows in programs with large heaps, such as those of `bench/programs`.
- **Ownership is a small part of the CPU gain.** Values, stack allocation and drops together save 8% on `bench/`.
- **Falling back finely and being fast conflict.** A request takes 0.1 to 0.3 microseconds, and the compiler does not know which code is hot. A split program can lose to AOT in both time and memory.
- **Dynamic code is slower than AOT.** It has no tag for integers, and does not inline through a dynamic call. Escaping spreads, so in an open program most objects are dynamic.
- **Precision is global.** One line in a dependency can keep the program from being closed. One in parts gets only the solver's proofs, and only if it is sealed. Nothing is incremental.
- **Proofs rest on models that are written by hand.** A mistake in one is a memory error, or removes code that is needed. `drops.ts` checks one function at a time, and trusts the summaries of the others.
- **The system library has to follow Bun.** A patch that no longer applies fails the build, but only tests notice a change to a native binding or to `fetch`.
- **Fidelity rests on a second standard library and a list of known differences.** Each review and each new set of tests has found more.
- **The checks miss bugs, most of all the compiler's.** In a blind trial, the fuzzers of `test/harden` found 20 of 26 planted bugs, but only 2 of the 5 in the solver and the optimizer. Each review has found memory errors that the fuzzers missed.
- **It is barely hardened.** The code and the data of the build are at fixed addresses, the [mitigations](#mitigations) are modest, and data alone can fill the heap or take quadratic time. Do not give it hostile input.
