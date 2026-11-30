# Threat model

## What Bun is

Bun is a JavaScript and TypeScript runtime, package manager, bundler and test runner in one executable. It is written in Rust (`src/**/*.rs`), C++ (`src/jsc/bindings`, `packages/bun-uws`, `packages/bun-usockets`) and TypeScript (`src/js`, the built-in modules), on top of JavaScriptCore.

## Who is trusted

**Bun is not a sandbox.** The program that Bun runs can already read files, open sockets, spawn processes and load native code. These are trusted:

- The JavaScript, TypeScript and WebAssembly that Bun is asked to run, dependencies that it imports included. `node:vm`, `ShadowRealm`, `Worker` and `Bun.ModuleGraph` are not security boundaries.
- Native addons, `bun:ffi`, `bun:jsc`, `Bun.unsafe` and `bun:internal-for-testing`.
- The command line, the environment variables and the operating system.
- The project's own configuration: `package.json`, `bunfig.toml`, `.npmrc`, `.env`, `tsconfig.json`, plugins, preloads and macros.

The attacker controls **data that a correct program, or a documented `bun` command, handles**:

- Bytes from a network peer, in both directions: a client of a Bun server, and a server, proxy, DNS resolver, database or registry that Bun connects to.
- Strings, buffers and files that the program hands to a parser, a decoder or an escaping API.
- A package in the dependency tree: its manifest, tarball, git repository, file names, `bin` entries and source text. It is untrusted until the program imports it or the project trusts its scripts.
- The contents of a lockfile (`bun.lock`, `bun.lockb`, and the npm, Yarn and pnpm lockfiles that Bun migrates).
- A web page open in the developer's browser, which can reach the dev server and the inspector on localhost.
- Another unprivileged user of the same machine, through shared temporary directories and caches.

The test for a finding: **write the victim as an ordinary program that uses the API as `docs/` describes it, and give the attacker only the data.** If the reproducer needs attacker-written JavaScript in the victim process (a hostile getter, `valueOf`, `Proxy`, a detached or resized buffer, a call to `close()` in a callback), see "Memory bugs that need the program's help".

## What matters most

1. **Servers.** `Bun.serve`, `node:http`, `node:https`, `node:http2`, HTTP/3 and `node:quic`, WebSocket servers, `Bun.listen`, `node:net`, `node:tls`, UDP. Memory safety, request smuggling, response splitting, path traversal in static, file and directory routes, data of one request reaching another, limits such as `maxRequestBodySize` and `maxPayloadLength` that do not hold. `src/runtime/server`, `src/runtime/socket`, `src/runtime/api/bun`, `src/runtime/node`, `src/http1`, `src/hpack`, `src/websocket`, `src/uws*`, `packages/bun-uws`, `packages/bun-usockets`, `src/js/node`.
2. **TLS and crypto.** Certificate and host name verification on every path (`fetch`, `WebSocket`, `node:tls`, SQL, Redis, S3, proxies, `bun install`), session and connection reuse across different TLS options, `node:crypto`, WebCrypto, `Bun.password`, `Bun.CSRF`, random numbers. `src/runtime/crypto`, `src/runtime/socket`, `src/boringssl`, `src/csrf`, `src/jsc/bindings/node/crypto`, `src/jsc/bindings/webcrypto`.
3. **Clients against a hostile server.** `fetch`, `WebSocket`, `Bun.SQL` (Postgres, MySQL), `Bun.redis`, `Bun.s3`, DNS. Memory safety, credentials that follow a redirect or a downgrade, header injection, pooled connections that mix up responses. `src/http`, `src/http_jsc`, `src/sql`, `src/sql_jsc`, `src/valkey`, `src/runtime/valkey_jsc`, `src/s3_signing`, `src/dns`, `src/runtime/webcore`.
4. **The package manager.** `bun install`, `add`, `update`, `patch`, `pm`, `publish`, `audit`, `create`, `upgrade`, `bunx` and auto-install. A dependency must not run code at install time unless it is trusted (`docs/pm/lifecycle.mdx`), write or link outside its own directory, get past an integrity check, poison the cache entry of another package, or obtain the credentials of a registry it is not from. `src/install`, `src/archive`, `src/tar`, `src/semver`, `src/patch`, `src/ini`, `src/runtime/cli`.
5. **Parsers and decoders.** Bun has its own implementations of most formats: zlib, deflate, brotli, zstd, tar, PNG, JPEG, WebP, GIF, BMP, JSON, JSON5, JSONC, YAML, TOML, XML, Markdown, URL, `URLPattern`, cookies, multipart forms, globs, source maps, text encodings, `structuredClone` and `v8.deserialize`, and the part of ICU behind `Intl` (`src/icu`). Each has a crate of its name under `src/`, or is in `src/parsers`, `src/runtime/image`, `src/runtime/webcore` or `src/jsc/bindings`.
6. **APIs that promise to make input safe.** Interpolation in `Bun.$`, parameters and helpers of `Bun.SQL` and `bun:sqlite`, `Bun.escapeHTML`, `HTMLRewriter` text insertion, cookie serialization, `Bun.Archive.extract()`, header validation, the HTML options of `Bun.markdown`, `maxPixels` of `Bun.Image`, and `--disallow-code-generation-from-strings`.
7. **Tools that read code without running it.** The transpiler, the bundler, the CSS parser, the resolver, `bun check`, `bun lint`, `bun fmt` and `bun pm diff` read the source of dependencies. That must not run it (macros are refused in `node_modules`), corrupt memory, or write outside the output directory.
8. **Local development services.** The dev server with hot reloading (`src/runtime/bake`) and the inspector (`src/js/internal/debugger.ts`) must not be usable by a web page of another origin, and the development error page (`src/runtime/server/DevErrorPage.rs`, `packages/bun-error`) must not run script from a request.
9. **The ahead-of-time compiler** (`docs/compiler`). Its front end is `src/aot`. Its back end and run time are `vendor/WebKit/Source/JavaScriptCore/aot`, which is Bun's own code and not upstream's. A check that is left out wrongly counts when data given to a correct, type-checked program then corrupts memory.

Features that the docs call experimental are in scope. Say so in the report.

Code for macOS and Windows is in scope and cannot run in this image. Report it when the source alone proves the bug, and say that it was not run. Such a proof counts as a demonstrated path.

## Out of scope

- `test/`, `bench/`, `scripts/`, `docs/`, `misctools/`, `tools/`, `.github/`, `.buildkite/`, and everything in `packages/` but `bun-uws`, `bun-usockets` and `bun-error`.
- Code that only a debug build has, and debug assertions whose condition is harmless in a release build.
- What the docs describe as the program's responsibility or as a limit, such as argument injection into a command that `Bun.$` starts, `sql.unsafe`, `{ raw }`, a path or URL that the program takes from a user without checking it, or `rejectUnauthorized: false`. Read the page in `docs/` first.
- Behavior that is the same in Node.js and that Node.js does not treat as a vulnerability. `node` is in the image to compare with.
- That a server in development mode shows errors, stack traces and source maps to the client that made the request.
- A package that does harm once the program imports it or the project trusts it. Typosquatting.
- Bugs in third-party code (`vendor/`, crates from crates.io, upstream JavaScriptCore, SQLite), unless Bun uses it wrongly, Bun's patch or fork introduced the bug, or data alone reaches it through a Bun API. JIT and engine bugs that need attacker-written JavaScript are out.
- Spectre and similar hardware side channels.
- Findings about the conservative stack scan of the garbage collector, and Stacked Borrows violations that Miri accepts with `-Zmiri-tree-borrows`.

## Severity

Rate what happens in a **release** build: ASan and debug assertions are off, integer overflow wraps, and a Rust panic aborts the process.

- **Critical.** Code execution, or a memory write that the attacker controls, by an unauthenticated remote peer in a default configuration. Code execution at install time by a package that is not trusted. TLS verification that accepts any certificate by default.
- **High.** Any other memory corruption (out-of-bounds write, use after free, double free, type confusion) from attacker data. Disclosure of process memory or of another request's data. Reading or writing files outside the intended directory. Request smuggling. Injection through an API of item 6. Credentials sent to the wrong host. A bypass of an integrity check, or of certificate or host name checks in a common configuration. One small unauthenticated request that kills or hangs a server. A web page that gets code execution through the dev server or the inspector.
- **Medium.** A crash, panic or hang of a client caused by the server it connects to, or of a program that parses attacker data. Memory or CPU use far out of proportion to a small input, or past a configured limit. A leak that a remote peer can repeat without bound. A web page that reads source code from the dev server. Attacks by another local user. High findings that need an unusual configuration.
- **Low.** A crash of a command-line tool on a bad file, with no memory corruption. An out-of-bounds read that discloses nothing. Hardening gaps with no demonstrated attack.

A sanitizer report alone does not set the severity. Say what the attacker controls. Without a demonstrated path from attacker data, cap it at medium.

For resource exhaustion, give the input size, the time or memory, and how they grow, measured with `bun-canary`. The debug build is 10 to 100 times slower.

### Memory bugs that need the program's help

We fix memory-safety bugs that only unusual JavaScript can trigger, so report them, as **low**. Rate them as above only when a common, correct program does what is needed (aborting a request, closing a socket in its handler, terminating a worker) and the attacker controls when it happens.

## How to exercise it

| Command      | What it is                                                         | Use it to                                              |
| ------------ | ------------------------------------------------------------------ | ------------------------------------------------------ |
| `bun-debug`  | This checkout, with ASan, assertions, overflow checks, debug info  | Run reproducers and check patches                      |
| `bun-canary` | A release build of `main`, from about the time the image was built | See what a release build does, measure time and memory |
| `bun`        | The latest release. It can lack code that `main` has               | Run the build scripts, see whether the bug has shipped |

- **Run reproducers as `Malloc=1 bun-debug repro.ts`.** Without `Malloc=1`, ASan does not see the memory of WTF and JavaScriptCore: strings, `Vector`s, hash tables and most C++ objects.
- `bunx`, `#!/usr/bin/env bun` and a spawned `"bun"` are the release. Use `bun-debug x` and `process.execPath`.
- `bun bd -j1` rebuilds after a change, offline. Give it no timeout: on 2 cores it takes 2 to 3 minutes for most files and longer for `src/bun_core`. Without `-j1` it needs 7 GB of memory. Do not delete `build/` or `~/.bun`. The other build profiles need downloads.
- `bun bd -j1 test --timeout 30000 <file>` rebuilds what changed and runs a test file.
- When `bun-debug` stops at an overflow check or an assertion that a release build lacks, take that check out locally (`wrapping_add`, for example) and rebuild to see what follows.
- Tests are in `test/`, by API: `test/js/bun`, `test/js/node`, `test/js/web`, `test/js/sql`, `test/cli/install`, `test/bundler`. `test/harness.ts` has the helpers and TLS certificates. Run single files: the whole suite takes hours. The few tests that reach the public network fail here.
- Write a hostile peer with `Bun.listen` or `node:net` on port 0. `test/js/sql/wire-frames.ts` builds database frames, and `TestRegistry` (`test/packages/registry`) is an npm registry.
- Real servers: `service postgresql start` (`postgres://bun_sql_test@127.0.0.1/bun_sql_test`), `service mariadb start` (`mysql://root@127.0.0.1/bun_sql_test`), `redis-server --daemonize yes`. Tests that need a server **are skipped** unless `BUN_TEST_SERVICE_postgres_plain` or `BUN_TEST_SERVICE_mariadb_plain` is set to `127.0.0.1`. The other services of `test/docker` are not in the image.
- `BUN_JSC_validateExceptionChecks=1` finds missing exception checks. `BUN_JSC_collectContinuously=1` and `Bun.gc(true)` bring out lifetime bugs. `BUN_DEBUG_<scope>=1` turns on one scope of the debug log.
- Leak detection is off by default. `bun run testleak repro.ts` turns it on, with our suppressions. ASan's quarantine inflates RSS, so measure that with `bun-canary`.
- `bun run rust:test -p <crate>` runs the unit tests of a crate that is listed in `scripts/rust-test.ts`. `bun run rust:miri -p <crate>` runs them under Miri, for the crates listed in `scripts/rust-miri.ts`.
- `vendor/WebKit` has the sources of the JavaScriptCore that is linked, to read. The build links a prebuilt library, so a change there has no effect.
- `CLAUDE.md`, `src/CLAUDE.md` and `REVIEW.md` describe the code base and the bug classes we see most.
