# How we would like patches made

`REVIEW.md` has the rules that our reviewers apply. The ones that matter most here:

## Size and scope of a fix

- Fix the bug in the layer that owns the broken invariant, not where the symptom shows. A null check or a liveness flag on an object that may be freed is not a fix.
- Fix the whole class: sync and async twins, fast and slow paths, TLS and plain, HTTP/1, 2 and 3, POSIX and Windows. Prefer one guard in the shared helper.
- No refactoring, renaming or reformatting beyond that.
- Bad input ends in an error that the program can catch, never in a panic or a debug-only assertion. Security checks fail closed.
- Input that is valid today stays valid. For `node:*` modules, match the behavior and error codes of Node.js.

## Code style

- Follow the file you are in, and use the helpers of the code base (`bun_sys`, `bun_core`, `WTF::`) rather than `std::fs`, `libc` or new ones.
- Prefer safe Rust and types that rule the bug out. Each `unsafe` block has an accurate `SAFETY:` comment.
- Comment only what the code cannot say, in one line. Do not describe the bug or the change in a comment.
- Format with `cargo fmt --all`, `bun run clang-format` and, for TypeScript, `bun-debug fmt <file>`.
- Do not edit generated files (`build/`) or `vendor/`. A change to a vendored library is a file in `patches/<name>/`, listed in `patches` of `scripts/build/deps/<name>.ts`. A change to `vendor/WebKit` is a separate diff against oven-sh/WebKit; say that it was not built.

## Tests

- Add a regression test to the existing test file of that API under `test/`. It fails without the fix and passes with it.
- Run input that crashes in a child process (`bunExe()`, `bunEnv` from `harness`), and assert on its output and then its exit code. Add `Malloc: "1"` to its `env` when the memory is WTF's.
- Use `port: 0` and `tempDir`. No sleeps, no timing thresholds, no public network.

## Branch and commit message

Against `main`. The subject is `area: what changes`, such as `install: reject a bin path that leaves the package`. Describe the new behavior, not how to exploit the old one.
