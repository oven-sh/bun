/**
 * Source acquisition and build emission for vendored dependencies.
 *
 * Per dep: a fetch edge (tarball → vendor/<name>/, output: the .ref stamp),
 * then the dep's own compile edges in our graph.
 *
 * Source lives in `vendor/<name>/` (gitignored). Build output lives in
 * `buildDir/deps/<name>/`. This supports "local" dep mode where the user edits
 * vendored source directly — the fetch step is skipped and no .ref is written.
 *
 * Tarballs are cached in `cacheDir/tarballs/<identity-hash>.tar.gz` so
 * re-extraction after a failed patch doesn't re-download.
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { reportingReads } from "./codegen.ts";
import { ar, cc, cxx, link, nasm, pch, type PrecompiledHeader } from "./compile.ts";
import type { Config } from "./config.ts";
import { assert } from "./error.ts";
import { computeSourceIdentity, fetchCliPath } from "./fetch-cli.ts";
import { computeDepFlags, computeTargetLinkFlags } from "./flags.ts";
import type { Graph } from "./graph.ts";
import { quote, quoteArgs } from "./shell.ts";
import { machoPostlinkImplicitInputs } from "./shims.ts";
import { toolIdentityFile } from "./tools.ts";

/**
 * Remove the identity stamp when it is not the one this configuration asks
 * for, so that the fetch runs. vendor/ is shared: another build directory, on
 * another branch, can have fetched another commit since this one's fetch ran.
 *
 * Identity is commit + patch-content, NOT disk content, so hand-edits to
 * vendor/<dep>/*.c are preserved.
 */
function invalidateStaleSource(n: Graph, refStamp: string, commit: string, patchPaths: string[]): void {
  if (!existsSync(refStamp)) return;
  // A missing patch fails the fetch, with a clear error.
  const patchContents = patchPaths.map(p => (existsSync(p) ? readFileSync(p, "utf8") : "<missing>"));
  if (readFileSync(refStamp, "utf8").trim() !== computeSourceIdentity(commit, patchContents)) n.remove(refStamp);
}

// ───────────────────────────────────────────────────────────────────────────
// Types
// ───────────────────────────────────────────────────────────────────────────

/**
 * Where a dependency's source comes from.
 */
export type Source =
  | {
      kind: "github-archive";
      /** "owner/repo" */
      repo: string;
      /**
       * Commit sha or tag. Both work for github archive URLs
       * (`/archive/<ref>.tar.gz`). Prefer commit shas — tags can move,
       * and then the fetch fails on `sha256`.
       */
      commit: string;
      /** Of the files of the archive, before patches: `sha256OfTree` in download.ts. A fetch that fails on it prints it. */
      sha256: string;
    }
  | {
      /**
       * Source is edited directly in vendor/<name>/. No fetch, no .ref stamp.
       * The user is responsible for putting the source there.
       */
      kind: "local";
      /**
       * Absolute path to the source. Defaults to vendor/<name>/. Override
       * when the source lives outside the worktree (e.g. a shared WebKit
       * clone reused across worktrees).
       */
      path?: string;
      /** Custom hint for the "source not found" error. */
      hint?: string;
    }
  | {
      /**
       * Source lives in the bun repo itself, not vendor/. Used for sqlite
       * (src/jsc/bindings/sqlite/). The path IS the source dir — no fetch,
       * build output still goes to buildDir/deps/<name>/.
       */
      kind: "in-tree";
      /** Path relative to repo root. */
      path: string;
    }
  | {
      /**
       * Pre-compiled binaries from a release tarball. No build step —
       * download + extract IS the acquisition. Use with `build: {kind:"none"}`.
       *
       * Currently only WebKit uses this. Other deps may migrate here if/when
       * we ship prebuilt .a files for them.
       *
       * Identity check: we write a `.identity` stamp file after successful
       * extraction. If it matches on next fetch, skip download.
       * Simpler than WebKit's CMake approach (check package.json contents) —
       * we control the stamp, so we use a consistent mechanism.
       */
      kind: "prebuilt";
      /** Download URL. Typically a GitHub release asset. */
      url: string;
      /**
       * Identity string for the stamp. Changing this triggers re-download.
       * Usually a version sha or a hash of (version + config flags that
       * affect which tarball you need).
       */
      identity: string;
      /** What the download must hash to. */
      sha256?: string;
      /**
       * Instead of `sha256`: absolute path of the file that pins the download's sha256 (format:
       * `pinnedSha256` in download.ts). The fetch fails if it has no line for
       * `url`, or if the download hashes to something else.
       */
      sha256sums?: string;
      /**
       * Paths to delete (relative to destDir) after extraction. WebKit
       * deletes `include/unicode` on macOS (conflicts with system ICU
       * headers); nodejs-headers deletes openssl/uv (conflict with
       * BoringSSL/our uv headers). Most deps won't need it.
       *
       * Paths, not a shell command — cross-platform via fs.rm.
       */
      rmAfterExtract?: string[];
      /** The graph follows from what the tarball holds (`Graph.followsFrom`), as it does from the Rust plans. */
      contentsDecideGraph?: boolean;
      /**
       * Where extracted files land. Default: `vendor/<name>/`. Prebuilt deps
       * (WebKit, nodejs-headers) override to `cacheDir/<name>-<version>/`.
       */
      destDir?: string;
    };

/**
 * How to build a dependency once its source is available.
 */
export type BuildSpec =
  | DirectBuild
  | {
      /** No build step — headers-only or prebuilt binaries. */
      kind: "none";
    };

/** A source file with per-file additions to its group's settings. */
export interface DirectSource {
  path: string;
  /** Appended after the group's flags (e.g. SIMD `-mavx2`). */
  cflags?: string[];
  /** Generated files this TU includes that its group does not wait on (LowLevelInterpreter.cpp → LLIntAssembly.h). Absolute. */
  implicitInputs?: string[];
  /** Compile without the group's PCH (a TU whose flags differ from the PCH's). */
  noPch?: boolean;
  pch?: string;
  /** The sources that this one includes, absolute: each gets an entry of its own in compile_commands.json, with these flags and no PCH. */
  bundled?: string[];
  /** "cxx": a `.c` file compiled as C++ (bmalloc_SOURCES' libpas files). */
  lang?: "cxx";
}

/**
 * A set of sources compiled with one flag set: a cmake "target". A dep with
 * one library needs none (the top-level `sources`/`cflags`/... fields of
 * DirectBuild are its only group); WebKit is bmalloc + WTF + JavaScriptCore +
 * the single-file groups its executables link.
 */
export interface SourceGroup {
  /** Also the group's target. */
  name: string;
  /** Relative to srcDir, or absolute (generated sources in the build dir). */
  sources: Array<string | DirectSource>;
  /** Include dirs: relative to srcDir, or absolute. In order. */
  includes?: string[];
  /** Flags for C and C++ TUs, after the dep globals (computeDepFlags). */
  cflags?: string[];
  /** C++-only additions, after `cflags`. */
  cxxflags?: string[];
  /** Header to precompile for this group's C++ TUs (absolute or relative to srcDir), built with the group's C++ flags. */
  pch?: string;
  /** Each on top of `base`, which stands in front of it in the list or is `pch`. Without a base: a second header precompiled by itself. */
  chainedPch?: Array<{ header: string; base?: string }>;
  /** Generated files every TU of the group waits for before its first compile. The depfiles track the exact set afterwards. Absolute. */
  orderOnly?: string[];
  /** false: the objects only feed `steps` executables that name this group; they are not part of bun's link. Default true. */
  link?: boolean;
}

/** A generator run at build time (WebKit's ruby/python/perl scripts): one `dep_gen` edge that runs `cmd` in `cwd` with `env`. */
export interface GenStep {
  kind?: "gen";
  /** Absolute. */
  outputs: string[];
  implicitOutputs?: string[];
  /** Files the command reads: scripts, templates, other steps' outputs. Absolute. */
  inputs: string[];
  cmd: string[];
  cwd: string;
  env?: Record<string, string>;
  /** The generator prints its result: capture stdout into outputs[0] (written only when it changed). */
  stdout?: boolean;
  /** For a script of bun's that reads back its own scratch files: what it reads is not tracked. */
  inputsAreComplete?: boolean;
  desc: string;
}

/**
 * An executable for the TARGET, linked from source groups' objects with the
 * toolchain half of bun's link flags (JSC's LLInt extractors, which offlineasm
 * parses rather than runs).
 */
export interface ExeStep {
  kind: "exe";
  /** Absolute; the target's executable suffix is appended. Its basename is the target. */
  output: string;
  /** Source groups whose objects are linked in. */
  objectsFrom: string[];
}

export type DirectStep = GenStep | ExeStep;

/**
 * Compile sources directly into our graph — no cmake/cargo sub-process.
 *
 * Each source becomes a `cc`/`cxx`/`nasm` build edge; the objects go onto
 * bun's link line. Flags start from the dep globals (computeDepFlags) so
 * ASAN/optimization/target stay consistent.
 */
export interface DirectBuild {
  kind: "direct";
  /**
   * C/.S sources relative to srcDir. A bare string compiles with the dep's
   * shared flags; the object form appends per-file cflags (used for SIMD
   * kernels that need `-m<isa>` while the rest of the dep does not).
   */
  sources: Array<string | DirectSource>;
  /**
   * Compile sources as C++ even when they're .c files. Uses cxxflags from
   * computeDepFlags and prepends `-x c++`.
   */
  lang?: "c" | "cxx";
  /**
   * true → -fPIC; false (default)
   * → on unix add -fno-pic -fno-pie so the building clang's PIC/PIE default
   * doesn't decide (Android always gets -fPIC: PIE-only platform). Windows
   * is a no-op either way.
   */
  pic?: boolean;
  /**
   * Preprocessor defines. Value type controls the emitted form:
   *   true    → -DNAME
   *   number  → -DNAME=42
   *   string  → -DNAME=\"value\"  (shell-quoted C string literal)
   * The shell escaping is handled here; callers pass plain strings.
   */
  defines?: Record<string, string | number | true>;
  /** Extra C flags beyond computeDepFlags globals. */
  cflags?: string[];
  /** Additions for the sources compiled as C++, after `cflags`. */
  cxxflags?: string[];
  /** Flags for `.asm` sources (nasm). Separate because nasm doesn't share clang's argv shape. */
  nasmflags?: string[];
  /** Include dirs relative to srcDir (no -I prefix). "." for the root. */
  includes?: string[];
  /**
   * Headers, and other files that configure knows, in buildDir/deps/<name>/: from filename
   * to contents; buildDir is added to -I so sources find them. For
   * autotools-style `#include "config.h"` where we hand-write the answers
   * instead of probing.
   */
  headers?: Record<string, string>;
  /** Files in buildDir/deps/<name>/ that an earlier configuration left, and that would still be found. Absolute. */
  stale?: string[];
  /**
   * Build-time host tool that generates headers the library sources
   * include. Compiled WITHOUT sanitizers — it runs once on the build
   * machine and gets discarded, so sanitizer coverage is useless and
   * risks compiler-rt/OS incompatibility (macOS 26.4 ASAN deadlock,
   * Linux ASLR/shadow-map collision).
   */
  codegen?: DirectCodegen;
  /** Further source groups beside the top-level one (which may then be empty). */
  groups?: SourceGroup[];
  /** Generators and executables, in any order; they are ordered by their inputs/outputs. */
  steps?: DirectStep[];
  /**
   * Generated headers a CONSUMER's compile must wait for (JSC's DerivedSources,
   * which bun includes). Order-only there: the consumer's depfile
   * tracks exactly the ones it reads. Absolute.
   */
  consumerOutputs?: string[];
  /** Libraries that join bun's link beside the objects: a step's outputs, or files outside the graph. Absolute. */
  libs?: string[];
  /**
   * Fail the build if any object of this dep still has an undefined
   * reference to one of these symbols (llvm-nm over the objects, once they
   * exist). Names are matched with and without the Mach-O leading
   * underscore. The use so far: deps whose allocations bun routes to
   * src/malloc must not reach the C library's allocator behind its back, see
   * LIBC_ALLOCATION_SYMBOLS. Skipped when llvm-nm was not found (cfg.nm).
   */
  forbidUndefined?: readonly string[];
}

/**
 * The C library's heap entry points, for `DirectBuild.forbidUndefined`. Linux
 * (src/global_allocator) and macOS (MimallocOverrideDarwin.cpp) redirect these
 * to src/malloc for the whole link; on Windows a dep reaches it only through its
 * own allocator hooks, and a stray malloc() lands on the C runtime heap without
 * anything failing, so the objects are the one place this is checkable.
 */
export const LIBC_ALLOCATION_SYMBOLS: readonly string[] = [
  "malloc",
  "calloc",
  "realloc",
  "free",
  "strdup",
  "_strdup",
  "wcsdup",
  "_wcsdup",
];

export interface DirectCodegen {
  /** Tool source relative to srcDir. Compiled+linked to a host executable. */
  tool: string;
  /** Defines for the tool only. Same typing rules as DirectBuild.defines. */
  toolDefines?: Record<string, string | number | true>;
  /**
   * Argv for the tool. "$out" is replaced with the output path; everything
   * else is resolved relative to srcDir. Tool runs with srcDir as cwd.
   */
  args: string[];
  /** Generated output relative to buildDir/deps/<name>/. */
  output: string;
}

/**
 * What a dependency provides to bun's build: libraries to link, headers to
 * include, defines to set. All paths are resolved to absolute during
 * `resolveDep`.
 */
export interface Provides {
  /**
   * Libraries of a `prebuilt` tarball to link: full file names, relative to
   * the extracted directory.
   *
   * Ignored for every other source — emitDirect names what it produces
   * and returns those paths itself.
   */
  libs: string[];
  /** Include directories. Paths relative to the dep's SOURCE directory. */
  includes: string[];
  /** Preprocessor defines to add to bun's compilation. */
  defines?: string[];
  /**
   * Other files of a prebuilt tarball that an edge of the graph reads,
   * relative to the extracted directory. Implicit outputs of the fetch edge,
   * like `libs`. Only for a `prebuilt` source.
   */
  files?: string[];
  /**
   * Symbols that one of `libs` has to name: each stands for an option the tarball must have been compiled with, which
   * nothing else in it tells. The build fails where one is missing. Only for a `prebuilt` source.
   */
  requireDefined?: { lib: string; symbols: string[] };
}

/**
 * Every vendored dependency (scripts/build/deps/<name>.ts). A dependency refers to another by name (`fetchDeps`),
 * and its targets are built from its name (`<name>`, `clone-<name>`), so a misspelled
 * one is a type error here rather than a missing target later.
 */
export type DepName =
  | "WebKit"
  | "boringssl"
  | "highway"
  | "icu"
  | "lolhtml"
  | "lsqpack"
  | "lsquic"
  | "nodejs"
  | "rust-argon2"
  | "sqlite"
  | "tinycc"
  | "zstd";

/**
 * A vendored dependency definition. Lives in scripts/build/deps/<name>.ts.
 */
export interface Dependency {
  name: DepName;

  /** Where source comes from. Evaluated per-config so local mode can be dynamic. */
  source: (cfg: Config) => Source;

  /**
   * Patch files to apply after extraction. Paths relative to repo root.
   * Patches are included in the source identity hash — changing a patch
   * invalidates the fetched source and triggers re-fetch. Applied with `git apply`.
   */
  patches?: string[];

  /**
   * Other deps whose headers this dep's sources include — e.g. lsquic,
   * which needs BoringSSL's `ssl.h`.
   *
   * Resolves to the named dep's `outputs` (generated headers + source stamp),
   * order-only inputs of this dep's compiles. Does NOT link the other dep.
   */
  fetchDeps?: DepName[];

  /** How to build. */
  build: (cfg: Config) => BuildSpec;

  /** What the dep provides to bun's build. */
  provides: (cfg: Config) => Provides;

  /**
   * Whether this dep participates in the build at all. Defaults to always-on.
   * E.g. tinycc is disabled on Android/FreeBSD.
   */
  enabled?: (cfg: Config) => boolean;

  /**
   * Macro name suffix for `bun_dependency_versions.h` — becomes
   * `BUN_VERSION_<macro>`. The value is derived from
   * `source(cfg)`: `github-archive.commit`, `prebuilt.identity`, etc.
   *
   * Omit for deps that shouldn't appear in `process.versions` (e.g.
   * nodejs-headers — they're build-time only). The naming is constrained
   * by what BunProcess.cpp already expects; some have `_HASH` suffix for
   * historical reasons.
   */
  versionMacro?: string;
}

/**
 * Resolved dependency — absolute paths ready for link()/cxx() calls.
 */
export interface ResolvedDep {
  name: DepName;
  /**
   * Absolute paths to .a/.lib files for link(). Populated by prebuilt
   * deps, by `direct` deps when `cfg.archiveDeps` is on, and by DirectBuild.libs.
   */
  libs: string[];
  /**
   * Absolute paths to .o/.obj files for link(). Populated by `direct` deps
   * when `cfg.archiveDeps` is off (the default) — the dep's sources are
   * compiled in our graph and the resulting objects go straight into bun's
   * link line (or CI's object archive) instead of an intermediate `.a`.
   */
  objects: string[];
  /** Absolute include paths for -I flags. */
  includes: string[];
  defines: string[];
  /**
   * The final build output(s): what anything downstream that needs this
   * dep built first waits for.
   * For prebuilt deps, these ARE the libs. For header-only deps, this is
   * the source stamp (.ref).
   */
  outputs: string[];
  /** DirectBuild.consumerOutputs: order-only inputs of consumers' compiles. */
  generatedHeaders: string[];
  /**
   * Stamps of this dep's `forbidUndefined` checks (static `nm` scans of its
   * objects) and of `requireDefined`'s. Validations of whatever the objects go into next — the
   * per-dep archive here when cfg.archiveDeps, otherwise bun.ts's archive or
   * link — so they run with every build of it and gate nothing.
   */
  checks: string[];
}

// ───────────────────────────────────────────────────────────────────────────
// Rule registration (call once)
// ───────────────────────────────────────────────────────────────────────────

/**
 * Register the rules shared by all deps. Call once before any resolveDep().
 */
export function registerDepRules(n: Graph, cfg: Config): void {
  // Shell quoting: tool/script paths may contain spaces (e.g. cargo
  // in "C:\Program Files\Rust\..."). quote() passes through safe paths
  // unchanged so there's no cost on the common case. Host shell syntax.
  const hostWin = cfg.host.os === "windows";
  const q = (p: string) => quote(p, hostWin);
  const fetchCli = q(fetchCliPath);

  const stream = { name: "$name" };

  // Fetch: downloads github archive tarball, extracts, patches, writes .ref.
  // The command encodes: name, repo, commit, pin, dest path, cache path, and patch
  // files. If any of those change, the command changes, and the fetch
  // re-runs. The fetch script is also an implicit input.
  n.rule("dep_fetch", {
    command: `${cfg.jsRuntime} ${fetchCli} dep $name $repo $commit $sha256 $dest $cache $patches`,
    description: "fetch $name",
    stream,
    pool: "dep",
  });

  // Prebuilt fetch: download tarball with pre-compiled .a/.lib files, extract,
  // write .identity stamp. Used for WebKit prebuilt (and any future deps that
  // ship prebuilts). Outputs are the lib files directly; stamp confirms
  // identity.
  //
  // $rm_paths: space-separated paths (relative to dest) to delete after
  // extraction. Trailing positional args to fetch-cli, may be empty.
  n.rule("dep_fetch_prebuilt", {
    command: `${cfg.jsRuntime} ${fetchCli} prebuilt $name $url $dest $identity $pin $rm_paths`,
    description: "fetch $name (prebuilt)",
    stream,
    pool: "dep",
  });

  // DirectBuild host tool: compile+link in one clang invocation with NO
  // cfg target/arch flags — the tool runs on the build host. cc()/link()
  // would add --target which breaks cross-compiles. cfg.hostCc (not cfg.cc):
  // when cross-compiling for windows, cc is clang-cl and defaults to a
  // *-windows-msvc triple — host tools must stay plain clang.
  n.rule("dep_host_cc", {
    command: `${q(cfg.hostCc)} $flags -o $out $in`,
    description: "host-cc $out",
  });

  // DirectBuild codegen: runs a host tool built by this graph to produce a
  // header. cwd is the dep source dir so the tool sees its inputs; output
  // path is absolute.
  n.rule("dep_codegen", {
    command: "$tool $args",
    description: "codegen $name",
    cwd: "$cwd",
    stream,
  });

  // DirectBuild `gen` steps.
  const generator = { description: "gen $desc", cwd: "$cwd", stream };
  n.rule("dep_gen", { command: "$cmd", ...generator });
  n.rule("dep_gen_bun", {
    command: `${q(cfg.bun)} ${reportingReads(cfg, "bun")} $cmd`,
    reportsReads: true,
    ...generator,
  });

  // DirectBuild.forbidUndefined: llvm-nm over the dep's objects, listed in a
  // response file like the ar rule's (boringssl alone has ~330 of them).
  // The stamp is only written when nothing is referenced, and left
  // alone when it already exists.
  n.rule("dep_check_undefined", {
    command: `${cfg.jsRuntime} ${fetchCli} check-undefined $name $nm $out.rsp $out $symbols`,
    description: "check $name undefined symbols",
    responseFile: true,
  });

  // Provides.requireDefined. The stamp is only written when every symbol is
  // there, and left alone when it already exists.
  n.rule("dep_check_defined", {
    command: `${cfg.jsRuntime} ${fetchCli} check-defined $name $in $out $symbols`,
    description: "check $name was compiled as this build asks",
  });

  // Fetches share one network.
  n.pool("dep", 4);
}

// ───────────────────────────────────────────────────────────────────────────
// Resolution — emit edges, return absolute paths
// ───────────────────────────────────────────────────────────────────────────

/**
 * Path to a dep's source tree: its `--local-deps` checkout if redirected,
 * else vendor/<name>/. Cross-dep references (lsquic's -I into boringssl,
 * boringssl's nasm -I) go through here so they follow a redirect too. Does
 * NOT handle in-tree sources — use the per-dep `srcDir` computed in
 * resolveDep() for those.
 */
export function depSourceDir(cfg: Config, name: DepName): string {
  return cfg.localDeps[name] ?? resolve(cfg.vendorDir, name);
}

/**
 * Path to a dep's build output. Separate from source so multiple
 * profiles (debug/release) don't clash.
 */
export function depBuildDir(cfg: Config, name: DepName): string {
  return resolve(cfg.buildDir, "deps", name);
}

/**
 * The dep's source, with `--local-deps` applied: a dep named there is
 * redirected from its pinned github-archive tarball to the local checkout.
 * Only github-archive sources can be redirected.
 */
export function depSource(cfg: Config, dep: Dependency): Source {
  const source = dep.source(cfg);
  const localPath = cfg.localDeps[dep.name];
  if (localPath === undefined) return source;
  assert(
    source.kind === "github-archive",
    `--local-deps: ${dep.name} has a ${source.kind} source; only github-archive deps can be redirected`,
    dep.name === "WebKit" ? { hint: "Drop --webkit=prebuilt: a WebKit checkout is built with --webkit=local" } : {},
  );
  return {
    kind: "local",
    path: localPath,
    hint: `--local-deps points ${dep.name} at ${localPath} — clone ${source.repo} there`,
  };
}

/**
 * Resolve a dependency: emit edges for fetch → build,
 * return absolute paths for linking.
 *
 * If the dep is disabled (enabled() returns false), returns null. Caller
 * should skip.
 */
export function resolveDep(
  n: Graph,
  cfg: Config,
  dep: Dependency,
  resolved: ReadonlyMap<DepName, ResolvedDep>,
): ResolvedDep | null {
  if (dep.enabled && !dep.enabled(cfg)) {
    return null;
  }

  const source = depSource(cfg, dep);
  if (source.kind === "prebuilt" && source.contentsDecideGraph) n.followsFrom(prebuiltStamp(cfg, dep.name, source));
  const buildSpec = dep.build(cfg);
  const provides = dep.provides(cfg);

  // ─── Prebuilt: entire acquisition is download + extract. No build step. ───
  // Handled separately because there's no "source dir" in the usual sense —
  // the extracted tarball IS the output, and `provides.libs` are paths into
  // it directly. buildSpec is ignored (should be `{kind:"none"}` but we
  // don't enforce it — the dep definition knows what it's doing).
  if (source.kind === "prebuilt") {
    return emitPrebuilt(n, cfg, dep.name, source, provides);
  }
  assert(provides.files === undefined, `${dep.name}: Provides.files is for a prebuilt source`);

  // Source directory. For in-tree deps (sqlite), this points into the bun
  // repo instead of vendor/. Local deps can override via `path` to point
  // outside the worktree. Everything else is vendor/<name>/.
  const srcDir =
    source.kind === "in-tree"
      ? resolve(cfg.cwd, source.path)
      : source.kind === "local" && source.path
        ? source.path
        : depSourceDir(cfg, dep.name);

  // Resolve conditional patches. Same list for the whole configure run —
  // we don't want patches changing between emitFetch and the hash check.
  const patches = dep.patches ?? [];

  // DirectBuild sources are compiled in our graph, so they are declared
  // as implicit outputs of fetch: the graph then knows where they come from.
  // Include the codegen tool source and its input — both read at build time
  // from the fetched tree.
  const directSources: string[] = [];
  if (buildSpec.kind === "direct") {
    assert(
      source.kind !== "github-archive" || (buildSpec.groups === undefined && buildSpec.steps === undefined),
      `${dep.name}: groups/steps of a fetched dep are not declared as outputs of its fetch yet`,
    );
    for (const s of buildSpec.sources) {
      directSources.push(resolve(srcDir, typeof s === "string" ? s : s.path));
    }
    if (buildSpec.codegen !== undefined) {
      directSources.push(resolve(srcDir, buildSpec.codegen.tool));
      for (const a of buildSpec.codegen.args) {
        if (a !== "$out") directSources.push(resolve(srcDir, a));
      }
    }
  }

  // ─── Step 1: source acquisition ───
  // Emits an edge producing the "source is ready" stamp.
  // For github-archive: this runs fetchCli which downloads/extracts/patches.
  // For local/in-tree: source is already on disk.
  let sourceStamp: string | undefined;
  if (source.kind === "github-archive") {
    sourceStamp = emitFetch(n, cfg, dep.name, source, patches, directSources);
  } else {
    // Local/in-tree: no stamp. The sources are on disk before the build
    // starts, so the compiler depfiles see edits directly. (Stamping the
    // directory would rebuild the PCH whenever a top-level entry moved.)
    const modeName = source.kind === "in-tree" ? "in-tree" : "local";
    assert(existsSync(srcDir), `${modeName} dep "${dep.name}" source not found at ${srcDir}`, {
      hint:
        source.kind === "in-tree"
          ? `Expected source at ${source.path}/ — check deps/${dep.name}.ts`
          : (source.hint ?? `Clone the dep to vendor/${dep.name}/ manually`),
    });
  }

  // ─── Resolve fetchDeps → order-only inputs of this dep's compiles ───
  // Deps whose headers this one includes (lsquic → BoringSSL's
  // ssl.h): they must exist first; the depfiles track their content.
  const fetchDepStamps = (dep.fetchDeps ?? []).flatMap(d => {
    const r = resolved.get(d);
    assert(r, `${dep.name}: fetchDeps references '${d}' but it wasn't resolved first — fix allDeps ordering`);
    return r.outputs;
  });

  // ─── Step 2+3: build ───
  let libs: string[];
  let objects: string[] = [];
  let outputs: string[];
  let checks: string[] = [];
  let generatedHeaders: string[] = [];

  if (buildSpec.kind === "direct") {
    const result = emitDirect(n, cfg, dep.name, buildSpec, { srcDir, sourceStamp, fetchDepStamps });
    libs = result.libs;
    objects = result.objects;
    checks = result.checks;
    // outputs is the "downstream needs me built" signal — for direct deps
    // that's the generated headers + source stamp, NOT the .o files (those
    // are link inputs, not include-order dependencies).
    outputs = result.headerOutputs;
    generatedHeaders = buildSpec.consumerOutputs ?? [];
  } else {
    // No build step. The fetch stamp (if any) is the only output.
    libs = [];
    outputs = sourceStamp === undefined ? [] : [sourceStamp];
  }

  // ─── Resolve include paths ───
  // Includes are relative to the SOURCE dir (in-tree or vendor).
  //
  // Includes CAN be absolute — for deps whose headers land in the BUILD dir,
  // the `provides` function computes absolute paths itself using
  // `depBuildDir()`. Relative paths resolve against srcDir.
  const includes = provides.includes.map(inc => {
    if (isAbsolute(inc)) return inc;
    return inc === "." ? srcDir : resolve(srcDir, inc);
  });

  return {
    name: dep.name,
    libs,
    objects,
    includes,
    defines: provides.defines ?? [],
    outputs,
    generatedHeaders,
    checks,
  };
}

/**
 * Emit a fetch edge. Returns absolute path to the .ref stamp.
 *
 * The .ref stamp contains the "source identity": hash(commit + patch contents).
 * If the identity matches what's on disk, fetch is a no-op.
 * If it doesn't match, fetch blows away the source dir and re-extracts.
 */
function emitFetch(
  n: Graph,
  cfg: Config,
  name: DepName,
  source: Extract<Source, { kind: "github-archive" }>,
  patches: string[],
  compiledSources: string[],
): string {
  const srcDir = depSourceDir(cfg, name);
  const refStamp = resolve(srcDir, ".ref");
  const patchPaths = patches.map(p => resolve(cfg.cwd, p));

  invalidateStaleSource(n, refStamp, source.commit, patchPaths);

  n.build({
    outputs: [refStamp],
    // Source files our graph compiles. On a fresh checkout they are
    // missing, which an input may only be if an edge writes it.
    ...(compiledSources.length > 0 && { implicitOutputs: compiledSources }),
    rule: "dep_fetch",
    inputs: [],
    // fetch-cli.ts (which has fetchDep) + patch files. Not this file —
    // it's configure-time emission, not fetch logic.
    implicitInputs: [fetchCliPath, ...patchPaths],
    vars: {
      name,
      repo: source.repo,
      commit: source.commit,
      sha256: quote(source.sha256, cfg.host.os === "windows"),
      dest: srcDir,
      cache: resolve(cfg.cacheDir, "tarballs"),
      // Pass patches space-separated. Shell-safe because patch paths are
      // under our control (no spaces in repo paths per convention).
      patches: patchPaths.join(" "),
    },
  });

  // Phony convenience target: `--target=clone-<name>`
  n.phony(`clone-${name}`, [refStamp]);

  return refStamp;
}

function prebuiltStamp(cfg: Config, name: DepName, source: Extract<Source, { kind: "prebuilt" }>): string {
  return resolve(source.destDir ?? depSourceDir(cfg, name), ".identity");
}

/**
 * Emit a prebuilt fetch rule. Returns a complete ResolvedDep — no further
 * build steps needed, the tarball IS the output.
 *
 * `provides.libs`, `provides.files` and `provides.includes` are paths relative
 * to the extracted directory (`destDir` or the default `vendor/<name>/`).
 */
function emitPrebuilt(
  n: Graph,
  cfg: Config,
  name: DepName,
  source: Extract<Source, { kind: "prebuilt" }>,
  provides: Provides,
): ResolvedDep {
  // Dest dir: default to vendor/<name>/, but deps like WebKit override to
  // a shared cache location (WebKit's ~200MB, you don't want it per-buildDir).
  const destDir = source.destDir ?? depSourceDir(cfg, name);
  const stamp = prebuiltStamp(cfg, name, source);

  // Libs: prebuilt tarballs ship full filenames — `provides.libs` entries
  // are taken as-is relative to destDir.
  const libs = provides.libs.map(lib => resolve(destDir, lib));
  const files = (provides.files ?? []).map(f => resolve(destDir, f));
  const includes = provides.includes.map(inc => {
    if (isAbsolute(inc)) return inc;
    return inc === "." ? destDir : resolve(destDir, inc);
  });

  const pin = source.sha256 ?? source.sha256sums;

  // Outputs: stamp + all libs and files. Stamp is the explicit output; the
  // rest are implicit (so deleting them correctly retriggers fetch).
  n.build({
    outputs: [stamp],
    // .sha256: a checkout with no pin for this version can have filled the shared cache since.
    implicitOutputs: [...libs, ...files, ...(pin !== undefined ? [resolve(destDir, ".sha256")] : [])],
    rule: "dep_fetch_prebuilt",
    inputs: [],
    // Not download.ts: it has a lot of shared helpers — editing
    // those shouldn't re-download a multi-hundred-MB WebKit tarball.
    implicitInputs: [fetchCliPath, ...(source.sha256sums !== undefined ? [source.sha256sums] : [])],
    vars: {
      name,
      url: source.url,
      dest: destDir,
      identity: source.identity,
      pin: quote(pin ?? "-", cfg.host.os === "windows"),
      // Space-separated relative paths. No quoting needed — paths are
      // under our control (include/node/openssl etc.), no spaces.
      rm_paths: (source.rmAfterExtract ?? []).join(" "),
    },
  });
  // Downstream should depend on: libs if there are any (compile-link deps),
  // otherwise the stamp (header-only deps like nodejs-headers — downstream
  // just needs the files to EXIST, stamp proves extraction happened).
  const outputs = libs.length > 0 ? libs : [stamp];
  n.phony(name, outputs);

  const checks: string[] = [];
  if (provides.requireDefined !== undefined) {
    const { lib, symbols } = provides.requireDefined;
    assert(provides.libs.includes(lib), `${name}: requireDefined.lib ${lib} is not one of its libs`);
    assert(symbols.length > 0, `${name}: requireDefined.symbols is empty`);
    checks.push(resolve(depBuildDir(cfg, name), ".defined-symbols-checked"));
    n.build({
      outputs: checks,
      rule: "dep_check_defined",
      inputs: [resolve(destDir, lib)],
      implicitInputs: [fetchCliPath],
      vars: { name, symbols: symbols.join(",") },
    });
  }

  return {
    name,
    libs,
    objects: [],
    checks,
    generatedHeaders: [],
    includes,
    defines: provides.defines ?? [],
    outputs,
  };
}

// ---------------------------------------------------------------------------
// Direct — compile sources inline into our graph
// ---------------------------------------------------------------------------

interface EmitDirectInput {
  srcDir: string;
  /** Fetch `.ref` stamp; undefined for local/in-tree sources (already on disk). */
  sourceStamp: string | undefined;
  fetchDepStamps: string[];
}

/**
 * bun's PIC policy for a dep's objects, the same its own get in flags.ts.
 * pic → -fPIC, and Android always (PIE-only platform); hardened → the -fPIE of
 * `hardeningFlags` stands; otherwise on unix undo
 * the building clang's PIC/PIE default to match the non-PIE final binary. Not
 * only apple-clang has one: distro clangs (Arch, Fedora, Alpine, Homebrew)
 * default to PIE, which made every dep PIC when built there (.data.rel.ro
 * 541 KB instead of 109 KB, 4-7% more pages touched at startup) while CI's
 * apt.llvm.org clang did not.
 */
function picFlags(cfg: Config, pic: boolean | undefined): string[] {
  if (pic || cfg.abi === "android") return cfg.windows ? [] : ["-fPIC"];
  if (cfg.hardened) return [];
  return cfg.unix ? ["-fno-pic", "-fno-pie"] : [];
}

/**
 * The complete compile flags for a source group's C and C++ TUs: the dep
 * globals (computeDepFlags), bun's PIC policy, then the group's includes and
 * flags. Also what an edge outside the dep uses to compile against a dep the
 * way the dep compiles itself (bun.ts's jsc shell).
 */
export function groupCompileFlags(
  cfg: Config,
  srcDir: string,
  g: Pick<SourceGroup, "includes" | "cflags" | "cxxflags">,
): { c: string[]; cxx: string[] } {
  const depFlags = computeDepFlags(cfg);
  const common = [
    ...picFlags(cfg, false),
    ...(g.includes ?? []).map(i => `-I${quote(resolve(srcDir, i), cfg.host.os === "windows")}`),
    ...(g.cflags ?? []),
  ];
  return { c: [...depFlags.cflags, ...common], cxx: [...depFlags.cxxflags, ...common, ...(g.cxxflags ?? [])] };
}

/**
 * Compile a dep's sources directly — no cmake/cargo sub-process.
 *
 * Each source becomes a `cc`/`cxx`/`nasm` edge with the dep globals
 * (computeDepFlags) underneath the dep's own flags, so ASAN/opt/target stay
 * consistent with the rest of the build. Objects land under obj/vendor/<name>/
 * (via objectPath) and go onto bun's link line. `groups` are further flag
 * sets; `steps` add generators and target executables, and everything is
 * ordered by the paths the steps and groups name.
 *
 * If spec.codegen is set, first compile+link the tool WITHOUT sanitizers,
 * run it to produce the header, and make all library objects depend on it.
 * The no-sanitize policy is the point of DirectBuild existing: host tools
 * are disposable and inherit compiler-rt/OS incompatibilities for no gain.
 */
function emitDirect(
  n: Graph,
  cfg: Config,
  name: DepName,
  spec: DirectBuild,
  input: EmitDirectInput,
): { libs: string[]; objects: string[]; headerOutputs: string[]; checks: string[] } {
  const { srcDir, sourceStamp, fetchDepStamps } = input;
  const buildDir = depBuildDir(cfg, name);
  const hostWin = cfg.host.os === "windows";
  const q = (p: string) => quote(p, hostWin);

  // Library flags: globals (includes ASAN when cfg.asan) + dep's own includes
  // and defines. `lang` picks the flag set; the compile function is chosen
  // per-file by extension below.
  const depFlags = computeDepFlags(cfg);
  const isCxx = spec.lang === "cxx";
  const baseFlags = isCxx ? depFlags.cxxflags : depFlags.cflags;

  const incFlags = (spec.includes ?? []).map(i => `-I${q(resolve(srcDir, i))}`);
  const defFlags = Object.entries(spec.defines ?? {}).map(([k, v]) => defineFlag(k, v));
  const libFlags = [...baseFlags, ...picFlags(cfg, spec.pic), ...incFlags, ...defFlags, ...(spec.cflags ?? [])];

  // Sources must exist before compile attempts. sourceStamp (or the fetch
  // .ref) is order-only: we don't want every .o recompiling when the stamp
  // mtime bumps but the .c files are unchanged — the depfile knows better.
  const orderOnly = [...(sourceStamp === undefined ? [] : [sourceStamp]), ...fetchDepStamps];

  // ─── Generated headers (optional) ───
  // Written at configure time via writeIfChanged (mtime only moves when
  // contents change).
  const headers = Object.entries(spec.headers ?? {});
  const needsBuildDirInc = headers.length > 0 || spec.codegen !== undefined;
  for (const [h, body] of headers) {
    n.file(resolve(buildDir, h), body === "" ? "/* stub — generated at configure */\n" : body);
  }
  for (const path of spec.stale ?? []) n.remove(path);

  // ─── Codegen (optional) ───
  let generatedHeader: string | undefined;
  if (spec.codegen !== undefined) {
    const cg = spec.codegen;
    const toolSrc = resolve(srcDir, cg.tool);
    // Host exe suffix: clang on Windows auto-appends .exe to `-o foo`, so
    // the output name must match or the edge is permanently dirty.
    const toolOut = resolve(buildDir, `codegen-tool${cfg.host.exeSuffix}`);

    // Host tool: runs at build time to generate headers, so it must target
    // the BUILD host, not the bun target. cc()/link() add cfg's target/arch
    // flags which break cross-compiles (musl CI: "file format not
    // recognized"). Emit a bare clang invocation instead — no opt, no
    // target triple, just the tool defines and -w. Compile+link in one go
    // so host-arch objects never land in obj/ (which would dirty ccache
    // for the target build).
    const toolDefs = Object.entries(cg.toolDefines ?? {}).map(([k, v]) => defineFlag(k, v));
    n.build({
      outputs: [toolOut],
      rule: "dep_host_cc",
      inputs: [toolSrc],
      implicitInputs: [toolIdentityFile(cfg, "hostCc")],
      orderOnlyInputs: orderOnly,
      vars: { flags: ["-w", ...toolDefs].join(" ") },
    });
    const toolExe = toolOut;

    // Run tool. "$out" in args expands to the generated header's absolute
    // path; other args resolve against srcDir. Tool runs with srcDir as
    // cwd so relative input paths it opens internally Just Work.
    generatedHeader = resolve(buildDir, cg.output);
    const argv = cg.args.map(a => (a === "$out" ? generatedHeader! : resolve(srcDir, a)));

    n.build({
      outputs: [generatedHeader],
      rule: "dep_codegen",
      inputs: [toolExe],
      implicitInputs: argv.filter(a => a !== generatedHeader),
      vars: {
        name,
        cwd: srcDir,
        tool: q(toolExe),
        args: quoteArgs(argv, hostWin),
      },
    });
  }

  // ─── Compile + archive ───
  // The codegen header is an implicit input to every .o — library sources
  // include it. buildDir goes on -I so #include "foo.h" finds literal and
  // codegen headers alike.
  const implicit = generatedHeader === undefined ? [] : [generatedHeader];
  const genInc = needsBuildDirInc ? [`-I${q(buildDir)}`] : [];

  const objects = spec.sources.map(s => {
    const path = typeof s === "string" ? s : s.path;
    const extra = typeof s === "string" ? [] : (s.cflags ?? []);
    const abs = resolve(srcDir, path);
    // .asm → nasm() (NASM syntax, x64). .c/.S → cc() (clang's
    // integrated assembler handles .S), prepending `-x c++` when lang:"cxx"
    // forces a C source through the C++ frontend. Everything
    // else (.cc/.cpp/.cxx) → cxx().
    if (path.endsWith(".asm")) {
      return nasm(n, cfg, abs, { flags: [...(spec.nasmflags ?? []), ...extra], orderOnlyInputs: orderOnly });
    }
    const isC = path.endsWith(".c");
    const isAsm = path.endsWith(".S");
    const opts = {
      flags: [
        ...(isC && isCxx ? ["-x", "c++"] : []),
        ...libFlags,
        ...(isAsm || (isC && !isCxx) ? [] : (spec.cxxflags ?? [])),
        ...genInc,
        ...extra,
      ],
      orderOnlyInputs: orderOnly,
      implicitInputs: implicit,
    };
    return isC || isAsm ? cc(n, cfg, abs, opts) : cxx(n, cfg, abs, opts);
  });

  const checks =
    spec.forbidUndefined === undefined
      ? []
      : emitForbidUndefined(n, cfg, name, spec.forbidUndefined, objects, buildDir);

  // ─── Generators ───
  const steps = spec.steps ?? [];
  for (const step of steps) {
    if (step.kind === "exe") continue;
    const byBun = step.cmd[0] === cfg.bun && step.inputsAreComplete !== true;
    n.build({
      outputs: step.outputs,
      ...(step.implicitOutputs !== undefined && { implicitOutputs: step.implicitOutputs }),
      rule: byBun ? "dep_gen_bun" : "dep_gen",
      inputs: step.inputs,
      orderOnlyInputs: orderOnly,
      ...(step.env !== undefined && { env: step.env }),
      stdoutIsOutput: step.stdout === true,
      vars: { name, cwd: step.cwd, desc: step.desc, cmd: quoteArgs(step.cmd.slice(Number(byBun)), hostWin) },
    });
  }

  // ─── Source groups ───
  const objectsByGroup = new Map<string, string[]>();
  for (const g of spec.groups ?? []) {
    assert(!objectsByGroup.has(g.name), `${name}: duplicate source group '${g.name}'`);
    const flags = groupCompileFlags(cfg, srcDir, g);
    // One phony stands for the list, so each object names a single order-only
    // input (JSC's TUs wait on ~150 generated headers).
    const groupReady = resolve(buildDir, `.${g.name}-ready`);
    n.phony(groupReady, [...orderOnly, ...(g.orderOnly ?? [])]);
    const groupPch =
      g.pch === undefined
        ? undefined
        : pch(n, cfg, resolve(srcDir, g.pch), { flags: flags.cxx, orderOnlyInputs: [groupReady] });
    const pchByHeader = new Map<string, PrecompiledHeader>();
    if (g.pch !== undefined && groupPch !== undefined) pchByHeader.set(g.pch, groupPch);
    for (const { header, base } of g.chainedPch ?? []) {
      const basePch = base === undefined ? undefined : pchByHeader.get(base);
      assert(
        base === undefined || basePch !== undefined,
        `${name}: ${header} builds on ${base}, which ${g.name} has not precompiled before it`,
      );
      pchByHeader.set(
        header,
        pch(n, cfg, resolve(srcDir, header), {
          flags: flags.cxx,
          orderOnlyInputs: [groupReady],
          ...(basePch !== undefined && { base: basePch }),
        }),
      );
    }

    const groupObjects = g.sources.map(s => {
      const src = typeof s === "string" ? { path: s } : s;
      const abs = resolve(srcDir, src.path);
      const extra = src.cflags ?? [];
      const opts = { orderOnlyInputs: [groupReady], implicitInputs: src.implicitInputs ?? [] };
      if (abs.endsWith(".c")) {
        const asCxx = src.lang === "cxx";
        return cc(n, cfg, abs, {
          ...opts,
          flags: asCxx ? ["-x", "c++", ...flags.cxx, ...extra] : [...flags.c, ...extra],
        });
      }
      for (const file of src.bundled ?? []) {
        n.addCompileCommand({
          directory: cfg.buildDir,
          file,
          arguments: [cfg.cxx, ...flags.cxx, ...extra, "-c", file],
        });
      }
      const sourcePch = src.noPch ? undefined : src.pch === undefined ? groupPch : pchByHeader.get(src.pch);
      assert(
        src.pch === undefined || sourcePch !== undefined,
        `${name}: ${src.path} names a PCH ${g.name} does not have`,
      );
      return cxx(n, cfg, abs, {
        ...opts,
        flags: [...flags.cxx, ...extra],
        ...(sourcePch !== undefined && {
          pch: sourcePch.pch,
          pchHeader: sourcePch.wrapperHeader,
          pchBases: sourcePch.bases,
        }),
      });
    });
    objectsByGroup.set(g.name, groupObjects);
    if (g.link !== false) objects.push(...groupObjects);
    n.phony(g.name, groupObjects);
  }

  // ─── Target executables ───
  for (const step of steps) {
    if (step.kind !== "exe") continue;
    const exeObjects = step.objectsFrom.flatMap(g => {
      const o = objectsByGroup.get(g);
      assert(o !== undefined, `${name}: exe ${step.output} names unknown source group '${g}'`);
      return o;
    });
    const exe = link(n, cfg, step.output, exeObjects, {
      libs: [],
      flags: exeStepLinkFlags(cfg),
      implicitInputs: machoPostlinkImplicitInputs(cfg),
    });
    n.phony(basename(step.output), [exe]);
  }

  // Default: hand the objects straight to bun's link line — no intermediate
  // archive. With cfg.archiveDeps the old per-dep .a is produced instead
  // (useful for bisecting duplicate-symbol issues, since a .a only
  // contributes members the linker actually pulls).
  // What downstream waits on for the headers: the generated one and the fetch stamp, not the .o files.
  const headerOutputs = sourceStamp === undefined ? implicit : [...implicit, sourceStamp];
  if (cfg.archiveDeps) {
    const lib = ar(n, cfg, join("deps", name, `${cfg.libPrefix}${name}${cfg.libSuffix}`), objects, checks);
    n.phony(name, [lib]);
    return { libs: [lib, ...(spec.libs ?? [])], objects: [], headerOutputs: [lib, ...headerOutputs], checks };
  }
  n.phony(name, [...objects, ...checks]);
  return { libs: spec.libs ?? [], objects, headerOutputs, checks };
}

/**
 * The `forbidUndefined` edge: the objects go in, the stamp comes out. Returns
 * the stamp, or nothing when llvm-nm is unavailable.
 */
function emitForbidUndefined(
  n: Graph,
  cfg: Config,
  name: DepName,
  symbols: readonly string[],
  objects: string[],
  buildDir: string,
): string[] {
  assert(symbols.length > 0, `${name}: forbidUndefined is empty`);
  if (cfg.nm === undefined) return [];

  const stamp = resolve(buildDir, ".undefined-symbols-checked");
  n.build({
    outputs: [stamp],
    rule: "dep_check_undefined",
    inputs: objects,
    implicitInputs: [fetchCliPath],
    vars: { name, nm: quote(cfg.nm, cfg.host.os === "windows"), symbols: symbols.join(",") },
  });
  return [stamp];
}

/**
 * Format a -D flag. String values become shell-escaped C string literals
 * (-DNAME=\"val\" → compiler sees "val"); numbers/true pass through bare.
 */
function defineFlag(name: string, value: string | number | true): string {
  if (value === true) return `-D${name}`;
  if (typeof value === "number") return `-D${name}=${value}`;
  return `-D${name}=\\"${value}\\"`;
}

/** An `exe` step's output is read, not run, so it does without the runtimes that a cross toolchain lacks. */
function exeStepLinkFlags(cfg: Config): string[] {
  const cross = cfg.os !== cfg.host.os;
  if (cross && cfg.darwin && cfg.asan) {
    return [...computeTargetLinkFlags({ ...cfg, asan: false }), "-Wl,-undefined,dynamic_lookup"];
  }
  // xwin does not fetch the static debug CRT for ARM64.
  if (cross && cfg.windows && cfg.arm64 && cfg.debug) {
    return [...computeTargetLinkFlags(cfg), "/NODEFAULTLIB", "/ENTRY:main", "/SUBSYSTEM:CONSOLE", "/FORCE:UNRESOLVED"];
  }
  return computeTargetLinkFlags(cfg);
}
