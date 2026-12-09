# bun-static

An experiment: compile JavaScript and TypeScript to native code in which types, layouts and lifetimes are decided at
compile time. The output contains no JavaScriptCore. It is not part of `bun compile`, and it accepts a subset of the language.

```sh
bun install
bun cli.ts app.ts -o app --explain   # Linux x64, needs clang (or $CC)
```

**The build runs the program's top-level code**, up to the first statement that touches the outside world.
As with a build script, only compile code that you would run.

## Design

| Stage     | File               | Decides                                                                    |
| --------- | ------------------ | -------------------------------------------------------------------------- |
| Snapshot  | `src/snapshot.ts`  | Prototypes, classes and tables, as constants                               |
| Inference | `src/infer.ts`     | Every value's type, integer range and callee. TypeScript types are ignored |
| Plan      | `src/plan.ts`      | Layouts, value classes, regions, which classes can form cycles             |
| Ownership | `src/ownership.ts` | Borrows, moves and stack allocation                                        |
| Emit      | `src/emit.ts`      | C, compiled together with `runtime/`                                       |

Each class gets the cheapest strategy that the compiler can prove correct:

| Strategy | In Rust           | Proof                                                                  |
| -------- | ----------------- | ---------------------------------------------------------------------- |
| value    | a struct by value | Small, immutable, and its identity is never observed                   |
| stack    | a local           | It does not escape                                                     |
| region   | an arena          | Nothing that outlives the `region()` can point at it                   |
| unique   | `Box`             | After borrow inference, no code takes a second reference               |
| counted  | `Rc`              | No store can close a cycle                                             |
| cyclic   |                   | None. Counted, with a backup collector that runs when the heap doubles |

Rust can borrow because it forbids mutation of what is aliased. JavaScript allows that, but the whole program is known:
a reference is borrowed if nothing that runs during its lifetime can overwrite a field on the path it was loaded through.

## Annotations

[`index.ts`](index.ts) has `region`, `noHeap`, `i32` and `must`. None is trusted, and all run under plain Bun.
`--no-collector` fails the build unless no class is cyclic. `--explain` names the store or escape that is in the way.

## Results

CPU seconds over all threads / peak RSS in MB. Median of 7 interleaved runs on 16 EPYC cores, against Bun `b05d24ecf`
built with LTO, where an empty program has an RSS of 34 MB.

| Program       | Origin      | Bun JIT     | Bun AOT    | Inferred  | Annotated | Rust       | Rust, mimalloc |
| ------------- | ----------- | ----------- | ---------- | --------- | --------- | ---------- | -------------- |
| trees         | own         | 4.11 / 599  | 2.44 / 625 | 1.07 / 50 | 0.59 / 50 | 2.72 / 130 | 1.77 / 98      |
| particles     | own         | 5.66 / 481  | 4.99 / 473 | 0.46 / 29 |           | 0.35 / 25  | 0.36 / 28      |
| symbolic      | own         | 4.21 / 469  | 4.69 / 649 | 1.17 / 29 | 1.03 / 44 | 4.03 / 108 | 3.57 / 130     |
| cache         | own         | 7.14 / 823  | 3.75 / 423 | 1.66 / 47 |           | 2.60 / 63  | 1.91 / 65      |
| layout        | own         | 7.67 / 69   | 1.94 / 64  | 1.57 / 4  | 0.61 / 2  | 0.99 / 3   | 0.82 / 12      |
| logs          | own         | 3.73 / 169  | 1.54 / 81  | 0.87 / 7  |           | 0.55 / 5   | 0.58 / 22      |
| async         | own         | 3.36 / 115  | 1.60 / 75  | 0.52 / 7  |           |            |                |
| json          | own         | 0.32 / 66   | 0.20 / 57  | 0.60 / 3  |           |            |                |
| splay         | third party | 6.01 / 1210 | 4.71 / 260 | 3.04 / 37 |           |            |                |
| richards      | third party | 0.67 / 49   | 0.45 / 39  | 0.54 / 4  |           |            |                |
| deltablue     | third party | 1.09 / 76   | 1.42 / 50  | 0.58 / 4  | 0.45 / 2  |            |                |
| raytrace      | third party | 0.93 / 73   | 0.37 / 41  | 0.38 / 2  |           |            |                |
| hash-map      | third party | 0.80 / 115  | 0.61 / 100 | 0.23 / 4  |           |            |                |
| cdjs          | third party | 0.89 / 78   | 0.46 / 57  | 0.41 / 5  |           |            |                |
| acorn         | third party | 2.17 / 136  | 1.69 / 90  | 1.46 / 8  | 1.40 / 8  |            |                |
| crypto        | held out    | 0.50 / 56   | 0.39 / 41  | 1.27 / 2  | 1.07 / 2  |            |                |
| navier-stokes | held out    | 0.80 / 44   | 0.28 / 32  | 0.81 / 3  |           |            |                |

The other five held-out programs (air, basic, ml, earley-boyer, babylon) do not compile. acorn needs `--allow-traps`.
The Rust versions of trees and symbolic use `Box` and `Rc`, not an arena.

## Limits

- **Refused by the build:** Bun, Node and Web APIs other than `console.log`, `process.argv`, `readFileSync` and clocks.
  `eval`, `Proxy`, `BigInt`, `Date` objects, weak collections, `ArrayBuffer`, async generators, classes and property
  descriptors made at run time, replacing a built-in, and built-ins that `runtime/prelude.js` lacks. `--allow-traps` turns most of these into aborts.
- **Aborts when reached:** stack overflow, `console.log` of an object, a computed key that finds an accessor or a member of
  a built-in prototype, a negative array index in a store, an integer counter past 2^62.
- **Differs silently:** the text of errors that the engine throws, some TDZ and `super()` errors, patched iteration
  protocols, and other corners. `test/corpus.ts` lists the programs that differ.
- Every file is compiled as a strict module. There are no ropes, so prepending to a string in a loop is quadratic.
- Inference does not scale to code that copies objects by computed key, or to large programs.
- One thread. The heap is at a fixed address in the low 4 GB, so it has no ASLR. `Map` hashing is not seeded.
  An object with more references than its header can count is never freed.

## Test and measure

```sh
bun test --timeout 60000 ./test/static.test.ts
bun test/fuzz.ts 0 500
bun test/corpus.ts results.json odd
JETSTREAM=<WebKit>/PerformanceTests/JetStream2 bun bench/run.ts --bun <release bun>
```

A Bun that links the system's shared ICU starts with 60 MB more resident memory, which makes it an unfair baseline.
