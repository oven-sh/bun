---
name: verify
description: Verify a Bun runtime change by driving the debug binary end-to-end.
---

# Verify a Bun runtime change

Build and drive the debug binary directly — never `bun test`, never import-and-call.

## Build

```sh
bun bd --version   # builds ./build/debug/bun-debug and prints its version
```

## Drive

For any JS-visible change, run the debug binary with `-e` and observe stdout:

```sh
bun bd -e '<repro>'   # builds, then runs; sets BUN_DEBUG_QUIET_LOGS for you
```

For worker/subprocess-shaped changes, spawn a subprocess (still `-e`) so worker teardown / event-loop-idle paths are exercised. Cross-check against `node -e '<same repro>'` for Node-compat changes.

## Gotchas

- **Verify a `src/js/**` edit actually reached the binary.** Local debug builds
  load bundled JS from `build/debug/js/` via `BUN_DYNAMIC_JS_LOAD_PATH` (release
  and CI builds embed `InternalModuleRegistryConstants.bin` via
  `InternalModuleRegistryConstants.S`), so re-run `bun bd` after editing
  `src/js/**` before driving `./build/debug/bun-debug` directly. Gate on the
  binary, not just the build: ask `./build/debug/bun-debug` —
  `bun bd -e 'console.log(<Class>.toString().includes("<new-id>"))'` — rather than
  plain `bun` (the system Bun on `$PATH`, which never has your edit).
- `node:cluster` changes can't be driven with `-e`: `cluster.fork()` re-execs `argv[1]`, so workers need a real file on disk. Write a scratch script and run `./build/debug/bun-debug <file>`.
- Only one `bun bd` per worktree at a time — a second one says so and waits for the first one's build. Build once, then drive `./build/debug/bun-debug` directly under `timeout`.
- `BUN_DEBUG_QUIET_LOGS=1` suppresses debug-build log spam.
- Debug builds print `[cachefs]`/`[sys]` lines to stdout; filter them before diffing
  output against `node`.
- MessagePort's `.on/.off` are added by requiring `worker_threads` — plain `new MessageChannel()` ports only have `addEventListener` until then.
- The debug+asan build is 10-100× slower than release; large-allocation stress tests can time out locally while passing in CI.
- Locally, run only the test files you touched. Leave neighbouring files, whole directories and repeat-for-stability loops to CI.
