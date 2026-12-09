# What is open

Where the checker accepts what it should not, or a native program means something else than JavaScript.

**M**: an access out of bounds or a confusion of types. **U**: a view that outlives its owner, or two owners; memory keeps its type. **N**: a fault at a null address instead of a check.
**E**: another result than in JavaScript. **T**: a trap of a program that is right. **C**: the compiler traps, hangs or writes invalid C. `*`: `tsc` refuses that program too.


By design, or said in LANGUAGE.md:

- A native function that a copy calls has no frame in a trace, a plait can show one that is not running or `apply`, and the interpreter `call` before one of another realm.
- clang may keep an address in a copy of a union in parts, where the collector does not find it (**U**). `bun/cc` does not.
- An element of a `stack()` that has not been made ready faults at null (**N**). So does a narrowed reference in the heap that has become `null` or `undefined` behind the checker's back, which
  takes a wrong collector.
- `offsetOf`, `placeOf`, `addressOfBytes`, `identityHash`, `hashIfKnown`, the length and identity of `unitsOf(s)`, and the length and first contents of what `TextBuilder.write` lends are unspecified values (**E**).
- What the library has for engines may answer otherwise, and says so in `dough.ts`: `originOf`, `originOfClass`, `isGrowing`, `stackSeen`, `stackClear`, `ifNarrow`, `wholeIfWide`, `orderIfPlain`,
  `withSpansReplaced`, `recentText` and its like, the higher bits of `specialBytes` (**E**).
- The stack, memory and the longest array end elsewhere than in JavaScript, and `"use total"` does not count that (**E**, **T**).
- The functions of `Math` that the standard leaves approximate are the library's own. `expm1`, `log10`, `log1p` and the hyperbolic ones differ from Bun's in the last bit for 5 to 23 % of the arguments, `hypot` of two for up to 0.6 %, the others for up to 0.2 % (**E**).
- `toLowerCase` and `toUpperCase` of the library know ASCII only. Timers that are due at the same time may run in another order (**E**).
- The calls of an `eager` task are made even if it is never taken, and a task that spins on an `Atomic` which a later one holds does not end (**E**).
- JavaScriptCore throws for an assignment to an uninitialized `let` before it evaluates the right side, native code traps after it. Both stop.

Not closed:

- Code that is never instantiated or called is not checked. `tsc` and Bun see it.
- An intersection takes its first member, and a local type alias resolves to an outer one of the same name.
- `node:fs` exports a `File` that JavaScript does not have (`tsc` refuses it).
- **M** A program that may open files may open `/proc/self/mem`.
- **M** An executable that is set-user-ID or has capabilities obeys `DOUGH_LOAD`, `DOUGH_IMAGE` and the other variables of its caller, who so runs what he likes. Do not give it either.
- **M** With several threads a wrong policy can hand out a span or a cell that another thread uses, which then finds the halves of two values.
- **M** Null plus an offset can hit the host if Bun has compiled or runs it. Under a limit on addresses the low guard rests on how Linux picks them.
- **M** Nothing checks what a C compiler makes of the C.
- **U** That a place has no value yet where one is moved in is believed.
- **E** Nobody looks whether an addition writes to the units that a string of its host has lent.
- A collected object that holds a resource is not made to give it back.
- A function that calls itself with a new closure from a closure of its own is specialized without end (**C**).
- `sort` asks a function about other pairs than JavaScriptCore does from 64 elements on. That shows if the function is not consistent or has effects (**E**). The standard leaves it open.
- What only reads and never ends can be left out if nothing needs its result (**E**).
- `Broadcast.send(make)` calls `make` for each listener, JavaScript calls it once. That shows if it has effects (**E**).
- verify.ts refuses a program that is right: a view into an object that nobody else has, across an inlined store to the same field of another.
- `isShared` and `alsoShared` take an empty view at the end of a buffer for the shared buffer behind it, if the isolate holds that.
- **M** `Bun.secrets` calls foreign code without the script asking for it. What `--no-addons` and `--no-ffi-cc` forbid goes to workers by way of scripts of the host.
- **M** Nothing makes a C compiler load shared bytes only once. `bun/cc` refuses to clone a load, but folds a word into each use if all of them are instructions written by hand.
- **E** What `"use on demand"` says is believed: a first value that prints, or reads or changes what others change, comes at another time than in JavaScript.
- **E** `moreOf` takes an empty view at the end of a buffer for the far bytes that begin there.
- `ForAll` and `PerThread` mean nothing for a `static` field, and are not refused.
- **M** The cache of guests is never cleared out, whoever runs as the same user can put code into it, and a file that becomes a link to the same text elsewhere is not noticed.
- What a program has read lies on the disk, in a place of the user's own, while a copy of the process learns from it.
- **E** lib/usual: a function with more parameters than its type loses the arguments when that type stands in for a wider one; the texts of a tagged template are made each time;
  a record that has `then` is not waited for; `finally` takes the turns of the standard, Bun fewer; a key is made a text twice.
- **E** `any`: a method is looked up after the arguments have run; `<` with objects; `valueOf` runs twice, or without end; what the library lacks reads as `undefined`; a frozen tuple can be written.
- **E** `__PURE__` is believed where a constant cannot be lowered.
- **C** The compiler does not end on literals with `toJSON` that name the list which holds them.
- **E** Ordinary TypeScript as a guest: a function gets a new face each time it becomes a value; `this` is lost over the border (second argument of `map`, members of `any`, detached static methods);
  `.constructor`; a slot drops arguments that an override takes; a copy is made where `===`, `WeakRef` or a write to `length` can tell.
- **E** The `TypeError` of a fatal `TextDecoder` has no `code`.
- **E** A default in a pattern that changes the list held as `any` from which it takes; `{ ...a }` after `a.method = f`; `this` of a function of a namespace;
  two `null` in one `await using` wait twice; the setter of `host` of a `URL`; `.listener` of what `once` wraps.
- **M** An addition is believed to fit the first thread: a function that the host only reaches from another thread may read a global that the first never makes.
- **E** Without types (untyped.ts): holes in `flat` and `sort`, `new` of a method, `in` on an error, when `using` takes its method, `declare` and `!` fields, `freeze(this)` in a base, `#x in` of a mixin.
- **E** `includes` and `startsWith` of a regular expression, `Date` of "-1", and with classes as functions: `toString`, its tag, the constructor of a generator, `structuredClone`, `for in`.
- Ordinary TypeScript traps where a read may miss and its index is taken for doomed: `a[h % a.length]` of an empty list; the difference of two products beyond 2^48.
- **E** Where some statements keep their types and others lose them: a copy is made a record in place of the object; a function or a class that has been `any` is not the same as before; a gap in a literal is `undefined`.
- **C** There too: the compiler overflows its stack on results of the library and on literals with methods that meet `any`.
- **E** `for await` reads `next` in each round; a method `next` that is assigned to an instance is not asked; `yield*` does not read the last `value`; `getters` and `showProxy` of `inspect` are not looked at; `DisposableStack` without types throws on objects of the library.
- **E** A field that a method sets while the constructor of a base class runs comes where it is declared; fields and added members that are both indexes are not merged; the reason of `AbortSignal.abort()` has no keys.
- **E** In a guest a pair is still copied out of what the library has made.
- Ordinary TypeScript traps where a promise of a list with one owner is awaited twice, where `map` with types meets a hole that code without types has made by `delete`, and on `getOwnPropertyNames` of an error.
- Ordinary TypeScript traps where `return(v)` has to pass through an asynchronous `yield*` into a generator that is not.
- A thread that another than the first has started may get the address of a cache without its length, or the other way round, and traps.
- Only running both tiers checks what the specializer does inside of a block, that nothing has been changed between an earlier instruction and the place from which a copy goes back to it,
  what a generator saves and takes up again, and `"use repeatable"` (**E**).
- **E** A function of the library that is held as a value still drops arguments too many, if it lacks a parameter.
- **E** `JSON.parse` of 300,000 levels throws, Bun goes on. Endless recursion through `toString` or a setter becomes a loop that does not end; through `valueOf`, `new`, a generator, `replace` or `async` it traps where Bun throws a `RangeError`.
- **E** A loop whose start is missing is skipped without a look at whether a constant in its head has a value yet.
- Ordinary TypeScript traps on a product of constants beyond 2^48 that is compared with a length before it is an index.
- **E** `fs.realpathSync.native === fs.realpathSync`.
- **E** Reads of what has no value yet, which Bun drops out of a larger expression (`[x, f()];`) or keeps (`if (x) { class Q {} }`). The name of a type as a statement does not throw (`*`). `Reflect.get` as a value takes an `undefined` receiver for none.
- **E** An enum that is changed by way of another name. A namespace or a table of numbers that is used too early by way of a cycle of imports.
- **E** What Bun refuses when it loads a file, and takes more than the parser to see: an export twice, a wrong pattern or an unknown private name in a function that is never called, `var` and `function` of one name.
- **E** A function of the library that an argument replaces is fetched behind it. `parseInt === Number.parseInt` is false where a part keeps its types.
- It traps to read a member of an enum too early, which Bun writes in place, and `var u = undefined` before that line.
- **E** An assignment to a constant in a function that nobody calls: Bun refuses the file, here it runs (`*`).
- **E** Bun writes `let a = 5; yield a;` in a case as `yield 5` and drops the declaration, although a later case uses it. Here the later case finds the variable.
- The policy counts stacks in 16 bits. The payload of a NaN can differ where a product and a sum are fused.
- **E** `super(...)` looks for the constructor above after its arguments, which may have changed it. A computed key that names its class by way of a getter or `toString`; a base that another module changes.
- **E** Three places of specialize.ts take the number of what may be no constant for 0.
- **E** Bun refuses `export { T }` of an imported type, and a member of an enum that is written twice as a text. `import.meta.file` names the executable.
- Programs of several files trap at `delete require.cache[...]`, `import("./a.ts?x")`, and a `var` or an enum that is read too early through a cycle.
- **T** A listener that the interpreter has made traps in `AbortSignal`. `fill` with a count of another type traps. More than 125 threads under `ulimit -v` run out of contexts.
- **E** As JavaScript, `terminate()` of a port that has got into another isolate by way of a ticket throws. Natively it ends the isolate.
- **E** Without a safe directory for guests, the engine runs Dough modules as TypeScript, unchecked and without a word, and `bun build --compile` lets them pass.
