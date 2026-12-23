# Vendored dependencies

One file per dependency. Each file exports a `Dependency` object that tells
the build system where to fetch the source, how to build it, and what
libraries/headers it provides.

## Adding a dependency

1. Copy `brotli.ts` (the simplest direct dep) to `<name>.ts`
2. Fill in `name`, `repo`, `commit`, `sha256`, `sources`, `includes`, `provides.includes`
3. Add `import { <name> } from "./<name>.ts"` + entry in `allDeps` array in `index.ts`
4. Add the name to `DepName` in `../source.ts`
5. Set `versionMacro` and give it its `process.versions` key: a row in `versions[]` in
   `constructVersions()` (`src/jsc/bindings/BunProcess.cpp`) and an entry in the `deps` map of the
   `process.versions` test (`test/js/node/process/process.test.js`)
6. `bun run scripts/build/phase3-test.ts` to verify it builds

That's it. For most deps you're done. A dep with several libraries, its own
generators or helper executables adds `groups` and `steps` to the same
`direct` spec — see `webkit.ts`.

**`name` must match the directory on disk** (`vendor/<name>/`). If your repo
is `oven-sh/WebKit`, name it `"WebKit"` — that's what `git clone` creates.
Case-sensitive filesystems enforce this.

**Ordering in `allDeps` matters:**

- Put deps with `fetchDeps: ["X"]` AFTER X in the list
- Link order: deps that PROVIDE symbols go after deps that USE them

## Removing a dependency

1. Delete `<name>.ts`
2. Remove from `allDeps` in `index.ts`, and from `DepName` in `../source.ts`
3. If any other dep has `fetchDeps: ["<name>"]`, remove that reference
4. Delete its row in `versions[]` in `constructVersions()` and its entry in the `process.versions`
   test. A key that Node.js doesn't have goes with its library.

## Updating a commit

Change the `commit` field and run `bun bd --target=clone-<name>`. It fails,
because the files of the new commit do not hash to `sha256`, and prints what
they do hash to: that is the new `sha256`. The build system computes a source
identity hash from `sha256(commit + patch_contents)` — changing the commit
invalidates `.ref`, triggers re-fetch, and everything downstream rebuilds.

WebKit has a script for it: after changing `WEBKIT_VERSION`, run
`bun run pin-webkit` to write the sha256 of the release's tarballs to
`webkit.sha256`. A tarball that is not in there is not fetched.

The `.github/workflows/update-<name>.yml` jobs do this automatically by
sed'ing the `const <NAME>_COMMIT = "..."` and `<NAME>_SHA256` lines. If you
rename those constants, update the workflow too.

**For `direct` deps:** the source list is hardcoded, so a bump that adds
or removes a `.c`/`.cpp` upstream needs a matching list edit here. CI
catches a missed addition (link error on the unresolved symbol); a
removed file fails at compile. Either way the auto-bump PR goes red,
which is the cue to diff the upstream `CMakeLists.txt`.

## Iterating on a dep from a local checkout

To hack on a vendored dep (e.g. chase a bug in the tinycc fork)
without cutting a commit and bumping the pin each round, point the build at
a git clone:

```sh
git clone https://github.com/oven-sh/tinycc ~/code/tinycc
bun bd --local-deps=tinycc=~/code/tinycc test foo.test.ts
```

Any `github-archive` dep the graph compiles or includes can be redirected
(so not lolhtml or rust-argon2, which cargo reads from `vendor/` via the workspace
`Cargo.toml` — point that path at your checkout instead); several at once
with `name=path,name=path`. Cross-dep references (`depSourceDir()`, e.g.
lsquic's `-I` into boringssl) follow the redirect. The checkout is compiled
as-is — no fetch, no `.ref` stamp, and the dep's `patches` are **not**
applied (they target the pinned tarball), so start the clone from the pinned
commit if you want an identical baseline. Switching a dep between pinned and
local moves its `-I` path, so the first build after the switch recompiles
every TU that sees the dep's headers; after that, edits are picked up
incrementally through the compiler depfiles. The
build banner shows `local:<name>` while this is on. Don't edit
`vendor/<name>/` in place instead — it is wiped whenever the pin or patches
change.

WebKit is prebuilt unless redirected: `--webkit=local` (the `-local`
profiles, `bun run build:local`) is `--local-deps=WebKit=$BUN_WEBKIT_PATH`,
or `vendor/WebKit` when that is unset, and `--local-deps=WebKit=<path>` on any
profile means the same for one build.

## Common fields

```ts
export const mydep: Dependency = {
  name: "mydep",

  // Source tarball. Fetched from GitHub's archive endpoint (no git history,
  // just the files at `commit`). Most deps use this.
  //
  // Other kinds: `prebuilt` (download pre-compiled .a, e.g. WebKit default),
  // `local` (user-managed checkout: what a github-archive dep becomes via
  // `--local-deps`, see above), `in-tree` (source in src/).
  source: () => ({
    kind: "github-archive",
    repo: "owner/repo",
    commit: "...",
    sha256: "...",
  }),

  // BUN_VERSION_MYDEP in bun_dependency_versions.h: this dep's commit, for
  // its process.versions key. BunProcess.cpp doesn't compile until
  // constructVersions() has a row for it.
  versionMacro: "MYDEP",

  // Optional: .patch files applied after extraction.
  patches: ["patches/mydep/fix-something.patch"],

  // Optional: deps whose SOURCE must be ready before this one builds
  // (for -I cross-dep headers). See lsquic for an example.
  fetchDeps: ["boringssl"],

  // How to build. `direct` lists sources explicitly; emitDirect compiles
  // each as a first-class cc/cxx edge and the resulting .o's go straight
  // into bun's link line. See `DirectBuild` in ../source.ts for all
  // optional fields (lang/pic/defines/headers/codegen/groups/steps/forbidUndefined).
  build: cfg => ({
    kind: "direct",
    sources: ["src/foo.c", "src/bar.c"],
    includes: [".", "include"],
    // defines: { MYDEP_STATIC: 1 },
    // cflags: ["-std=c11"],
    // headers: { "config.h": "..." },   // Hand-written config.h.
  }),

  // What this dep exposes to bun's own compile. `libs` is ignored for
  // direct builds (the .o's are already on the link line); `includes`
  // are relative to the SOURCE dir.
  provides: cfg => ({
    libs: [],
    includes: ["include"],
    // defines: ["MY_DEP_STATIC=1"],  // Preprocessor defines for bun's compile.
  }),

  // Optional: skip this dep on some platforms.
  enabled: cfg => !cfg.windows,
};
```

## Build types

- **`direct`**: Sources compiled as first-class `cc` edges in our
  graph — no sub-process, no cmake configure, one job pool for everything, and
  LTO sees across the dep boundary into bun's call sites. See `DirectBuild` in
  `../source.ts`.
- **`none`**: Header-only, prebuilt, or a Rust crate that the workspace names by path (lolhtml, rust-argon2). No build step; `.ref` stamp is the output.

## Worked examples

- **brotli.ts** — simplest direct dep
- **tinycc.ts** — direct build with a build-time codegen tool; `enabled` for a dep that only some targets build
- **boringssl.ts** — direct build with NASM assembly (win-x64) and a large gen/ manifest; `forbidUndefined` keeps a dep that bun points at its own allocator from calling libc's allocator behind its back
- **sqlite.ts** — direct build, in-tree source (lives in `src/`, not `vendor/`)
- **webkit.ts** — `prebuilt`, and for a local checkout a direct build with
  source `groups` (bmalloc, WTF, JavaScriptCore), generator and executable
  `steps`, a per-group PCH, and file lists read from the checkout's own CMake
  files at configure (`../cmake.ts`)

## How a dep builds

1. **fetch** → `vendor/<name>/.ref` stamp
   - Downloads tarball, extracts, checks `sha256`, applies patches
   - `.ref` contains `sha256(commit + patches)[:16]`
   - if identity unchanged, no write, nothing downstream reruns
2. **compile** → one `cc`/`cxx`/`nasm` edge per source, after the fetch
   (order-only) and the dep's generated headers; the objects are inputs of
   bun's link
