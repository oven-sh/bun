# The JavaScript engine

It is written in Dough (`../LANGUAGE.md`), so it also runs as plain TypeScript: `bun engine/main.ts file.js`.

| file | has |
| --- | --- |
| `index.ts` | exports everything, in the order of evaluation; all files import from it |
| `value.ts` | `JS` (any value), `Key` (an `Atom`, a `JSSymbol` or an `Index`) |
| `object.ts` | shapes, `JSObject` and its internal methods |
| `array.ts`, `doubles.ts`, `function.ts` | arrays, those with unboxed numbers, wrappers, arguments; calls, `Args`, functions |
| `series.ts` | the numbered properties of ordinary objects, in a list in the first slot. Who goes through a shape by himself has to ask `hasIndices` or `O.Virtual`, or call `spellOut` first |
| `ops.ts` | the abstract operations of the specification |
| `iterators.ts`, `collections.ts`, `weak.ts` | built-in iterators, the hash table of `Map` and `Set`, weak references |
| `realm.ts` | intrinsics, and helpers to define built-in objects |
| `scope.ts`, `analysis.ts`, `fold.ts` | what each name in the syntax tree (`../compiler/parser.ts`) refers to, and what is constant |
| `emitter.ts`, `codegen*.ts`, `bytecode.ts` | to bytecode, one function at a time when it is first called: `Emitter`, `PlaceGen`, `ExprGen`, `ClassGen`, `FlowGen`, `Generator` extend each other |
| `decorators.ts`, `decorators-old.ts` | the standard ones at run time, TypeScript's older ones as a rewriting of the tree |
| `error.ts`, `messages.ts`, `trace.ts` | error objects, messages that quote the source, stack traces |
| `interp.ts`, `access.ts`, `runtime.ts` | the interpreter, inline caches, what instructions leave to others |
| `promise.ts`, `generator.ts`, `module.ts` | jobs, functions that suspend, modules |
| `buffer.ts`, `elements.ts` | blocks of bytes, the objects that look at them, a class for each type of element |
| `bigint*.ts`, `digits*.ts` | `JSBigInt`, and arithmetic on rows of 64-bit digits |
| `regexp*.ts` | regular expressions: `scanner`, `class`, `parser` (to a `tree`), `lower`, `first`, `prefix`, `scan`, `compiler`, `writer` (to `code`), `matcher`, `search` |
| `unicode/` | properties, case and normalization; `*-data.ts` are written by `../tools/gen-unicode-*.ts` under a Bun that has Unicode 17 |
| `builtins/` | the standard library |
| `web/` | `TextEncoder`, `TextDecoder`, `DOMException`, `structuredClone`, `atob`, `btoa`, `queueMicrotask` |
| `host/` | what `main.ts` adds to the language: modules on disk, `console`, timers, files; `host/js/` has the `node:` modules, which are embedded as text |
| `main.ts`, `test262.ts`, `aot.ts` | programs. `main file.js` treats the file as Bun does (a module or CommonJS); `main --script a.js b.js` runs classic scripts |
| `foresee*.ts` | a profile without a training run: the rehearsal and the cases, sets of `samples`, `forms` of bytecode, results of `builtins`, estimated `counts` |
| `aot-regexp.ts` | makes of the matcher and a pattern a function, with `../compiler/futamura*.ts`, which does that for any plain interpreter |

- A JavaScript exception is a Dough exception: `throw value`. Catch with `attempt(body, recover)`, which also turns an overflow of
  the stack into a `RangeError`. Whatever recurses on what a script supplies calls `stackGuard()`.
- A script must never be able to cause a trap. Check sizes and throw a `RangeError` before allocating or concatenating.
- An internal slot is a field of a subclass of `JSObject`. An exotic object overrides the internal methods and sets `O.Exotic`.
- A shortcut that relies on built-in properties being untouched asks an `Originals` (`realm.ts`) whether they `areIntact()`.
- Scripts of the host that stand for native code do not find data that has been assigned to the prototypes of objects, arrays and functions (`Shield`, `isKeptBack`).
  What remembers a read for all code must not remember such a one (`isHiddenIn`).
- `args` refers to the stack of the virtual machine and stays valid for the whole call.

A native function with the directives `"use open"; "use name x";` is tried in place where compiled code calls a method `x`.
`host/rehearsal/` has the clients of a server that is rehearsed and the peers that are played for it (`bun/sys/calls.ts` keeps what it writes in memory), `host/net/` what scripts see of `bun/{net,http,http2,http3,websocket,s3,html}`, `host/streams/` the web streams, `host/web/` the events and signals, `host/disk.ts` and `host/disk-later.ts` what is usual of node:fs (`bun/sys/pool.ts` has the threads for it).
