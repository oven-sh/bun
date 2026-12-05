/**
 * Toolchain discovery.
 *
 * Finds compilers/tools in PATH + known platform-specific locations.
 * Version-checks when a constraint is given. Throws BuildError with a helpful
 * hint when a required tool is missing.
 */

import { execSync, spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { pins } from "./ci-images/spec.ts";
import type { Arch, Config, OS, Toolchain } from "./config.ts";
import { BuildError } from "./error.ts";
import { writeIfChanged } from "./fs.ts";

// ───────────────────────────────────────────────────────────────────────────
// Version range checking
// ───────────────────────────────────────────────────────────────────────────

/**
 * Parse a version like "23.1.1" out of arbitrary text (tool --version output).
 * Returns the first X.Y.Z found, or undefined.
 */
function parseVersion(text: string): string | undefined {
  const m = text.match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : undefined;
}

/**
 * Compare two X.Y.Z version strings. Returns -1, 0, 1.
 */
function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const ai = pa[i] ?? 0;
    const bi = pb[i] ?? 0;
    if (ai !== bi) return ai < bi ? -1 : 1;
  }
  return 0;
}

/**
 * Check if a version satisfies a range string.
 *
 * Range syntax: `>=X.Y.Z <A.B.C` (space-separated constraints, all must pass).
 * Single version without operator = exact match.
 * Empty/undefined range = always satisfied.
 */
export function satisfiesRange(version: string, range: string | undefined): boolean {
  if (range === undefined || range === "" || range === "ignore") return true;
  const v = parseVersion(version);
  if (v === undefined) return false;

  for (const part of range.split(/\s+/)) {
    if (part === "") continue;
    const m = part.match(/^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/);
    if (!m) return false; // malformed range
    const op = m[1] ?? "=";
    const target = m[2];
    if (target === undefined) return false;
    const cmp = compareVersions(v, target);
    const ok =
      op === ">="
        ? cmp >= 0
        : op === ">"
          ? cmp > 0
          : op === "<="
            ? cmp <= 0
            : op === "<"
              ? cmp < 0
              : /* "=" */ cmp === 0;
    if (!ok) return false;
  }
  return true;
}

// ───────────────────────────────────────────────────────────────────────────
// Tool discovery
// ───────────────────────────────────────────────────────────────────────────

export interface ToolSpec {
  /** Names to try, in order. On Windows `windowsExt` is appended automatically. */
  names: string[];
  /** The file extension on Windows. Default `.exe`. npm is `npm.cmd`. */
  windowsExt?: string;
  /** Extra search paths beyond $PATH. Tried FIRST (more specific). */
  paths?: string[];
  /** Search only `paths`, never $PATH. */
  pathsOnly?: boolean;
  /** Version constraint, e.g. `">=23.1.0 <24.0.0"`. */
  version?: string;
  /** If true, throws BuildError when not found. */
  required: boolean;
  /** Extra hint text for the error message. */
  hint?: string;
}

export interface FoundTool {
  path: string;
  /** Parsed X.Y.Z, if `spec.version` was set and the check ran. */
  version?: string;
}

/**
 * Rejection log for a single tool search — used in error messages.
 */
interface Rejection {
  path: string;
  reason: string;
}

/**
 * Find the bun executable for codegen (`bun install`, `bun build`, scripts
 * using Bun APIs). Must be the actual bun binary — NOT process.execPath,
 * since configure may run under node.
 *
 * Search order: ~/.bun/bin (curl-install location), then PATH, then
 * process.execPath only if it's actually bun. CI agents pin an old system
 * bun but codegen scripts need newer CLI flags, so the user install goes
 * first.
 */
export function findBun(os: OS): string {
  const exe = os === "windows" ? "bun.exe" : "bun";
  const userBun = join(homedir(), ".bun", "bin", exe);
  if (isExecutable(userBun)) return userBun;

  // Running under bun at a non-standard path — use that.
  if (process.versions.bun !== undefined) return process.execPath;

  return findTool({
    names: ["bun"],
    required: true,
    hint: "Codegen requires bun (for `bun install`, `bun build`, and scripts using Bun APIs). Install: curl -fsSL https://bun.sh/install | bash",
  })!.path;
}

/**
 * On a CI machine the tools come from its image, and the image installs what
 * ci-images/spec.ts pins. A tool that reports another version means the
 * machine is not the image the spec describes. Elsewhere clang only has to be
 * of the pin's release series (findLlvmTool).
 */
export function checkImageTools(toolchain: { bun: string; cmake: string; clangVersion: string | undefined }): void {
  const tools: [name: string, expected: string, actual: { version: string } | { reason: string }][] = [
    ["bun", pins.bun.version, getToolVersion(toolchain.bun, "--version")],
    // CI runs the build with the image's node.
    ["node", pins.nodejs.version, { version: process.versions.node }],
  ];
  // The Windows images have the cmake of Scoop's bucket.
  if (process.platform !== "win32") {
    tools.push(["cmake", pins.cmake.version, getToolVersion(toolchain.cmake, "--version")]);
  }
  // An explicit LLVM directory is its own pin (see toolchainOverride).
  if (toolchainOverride.llvm === undefined) {
    const version = toolchain.clangVersion;
    tools.push(["clang", pins.llvm.version, version === undefined ? { reason: "of no known version" } : { version }]);
  }
  for (const [name, expected, actual] of tools) {
    if (!("version" in actual) || actual.version !== expected) {
      throw new BuildError(
        `${name} is ${"version" in actual ? actual.version : actual.reason}, and scripts/build/ci-images/spec.ts pins ${expected}`,
        { hint: "This machine was not started from the image the spec describes." },
      );
    }
  }
}

/** Find npm for `--package-manager=npm`. npm ships with Node.js. */
export function findNpm(): string {
  return findTool({
    names: ["npm"],
    windowsExt: ".cmd",
    required: true,
    hint: "--package-manager=npm installs with npm. Install Node.js, which includes npm.",
  })!.path;
}

/**
 * Check if a file exists and is executable.
 */
function isExecutable(p: string): boolean {
  try {
    // Must check isFile(): X_OK on a directory means "traversable", not
    // "runnable". Without this, a `cmake/` dir in a PATH entry would shadow
    // the real cmake binary.
    if (!statSync(p).isFile()) return false;
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Get the version of a tool. Returns the parsed X.Y.Z, or a diagnostic
 * string describing why parsing failed (starts with a digit → version,
 * otherwise → failure reason for the rejection log).
 */
function getToolVersion(exe: string, versionArg: string): { version: string } | { reason: string } {
  const result = askVersion(exe, versionArg);
  if ("reason" in result) return result;
  // Some tools print their version to stderr instead of stdout. Check both.
  const version = parseVersion(result.stdout) ?? parseVersion(result.stderr);
  if (version !== undefined) return { version };
  // Parse failed — include what we saw (truncated) so the error is
  // actionable instead of just "could not parse".
  const output = (result.stdout + result.stderr).trim().slice(0, 200);
  if (result.status !== 0) {
    return { reason: `exited ${result.status}: ${output || "(no output)"}` };
  }
  return { reason: `no X.Y.Z in output: ${output || "(empty)"}` };
}

function askVersion(
  exe: string,
  versionArg: string,
): { stdout: string; stderr: string; status: number | null } | { reason: string } {
  // stdio ignore on stdin: on Windows CI the parent's stdin can be a
  // handle that blocks the child's CRT init. --version never reads stdin.
  // 30s timeout: cold start of a large binary (clang is 100+ MB) through
  // Defender scan-on-access can legitimately exceed 5s on a busy CI box.
  const result = spawnSync(exe, [versionArg], {
    encoding: "utf8",
    timeout: 30_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    return { reason: `spawn failed: ${result.error.message}` };
  }
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "", status: result.status };
}

/** The tools whose output stays in the build directory from one build to the next. */
export type IdentifiedTool = "cc" | "cxx" | "hostCc" | "nasm" | "ld";

/**
 * `<buildDir>/toolchain-identity/<tool>.txt`: which compiler, assembler or
 * linker this build directory's artifacts come from, as the tool reports
 * itself. An edge names the file of each tool it runs as an input, so
 * replacing a tool rebuilds what that tool produced and nothing else. The Rust
 * units get the same from the rustc version and commit in their hash.
 *
 * ninja cannot see a replaced tool on its own. A command line names the tool
 * by path, and an upgrade behind a stable path (a package manager's `current`
 * link, a Homebrew `opt/` symlink, /usr/bin) leaves the path, and so the
 * command, unchanged. Naming the binary as an input does not help either: a
 * freshly installed binary keeps its packaged mtime, which is usually older
 * than the objects it should invalidate. The build directory then holds
 * objects from two compilers, and with LTO their bitcode meets in one link —
 * LLVM 21's next to LLVM 23's failed with `undefined symbol: hwy::Abort`.
 *
 * The archiver and the resource compiler have no file: llvm-lib and llvm-rc
 * do not report a version, and what they write does not depend on one.
 */
export function toolIdentityFile(cfg: Config, tool: IdentifiedTool): string {
  return resolve(cfg.buildDir, "toolchain-identity", `${tool}.txt`);
}

/** Called by configure, before ninja runs. An unchanged tool keeps its file's mtime and rebuilds nothing. */
export function writeToolIdentities(cfg: Config): void {
  const tools: IdentifiedTool[] = ["cc", "cxx", "hostCc", "nasm", "ld"];
  for (const tool of tools) {
    const path = cfg[tool];
    // Absent on this platform: no nasm, and `ld` is "" on macOS, where clang finds the linker itself.
    if (path === undefined || path === "") continue;
    writeIfChanged(toolIdentityFile(cfg, tool), toolIdentity(path) + "\n");
  }
}

/**
 * What a tool says it is: the line of its `--version` output that carries the version. For an llvm.org build
 * that is `clang version 23.1.1 (https://github.com/llvm/llvm-project <commit>)` — the release and the exact
 * commit, the same on every machine. (The lines after it name the install directory.)
 */
export function toolIdentity(exe: string): string {
  const result = askVersion(exe, "--version");
  const line =
    "reason" in result
      ? undefined
      : `${result.stdout}\n${result.stderr}`
          .split("\n")
          .map(l => l.trim())
          .find(l => /\d+\.\d+/.test(l));
  if (line === undefined) {
    throw new BuildError(`Cannot tell which ${exe} this is`, {
      hint: `\`${exe} --version\` ${"reason" in result ? result.reason : "printed no version"}`,
    });
  }
  return line;
}

/**
 * Ask clang what arch it targets by default. Parses `Target:` from
 * `--version` output. Returns undefined if unparseable.
 *
 * CMake does this during compiler detection (project()) to set
 * CMAKE_SYSTEM_PROCESSOR — that's how the old cmake build knew arm64
 * even when cmake.exe itself was x64. process.arch reflects the running
 * process (may be emulated); the compiler's target is what we actually
 * build for.
 */
export function clangTargetArch(clang: string): Arch | undefined {
  const result = spawnSync(clang, ["--version"], {
    encoding: "utf8",
    timeout: 30_000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error || result.status !== 0) return undefined;
  const m = (result.stdout ?? "").match(/^Target:\s*(\S+)/m);
  if (!m) return undefined;
  const triple = m[1]!;
  // aarch64-pc-windows-msvc, arm64-apple-darwin, x86_64-unknown-linux-gnu, ...
  if (/^(aarch64|arm64)/.test(triple)) return "aarch64";
  if (/^(x86_64|x64|amd64)/i.test(triple)) return "x64";
  return undefined;
}

/**
 * Find a tool. Searches provided paths first, then $PATH.
 * Returns the absolute path or undefined (if not required).
 */
export function findTool(spec: ToolSpec): FoundTool | undefined {
  const exeSuffix = process.platform === "win32" ? (spec.windowsExt ?? ".exe") : "";
  const searchPaths = spec.pathsOnly
    ? [...(spec.paths ?? [])]
    : [...(spec.paths ?? []), ...(process.env.PATH ?? "").split(delimiter).filter(p => p.length > 0)];
  const versionArg = "--version";
  const rejections: Rejection[] = [];

  for (const name of spec.names) {
    const candidate = name.endsWith(exeSuffix) ? name : name + exeSuffix;
    for (const dir of searchPaths) {
      const full = join(dir, candidate);
      if (!isExecutable(full)) continue;

      if (spec.version !== undefined) {
        const v = getToolVersion(full, versionArg);
        if ("reason" in v) {
          rejections.push({ path: full, reason: v.reason });
          continue;
        }
        if (!satisfiesRange(v.version, spec.version)) {
          rejections.push({ path: full, reason: `version ${v.version} does not satisfy ${spec.version}` });
          continue;
        }
        return { path: full, version: v.version };
      }
      return { path: full };
    }
  }

  if (spec.required) {
    const primaryName = spec.names[0] ?? "<unknown>";
    let msg = `Could not find ${primaryName}`;
    if (spec.version !== undefined) msg += ` (version ${spec.version})`;

    let hint = spec.hint ?? "";
    if (rejections.length > 0) {
      hint += (hint ? "\n" : "") + "Found but rejected:\n" + rejections.map(r => `  ${r.path}: ${r.reason}`).join("\n");
    }
    if (rejections.length === 0 && searchPaths.length > 0) {
      hint +=
        (hint ? "\n" : "") + `Searched: ${searchPaths.slice(0, 5).join(", ")}${searchPaths.length > 5 ? ", ..." : ""}`;
    }

    throw new BuildError(msg, hint ? { hint } : {});
  }
  return undefined;
}

// ───────────────────────────────────────────────────────────────────────────
// LLVM-specific discovery
// ───────────────────────────────────────────────────────────────────────────

/**
 * LLVM version constraint: the release CI's images install. Any version in
 * the same major.minor range is accepted: a package manager can often only be
 * asked for a major (apt.llvm.org serves snapshots of the release branch).
 */
export const LLVM_VERSION = pins.llvm.version;
const [LLVM_MAJOR, LLVM_MINOR] = LLVM_VERSION.split(".");
const LLVM_VERSION_RANGE = `>=${LLVM_MAJOR}.${LLVM_MINOR}.0 <${LLVM_MAJOR}.${LLVM_MINOR}.99`;

/**
 * Explicit toolchain directories, for building Bun with a self-built LLVM /
 * Rust (the oven-sh/rust toolchain build trains its PGO profiles this way).
 * When set they are the ONLY place the corresponding tools are taken from,
 * and the LLVM version pin above is not enforced — the directory is the pin.
 *
 *   BUN_TOOLCHAIN_LLVM   dir containing bin/clang, bin/ld.lld, bin/llvm-ar, …
 *   BUN_TOOLCHAIN_RUST   rustc sysroot dir containing bin/rustc (and bin/cargo)
 *   BUN_TOOLCHAIN_CARGO  cargo binary, if not <BUN_TOOLCHAIN_RUST>/bin/cargo
 */
export const toolchainOverride = {
  llvm: process.env.BUN_TOOLCHAIN_LLVM,
  rust: process.env.BUN_TOOLCHAIN_RUST,
  cargo: process.env.BUN_TOOLCHAIN_CARGO,
};

/**
 * Known LLVM install locations per platform. Call ONCE from
 * resolveLlvmToolchain — it contains a spawn on macOS (brew --prefix as
 * fallback) which takes ~100ms, so calling it per-tool would dominate
 * configure time.
 */
function llvmSearchPaths(os: OS, arch: Arch): string[] {
  if (toolchainOverride.llvm !== undefined) return [join(toolchainOverride.llvm, "bin")];
  const paths: string[] = [];

  if (os === "darwin") {
    // Try the arch-default prefix first (correct for standard homebrew
    // installs — /opt/homebrew on Apple Silicon, /usr/local on Intel).
    // Only spawn `brew --prefix` as a last resort for custom installs —
    // brew's startup is slow and this runs on every configure.
    const defaultPrefix = arch === "aarch64" ? "/opt/homebrew" : "/usr/local";
    let brewPrefix: string;
    if (isExecutable(`${defaultPrefix}/bin/brew`)) {
      brewPrefix = defaultPrefix;
    } else {
      try {
        brewPrefix = execSync("brew --prefix", { encoding: "utf8", timeout: 3000 }).trim();
      } catch {
        brewPrefix = defaultPrefix;
      }
    }
    paths.push(`${brewPrefix}/opt/llvm@${LLVM_MAJOR}/bin`);
    paths.push(`${brewPrefix}/opt/llvm/bin`);
  }

  if (os === "windows") {
    // Prefer standalone LLVM over VS-bundled
    paths.push("C:\\Program Files\\LLVM\\bin");
  }

  if (os === "linux" || os === "darwin") {
    paths.push("/usr/lib/llvm/bin");
    // Debian/Ubuntu-style suffixed paths
    paths.push(`/usr/lib/llvm-${LLVM_MAJOR}.${LLVM_MINOR}.0/bin`);
    paths.push(`/usr/lib/llvm-${LLVM_MAJOR}.${LLVM_MINOR}/bin`);
    paths.push(`/usr/lib/llvm-${LLVM_MAJOR}/bin`);
    paths.push(`/usr/lib/llvm${LLVM_MAJOR}/bin`);
  }

  return paths;
}

/**
 * Version-suffixed command names (e.g. clang-23, clang-23.1).
 * Unix distros often only ship these suffixed versions.
 */
function llvmNameVariants(name: string): string[] {
  return [
    name,
    `${name}-${LLVM_MAJOR}.${LLVM_MINOR}.0`,
    `${name}-${LLVM_MAJOR}.${LLVM_MINOR}`,
    `${name}-${LLVM_MAJOR}`,
  ];
}

function llvmInstallHint(os: OS): string {
  if (os === "darwin") return `Install with: brew install llvm@${LLVM_MAJOR}`;
  if (os === "linux")
    return `Install with: apt install clang-${LLVM_MAJOR} lld-${LLVM_MAJOR}  (or equivalent for your distro)`;
  if (os === "windows") return `Install LLVM ${LLVM_VERSION} from https://github.com/llvm/llvm-project/releases`;
  return "";
}

/**
 * Find an LLVM tool with version checking. `paths` computed once by the
 * caller (contains a slow brew spawn on macOS).
 */
function findLlvmTool(
  baseName: string,
  paths: string[],
  os: OS,
  opts: { checkVersion: boolean; required: boolean },
): FoundTool | undefined {
  const spec: ToolSpec = {
    names: llvmNameVariants(baseName),
    paths,
    required: opts.required,
    hint: llvmInstallHint(os),
  };
  if (opts.checkVersion) spec.version = toolchainOverride.llvm !== undefined ? "ignore" : LLVM_VERSION_RANGE;
  if (toolchainOverride.llvm !== undefined) spec.pathsOnly = true;
  return findTool(spec);
}

// ───────────────────────────────────────────────────────────────────────────
// Full toolchain resolution
// ───────────────────────────────────────────────────────────────────────────

/**
 * Resolve the entire toolchain for a target.
 *
 * Call this once at configure time. All tool paths are absolute.
 * Throws BuildError if any required tool is missing.
 *
 * `os`/`arch` are the HOST (where to search, executable suffixes, install
 * hints). `targetOs` is what we're building FOR — it decides which tool
 * *family* is needed: a windows target wants the MSVC-style drivers
 * (clang-cl, llvm-lib, lld-link, llvm-rc) even when the host is linux/macOS,
 * since those all ship in every LLVM distribution and are inherently
 * cross-capable. Defaults to the host (native build).
 *
 * zig/bun/esbuild are resolved separately (they come from cache/, not PATH)
 * so pass them in as placeholders for now; they'll be filled by downloaders.
 */
export function resolveLlvmToolchain(
  os: OS,
  arch: Arch,
  targetOs: OS = os,
): Pick<
  Toolchain,
  | "cc"
  | "cxx"
  | "hostCc"
  | "hostCxx"
  | "ar"
  | "ld"
  | "ld64Lld"
  | "rustLlvmVersion"
  | "rustSysroot"
  | "rustHostTriple"
  | "strip"
  | "llvmStrip"
  | "nm"
  | "readobj"
  | "objdump"
  | "cxxfilt"
  | "dsymutil"
  | "ccache"
  | "rc"
  | "nasm"
  | "clangVersion"
  | "clangResourceDir"
> {
  // Compute search paths ONCE. Contains a brew spawn on macOS (~100ms)
  // so calling it per-tool would burn ~600ms. Every tool below gets
  // the same paths; first-match-wins in findTool means whichever LLVM
  // install is highest-priority wins consistently.
  const paths = llvmSearchPaths(os, arch);

  // The MSVC-style tool family is selected by the TARGET: building for
  // windows needs clang-cl/llvm-lib/lld-link/llvm-rc regardless of host.
  const msvcTarget = targetOs === "windows";

  // clang — version-checked. clang++ is the same binary (hardlink or
  // symlink) from the same install; a second version-check spawn would
  // just return the same answer. We still locate it separately so the
  // "not found" error names the right tool.
  const ccResult = findLlvmTool(msvcTarget ? "clang-cl" : "clang", paths, os, {
    checkVersion: true,
    required: true,
  });
  const cxx = findLlvmTool(msvcTarget ? "clang-cl" : "clang++", paths, os, {
    checkVersion: false,
    required: true,
  })?.path;

  // Resource dir (builtin headers live at <resource-dir>/include). Needed by
  // darwin cross-compiles, which rebuild the include search path explicitly
  // (-nostdinc) so nothing from the build host can leak in. One ~10ms spawn;
  // skipped for windows targets, where nothing consumes it (and cc is
  // clang-cl, which takes MSVC-style flags).
  let clangResourceDir: string | undefined;
  if (!msvcTarget) {
    const probe = spawnSync(ccResult!.path, ["-print-resource-dir"], {
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (!probe.error && probe.status === 0) {
      const dir = (probe.stdout ?? "").trim();
      if (dir.length > 0) clangResourceDir = dir;
    }
  }

  // Host compiler for build-time codegen tools (dep_host_cc) and host-side
  // cargo artifacts (.cargo/config.toml linker for the host triple). Normally
  // the same as cc/cxx, but when cross-compiling for windows from a unix
  // host, cc/cxx are clang-cl (which defaults to a *-windows-msvc triple,
  // emits COFF, and can't drive an ELF link) — host tools must stay on plain
  // clang/clang++.
  let hostCc: string | undefined;
  let hostCxx: string | undefined;
  if (msvcTarget && os !== "windows") {
    hostCc = findLlvmTool("clang", paths, os, { checkVersion: false, required: true })?.path;
    hostCxx = findLlvmTool("clang++", paths, os, { checkVersion: false, required: true })?.path;
  }

  // ar: llvm-ar (or llvm-lib for windows targets)
  // No version check — ar doesn't always print a parseable version,
  // and any ar from the same LLVM install is fine.
  const ar = findLlvmTool(msvcTarget ? "llvm-lib" : "llvm-ar", paths, os, {
    checkVersion: false,
    required: true,
  })?.path;

  // ld: lld-link for windows targets, ld.lld on Linux (passed as --ld-path=).
  // On Darwin clang drives the system linker directly.
  let ld: string;
  if (msvcTarget) {
    ld = findLlvmTool("lld-link", paths, os, { checkVersion: false, required: true })?.path ?? "";
  } else if (os === "linux") {
    ld = findLlvmTool("ld.lld", paths, os, { checkVersion: true, required: true })?.path ?? "";
  } else {
    ld = ""; // darwin: unused
  }

  // ld64.lld: lld's Mach-O port. Only used when a non-darwin host
  // cross-compiles FOR darwin (resolveConfig swaps it in as cfg.ld); the
  // target isn't known here, so resolve it opportunistically — it ships in
  // the same LLVM install as ld.lld, and the lookup is a handful of stats.
  let ld64Lld: string | undefined;
  if (os !== "darwin" && os !== "windows") {
    ld64Lld = findLlvmTool("ld64.lld", paths, os, { checkVersion: false, required: false })?.path;
  }

  // strip: GNU strip on Linux (more features), llvm-strip elsewhere.
  // llvm-strip is also resolved on Linux (optional) — GNU strip can't read
  // Mach-O, so darwin cross-compiles need it (resolveConfig swaps it in).
  let strip: string;
  let llvmStrip: string | undefined;
  if (os === "linux") {
    strip = findTool({ names: ["strip"], required: true, hint: "Install binutils for your distro" })?.path ?? "";
    llvmStrip = findLlvmTool("llvm-strip", paths, os, { checkVersion: false, required: false })?.path;
  } else {
    strip = findLlvmTool("llvm-strip", paths, os, { checkVersion: false, required: true })?.path ?? "";
    llvmStrip = strip;
  }

  // llvm-nm: reads ELF, Mach-O, COFF and LTO bitcode objects alike, which is
  // what the per-dep undefined-symbol checks need. Same package as llvm-ar,
  // so it is only ever missing from a partial LLVM install; then the checks
  // are skipped rather than the build refused.
  const nm = findLlvmTool("llvm-nm", paths, os, { checkVersion: false, required: false })?.path;
  // The post-link binary checks (verify-binary.ts) read the executable with
  // these; a partial install skips the checks rather than the build.
  const readobj = findLlvmTool("llvm-readobj", paths, os, { checkVersion: false, required: false })?.path;
  const objdump = findLlvmTool("llvm-objdump", paths, os, { checkVersion: false, required: false })?.path;
  const cxxfilt = findLlvmTool("llvm-cxxfilt", paths, os, { checkVersion: false, required: false })?.path;

  // dsymutil: required on darwin; optional elsewhere (needed only when
  // cross-compiling a darwin release from a non-darwin host).
  let dsymutil: string | undefined;
  if (os === "darwin") {
    dsymutil = findLlvmTool("dsymutil", paths, os, { checkVersion: false, required: true })?.path;
  } else if (os !== "windows") {
    dsymutil = findLlvmTool("dsymutil", paths, os, { checkVersion: false, required: false })?.path;
  }

  // rc: windows targets only (the final link embeds windows-app-info.res).
  let rc: string | undefined;
  if (msvcTarget) {
    rc = findLlvmTool("llvm-rc", paths, os, { checkVersion: false, required: true })?.path;
  }

  // nasm: BoringSSL win-x64; compile.ts:nasm() asserts at the use site.
  const nasm = findTool({
    names: ["nasm"],
    required: false,
    hint:
      os === "windows"
        ? "Install from https://nasm.us or `winget install NASM.NASM`"
        : "Install nasm from your distro (apt/dnf/brew install nasm) or https://nasm.us",
  })?.path;

  const { rustLlvmVersion, rustSysroot, rustHostTriple } = probeRustToolchain(os);

  // ccache: optional. If found, used as compiler launcher.
  const ccache = findTool({ names: ["ccache"], required: false })?.path;

  // These are definitely defined at this point (required=true throws otherwise),
  // but TS can't see through that, so assert.
  if (ccResult === undefined || cxx === undefined || ar === undefined) {
    throw new BuildError("unreachable: required tool undefined");
  }
  if (strip === "") {
    throw new BuildError("unreachable: strip undefined");
  }

  return {
    cc: ccResult.path,
    clangVersion: ccResult.version,
    clangResourceDir,
    cxx,
    hostCc,
    hostCxx,
    ar,
    ld,
    ld64Lld,
    rustLlvmVersion,
    rustSysroot,
    rustHostTriple,
    strip,
    llvmStrip,
    nm,
    readobj,
    objdump,
    cxxfilt,
    dsymutil,
    ccache,
    rc,
    nasm,
  };
}

/**
 * Find an arbitrary system tool (not LLVM-specific).
 * Thin wrapper for convenience.
 */
export function findSystemTool(name: string, opts?: { required?: boolean; hint?: string }): string | undefined {
  const spec: ToolSpec = {
    names: [name],
    required: opts?.required ?? false,
  };
  if (opts?.hint !== undefined) spec.hint = opts.hint;
  return findTool(spec)?.path;
}

// ───────────────────────────────────────────────────────────────────────────
// Programs run by name, and the PATH they are found on
// ───────────────────────────────────────────────────────────────────────────

/** What decides whether a build runs a program at all. */
export interface NamedProgramNeeds {
  /** The target is macOS: the dsymutil rule asks how many CPUs there are. */
  darwinTarget: boolean;
  /** WebKit is built from source, by cmake. */
  localWebKit: boolean;
}

/**
 * A program the build runs by name instead of by a path configure resolved: a rule's shell command names it, a
 * script that has no Config spawns it, or another tool looks for it.
 */
interface NamedProgram {
  name: string;
  /** For the error when it is missing. */
  runBy: string;
  /** The hosts it is run on. Absent: all. */
  hosts?: OS[];
  /** Whether the build fails without it. Absent: it does. */
  required?: (needs: NamedProgramNeeds) => boolean;
}

const posix: OS[] = ["linux", "darwin", "freebsd"];
const optional = () => false;

const namedPrograms: NamedProgram[] = [
  { name: "sh", runBy: "rule commands", hosts: posix },
  { name: "mkdir", runBy: "rule commands", hosts: posix },
  { name: "touch", runBy: "rule commands", hosts: posix },
  { name: "git", runBy: "fetch-cli.ts, to apply a dependency's patches" },
  // On Windows download.ts runs System32's by path.
  { name: "tar", runBy: "download.ts", hosts: posix },
  { name: "gzip", runBy: "GNU tar", hosts: ["linux"] },
  { name: "unzip", runBy: "download.ts, which falls back to tar", required: optional },
  { name: "perl", runBy: "create-hash-table.ts" },
  { name: "ld", runBy: "clang, to link build scripts and proc macros for the host", hosts: posix },
  {
    name: "setarch",
    runBy: "the ASan smoke test, which falls back to running without",
    hosts: ["linux"],
    required: optional,
  },
  { name: "nproc", runBy: "the dsymutil rule", hosts: ["linux"], required: needs => needs.darwinTarget },
  { name: "sysctl", runBy: "the dsymutil rule", hosts: ["darwin", "freebsd"], required: needs => needs.darwinTarget },
  { name: "xcrun", runBy: "configure, to find the SDK", hosts: ["darwin"] },
  { name: "xcode-select", runBy: "configure, to find the developer directory", hosts: ["darwin"] },
  { name: "brew", runBy: "configure, to find LLVM", hosts: ["darwin"], required: optional },
  // Also what build.ts runs where the pinned ninja cannot be (ninja-release.ts).
  { name: "ninja", runBy: "WebKit's cmake", required: needs => needs.localWebKit },
  { name: "ruby", runBy: "WebKit's cmake", required: needs => needs.localWebKit },
  { name: "python3", runBy: "WebKit's cmake", required: needs => needs.localWebKit },
  { name: "node", runBy: "`#!/usr/bin/env node` in node_modules/.bin", required: optional },
];

/** Where each of `namedPrograms` this host runs is. A missing one fails here, not in the middle of an edge. */
export function findNamedPrograms(host: OS, needs: NamedProgramNeeds): string[] {
  const found: string[] = [];
  for (const { name, runBy, hosts, required } of namedPrograms) {
    if (hosts !== undefined && !hosts.includes(host)) continue;
    const path = findSystemTool(name, { required: required?.(needs) ?? true, hint: `Run by ${runBy}.` });
    if (path !== undefined) found.push(path);
  }
  return found;
}

/**
 * The PATH of an edge: the caller's, cut down to the directories `tools` were found in. What is left is in the
 * caller's order, so the `regen` edge, which looks for the tools again on this, finds the same ones.
 */
export function edgeSearchPath(tools: readonly (string | undefined)[]): string {
  const key = (dir: string) => (process.platform === "win32" ? resolve(dir).toLowerCase() : resolve(dir));
  const used = new Set(tools.filter(tool => tool !== undefined).map(tool => key(dirname(tool))));
  return (process.env.PATH ?? "")
    .split(delimiter)
    .filter(dir => dir.length > 0 && used.has(key(dir)))
    .join(delimiter);
}

// ───────────────────────────────────────────────────────────────────────────
// Rust toolchain (cargo) — needed for lolhtml only
// ───────────────────────────────────────────────────────────────────────────

export interface CargoToolchain {
  cargo: string;
  cargoHome: string;
  rustupHome: string;
}

/**
 * Ask the pinned rustc what it is: its LLVM version (resolveConfig() requires
 * clang's to be the same major), its sysroot and its host triple.
 *
 * Every field is undefined if rustc isn't installed or doesn't answer.
 */
export function probeRustToolchain(os: OS): {
  rustLlvmVersion: string | undefined;
  /** `rustc --print sysroot` of the pinned toolchain; its `bin/rustc` is the real compiler behind the rustup proxy. */
  rustSysroot: string | undefined;
  rustHostTriple: string | undefined;
} {
  const none = { rustLlvmVersion: undefined, rustSysroot: undefined, rustHostTriple: undefined };
  // Look up rustc the same way findCargo does cargo: $CARGO_HOME/bin first.
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), ".cargo");
  const rustc =
    toolchainOverride.rust !== undefined
      ? join(toolchainOverride.rust, "bin", os === "windows" ? "rustc.exe" : "rustc")
      : findTool({ names: ["rustc"], paths: [join(cargoHome, "bin")], required: false })?.path;
  if (rustc === undefined) return none;

  // The pinned nightly may not be installed on this machine yet. Pre-flight a
  // `rustup toolchain install` so the `rustc` queries below (rustup proxy
  // invocations) resolve instantly and rust-src is there: idempotent (~0.5s,
  // it re-checks the channel manifest) when already installed, downloads on a
  // stale agent.
  // `-q` also hides the download progress, so say how long it took whenever
  // it evidently did more than that check: every build job of CI build 91391
  // spent 34-36s in here without a line of output. Skip when there's no
  // pinned channel or no rustup — the `rustc` queries below will just use
  // whatever's there — and when the pinned toolchain is already complete: the
  // check of the manifest goes to the network, and on a bad day that alone
  // took 22 to 63s of every build on a machine that had everything.
  const rustup = findTool({ names: ["rustup"], paths: [join(cargoHome, "bin")], required: false })?.path;
  const channel = readRustToolchainChannel();
  if (rustup !== undefined && channel !== undefined && !pinnedToolchainIsInstalled(channel)) {
    const started = performance.now();
    spawnSync(
      rustup,
      ["-q", "toolchain", "install", channel, "--no-self-update", "--profile", "minimal", "--component", "rust-src"],
      {
        encoding: "utf8",
        timeout: 300_000,
        stdio: ["ignore", "ignore", "inherit"], // surface error output; `-q` hides `info:` noise
      },
    );
    const seconds = (performance.now() - started) / 1000;
    if (seconds >= 5) {
      console.log(
        `rustup spent ${seconds.toFixed(0)}s installing the pinned toolchain (${channel}); it was missing or incomplete on this machine`,
      );
    }
  }

  // One spawn for both sysroot and host triple / LLVM version. `-vV` prints
  // `host: <triple>` and `LLVM version: X.Y.Z`; sysroot needs its own query.
  //
  // RUSTUP_TOOLCHAIN pins the proxy to the channel the pre-flight just
  // ensured. Without it the proxy, running in the repo root, applies
  // rust-toolchain.toml in full: besides selecting the channel it installs
  // every entry of its `components` and `targets` lists that is missing
  // (rustfmt, clippy, miri and the std of 12 targets — ~2.5 GB),
  // with its output piped into nowhere here. The build itself installs what
  // it needs (rust-src above: it compiles std from source),
  // and the toml still applies to anyone running cargo directly. Generous
  // timeout: without rustup there is no pre-flight and this proxy invocation
  // may still be the one that auto-installs the channel.
  const env = channel !== undefined ? { ...process.env, RUSTUP_TOOLCHAIN: channel } : process.env;
  // stderr to the terminal: when the proxy cannot provide the toolchain, what it says is the explanation.
  const sysroot = spawnSync(rustc, ["--print", "sysroot"], {
    encoding: "utf8",
    timeout: 300_000,
    stdio: ["ignore", "pipe", "inherit"],
    env,
  }).stdout?.trim();
  const vv = spawnSync(rustc, ["-vV"], {
    encoding: "utf8",
    timeout: 30_000,
    stdio: ["ignore", "pipe", "inherit"],
    env,
  }).stdout;
  if (!sysroot || !vv) return none;

  const rustHostTriple = vv.match(/^host:\s*(\S+)/m)?.[1];
  const rustLlvmVersion = vv.match(/^LLVM version:\s*(\d+\.\d+\.\d+)/m)?.[1];
  return { rustLlvmVersion, rustSysroot: sysroot, rustHostTriple };
}

/**
 * The toolchain of a dated channel never changes, so once rustup has recorded
 * what the pre-flight asks for (`lib/rustlib/components`, written when a
 * component is in place) there is nothing left to ask.
 */
function pinnedToolchainIsInstalled(channel: string): boolean {
  if (!/-\d{4}-\d{2}-\d{2}$/.test(channel)) return false;
  const toolchains = join(process.env.RUSTUP_HOME ?? join(homedir(), ".rustup"), "toolchains");
  if (!existsSync(toolchains)) return false;
  return readdirSync(toolchains).some(name => {
    const list = join(toolchains, name, "lib", "rustlib", "components");
    if (!name.startsWith(`${channel}-`) || !existsSync(list)) return false;
    const components = readFileSync(list, "utf8").split("\n");
    return ["rustc-", "cargo-", "rust-std-", "rust-src"].every(prefix => components.some(c => c.startsWith(prefix)));
  });
}

/**
 * Read the pinned channel from `rust-toolchain.toml` at the repo root.
 * Mirrors `readRustToolchainChannel()` in config.ts but stays in `tools.ts`
 * because `probeRustToolchain()` runs during `resolveToolchain()` — *before*
 * `resolveConfig()` reads the channel into `cfg.rustToolchain`. Both walk the
 * same file; keeping the parse local avoids an import cycle.
 */
function readRustToolchainChannel(): string | undefined {
  if (toolchainOverride.rust !== undefined) return undefined; // not a rustup toolchain
  // tools.ts lives at `scripts/build/`; the toolchain file is two levels up.
  const path = join(import.meta.dirname, "..", "..", "rust-toolchain.toml");
  if (!existsSync(path)) return undefined;
  const m = /^\s*channel\s*=\s*"([^"]+)"/m.exec(readFileSync(path, "utf8"));
  return m?.[1];
}

/**
 * Find cargo + its home directories. Returns undefined if cargo isn't
 * installed — caller decides whether to error (only needed when building
 * rust deps from source).
 */
export function findCargo(hostOs: OS): CargoToolchain | undefined {
  // Resolve CARGO_HOME and RUSTUP_HOME the same way rustup does:
  // explicit env var → platform default. We don't probe %PROGRAMFILES%
  // for MSI installs — rustup is overwhelmingly the common case.
  const home = homedir();
  const cargoHome = process.env.CARGO_HOME ?? join(home, ".cargo");
  const rustupHome = process.env.RUSTUP_HOME ?? join(home, ".rustup");

  // Search $CARGO_HOME/bin BEFORE $PATH. Some systems have an outdated
  // distro cargo in /usr/bin that shadows rustup's — we want rustup's.
  const cargo =
    toolchainOverride.cargo ??
    (toolchainOverride.rust !== undefined
      ? join(toolchainOverride.rust, "bin", hostOs === "windows" ? "cargo.exe" : "cargo")
      : findTool({ names: ["cargo"], paths: [join(cargoHome, "bin")], required: false })?.path);
  if (cargo === undefined) return undefined;

  return { cargo, cargoHome, rustupHome };
}

/**
 * Find MSVC's link.exe. Windows only.
 *
 * Needed because on CI, Git Bash's `/usr/bin/link` (the GNU coreutils
 * hard-link utility) can appear in PATH before MSVC's link.exe. Cargo
 * invokes `link.exe` to link, and the wrong one silently fails.
 *
 * We probe the standard VS2022 install layout rather than trusting PATH.
 * If VS is installed somewhere non-standard, set the CARGO_TARGET_*_LINKER
 * env var yourself.
 */
export function findMsvcLinker(arch: Arch): string | undefined {
  // VS2022 standard layout:
  //   <base>/Microsoft Visual Studio/2022/<edition>/VC/Tools/MSVC/<ver>/bin/<host>/<target>/link.exe
  // Community, Professional and Enterprise are 64-bit programs. BuildTools,
  // which is what CI's images have, goes under Program Files (x86).
  const vsBases = ["C:/Program Files", "C:/Program Files (x86)"].map(base => `${base}/Microsoft Visual Studio/2022`);

  // Pick the latest MSVC toolset version across all editions. Usually
  // there's only one edition installed, but BuildTools can be beside another.
  let latestVer: string | undefined;
  let latestToolset: string | undefined;
  for (const vsBase of vsBases) {
    if (!existsSync(vsBase)) continue;
    for (const edition of readdirSync(vsBase)) {
      const msvcDir = join(vsBase, edition, "VC/Tools/MSVC");
      if (!existsSync(msvcDir)) continue;
      for (const ver of readdirSync(msvcDir)) {
        // Lexicographic comparison works for MSVC versions (14.xx.yyyyy).
        if (latestVer === undefined || ver > latestVer) {
          latestVer = ver;
          latestToolset = join(msvcDir, ver);
        }
      }
    }
  }
  if (latestToolset === undefined) return undefined;

  // For arm64 targets, prefer the native arm64 host linker if available
  // (faster), else cross from x64. For x64 targets, use the x64 host.
  const candidates: string[] = [];
  if (arch === "aarch64") {
    candidates.push(join(latestToolset, "bin/HostARM64/arm64/link.exe"));
    candidates.push(join(latestToolset, "bin/Hostx64/arm64/link.exe"));
  } else {
    candidates.push(join(latestToolset, "bin/Hostx64/x64/link.exe"));
  }

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return undefined;
}
