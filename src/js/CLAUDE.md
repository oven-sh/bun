# JavaScript Builtins in Bun

Write JS builtins for Bun's Node.js compatibility and APIs. Run `bun bd` after changes.

## Directory Structure

- `builtins/` - Individual functions (`*CodeGenerator(vm)` in C++)
- `node/` - Node.js modules (`node:fs`, `node:path`)
- `bun/` - Bun modules (`bun:ffi`, `bun:sqlite`)
- `thirdparty/` - NPM replacements (`ws`, `node-fetch`)
- `internal/` - Internal modules
- `ahead-of-time/` - Second texts of some modules, under the same names: `bun build --compile --aot` compiles them in place of the first. A change to one text goes into the other too

## Writing Modules

Modules are NOT ES modules:

```typescript
const EventEmitter = require("node:events"); // String literals only
const { validateFunction } = require("internal/validators");

export default {
  myFunction() {
    if (!$isCallable(callback)) {
      throw $ERR_INVALID_ARG_TYPE("cb", "function", callback);
    }
  },
};
```

## Writing Builtin Functions

```typescript
// Fifo.ts
export function createFIFO<T>(): Dequeue<T> {
  const Dequeue = require("internal/fifo");
  return new Dequeue();
}
```

C++ access:

```cpp
object->putDirectBuiltinFunction(vm, globalObject, identifier,
  fifoCreateFIFOCodeGenerator(vm), 0);
```

## $ Globals and Special Syntax

**CRITICAL**: Use `.$call` and `.$apply`, never `.call` or `.apply`:

```typescript
// ✗ WRONG - User can tamper
callback.call(undefined, arg1);
fn.apply(undefined, args);

// ✓ CORRECT - Tamper-proof
callback.$call(undefined, arg1);
fn.$apply(undefined, args);

// $ prefix for private APIs
const arr = $Array.from(...);           // Private globals
map.$set(key, value);                   // Private methods
const newArr = $newArrayWithSize(5);    // JSC intrinsics
$debug("Module loaded:", name);         // Debug (stripped in release)
$assert(condition, "message");          // Assertions (stripped in release)
```

**Platform detection**: `process.platform` and `process.arch` are inlined and dead-code eliminated

## Validation and Errors

```typescript
const { validateFunction } = require("internal/validators");

function myAPI(callback) {
  if (!$isCallable(callback)) {
    throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
  }
}
```

## Threads

With `--useJSThreads`, and in a compiled program that uses `Thread`, every thread runs the same instance of a module at the same time. `USES_THREADS` is true then. Use `internal/threads` only behind it. It is a constant in a module (each is bundled both ways), so what is behind it costs nothing without threads: leave the other arm as it was. In `builtins/` it is tested at run time.

- Fill a lazily made table in a local variable, then store it.
- Scratch state, a pool, a native handle or a `/g` RegExp used with `exec()` at module scope: one for each thread (`ofThread`, `perThread`). Those look in a WeakMap, so what each tick or request needs is a field of `currentThread()`.
- Never change a global for the duration of a call (`Error.stackTraceLimit`), and never keep `$asyncContext` in a constant.
- Work that an "abort" listener stops must not end well while another thread's abort is on its way. Call `stopsWithSignal` after adding the listener, and `putsOff` where the work ends. It must count as ended meanwhile. Never hold back a write or an event.
- An object that works from an event loop calls `takeOwnership` in its constructor, and `checkOwner` before it changes any state. One that is checked often, such as a stream, sets `this.$owningThread = becomeOwner()` instead.
- A public method that changes such an object in JavaScript begins with `checkOwner`, or with `refuseOtherThreads`, whose error names an alternative. Do not leave the refusal to a native call further down: by then the state has changed. A generator that it hands out goes through `keepGenerator` or `keepGeneratorsOf`. The iterator of a stream uses `keepIteratorOf`, which keeps `for await` fast but misses a `next` that the owner has already read.
- Write those checks out. Wrapping the methods of a prototype by key keeps them all in every compiled program with threads.
- On a hot path of a text under `ahead-of-time/`, keep the function in a constant of the module. `require("internal/threads").f()` compiles to a generic call.

## Build Process

`Source TS/JS → Preprocessor → Bundler → C++ Headers`

1. Assign numeric IDs (A-Z sorted)
2. Replace `$` with `__intrinsic__`, `require("x")` with `$requireId(n)`
3. Bundle, convert `export default` to `return`
4. Replace `__intrinsic__` with `@`, inline into C++

ModuleLoader.rs loads modules by numeric ID via `InternalModuleRegistry.cpp`.

## Key Rules

- Use `.$call`/`.$apply` not `.call`/`.apply`
- String literal `require()` only
- Export via `export default {}`
- Use JSC intrinsics for performance
- Run `bun bd` after changes
