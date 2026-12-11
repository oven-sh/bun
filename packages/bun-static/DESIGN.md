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
9. [Falling back](#9-falling-back)
10. [Annotations and signatures](#10-annotations-and-signatures)
11. [Invariants](#11-invariants)
12. [Decisions, and what was rejected](#12-decisions-and-what-was-rejected)
13. [Weaknesses of the design](#13-weaknesses-of-the-design)

## 1. Goals

AOT (`bun compile`) removes the JIT, but its programs still start JavaScriptCore and keep their objects in its garbage-collected
heap. The static tier decides types, layouts and lifetimes during the build, as a Rust compiler does, so that a program needs neither.

| Requirement                                                                                                   | State                                                          |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Compile unmodified JavaScript and TypeScript. Annotations may help, and need not be pleasant to write by hand | Met for a subset                                               |
| Make machine code with the existing x64 and ARM64 back end, with no C compiler                                | Met, on Linux with glibc                                       |
| Fall back from static code to AOT to the interpreter. `--strict` makes that a build error                     | Met, but `--strict` aborts where the need depends on the input |
| Fall back for one operation or function, never for the whole program                                          | **Not met.** About a third of untuned packages go to AOT whole |
| Keep static objects out of the collected heap, and wrap them when the engine needs one                        | Met with a `Proxy`. Only arrays have a cell of their own       |
| Never abort on, or change the result of, a program that Bun runs                                              | **Not met.** The README lists the cases                        |
| Match the first prototype: 0.59 of AOT's CPU time and 1/17 of its memory on 28 packages                       | 0.60 and 1/9. CPU gains on untuned code are much smaller       |
| Be part of `bun compile`                                                                                      | **Not started.** `cli.ts` is the only entry                    |

### Terms

| Term           | Meaning                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------- |
| engine         | JavaScriptCore and the rest of Bun, running code that AOT compiled                                        |
| host object    | An object of the engine. Static code has a handle to it                                                   |
| class          | A set of objects that inference does not tell apart, with one layout. Not a JavaScript `class`            |
| instance       | One specialization of a function. Not an object                                                           |
| slot           | Somewhere that has one inferred type: a field of a class, its elements, a parameter, a result or a global |
| arm            | What an instruction does for one part of its operand's type                                               |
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
Snapshot     run the initialization                              snapshot.ts, postpone.ts
  ▼
Inference    types and callees, on SSA made on demand  ◄──┐      infer.ts, lower.ts, ssa.ts
  ▼                                                       │
Plan         layouts, values, regions, cycles             │      plan.ts
  ▼                                                       │
anything unsupported? ── move it to the engine ───────────┘      engine.ts
  │          └────────── cannot be moved: plain `bun compile`
  ▼
Ownership    borrows, moves, stack allocation                    ownership.ts
  ▼
Emit         low-level IR, and the heap as bytes                 emit.ts, image.ts
  ▼
Linearize    inlining, one B3 value per line                     linearize.ts
  ▼
B3           machine code                                        `bun --static-tier --assemble`
```

The output is an ordinary Bun executable with the image appended, so it is as large as Bun. If anything can reach the engine,
that executable comes from `bun compile` of the bridge and the units.

At run time:

1. Before it sets up JavaScriptCore, Bun's `main` checks for an image (`src/runtime/cli/static_tier.rs` of the repository).
2. `BunStaticTier.cpp` maps the image at a fixed address and runs it on a stack of its own.
3. If the program never needs the engine, the process exits there.
4. Otherwise the program is suspended and the call of step 1 **returns**. Bun starts as usual and runs `runtime/engine.js`, which takes the pending request.
5. From then on the two stacks take turns on one thread.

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
cyclic D, 8 bytes
  a cycle may be closed in <top level>: `b.peer = a`
```

`P` never changes and is never compared, so it is stored inside `L`. `L` can point at another `L`, but only its constructor
sets `next`, so it forms no cycle. `l` is moved into the new node, so nothing takes a second reference. Only `D` needs the collector.

## 3. The snapshot

Most of what makes JavaScript hard to analyze happens while modules initialize: prototypes are assembled, mixins applied and
tables built. The compiler runs that code instead of analyzing it.

The prelude and then the program run in a fresh `node:vm` realm, one top-level statement at a time. Host APIs are stand-ins, and
using one stops the run. So do calling an async function or a generator, an exception, and a time limit. The statement that stopped has
half changed the heap, so the statements before it run again in another realm. They are `done`, and the `rest` is the program's `main`.
Later declarations of functions and simple classes are moved up into `done`.

The source is instrumented so that each closure registers its syntax node and an `eval` in its scope. That is how the compiler reads captured variables.

The resulting objects are immortal, but not immutable. A field or variable that no run-time code assigns is a constant, which is what turns
method lookups into direct calls.

**Where the snapshot stops decides how well a program compiles.** Classes and prototypes that are made at run time have only limited support,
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

There is no "any". The worst type is a long list of classes.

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

When `MAX_WORK` or `MAX_INSTANCES` is passed, inference gives up and the program goes to AOT whole. The two usual causes are a shared helper, such as a deep clone, that mixes unrelated types,
and a value from the engine (section 9).

## 5. Memory management

Reference counting is the base. The rest is proofs that remove counts, allocations or the collector. A failed proof costs time, not correctness.

| Strategy | Decided for each | In             | Condition                                                                                                                      |
| -------- | ---------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| value    | class            | `plan.ts`      | Small, never written after construction, identity never observed, and in no union except with `null`, `undefined` or a boolean |
| region   | class            | `plan.ts`      | Made inside `region()`, and not returned, thrown, or stored in anything that outlives it                                       |
| stack    | allocation       | `ownership.ts` | Not stored, captured, returned or merged with another value, here or in a callee                                               |
| unique   | class            | `emit.ts`      | No generated code takes a second reference                                                                                     |
| counted  | class            |                | The default                                                                                                                    |
| cyclic   | class            | `plan.ts`      | Could not be proven free of cycles                                                                                             |

### Borrowing

Rust can borrow because it forbids changing what is aliased. JavaScript allows that, but the compiler knows every store in the program.

1. Each slot that can hold a counted reference gets a bit.
2. Each instance gets the set of slots that it or its callees may overwrite.
3. A loaded value starts as a **loan**. Its `path` is the slots that it was loaded through, and its `owners` are the owned values at the start of that path.
4. Using a loan keeps its owners alive.
5. If anything may overwrite a slot on the path while the loan is live, the value becomes owned and its load takes a count. This repeats until every loan holds.

```js
const c = node.child; // A loan from `node`, through the slot `child`.
visit(c); // No count, unless `visit` may store to `child` of some object of that class.
```

A parameter is borrowed unless the callee stores it, in which case the caller passes ownership. An owned value is moved or released at its last use.
A function that only returns loans from its arguments or from globals lends its result.

The check is by slot and not by object. Code that rewires a linked structure therefore pays for nearly every count.

### Cycles

A new object can only point at older ones. So a cycle needs a store **after construction** along an edge inside a strongly connected component of the graph of which class can hold which.
Classes of such a component are cyclic, and so are those that lie between two of them. If there are none, the collector never runs.

Cyclic classes are allocated from pages of their own. When the heap has doubled, `collect_cycles` in `static_tier/heap.h` does this:

1. Subtract the references that those objects have to each other.
2. Whatever still has a count is held from outside. Mark from there, and restore the counts.
3. Free the rest.

It needs no write barrier, stack map or stack scan. It does stop the program for a walk over every cyclic page.

Destructors are generated per class. Past a fixed depth they queue their work, so that a long list does not overflow the stack.

## 6. Representation

### Address space

Everything is in the low 4 GB, so a stored reference is 32 bits, and the image needs no relocation (`static_tier/layout.h`).

| Address      | Contents                                                            |
| ------------ | ------------------------------------------------------------------- |
| `0x50000000` | The snapshot's heap, copied on write                                |
| `0x58000000` | Machine code                                                        |
| `0x5b000000` | Allocator state, and the table of runtime functions                 |
| `0x5c000000` | The program's stack, 64 MB. Objects on it need 32-bit addresses too |
| `0x60000000` | The heap, 2.5 GB. About 500 MB under AddressSanitizer               |

The heap has pages of 32 KB, each with cells of one size and a free list. Anything above 8 KB takes whole pages.

### Values

Each value gets the narrowest representation of its type.

| In a register    | Stored                    | Holds                                                                    |
| ---------------- | ------------------------- | ------------------------------------------------------------------------ |
| `B`              | 1 byte                    | A boolean                                                                |
| `i64`            | `i32` if the range allows | An integer                                                               |
| `f64`            | `f64`                     | A double                                                                 |
| `N`              | `N32` if the range allows | An integer, or a special value such as `undefined` or `NaN`              |
| `P`              | `R`, 4 bytes              | A pointer, or 0 to 4 for `undefined`, `null`, `false`, `true` and a hole |
| `V`              | 8 bytes                   | Anything: a `P`, or the bits of a double plus 2^32                       |
| `S<id>`, `O<id>` | In place                  | A value class, and its optional form                                     |

A field that always has the same value takes no space. `V` has no tag for integers, so an integer among doubles or references is converted on each access.

### Objects

```
header    [immortal:1][count][mark:1][tag]                     32 bits
object    header │ attributes? │ side table? │ fields
array     header │ length │ data │ capacity, flags │ as an object from here
string    header │ length │ data │ hash, flags     │ characters, or the owner of a view
```

The tag is the class, and is as wide as the program needs. Dispatch is a switch on it. A count that overflows makes the object immortal.

- **Dynamic properties** are in a side table in insertion order. Every name that the program mentions is interned in the image and compares by address. Classes that are
  enumerated or accessed by computed key have a `Description` for `static_tier/object.h`.
- **Arrays** have one representation of elements per class. Keys that are no index, and elements past 2^29, go to the side table.
- **Strings** are flat, in Latin-1 or UTF-16. A long slice is a view. There are no ropes: `s += x` writes in place when `s` has one owner.
- **Closures** are objects whose fields are copies of their variables. A variable that may change after its capture is in a shared cell.
- **Generators and async functions** become a closure whose fields are the values that live across a suspension.

## 7. Code generation

`src/emit.ts` turns SSA, arms and loans into the trees of `src/lir.ts`. `src/linearize.ts` inlines and splits stack slots, since B3 does neither, and prints text.
`compileStaticCode` in WebKit's `aot/image/AOTStaticCode.cpp` parses that, runs B3 and Air, and links the result for the fixed address.
It knows nothing of JavaScript, and does not use AOT's own IR.

Functions use the C calling convention. They call the C++ runtime through a table that is filled at startup. The compiler learns that table, with signatures and effects, from
`bun --static-tier --describe`, so **it only works under the Bun that it compiles for**.

- **Exceptions** set a global flag and return. Only calls that can throw, below some handler, test the flag. Elsewhere a throw goes straight to the report of an uncaught error.
  There are no unwind tables and no stack traces.
- **Stack overflow** is checked at one call on each cycle of the call graph.
- **Integers that could not be proven** are guessed in loops (`src/integers.ts`). The function is emitted twice, and a failed guess jumps to the same point of the general copy.
- **Regular expressions** are compiled to instructions by `runtime/regexp.js`. Those that the build knows become machine code (`src/patterns.ts`). `static_tier/text.h` interprets the rest.

The runtime is in Bun twice. The second copy serves `--check`: it does not reuse freed memory, tests for use after free, and looks for leaks if the program ends in static code. After `process.exit`, or once the engine runs the event loop, leaks go unnoticed.

## 8. The standard library

Built-ins are JavaScript, so they are inferred, specialized and borrow-checked with the program. Each `new Map` gets its own key and value types, like a Rust generic.

| File                                            | Has                                                                        |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| `runtime/prelude.js`, `library.js`, `regexp.js` | The language's built-ins, and the core of `process` and `console`          |
| `runtime/node.js`                               | The common parts of `Buffer`, `node:path`, `EventEmitter` and `createHash` |
| `runtime/host.js`                               | The static half of the bridge, BigInt, symbols and `Date`                  |
| `runtime/engine.js`, `protocol.js`              | The engine's half, and what the two share                                  |

`__native(real, ours)` leaves the real built-in in place during the build, and compiles `ours` for run time. The top of `prelude.js` explains the notation.

A branch of the prelude that the types rule out costs nothing. **One that they do not rule out affects the program's types even if it never runs.**
`SPELLINGS` in `src/snapshot.ts` switches some rare features off unless the source text mentions them. That is a heuristic, and a computed name defeats it.

## 9. Falling back

| Level     | When                                                                                       | How                                                    |
| --------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Operation | A host API, or a built-in that the prelude lacks                                           | One request to the engine                              |
| Function  | Syntax, or something that static objects cannot do                                         | `moveToEngine` makes a unit, and inference starts over |
| Program   | The code cannot be moved, inference gives up, the compiler throws, or `unfaithful` objects | Plain `bun compile`, with a note                       |
| None      | A limit, or a case that the build did not foresee                                          | Exit code 70                                           |

The first three are settled during the build. Nothing is restarted or deoptimized at run time.

A unit's function object and the variables around it stay static, and the engine reaches them through requests. If an object needs something unsupported, the
code that **makes** it is moved, so that it is the engine's from the start.

`unfaithful` in `src/engine.ts` lists what the two tiers together would get wrong without stopping, such as `AsyncLocalStorage`, workers, `error.stack` and changed built-ins.
It was grown from failing tests and is not complete. One rule there is about speed: a dependency that keeps an engine object from its initialization.

### The bridge

A message is a flat list of numbers and strings, followed by a switch of stacks. Each side serves requests while it waits for its reply, so calls nest in both directions.

| Value                           | Crosses as                                                                                         |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| Primitive                       | A copy. Symbols keep their identity                                                                |
| Host object                     | A handle. Each access is a request                                                                 |
| Static object                   | A `Proxy` whose traps are requests. Its state stays static                                         |
| Static array                    | A `StaticTierArray` in front of such a proxy, since native code does not take a proxy for an array |
| Static typed array              | A real one over the same bytes                                                                     |
| Static date, pattern or promise | A real one, made from its state                                                                    |
| Built-in                        | The path by which the engine finds its own                                                         |

Each side keeps what it has sent in a table. An exposed object is released when its wrapper is collected, and the bridge forces a collection if one turn makes many wrappers.
A handle is released when only the table still counts it. A cycle through both heaps is never freed.

Static code runs its own promise jobs until the first request that is more than an `ask`. From then on the engine runs the event loop, with one microtask for each static job.

### What a request costs inference

The static half is ordinary prelude code, so inference sees what the engine can do. There are three ways to call it. **Use the first that is enough.**

| Call                | Arguments               | Result                                           | Effect on types                         |
| ------------------- | ----------------------- | ------------------------------------------------ | --------------------------------------- |
| `ask`               | Primitives              | A string                                         | None on the program's objects           |
| `showTo`            | Read during the call    | Anything, unless the caller narrows it           | The arguments' classes become reflected |
| `forward`, `engine` | Kept, changed or called | Any primitive, host object or **exposed object** | Each exposed slot may hold any of those |

The last feeds on itself. A result flows into generic code, a call on it exposes more arguments, and soon most classes are in most types.
One such call on a path that never runs can exhaust inference.

## 10. Annotations and signatures

The README has their syntax. They follow one rule: **a false annotation must not break memory safety.**

Those of `index.ts` are checked during the build or at run time. A type in a signature file becomes a run-time check that narrows the value, which keeps types from mixing in a
dependency without editing it. A `weak` field has a count of its own, so a read after the target's death aborts. A false `acyclic` only leaks.

The intended author is a tool or a model that reads `--explain`. No such tool is included, and the files in `bench/signatures` were written for the benchmarks.

## 11. Invariants

Generated code trusts the analyses, so a mistake in one is memory corruption. There is no verifier and no formal proof, only testing under `--check`.

1. **A type covers every value that can arrive.** That includes values that C++ stores or returns, and a key with two spellings, such as `undefined` and `"undefined"`.
2. **Whatever depends on a fact subscribes to it** with `#read`. Otherwise the result depends on the order of evaluation.
3. **`written` in `src/plan.ts` names every slot that an instruction may store to.** Borrows, value classes and the proof about cycles all rest on it.
4. **A loan's path names the slot that the value really came from.** If that is unclear, the load has to be owned.
5. **`arm.safe` is about storage.** The `length` of a sparse array proves nothing.
6. **`mayThrow` covers whatever can set the exception flag.**
7. **An in-place change comes after every check that can refuse it.**
8. **A double from raw bytes is purified** before it becomes a `V`. A `NaN` with another payload would be a pointer.
9. **A `$c_` function trusts its arguments.** The prelude checks kinds and bounds, after any conversion that can run the program's code.
   The analyses take it to keep, overwrite and release no reference. One that does needs a case in `Emitter.shared`, as `host_bytes` has, or in `written`.
10. **String routines may read 16 bytes at a time past a string's end**, so the heap and the image end in padding.
11. **A message is never left half written.** `"use reserve"` gives the bridge more stack than its callers have.

## 12. Decisions, and what was rejected

| Decision                                                                 | Reason                                                           | Price                                            |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------ |
| Counts with inferred borrows, not a borrow checker that rejects programs | Existing packages alias and mutate freely                        | Counts remain, and some classes need a collector |
| Start the engine lazily                                                  | An empty AOT program takes about 30 MB, several times the target | A second implementation of the built-ins         |
| Layouts of its own, not `JSObject`                                       | Four-byte headers and references, and values in place            | Sharing an object needs a wrapper                |
| Fixed addresses                                                          | 32-bit references, and no relocation                             | No ASLR, one thread, 2.5 GB                      |

| Tried                                                                                         | Outcome                                                                                                                                      |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Generating C for clang                                                                        | The first prototype. It needed a C compiler and had no engine. B3's code took 13% more CPU at the switch, and being inside Bun adds a few MB |
| Restarting the program in AOT on an unsupported path                                          | Removed. It cannot work after the first output                                                                                               |
| Copying arrays for a list of native APIs                                                      | Each new API broke. `StaticTierArray` replaced it                                                                                            |
| Splitting whenever it is possible                                                             | `long` ran 27 times slower than AOT, because its loop calls WebAssembly                                                                      |
| Full sparse arrays by default                                                                 | Code with `new Array(n)` ran up to 20 times slower. It is now the `sparse` rule                                                              |
| B3's loop versioning and unrolling, more register allocator options, a doubled inlining limit | No gain on the benchmarks                                                                                                                    |
| Cheaper overflow checks on loop counters                                                      | No gain on crypto or navier-stokes                                                                                                           |
| Limiting copies by the number of callees along a context                                      | Inference gave up as before                                                                                                                  |

## 13. Weaknesses of the design

More fixes of the present kind will not remove these.

- **In a small program, most of the memory saved is the engine that did not start.** It is lost at the first request. The benefit of the layouts shows in programs with large heaps, such as those of `bench/programs`.
- **Ownership is a small part of the CPU gain.** In the prototype, values, stack allocation and borrows together saved 11% on npm packages.
- **Falling back finely and being fast conflict.** A request takes about half a microsecond, and the compiler does not know which code is hot. A split program can lose to AOT in both time and memory.
- **Precision is global.** One line in a dependency can slow distant code or send the program to AOT. There is no separate or incremental compilation, and nothing of the size of a real application has been compiled.
- **Fidelity rests on a second standard library and a list of known differences.** Each review and each new set of tests has found more.
- **It is not hardened.** Addresses are fixed, hashing is not seeded, and reviews have found memory errors that the fuzzers missed. Do not give it hostile input.
