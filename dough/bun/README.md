# Bun in Dough

- `bun/<subject>/`: parts of Bun that have been ported by hand. `engine/main.ts` has them.
- `bun/src/`: what Bun has written in Rust: bundler, resolver, CSS, parser and printer, Markdown, the React compiler, the package manager, the test
  runner, the type checker, the linter, the formatter and their commands. It has been translated once and is edited here.
  `engine/complete.ts` is `engine/main.ts` with it.
- `bun/encoders/`: Bun's encoders for brotli and deflate, translated.
  `bun/highway/` has their inner loops, from `highway_*.cpp` and from Rust that is too slow as it is translated. Without AVX2, those of `bun/lz` do the work.
- `bun/rust/`: what the translation calls, which stands in for Rust's library, for system calls and for the values of JavaScript.

## How to read `bun/src`

- `x/y.ts` is Bun's `src/x/y.rs`, with its comments but for the head of the file. What Rust has compiled for Linux on x64 and arm64 is there, and of that what can be reached from `all.ts`.
- `model/` stands in for types and functions of Rust's library, of crates and of Bun where these count on addresses or on JavaScriptCore.
- `codegen/`, `model/jsc/bindgen/made.ts`, `bindings.txt` and `text/` are what Bun's build generates. Their generators still write Rust, so these are edited by hand.
- To bind a function: describe it in `bindings.txt`, as its `.bind.ts` would, with the next free number as `call`, and add that number to `madeCall` in `made.ts`.
  `engine/host/js/bindings.js` checks and converts the arguments by the description.
- A `struct` is a class that is a `Value`, `&` of it a `Pinned`, an `enum` with fields a union with a `kind`, `&mut` of a number or union a `Ref` or an `Aim`.
- What Rust tells by types alone is handed over: a constant as a parameter or a field of a literal type, the method of a trait as a function, or as a class
  of static methods if several go together or an object keeps them (`HashMap<K, V, typeof OfU32>`, `common/manuals.ts`). None of it takes room or a register.
  Where the value shows whom to call, a function looks at it.
- It loads as JavaScript: what a module uses of another that needs it while it loads comes from `ahead.ts`.
- The sources are those of 626d01310, with what later commits up to f7e5962ce change in behaviour, but for Windows.

## What differs from the Rust

- Memory is collected. `drop` is called only for types that close, unlock or count something, and for what owns one of them: `dropped`, `freed`
  and `owning` in `configs/bun.ts`. The translator names the types whose `drop` it leaves out. `Rc` counts its owners, `Arc` does not.
- Nothing is given back by hand.
- An `Arc` is left to the collector.
- The password of a zip archive is not wiped when the archive goes. The keys that are made of it are, once an entry has been read to its end.
- The last round of `bun check` has 320 MB of stack. A file may use 160 of them where Bun's may use 252, and rings of calls 300 where Bun's have 1020. The threads are not fitted to what other checks in the process use.
- Some objects that Rust has on the stack serve again on their thread (`spared.ts`): errors at which the catcher does not look (`sparedErrors`), and what is `renewed` after its `drop`.
- The tables that `bun lint` makes for a file lie in rooms that serve again for the next file (`scraps.ts`). Rust proves that nobody looks at them afterwards, and nothing does so here: who does finds the numbers of another file, of the right type.
- The resolver looks for a name among those it has read from a directory, and makes the entries when somebody asks for the map (`asked`, `directories.rs`).
  A long directory on the way to another one is read when somebody asks it for more than the way. Until then `package.json`, `tsconfig.json`, `jsconfig.json`, `node_modules` and `.bin`
  are only found in this spelling. Bun finds `Package.json` too, and then fails to open it.
- `bun check`, `bun lint`, `bun fmt`, `bun install` and the bundler share their work out among threads (`withThreads`, in `bun/rust/threads.ts`), with atomics, locks and
  conditions that are what they say. Threads run no JavaScript: a realm for plugins is a process. `std::thread::scope` runs one closure after the other, but for the projects of `bun check`.
  The event loop stands still while files are parsed. A file that takes a macro is parsed again afterwards, and with plugins the results wait until then.
  In `bun install` the first thread turns the loop, and is the HTTP thread as well, while others extract and link. It sends them away for what takes JavaScript.
  Other pools are queues that the waiting side works off, and the watcher of `--watch` and `--hot` is part of the event loop, so it
  does not interrupt a script that is busy.
- `Err` is returned or thrown (below). Recursion that Rust bounds by the room on the stack asks `roomOnStack()`.
- Values of JavaScript are reached through the rows of `scripted`: `bun/rust/{script,values,kinds}.ts` and `engine/host/js/native*.js`.
- `--bytecode` writes an empty cache. A function that is absent says so and ends the process.
- `bun compile` and `--aot` load, link and check as Bun does. The executable holds the texts of the modules, so `--obfuscate` is refused, and
  to omit the text of functions only hides it from the program, which a warning says. Built-ins are not locked, nothing is trimmed from the engine, an `int32` is not enforced,
  and `--explain` and coverage have nothing to report. A module that is in the executable is found by whatever name leads to it.

## What becomes of a type

- A struct is a value if nothing changes it in place. One that is changed is a value too if it has at most 64 bytes, is `Copy` or only has its
  fields replaced, and is met where no object can be inside (`loose`: in an enum, a tuple, a list). `&mut` of it is copied in and written back.
  That is for the crates in `exclusive`, where nothing else leads to it meanwhile. What has its address taken and kept is an object (`pointed`).
- An array is a tuple, a list or numbers by the place it is in (`listed`, `lent`). Bytes of such a value, up to 16, are numbers.
- An iterator over a slice that is kept is the rest of the slice (unless `lazy`).
- A reference to a number that is kept is a cell, a slice of one element if some are elements (`placed`), or either of a slice and a `Ptr` (`apart`).
- An object that a function makes and returns is returned whole, so it lies where the caller puts it. Slots of `MaybeUninit` and of `EnumMap`
  are rows of objects (unless `scattered`). A `SmallVec` and a `with_capacity` ask for their room nearby.
- In a `Vec` or a slice, objects of up to 40 words are one after the other (`Records`), unless a method needs a list of references (`scattered`).
- A large enum in `held` is the only field of an object, and so is a pair with it an object: `&` of it is an address.
- A structure in `spelled` is not made if what it is given to can be put in place. Nor is a closure that is only called, or given to a small function, in the crates of `callers`.
- In a `Copy` enum, an `Option` of an enum without fields is a byte (255 is `None`), and a `u64` that alone would pad it is two `u32`.
- A constant that is `Copy` is made once. Its fields and elements are folded where they are known. So is what a function in `folded` makes of constants.
  One in `madeAnew` is made at each mention: it would lead all threads to its type.
- A constant array of up to 4 KB that is indexed has a copy among the globals (`_AT_HAND`), whose place and length are known.
- An `Err` of plain data, up to 32 bytes, is returned: the result is a union with a `Thrown*` value. Others are thrown, and so are those that
  stand-ins throw or that are nested in an `Ok` (`thrown`).
- A `match` is one tree of switches, or a table if all its arms are constants. One on a tuple switches on the part that tells the arms apart.
  Functions are inlined by their size, `mostInlined`, or if they take a variant apart that their callers know. Those in `apart` never are,
  nor is a long closure that is given to a function which names it often.
- `chain` makes no list: a short body is written twice, a long one picks by the index. `drain` up to the end walks the room it leaves behind.
- A local array of numbers is inside of a `Room*` value, so it is on the stack and its length is known.
- `field = Some(T { .. })` through a `&mut` overwrites the object that is there.

## C files

`import "./x.c"`, `bun x.c` and `cc` of `bun:ffi` are `engine/host/c-files.ts`, the part of `ffi.ts` that loads, and `bun/cc/own/{module,live}.ts`.

- What is optimized is an ELF file that is a library and a program at once, with the signatures behind it. It is kept beside additions, under a digest of all that has gone into it.
  An import is a `dlopen`, `bun x.c` an `execve`, unless the program needs the engine. Bundles carry the same file, and `--compile` of nothing but a C program has it at the start of the executable.
- If there is no such file yet, the baseline writes the code into a file in memory, and a launcher (`live.c.txt`) maps it. Another process optimizes what is hot, enters loops that run,
  and leaves the ELF file for the next time. They talk by way of the memory, so it holds for all threads, in handlers of signals and after `fork`.
  - `bun x.c`: the launcher takes the place of Bun, and a process that has Bun's memory goes on as the compiler. It is a child of the program, which only `__WALL` shows. From 1 MB of text on, it
    compiles each function at its first call. Processes that the program forks have the table of functions in common, and can write to it.
  - `import`: Bun compiles, and loads the launcher. When a counter runs out, or at the end, that starts `bun cc --go-on`, which compiles the same again and checks that it has come out the same.
- Left to the ELF file at once: `cc`, each call of which gets a copy of its own, Node-API, `LD_PRELOAD`, plugins, what the baseline refuses, imports while there are workers, and imports with `main`, with thread-local variables, or with
  `prctl`, `syscall`, `unshare` and the like, after which it may do harm to start a process.
- Handlers that imported C gives `SIGSEGV`, `SIGBUS`, `SIGILL` and `SIGFPE` stand behind those of the engine, which has a use for faults of its own code.
- Only for x64 and glibc, and only for the machine's own target.

## Code and data of others

See `NOTICES.md` in the directory above.
