# bun-static

An experimental tier above AOT, in which types, layouts and lifetimes are decided at compile time.
It runs before JavaScriptCore starts. `bun compile` does not call it yet.

[DESIGN.md](DESIGN.md) explains how it works. [DEVELOPING.md](DEVELOPING.md) has how to build, test and measure it, and the open work.

It needs Linux with glibc on x64 or ARM64, and a checkout of the commit that Bun was built from, also after `bun upgrade`.
The build refuses a checkout in which the tier's native code differs. It does not notice other differences.

```sh
# In the repository's root. With a Bun that you have installed:
git checkout $(bun -p Bun.revision)
# Or build one. Without --trimmable, each executable has all of Bun.
bun run build:release --trimmable=on
export PATH=$PWD/build/release:$PATH

cd packages/bun-static
bun install
bun run build # optional: it makes the builds of programs faster
bun cli.ts app.ts -o app --explain
```

`bun pack.ts` makes a package that needs no checkout. It only works with the commit of Bun that has made it.

```sh
bun add --dev ./bun-static-*.tgz
bun run --cwd node_modules/bun-static build # optional, as above
bun run bun-static app.ts -o app
```

**The build runs the program's top-level code**, up to the first statement that touches the outside world.
As with a build script, only compile code that you would run.
Unless it is [sealed](#starting-from-the-builds-memory), a program [in parts](#tiers) keeps nothing of that, and runs all of its code at run time.
For the others there is `--assume-env`, with which reading `process.env` does not count as touching it: the variables read are taken to be unset,
and the executable refuses to start if one is set. An alias of `process.env` made during the build cannot be read at run time.

A file that the program reads relative to `import.meta` needs `--asset <file or directory>`, and reading it starts the engine. The build embeds the data of a package, and a `package.json`, where it sees the path. With a computed directory, as in `../${name}/package.json`, it embeds each one that matches, and warns of those outside the project. A path from `__dirname` is one of the build's machine. If the build sees that it leads to an embedded file, it falls back to that file where the disk has none. That happens where the path is read or handed on, so a write in the same source file goes to the disk, and one by the code that was handed the path fails. A source file that writes only hands a path on as an argument. Removing an embedded file does not hide it. Links, dotfiles and lockfiles of packages are left out, unless they are loaded as modules. A package's computed `require` or `import()` brings each script and data file that its pattern matches, **without a warning**, even where AOT takes none. That includes dotfiles if the pattern spells their dot, and the build warns of those.

## Tiers

Static code runs on a stack of its own. The engine starts the first time that it is needed, and the two then take turns.

No program goes to AOT whole. One in which every object has a fixed layout is **closed**, unless it computes little and always uses an API that takes the system library or else the engine. For any other, the build prints why not.
That is compiled [**in parts**](#programs-in-parts) if it has more than 1.5 MB, or if it does not mostly compute with fixed layouts and either seems to need the system library, or has more than 100 KB and thousands of dynamic operations, dozens of them outside of packages.
Otherwise it is **open**: its types are inferred as for a closed one, and only some objects are dynamic. So is one with an `aot` rule, or of up to 1.5 MB with a use of `noHeap`.

| What has no fixed layout or direct call                                                                        | Where it runs                     |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| Classes and prototypes made at run time, `Proxy`, changed built-ins, and code that is too large or polymorphic | Static code, with dynamic objects |
| An operation: a host API or a built-in that `runtime/` lacks                                                   | That call, in the engine          |
| A function that an `aot` rule names, and a worker with all that it imports                                     | AOT. The build prints which       |
| `eval` and `new Function`                                                                                      | An evaluator, or else the engine  |
| One of the aborts under [Limits](#limits)                                                                      | **Nowhere: exit code 70**         |

`--strict` allows only a closed program without the engine, so the first four are build errors, or aborts where they depend on the input.
`--allow-traps` turns most of those errors into aborts. `BUN_STATIC_STATS=1` prints when the engine starts, when a server finds its memory short, and the stages of a build. `BUN_STATIC_STATS=requests` prints each trip to the engine, with names, source positions and the types of its values.
Neither tier loads `.env` or `bunfig.toml`. The build follows `[define]`, `[serve.static.define]` and `[loader]` of the `bunfig.toml` in its working directory. It ignores `jsx*`, `macros`, `external` and the rest of `[serve.static]` there, with a warning. Bun applies the file to the compiler's own sources too. If that stops the compiler, as `".ts" = "tsx"` does, start it with `bun --config=/dev/null`.

An object of the engine is a handle in static code (`runtime/host.js`). A static object is a `Proxy` in the engine
(`runtime/engine.js`), behind a cell of its own if it is an array or an error (`BunStaticTierArray.h`). A typed array shares its bytes. Whatever may reach the engine is inferred to be changed in any way,
**which slows it down even on runs that never start the engine**, and can keep the program from being closed. Printing only counts as reading.

A trip to the engine costs 0.1 to 0.3 microseconds, so **a loop that makes one on every turn can be tens of times slower than AOT**. These need none for their usual arguments:

- Timers, `process.nextTick`, BigInt, dates, `URL`, `Buffer`, the common decoders, the common formats of `Intl`, assertions that hold, `util.inspect`, `util.format`, `util.parseArgs`, hashes, random bytes, `EventEmitter`, `node:path`, the one-step functions of `node:zlib`, the common functions of `node:fs`, reading all of a `Bun.file` or `Bun.stdin`, `Bun.write`, and printing plain data.
- Unless the program is closed: `node:stream`, `node:url`, `node:querystring`, `EventTarget`, `AbortController`, `structuredClone`, `util.promisify` and secret keys.

Once the engine runs the event loop, most of the asynchronous ones, the start of each timer, and printing objects go to the engine, although a closed program still prints plain data by itself. Reading a small `Bun.file` only does beside a server, and not if the kernel can give it without a wait.

What `.json()`, `.bytes()`, `.arrayBuffer()`, `bun:sqlite` and Bun's parsers return arrives as static data. The chunks of the engine's streams do not, so each call of a method on one is a trip.
A script that mostly uses file streams, `node:readline`, sockets or child processes is still inferred if it also seems to compute, or closed if it only uses them in a package or under a condition. It is then faster and smaller with `--without inference`, which gives it the system library.
The same goes for a server. One that is not in parts listens in the engine, with about twice the memory.
Loops over values that may be the engine's are slow, so a server that has no other loops is usually in parts. That includes whatever `socket.data` leads to.
A server that stays closed has exact types for what `request.json()`, `.bytes()` and `.arrayBuffer()` return, if `request` is a parameter of a handler of `Bun.serve` that is only read, or passed to functions by their names, and whose `body` is at most used in another branch. Otherwise `JSON.parse(await request.text())` can make such loops several times faster. Each call checks its request. A body from elsewhere than a socket takes longer, and the program aborts if the method has been replaced in a way that the build has not seen.
Conversely, the build does not always recognize a program that mostly computes, and never one above 100 KB that cannot be closed. That, or one that builds tables at its top level, can be several times faster and smaller with `--without parts`.

Where the tiers meet:

- The engine gets a copy of a date, a pattern or a URL. Its changes to a date or a pattern come back only in a program that is not closed, and mostly at the end of the call that it got the copy in. So do the properties that it adds to those, to a URL, to a promise or to a buffer. A URL and its copy follow each other in any program.
- In a closed program, each tier has its own `process.argv`. `Bun.serve` sends bytes above 512 MB in chunks.
- In the engine, a built-in method such as `Map.prototype.get.call` refuses a static collection. C++ code that is given an array
  which the engine has kept may see the length that the engine last saw.
- In a closed program, a built-in object other than a function is another key of a `Map` once it has come back from the engine.
- The build finds changes to built-ins in moved code by their spelling, and can miss one. Static code then does not see it.
- The engine sees the fields of an `EventTarget` or an `Event` as they were when it first got it.
- `instanceof` takes the engine's streams and blobs for instances of the compiled classes, but `isPrototypeOf` and `constructor` do not. `url.parse` prints no deprecation warning. The engine's sockets, hashes and ciphers may lack `map` and the other operators of streams, unless the program spells one and imports `node:stream`, `node:http` or `node:zlib`.
- A built-in module of which nothing is used may not be loaded. It then prints no deprecation warning, and `import "node:name"` does not fail if there is no such module. `bun:fs` may not stand for `node:fs`.
- If code in the engine has kept a static promise, it learns that it has settled in the promise's own job, or when it is given it again. A reaction that it adds in between runs with the earlier ones. In a closed program, `Promise.resolve` wraps a promise of the engine, and the text of a refusal does not name a function or the class of an object.
- A host API has the keys that it has in `bun run` once everything is loaded, in another order. Without the system library, `import * as` gives the module itself, and built-in modules are loaded before the program changes one. So `node:tls` does not extend a class that has replaced `net.Socket`. With `--allow-code-from-disk`, that may also be so for servers, and for `net.Server` and `tls.Server`, with a warning.
- A stack trace may lack the engine's frames between static ones. The package `agent-base` tells the scheme of a request by looking for `node:https:` in one. So during a call of that module, a function with that text gets a last frame `request (node:https:1:1)` if its trace has no such frame.

## Programs in parts

Most applications cannot be closed, need the system library, and so are [compiled in parts](DESIGN.md#large-programs).

| Flag                     | The program is                     |
| ------------------------ | ---------------------------------- |
| None                     | [Closed, in parts or open](#tiers) |
| `--without inference`    | In parts                           |
| `--without parts`        | Closed if it can be, or else open  |
| `--without closed`       | Open, or in parts above 1.5 MB     |
| `--without closed,parts` | Open                               |

A profile makes a program in parts faster, and a large one also smaller:

```sh
bun cli.ts app.ts -o app --record app.profile
./app # Each run adds to the profile.
bun cli.ts app.ts -o app --profile app.profile
```

- In a small program, code that the runs of a profile have missed keeps most of the fast paths that it has without one. `--without floor` removes them, which makes the executable smaller. `--with floor` gives a large program the fast paths of a small one.
- The longer the runs of a profile, the more code gets fast paths. `--with thrift` leaves them out of what each run has seldom reached for its length. That saves a large program a few megabytes of memory. It mostly costs less than 2% of the CPU time, but more for an input that keeps such code busy. A saved profile keeps that choice, so the build that saves it needs the flag.
- `--profile app.profile --save-profile app.saved` also writes a small profile, which `--profile` takes too. That one outlasts edits of the program and new versions of the compiler, so it can be checked in. A damaged file is refused. Without `--sealed`, what it gets wrong only costs speed. With that, it also decides which declarations the build evaluates, so a new profile can change the results of a program that breaks the rule for those. So can an edit, since it knows the declarations that differed by their files and names. If one is gone, it leaves all of that file and all of that name. Test the build that is shipped.
- A second recording tells which machine code the runs need, which is then laid out together. That makes a large program a little faster and smaller in memory. Build with `--profile app.profile --record-coverage app.coverage`, repeat the runs, and build with `--profile app.profile --coverage app.coverage`. The other flags should be the same. The file has nothing of the input but which blocks have run, and only decides where code is. A function that has changed since is laid out by the profile alone, and the build warns if many have. What those runs have missed is far from the rest, so a tight loop that takes such a branch can take 1.6 times as long.
  With `--sealed --with survey` in both builds, those of the build's objects that the runs have read or changed share their pages too. That saves memory if the build makes several megabytes of them, mostly with `--whole-runs` below. With both, a start from the disk waits more often if its input leads to other objects. **Do not record it with private input:** the file, and the order of the objects in the executable, tell which entries of the program's tables the runs have looked up. The executable that records is up to 320 MB larger. Record it again after an edit of the source, or the gain is lost without a warning.
- `--with stowing` compresses the patterns that were compiled at run time and are seldom used, which saves a few kilobytes for each. The next search with one takes a few microseconds longer.
- `bun cli.ts --rehearse app -- <command>` makes a large program start sooner, most of all from the disk. It runs the command, watches each start of `app` in it, and appends the pages that those have touched. A thread then fetches them ahead, and ends with the start. The command should start it as users do, at a terminal too. It is the last step of each build, ahead of any signing, and its result varies with timing. Any run then copies up to 4 MB that the rehearsed ones have written. If it is killed outright, the executable starts slowly until it is rehearsed again. Without what `--map-by-page` needs, the list is coarser.
  With `--whole-runs`, it watches each run to its end. A start from the disk then reads what a quarter of those have touched, instead of all the data that the profile names. That takes less memory and fewer waits for the disk, if the command uses `app` as thoroughly as the runs of the profile did. If it only starts `app`, there are more waits than without the flag.
- With `--file-calls threads`, the default, an asynchronous call on a file takes a thread unless the kernel answers it from its caches. Under seccomp, as in most containers, it always does. `BUN_STATIC_TRUST_SECCOMP=1` in the environment says that the filter does not kill for `openat2`, `cachestat`, `preadv2` or `sched_setaffinity`. With `--file-calls inline`, the loop makes most calls on local files itself, except in servers. That takes less CPU time, but a disk that hangs stops the whole program.
- The resident size of a large program counts the cached pages around those that it uses. In parts, `--map-by-page` maps only the latter. That frees no memory, makes a start about a tenth slower, and keeps an idle userfaultfd open, which security tools may report. It does nothing under seccomp or before Linux 6.7.
- In parts, `--with unmapping` unmaps the pages of the executable after the start, at each rest, and now and then in between. The resident size then only counts those that are still in use. That frees no memory either, and the faults take a few milliseconds each time. But the kernel drops such pages from its cache more readily, and the first work after a rest may then wait for hundreds of reads from the disk.
- `--no-bundle` takes a finished bundle as it is, which is much faster. It must be one file from `bun build --target=bun --format=esm`, without `--minify-whitespace`, a direct `eval` or a default export.
  Stack traces then have the lines and names of the bundle. The build looks for no other files: workers and addons have to be given as entries, and data with `--asset`.
  A top-level variable named `__module` throws, `typeof require` is `"function"`, and raw text beyond ASCII is read as UTF-8.
- `bun run build` fills `dist/`, or the directory in `BUN_STATIC_DIST`, with what is the same for all programs, such as the compiler in machine code. That is ignored once Bun or a source of the compiler has changed, or if a file of it is lost or cut short, and a build in a terminal then says so. Only `bun run build` notices other damage, and repairs it. No build uses anything that the build of another program has left.
  The engines in it are shared by many programs, so they have more built-in modules than one program names. A module whose name is only computed may therefore load with `dist/`, and not without it. Import it by name somewhere to be sure.
- Without it, a build in parts (from 4 MB with `--no-bundle`) first compiles the compiler, unless it gets `--without bootstrap`. That takes 25 MB in the temporary directory, and the build does without it if it cannot run there. With `--no-bundle` it has to run next to the output.
- The static image is the same in each build, unless a prebuilt declaration is near its limit of two seconds, or the top level of an inferred program computes for seconds or holds tens of megabytes. The engine's part has the name of a temporary directory (`<outfile>.tmp0`, or the next free number), except with `--no-function-source` or `--keep`, or if it is a copy of one in `dist/`.
- A recording only fits the bundle and the runtime that it was made with. It keeps up to 128 runs apart, and their order does not matter.
- After 2 to 30 seconds of mostly waiting, a program whose heap has grown collects, moves its objects together, compresses its long strings and gives free memory back. It also compresses old long strings while it works, and expands those that it reads much. A job that expands many at once holds both forms until the next full collection, so its peak is higher by their compressed size (at most 32 MB, unless the program has rested).
- In parts, `--with attic` also shrinks the old objects that the program has left alone to about a quarter, and restores them when they are used. It is meant for a long session at a terminal, with a heap of 8 to 256 MB. It takes 1 to 3% more CPU time, in pauses of up to some tens of milliseconds, and 2 ms for each megabyte that is used again. It does nothing once the engine runs, if less memory is left than three times the heap, or with `--with records` or `tours`.
- `--with hibernation` takes its place, and only shrinks objects after 10 seconds without keys or much work, but then all that typing does not need. That can halve what an idle program takes, with or without a terminal, unless it is a server. Each time, it costs a pause of 4 ms for each megabyte of objects, during which those take up to half as much again. After the next key, they are restored in the background, so only what uses them before that has to wait.
- In parts, `--with bales` compresses up to 16 MB of typed arrays and buffers while the program waits. The first use afterwards takes 0.5 to 1 ms for each megabyte that it touches, and is a `SIGSEGV` that a debugger has to pass on. They lose their huge pages for good. It leaves out short ones, those above 8 MB, those of a large heap, and those that have been given to native code, and does nothing once the engine runs or less than 256 MB of memory are left. A limit on data that is set after the start, as by `prlimit`, can end the program.
- In parts, `--with ebbs` gives the memory of a surge back within seconds, even if a timer keeps the program from resting. That takes about 1% more CPU time, and makes the next surge a little slower.
- In parts, `--with dikes` collects between the operations that a text of several megabytes passes through, so that its copies do not pile up. That takes 30 to 100 ms for a text of 10 MB, and not much more for several in a row, which can double the time of a short program. One that leaves its files for the collector to close runs out of descriptors a little more easily.
- In parts, `--with refreezing` keeps a compressed string that is read expanded only until the next collection. Each of its next five reads then takes about 1 ms per megabyte. With `--with reaping`, a program at a terminal also collects sooner after it has replaced a long buffer, and closes the holes of its heap sooner, for about 2% more CPU time.
- A constant of a module, such as a literal, a `Set` or a pattern, may be made at its first use. It then sees a constructor that reflection has replaced, and a bad pattern that is put together from constants throws there.
- A stack trace does not show a name that a closure is given at run time, and lacks a few built-ins, such as a generator's `next`. A few columns differ.
- The error for a method of `undefined` or `null` may have the place of the call, not that of the receiver.
- The `BigIntStats` of a synchronous call has another constructor than that of an asynchronous one.
- A getter of a class that is read on its `prototype` before the program's first call sees top-level constants that are not yet declared.
- The error for a private method of the wrong object is worded as for a field.
- The first evaluation of a class or a constructor that gets an instance is never freed, nor is what its methods capture.
- What a function that runs once has in its captured variables is not freed, unless only callbacks and local helpers capture a variable that no longer changes (not in a loop, in another callback or with `--sealed`), or that function gives one of them to a `WeakRef` or a `FinalizationRegistry`. What a block at the top level has in them is not freed either.
- In the namespace of a built-in module, the members that it loads on demand are accessors until they are read. So are all of `node:process`.
- A named import of a built-in accessor is read at its first use, so it sees a store through a computed key. `syncBuiltinESMExports` needs the system library, and a call that spells it.
- Outside of parts, `Error.prepareStackTrace` is undefined until the program sets it. `markAsUncloneable` may miss an array, a `Map`, a `Set` or a `Date`.
- `import source` takes a file that is in the executable, or a `data:` URL in base64. A computed path has to be that of an imported file or of an `--asset`, and a relative one starts at the entry's directory. In a cycle, a read of its binding may throw a `ReferenceError` until its module runs. Put it above the other imports.
- A replaced `RegExp.prototype.test` or `exec` may get the same object from each evaluation of a literal. What inherits from a frozen pattern can get its own `lastIndex`.
- The system library and `with` call a replaced iterator of arrays, and `with` a replaced `call`.
- `delete globalThis.Map` has no effect. With `--without system`, the namespace of `path` lacks a key.
- `instanceof` may use the own `prototype` of a bound function, and a spread misses a key that one of its getters makes enumerable.
- With `--sealed`, a dead object in the frame of a running call keeps what it refers to.
- The limits are 128 MB of data and 216 MB of machine code. A build that records has more code.

With [the system library](DESIGN.md#the-system-library), files, child processes, signals, terminals, TCP, UDP, DNS, TLS, `node:http`, `node:http2`, `Bun.serve`, `ws`, `fetch`, web streams, compression, `bun:sqlite`, `Bun.Glob`, most uses of Bun's parsers of data, `Bun.Image`, `Bun.Terminal`, the usual signatures and `AsyncLocalStorage` need no engine.
`--without system` leaves it out.

The build compiles each WebAssembly module that it finds in the program's literals, its assets and the files that it names, also a variant that a package never loads. That can add tens of megabytes to the executable. `--without wasm` leaves them to the engine.

Of the static tier's own variables, a finished executable reads `BUN_STATIC_STATS`, `BUN_STATIC_MEMORY_MB` and `BUN_STATIC_BYTES_INSIDE`. The others are for the compiler, or for builds that check, record or verify. Otherwise it reads the variables that one from `bun compile` does, such as `BUN_OPTIONS`.

`--exec-argv=<option>` builds in one of Bun's options, as `--compile-exec-argv` does. `runtime/system/options.build.ts` lists those that hold for static code, and the build refuses the rest.
One of the rest in `BUN_OPTIONS` starts the engine at once and gives it `fetch`, but the library may still ignore it. A preload needs `--allow-code-from-disk`. Without that, a program refuses it, or if it lacks the system library, warns and goes on until it needs the engine. With the flag, it is like any other code from the disk. But a program that is compiled with inference may miss some of its changes, and warns of that at its start. The preload comes behind the statements that the build has run, which include the named imports of built-in modules, and ahead of all others. A closed program sees the variables that it sets or deletes in `process.env`, but mostly not what it does to globals and built-ins, nor a new object in the place of `process.env`. A closed program runs it late or not at all if it has rules, `noHeap`, `--strict` or `--no-collector`, or if it can only be closed without the engine, as when it changes `process.env` or adds to a built-in. Build with `--without inference` if a preload has to apply, or with `--without system,inference` if it also hooks the classes of the network or of other modules.
With `--disallow-code-generation-from-strings`, `Function("return this")` and what `Function` has made during the build still work, and `Bun.inspect` throws on a static function.

`--no-function-source` leaves the source out of the executable, which then loads no code from the disk. Every function and class prints as a native function, and errors quote no expression. Names are not obfuscated. Static frames name their files below `/$bunfs/root`, as `import.meta` does, and not from the directory of the build. Those of workers stay as AOT has them.

`--no-function-names` does that too, builds in parts, and leaves out the names of the program's functions and classes: `name` is `""`, unless it comes from a computed key, and their frames are anonymous. Check code that reads names. Unlike with `bun compile --obfuscate`, frames keep their files and lines. The names of properties and exports stay, and so do those in workers and forked modules, which the build warns of. `--minify` and `--obfuscate` are errors.

An entry that reads `isMainThread` and its own path may be its own worker, so the executable also has all of it in AOT, and the build says so. Further entries are workers and addons, as with `bun compile`, and `--root` and `--asset-naming` decide the names in the executable. `--allow-code-from-disk` lets the engine import other files. Those get the engine's built-in modules. So that the program can share objects with them, it then also has the engine's servers of TLS, `http2`, `ws` and `dgram`, and its servers of HTTP too if it first looks at their classes. `--without sharing` keeps them static. Their subscribers of `diagnostics_channel` count for static code.

These still start the engine: evaluated text that is invalid, is very large, looks like a script of its own or has `eval` or `import()`, `node:vm`, WebAssembly that the build has not found or that has exceptions, GC types or shared memory, workers, the sockets of a `cluster` worker, `Bun.listen` and `Bun.connect` with TLS, `Bun.serve` with HTTP/2, HTTP/3 or HTML routes, `blob:` URLs, IPC, [some cryptography](DESIGN.md#cryptography), `assert.partialDeepStrictEqual`,
ranges, durations and most `-u-` tags in `Intl`, most members of `Bun`, and the rarer invalid arguments. The library differs from Bun in these ways:

- `require.cache` cannot be frozen or get a permanent property, and is another object than a `Module._cache` that is read by a computed name.
- Bun's modules that are written in JavaScript do not see a replaced global other than `Date`, nor a replaced method that has a private name in Bun, such as `call`, `Object.keys` or `Map.prototype.get`, where some would in Bun. An API of the engine, such as `URLPattern`, does not see what the program adds to `Object.prototype`.
- A printed error has no lines of source. A custom `inspect` runs twice if a later value of the same message takes the engine.
- With `--file-calls inline`, most asynchronous calls on local files block, unless a server is listening. In its first second, and after `unref()`, a server only counts for 100 ms after traffic from a client. An open connection or a pending request is not enough. `fetch` makes no progress while the program computes, so its timeout may pass, as in Node.js. A request does leave during `spawnSync` and `sleepSync`, and before an exit that follows a computation, which then takes up to a second. A thread sends the short requests of a program that keeps making many at once.
- After `process.stdin.unref()`, a program that still listens but has nothing else to wait for can exit with code 0 before it has read all of a pipe or a socket, where Bun often gets to the end. It usually warns, but may not, as when no input has come yet, little is left or only the `end` event is missing. Do not call `unref()` while the input is still needed.
- With an `agent`, in a program that uses no module for TLS, `node-fetch` is the engine's, and its response is no instance of the imported `Response`.
- A change to `http.STATUS_CODES` does not reach the engine's servers, and one to the prototype of `IncomingMessage` does not reach a client. Code that the engine evaluates still finds a method of a native class, such as `Request`, `Response`, `Headers`, `Blob` or `URL`, that the program has replaced, since AOT has locked those.
- `_http_common` is the engine's, so neither it nor a replaced `HTTPParser` has to do with the parsers of `node:http`. The `_handle` of a socket has only what Bun's modules use, and one of `Bun.connect` in its place fails with `EISCONN`.
  A socket of `node:net` reads at most 64 KB at a time, as in Node.
- In a `cluster` worker, classes such as `http.IncomingMessage` are the engine's, so a change to them does not reach a client. The module lists the members of the primary's.
  A response that emits `close` before its end closes the connection if it still has the socket or has a head, its request is incomplete, or another one waits.
  What a method of `cluster.Worker` stores when it is called on the prototype itself is not seen.
  Once the engine runs, a client in the same process may see a connection close before the server's listeners do.
  `NODE_UNIQUE_ID` stays in `process.env` until the worker loads `node:cluster` itself, and for good unless it is in parts.
- As with `bun compile`, nothing is published on the `console.*` and `module.*` channels of `node:diagnostics_channel`, and the build warns of that. `url.parse` gives no warning of its deprecation.
- The marks and measures that code in the engine makes only reach an observer whose callback is there too.
- A response copies what it cannot send at once, where Bun keeps a large buffer from being detached.
- A static `Bun.serve` leaves a `Response` its headers once it is sent. Its error page has no lines of source. The source of a body sees the `AsyncLocalStorage` stores that the handler of the request has entered. After 4096 tiny chunks, the stream of a request joins those that arrive together. So does the engine's `Bun.serve`, after 4096 chunks in a single read.
  A `reload` that needs the engine gives that the listening socket. An earlier connection follows once it has no response pending. Until then, a pipelined request is redirected to itself with a 307 if only the engine can send its new route, or if the body of that does not fit into 1 MB for all routes.
- Code that the engine evaluates has its own modules of the network. Their defaults, the servers of `dns`, and the global agents with their settings hold for both tiers, whichever sets them. So does a change to `fetch`, to the methods of agents, or to another function that connects, listens or looks up a name. `MIRRORED` in `runtime/protocol.js` lists them.
  **Any other hook is missed by the clients and servers of the other tier:** a replaced method such as `net.Socket.prototype.write`, an accessor, a member with a symbol for a key, a new prototype, a replaced `net.Socket`, or a listener of a global agent.
  **Some are missed silently:** a change to a class that no module exports, such as `Http2Stream`, or that code has only reached through an instance; a plain value or a new getter in a prototype, other than `blockList`; a deleted method, or one replaced by a function of Bun's, such as a result of `promisify` or a renamed one of `deprecate`; a further listener of an event that has several; a member of `MessageChannel`, `MessagePort` or `Performance`, or a function of `stream.promises`, that other code has replaced; and a hook of `createHook`. The servers of `net` and `http` miss a replaced `Bun.listen` or `Bun.serve` in their own tier too, and `child_process` a replaced `Bun.spawn` or `Bun.spawnSync`. They warn of it, except of a proxy for `Bun.serve` in a program with Sentry. If the program has replaced a function of a module such as `fs`, and other code then wraps that too, the wrapper does not lead to the program's replacement. The program's own calls then skip it as well, although the warning only speaks of other code. Each tier has its own global agents, so their other fields, their identity and `destroy()` only hold for one.
  The engine's `instanceof` knows the program's objects as a `net.Socket`, a `tls.TLSSocket`, an `http.Agent`, an `https.Agent`, a `Server` of these modules, or a request or a response of `http`. It does not know them as a `ChildProcess`, or as instances of the classes of `http2`, `fs` and `zlib`.
  A request, its agent and its socket may be of different tiers, and share Bun's private symbols for that.
  **A TLS client throws if it would miss a replaced method of `TLSSocket.prototype`.** Only the names of Bun's own methods count. It also does if there is a hook that may be handed the socket, and that code spells `constructor === TLSSocket` or `TLSSocket.prototype.isPrototypeOf`, which would be false for it. Use `instanceof` instead. Any other hook is missed with a warning, which `NODE_NO_WARNINGS` and `--no-warnings` do not hide.
  **Build with `--without system,inference` to make these hooks apply.** All code then has the engine's modules, which takes more time and memory. With `system` alone, the program may be inferred, and miss the hooks of a preload. The program can then no longer replace the methods of what `Bun.serve` returns in their prototype: that throws, as with `bun compile`. Its `process.domain` stays undefined, and iterating over `Headers` or a `CookieMap` silently skips a replaced `Symbol.iterator`.
- The `timeout` of a socket of `Bun.listen` or `Bun.connect` is exact, where Bun's may be four seconds late. `Bun.dns.prefetch` does nothing without the engine.
- A body or the output of a child that is collected whole throws a `RangeError` when the heap is nearly full, and `zlib` fails with `Z_MEM_ERROR`. A long queue of a web stream, a `FormData` and a `URLSearchParams` throw one too.
- Near the memory limit of its container, a server collects more often, and the engine's threads briefly wait for the program to take their earlier results. As in Bun, no client waits or is reset for that, so a server that needs more than the limit is killed. `BUN_STATIC_MEMORY_MB` in the environment of the executable sets a limit where none can be found.
- A server that has to read its own code again for lack of memory collects sooner, also where it cannot find its limit. It then splits its executable into up to 8,200 mappings. One that uses the engine for each request may still need a few megabytes more than Bun.
- **A [full heap](#limits) ends a server like any other program,** with `fatal: out of memory` and exit code 70, even if the machine has more memory and Bun would go on. That is at about 22 GB of live objects and strings, or at 2.5 GB where the process may not patch its own code. No client is turned away before that, so a server has to bound what its clients make it hold.
- A server's `new tls.TLSSocket(socket)` removes the `data` and `readable` listeners that `socket` has. One that is added later hears the encrypted bytes, and so do all after `server.emit("connection", socket)`.
- A socket that comes from another process is the engine's. After `server.emit("connection", socket)` its TLS runs there, so a short request takes about twice as long as with `--without system`. Its sessions cannot be resumed through the server's own listener, unless the server has `ticketKeys`.
- A property such as `get`, `value` or `length` on `Object.prototype` makes calls of the library throw. One that is defined there as not enumerable may be taken for an option of a stream or a formatter, for example. The native parts of `fetch`, `WebSocket`, sockets, servers, `Bun.spawn` and `node:fs` ignore it, as in Bun. A read-only one with a common name, such as `size`, may make streams throw.
- A getter among the arguments of `crypto.subtle` or `node:crypto` may run twice. An error of `crypto.subtle` has an empty stack, and a `Bun.CryptoHasher` prints with `[Getter]` in place of its values.
- If the engine has got a `Headers` before its `Request` or `Response`, evaluated code finds another object in `headers`, which shares its entries.
- A `MessagePort` has the methods of Node.js, such as `on`, even before `node:worker_threads` is loaded. One with a listener keeps the process alive even if nothing refers to the other port. That only ends if it has had a message, has no listener for `close`, and both ports are collected, which its listeners do not prevent. A `BroadcastChannel` is only collected once it is closed.
- There are no domains for sockets. A trace lacks their events and those of files, the console and threads, as the build warns. A `PerformanceObserver` of their entries starts the engine. The test runner's fake timers reach `setTimeout` and `setInterval`, but no clock.
- In a stack trace, the library's functions may have other names than Bun's native ones.
- The signals of `AbortSignal.any` that share a source may be told in another order once the engine has some of them.
- **A `WeakRef` may be cleared sooner than in Bun.** An async function keeps its parameters while it waits, and `this` if it mentions that, provided the program spells `WeakRef` or `FinalizationRegistry`. Of an argument that is not used again, collections mostly free what no weak reference needs. Local and captured variables, and other parameters, may go after their last use. A generator that seems to stand for an async function, or that makes a weak reference, keeps its parameters too, and those that it uses of the function around it. An `AbortController` that only those hold can then miss an abort. Use an async function that is not transpiled to a generator, or keep the object in a `Set` until a `finally` deletes it.
- Only a collection clears a `WeakRef`. A `FinalizationRegistry` calls back soon after any collection. In parts, that may take a second while fewer than 16 targets are registered, except after `Bun.gc(true)` or a look for dropped data. An open program clears nothing until it has thousands of targets or megabytes to gain, or calls `Bun.gc()`.
- In `bun:jsc`, `edenGC` collects only the engine's objects, and `heapStats` counts only those, as does a heap snapshot. The build warns of that, unless only a package uses them. `heapSize` and `heapStats` include the size of the static heap only in a program in parts, which one that spells `heapSize` is by default. The `arrayBuffers` and `external` of `process.memoryUsage()` leave out small static buffers.
- What a program drops without allocating stays until it allocates again or calls `Bun.gc(true)`, however long it is idle.
- `buffer.transfer(0)` frees the memory at a later collection, not at once. While a view of the buffer is reachable, its addresses stay taken. So does its memory, if it has less than 64 KB, if the engine has seen it, or if it was transferred to any other length. A program that keeps such views for a while and then drops them also keeps that much memory for its next buffers.
- A getter or a `toJSON` may run twice if a call goes to the engine after all.
- As in Node.js, what a listener of `unhandledRejection` starts keeps the process alive, and a paused socket does not notice a reset.
- What has arrived of a body can be read after its connection has failed, if the stream has had a reader by then.
- Cancelling one clone of a body that is still arriving does not wait for the other clone, unless the body is one of the engine's own.
- A child's output comes in smaller chunks. So once a branch of its `tee()` has been read, cancelling one only waits until all of the output has arrived. A `tee()` in the engine waits for the other branch, even where Bun would have reached the end.
- [test/fuzzers/system/known.ts](test/fuzzers/system/known.ts) has smaller differences.

### Starting from the build's memory

With `--sealed`, the build evaluates the declarations at the top level of modules, and each run starts with their values. With a
profile, that is the modules that it has seen run. A statement is left to run time if it is no declaration, or if it reads the
process, the clock, a file or a variable that something assigns, or changes a built-in or a value of another module. `--keep` lists those in
`left.txt`, with the reasons. `--without snapshot` leaves all.

**The rule:** a declaration must not depend on a change that was made at run time to an object of an earlier declaration.

```js
export const store = new Store(); // Its methods hand out a Map that it keeps in a field
export const load = () =>
  store.update(map => map.set("color", process.env.COLOR));
// In a module that is imported after a call of that:
const color = store.settings().get("color"); // May be undefined --with encapsulation, since the build has not called load()
```

A top-level statement that is left makes its changes at run time too. A declaration that uses such an object is left as well, unless it always runs first.
The build finds an assignment, `delete`, `Object.assign`, `push`, `set` and the like on a path from a top-level variable (`cfg.db.port = process.env.P`),
from `this` or from a captured variable. It follows other variables, patterns, loops, literals, `require` and `import()`, the results of top-level functions, and
the parameters of functions and methods, by their names. Unless the build is `--without caution`, it also follows the result of one method on a path from a top-level variable. The receiver and the arguments of a call that is the statement count too.
What a method or a callback stores to may change at any time, so only its own module uses that during the build, up to the next statement that is left.
Data on a path from a top-level variable also counts as changed by code that passes it on, stores it or returns it, unless it is frozen. `--without caution` drops that, and so evaluates more.
Functions, instances of the program's classes and objects that mostly have functions are no data.
Those may change at any time, and so may data that has a function, a promise, a pattern, the object of a namespace, data that a method such as `sort` hands out, and all that any of them holds.
`--with encapsulation` takes them to change only in the ways above, and so evaluates more. The build then warns of the declarations that rely on that, and `--keep` lists them in `risks.txt`, by the object that they use.
A build that records or verifies needs the same setting as the final one. The build warns of a profile with the other.
Neither the default nor that list covers a top-level function that the declaration only passes on inside of another function, or the third parameter of a callback that the build cannot identify.
This is no proof. Where the build relies on that, or is `--without caution`: of those objects, and of what code has from `this` (as above), from a closure or from a namespace, it misses an object that is stored in another at run time, passed inside of a literal, returned by another method or a getter, or given to a function by another name.
It misses a store through a proxy or a bound method that the build has made, and a function or class under a computed key that is read through another variable. A declaration that makes a closure over such an object, or keeps such a function, is taken not to have looked into it.
It also misses a store to a member of a function that, around a cycle, precedes the function's own module.
And a declaration that changes nothing during the build is not run again: `const done = settings.clear()` does not undo `load()`. As a statement, it does.
A store to a member of a top-level variable, as in `theme.color = settings.get("color")`, counts as a declaration, but is made again if it has changed nothing.
A call that replaces an object by an equal one does not count as a change.

The same goes for built-ins. A declaration is left if it uses a built-in module other than by a named import, a member with
settings (`inspect`), a global that the program assigns by name (`Date.now = f`), or `Reflect` other than for a standard member.
It does not see other changes, such as one to a prototype, nor an asynchronous context.

Code that reads a variable before its declaration may see its value already, which breaks the rule as well. A later assignment is not seen early otherwise, so `let log; start(); log = new Logger()` is fine.

The build guards against callbacks and cycles, whatever the size of the program, so `--with caution` changes nothing. `--without caution` evaluates those declarations anyway and warns of them,
and `--keep` then lists the places in `risks.txt`.

A few differences give no error in any build:

- `RegExp.$1` and the like start with the last match of the build.
- The executable has all of a string whose slice is kept, and may have what a kept string or object has shared its memory with or held before. Keep secrets out of declarations.
- A few changes take effect even if their module is never loaded: to the `name` or `length` of a function, to the prototype of a built-in
  iterator, by `setPrototypeOf` of an array or `compile` of a pattern, and to a top-level function that only the body of another passes on, as in `() => Object.assign(f, members)`.

The modules of a cycle of imports may be evaluated in another order, so their declarations must not depend on that either.

Breaking the rule gives a wrong value and no error. A build with `--verify-prebuilt` evaluates everything at run time, and exits with 70 at
a declaration whose value differs from that of the build, that is read too early, or that only throws or exits at run time, or appends to the file that `BUN_STATIC_MISMATCHES` names. Run the tests
against one. It does not compare prototypes, symbols, or what a declaration stores in the object of an earlier one. `assumed.txt` lists the objects that declarations of other modules have used. A function that says `"use run time"`
leaves each declaration that calls it to run time.
Verifying misses a side effect that a declaration only has at run time, such as calling a listener that was added then. An executable that does not verify skips that effect.

A sealed build with `--record` compares in the same way, and a build with its profile leaves the declarations that differed to run time.
That only covers what the recorded runs do. A recording that was made without `--sealed` has compared nothing, and the build does not say so.
The differences are in `<profile>.mismatches`, so keep the files beside a recording with it. A saved profile needs none of them.

A recording also has the patterns that its runs made with `new RegExp` and used, as well as all those of more than 8,192 characters. They are in `<profile>.patterns`, which is as private as the input of those runs.
The build only compiles and saves those that are the program's own text: a whole string or pattern of it, or what it plainly puts together from constants. That needs no `--sealed`.
`--keep-recorded-patterns` takes all of them, which is faster if a library computes its patterns. Their text then ends up in the executable, and in a saved profile, so do not record with private input.
Both the build that saves a profile and those that use it need that flag.

With `--sealed --with shapes`, the build also makes the shapes that the objects of the recorded runs have had, so that processes share their memory. They are in `<profile>.steps`, which is as private as the input of those runs.
Only keys that are strings of the executable count, and indexes below 16. But which of those the objects have had, and in which order, ends up in the executable and in a saved profile, so do not record with private input.
Both builds need this flag too. It is meant for large programs: the executable grows by a few megabytes, and a small program may take more memory than without it.

### Sealed built-ins

With `--sealed`, a program cannot replace or delete `Object`, `Array`, `String`, `Number`, `Boolean`, `Symbol`, `Math`, `JSON`,
`Reflect`, `Map`, `Set`, `WeakMap`, `WeakSet`, `RegExp`, `Date`, `Promise`, `BigInt`, the common typed arrays or global functions such as `parseInt`,
nor a member that they, their prototypes or those of functions, iterators and generators have. It cannot give these other prototypes, nor add to
the prototypes or most of their methods, nor replace `Error`, `TypeError`, `RangeError` or `globalThis`. That throws a TypeError, in dependencies too, or fails the build if a statement at the top level of the bundle plainly does it. [A lint rule](#lint-rules) finds the direct cases, also in a bundle.
A constructor, a namespace or a method of `Object.prototype` can get a value under a new name or a symbol of `Symbol.for`, and that can change again. So `reflect-metadata` works, and so does `(counts[word] ??= { n: 0 }).n++` for a word that objects inherit, other than `__proto__`. An inherited name or `prototype` is not new. A program can also set `Date.now`, and give a prototype other than that of `Object` a new
method, if it spells that out, as in `BigInt.prototype.toJSON = f`. It can replace the `constructor` of the prototypes of functions, to hide that from guests. It cannot add an accessor, or a name that built-ins call on any object, such as `then`. Subclasses work, and so does a method of the instance itself, though an array, a collection or
a pattern may have that read after the arguments of its call. So may any other object with the prototype of a collection or a pattern.
The generators of an inner function that is only ever called share a prototype, which is sealed too.
A promise that has been reported as an unhandled rejection cannot hide what it inherits, or get another prototype.
The seal is that of static code. Code that runs in the engine, as that of `node:vm` does, may get no error for such a change, and
static code goes on with the original, with a warning if evaluated text names the built-in or code has been loaded from disk. Most of the gain needs a profile.

A sealed build also leaves out checks and [unreachable code](DESIGN.md#removal), and frees objects, by [proofs](DESIGN.md#proofs). **A wrong proof is a memory error, and each review so far has found some.** `--without solver,ownership` turns them off.
`--without trust` keeps both, but [tests the facts](DESIGN.md#guards) of the solver or does without them, so that a wrong one at worst ends the program. With a profile, that costs packages 4% of their CPU time on average, and a tight loop over objects up to 2.6 times its time.

The solver may take 2 GB and 32 times the size of its input, or as many megabytes as `BUN_STATIC_SOLVER_MB` says. The build fails if it needs more, crashes or is killed. Under `ulimit -v` its tables are smaller, and a large program may find no room in them. Only `--without solver` builds a sealed program without it.

`--with records` also gives fixed layouts to the objects that one part has every use of, and [stores them inside their owners](DESIGN.md#records). Without it, a sealed program that is mostly small objects, such as points, vectors or trees, can take three to six times as long and over twice the memory. It is off by default, since it has had several memory errors. Record a profile with the same flag. Declared structs and owned fields do not need it.

### Lint rules

`lint/index.js` is a plugin for `bun lint`. The compiler does not rely on it.

```toml
[lint]
plugins = ["./bun-static/lint/index.js"]

[lint.rules]
"static/no-changed-builtins" = "error"
```

- `no-changed-builtins` finds changes that would throw under `--sealed`. It does not follow aliases.

## Annotations

[`index.ts`](index.ts) has `region`, `noHeap`, `i32` and `must`. None is trusted, and all run under plain Bun.
`--no-collector` fails the build if an object that the program makes is left to the collector. Strings always are. `--explain` names the store or escape that is in the way.
With `--sealed`, it lists the busiest allocations, each with its owner or with the place where the proof ends.

### Declared structs

A program that is built with `--sealed` can declare the state that inference loses track of. An annotation is a directive, which any other engine ignores, or a line of the [signatures](#signatures) without the `use`.

```js
class Tree {
  constructor(key) {
    "use class Tree { readonly key: int, private left: Tree | null }";
    this.key = key;
    this.left = null;
  }
}
function push(list, value) {
  "use struct Link { value, next: Link | null }";
  "use let list: Link | null";
  return { value, next: list };
}
```

| Annotation                      | Applies to                                                                                                       | Gives                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `struct <Name> { <fields> }`    | Literals with just those keys, in that order                                                                     | A packed object. A read of a field is one load, whose type is known               |
| `class <Name> { <fields> }`     | A class without a superclass, or a constructor function. The fields are in the order in which it first sets them | The same, a prototype that cannot change, and direct calls of its methods         |
| `struct <Name>`, `class <Name>` | More places of one that is declared elsewhere                                                                    |                                                                                   |
| `let <name>: <type>`            | The value that a parameter or a variable starts with                                                             | One check, and none where it is used                                              |
| `borrowed <name>: <kind>`       | A parameter, if it is a `function`, `array`, `object`, `map`, `set` or `string`                                  | The build fails unless the function provably does not keep it. It changes no code |

A type joins `undefined`, `null`, `true`, `false`, `boolean`, `int` (32 bits, not `-0`), `number`, `string`, `symbol`, `bigint`, `function`, and either `object` or one declared name, with `|`. The default is `any`.
A field takes 8 bytes if it may be a number, but 4 as an `int` or without numbers, and 1 with only the first four types. It may be `readonly`, and in a class `private`, which only `this.name` in its members can use.
The header takes 8 bytes in a struct and 20 in a class. All `rare` fields of an object take 4 bytes together while they are `undefined`, and from then on 8 each, and a call for each use.
A field `#` in front stands for the private methods. `Name@2` is another class of the same name, which is needed where both have `#` members. A directive applies to its function and all that is inside. Names have to survive bundling, apart from a number at the end.

**No annotation is trusted.** What the source shows to be false fails the build, as does one that matches nothing. Anything else throws a `TypeError` that says "breaks the annotation" or "breaks its annotation", also in sloppy code and from `Reflect`:
a value of another type, a new or deleted key, other attributes, `Object.freeze`, a subclass, a method on another `this`, a change of the prototype, a listing of private values, or for a struct `Object.seal`, `Object.preventExtensions` or a private name. The program can catch that, and then behaves unlike under Bun.

A field `owned <name>: <struct>` has that struct **inside its owner, with no header, pointer or allocation**, also where the owner escapes. The name is then private to the file: there, each `.name` has to be of that owner, and elsewhere it throws.
The build fails, with both places, unless the struct is a new one of that file which nothing else keeps, the field is never assigned to, and what is read from it is only used for its fields. That may be passed to the file's own functions, compared, and kept in
their variables, closures, and arrays and maps with [a few methods](DESIGN.md#records), where it keeps the owner alive. It must not meet any other object, not even the same struct of another field. An owned struct owns nothing itself. `--without embedding` takes `owned` for `readonly`.

Declare what lives long. A packed object takes about a quarter longer to make, copy, list or serialize, and up to 70% longer to use by a computed key or in code that has no profile. Reading a key that a struct lacks takes a call, unless the solver or the profile knows that one struct.
`--without decoys` gives a struct the header of a class, and `--without rare` ignores that word.

To have the compiler propose annotations, build with `--observe <file>`, best with a `--profile`, run the executable, and print them with `bun cli.ts --propose <file>`. It does not propose `owned` or `borrowed`. With `--signatures`, it observes those instead of enforcing them.
**A proposal only holds for the runs that were seen**, so check each against the source.

## Signatures

`--signatures <file>` gives types to code that stays unmodified. [`bench/signatures`](bench/signatures) has examples.

| Rule                        | Meaning                                                                                              | If it is false                                 |
| --------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `<expression>: <type>`      | Every read or call of this form has the type. `_` matches anything                                   | The program aborts there                       |
| `generic <function>...`     | One copy for each call site                                                                          | It cannot be                                   |
| `closed`                    | Nothing that runs needs a dynamic object or an operation of the engine, so the program is closed     | The program aborts there, or the build fails   |
| `sparse`                    | Any store may make an array sparse, also one under a counter. That is slower                         | It cannot be                                   |
| `aot <function>...`         | It runs in the engine. The bundler's `require_name` stands for a module. This makes the program open | It cannot be                                   |
| `build Date.now`            | Initialization may read the clock during the build                                                   | **Not checked:** it sees the time of the build |
| `in <path or *> [function]` | Limits the expression and `generic` rules that follow                                                |                                                |
| `type <Name> = <type>`      | An alias                                                                                             |                                                |

A type is a primitive, `object`, `plain`, `array`, `typed`, `function`, a class name, `{key,key}` for literals with
those keys, or `@function` for the arrays, closures and empty objects made in it, combined with `!`, `&` and `|`.
`unreached` says that an expression is never evaluated.

- **No rule applies to a program in parts**, but for [declared structs](#declared-structs) in a sealed one. Only `aot` and `build` apply to an open one.
- Unlike `--strict --allow-traps`, `closed` keeps dates, BigInt and accessors. **A run only shows that it holds for that input**, and error paths often break it, as by reading `error.stack`.
  It may abort early: at a read that only might be of an error's stack, at a class whose method is detached elsewhere, at a function that is renamed and bound or printed elsewhere, or at a date in a program that may change `process.env`.
  Printing an object still starts the engine where it would, as on a terminal with colors. **After that, `process.exit`, `process.stdout.write` and an error in a callback abort.**
- Rules see the bundled code, in which a variable that is used once may be gone. `key` also matches `key2`, which the bundler
  may have renamed it to. Only a bundle has paths. Code that runs during the build is not checked.
- `{key}` does not see the keys after a spread. `@function` does not see build-time objects, or those of a shared built-in.

`--explain`, and the error when inference gives up, list where types first mix. For a program in parts, add `--without parts`.

## Results

These are from earlier versions, and have not been measured again.

Against `bun compile` of the same build, on x64 without LTO, signatures or `--assume-env`. **Open programs are slower than AOT, and save memory only if the engine does not start.** When this was measured, a program of up to 1.5 MB that could not be closed was always open.

**The figures for packages are for loops that call one library,** on a small input and without I/O, and most of those programs are closed. They need not carry over to whole applications, which are mostly in parts, and may take more CPU time than with AOT.

From an earlier version that counted references to one that traces, with all else that changed between them. These are geometric means of the least CPU time of three runs.

| Programs                                                                  | CPU against AOT | Peak memory against before |
| ------------------------------------------------------------------------- | --------------- | -------------------------- |
| 56 packages that the collector was tuned on                               | 0.67x → 0.53x   | 1.04x                      |
| The other 59 for development                                              | 0.71x → 0.57x   | 1.00x                      |
| 54 of `bench/`, which it was also tuned on                                | 0.72x → 0.69x   | 1.05x                      |
| 22 of those with their signatures, of which `weak` and `acyclic` are gone | 0.65x → 0.63x   | 1.19x                      |

**A large heap that turns over steadily has lost.** Against a version that counted references, splay now takes 2.0x the time and 42 → 69 MB, and cache 1.3x and 52 → 75 MB. That is 0.65x and 0.56x of the time of AOT.
A loop that only makes symbols and uses them as keys takes 3.6x its earlier time when closed, 2.0x when open and 1.2x in parts, with a quarter to half of the memory. These are medians of three runs.
`--without drops` changes the mean of `bench/` by less than 1%, and `--without drops,stack,values` costs 8%. `--without turns` takes 1.2x the memory.

With tracing, the 54 held-out packages all agree with AOT, with 0.58x its CPU time (0.72x before) and 1/11.3 of its memory (1/11.5 before). 46 are faster than AOT, and the slowest takes 4.4x.

In a later version, on another machine, they all agree, with 0.57x its CPU time (0.57x before) and 1/10.8 of its memory (1/11.5 before).
On the packages for development, that growth is pages of Bun's own code, which is linked without an order. The test for a rope in `str_code` costs `fastest-levenshtein` 27%.

**What follows was measured with reference counts.**

These are the 54 packages of `test/libraries.ts later`, which nothing was developed against. All give the right result, with 0.69x the CPU time and 42 → 3.9 MB. 40 are faster than AOT, and the slowest takes 4.6x.
Those are single runs, and **the ratios depend on the machine**: an earlier version gave 0.71x on this one and 0.75x on another.

| How it runs                 | Packages | CPU   | Peak MB  |
| --------------------------- | -------- | ----- | -------- |
| Closed                      | 42       | 0.62x | 42 → 3.2 |
| Open                        | 11       | 1.05x | 44 → 6.1 |
| Open, and starts the engine | 1        | 0.77x | 47 → 55  |

With the `closed` rule and `--assume-env`, three of the 12 open ones still run, and the 54 take 0.68x. [DEVELOPING.md](DEVELOPING.md#3-speed) says why the rest stay open.

The 115 packages for development take 0.68x. 88 are closed, none starts the engine, and the slowest takes 2.3x.
With their signatures, the 32 packages of `bench/` take 0.63x and 62 → 5.6 MB. Its other 22 programs take 0.97x, and `ml`, whose inner loops come from `eval`, 10x. In an earlier version, those two sets took 0.63x and 0.95x here, and 0.58x and 0.87x on the other machine.
Loops that do nothing else still meet cliffs, mostly where AOT removes or vectorizes the work. In nanoseconds, on one machine, and without a profile in parts:

| Operation                                           | AOT        | Closed     | Open   | In parts |
| --------------------------------------------------- | ---------- | ---------- | ------ | -------- |
| Slicing `arguments` and applying a function to that | 12         | 19         | 20     | 33       |
| A call that loops over three rest arguments         | 0.3        | 3.6        | 3.7    | 19       |
| One element of a typed array, in a loop or `map`    | 0.1 to 0.6 | 0.6 to 1.3 | 4 to 8 | 8 to 11  |
| `await` of a function that awaits, if that suspends | 8          | 33         | 77     | 82       |
| A literal of 200 numbers that is kept               | 2.3        | 25         | 25     | 88       |
| A caught `TypeError`                                | 48         | 67         | 140    | 180      |
| A store to an object of the engine                  | 0.6        | 95         | 125    | 160      |

In a loop, while no other job waits, that `await` does not suspend, and takes 0.5x of AOT's time when closed and 0.7x when open. It always suspends in parts, and in an open program that spells `.stack`.
`await new Promise(...)` takes 2.4x, 9x and 15x, and a step of an async generator 1.9x, 5x and 6x.

Where an open program's arrays are dynamic, its lists cost about what they do in parts. A generator that AOT inlines into its loop takes 14x when closed, and up to 60x otherwise.

A program that only prints a number takes 2.6 MB, or 4.6 MB while its executable is still in the page cache from being written. So 1/17 of 42 MB is out of reach inside Bun's executable.

These programs abort, differ or do not build. All but the first row were set aside, and leave out nine regressions that were fixed on purpose. Two failures were new: one was fixed afterwards, and Bun's own output varies for the other.

| Programs                                      | Run    | Earlier version | Later version |
| --------------------------------------------- | ------ | --------------- | ------------- |
| `test/aot/parallel`, for development          | 16,437 | 555             | 497           |
| Single files                                  | 1,718  | 43              | 42            |
| Single files, in parts                        | 857    | 29              | 25            |
| CommonJS files, and programs of several files | 1,925  | 158             | 139           |
| test262                                       | 2,121  | 9               | 9             |

The first row is now at 458, which `test/known-failures.txt` lists. **Most are just not fixed**, and the others are by design. More fail only in parts.
Of 5,627 programs that were set aside, 256 fail, as each did before. One more was a regression in the order of loads, and was fixed on purpose.
After fuzzing, 704 of all 22,064 fail, against 731 before, and none is new. All of them were used to look for regressions, and five were fixed on purpose.

On another machine and earlier, the native bridge and the static host APIs did **much less for these than for the packages that they were developed on**. Three of the 54 got slower by more than a tenth, by up to 1.66x.

| Before → after      | Start the engine | CPU of those that did | CPU of all    |
| ------------------- | ---------------- | --------------------- | ------------- |
| 115 for development | 23 → 6           | 4.0x → 1.4x           | 1.36x → 1.10x |
| 54 set aside        | 11 → 9           | 6.6x → 3.1x           | 1.51x → 1.30x |

Of 600 programs of `test/aot/parallel` that use host APIs and were set aside, 519 were right before that work and 518 after it. 245 and then 287 needed no engine. The rest of this section is older.

The TypeScript compiler, 9 MB of source, is compiled in parts in about 15 seconds, and starts the engine. It checks and emits this package with 1.3x the CPU time and 0.85x the memory, or 1.0x and 0.8x with the profile of a smaller input.
Those numbers are from before the system library. With it, 782 of a sample of 901 files of `test/aot/parallel` are right. Four of the others reach into an HTTP server, and were right while that ran in the engine.

With AOT's back end in place of B3, the 32 npm packages of the next section take 0.67x the CPU time and 62 → 7.2 MB, on x64 without LTO.

Of 887 programs of `test/aot/parallel` that were set aside for this work, 195 went to AOT whole. Of those, 141 were right at the first attempt, **47 gave another result, 5 aborted** and 2 did not build, which has been fixed.
Two of the 662 that were right before now word an error differently. Forced to be open, 548 of a sample of 572 tests of test262 pass.

## Results before there were open programs

Against `bun compile` of the same build (release, LTO), with `--assume-env` and the signatures of `bench/signatures`.
Geometric means of medians of 7 runs. The compiler was tuned on all of these programs. The ARM64 host was shared and busy.
On x64 each executable was dropped from the page cache and run once first. One that has just been written counts about 2 MB more. ARM64 was measured without that step.

| Programs                                      | x64 CPU | x64 peak MB | ARM64 CPU | ARM64 peak MB |
| --------------------------------------------- | ------- | ----------- | --------- | ------------- |
| 32 npm packages, of which 1 starts the engine | 0.63x   | 62 → 7.6    | 0.61x     | 86 → 9.8      |
| 10 from JetStream and acorn                   | 1.00x   | 58 → 7.0    | 1.00x     | 78 → 9.2      |
| 8 of `bench/programs`                         | 0.46x   | 180 → 16.5  | 0.49x     | 206 → 19.6    |

On x64, four of the 32 are slower than AOT, lodash by 1.8x. json, crypto and navier-stokes are 2.0x to 2.8x slower.

Of 860 programs of `test/aot/parallel` that import a module or need more than `--strict` had, measured before the bridge was developed on them,
396 are right, 412 go to AOT whole, **8 abort and 39 give another result**. Five do not build in two minutes.
That was at `1ce14266b`. With fixes made for those same programs, 400 are right, 423 go to AOT whole, 4 abort and 33 differ.

**On packages that it was not tuned on, the tier saves memory but little CPU.** These are the 59 of `test/libraries.ts odd`, with no
signatures or `--assume-env`, on x64 without LTO. Each repeats one small call, and the time includes making its input. None gave a wrong result.

| How it runs       | Packages | CPU   | Peak MB  |
| ----------------- | -------- | ----- | -------- |
| Static throughout | 33       | 0.92x | 42 → 4.8 |
| Starts the engine | 4        | 2.3x  | 45 → 39  |
| In AOT whole      | 22       |       |          |

Of those, 14 had been correctness tests in `test/packages.ts`. Of the other 45, 26 are static throughout, at 0.97x and 42 → 4.8 MB, 4 start the engine and 15 go to AOT whole.
Some programs also make a short string that they do not use, which counts against the static tier.

## Results of the C prototype, with signatures

This section and the next measured an earlier back end, which generated C and linked no Bun.

Measured at `4c4fb36eb`, in the same way as below. The signatures were written for these programs, so none is held out.
28 of the 32 packages run, 22 of them without a collector (26 and 13 without signatures). Over the 28, CPU is 0.59 of Bun AOT's
and peak RSS 0.059. Removing the collector from 9 packages left their CPU time as it was (0.99) and cut their RSS to 0.72.

Ten signature files were also tried on held-out inputs (`test/inputs.ts`), and all 1,233 runs agreed with Bun. That is no proof:
js-yaml's `acyclic` passes, and is false for `&a [*a]`. The other twelve have only seen their benchmark's input.

| Program         | Bun AOT      | Inferred    | With signatures | Collector |
| --------------- | ------------ | ----------- | --------------- | --------- |
| acorn           | 1.64 / 91.9  | 1.05 / 7.7  | 1.06 / 6.5      | no        |
| async           | 1.76 / 76.8  | 0.48 / 7.5  | 0.49 / 7.3      | no        |
| babel-parser    | 1.20 / 124.0 | 0.37 / 15.0 | 0.35 / 9.2      | no        |
| babylon         | 0.66 / 62.0  | 0.71 / 4.4  | 0.69 / 4.2      | no        |
| cache           | 3.50 / 401.4 | 1.90 / 47.2 | 2.03 / 47.9     | no        |
| cdjs            | 0.46 / 57.1  | 0.43 / 4.7  | 0.44 / 2.6      | no        |
| diff            | 0.77 / 64.1  | 0.24 / 3.2  | 0.24 / 3.1      | no        |
| fast-xml-parser | 0.58 / 60.7  | 0.56 / 3.9  | 0.56 / 3.9      | no        |
| graphql         | 0.79 / 84.0  | 0.60 / 11.4 | 0.60 / 6.0      | no        |
| hash-map        | 0.62 / 95.9  | 0.29 / 4.3  | 0.28 / 4.3      | no        |
| js-yaml         | 0.57 / 58.2  | 0.47 / 3.5  | 0.46 / 3.4      | no        |
| json            | 0.20 / 57.4  | 0.43 / 3.0  | 0.43 / 2.8      | no        |
| layout          | 1.87 / 62.3  | 1.52 / 4.4  | 1.31 / 2.8      | no        |
| lodash          | 0.81 / 67.0  | gives up    | 1.29 / 3.8      | yes       |
| micromark       | 0.75 / 76.7  | 0.55 / 24.0 | 0.46 / 20.6     | yes       |
| pako            | 2.10 / 55.0  | 1.34 / 4.0  | 1.34 / 3.9      | no        |
| parse5          | 0.76 / 63.1  | 0.37 / 7.0  | 0.38 / 3.8      | no        |
| picomatch       | 1.48 / 61.4  | 0.72 / 4.4  | 0.74 / 2.6      | no        |
| richards        | 0.45 / 39.7  | 0.54 / 4.3  | 0.58 / 2.0      | no        |
| splay           | 4.79 / 257.3 | 2.18 / 37.8 | 2.17 / 37.8     | no        |
| yaml            | 1.07 / 83.3  | gives up    | 0.58 / 18.9     | yes       |
| zod             | 1.00 / 62.0  | 0.77 / 4.8  | 0.75 / 2.6      | no        |

## Results of the C prototype, without signatures

Measured at `9f68cca0d` against Bun `b05d24ecf`, built with LTO and a local WebKit. An empty program has an RSS of 30 MB there
and 2 MB here. Ratios are geometric means against Bun AOT, without annotations, **over the programs that run**.

| Group   | Tuned on | Run      | CPU  | Wall | Peak RSS |
| ------- | -------- | -------- | ---- | ---- | -------- |
| npm-b   | no       | 10 of 16 | 0.54 | 0.58 | 0.061    |
| npm-a   | yes      | 15 of 16 | 0.60 | 0.64 | 0.059    |
| classic | yes      | 10 of 14 | 0.90 | 1.06 | 0.075    |
| own     | yes      | 8 of 8   | 0.45 | 0.60 | 0.073    |

- npm-b was first compiled at that commit, so it cannot serve as a held-out set again. Its CPU ratio is 0.61 without js-sha3,
  0.60 on one core, and 0.72 against the better of AOT and JIT. AOT's CPU time varies by up to 25% between runs.
- The ratios compare two whole implementations, not a collector with its absence. Value classes, stack allocation and borrows
  together account for 0.89 in CPU on npm-b, and for nothing in memory.
- lodash, micromark and yaml do not build in 15 minutes. magic-string, jsbn, highlight.js and noble-hashes abort as unsupported.
  air, basic, ml and earley-boyer are refused.
- The packages and acorn are built with `--allow-traps --assume-env`, and each is checked on one input.
- The Rust versions were written for this comparison and not tuned. trees and symbolic use `Box` and `Rc`, not an arena.

CPU seconds over all threads / peak RSS in MB, median of 7 interleaved runs on 16 EPYC cores:

| Program                | Group   | Bun JIT     | Bun AOT    | Inferred  | Annotated | Rust       | Rust, mimalloc |
| ---------------------- | ------- | ----------- | ---------- | --------- | --------- | ---------- | -------------- |
| adobe-css-tools        | npm-b   | 1.71 / 85   | 0.61 / 61  | 0.40 / 7  |           |            |                |
| csstools-css-tokenizer | npm-b   | 2.18 / 138  | 1.63 / 182 | 0.76 / 7  |           |            |                |
| fast-xml-parser        | npm-b   | 1.14 / 79   | 0.54 / 60  | 0.57 / 4  |           |            |                |
| immutable              | npm-b   | 1.68 / 84   | 0.82 / 61  | 0.40 / 3  |           |            |                |
| js-sha3                | npm-b   | 0.99 / 46   | 6.25 / 39  | 1.18 / 2  |           |            |                |
| js-yaml                | npm-b   | 0.82 / 88   | 0.57 / 58  | 0.46 / 3  |           |            |                |
| lz-string              | npm-b   | 0.99 / 72   | 1.11 / 70  | 0.47 / 3  |           |            |                |
| pako                   | npm-b   | 1.14 / 84   | 2.10 / 54  | 1.35 / 4  |           |            |                |
| picomatch              | npm-b   | 1.16 / 72   | 1.48 / 61  | 0.88 / 4  |           |            |                |
| semver                 | npm-b   | 0.94 / 80   | 0.61 / 52  | 0.35 / 2  |           |            |                |
| babel-parser           | npm-a   | 2.41 / 168  | 1.21 / 131 | 0.37 / 15 |           |            |                |
| decimal.js             | npm-a   | 1.45 / 79   | 0.90 / 52  | 0.51 / 2  |           |            |                |
| diff                   | npm-a   | 1.09 / 84   | 0.76 / 64  | 0.24 / 3  |           |            |                |
| entities               | npm-a   | 2.72 / 121  | 0.34 / 63  | 0.21 / 3  |           |            |                |
| graphql                | npm-a   | 1.50 / 96   | 0.77 / 82  | 0.62 / 11 |           |            |                |
| ipaddr.js              | npm-a   | 1.10 / 73   | 0.84 / 53  | 0.89 / 2  |           |            |                |
| markdown-table         | npm-a   | 1.41 / 75   | 0.74 / 60  | 0.48 / 3  |           |            |                |
| parse5                 | npm-a   | 1.41 / 122  | 0.73 / 63  | 0.37 / 7  |           |            |                |
| rxjs                   | npm-a   | 1.16 / 84   | 1.26 / 63  | 0.60 / 3  |           |            |                |
| saxes                  | npm-a   | 1.07 / 82   | 0.98 / 63  | 0.41 / 3  |           |            |                |
| source-map-js          | npm-a   | 1.39 / 97   | 0.21 / 58  | 0.15 / 3  |           |            |                |
| three                  | npm-a   | 1.14 / 77   | 1.32 / 60  | 0.54 / 3  |           |            |                |
| tinycolor2             | npm-a   | 1.09 / 75   | 0.79 / 56  | 0.95 / 2  |           |            |                |
| uri-js                 | npm-a   | 1.00 / 78   | 0.71 / 64  | 0.65 / 3  |           |            |                |
| zod                    | npm-a   | 1.43 / 87   | 1.01 / 63  | 0.78 / 5  |           |            |                |
| acorn                  | classic | 2.15 / 144  | 1.66 / 90  | 1.04 / 8  | 1.01 / 7  |            |                |
| babylon                | classic | 1.43 / 114  | 0.66 / 62  | 0.69 / 4  |           |            |                |
| cdjs                   | classic | 0.90 / 78   | 0.46 / 57  | 0.42 / 5  |           |            |                |
| crypto                 | classic | 0.50 / 57   | 0.39 / 41  | 0.81 / 2  | 0.88 / 2  |            |                |
| deltablue              | classic | 1.04 / 75   | 1.42 / 51  | 0.53 / 4  | 0.42 / 2  |            |                |
| hash-map               | classic | 0.95 / 113  | 0.65 / 108 | 0.29 / 4  |           |            |                |
| navier-stokes          | classic | 0.81 / 43   | 0.28 / 32  | 0.79 / 3  |           |            |                |
| raytrace               | classic | 0.93 / 74   | 0.37 / 42  | 0.40 / 2  |           |            |                |
| richards               | classic | 0.66 / 50   | 0.46 / 40  | 0.54 / 4  |           |            |                |
| splay                  | classic | 5.45 / 1321 | 4.73 / 258 | 2.23 / 38 |           |            |                |
| async                  | own     | 3.08 / 118  | 1.68 / 78  | 0.47 / 7  |           |            |                |
| cache                  | own     | 6.70 / 835  | 3.54 / 405 | 1.90 / 47 |           | 2.46 / 63  | 1.87 / 64      |
| json                   | own     | 0.30 / 66   | 0.20 / 57  | 0.44 / 3  |           |            |                |
| layout                 | own     | 7.37 / 70   | 1.99 / 63  | 1.53 / 4  | 0.64 / 3  | 0.99 / 2   | 0.82 / 12      |
| logs                   | own     | 3.55 / 170  | 1.60 / 85  | 0.83 / 7  |           | 0.56 / 5   | 0.58 / 22      |
| particles              | own     | 5.41 / 479  | 4.72 / 464 | 0.46 / 29 |           | 0.35 / 25  | 0.36 / 28      |
| symbolic               | own     | 4.11 / 488  | 4.39 / 635 | 1.17 / 29 | 0.99 / 44 | 3.93 / 108 | 3.50 / 130     |
| trees                  | own     | 3.99 / 557  | 2.37 / 534 | 1.07 / 50 | 0.62 / 50 | 2.77 / 130 | 1.74 / 98      |

## Limits

- **Some servers need more memory, or sustain a lower request rate, than with Bun or `bun compile`, so load-test yours first.** Servers that use `node:vm` are the likeliest to. A server that is slower than expected may be faster with `--without inference`.
  So are servers whose flags force the open mode: `--without closed`, `--signatures` with an `aot` rule and, for one that cannot be closed, `--without parts`, `--without system` or `--without modules`.
- **Refused by `--strict`:** Bun, Node and Web APIs other than those in `HOST` of `runtime/`. `eval`, `Proxy`, `BigInt`,
  `Date` objects, `error.stack`, extending `Array`, replacing a built-in, and classes and accessor descriptors made at run time. A run-time prototype other than one plain object. `--allow-traps` turns most of these into aborts.
- A module that calls the host while it initializes, `Math.random()` included, moves all later initialization to run time,
  which mostly keeps the program from being closed. In a dependency, a statement that only sets variables is postponed alone (`src/postpone.ts`).
- **A stale word on the stack may keep garbage,** and from a linked queue all that has been added since, until the heap is full. The words of the program's own frames are known, but not those of a built-in that is at work, such as `sort`. Clearing the link of a node that leaves the queue avoids it.
- **Aborts when reached:** [a full heap](DESIGN.md#a-full-heap), an array that grows past 2^29 elements, and `JSON.stringify` of an array with a fixed layout that is longer than 2^29. The engine extending a static class, changing the
  prototype of a static object or giving attributes to one element, where the build has not seen it coming. The other `sys_trap` messages of the runtime.
- **Throws a `TypeError` where Bun does not:** setting the prototype of an array or a function through the computed key `"__proto__"`, and keeping a built-in
  method that a computed key has found to call it in another function, unless it is one of `Object.prototype`, or a common one that only reads a string, a number, an array or a date in UTC and gets primitives. Both only in a closed program. Unless that has `--strict`, signatures or `noHeap`, or becomes too polymorphic with them, `call`, `apply` and `bind` also reach the usual methods of arrays, maps, sets and regular expressions. They leave other methods to the engine if the program stays closed then, passes them no regular expression, and does not compute much with the same data. Otherwise the build warns. There, a host API that only reads its arguments also cannot call their unusual methods, such as those of a stand-in for a stream in `util.styleText`.
- **In a closed program, a store to a built-in that a computed key has found** can be read back from that built-in. No object inherits it, and host APIs such as `util.inspect` do not see it. If it replaces a member, calls, other built-ins and code that spells out the member may still get the original. Deleting a member has no effect. A computed read may miss a member: `table[a]?.[b]` is `undefined` for `"constructor"` and `"keys"`. The keys can come from input, so a tally or a deep merge that meets `"constructor"`, `"toString"` or `"__proto__"` may give another result than in Bun, without an error. Make such tables with `Object.create(null)`, or build with `--without inference`.
- **In a closed program, an object inherits nothing from what a computed `"__proto__"` gives it,** as when untrusted JSON is copied. No list of keys has it, and the computed key does not read it back from an instance of one of the program's classes. `Object.getPrototypeOf` does not change. `--without closed` is exact.
- **Throws a `RangeError` where Bun does not:** outside parts, a view of more than 4 GB less 32 KB whose size is no constant. In parts, views of more than 2 GB stay in the engine, where a loop over them is slow. With the system library, `ArrayBuffer.isView` is false for them, so a few of its functions refuse them. Outside parts, a string within 2^16 characters of Bun's limit. Most ways to encode a string into more than 2 GB. An array of more than 2^29 elements from `split` or `JSON.parse`. In parts, a large text for which the heap has no room. `node:zlib` then fails with `Z_MEM_ERROR`, and an asynchronous read of a file with `ENOMEM`. A long string from the engine throws too. If it is an argument, the callback does not run and its caller gets the error, which is usually reported as uncaught. For the value of a promise of the main realm, the second function that the program has given to `then` gets it. An array, a `Map`, a `Set`, a sum of strings or a document that the engine has parsed may end the process if it finds no room. So may the first read of a long sum or repetition, which only takes its room then.
  `JSON.parse`, `structuredClone`, the default `sort`, and listing or copying the indices of a long array or string throw somewhat before the heap is full. So does a copy for the engine, as for printing, and always of an object with more than about 13 million properties.
  So do a spread or `Array.from` of `matchAll` and `RegExp.escape`, and in parts `CookieMap`'s `toJSON`, `util.parseEnv` and a `Set` of an array. Most ask for an estimate in one piece, so a result that would have fitted may be refused: in an empty heap from about 10 million names, 17 million indices that become properties or 35 million that are listed, and sooner in a heap with many gaps.
- **Large inputs of tiny pieces.** No single built-in that has been tried fills an empty heap with an input of up to 16 MB, counted after decompression. A longer one still may, which aborts, as when the results of `matchAll` are kept in another way (from 32 MB), such as by `toArray` or a function given to `Array.from`.
- Some features are only compiled in if the source spells them, such as `RegExp.$1`. A name that is put together at run time is missed, as is `RegExp` or `Symbol` in a parameter. See `SPELLINGS` in `src/snapshot.ts`.
- `Bun.build` can only check types and compile if the source spells `Bun.build`, has `import { build } from "bun"`, or passes its options as a literal. Otherwise that throws a `TypeError` whose advice about `trim` is for `bun compile`. The compilers add over 60 MB.
- `JSON.parse` of a text that is nested a million deep, and a match of a pattern with more than 2,048 groups, throw a `RangeError`.
- **Stack traces** have the original files, lines and names. Taking one apart keeps a program from being closed, and a closed one has no async frames. An error is printed without an excerpt of its source.
  Frames of some built-ins are missing, and the column may differ in a report, or for an implicit operation such as a conversion.
- **The text of a function** is as the bundler prints it, with the original names of its variables.
- An asynchronous read may see a change that is made to its file before the read is awaited. Bun has that race too, but here it lasts several times as long, and near a memory limit until the program has dealt with the earlier results.
- An error message quotes the source as the bundler has printed it. One that the engine makes may quote the bridge.
- **Differs silently:** the order of the keys of a built-in, patched iteration
  protocols that the source does not spell, `return()` through a `yield*` whose source yields again, and other corners. `test/corpus.ts` lists the programs that differ.
- Unless the program is closed, an access of a property may keep a prototype that it has met, with all that this leads to. That matters for data that is inherited from, as by `Object.create(config)`.
- Unless the program is in parts, a weak collection may keep the entries that the build has added.
- **Unless the program is in parts, some objects that the build has made are never freed**, nor is what they lead to: those that are constants in the code, captured by a closure of the build (unless the build sees that it has the node of a queue and may be dropped, and little initialization follows it), or weak keys, and at times those that an array of the build has had. In a program that spells `WeakRef` or `FinalizationRegistry`, or has an addon or `bun:ffi`, one is only freed if a long chain starts at it. A linked queue that starts with such a node grows without bound, unless it clears the link of a node that it removes.
- A function that can reach `ptr` of `bun:ffi` keeps its variables longer than other functions do, at most until it returns, so their memory is freed later. That holds across an `await`, so each pending call keeps its buffer unless it clears the variable first.
- A variable that is not read again only keeps its buffer where the build finds the way from its function to `ptr` or to a native function ([held variables](DESIGN.md#held-variables)). It does not follow computed names or tables of functions. A buffer that nothing holds is reused sooner than in Bun, and `transfer` gives a buffer that `ptr` has seen a new address.
- A dead symbol keeps its description until its place is used again. Millions with computed descriptions take hundreds of MB.
- **Modules are linked during the build.** As in AOT, plugins only see names that are computed or that the build has not found. Code from strings does not reach the modules, a hook gets no source text, and the hooks of a package see none of them. A warning tells of such hooks. An ES module runs once, whatever happens to `require.cache`. One in a package may see the `exports` of a CommonJS entry.
  `require` of a module that awaits throws where Bun would finish it, if its name is computed, it has `for await` or `await using`, the entry imports it too and it has yet to finish, or the program has the bundler's semantics. `__dirname` is the directory of the build. Where Bun's order of loads depends on its threads, this takes one of them. An `import()` that starts while other files load, and a cycle of `import` and `require`, may still end in another order.
  A namespace is a frozen object with getters, unless the file that passes it on also asks for descriptors. If another file does, they are described as data, except a member of a built-in module that only the engine has or that was not loaded before it started, and with `--sealed` what a module exports from a built-in one. In a bundle, the getters and undefined exports of a CommonJS file stay getters, as does what an ES module exports from one. In a cycle, one whose value is undefined may be described as a getter too. In a bundle, one with the names of a CommonJS file may let keys be added. Packages have neither the program's hooks nor its cache, and their top level has at most the dead zones that the build sees it reach by calls.
  In parts, a CommonJS file that has thrown and is required again shares its top-level variables, functions and classes with the failed run, unless it has a `throw` outside of its functions and a `try` block requires it.
- **An executable has paths of the build** if the program spells `__dirname`, `__filename` or `require.resolve`, as in AOT. Unlike there, also if it has a worker or may be one, reads the path of a module object and may open files, or both loads by computed name and resolves paths.
  An imported JSON file only loses the keys that nothing reads if each use spells its keys, as in `manifest.version`. That of a package may be embedded whole. A data file that a computed import may mean can keep its comments, if the importing file also reads or lists files. The build warns of those of the program's own files, but not of a package's.
- **A program above 16 MB, one above 1 MB that is a bundle already, or one with an addon, a macro, CSS, `?worker` or `import source`, has the bundler's semantics.** A module that awaits holds up all later ones, `using` at the top level lasts until the entry has run, `import defer` runs its module at once, and hooks are missing. The build warns of those, except for the await of a package. `require.cache` is missing too, and a CommonJS file in a cycle with an ES module may show its later exports, as the build also warns. A module that is loaded on demand has the dead zones of a package. From 1 MB on, only an await or a `using` at the top of a module, `import defer`, a query, a hook, `require.cache` or a patch of a built-in module brings in the linker.
- **An imported HTML file is bundled during the build, for production.** As in AOT, there is no development server, and the plugins of `[serve.static]` in `bunfig.toml`, such as Tailwind's, do not apply.
  As in plain Bun, but unlike in AOT, its scripts get the values of `[serve.static.define]`, and not those of `[define]`.
- A JSON file that is required by a relative path or from `__dirname` has the contents that it had during the build. A package that calls `require` under another name, as moment does for locales, only gets a file if the program's own code spells its name or that of its directory.
- In a package, the `require` of a module object (`module.parent.require`, `require.main.require`) gives built-in modules and those that the program has anyway. `module.children` may lack ES modules, and files that only export what they require. As a `parent`, such a file has no exports.
- An `arguments` object that is only indexed, spread, or passed to something named like `apply` or `slice.call` is an array. A method of the program's own by such a name can tell, and its changes to that list may be lost. A computed name finds no `callee` in it, and may find the methods of an array, though hardly in parts. In parts, a function that is called where it is written shares its variables between calls if it gets at its `callee` other than as `arguments.callee`. A function that replaces the iterator of arrays may still spread its own rest parameter by index.
- Behind its end, `arguments` may miss an element of `Object.prototype`, or, unless the program is in parts, find one of `Array.prototype`. Outside of parts, so may a missing parameter of a function that has defaults and uses `arguments`.
  Unless the program is in parts, a recursion that adds an argument at each level may take 2 GB before it throws, or run out of memory if it goes through several functions.
- `Array(-1).fill(f())` calls `f` before it throws.
- Inside `with`, `void 0` finds a property named `undefined`. A store to a long string's wrapper asks a proxy among its prototypes with `has`.
- `concat` may ask a proxy among the prototypes of an item with `has`.
- In sloppy code, `delete a?.b` is true even if it fails, and `f.caller` is null. A name that it assigns without a declaration may be missing from the global object's keys, and strict code can assign to it too.
- A `finally` block is compiled once for each way out, so dozens of them inside each other do not build.
- Strings of up to 8 KB that extend the same string share none of it, so half a million can fill the heap. [Other loops](DEVELOPING.md#fences) take quadratic time or memory.
- The name of a property that was sliced from a longer string keeps all of that alive, in parts only if that string is under 8 KB, much of it becomes names, or the name has over 256 characters. With inference, so does a part of a `URL`.
- A string that keeps doubling is copied each time, and takes up to 1.8 GB before it throws. That can fill the heap where Bun needs next to nothing.
- A string that goes to the engine or comes from it is copied, even if nothing reads it. One of more than 32 KB that does so after each append soon shares its memory with the engine instead. That does not hold for a sum that is only made to be passed, as in `log("body: " + body)`.
- Generic code that mixes the types of unrelated objects can keep the closed attempt running for a minute. `--without closed` and `--without inference` skip it.
- One thread. The heap has at most 22 GB, and a program is slower once it has passed 2.5 GB. The bytes of typed arrays [do not count](DESIGN.md#bytes-outside) once it is large. Embedded files may take about 550 MB. Under `ulimit -v`, `ulimit -d` or strict overcommit, the heap [grows as far as that allows](DESIGN.md#under-a-limit). The code and the data from the build are at fixed addresses, and the stack and the heap have [far less ASLR](DESIGN.md#mitigations) than usual.
  A symbol that has reached the engine stays live.
- After `patchelf`, or if it may not be read, an executable does without its rehearsal.

In a program that is open or in parts:

- `AsyncLocalStorage.prototype.run` calls `enterWith`. As in Node.js, a listener of `unhandledRejection` also sees the store where `then`, `finally`, `Promise.all` or its like has only passed a rejection on.
- A statement or connection of SQLite that is dropped after a long life keeps its lock for longer the larger the heap is.
- As in AOT, `cc` of `bun:ffi` throws `ERR_FFI_CC_DISABLED`.
- `Bun.deepEquals` ignores the class of a boxed primitive.
- **With `node:vm`,** a timeout stops the program's code, but not a single long call of a built-in, nor always built-ins that only call each other. Setting one throws a `TypeError` unless the program names the module or calls its `runInNewContext` or `runInThisContext`. An open program also has to spell `timeout`. Without those spellings, `breakOnSigint` only stops the engine's code. With `--allow-code-from-disk`, a timeout needs no spelling, but then only stops the program's recursions and loops, except for innermost ones that go through a collection or change a variable of their test. `--without timeouts` leaves those checks out. To a script's built-ins, a static `Map`, `Set` or iterator is a proxy. A promise takes more jobs to cross. The guard of contexts adds about 30% to a script's first reads of an instance, and 70% to an accessor of an object without a prototype.
  Without the system library, the other listeners of an abort are not called after a timeout inside one, as in Node. So what waits for that abort goes on waiting.
  A string above the limit throws as it crosses. A script's `instanceof` throws for a static bound function. If `new.target` has no `prototype`, an instance may not get the one that it gets in Bun.
  **`node:vm` is not a security boundary, and the bridge has had no human review as one.** Do not run untrusted code in it.
- **Promise jobs and ticks of an imported CommonJS package** mostly run after the importer's top level, as in Node. Bun may run them before, so what they set may still be `undefined` right after the import. `await new Promise(setImmediate)` waits for them.
- **A sloppy `arguments` object that was made during the build** no longer follows its parameters: a later store to one is not seen through the other. `--without inference` avoids that.
- **Differs silently:** the generators of inner functions that are only called share a prototype.
  Without the system library, the first 256 `WeakRef`s for objects of the engine keep those, as may a few of the latest, and any keeps a symbol. In an open program that spells `new WeakRef`, that only lasts until the heap has grown. Most built-ins, and the engine, go on with the original of a replaced built-in of the language.
- **Throws a `TypeError` where Bun does not:** changing a member of a built-in in a way that the build did not foresee, if the program also reads it by name. In an open program, that can be a store under a computed key, or a helper that is given `Object.prototype`. A library that catches the error goes on without its change: with should.js, `x.should` may be `undefined`. A program in parts (`--without inference`) may change any.
  So may an asynchronous generator with a prototype of another kind, unless the program is in parts and that came by `setPrototypeOf`.
- An array with a fixed layout, or a typed array of a known kind, only sees those changes to its prototypes or its `length` that the build has foreseen. None sees a replaced `length` of a built-in prototype.
- **Does not build:** more than 216 MB of machine code.
  With `--without parts`, a build needs about 1.6 GB of memory and makes about 3 MB of code for each MB of source.
- In a stack trace, evaluated text has other columns, and may have the line of an earlier operation. Some of its errors are worded differently. So are the traps of WebAssembly that the build has compiled.
- In parts, WebAssembly has no frames in a stack trace, and a NaN loses its payload on the way to or from a module of the engine. A page of its memory is allocated when it is first read, and RSS counts it twice if JavaScript has touched it too.
  To the engine, an instance is an ordinary object, and a memory has another `buffer` with the same bytes.
- A computed `require` or `import()` finds the files that `bun compile` would include, so pass others as further entries. A `require` also finds those addons, with their libraries. So does a worker, in which a type error fails the build. An imported class named `Worker` may be taken for the host's, so that the file which it is given is embedded and gets another name. Above 1 MB, a package only finds another one that the program loads, or that the asking file spells. Above 16 MB, both are only found by their usual spellings. What is missed fails at run time, unless the name also fits a file that is there: `"./table"` loads `table.json` if only `table.js` is missing, where AOT throws. Spell the extension to rule that out.
- `fork()` of the program itself starts static code again. Another module runs in AOT, as a worker does, and its `import.meta` has the path from the output to its source. Pass it as a further entry if the program also imports it, is above 16 MB or is built with `--no-bundle`. In the last two cases, it is not `import.meta.main`.
- The warning about an unsettled top-level `await` names the entry, even if an import is what waits. Timers of the runtime, such as that for a collection at rest, can delay it. `--no-warnings` only hides it with the system library or once the engine runs.

Known bugs:

- Unless the program is in parts, `arguments` at the top of a module does not throw.
- An endless recursion gets several times as deep as in Bun, and so takes more memory before its `RangeError`. One that allocates mostly throws within 640,000 rounds, or when memory runs out. So does a finite one of more than 1,000 calls that needs the last few percent of it.
- A recursion that goes through the engine in each round, as through a function of `node:vm` or a callback of `bun:ffi`, throws a `RangeError` after about 1,400 to 3,000 rounds. Bun gets several times as deep.
- Once a read may find an accessor that is defined at run time, most checks that would make the program open miss it, and so does the `closed` rule.
- Static code sees what evaluated text and code from disk change in global variables, built-ins and built-in modules. If they replace a method of a class of a module, such as `net.Socket.prototype.setTimeout`, the system library's instances keep theirs, and a warning says so. The same goes for `Function.prototype.toString`, for the methods of `Map` and `Set`, and for a member that an open program takes for a constant. It sees that they freeze or seal a class, a prototype or a namespace of the language, such as `Object.prototype`, or prevent its extension, or make one of its members read-only or permanent. It sees that they freeze a method once they have done one of the first three to its holder. Another built-in that they freeze stays extensible: those of the host, `globalThis`, `Intl`, `WeakRef`, `FinalizationRegistry`, the disposable stacks and the prototypes of iterators. So does `Object.prototype` if they only prevent its extension. One that they give a new prototype keeps its own. These give a warning, as does an attempt to remove `Object.prototype.__proto__`, which AOT refuses. There is none for a function that is frozen alone, nor if only `Object.prototype` gets a `preventExtensions` and the text does not spell that call out. As with `bun compile`, they cannot change what AOT has locked, which is most of the language and of `URL`: a store throws in strict code and does nothing in sloppy code. The numbers of their timers start at 2³⁰.
- Evaluated text and code from disk see what static code adds to a built-in, a module or a class, the plain values that it stores there, and its `Promise`. A module lacks the new members while it lacks one of the following changes, so that their own copy of a patch does not skip itself. Where the engine runs them, they keep the originals of these, with a warning:
  - A function, class or object of the system library that the program replaces, such as `fs.statSync`, `net.Socket.prototype.write` or `Headers.prototype.get`, apart from the network's settings. The warning comes when they call the function, or else once they have the module. With `--without system`, they see nearly all of these.
  - What the program replaces in the built-ins of the language, in `URL` and in `Buffer`, or adds to `Object.prototype`. The warning comes if their text has the name, even in another meaning, or if the language may look it up by itself, as it does `then` and symbols.
  - There is no warning for the polyfills of core-js, for `Function.prototype.toString`, or for what graceful-fs does to `close` and the classes of streams. What the program has frozen is not frozen for them, and a warning comes when they change it.
- **A few changes are missed without a warning.** Neither static code nor other code sees the other's change to some classes that no module exports, such as those of timers, watchers of files, `BigIntStats` and tracing channels or the base classes of `zlib` and `readline`, nor to those of performance entries or, without the system library, of secret keys, nor to the properties of most plain functions, nor a new member of any class that no module exports, of `http.globalAgent`, `builtinModules` or `buffer.constants`. The same goes for a name that other code computes, for other code's change to a class of `Bun` that only the engine has, or to `path/win32` and `assert/strict` in an open program that imports neither `path` nor `assert`, and, in a class of the system library that other code has yet to get, for a new prototype and for the deletion of a symbol or of a method that it also inherits.
- A direct `eval` sees the top-level variables of its file as they are in the bundle, where a variable or an import of a package may have another name. Unlike with `bun build --compile`, it cannot count on those of other files. It only has private names, `super` and `new.target` if its text is a constant. The code around misses what it declares in a default, and a variable named like `JSON` or `process` unless a string in the source declares that. Both print a warning. An `eval` inside the text cannot hide an outer variable. A declaration whose name has a Unicode escape is lost, and a constant text that declares the name of an unused `let` may not throw. The text gets a copy of `arguments` without `callee`, and a function that it calls by name may get an object for `this`. `import()` of a relative path fails in the text of `new Function`, unless that is all it does.
- In a closed program, `Error.call(this) || this` initializes `this` if the constructor seems to set a prototype, as transpiled subclasses of `Error` do. An accessor named `lastIndex` in a subclass of `RegExp` hides the pattern's own, and so does such a field in a closed program.
- In a closed program, the methods of arrays may take what only may be a typed array for an array. `yield*` of a call that returns a finished generator gives its result again.
  Shortening a sealed array over holes throws, as does deleting or defining the `length` of a typed array. Shortening `arguments` drops its elements. `reverse` moves the holes of a sealed array. `from` of a typed array calls its function while it still iterates. Methods of an array that is billions long may throw, not throw, or try each position.
- A built-in may see or miss what a conversion, getter, trap or comparator does to its subject meanwhile. An heir of a buffer or a `DataView` may pass for one. `slice` of a typed array of BigInts may ignore its own `constructor`.
  `structuredClone` takes some built-ins with a plain prototype for plain objects. A pattern with such a prototype may seem to lack `lastIndex`, and an assignment may give it a second one.
  [test/fuzzers/builtins/known.ts](test/fuzzers/builtins/known.ts) has the other corners in which built-ins differ.
- `test/test262.ts` lists the tests that give a wrong answer.
- In a closed program, a store to a constructor's `prototype` under a key that the build does not know is ignored if the source never has `new F` or `F.prototype` for that function.
- A closed program may take a function with a name like `hasOwn` for a test of own keys. If that is a bound function or the engine's, and also accepts inherited ones, the read that it guards may miss a member of `Object.prototype`.
- The build refuses a function that keeps more than about 1,000 values across a suspension, or captures that many from the head of a loop.
- Bun's bundler takes exponential time for modules that all `export *` from each other, and with sixteen the build does not end.
- Without the linker, a top-level `let` may lack its dead zone if it is declared beside another, by a pattern or without a value, and so may a class. The checks would double the time of a loop over such variables. A function in a sloppy block is hoisted as Bun's bundler does it, and one that the bundler has renamed may keep its number.
- Evaluated text that does not go to the engine is static code, with its limits, its built-ins and the differences that are listed here. Its frames are larger, so tail calls use up the stack sooner. `caller` and `arguments` of its sloppy functions are always `null`. It may be nested more deeply than the engine allows.
- Until `super()` has returned, `this` in a direct `eval` is `undefined` instead of a `ReferenceError`. A static block that reaches its class by the outer name gets no `ReferenceError`.
- As in any bundle of Bun, a function that is imported from a CommonJS package is called with an object for `this`. The namespace of `stream` or `assert` may be a function, and `new.target` at the top of a CommonJS file fails the build.
- Names such as `__module`, `__later` and `__outside` inside a function or in a program above 1 MB, those that begin with `__build_`, the text `.env.NODE_ENV__or_as_production`, and the directive `"use sloppy"` are the compiler's. `for (using in o)` does not parse, and `using` at the top level may fail a sealed build.
- In `with`, a strict `eval` does not see the object if its text names `arguments`, `super` or `new.target`, a sloppy one may miss an inherited `toString` or the like and runs a constant text as a block if a variable in it is named like a member, a method is read after its arguments, one named like `require_x` or `__name` is not called, and a store does not ask again whether the object has the name. A sloppy parameter stays tied to an element of `arguments` that is frozen, defined again or shifted away. The keys and the base of a class are as sloppy as the code around it.
- A closed program ignores the deletion or definition of a run-time function's `name` or `length` under a computed key, and the deletion if it freezes the function later.
- In a closed program, a symbol on the left of an operator throws before the right operand is converted, and a typed array loses the attributes of a property named `null`, `undefined`, `true` or `false`. `Array.prototype` is no array where it is mixed with other values. A spread copies a key that one of its getters has just hidden, `process.env` takes a symbol as a key, and a setter without a getter is printed as `[Getter/Setter]`.
- An async function from `eval` under another name does not stop the snapshot. If the top level calls one before anything needs run time and ignores the promise, what follows its first `await` is lost, and a rejection fails the build.
- Adjacent top-level `const` declarations of a single file become one statement. If one needs run time, so do the others, which can make a program open.
- Outside of parts, an array pattern that has passed the end of its source goes on if a function that a target's key calls lengthens that. In any program, if a pattern gives an element of its own source a getter, an elision may not call that and a rest may.
- A `URL`, `URLSearchParams`, `TextDecoder` or `TextEncoder` cannot be made for a `new.target` whose prototype does not inherit from theirs. The getters of such a `DataView` throw, and `ArrayBuffer.isView` may be false for it.
- In a closed program, a computed read of `arguments` may find a method of arrays. At the top of a CommonJS file, `arguments` is not what Bun passes. `RegExp.$1` may show a match of the library to a script of `node:vm`.
- In a closed program, `Object.assign` does not wrap a target that only may be a primitive, or any with `--strict`, and `arguments.length` only takes what an array's does.
- In a closed program, an error inherits its `stack` until one is stored, so `Object.hasOwn` and descriptors miss it if the program never spells `"stack"`. So do these and lists of own names as callbacks or bound functions.
- An error may have a `stack` for `in` with a computed key even after `delete`, and lists one that `Reflect.set` gives it as only the receiver. In an open program, a `join` that its own separator enters again overflows the stack.
- `defineProperty` takes an error's `line`, `column` or `sourceURL` that has not been read for absent. A message calls `arguments` an instance of `Object`. As in AOT, there is no `ShadowRealm`. Outside of parts, a `Response` may not inherit what a computed key adds to `Object.prototype`.
- In the engine, `Reflect.set` of a name with a static array as only the receiver is refused.
- A date, pattern, URL or promise reaches the engine as a copy, and so do the properties of a view. Changes follow each time it crosses and when that call ends, also those that a script makes to its properties. The time of a date and the parts of a URL or a query stay current in a copy that a script keeps, but its properties and `lastIndex` do not until it crosses again. The `searchParams` that a script takes from a URL comes back as another object until the program has passed that query itself. From then on it is a copy too, and a prototype or an element that the script gives it stays on its side. Unless the program has given it properties or another prototype, its copy is not frozen with it. Properties that are added later to an event target that has crossed stay on their side. Those of a `Request`, a `Response`, a `Headers`, a `Blob` or a stream are accessors for a script. Some built-ins overflow the stack on a proxy whose prototypes never end. Once a view is cut off from the main realm, so is its buffer, for all of the engine.
  There are smaller differences too.
- **Hardening the main realm does not reach the engine.** It keeps the real `constructor` of functions. So while the program has replaced that, making a context and most other uses of `node:vm` throw a `TypeError`, as does text with `with` that the engine has to evaluate. After such a use, replacing it throws. Other evaluated text may find the real one. A frozen prototype of the host stays extensible there.
- Only code that the engine runs sees the `contextExtensions` of `vm.compileFunction`.
- `RegExp.$1` and its like miss the matches of a pattern that the engine has made, as with `structuredClone`. Where the engine formats a date, it gets a copy without the program's `valueOf`.
- `JSON.stringify` may call a replacer for up to two more rounds of a cycle before it throws. In a closed program, `new URLSearchParams(object)` skips symbol keys where Bun throws.
- Methods of `Buffer` may convert objects among their arguments in another order, or where Bun does not. In a closed program, `JSON.parse` still writes to an object that the reviver has sealed and skips the holes of an array that the reviver puts in, and `Buffer.from` only takes a string or bytes from `valueOf`, and ignores that of an array-like. A setter of `URL`, or its copy in the engine, may turn the path of `file:./C|` into `/C:`, and an empty one before a relative query into `/`. It leaves an opaque path alone where Bun changes one that a relative fragment was resolved against.
- `search` and `hash` scan all of a URL. Outside of parts, words and sentences are segmented by the engine. BigInts above 131,072 bits may start the engine to be multiplied or divided by each other, or converted to or from decimal.
- Unless the program is closed, an object that is a computed key of a literal may be converted after the value is evaluated.
- In a closed program, an arrow function under a symbol in a literal is printed as anonymous. Outside of parts, `replaceAll` converts the replacement before it refuses a pattern that is not global.
- A pattern may find a match after backtracking for so long that Bun gives up.
- Local time comes from the system's zone files where they exist, which may be of another age than the engine's. Setting `TZ` to an invalid zone may bring back the first one that the program has set. `Etc/GMT` has another long name.
- Without the system library, nothing runs after an uncaught exception, as in Node.js, where Bun goes on for a turn. With it and the engine, the ticks of an immediate that throws may come before the next immediate. An interval that is refreshed in its callback may fire behind a timeout made there. Without the system library, a timeout loses its number once its callback returns without refreshing it.
- If the engine takes a `Headers` while it is in use, an iterator may miss a change.
- On a server of `node:http2`, the error of a stream that the protocol or the socket has cut off only goes to the stream's listeners. It never becomes an `uncaughtException`.
- A paused socket does not notice a reset. Entries of `perf_hooks` for `node:http` are missing.
  [test/fuzzers/system/known.ts](test/fuzzers/system/known.ts) has smaller differences: types of blobs, fields of errors, options of a wrong type, and which fault of a broken message is reported.
- `fetch` reads a `Bun.file` of more than 1 MB while it sends it, with TLS or a proxy too, so a write to the file after the call can show. Once uploads hold an eighth of the limit of descriptors, further ones of that kind open their file when they are sent, and fail if it has been removed, replaced or closed. A slice of such a file counts from its start, and does not move the position of a descriptor.
- **A stream that `fetch` is still sending may be cancelled without an error if the program has dropped the response.** That happens when three or more such uploads are open and the heap has grown by about an eighth of the memory that is left, and to those that follow within a second. Descriptors that run short can cause it too. Bun does it whenever the response is collected, but keeps a response in more places: the scope of a closure that does not use it, an unused `this`, or a settled `Promise.race`. Read the body of the response, even later, to keep the upload going.
- **Other uploads of a stream go on after their response has been dropped, where Bun would cancel them.** That matters if the server answers before it has read the request. One or two such uploads, or ones whose data was made before the call or in `pull`, or whose response was kept for a while, may hold their memory: two of 30 MB can exhaust a limit of 128 MB. One that a timer keeps feeding keeps the process from exiting. Call `response.body?.cancel()`, or abort the request, once the upload is no longer needed.
- Once the engine has seen a web stream of the program, such as the `stdin` of `Bun.spawn`, its `pull` may come a promise job sooner or later than in Bun.
- `fetch` compresses a body of less than about 500 KB to other bytes than Bun, which decode to the same. It compresses a large body at a high level of zstd on the main thread, and refuses one of 300 MB at level 0 of gzip.
- A literal pattern that is nested tens of thousands deep may fail the build, and in parts so may a chain of more than 8,000 operators.
- Bun runs a program's first `process.nextTick` before pending promise jobs unless streams were loaded earlier. The tier differs if the same job first uses a standard stream, if the engine has run a script before, or if only dead TypeScript code uses an import that loads them.
- Base64 of a large buffer, and hashing a large buffer of the engine, take about twice as long as in AOT.
- **`process.env.NODE_ENV` and `process.env.BUN_ENV` are `"production"`**, whatever the environment of the build or the run has, and also after an assignment, as with `bun compile`. For another value, put `"process.env.NODE_ENV" = '"development"'` under `[define]` in `bunfig.toml`. With `"process.env.NODE_ENV"` as the value, it is read at run time. `process.env["NODE_ENV"]` and `process.env?.NODE_ENV` are read at run time, and are `"production"` if it is unset, except in a worker or another module that is forked. The variable itself stays as it is for children, for code from disk and for other ways to read it, such as `Bun.env.NODE_ENV`. With `--no-bundle`, the bundler has already chosen.
  A branch that tests it, directly or through a `const isDev` further up in the same file, is left out, with the files that only it loads. **If the test goes through an imported constant, a constant string, a `let` or a `var`, or is a `switch` or an early `return`, the executable may have that branch, its strings and its files**, unlike with `bun compile`. The build warns of the program's own files that such a branch loads, of imported data that only it reads, and of an imported script with strings in a variable that only it reads.
  A file that an `import` statement names runs even if the branch is left out, so its values can stay, and the build warns if nothing else of the file is used. To keep a file out, load it with `require` or `import()` in a branch that tests `process.env.NODE_ENV` itself. As in AOT, this and `[define]` only work with the global `process`, not with an imported one.
  **There is no warning** of strings in the branch itself, in its own file, in a function or in a package, of data that gets there through another variable or module, or of an unread key of a script's object. Nor is there one of a script's values if it is CommonJS, if they are behind a `switch`, an early `return`, a member such as `config.isDev` or a constant that is computed from an imported one, if the build has converted them, as with `btoa`, or if the program has a file above 1 MB.
  **A branch that tests `process.platform`, `process.arch` or a constant that is not made of `NODE_ENV` may stay too, with its strings and its files, and without a warning.** With `"process.platform" = '"linux"'` under `[define]`, one that tests the platform directly is left out.
- The image is read from `/proc/self/exe`, or else from the path that was executed. So an executable that cannot read itself does not run, nor one that the `ld.so` of a glibc before 2.36 starts.
- In a closed program, an `Object.assign` that throws may have copied indices and symbols in the order of their insertion.
- A computed name may miss a package, or the `exports` and `imports` of the program's `package.json`, unless its file spells the name or a start like `"#locales/"`. That way, it finds no data that a statement imports. As in AOT, such a start does not bring in all of its directory, so use a relative path for that. A file may also be missed if the computed part starts with the slash, as in `require(__dirname + name)` or with `path.sep`, so spell the slash. A replaced `require.resolve`, and a mock of `bun:test`, may be passed over.
- An import of a name that a built-in module lacks may give `undefined`, with a warning, where Bun throws a `SyntaxError`.
- `import defer` of a built-in module gives its usual namespace. In a package, `import.defer` of a computed name runs the module at once.
- **`readdirSync` and `existsSync` below `import.meta.dir` see only the files that are embedded.** Add the others with `--asset`. The build warns if one of the program's own files lists a directory that is there in part, unless it tests for other endings than those of the missing files.
- `require.cache[eval("__filename")]`, which ncc writes, may throw a `ReferenceError`.
- A `.cjs` file with no sign of CommonJS may run twice if it is both required and imported, or else its namespace has a `default`. After a failed `import()`, `require` may throw the same error where Bun runs the file again. A file that runs again keeps its template objects.
- In a cycle of modules, a class or a default export that Bun moves to the top of its file may still be in its dead zone. A read of a member of an enum may miss a store that is more than one alias or call away.
- A script of `node:vm` has its own `process.versions`.
- `Duplex` misses earlier changes to `Writable.prototype`. `Bun.embeddedFiles` also lists the data that the build has found. In parts, a method named `stack` hides that of an error, and the reason of an aborted signal has no `line`.
- Named imports of a built-in module are mostly read at the start, as in a bundle, even in a file that is loaded later. They see a change that the build finds in the text, if it is made before anything imports that module. The build warns of one that races with the first import in Bun.
- In sloppy code too, a store to the `lastIndex` of a frozen pattern throws.
- Needless refusals: copying into `process.env`.
