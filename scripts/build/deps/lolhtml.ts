/**
 * lol-html — Cloudflare's streaming HTML rewriter. Powers `HTMLRewriter` in
 * bun and Workers.
 *
 * Unlike the other vendored deps this is NOT built into its own archive.
 * A Rust `staticlib` bundles a private copy of `std`; linking that next to
 * bun's own Rust crates gives the linker two copies of every unmangled std
 * symbol (`rust_begin_unwind`, `__rdl_alloc`, ...). Instead the `lol_html` crate (`vendor/lolhtml/Cargo.toml`) is a direct Rust path
 * dependency of `bun_runtime`/`bun_bundler`
 * (`lol_html = { path = "vendor/lolhtml" }` in the workspace `Cargo.toml`),
 * so it compiles as an rlib in the one workspace crate graph and is linked
 * like any other crate. There is no C FFI layer; the
 * upstream `c-api/` sub-crate is fetched along with the rest of the source
 * but never built.
 *
 * This dep entry exists only to FETCH the source into `vendor/lolhtml/` —
 * `emitRust` in `rust.ts` waits on its `.ref` stamp so cargo never sees a
 * missing path dependency.
 */

import type { Dependency } from "../source.ts";

// oven-sh/lol-html is cloudflare/lol-html plus content-handler suspension
// (`HtmlRewriter::resume()`). The pin is on the fork's `bun-v2.7.2` branch:
// LOLHTML_UPSTREAM_BASE, the suspension, and cherry-picks of upstream's fixes
// for SVG and MathML namespaces (633435e, 940adbf, be011e4, 688644c). A pin
// on a newer upstream line needs every one of those that the line does not
// have, or test/js/workerd/html-rewriter.test.js fails. A rebase onto a new
// upstream tag is `git rebase --onto <new-tag> <LOLHTML_UPSTREAM_BASE> <branch>`
// in the fork, without the cherry-picks that the tag has.
const LOLHTML_UPSTREAM_BASE = "77127cd2b8545998756e8d64e36ee2313c4bb312"; // v2.7.2
const LOLHTML_COMMIT = "3edf143ec72ac07a9e7d8ded267a44defcb82262";
const LOLHTML_SHA256 = "30eed5444d072b18957aab67d9dfc7737e6ec21fdea37d6d6d4753b599fb3d86";
void LOLHTML_UPSTREAM_BASE;

export const lolhtml: Dependency = {
  name: "lolhtml",
  versionMacro: "LOLHTML",

  source: () => ({
    kind: "github-archive",
    repo: "oven-sh/lol-html",
    commit: LOLHTML_COMMIT,
    sha256: LOLHTML_SHA256,
  }),

  // No separate build — compiled as part of the workspace cargo build via
  // `bun_runtime`/`bun_bundler`'s path dep on `vendor/lolhtml`.
  build: () => ({ kind: "none" }),

  provides: () => ({
    // No standalone archive on the link line.
    libs: [],
    // No includes — lol_html has no C/C++ surface; it's a pure Rust crate
    // cargo consumes straight out of `vendor/lolhtml/`.
    includes: [],
  }),
};
