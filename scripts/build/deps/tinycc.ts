/**
 * TinyCC — small embeddable C compiler. Powers bun:ffi's JIT-compile path,
 * where user-provided C gets compiled and linked at runtime.
 *
 * Disabled on Android and FreeBSD — see cfg.tinycc in config.ts.
 *
 * Built via DirectBuild — no cmake sub-process. The old overlay
 * CMakeLists.txt had two recurring ASAN workarounds for the c2str host
 * tool (Linux ASLR/shadow-map, macOS 26.4 dyld deadlock); DirectBuild's
 * no-sanitize-on-host-tools policy sidesteps both.
 */

import type { Dependency, DirectBuild } from "../source.ts";

const TINYCC_COMMIT = "05f0fafaa3be31e31d7b4b5c17dc60f62c991171";
const TINYCC_SHA256 = "4834114e5ee1c4f3cc39f29399698747a6177aa1b69b1e00d031a0b33671e115";

/** At -Os these make `cc()` 10 to 15% slower. The other sources are compiled for size, which halves them. */
const hotSources = new Set(["tccpp.c", "tccelf.c", "x86_64-gen.c", "arm64-gen.c"]);

export const tinycc: Dependency = {
  name: "tinycc",
  versionMacro: "TINYCC",

  // cfg.tinycc encodes the platform exclusions (config.ts).
  enabled: cfg => cfg.tinycc,

  source: () => ({
    kind: "github-archive",
    repo: "oven-sh/tinycc",
    commit: TINYCC_COMMIT,
    sha256: TINYCC_SHA256,
  }),

  patches: ["patches/tinycc/tcc.h.patch", "patches/tinycc/check-getcwd.patch", "patches/tinycc/xcselect-path.patch"],

  build: cfg => {
    const sources = ["libtcc.c", "tccpp.c", "tccgen.c", "tccdbg.c", "tccelf.c", "tccasm.c", "tccrun.c"];
    if (cfg.arm64) sources.push("arm64-gen.c", "arm64-link.c", "arm64-asm.c");
    else sources.push("x86_64-gen.c", "x86_64-link.c", "i386-asm.c");
    if (cfg.darwin) sources.push("tccmacho.c");
    if (cfg.windows) sources.push("tccpe.c");

    const defines: Record<string, string | number | true> = {
      CONFIG_TCC_PREDEFS: true,
      ONE_SOURCE: 0,
      TCC_LIBTCC1: "",
      CONFIG_TCC_BACKTRACE: 0,
      // TinyCC's own locks are created on first use with an unsynchronized
      // check (wait_sem in tcc.h), so two threads can both get one. bun holds
      // LIBTCC_LOCK (src/tcc_sys/tcc.rs) around every libtcc call instead.
      CONFIG_TCC_SEMLOCK: 0,
      // TCC_VERSION only appears in CLI help (tcc.c, not built) and DWARF
      // producer string. Use the commit hash for both so bumping TINYCC_COMMIT
      // is the only thing to update.
      TCC_VERSION: TINYCC_COMMIT.slice(0, 8),
      TCC_GITHASH: TINYCC_COMMIT.slice(0, 8),
    };
    if (cfg.darwin) {
      defines.TCC_TARGET_MACHO = true;
      defines.CONFIG_CODESIGN = true;
      defines.CONFIG_NEW_MACHO = true;
      // CONFIG_USR_INCLUDE was set to sysroot in the cmake version. tccrun
      // uses it to find system headers at runtime; bun:ffi doesn't exercise
      // that path (we only use libtcc as a backend, not the full preprocessor
      // driver) so we leave it at the default.
    }
    if (cfg.windows) defines.CONFIG_WIN32 = true;

    const spec: DirectBuild = {
      kind: "direct",
      sources: sources.map(path => (cfg.release && !hotSources.has(path) ? { path, cflags: ["-Os"] } : path)),
      defines,
      includes: [".", "include"],
      cflags: ["-fno-strict-aliasing"],
      // tcc sources #include "config.h" — autotools would generate it,
      // we just stub it.
      headers: { "config.h": "" },
      // conftest.c with -DC2STR compiles to a tool that turns tccdefs.h
      // (C macros) into tccdefs_.h (C string literal for embedding).
      // tccpp.c includes the generated file.
      codegen: {
        tool: "conftest.c",
        toolDefines: { C2STR: true },
        args: ["include/tccdefs.h", "$out"],
        output: "tccdefs_.h",
      },
    };

    // clang-cl is noisy about tinycc's old-C idioms.
    if (cfg.windows) spec.cflags!.push("-w");

    return spec;
  },

  provides: () => ({
    libs: [],
    includes: [],
  }),
};
