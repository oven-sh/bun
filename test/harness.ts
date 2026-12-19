/**
 * This file is loaded in every test file in the repository.
 *
 * Avoid adding external dependencies here so that we can still run some tests
 * without always needing to run `bun install` in development.
 */

import * as numeric from "_util/numeric.ts";
import { gc as bunGC, sleepSync, spawnSync, unsafe, which } from "bun";
import { generateHeapSnapshotForDebugging, heapStats } from "bun:jsc";
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { execSync } from "child_process";
import { readdir, writeFile } from "fs/promises";
import fs, { closeSync, openSync } from "node:fs";
import os from "node:os";
import { delimiter, dirname, isAbsolute, join, sep } from "path";
import { locksEnvironment } from "./aot/hardened";
import { ownTemporaryFolder } from "./aot/harness/temporary-folders";
import { temporaryFolderThatInstalls } from "./aot/harness/without-installing-packages";

export const isMacOS = process.platform === "darwin";
export const isLinux = process.platform === "linux";
export const isFreeBSD = process.platform === "freebsd";
/** Bun (like Node) reports `"android"` on Android; it is not folded into `isLinux`. */
export const isAndroid = process.platform === "android";
export const isPosix = isMacOS || isLinux || isFreeBSD || isAndroid;
export const isWindows = process.platform === "win32";
/**
 * Whether the tests are running as uid 0. Root bypasses file and directory
 * mode bits, so tests that expect EACCES from a `chmod 000` fixture skip on it,
 * while tests that need to setuid/setgid a child only run on it. Always false
 * on Windows, where `process.getuid` does not exist.
 */
export const isRoot = process.getuid?.() === 0;
/**
 * Size of bun's fixed path buffers (`MAX_PATH_BYTES` in `src/bun_core/util.rs`). A path longer than this does not
 * fit in one, which code taking a path from the user has to report rather than overflow the buffer.
 */
export const MAX_PATH_BYTES = isWindows ? 32767 * 3 + 1 : isLinux || isAndroid ? 4096 : 1024;
/** macOS does not count a change to a group that the caller is in as setgid (`leave_sugid_clear` in XNU's kern_exec.c). */
const secondGroup = isMacOS ? undefined : process.getgroups?.().find(group => group !== process.getgid!());
/** A group that this user can give to a file, and that is not the group of this process. */
const otherGroup = isRoot ? 65534 : secondGroup;
/** Whether `makeSetgid()` has an effect: not without a second group, on a `nosuid` mount or under `no_new_privs`. */
export function canMakeSetgid(): boolean {
  const systemId = which("id");
  if (otherGroup === undefined || !systemId) return false;
  using dir = tempDir("setgid-probe", {});
  const id = join(String(dir), "id");
  try {
    fs.copyFileSync(systemId, id);
    makeSetgid(id);
    return spawnSync({ cmd: [id, "-g"] }).stdout.toString() === otherGroup + "\n";
  } catch {
    // A user namespace can list a group that it does not map.
    return false;
  }
}
/** The program at `path` then runs with a group that whoever starts it does not run with. */
export function makeSetgid(path: string) {
  fs.chownSync(path, process.getuid!(), otherGroup!);
  fs.chmodSync(path, 0o2755);
}
export const isIntelMacOS = isMacOS && process.arch === "x64";
export const isArm64 = process.arch === "arm64";
export const isDebug = Bun.version.includes("debug");
export const isCI = process.env.CI !== undefined;
export const libcFamily: "glibc" | "musl" =
  process.platform !== "linux"
    ? "glibc"
    : // process.report.getReport() has incorrect type definitions.
      (process.report.getReport() as { header: { glibcVersionRuntime: boolean } }).header.glibcVersionRuntime
      ? "glibc"
      : "musl";

export const isMusl = isLinux && libcFamily === "musl";
export const isGlibc = isLinux && libcFamily === "glibc";
export const isBuildKite = process.env.BUILDKITE === "true";

// Use these to mark a test as flaky or broken.
// This will help us keep track of these tests.
//
// test.todoIf(isFlaky && isMacOS)("this test is flaky");
export const isFlaky = isCI;
export const isBroken = isCI;
// Detect ASAN from the runtime, not the binary name. CI's release ASAN lane
// produces `bun-asan`, but a plain `bun bd` debug build is *also* ASAN-
// instrumented while named `bun-debug` — so the name check alone is wrong for
// local runs. `isASANEnabled` is a side-effect-free `#if ASAN_ENABLED` probe,
// so it's correct for both. Fall back to the name check if the internal
// binding is ever unavailable (e.g. an older comparison binary).
export const isASAN = detectASAN();

function detectASAN(): boolean {
  try {
    const { isASANEnabled } = require("bun:internal-for-testing");
    if (typeof isASANEnabled === "function") return isASANEnabled();
  } catch {}
  return basename(process.execPath).includes("bun-asan");
}

export const bunEnv: NodeJS.Dict<string> = {
  ...process.env,
  // Windows spells PATH `Path`. `{ ...bunEnv, PATH }` would then hold both, and which one a child
  // process gets depends on the other variables.
  ...(isWindows && { Path: undefined, PATH: process.env.PATH }),
  // Strip ad-hoc JSC debug options that may be set on CI agents — they leak
  // a "WARNING: failed to parse" line to stderr that breaks snapshot tests.
  JSC_useJIT: undefined,
  GITHUB_ACTIONS: "false",
  BUN_DEBUG_QUIET_LOGS: "1",
  NO_COLOR: "1",
  FORCE_COLOR: undefined,
  TZ: "Etc/UTC",
  CI: "1",
  BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
  BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1",
  // The `bun install` "Slow filesystem detected" warning is timing-dependent
  // and flakes stderr assertions on slow CI filesystems.
  BUN_DISABLE_SLOW_FILESYSTEM_WARNING: "1",
  // `bun install` waits 250ms, 500ms, ... between the attempts of a failed request:
  // 7.75s for each request a test lets fail for good.
  BUN_CONFIG_HTTP_RETRY_BACKOFF: "1",
  // Tests drive `bun update --interactive` by writing keystrokes to a pipe;
  // the real command refuses on non-TTY stdin. Bypass that gate under test.
  BUN_INTERNAL_INTERACTIVE_ASSUME_TTY: "1",
  BUN_INTERNAL_CHECK_COMPRESSION: process.env.BUN_INTERNAL_CHECK_COMPRESSION || "1",
  BUN_GARBAGE_COLLECTOR_LEVEL: process.env.BUN_GARBAGE_COLLECTOR_LEVEL || "0",
  BUN_FEATURE_FLAG_EXPERIMENTAL_BAKE: "1",
  BUN_DEBUG_linkerctx: "0",
  WANTS_LOUD: "0",
  AGENT: "false",
};

const ciEnv = { ...bunEnv };

if (isASAN) {
  bunEnv.ASAN_OPTIONS ??= "allow_user_segv_handler=1:disable_coredump=0";
  // libpas serves WTF's fastMalloc unless Malloc is set, and AddressSanitizer does not intercept libpas.
  if (/[\\/]test[\\/]aot[\\/]/.test(Bun.main)) {
    bunEnv.Malloc = "1";
    // The slow unwinder aborts in a frame of compiled code and cuts the report off.
    bunEnv.ASAN_OPTIONS += ":detect_leaks=0:fast_unwind_on_fatal=1";
  }
}

if (isWindows) {
  bunEnv.SHELLOPTS = "igncr"; // Ignore carriage return
}

/**
 * Spread over `bunEnv` for a child process. On macOS the system allocator then overwrites blocks when they are
 * allocated and released, puts guard pages around large ones, checks its heap as it goes, aborts on the first error
 * and prints the reason to stderr even when that is a pipe.
 */
export const strictSystemAllocatorEnv: Record<string, string> = isMacOS
  ? {
      MallocPreScribble: "1",
      MallocScribble: "1",
      MallocGuardEdges: "1",
      MallocCheckHeapStart: "1",
      MallocCheckHeapEach: "5000",
      MallocCheckHeapAbort: "1",
      MallocErrorAbort: "1",
      MallocDebugReport: "crash",
    }
  : {};

for (let key in bunEnv) {
  if (bunEnv[key] === undefined) {
    delete ciEnv[key];
    delete bunEnv[key];
  }

  if (key.startsWith("BUN_DEBUG_") && key !== "BUN_DEBUG_QUIET_LOGS") {
    delete ciEnv[key];
    delete bunEnv[key];
  }

  // An executable that such a Bun compiles ahead of time does not start where the environment sets a variable that it
  // never reads. A test that wants one of the few that it does read sets it itself.
  if (
    locksEnvironment &&
    /^(BUN_DEBUG|BUN_JSC_|MIMALLOC_|BUN_CRASH_REPORT_URL$|BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING$)/i.test(key)
  ) {
    delete bunEnv[key];
  }

  if (key.startsWith("BUILDKITE")) {
    delete bunEnv[key];
    delete process.env[key];
  }

  // `bun run <script>` exports these to the script, so a test run started through a
  // package.json script (`bun bd test`) inherits them while CI, which starts `bun test`
  // directly, does not. Spawned buns honor them: NODE/npm_node_execpath decide whether
  // the node shim gets created, and most npm_* values (npm_config_user_agent,
  // npm_package_name, ...) are only set when absent.
  if (key === "NODE" || key.startsWith("npm_") || key.startsWith("NPM_CONFIG_")) {
    delete ciEnv[key];
    delete bunEnv[key];
  }
}

delete bunEnv.BUN_INSPECT_CONNECT_TO;
delete bunEnv.NODE_ENV;

if (isDebug && !locksEnvironment) {
  // This makes debug build memory leak tests more reliable.
  // The code for dumping out the debug build transpiled source code has leaks.
  bunEnv.BUN_DEBUG_NO_DUMP = "1";
}

export function bunExe() {
  if (isWindows) return process.execPath.replaceAll("\\", "/");
  return process.execPath;
}

/**
 * Source for a `bun -e` script: binds `port`, where a dial to 127.0.0.1 sits in
 * EINPROGRESS for good, and `filler`, to `destroy()` when done. Not on Windows or musl.
 *
 * A listener nobody accepts from, with a backlog one filler connection fills, so the
 * kernel drops every later SYN. Needs listen(2) with the smallest backlog that admits
 * exactly one connection (macOS treats 0 as unlimited), which Bun's own listeners do
 * not expose, so the listener is a raw libc socket.
 *
 * On macOS the listener is bound to lo0. With SYN cookies on (net.inet.tcp.syncookie),
 * XNU answers the SYN for a full accept queue and resets the connection when its ACK
 * arrives, except for a listener bound to a loopback interface, which gets no SYN cookies.
 */
export const blackholePortSource = `
const net = require("node:net");
const { dlopen, ptr } = require("bun:ffi");
const darwin = process.platform === "darwin";
const libc = dlopen(darwin ? "libSystem.B.dylib" : "libc.so.6", {
  socket:         { args: ["int", "int", "int"],               returns: "int" },
  if_nametoindex: { args: ["ptr"],                             returns: "u32" },
  setsockopt:     { args: ["int", "int", "int", "ptr", "int"], returns: "int" },
  bind:           { args: ["int", "ptr", "int"],               returns: "int" },
  listen:         { args: ["int", "int"],                      returns: "int" },
  getsockname:    { args: ["int", "ptr", "ptr"],               returns: "int" },
});
const AF_INET = 2, SOCK_STREAM = 1, IPPROTO_IP = 0, IP_BOUND_IF = 25;
const addr = new Uint8Array(16);
if (darwin) { addr[0] = 16; addr[1] = AF_INET; } else new DataView(addr.buffer).setUint16(0, AF_INET, true);
addr.set([127, 0, 0, 1], 4);
const fd = libc.symbols.socket(AF_INET, SOCK_STREAM, 0);
if (fd < 0) throw new Error("socket failed");
if (darwin) {
  const lo0 = new Uint32Array([libc.symbols.if_nametoindex(ptr(Buffer.from("lo0\\0")))]);
  if (lo0[0] === 0 || libc.symbols.setsockopt(fd, IPPROTO_IP, IP_BOUND_IF, ptr(lo0), 4) !== 0) throw new Error("IP_BOUND_IF failed");
}
if (libc.symbols.bind(fd, ptr(addr), 16) !== 0 || libc.symbols.listen(fd, darwin ? 1 : 0) !== 0) throw new Error("listen failed");
const len = new Uint32Array([16]);
if (libc.symbols.getsockname(fd, ptr(addr), ptr(len)) !== 0) throw new Error("getsockname failed");
const port = (addr[2] << 8) | addr[3];
// The error listener outlives the await, so a later error on the filler
// is swallowed rather than thrown.
const filler = net.connect(port, "127.0.0.1");
await new Promise((resolve, reject) => filler.on("connect", resolve).on("error", reject));
`;

export function nodeExe(): string | null {
  return which("node") || null;
}

/**
 * `nodeExe()`, or null when that Node.js is older than `version` or does not run. For a reference run whose expected
 * output is that of a later release: the macOS CI hosts can have an older Node.js than the one Bun reports.
 */
export function nodeExeAtLeast(version: string): string | null {
  const node = nodeExe();
  if (!node) return null;
  try {
    const probe = spawnSync({ cmd: [node, "-p", "process.versions.node"], env: bunEnv, stderr: "ignore" });
    return probe.exitCode === 0 && Bun.semver.satisfies(probe.stdout.toString().trim(), `>=${version}`) ? node : null;
  } catch {
    // A file that cannot be started at all: a script whose interpreter is gone, a binary of another architecture.
    return null;
  }
}

let openProcess: ((access: number, inherit: number, pid: number) => bigint) | undefined;

/**
 * For processes that are running now, and that the test signals or asks for after they may have ended. Windows gives the
 * pid to another process as soon as no handle to the old one is open. This opens one, for the life of this process.
 */
export function reservePids(...pids: number[]) {
  if (!isWindows) return;
  openProcess ??= require("bun:ffi").dlopen("kernel32.dll", {
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "i64" },
  }).symbols.OpenProcess;
  for (const pid of pids) {
    if (!openProcess!(0x100000 /* SYNCHRONIZE */, 0, pid)) throw new Error(`Process ${pid} is gone`);
  }
}

let abiMatchingNode: Promise<string> | undefined;

/**
 * PATH with git itself in front. The `git` on the PATH of Windows is a launcher, and on CI a shim of Scoop's starts the
 * launcher: three processes for each command.
 */
export function pathWithGit(): string | undefined {
  if (!isWindows || !which("git")) return bunEnv.PATH;
  const { stdout } = spawnSync({ cmd: ["git", "--exec-path"], env: bunEnv });
  return stdout.toString().trim() + delimiter + bunEnv.PATH;
}

/**
 * Path to a Node.js executable whose native-addon ABI (NODE_MODULE_VERSION,
 * `process.versions.modules`) matches the Node version Bun reports. Addons
 * that node-gyp compiles against Bun's reported headers can only load in such
 * a Node. When the system Node's ABI differs (e.g. a machine whose installed
 * Node lags the version Bun reports), the matching official build is
 * downloaded once into a per-version directory under the OS temp dir and
 * reused.
 */
export function nodeExeMatchingAbi(): Promise<string> {
  return (abiMatchingNode ??= findOrDownloadAbiMatchingNode());
}

async function findOrDownloadAbiMatchingNode(): Promise<string> {
  const system = nodeExe();
  if (system) {
    const probe = Bun.spawnSync({
      cmd: [system, "-p", "process.versions.modules"],
      env: bunEnv,
      stdout: "pipe",
      stderr: "ignore",
    });
    if (probe.exitCode === 0 && probe.stdout.toString().trim() === process.versions.modules) {
      return system;
    }
  }

  const version = process.versions.node;
  const name = `node-v${version}-${isWindows ? "win" : process.platform}-${process.arch}`;
  // Cache under the home directory: the machines that need the download (the
  // persistent macOS fleet) then pay for it once ever, not once per boot.
  const baseDir = join(os.homedir() || os.tmpdir(), ".cache", "bun-test-node");
  const dir = join(baseDir, name);
  const exe = isWindows ? join(dir, "node.exe") : join(dir, "bin", "node");
  if (fs.existsSync(exe)) {
    return exe;
  }

  const archiveExt = isWindows ? "zip" : "tar.gz";
  const url = `https://nodejs.org/dist/v${version}/${name}.${archiveExt}`;
  console.warn(`System node does not match ABI ${process.versions.modules}, downloading ${url}`);
  // Download and extract under unique names, then atomically rename into
  // place so concurrent test files (or a previous interrupted run) can't
  // observe a half-extracted directory.
  const stagingDir = join(baseDir, `staging-${process.pid}-${Date.now()}`);
  fs.mkdirSync(stagingDir, { recursive: true });
  try {
    const archive = join(stagingDir, `${name}.${archiveExt}`);
    // Download with curl (ships on every CI platform, including Windows
    // System32) rather than streaming through the runtime under test, and
    // bound it so a stalled transfer fails instead of eating the hook
    // timeout of whichever test file got here first.
    const curl = (...args: string[]) =>
      Bun.spawnSync({
        cmd: ["curl", "-fsSL", "--retry", "3", "--max-time", "180", ...args],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
    const download = curl("-o", archive, url);
    if (download.exitCode !== 0) {
      throw new Error(`Failed to download ${url}: ${download.stderr.toString()}`);
    }
    // Verify against the official checksum manifest before executing anything
    // from the archive.
    const shasumsUrl = `https://nodejs.org/dist/v${version}/SHASUMS256.txt`;
    const shasumsResult = curl(shasumsUrl);
    if (shasumsResult.exitCode !== 0) {
      throw new Error(`Failed to download ${shasumsUrl}: ${shasumsResult.stderr.toString()}`);
    }
    const expectedHash = shasumsResult.stdout
      .toString()
      .split("\n")
      .find(line => line.endsWith(`  ${name}.${archiveExt}`))
      ?.split(" ")[0];
    if (!expectedHash) {
      throw new Error(`No checksum for ${name}.${archiveExt} in ${shasumsUrl}`);
    }
    const actualHash = new Bun.CryptoHasher("sha256").update(await Bun.file(archive).arrayBuffer()).digest("hex");
    if (actualHash !== expectedHash) {
      throw new Error(`SHA-256 mismatch for ${url}: expected ${expectedHash}, got ${actualHash}`);
    }
    // bsdtar (shipped with Windows 10+) extracts zip archives too.
    const tar = Bun.spawnSync({
      cmd: ["tar", "-xf", archive, "-C", stagingDir],
      env: bunEnv,
      stdout: "ignore",
      stderr: "pipe",
    });
    if (tar.exitCode !== 0) {
      throw new Error(`Failed to extract ${archive}: ${tar.stderr.toString()}`);
    }
    try {
      fs.renameSync(join(stagingDir, name), dir);
    } catch (error) {
      // A concurrent download may have won the rename; that copy is as good.
      if (!fs.existsSync(exe)) throw error;
    }
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
  return exe;
}

let canBuildNodeAddonsCached: boolean | undefined;

/**
 * Whether the system C++ toolchain can compile native addons against the
 * Node headers Bun reports. Node >= 26 headers unconditionally include
 * C++20's `<source_location>`, which older Apple Xcode/CLT libc++ versions
 * do not ship — real Node 26 has the same minimum-toolchain requirement, so
 * addon-building tests should skip (not fail) on such machines.
 */
export function canBuildNodeAddons(): boolean {
  if (canBuildNodeAddonsCached === undefined) {
    if (!isMacOS) {
      // Linux and Windows CI toolchains are baked into the images
      // (scripts/build/ci-images/spec.ts) in lockstep with the reported Node version; only macOS test
      // boxes have independently-managed Xcode installs.
      canBuildNodeAddonsCached = true;
    } else {
      const dir = fs.mkdtempSync(join(os.tmpdir(), "bun-addon-toolchain-probe-"));
      try {
        const probeFile = join(dir, "probe.cpp");
        fs.writeFileSync(probeFile, "#include <source_location>\nint main() { return 0; }\n");
        const probe = Bun.spawnSync({
          cmd: ["c++", "-std=gnu++20", "-fsyntax-only", probeFile],
          env: bunEnv,
          stdout: "ignore",
          stderr: "ignore",
        });
        canBuildNodeAddonsCached = probe.exitCode === 0;
      } catch {
        canBuildNodeAddonsCached = false;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  return canBuildNodeAddonsCached;
}

export function shellExe(): string {
  return isWindows ? "pwsh" : "bash";
}

export function gc(force = true) {
  bunGC(force);
}

/**
 * The garbage collector is not 100% deterministic
 *
 * We want to assert that SOME of the objects are collected
 * But we cannot reliably assert that ALL of them are collected
 *
 * Therefore, we check that the count is less than or equal to the expected count
 *
 * @param type
 * @param count
 * @param maxWait
 * @returns
 */
export async function expectMaxObjectTypeCount(
  expect: typeof import("bun:test").expect,
  type: string,
  count: number,
  maxWait = 1000,
) {
  var { heapStats } = require("bun:jsc");

  gc();
  if ((heapStats().objectTypeCounts[type] ?? 0) <= count) return;
  gc(true);
  for (const wait = 20; maxWait > 0; maxWait -= wait) {
    if ((heapStats().objectTypeCounts[type] ?? 0) <= count) break;
    await Bun.sleep(wait);
    gc();
  }
  expect(heapStats().objectTypeCounts[type] ?? 0).toBeLessThanOrEqual(count);
}

/** Reachability from GC roots, read from the debugging heap snapshot, which has no entry for conservative stack roots.
 *  So unlike "was it finalized?", it only reports cells that something in the heap really holds.
 *  Fixtures embed it as `${Heap}` with `generateHeapSnapshotForDebugging` from "bun:jsc" in scope. */
export class Heap {
  readonly #className = new Map<number, string>();
  readonly #label = new Map<number, string>();
  readonly #idOfAddress = new Map<bigint, number>();
  /** Reachable cell -> [parent cell, edge] on a shortest path from a root. Roots map to undefined. */
  readonly #reachedFrom = new Map<number, [number, string] | undefined>();
  readonly #rootReason = new Map<number, string>();

  /** `followers: false` skips "roots" that are only marked because another cell is (a WeakMap value for a marked key,
   *  a cell its WeakHandleOwner keeps). The snapshot has no edge from that other cell, which only the stack may hold,
   *  so also query the cells they depend on. */
  constructor({ followers = true } = {}) {
    const { nodes, edges, roots, nodeClassNames, edgeTypes, edgeNames, labels } =
      generateHeapSnapshotForDebugging() as any;
    for (let i = 0; i < nodes.length; i += 7) {
      this.#className.set(nodes[i], nodeClassNames[nodes[i + 2]]);
      if (labels[nodes[i + 4]]) this.#label.set(nodes[i], labels[nodes[i + 4]]);
      this.#idOfAddress.set(BigInt(nodes[i + 5]), nodes[i]);
    }
    const outgoing = new Map<number, [number, string][]>();
    for (let i = 0; i < edges.length; i += 4) {
      const type = edgeTypes[edges[i + 2]];
      const name = type === "Property" || type === "Variable" ? edgeNames[edges[i + 3]] : edges[i + 3];
      let list = outgoing.get(edges[i]);
      if (!list) outgoing.set(edges[i], (list = []));
      list.push([edges[i + 1], type + ":" + name]);
    }
    const queue: number[] = [];
    for (let i = 0; i < roots.length; i += 3) {
      const reason = String(labels[roots[i + 1]] ?? roots[i + 1]);
      // DOMGCOutput roots (e.g. a marked EventTarget's listeners) duplicate edges their owner already has.
      if (this.#reachedFrom.has(roots[i]) || reason.includes("DOMGCOutput")) continue;
      const isOnItsOwn = reason === "WeakSets" && String(labels[roots[i + 2]]).includes("pending activity");
      if (!followers && (reason === "Output" || reason === "WeakSets") && !isOnItsOwn) continue;
      this.#rootReason.set(roots[i], reason);
      this.#reachedFrom.set(roots[i], undefined);
      queue.push(roots[i]);
    }
    for (let i = 0; i < queue.length; i++)
      for (const [child, edge] of outgoing.get(queue[i]) ?? [])
        if (!this.#reachedFrom.has(child)) (this.#reachedFrom.set(child, [queue[i], edge]), queue.push(child));
  }

  /** Shortest path from a root to the cell at `address`, or undefined if no root reaches it. */
  pathTo(address: bigint): string | undefined {
    const id = this.#idOfAddress.get(address);
    if (id === undefined || !this.#reachedFrom.has(id)) return undefined;
    const describe = (cell: number) =>
      this.#className.get(cell) + (this.#label.has(cell) ? "(" + this.#label.get(cell) + ")" : "");
    const path: string[] = [];
    let at = id;
    for (let step = this.#reachedFrom.get(at); step; at = step[0], step = this.#reachedFrom.get(at))
      path.unshift(`-${step[1]}-> ${describe(at)}`);
    return [`root(${this.#rootReason.get(at)}) ${describe(at)}`, ...path].join(" ");
  }

  pathsTo(type: string): string[] {
    const paths: string[] = [];
    for (const [address, id] of this.#idOfAddress)
      if (this.#className.get(id) === type && this.#reachedFrom.has(id)) paths.push(this.pathTo(address)!);
    return paths;
  }

  counts(types: string[]): Record<string, number> {
    const counts = Object.fromEntries(types.map(type => [type, 0]));
    for (const id of this.#reachedFrom.keys()) {
      const name = this.#className.get(id)!;
      if (name in counts) counts[name]++;
    }
    return counts;
  }
}


// ASAN's quarantine pins freed blocks and keeps RSS at peak.
export function withoutAsanQuarantine(env: NodeJS.Dict<string>): NodeJS.Dict<string> {
  return {
    ...env,
    ASAN_OPTIONS: [env.ASAN_OPTIONS, "quarantine_size_mb=0", "thread_local_quarantine_size_kb=0"]
      .filter(Boolean)
      .join(":"),
  };
}

// Runs the command passed as a JSON array in the last argument and prints one
// JSON line: the command's output, exit status, and peak RSS in bytes.
const maxRSSSpawner = /* js */ `
  const proc = Bun.spawn({ cmd: JSON.parse(process.argv.at(-1)), stdout: "pipe", stderr: "pipe" });
  process.on("SIGTERM", () => proc.kill());
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const { signalCode } = proc;
  console.log(JSON.stringify({ stdout, stderr, exitCode, signalCode, maxRSS: proc.resourceUsage().maxRSS }));
`;

/**
 * Runs `cmd` and returns its output, exit status, and peak RSS in bytes.
 *
 * On Linux, `resourceUsage().maxRSS` of a process that the test spawned
 * itself is not that process's own peak, because `ru_maxrss` survives exec.
 * The child starts from the high-water mark of its spawner (`exec_mmap` ->
 * `setmax_mm_hiwater_rss`), so the number is max(test runner peak, child
 * peak). Here the spawner is a small bun process. The inherited mark is then
 * a fixed floor (~30 MB release, ~320 MB debug+ASAN), not whatever the test
 * runner allocated so far.
 */
export async function runCommandMaxRSS(options: { cmd: string[]; cwd?: string; env?: NodeJS.Dict<string> }) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", maxRSSSpawner, JSON.stringify(options.cmd)],
    cwd: options.cwd,
    env: options.env ?? bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
  const result: {
    stdout: string;
    stderr: string;
    exitCode: number;
    signalCode: NodeJS.Signals | null;
    maxRSS: number;
  } = JSON.parse(stdout);
  // Guard the unit: any bun process peaks well above 1 MiB in bytes but under
  // 1_048_576 in kB; a failure here means maxRSS regressed to kB and every
  // upper bound on it is vacuous.
  expect(result.maxRSS).toBeGreaterThan(1024 * 1024);
  return result;
}

/**
 * Peak RSS of a bun process that runs `fixture`, whose only stdout line is
 * the JSON `expected` (the transfer's completion result), and the peak RSS of
 * an empty bun process to subtract as the baseline. Compared as a delta so
 * the assertion is about the payload, not the runtime's fixed footprint.
 */
export async function runFixtureMaxRSS(fixture: string, expected: unknown) {
  const { stdout, stderr, exitCode, maxRSS } = await runCommandMaxRSS({
    cmd: [bunExe(), "-e", fixture],
    // With the quarantine on, the delta of a fixture that moves 128 MB is the
    // size of the quarantine (256 MB), whatever the fixture holds.
    env: withoutAsanQuarantine(bunEnv),
  });
  expect(stderr).toBe("");
  expect(JSON.parse(stdout.trim())).toEqual(expected);
  expect(exitCode).toBe(0);
  return maxRSS;
}

/**
 * Runs `cmd` (a script that prints `{"deltaMiB": number}` as its last stdout
 * line) under bun with ASAN quarantine disabled, and asserts the delta is below
 * `release` MiB (or `debug` MiB under ASAN/debug builds).
 */
export async function expectRssDeltaBelow(
  cmd: string[] /* args after bunExe(), e.g. ["--smol", "-e", code] or [fixturePath] */,
  bounds: { release: number; debug: number },
): Promise<void> {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...cmd],
    env: withoutAsanQuarantine(bunEnv),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr.trim()).toBe("");
  const { deltaMiB } = JSON.parse(stdout.trim().split("\n").at(-1)!);
  expect(deltaMiB).toBeLessThan(isASAN || isDebug ? bounds.debug : bounds.release);
  expect(exitCode).toBe(0);
}

let emptyBunMaxRSS: Promise<number> | undefined;
export function emptyProcessMaxRSS() {
  return (emptyBunMaxRSS ??= runCommandMaxRSS({
    cmd: [bunExe(), "-e", ""],
    env: withoutAsanQuarantine(bunEnv),
  }).then(({ maxRSS }) => maxRSS));
}

// we must ensure that finalizers are run
// so that the reference-counting logic is exercised
export function gcTick(traceForDebugging = false) {
  traceForDebugging && console.trace("");
  gc();
  return Bun.sleep(0);
}

export function withoutAggressiveGC(block: () => unknown) {
  if (!unsafe.gcAggressionLevel) return block();

  const origGC = unsafe.gcAggressionLevel();
  unsafe.gcAggressionLevel(0);
  try {
    return block();
  } finally {
    unsafe.gcAggressionLevel(origGC);
  }
}

export function hideFromStackTrace(block: CallableFunction) {
  Object.defineProperty(block, "name", {
    value: "::bunternal::",
    configurable: true,
    enumerable: true,
    writable: true,
  });
}

export type DirectoryTree = {
  [name: string]:
    string | Buffer | DirectoryTree | ((opts: { root: string }) => Bun.MaybePromise<string | Buffer | DirectoryTree>);
};

export async function makeTree(base: string, tree: DirectoryTree) {
  const isDirectoryTree = (value: string | DirectoryTree | Buffer): value is DirectoryTree =>
    typeof value === "object" && value && typeof value?.byteLength === "undefined";

  for (const [name, raw_contents] of Object.entries(tree)) {
    const contents = typeof raw_contents === "function" ? await raw_contents({ root: base }) : raw_contents;
    const joined = join(base, name);
    if (name.includes("/")) {
      const dir = dirname(name);
      if (dir !== name && dir !== ".") {
        fs.mkdirSync(join(base, dir), { recursive: true });
      }
    }
    if (isDirectoryTree(contents)) {
      fs.mkdirSync(joined);
      makeTree(joined, contents);
      continue;
    }
    fs.writeFileSync(joined, contents);
  }
}

export function makeTreeSyncFromDirectoryTree(base: string, tree: DirectoryTree) {
  const isDirectoryTree = (value: string | DirectoryTree | Buffer): value is DirectoryTree =>
    typeof value === "object" && value && typeof value?.byteLength === "undefined";

  for (const [name, raw_contents] of Object.entries(tree)) {
    const contents = (typeof raw_contents === "function" ? raw_contents({ root: base }) : raw_contents) as string;
    const joined = join(base, name);
    if (name.includes("/")) {
      const dir = dirname(name);
      if (dir !== name && dir !== ".") {
        fs.mkdirSync(join(base, dir), { recursive: true });
      }
    }
    if (isDirectoryTree(contents)) {
      fs.mkdirSync(joined);
      makeTreeSync(joined, contents);
      continue;
    }
    fs.writeFileSync(joined, contents);
  }
}

export function makeTreeSync(base: string, filesOrAbsolutePathToCopyFolderFrom: DirectoryTree | string) {
  if (typeof filesOrAbsolutePathToCopyFolderFrom === "string") {
    fs.cpSync(filesOrAbsolutePathToCopyFolderFrom, base, { recursive: true });
    return;
  }

  return makeTreeSyncFromDirectoryTree(base, filesOrAbsolutePathToCopyFolderFrom);
}

/**
 * Recursively create files within a new temporary directory.
 *
 * @param basename prefix of the new temporary directory
 * @param filesOrAbsolutePathToCopyFolderFrom Directory tree or absolute path to a folder to copy. If passing an object each key is a folder or file, and each value is the contents of the file. Use objects for directories.
 * @returns an absolute path to the new temporary directory
 *
 * @example
 * ```ts
 * const dir = tempDirWithFiles("my-test", {
 *   "index.js": `import foo from "./src/foo";`,
 *   "src": {
 *     "foo.js": `export default "foo";`,
 *   },
 * });
 * ```
 */
export function tempDirWithFiles(
  basename: string,
  filesOrAbsolutePathToCopyFolderFrom: DirectoryTree | string,
): string {
  const base = ownTemporaryFolder(fs.mkdtempSync(join(fs.realpathSync.native(os.tmpdir()), basename + "_")));
  makeTreeSync(base, filesOrAbsolutePathToCopyFolderFrom);
  return base;
}

// On Windows a process that was just killed can hold the folder for a moment: a child that a job
// object ends after its parent, for one. The folder is busy then. A program in it that has not quite ended may not be removed.
const isHeldByEndingProcess = (error: any) => isWindows && (error?.code === "EBUSY" || error?.code === "EPERM");

class DisposableString extends String {
  [Symbol.dispose]() {
    const deadline = Date.now() + 5000;
    while (true) {
      try {
        fs.rmSync(this + "", { recursive: true, force: true });
        return;
      } catch (error: any) {
        if (!isHeldByEndingProcess(error) || Date.now() > deadline) throw error;
        sleepSync(50);
      }
    }
  }
  async [Symbol.asyncDispose]() {
    const deadline = Date.now() + 5000;
    while (true) {
      try {
        return await fs.promises.rm(this + "", { recursive: true, force: true });
      } catch (error: any) {
        if (!isHeldByEndingProcess(error) || Date.now() > deadline) throw error;
        await Bun.sleep(50);
      }
    }
  }
}

export function tempDir(
  basename: string,
  filesOrAbsolutePathToCopyFolderFrom: DirectoryTree | string,
): string & DisposableString & AsyncDisposable {
  const base = tempDirWithFiles(basename, filesOrAbsolutePathToCopyFolderFrom);

  return new DisposableString(base) as string & DisposableString & AsyncDisposable;
}

/** `tempDir`, but with no node_modules folder above it. Auto-install is off in the other temporary folders. */
export function autoInstallTempDir(
  basename: string,
  filesOrAbsolutePathToCopyFolderFrom: DirectoryTree | string,
): string & DisposableString & AsyncDisposable {
  const base = ownTemporaryFolder(fs.mkdtempSync(join(temporaryFolderThatInstalls(), basename + "_")));
  makeTreeSync(base, filesOrAbsolutePathToCopyFolderFrom);
  return new DisposableString(base) as string & DisposableString & AsyncDisposable;
}

export function tempDirWithBunTypes(
  basename: string,
  filesOrAbsolutePathToCopyFolderFrom: DirectoryTree | string,
): string & DisposableString & AsyncDisposable {
  const dir = tempDir(basename, filesOrAbsolutePathToCopyFolderFrom);
  fs.mkdirSync(join(String(dir), "node_modules", "@types"), { recursive: true });
  fs.symlinkSync(join(import.meta.dir, "..", "packages", "bun-types"), join(String(dir), "node_modules", "@types", "bun"), "junction");
  return dir;
}

/**
 * Windows only. Makes `dir` the root of a new drive with `subst`, and removes the drive on dispose.
 * A test cannot write to the root of a real drive.
 */
export function substDrive(dir: string): Disposable & { root: string } {
  for (const letter of "ZYXWVUTSRQPONMLKJIHGFED") {
    if (Bun.spawnSync({ cmd: ["subst", `${letter}:`, dir], env: bunEnv }).exitCode === 0) {
      return {
        root: `${letter}:\\`,
        [Symbol.dispose]: () => void Bun.spawnSync({ cmd: ["subst", `${letter}:`, "/d"], env: bunEnv }),
      };
    }
  }
  throw new Error("no free drive letter for subst");
}

const withoutProcFd = ["unshare", "-Urm", "sh", "-c", 'mount -t tmpfs none /proc/$$/fd && exec "$@"', "sh"];

/** Whether `dirWithoutFdPaths` works here. */
export function canHideFdPaths(): boolean {
  // diskpart needs elevation, as does `net session`.
  const cmd = isWindows ? ["net", "session"] : [...withoutProcFd, "true"];
  return (
    (isWindows || (isLinux && Bun.which("unshare") !== null)) &&
    Bun.spawnSync({ cmd, stdio: ["ignore", "ignore", "ignore"] }).exitCode === 0
  );
}

/**
 * A place where the system can't say which path an open file has. On Linux, what runs behind `cmd` has an empty
 * `/proc/self/fd`. On Windows, `dir` is a junction into a volume that has neither a drive letter nor a mount folder,
 * which takes a few seconds to make and to remove.
 */
export function dirWithoutFdPaths(): Disposable & { dir: string; cmd: string[] } {
  using stack = new DisposableStack();
  let dir = String(stack.use(tempDir("no-fd-paths", {})));
  if (isWindows) {
    const run = (...cmd: string[]) => Bun.spawnSync({ cmd, stdio: ["ignore", "pipe", "pipe"] });
    const script = join(dir, "diskpart.txt");
    const diskpart = (...lines: string[]) => {
      fs.writeFileSync(script, lines.join("\r\n") + "\r\n");
      const deadline = Date.now() + 30_000;
      let result;
      // 11: nothing ran, because the Virtual Disk service is stopping after another diskpart.
      do result = run("diskpart", "/s", script);
      while (result.exitCode === 11 && Date.now() < deadline);
      if (result.exitCode !== 0) throw new Error(`diskpart exited with ${result.exitCode}: ${result.stdout}`);
    };
    const vdisk = `vdisk file="${join(dir, "disk.vhd")}"`;
    const label = basename(dir);
    stack.defer(() => diskpart(`select ${vdisk}`, "detach vdisk"));
    diskpart(
      `create ${vdisk} maximum=256 type=expandable`,
      `select ${vdisk}`,
      "attach vdisk",
      "create partition primary",
      `format fs=ntfs label="${label}" quick`,
    );
    // `*** NO MOUNT POINTS ***`, in the language of the system.
    const volume = Array.from(
      `${run("mountvol").stdout}`.matchAll(/(\\\\\?\\Volume\{.{36}\}\\)\s+\*\*\*/g),
      match => match[1],
    ).find(volume => run("fsutil", "fsinfo", "volumeinfo", volume).stdout.includes(label));
    if (!volume) throw new Error("the new volume is missing or has a name");
    // Not to the root: Windows can take such a junction for a mount folder.
    const junction = join(dir, "volume");
    fs.mkdirSync(volume + "folder");
    // `fs.symlinkSync` only makes junctions to drive letters.
    if (run("cmd.exe", "/d", "/c", "mklink", "/J", junction, volume + "folder").exitCode !== 0) {
      throw new Error("mklink failed");
    }
    stack.defer(() => fs.rmdirSync(junction));
    dir = junction;
  }
  const kept = stack.move();
  return { dir, cmd: isWindows ? [] : withoutProcFd, [Symbol.dispose]: () => kept.dispose() };
}

export function tempDirWithFilesAnon(filesOrAbsolutePathToCopyFolderFrom: DirectoryTree | string): string {
  const base = tmpdirSync();
  makeTreeSync(base, filesOrAbsolutePathToCopyFolderFrom);
  return base;
}

/**
 * `Bun.spawn` options for a child that must be subject to file permission bits,
 * for tests where e.g. a `chmod 444` file has to be unwritable.
 *
 * Root bypasses permission bits, so when the tests run as root the child is
 * run as uid/gid 65534 ("nobody" on Linux and macOS): `dir` is handed over to
 * that user, and every ancestor up to TMPDIR it could not traverse (CI points
 * TMPDIR at a mode 0700 directory) gets `o+x` until the returned value is disposed. When
 * the tests already run unprivileged, the child runs as the current user and
 * nothing is changed. POSIX only.
 *
 * @example
 * ```ts
 * using dir = tempDir("read-only", { "package.json": "{}" });
 * fs.chmodSync(join(String(dir), "package.json"), 0o444);
 * using unprivileged = unprivilegedSpawnOptions(String(dir));
 * await using proc = Bun.spawn({ cmd: [bunExe(), "pm", "pack"], cwd: String(dir), env: bunEnv, ...unprivileged });
 * ```
 */
export function unprivilegedSpawnOptions(dir: string): { uid?: number; gid?: number } & Disposable {
  const restoreModes: [path: string, mode: number][] = [];
  const options: { uid?: number; gid?: number } & Disposable = {
    [Symbol.dispose]() {
      for (const [path, mode] of restoreModes) fs.chmodSync(path, mode);
    },
  };
  if (!isRoot) return options;

  const NOBODY = 65534;
  try {
    fs.chownSync(dir, NOBODY, NOBODY);
    for (const entry of fs.readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      fs.lchownSync(join(String(dir), entry), NOBODY, NOBODY);
    }
    const tmp = fs.realpathSync(temporaryFolderThatInstalls());
    for (let parent = dirname(fs.realpathSync(dir)); parent !== dirname(parent); parent = dirname(parent)) {
      const mode = fs.statSync(parent).mode & 0o7777;
      if (mode & 0o001) continue;
      if (parent !== tmp && !parent.startsWith(tmp + sep)) {
        throw new Error(`${parent} is above TMPDIR and uid ${NOBODY} cannot traverse it`);
      }
      fs.chmodSync(parent, mode | 0o001);
      restoreModes.push([parent, mode]);
    }
  } catch (e) {
    options[Symbol.dispose]();
    throw e;
  }
  options.uid = NOBODY;
  options.gid = NOBODY;
  return options;
}

export interface BunRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  signalCode: NodeJS.Signals | number | null;
}

/**
 * Spawn `bun` with the given file (or argv array) and collect the results.
 *
 * When given a string, runs that file with `cwd` set to its directory.
 * When given an array, the array is passed directly after `bunExe()`.
 *
 * Does not throw on non-zero exit. Pair with `expect(result).toSpawn()` to
 * assert exit code 0 and empty stderr.
 */
export async function bunRun(
  fileOrArgs: string | string[],
  env?: Record<string, string | undefined> | NodeJS.ProcessEnv,
): Promise<BunRunResult> {
  var path = require("path");
  const args = Array.isArray(fileOrArgs) ? fileOrArgs : [fileOrArgs];
  const cwd = Array.isArray(fileOrArgs) ? undefined : path.dirname(fileOrArgs);
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    cwd,
    env: {
      ...bunEnv,
      NODE_ENV: undefined,
      ...env,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return {
    stdout: stdout.trim(),
    stderr: stderr.trim(),
    exitCode,
    signalCode: proc.signalCode,
  };
}

/**
 * Runs `source`, which calls `boom()` where nothing catches it. `boom()` queues work and throws. As in Node.js, only
 * 'exit' listeners may run after that: a process that goes on prints more and exits with 3.
 */
export async function expectToEndAtThrow(
  source: string,
  { file = "index.cjs", stdout = "exit 1 1", exitCode = 1 } = {},
) {
  using dir = tempDir("ends-at-throw", {
    [file]: `
      function boom() {
        process.on("exit", code => console.log("exit", code, process.exitCode));
        process.nextTick(() => console.log("tick"));
        setImmediate(() => console.log("immediate"));
        setInterval(() => process.exit(3), 0);
        throw new Error("boom");
      }
      ${source}`,
  });
  expect(await bunRun(join(String(dir), file))).toEqual({
    stdout,
    stderr: expect.stringContaining("error: boom"),
    exitCode,
    signalCode: null,
  });
}

/**
 * Runs `script` with a one-page `WebAssembly.Memory` as `memory`. `grow()` frees its block and gives that to others, which
 * fill it with "A".
 */
export function bunRunWithWasmMemory(script: string, env?: Record<string, string>) {
  const preamble = `
    const newMemory = () => new WebAssembly.Memory({ initial: 1, maximum: 9 });
    const memory = newMemory();
    const claimed = [];
    function grow() {
      memory.grow(2);
      for (let i = 0; i < 4; i++) claimed.push(new Uint8Array(newMemory().buffer).fill(0x41));
    }
  `;
  // Without fast memory, `grow()` moves the block on every platform.
  return bunRun(["-e", preamble + script], { BUN_JSC_useWasmFastMemory: "0", ...env });
}

export function bunTest(file: string, env?: Record<string, string>) {
  var path = require("path");
  const result = Bun.spawnSync([bunExe(), "test", path.basename(file)], {
    cwd: path.dirname(file),
    env: {
      ...bunEnv,
      NODE_ENV: undefined,
      ...env,
    },
  });
  if (!result.success) throw new Error(result.stderr.toString("utf8"));
  return {
    stdout: result.stdout.toString("utf8").trim(),
    stderr: result.stderr.toString("utf8").trim(),
  };
}

export function bunRunAsScript(
  dir: string,
  script: string,
  env?: Record<string, string | undefined>,
  execArgv?: string[],
) {
  const result = Bun.spawnSync([bunExe(), ...(execArgv ?? []), `run`, `${script}`], {
    cwd: dir,
    env: {
      ...bunEnv,
      NODE_ENV: undefined,
      ...env,
    },
  });

  if (!result.success) throw new Error(result.stderr.toString("utf8"));

  return {
    stdout: result.stdout.toString("utf8").trim(),
    stderr: result.stderr.toString("utf8").trim(),
  };
}

export function randomLoneSurrogate() {
  const n = numeric.random.between(0, 2, { domain: "integral" });
  if (n === 0) return randomLoneHighSurrogate();
  return randomLoneLowSurrogate();
}

export function randomInvalidSurrogatePair() {
  const low = randomLoneLowSurrogate();
  const high = randomLoneHighSurrogate();
  return `${low}${high}`;
}

// Generates a random lone high surrogate (from the range D800-DBFF)
export function randomLoneHighSurrogate() {
  return String.fromCharCode(numeric.random.between(0xd800, 0xdbff, { domain: "integral" }));
}

// Generates a random lone high surrogate (from the range DC00-DFFF)
export function randomLoneLowSurrogate() {
  return String.fromCharCode(numeric.random.between(0xdc00, 0xdfff, { domain: "integral" }));
}

export function runWithError(cb: () => unknown): Error | undefined {
  try {
    cb();
  } catch (e) {
    return e as Error;
  }
  return undefined;
}

export async function runWithErrorPromise(cb: () => unknown): Promise<Error | undefined> {
  try {
    await cb();
  } catch (e) {
    return e as Error;
  }
  return undefined;
}

export function fakeNodeRun(dir: string, file: string | string[], env?: Record<string, string>) {
  var path = require("path");
  const result = Bun.spawnSync([bunExe(), "--bun", "node", ...(Array.isArray(file) ? file : [file])], {
    cwd: dir ?? path.dirname(file),
    env: {
      ...bunEnv,
      NODE_ENV: undefined,
      ...env,
    },
  });
  if (!result.success) throw new Error(result.stderr.toString("utf8"));
  return {
    stdout: result.stdout.toString("utf8").trim(),
    stderr: result.stderr.toString("utf8").trim(),
  };
}

export function randomPort(): number {
  return 1024 + Math.floor(Math.random() * (65535 - 1024));
}

const binaryTypes = {
  "buffer": Buffer,
  "arraybuffer": ArrayBuffer,
  "uint8array": Uint8Array,
  "uint16array": Uint16Array,
  "uint32array": Uint32Array,
  "int8array": Int8Array,
  "int16array": Int16Array,
  "int32array": Int32Array,
  "float16array": globalThis.Float16Array,
  "float32array": Float32Array,
  "float64array": Float64Array,
} as const;
if (expect.extend)
  expect.extend({
    toMatchNodeModulesAt,
    toHaveBins,
    toBeValidBin,
    toBeWorkspaceLink,
    toHaveTestTimedOutAfter(actual: any, expected: number) {
      if (typeof actual !== "string") {
        return {
          pass: false,
          message: () => `Expected ${actual} to be a string`,
        };
      }

      const preStartI = actual.indexOf("timed out after ");
      if (preStartI === -1) {
        return {
          pass: false,
          message: () => `Expected ${actual} to contain "timed out after "`,
        };
      }
      const startI = preStartI + "timed out after ".length;
      const endI = actual.indexOf("ms", startI);
      if (endI === -1) {
        return {
          pass: false,
          message: () => `Expected ${actual} to contain "ms" after "timed out after "`,
        };
      }
      const int = parseInt(actual.slice(startI, endI));
      if (!Number.isSafeInteger(int)) {
        return {
          pass: false,
          message: () => `Expected ${int} to be a safe integer`,
        };
      }

      return {
        pass: int >= expected,
        message: () => `Expected ${int} to be >= ${expected}`,
      };
    },
    toBeBinaryType(actual: any, expected: keyof typeof binaryTypes) {
      switch (expected) {
        case "buffer":
          return {
            pass: Buffer.isBuffer(actual),
            message: () => `Expected ${actual} to be buffer`,
          };
        case "arraybuffer":
          return {
            pass: actual instanceof ArrayBuffer,
            message: () => `Expected ${actual} to be ArrayBuffer`,
          };
        default: {
          const ctor = binaryTypes[expected];
          if (!ctor) {
            return {
              pass: false,
              message: () => `Expected ${expected} to be a binary type`,
            };
          }

          return {
            pass: actual instanceof ctor,
            message: () => `Expected ${actual} to be ${expected}`,
          };
        }
      }
    },
    toSpawn(actual: any, expectedStdout?: string) {
      if (actual == null || typeof actual !== "object" || typeof actual.exitCode !== "number") {
        throw new TypeError(
          `expect(received).toSpawn()\n\nExpected a BunRunResult (did you forget to await bunRun()?)`,
        );
      }

      if (actual.exitCode !== 0) {
        return {
          pass: false,
          message: () =>
            `Expected process to exit with code 0 but got ${actual.exitCode}` +
            (actual.signalCode ? ` (signal: ${actual.signalCode})` : "") +
            `\nstderr: ${actual.stderr}\nstdout: ${actual.stdout}`,
        };
      }

      if (actual.stderr !== "") {
        return {
          pass: false,
          message: () => `Expected stderr to be empty but got:\n${actual.stderr}`,
        };
      }

      if (expectedStdout != null && actual.stdout !== expectedStdout) {
        return {
          pass: false,
          message: () =>
            `Expected stdout to be ${JSON.stringify(expectedStdout)} but got ${JSON.stringify(actual.stdout)}`,
        };
      }

      return {
        pass: true,
        message: () => `Expected process to fail but it exited with code 0\nstdout: ${actual.stdout}`,
      };
    },
    toThrowWithCode(fn: any, cls: CallableFunction, code: string) {
      try {
        fn();
        return {
          pass: false,
          message: () => `Received function did not throw`,
        };
      } catch (e: any) {
        // expect(e).toBeInstanceOf(cls);
        if (!(e instanceof cls)) {
          return {
            pass: false,
            message: () => `Expected error to be instanceof ${cls.name}; got ${(e as any).__proto__.constructor.name}`,
          };
        }

        // expect(e).toHaveProperty("code");
        if (!("code" in e)) {
          return {
            pass: false,
            message: () => `Expected error to have property 'code'; got ${e}`,
          };
        }

        // expect(e.code).toEqual(code);
        if (e.code !== code) {
          return {
            pass: false,
            message: () => `Expected error to have code '${code}'; got ${e.code}`,
          };
        }

        return {
          pass: true,
        };
      }
    },
    async toThrowWithCodeAsync(fn: any, cls: CallableFunction, code: string) {
      try {
        await fn();
        return {
          pass: false,
          message: () => `Received function did not throw`,
        };
      } catch (e: any) {
        // expect(e).toBeInstanceOf(cls);
        if (!(e instanceof cls)) {
          return {
            pass: false,
            message: () => `Expected error to be instanceof ${cls.name}; got ${(e as any).__proto__.constructor.name}`,
          };
        }

        // expect(e).toHaveProperty("code");
        if (!("code" in e)) {
          return {
            pass: false,
            message: () => `Expected error to have property 'code'; got ${e}`,
          };
        }

        // expect(e.code).toEqual(code);
        if (e.code !== code) {
          return {
            pass: false,
            message: () => `Expected error to have code '${code}'; got ${e.code}`,
          };
        }

        return {
          pass: true,
        };
      }
    },
    toBeLatin1String(actual: unknown) {
      if (require("bun:internal-for-testing").jscInternals.isLatin1String(actual)) {
        return {
          pass: true,
          message: () => `Expected ${actual} to be a Latin1 string`,
        };
      }

      return {
        pass: false,
        message: () => `Expected ${actual} to be a Latin1 string`,
      };
    },
    toBeUTF16String(actual: unknown) {
      if (require("bun:internal-for-testing").jscInternals.isUTF16String(actual)) {
        return {
          pass: true,
          message: () => `Expected ${actual} to be a UTF16 string`,
        };
      }

      return {
        pass: false,
        message: () => `Expected ${actual} to be a UTF16 string`,
      };
    },
  });

export function ospath(path: string) {
  if (isWindows) {
    return path.replace(/\//g, "\\");
  }
  return path;
}

/**
 * Iterates through each tree in the lockfile, checking for each package
 * on disk. Also requires each package dependency. Not tested well for
 * non-npm packages (links, folders, git dependencies, etc.)
 */
export async function toMatchNodeModulesAt(lockfile: any, root: string) {
  function shouldSkip(pkg: any, dep: any): boolean {
    // Band-aid as toMatchNodeModulesAt will sometimes ask this function
    // if a package depends on itself
    if (pkg?.name === dep?.name) return true;
    return (
      !pkg ||
      !pkg.resolution ||
      dep.behavior.optional ||
      (dep.behavior.dev && pkg.id !== 0) ||
      (pkg.arch && pkg.arch !== process.arch)
    );
  }
  for (const { path, dependencies } of lockfile.trees) {
    for (const { package_id, id } of Object.values(dependencies) as any[]) {
      const treeDep = lockfile.dependencies[id];
      const treePkg = lockfile.packages[package_id];
      if (shouldSkip(treePkg, treeDep)) continue;

      const treeDepPath = join(root, path, treeDep.name);

      switch (treePkg.resolution.tag) {
        case "npm":
          const onDisk = await Bun.file(join(treeDepPath, "package.json")).json();
          if (!Bun.deepMatch({ name: treePkg.name, version: treePkg.resolution.value }, onDisk)) {
            return {
              pass: false,
              message: () => `
Expected at ${join(path, treeDep.name)}: ${JSON.stringify({ name: treePkg.name, version: treePkg.resolution.value })}
Received ${JSON.stringify({ name: onDisk.name, version: onDisk.version })}`,
            };
          }

          // Ok, we've confirmed the package exists and has the correct version. Now go through
          // each of its transitive dependencies and confirm the same.
          for (const depId of treePkg.dependencies) {
            const dep = lockfile.dependencies[depId];
            const pkg = lockfile.packages[dep.package_id];
            if (shouldSkip(pkg, dep)) continue;

            try {
              const resolved = await Bun.file(Bun.resolveSync(join(dep.name, "package.json"), treeDepPath)).json();
              switch (pkg.resolution.tag) {
                case "npm":
                  const name = dep.is_alias ? dep.npm.name : dep.name;
                  if (!Bun.deepMatch({ name, version: pkg.resolution.value }, resolved)) {
                    if (dep.literal === "*") {
                      // allow any version, just needs to be resolvable
                      continue;
                    }
                    if (dep.behavior.peer && dep.npm) {
                      // allow peer dependencies to not match exactly, but still satisfy
                      if (Bun.semver.satisfies(pkg.resolution.value, dep.npm.version)) continue;
                    }
                    return {
                      pass: false,
                      message: () =>
                        `Expected ${dep.name} to have version ${pkg.resolution.value} in ${treeDepPath}, but got ${resolved.version}`,
                    };
                  }
                  break;
              }
            } catch (e) {
              return {
                pass: false,
                message: () => `Expected ${dep.name} to be resolvable in ${treeDepPath}`,
              };
            }
          }
          break;

        default:
          if (!fs.existsSync(treeDepPath)) {
            return {
              pass: false,
              message: () => `Expected ${treePkg.resolution.tag} "${treeDepPath}" to exist`,
            };
          }

          for (const depId of treePkg.dependencies) {
            const dep = lockfile.dependencies[depId];
            const pkg = lockfile.packages[dep.package_id];
            if (shouldSkip(pkg, dep)) continue;
            try {
              const resolved = await Bun.file(Bun.resolveSync(join(dep.name, "package.json"), treeDepPath)).json();
              switch (pkg.resolution.tag) {
                case "npm":
                  const name = dep.is_alias ? dep.npm.name : dep.name;
                  if (!Bun.deepMatch({ name, version: pkg.resolution.value }, resolved)) {
                    if (dep.literal === "*") {
                      // allow any version, just needs to be resolvable
                      continue;
                    }
                    // workspaces don't need a version
                    if (treePkg.resolution.tag === "workspace" && !resolved.version) continue;
                    if (dep.behavior.peer && dep.npm) {
                      // allow peer dependencies to not match exactly, but still satisfy
                      if (Bun.semver.satisfies(pkg.resolution.value, dep.npm.version)) continue;
                    }
                    return {
                      pass: false,
                      message: () =>
                        `Expected ${dep.name} to have version ${pkg.resolution.value} in ${treeDepPath}, but got ${resolved.version}`,
                    };
                  }
                  break;
              }
            } catch (e) {
              return {
                pass: false,
                message: () => `Expected ${dep.name} to be resolvable in ${treeDepPath}`,
              };
            }
          }

          break;
      }
    }
  }

  return {
    pass: true,
  };
}

export function toHaveBins(actual: any, expectedBins: string[]) {
  const message = () => `Expected ${actual} to be package bins ${expectedBins}`;

  if (isWindows) {
    // Each bin is a pair of files, `name.exe` and `name.bunx`.
    if (actual.length !== expectedBins.length * 2) return { pass: false, message };
    for (var i = 0; i < actual.length; i += 2) {
      if (!actual[i].includes(expectedBins[i / 2]) || !actual[i + 1].includes(expectedBins[i / 2])) {
        return { pass: false, message };
      }
    }
    return { pass: true, message };
  }

  return { pass: actual.length === expectedBins.length && actual.every((bin, i) => bin === expectedBins[i]), message };
}

export function toBeValidBin(actual: any, expectedLinkPath: string) {
  const message = () => `Expected ${actual} to be a link to ${expectedLinkPath}`;

  if (isWindows) {
    const contents = fs.readFileSync(actual + ".bunx", "utf16le");
    const expected = expectedLinkPath.slice(3);
    return { pass: contents.includes(expected), message };
  }

  return { pass: fs.readlinkSync(actual) === expectedLinkPath, message };
}

export function toBeWorkspaceLink(actual: any, expectedLinkPath: string) {
  const message = () => `Expected ${actual} to be a link to ${expectedLinkPath}`;

  if (isWindows) {
    if (isAbsolute(actual)) {
      // junctions on windows will have an absolute path
      return {
        pass: actual.includes(expectedLinkPath.split("..").at(-1)!),
        message,
      };
    }

    return {
      pass: actual === expectedLinkPath,
      message,
    };
  }

  const pass = actual === expectedLinkPath;
  return { pass, message };
}

function listFDs(): string[] {
  if (isMacOS) return fs.readdirSync("/dev/fd");
  // Not what another thread has open for a moment: libc asks /sys how many processors there are.
  const open = new Set(
    fs.readdirSync("/proc/self/fd").filter(fd => {
      try {
        return !fs.readlinkSync(`/proc/self/fd/${fd}`).startsWith("/sys/");
      } catch {
        return false;
      }
    }),
  );
  // That of the listing itself, so that getMaxFD() sees the gaps fill up.
  let lowestFree = 0;
  while (open.has(String(lowestFree))) lowestFree++;
  return [...open, String(lowestFree)];
}

export function getFDCount(): number {
  if (isMacOS || isLinux) {
    return listFDs().length;
  }

  const maxFD = openSync("/dev/null", "r");
  closeSync(maxFD);
  return maxFD;
}

export function getMaxFD(): number {
  if (isMacOS || isLinux) {
    let max = -1;
    // https://github.com/python/cpython/commit/e21a7a976a7e3368dc1eba0895e15c47cb06c810
    for (let entry of listFDs()) {
      const fd = parseInt(entry.trim(), 10);
      if (Number.isSafeInteger(fd) && fd >= 0) {
        max = Math.max(max, fd);
      }
    }

    if (max >= 0) {
      return max;
    }
  }

  const maxFD = openSync("/dev/null", "r");
  closeSync(maxFD);
  return maxFD;
}

// This is extremely frowned upon but I think it's easier to deal with than
// remembering to do this manually everywhere
declare global {
  interface Buffer {
    /**
     * **INTERNAL USE ONLY, NOT An API IN BUN**
     */
    toUnixString(): string;
  }
}

Buffer.prototype.toUnixString = function () {
  return this.toString("utf-8").replaceAll("\r\n", "\n");
};

export function dockerExe(): string | null {
  return which("docker") || which("podman") || null;
}

export function isDockerEnabled(): boolean {
  const dockerCLI = dockerExe();
  if (!dockerCLI) {
    if (isCI && isLinux) {
      throw new Error("A functional `docker` is required in CI for some tests.");
    }
    return false;
  }

  // TODO: investigate why Docker tests are not working on Linux arm64
  if (isLinux && process.arch === "arm64") {
    return false;
  }

  try {
    const info = execSync(`"${dockerCLI}" info`, { stdio: ["ignore", "pipe", "inherit"] });
    return info.toString().indexOf("Server Version:") !== -1;
  } catch {
    if (isCI && isLinux) {
      throw new Error("A functional `docker` is required in CI for some tests.");
    }
    return false;
  }
}

/** Can `ensure(service)` from test/docker/index.ts provide this service here? Same order as `ensure()`. */
export function isDockerServiceEnabled(service: string): boolean {
  // isDockerEnabled() throws on Linux CI without docker, so it comes last.
  return !!process.env["BUN_TEST_SERVICE_" + service] || !!process.env.BUN_DOCKER_COORDINATOR || isDockerEnabled();
}

export async function waitForPort(port: number, timeout: number = 60_000): Promise<void> {
  let deadline = Date.now() + Math.max(1, timeout);
  let error: unknown;
  while (Date.now() < deadline) {
    error = await new Promise(resolve => {
      Bun.connect({
        hostname: "localhost",
        port,
        socket: {
          data: socket => {
            resolve(undefined);
            socket.end();
          },
          end: () => resolve(new Error("Socket closed")),
          error: (_, cause) => resolve(new Error("Socket error", { cause })),
          connectError: (_, cause) => resolve(new Error("Socket connect error", { cause })),
        },
      });
    });
    if (error) {
      await Bun.sleep(1000);
    } else {
      return;
    }
  }
  throw error;
}

export async function describeWithContainer(
  label: string,
  {
    image,
    env = {},
    args = [],
    archs,
    concurrent = false,
  }: {
    image: string;
    env?: Record<string, string>;
    args?: string[];
    archs?: NodeJS.Architecture[];
    concurrent?: boolean;
  },
  fn: (container: { port: number; host: string; ready: Promise<void> }) => void,
) {
  // Check if this is one of our docker-compose services
  const services: Record<string, number> = {
    "postgres_plain": 5432,
    "postgres_tls": 5432,
    "postgres_auth": 5432,
    "mysql_plain": 3306,
    "mysql_native_password": 3306,
    "mysql_tls": 3306,
    "mariadb_plain": 3306,
    "mysql:8": 3306, // Map mysql:8 to mysql_plain
    "mysql:9": 3306, // Map mysql:9 to mysql_native_password
    "redis_plain": 6379,
    "redis_unified": 6379,
    "autobahn": 9002,
  };

  const servicePort = services[image];
  if (!servicePort) {
    // No fallback - if the image isn't in docker-compose, it should fail
    describe(label, () => {
      throw new Error(
        `Image "${image}" is not configured in docker-compose.yml. All test containers must use docker-compose.`,
      );
    });
    return;
  }

  // Map mysql:8 and mysql:9 based on environment variables
  let actualService = image;
  if (image === "mysql:8" || image === "mysql:9") {
    if (env.MYSQL_ROOT_PASSWORD === "bun") {
      actualService = "mysql_native_password"; // Has password "bun"
    } else if (env.MYSQL_ALLOW_EMPTY_PASSWORD === "yes") {
      actualService = "mysql_plain"; // No password
    } else {
      actualService = "mysql_plain"; // Default to no password
    }
  }

  if (!isDockerServiceEnabled(actualService)) {
    describe.todo(label, () => {});
    return;
  }

  (concurrent ? describe.concurrent : describe)(label, () => {
    // Create a container descriptor with stable references and a ready promise
    let readyResolver: () => void;
    let readyRejecter: (error: any) => void;
    const readyPromise = new Promise<void>((resolve, reject) => {
      readyResolver = resolve;
      readyRejecter = reject;
    });

    // Internal state that will be updated when container is ready
    let _host = "127.0.0.1";
    let _port = 0;

    // Container descriptor with live getters and ready promise
    const containerDescriptor = {
      get host() {
        return _host;
      },
      get port() {
        return _port;
      },
      ready: readyPromise,
    };

    // Kick off `ensure()` at describe-define time so a file with multiple
    // describeWithContainer blocks starts all of its containers in parallel.
    // up() de-duplicates in-flight calls per service, so two describes for
    // the same service share one `compose up`. beforeAll just awaits the
    // result so test failures still surface there.
    const startPromise = import("./docker/index.ts").then(h => h.ensure(actualService as any));
    // Surface any rejection through `ready`; without a handler the runner
    // would see an unhandled rejection before beforeAll re-throws it.
    startPromise.catch(readyRejecter!);

    beforeAll(async () => {
      const info = await startPromise;
      _host = info.host;
      _port = info.ports[servicePort];
      console.log(`Container ready via docker-compose: ${image} at ${_host}:${_port}`);
      readyResolver!();
      // Cold container start is bounded by `compose up --wait-timeout 180` plus
      // a `compose build` step; the default 5s hook timeout fires first and the
      // runner's auto-killer then SIGTERMs the in-flight compose subprocesses,
      // surfacing as bogus `Failed to start service X: ... Creating` errors.
    }, 240_000);

    fn(containerDescriptor);
  });
}

export function osSlashes(path: string) {
  return isWindows ? path.replace(/\//g, "\\") : path;
}

import * as child_process from "node:child_process";
import { basename } from "node:path";

class WriteBlockedError extends Error {
  constructor(time) {
    super("Write blocked for " + (time | 0) + "ms");
    this.name = "WriteBlockedError";
  }
}
function failTestsOnBlockingWriteCall() {
  const prop = Object.getOwnPropertyDescriptor(child_process.ChildProcess.prototype, "stdin");
  const didAttachSymbol = Symbol("kDidAttach");
  function measure(actual) {
    if (actual?.write && !actual.__proto__[didAttachSymbol]) {
      actual.__proto__[didAttachSymbol] = true;
      attachWriteMeasurement(actual);
    }
    return actual;
  }
  // spawn() assigns `stdin`. Older versions of Bun have a getter instead.
  Object.defineProperty(child_process.ChildProcess.prototype, "stdin", {
    configurable: true,
    get() {
      return measure(prop?.get?.call(this));
    },
    set(value) {
      Object.defineProperty(this, "stdin", { value: measure(value), writable: true, enumerable: true, configurable: true });
    },
  });

  function attachWriteMeasurement(stream) {
    const prop = Object.getOwnPropertyDescriptor(stream.__proto__, "write");
    if (prop) {
      Object.defineProperty(stream.__proto__, "write", {
        ...prop,
        value(chunk, encoding, cb) {
          const start = performance.now();
          const rc = prop.value.apply(this, arguments);
          const end = performance.now();
          if (end - start > 8) {
            const err = new WriteBlockedError(end - start);
            throw err;
          }
          return rc;
        },
      });
    }
  }
}

failTestsOnBlockingWriteCall();

export function dumpStats() {
  const stats = heapStats();
  const { objectTypeCounts, protectedObjectTypeCounts } = stats;
  console.log({
    objects: Object.fromEntries(Object.entries(objectTypeCounts).sort()),
    protected: Object.fromEntries(Object.entries(protectedObjectTypeCounts).sort()),
  });
}

export function fillRepeating(dstBuffer: NodeJS.TypedArray, start: number, end: number) {
  let len = dstBuffer.length, // important: use indices length, not byte-length
    sLen = end - start,
    p = sLen; // set initial position = source sequence length

  // step 2: copy existing data doubling segment length per iteration
  while (p < len) {
    if (p + sLen > len) sLen = len - p; // if not power of 2, truncate last segment
    dstBuffer.copyWithin(p, start, sLen); // internal copy
    p += sLen; // add current length to offset
    sLen <<= 1; // double length for next segment
  }
}

function makeFlatPropertyMap(opts: object) {
  // return all properties of opts as paths for nested objects with dot notation
  // like { a: { b: 1 } } => { "a.b": 1 }
  // combining names of nested objects with dot notation
  // infinitely deep
  const ret: any = {};
  function recurse(obj: object, path = "") {
    for (const [key, value] of Object.entries(obj)) {
      if (value === undefined) continue;

      if (value && typeof value === "object") {
        recurse(value, path ? `${path}.${key}` : key);
      } else {
        ret[path ? `${path}.${key}` : key] = value;
      }
    }
  }

  recurse(opts);
  return ret;
}

export function toTOMLString(opts: object) {
  // return a TOML string of the given options
  const props = makeFlatPropertyMap(opts);
  let ret = "";
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    ret += `${key} = ${JSON.stringify(value)}` + "\n";
  }
  return ret;
}

const shebang_posix = (program: string) => `#!/usr/bin/env ${program}
 `;

const shebang_windows = (program: string) => `0</* :{
   @echo off
   ${program} %~f0 %*
   exit /b %errorlevel%
 :} */0;
 `;

export function writeShebangScript(path: string, program: string, data: string) {
  if (!isWindows) {
    return writeFile(path, shebang_posix(program) + "\n" + data, { mode: 0o777 });
  } else {
    return writeFile(path + ".cmd", shebang_windows(program) + "\n" + data);
  }
}

export async function* forEachLine(iter: AsyncIterable<NodeJS.TypedArray | ArrayBufferLike>) {
  var decoder = new (require("string_decoder").StringDecoder)("utf8");
  var str = "";
  for await (const chunk of iter) {
    str += decoder.write(chunk);
    let i = str.indexOf("\n");
    while (i >= 0) {
      yield str.slice(0, i);
      str = str.slice(i + 1);
      i = str.indexOf("\n");
    }
  }

  str += decoder.end();
  {
    let i = str.indexOf("\n");
    while (i >= 0) {
      yield str.slice(0, i);
      str = str.slice(i + 1);
      i = str.indexOf("\n");
    }
  }

  if (str.length > 0) {
    yield str;
  }
}

export function joinP(...paths: string[]) {
  return join(...paths).replaceAll("\\", "/");
}

/**
 * TODO: see if this is the default behavior of node child_process APIs if so,
 * we need to do case-insensitive stuff within our Bun.spawn implementation
 *
 * Windows has case-insensitive environment variables, so sometimes an
 * object like { Path: "...", PATH: "..." } will be passed. Which one a
 * child gets depends on the other variables, but we really want the LAST
 * one to win.
 *
 * This is mostly needed if you want to override env vars, such like:
 *   env: {
 *     ...env,
 *     PATH: "my path override here",
 *   }
 * becomes
 *   env: mergeWindowEnvs([
 *     env,
 *     {
 *       PATH: "my path override here",
 *     },
 *   ])
 *
 * bunEnv spells PATH that way on every platform and does not need it for that.
 */
export function mergeWindowEnvs(envs: Record<string, string | undefined>[]) {
  const keys: Record<string, string | undefined> = {};
  const flat: Record<string, string | undefined> = {};
  for (const env of envs) {
    for (const key in env) {
      if (!env[key]) continue;
      const normalized = (keys[key.toUpperCase()] ??= key);
      flat[normalized] = env[key];
    }
  }
  return flat;
}

export function tmpdirSync(pattern: string = "bun.test."): string {
  return ownTemporaryFolder(fs.mkdtempSync(join(fs.realpathSync.native(os.tmpdir()), pattern)));
}

export async function runBunInstall(
  env: NodeJS.Dict<string>,
  cwd: string,
  options: {
    allowWarnings?: boolean;
    allowErrors?: boolean;
    expectedExitCode?: number | null;
    savesLockfile?: boolean;
    production?: boolean;
    frozenLockfile?: boolean;
    saveTextLockfile?: boolean;
    packages?: string[];
    verbose?: boolean;
  } = {},
) {
  const production = options?.production ?? false;
  const args = [bunExe(), "install"];
  if (options?.packages) {
    args.push(...options.packages);
  }
  if (production) {
    args.push("--production");
  }
  if (options?.frozenLockfile) {
    args.push("--frozen-lockfile");
  }
  if (options?.saveTextLockfile) {
    args.push("--save-text-lockfile");
  }
  if (options?.verbose) {
    args.push("--verbose");
  }
  const { stdout, stderr, exited } = Bun.spawn({
    cmd: args,
    cwd,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });
  expect(stdout).toBeDefined();
  expect(stderr).toBeDefined();
  const [err, out, exitCode] = await Promise.all([stderr.text(), stdout.text(), exited]);
  expect(err).not.toContain("panic:");
  if (!options?.allowErrors) {
    expect(err).not.toContain("error:");
  }
  if (!options?.allowWarnings) {
    expect(err).not.toContain("warn:");
  }
  if ((options?.savesLockfile ?? true) && !production && !options?.frozenLockfile) {
    expect(err).toContain("Saved lockfile");
  }
  expect(exitCode).toBe(options?.expectedExitCode ?? 0);
  return { out, err, exited };
}

export async function runBunUpdate(
  env: NodeJS.ProcessEnv,
  cwd: string,
  args?: string[],
): Promise<{ out: string[]; err: string; exitCode: number }> {
  const { stdout, stderr, exited } = Bun.spawn({
    cmd: [bunExe(), "update", ...(args ?? [])],
    cwd,
    stdout: "pipe",
    stdin: "ignore",
    stderr: "pipe",
    env,
  });

  let err = await stderr.text();
  let out = await stdout.text();
  let exitCode = await exited;
  if (exitCode !== 0) {
    console.log("stdout:", out);
    console.log("stderr:", err);
    expect().fail("bun update failed");
  }

  return { out: out.replace(/\s*\[[0-9\.]+m?s\]\s*$/, "").split(/\r?\n/), err, exitCode };
}

export async function pack(cwd: string, env: NodeJS.Dict<string>, ...args: string[]) {
  const { stdout, stderr, exited } = Bun.spawn({
    cmd: [bunExe(), "pm", "pack", ...args],
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
    env,
  });

  const err = await stderr.text();
  expect(err).not.toContain("error:");
  expect(err).not.toContain("warning:");
  expect(err).not.toContain("failed");
  expect(err).not.toContain("panic:");

  const out = await stdout.text();

  const exitCode = await exited;
  expect(exitCode).toBe(0);

  return { out, err };
}

/** Writes `<packageDir>/node_modules/.bin/<name>`: a command that prints `says`. */
export function writeBinCommand(packageDir: string, name: string, says: string) {
  const bin = join(packageDir, "node_modules", ".bin");
  fs.mkdirSync(bin, { recursive: true });
  if (isWindows) fs.writeFileSync(join(bin, `${name}.cmd`), `@echo ${says}\r\n`);
  else fs.writeFileSync(join(bin, name), `#!/bin/sh\necho ${says}\n`, { mode: 0o755 });
}

// If you need to modify, clone it
export const expiredTls = Object.freeze({
  cert: "-----BEGIN CERTIFICATE-----\nMIIDXTCCAkWgAwIBAgIJAKLdQVPy90jjMA0GCSqGSIb3DQEBCwUAMEUxCzAJBgNV\nBAYTAkFVMRMwEQYDVQQIDApTb21lLVN0YXRlMSEwHwYDVQQKDBhJbnRlcm5ldCBX\naWRnaXRzIFB0eSBMdGQwHhcNMTkwMjAzMTQ0OTM1WhcNMjAwMjAzMTQ0OTM1WjBF\nMQswCQYDVQQGEwJBVTETMBEGA1UECAwKU29tZS1TdGF0ZTEhMB8GA1UECgwYSW50\nZXJuZXQgV2lkZ2l0cyBQdHkgTHRkMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIB\nCgKCAQEA7i7IIEdICTiSTVx+ma6xHxOtcbd6wGW3nkxlCkJ1UuV8NmY5ovMsGnGD\nhJJtUQ2j5ig5BcJUf3tezqCNW4tKnSOgSISfEAKvpn2BPvaFq3yx2Yjz0ruvcGKp\nDMZBXmB/AAtGyN/UFXzkrcfppmLHJTaBYGG6KnmU43gPkSDy4iw46CJFUOupc51A\nFIz7RsE7mbT1plCM8e75gfqaZSn2k+Wmy+8n1HGyYHhVISRVvPqkS7gVLSVEdTea\nUtKP1Vx/818/HDWk3oIvDVWI9CFH73elNxBkMH5zArSNIBTehdnehyAevjY4RaC/\nkK8rslO3e4EtJ9SnA4swOjCiqAIQEwIDAQABo1AwTjAdBgNVHQ4EFgQUv5rc9Smm\n9c4YnNf3hR49t4rH4yswHwYDVR0jBBgwFoAUv5rc9Smm9c4YnNf3hR49t4rH4ysw\nDAYDVR0TBAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEATcL9CAAXg0u//eYUAlQa\nL+l8yKHS1rsq1sdmx7pvsmfZ2g8ONQGfSF3TkzkI2OOnCBokeqAYuyT8awfdNUtE\nEHOihv4ZzhK2YZVuy0fHX2d4cCFeQpdxno7aN6B37qtsLIRZxkD8PU60Dfu9ea5F\nDDynnD0TUabna6a0iGn77yD8GPhjaJMOz3gMYjQFqsKL252isDVHEDbpVxIzxPmN\nw1+WK8zRNdunAcHikeoKCuAPvlZ83gDQHp07dYdbuZvHwGj0nfxBLc9qt90XsBtC\n4IYR7c/bcLMmKXYf0qoQ4OzngsnPI5M+v9QEHvYWaKVwFY4CTcSNJEwfXw+BAeO5\nOA==\n-----END CERTIFICATE-----",
  key: "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDuLsggR0gJOJJN\nXH6ZrrEfE61xt3rAZbeeTGUKQnVS5Xw2Zjmi8ywacYOEkm1RDaPmKDkFwlR/e17O\noI1bi0qdI6BIhJ8QAq+mfYE+9oWrfLHZiPPSu69wYqkMxkFeYH8AC0bI39QVfOSt\nx+mmYsclNoFgYboqeZTjeA+RIPLiLDjoIkVQ66lznUAUjPtGwTuZtPWmUIzx7vmB\n+pplKfaT5abL7yfUcbJgeFUhJFW8+qRLuBUtJUR1N5pS0o/VXH/zXz8cNaTegi8N\nVYj0IUfvd6U3EGQwfnMCtI0gFN6F2d6HIB6+NjhFoL+QryuyU7d7gS0n1KcDizA6\nMKKoAhATAgMBAAECggEAd5g/3o1MK20fcP7PhsVDpHIR9faGCVNJto9vcI5cMMqP\n6xS7PgnSDFkRC6EmiLtLn8Z0k2K3YOeGfEP7lorDZVG9KoyE/doLbpK4MfBAwBG1\nj6AHpbmd5tVzQrnNmuDjBBelbDmPWVbD0EqAFI6mphXPMqD/hFJWIz1mu52Kt2s6\n++MkdqLO0ORDNhKmzu6SADQEcJ9Suhcmv8nccMmwCsIQAUrfg3qOyqU4//8QB8ZM\njosO3gMUesihVeuF5XpptFjrAliPgw9uIG0aQkhVbf/17qy0XRi8dkqXj3efxEDp\n1LSqZjBFiqJlFchbz19clwavMF/FhxHpKIhhmkkRSQKBgQD9blaWSg/2AGNhRfpX\nYq+6yKUkUD4jL7pmX1BVca6dXqILWtHl2afWeUorgv2QaK1/MJDH9Gz9Gu58hJb3\nymdeAISwPyHp8euyLIfiXSAi+ibKXkxkl1KQSweBM2oucnLsNne6Iv6QmXPpXtro\nnTMoGQDS7HVRy1on5NQLMPbUBQKBgQDwmN+um8F3CW6ZV1ZljJm7BFAgNyJ7m/5Q\nYUcOO5rFbNsHexStrx/h8jYnpdpIVlxACjh1xIyJ3lOCSAWfBWCS6KpgeO1Y484k\nEYhGjoUsKNQia8UWVt+uWnwjVSDhQjy5/pSH9xyFrUfDg8JnSlhsy0oC0C/PBjxn\nhxmADSLnNwKBgQD2A51USVMTKC9Q50BsgeU6+bmt9aNMPvHAnPf76d5q78l4IlKt\nwMs33QgOExuYirUZSgjRwknmrbUi9QckRbxwOSqVeMOwOWLm1GmYaXRf39u2CTI5\nV9gTMHJ5jnKd4gYDnaA99eiOcBhgS+9PbgKSAyuUlWwR2ciL/4uDzaVeDQKBgDym\nvRSeTRn99bSQMMZuuD5N6wkD/RxeCbEnpKrw2aZVN63eGCtkj0v9LCu4gptjseOu\n7+a4Qplqw3B/SXN5/otqPbEOKv8Shl/PT6RBv06PiFKZClkEU2T3iH27sws2EGru\nw3C3GaiVMxcVewdg1YOvh5vH8ZVlxApxIzuFlDvnAoGAN5w+gukxd5QnP/7hcLDZ\nF+vesAykJX71AuqFXB4Wh/qFY92CSm7ImexWA/L9z461+NKeJwb64Nc53z59oA10\n/3o2OcIe44kddZXQVP6KTZBd7ySVhbtOiK3/pCy+BQRsrC7d71W914DxNWadwZ+a\njtwwKjDzmPwdIXDSQarCx0U=\n-----END PRIVATE KEY-----",
  passphrase: "1234",
});

// openssl req -x509 -nodes -days 3650 -newkey rsa:2048 \
// -keyout localhost.key \
// -out localhost.crt \
// -subj "/C=US/ST=CA/L=San Francisco/O=Oven/OU=Team Bun/CN=server-bun" \
// -addext "subjectAltName = DNS:localhost,IP:127.0.0.1,IP:::1"
// notAfter=Sep  4 03:00:49 2035 GMT
export const tls = Object.freeze({
  cert: "-----BEGIN CERTIFICATE-----\nMIID4jCCAsqgAwIBAgIUcaRq6J/YF++Bo01Zc+HeQvCbnWMwDQYJKoZIhvcNAQEL\nBQAwaTELMAkGA1UEBhMCVVMxCzAJBgNVBAgMAkNBMRYwFAYDVQQHDA1TYW4gRnJh\nbmNpc2NvMQ0wCwYDVQQKDARPdmVuMREwDwYDVQQLDAhUZWFtIEJ1bjETMBEGA1UE\nAwwKc2VydmVyLWJ1bjAeFw0yNTA5MDYwMzAwNDlaFw0zNTA5MDQwMzAwNDlaMGkx\nCzAJBgNVBAYTAlVTMQswCQYDVQQIDAJDQTEWMBQGA1UEBwwNU2FuIEZyYW5jaXNj\nbzENMAsGA1UECgwET3ZlbjERMA8GA1UECwwIVGVhbSBCdW4xEzARBgNVBAMMCnNl\ncnZlci1idW4wggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQDlYzosgRgX\nHL6vMh1V0ERFhsvlZrtRojSw6tafr3SQBphU793/rGiYZlL/lJ9HIlLkx9JMbuTj\nNm5U2eRwHiTQIeWD4aCIESwPlkdaVYtC+IOj55bJN8xNa7h5GyJwF7PnPetAsKyE\n8DMBn1gKMhaIis7HHOUtk4/K3Y4peU44d04z0yPt6JtY5Sbvi1E7pGX6T/2c9sHs\ndIDeDctWnewpXXs8zkAla0KNWQfpDnpS53wxAfStTA4lSrA9daxC7hZopQlLxFIb\nJk+0BLbEsXtrJ54T5iguHk+2MDVAy4MOqP9XbKV7eGHk73l6+CSwmHyHBxh4ChxR\nQeT5BP0MUTn1AgMBAAGjgYEwfzAdBgNVHQ4EFgQUw7nEnh4uOdZVZUapQzdAUaVa\nAn0wHwYDVR0jBBgwFoAUw7nEnh4uOdZVZUapQzdAUaVaAn0wDwYDVR0TAQH/BAUw\nAwEB/zAsBgNVHREEJTAjgglsb2NhbGhvc3SHBH8AAAGHEAAAAAAAAAAAAAAAAAAA\nAAEwDQYJKoZIhvcNAQELBQADggEBAEA8r1fvDLMSCb8bkAURpFk8chn8pl5MChzT\nYUDaLdCCBjPXJkSXNdyuwS+T/ljAGyZbW5xuDccCNKltawO4CbyEXUEZbYr3w9eq\nj8uqymJPhFf0O1rKOI2han5GBCgHwG13QwKI+4uu7390nD+TlzLOhxFfvOG7OadH\nQNMNLNyldgF4Nb8vWdz0FtQiGUIrO7iq4LFhhd1lCxe0q+FAYSEYcc74WtF/Yo8V\nJQauXuXyoP5FqLzNt/yeNQhceyIXJGKCsjr5/bASBmVlCwgRfsD3jpG37L8YCJs1\nL4WEikcY4Lzb2NF9e94IyZdQsRqd9DFBF5zP013MSUiuhiow32k=\n-----END CERTIFICATE-----\n",
  key: "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDlYzosgRgXHL6v\nMh1V0ERFhsvlZrtRojSw6tafr3SQBphU793/rGiYZlL/lJ9HIlLkx9JMbuTjNm5U\n2eRwHiTQIeWD4aCIESwPlkdaVYtC+IOj55bJN8xNa7h5GyJwF7PnPetAsKyE8DMB\nn1gKMhaIis7HHOUtk4/K3Y4peU44d04z0yPt6JtY5Sbvi1E7pGX6T/2c9sHsdIDe\nDctWnewpXXs8zkAla0KNWQfpDnpS53wxAfStTA4lSrA9daxC7hZopQlLxFIbJk+0\nBLbEsXtrJ54T5iguHk+2MDVAy4MOqP9XbKV7eGHk73l6+CSwmHyHBxh4ChxRQeT5\nBP0MUTn1AgMBAAECggEABtPvC5uVGr0DjQX2GxONsK8cOxoVec7U+C4pUMwBcXcM\nyjxwlHdujpi/IDXtjsm+A2rSPu2vGPdKDfMFanPvPxW/Ne99noc6U0VzHsR8lnP8\nwSB328nyJhzOeyZcXk9KTtgIPF7156gZsJLsZTNL+ej90i3xQWvKxCxXmrLuad5O\nz/TrgZkC6wC3fgj1d3e8bMljQ7tLxbshJMYVI5o6RFTxy84DLI+rlvPkf7XbiMPf\n2lsm4jcJKvfx+164HZJ9QVlx8ncqOHAnGvxb2xHHfqv4JAbz615t7yRvtaw4Paj5\n6kQSf0VWnsVzgxNJWvnUZym/i/Qf5nQafjChCyKOEQKBgQD9f4SkvJrp/mFKWLHd\nkDvRpSIIltfJsa5KShn1IHsQXFwc0YgyP4SKQb3Ckv+/9UFHK9EzM+WlPxZi7ZOS\nhsWhIfkI4c4ORpxUQ+hPi0K2k+HIY7eYyONqDAzw5PGkKBo3mSGMHDXYywSqexhB\nCCMHuHdMhwyHdz4PWYOK3C2VMQKBgQDnpsrHK7lM9aVb8wNhTokbK5IlTSzH/5oJ\nlAVu6G6H3tM5YQeoDXztbZClvrvKU8DU5UzwaC+8AEWQwaram29QIDpAI3nVQQ0k\ndmHHp/pCeADdRG2whaGcl418UJMMv8AUpWTRm+kVLTLqfTHBC0ji4NlCQMHCUCfd\nU8TeUi5QBQKBgQDvJNd7mboDOUmLG7VgMetc0Y4T0EnuKsMjrlhimau/OYJkZX84\n+BcPXwmnf4nqC3Lzs3B9/12L0MJLvZjUSHQ0mJoZOPxtF0vvasjEEbp0B3qe0wOn\nDQ0NRCUJNNKJbJOfE8VEKnDZ/lx+f/XXk9eINwvElDrLqUBQtr+TxjbyYQKBgAxQ\nlZ8Y9/TbajsFJDzcC/XhzxckjyjisbGoqNFIkfevJNN8EQgiD24f0Py+swUChtHK\njtiI8WCxMwGLCiYs9THxRKd8O1HW73fswy32BBvcfU9F//7OW9UTSXY+YlLfLrrq\nP/3UqAN0L6y/kxGMJAfLpEEdaC+IS1Y8yc531/ZxAoGASYiasDpePtmzXklDxk3h\njEw64QAdXK2p/xTMjSeTtcqJ7fvaEbg+Mfpxq0mdTjfbTdR9U/nzAkwS7OoZZ4Du\nueMVls0IVqcNnBtikG8wgdxN27b5JPXS+GzQ0zDSpWFfRPZiIh37BAXr0D1voluJ\nrEHkcals6p7hL98BoxjFIvA=\n-----END PRIVATE KEY-----\n",
});

export const invalidTls = Object.freeze({
  cert: "-----BEGIN CERTIFICATE-----\nBQAwaTELMAkGA1UEBhMCVVMxCzAJBgNVBAgMAkNBMRYwFAYDVQQHDA1TYW4gRnJh\nBQAwaTELMAkGA1UEBhMCVVMxCzAJBgNVBAgMAkNBMRYwFAYDVQQHDA1TYW4gRnJh\nbmNpc2NvMQ0wCwYDVQQKDARPdmVuMREwDwYDVQQLDAhUZWFtIEJ1bjETMBEGA1UE\nAwwKc2VydmVyLWJ1bjAeFw0yNTAyMDQwNDUyNTdaFw0yNzAyMDQwNDUyNTdaMGkx\nCzAJBgNVBAYTAlVTMQswCQYDVQQIDAJDQTEWMBQGA1UEBwwNU2FuIEZyYW5jaXNj\nbzENMAsGA1UECgwET3ZlbjERMA8GA1UECwwIVGVhbSBCdW4xEzARBgNVBAMMCnNl\ncnZlci1idW4wggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEKAoIBAQC1rZqCnASs\nHPzPjs/mls+z3qTl6OsCNI+kTsA23/+ZkvtBe7EI+9LfV1Sy4MF66ZovR0UgeJUB\nlL7ExadXkfZJS0N6LEAIyEMQI0cpILv3i6sJCcRwHV7X7N55lkUdsJtQ3fSKsyn9\nPDWJGVdwtRjdod3XyevYcx5NLGZOF/4KJmR4eNkX8ycG8zvW/srPHHE95/+k/5Wo\n/RrS+OLl+bgVznxmXtnFMdbYvJ1RLyipCED2P569NWXAgCzYESX2tqLr20R8ca8Q\niTcXXijY1Wq+pVR5NhIckt+zyZlUQ5IT3DvAQn4aW30wA514k1AKDKQjtxdRzVmV\nGDOTOzAlpmeZAgMBAAGjTzBNMCwGA1UdEQQlMCOCCWxvY2FsaG9zdIcEfwAAAYcQ\nAAAAAAAAAAAAAAAAAAAAATAdBgNVHQ4EFgQUkgeZUw9BZc/9mxAym4BjaVYhHoow\nDQYJKoZIhvcNAQELBQADggEBAJGQomt68rO1wuhHaG355kGaIsTsoUJgs7VAKNI2\n0/vtMKODX2Zo2BHhiI1wSH751IySqWbGYCvXl6QrsV5tD/jdIYKvyXLFmV0KgQSY\nkZ91sde4jIiiqL5h03GJSUydCl4SE1A1H8Ht41NYoyVaWVPzv5lprt654vpRPbPq\nYBQTWSFcYkmGnza/tRALUftM5U3yKOTQ8sKH/eKGC9KU0DI5pZ2XAxrIyvrJZMm1\n0WwWTrO0KlXN8N9v8tVCVm7g6mYug4HEADQ4kymyfwM6mPY1EmsGy36KOqCRUtUR\n+jmAZr9m+l+27GxR9zjxoLWHkARuWZM/hL//u90cNfNDRgQ=\n-----END CERTIFICATE-----\n",
  key: "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC1rZqCnASsHPzP\njs/mls+z3qTl6OsCNI+kTsA23/+ZkvtBe7EI+9LfV1Sy4MF66ZovR0UgeJUBlL7E\nxadXkfZJS0N6LEAIyEMQI0cpILv3i6sJCcRwHV7X7N55lkUdsJtQ3fSKsyn9PDWJ\nGVdwtRjdod3XyevYcx5NLGZOF/4KJmR4eNkX8ycG8zvW/srPHHE95/+k/5Wo/RrS\n+OLl+bgVznxmXtnFMdbYvJ1RLyipCED2P569NWXAgCzYESX2tqLr20R8ca8QiTcX\nXijY1Wq+pVR5NhIckt+zyZlUQ5IT3DvAQn4aW30wA514k1AKDKQjtxdRzVmVGDOT\nOzAlpmeZAgMBAAECggEANW6F2zTckOwDlF2pmmUvV/S6pZ1/hIoF1uqMUHdHmpim\nSaeBtSUu6x2pnORKMwaCILaCx55/IFRpWMDSywf0GbFHeqaJ/Ks9QgFGG/vzHEZY\n+pMDUX/p1XJmKfc+g5Fd1IY6thIkXsR28EfiNhUk54YEE0NhGCsfNc5BlmUrAzuw\nSevCkbChsZzLoasskt5hgWOb1wT757xDrOOss3LXvwaFkMXANQHiaGWxSpmyXTVf\nmtIX4wpN2K5BQxRBV6xmRaBBp7fWJlbqvV67wwh2cxIAyvQ68VVVHTbfv44TUw62\nyCKle6hSLi/OnMr1FJv16Ez+K3lUIkYE0nTYIvQkYwKBgQD34Nwy0U8WcHcOSbU1\nMIREfvPNYfl/hH94wmLyKZWhpqOfqgrUg+19+n9TXw4DGdO7lwAzz+ud7TImbGDI\n+1cb9/FxTK5cRwICTLC+Pse6pVkKUvPdil/TfHZBJP1jeIMGMDVi0fcGv97LxrHV\nJGQwA5x1nHGHl0JrENRqm3M2NwKBgQC7oXkWb0s2C8ANI14gz+q/2EmTSJxxrzXR\nz5EQk87PmPfkY4I1T8vKFcaiJynyReLwpYTip2WYGqc7qAO9oLwmA+d/NMOBI2sg\noEn154Q9zvr3jqIgu9/AapEgEDlA+v18veoIz3bae6wu57lpGvGtCoQLBS6q2UZg\n3zFI3BJorwKBgDz4WjFFuqZSU3Z4OtIydNZEQ8Oo7a2n8ZLKfXwDLoLsciK7uJ49\nNRVfoCHpp5CrsaDaq3oTEmluBn/c+JF3AR4oBoNP0TNxY9Uc9/xThN0r/pLDhKhh\neOCUJKIxbwIgilnjUb5U1uYaG7sTzHoY0Wvd94YWTPaFBhk/sn/mbJhRAoGAA+/E\nWZsmKdEfS2dFj0ytcS75hDSOy7fQWkGPmphvS127Pbh0v+eXr/q6+yX1NFcRBtmC\nKzs133YXsiG5Sl439Fg6oCmcPHZgxgN26cjctmtESrNcZXFrpV7XAqQ0f0+Ex/w4\nD81Cghz8JNPJyRG+plHFKXIHY6BBYMDuCMhNPpMCgYEA1BVG5scNtmBE3SaRns2G\npKgWiwmzPDTqwf3R0rgkHQroZUIz616jLgKXIVMBPaq/771uq+hzJZro9sNcNL8p\n9PkLRr4V4KtUSqkjvitU68vMM1qxtO9NVwCI5u3wicVC5mMqcH8FN+sO/5/jIPBl\nO/qEOVDlCuYtURcnh/Oz1cE=\n-----END PRIVATE KEY-----\n",
});

export function disableAggressiveGCScope() {
  const gc = Bun.unsafe.gcAggressionLevel(0);
  return {
    [Symbol.dispose]() {
      Bun.unsafe.gcAggressionLevel(gc);
    },
  };
}

interface BunHarnessTestMatchers {
  toBeLatin1String(): void;
  toBeUTF16String(): void;
  toHaveTestTimedOutAfter(expected: number): void;
  toBeBinaryType(expected: keyof typeof binaryTypes): void;
  /** Asserts that a {@link BunRunResult} exited with code 0 and empty stderr. */
  toSpawn(expectedStdout?: string): void;
  toThrowWithCode(cls: CallableFunction, code: string): void;
  toThrowWithCodeAsync(cls: CallableFunction, code: string): Promise<void>;
  toMatchNodeModulesAt(root: string): Promise<void>;
  toHaveBins(expectedBins: string[]): void;
  toBeValidBin(expectedLinkPath: string): void;
  toBeWorkspaceLink(expectedLinkPath: string): void;
}

declare module "bun:test" {
  interface Matchers<T> extends BunHarnessTestMatchers {}
  interface AsymmetricMatchers extends BunHarnessTestMatchers {}
}

/**
 * Set `NODE_TLS_REJECT_UNAUTHORIZED` for a scope.
 */
export function rejectUnauthorizedScope(value: boolean) {
  const original_rejectUnauthorized = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = value ? "1" : "0";
  return {
    [Symbol.dispose]() {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = original_rejectUnauthorized;
    },
  };
}

let networkInterfaces: any;

function isIP(type: "IPv4" | "IPv6") {
  if (!networkInterfaces) {
    networkInterfaces = os.networkInterfaces();
  }
  for (const networkInterface of Object.values(networkInterfaces)) {
    for (const { family } of networkInterface as any[]) {
      if (family === type) {
        return true;
      }
    }
  }
  return false;
}

export function isIPv6() {
  // FIXME: AWS instances on Linux for Buildkite are not setup with IPv6
  if (isBuildKite && isLinux) {
    return false;
  }
  return isIP("IPv6");
}

export function isIPv4() {
  return isIP("IPv4");
}

let glibcVersion: string | undefined;

export function getGlibcVersion() {
  if (glibcVersion || !isLinux) {
    return glibcVersion;
  }
  try {
    const { header } = process.report!.getReport() as any;
    const { glibcVersionRuntime: version } = header;
    if (typeof version === "string") {
      return (glibcVersion = version);
    }
  } catch (error) {
    console.warn("Failed to detect glibc version", error);
  }
}

export function isGlibcVersionAtLeast(version: string): boolean {
  const glibcVersion = getGlibcVersion();
  if (!glibcVersion) {
    return false;
  }
  // glibc reports two parts ("2.39"), which is not a semver version: satisfies() answers false for it.
  const semver = /^\d+\.\d+$/.test(glibcVersion) ? `${glibcVersion}.0` : glibcVersion;
  return Bun.semver.satisfies(semver, `>=${version}`);
}

let macOSVersion: string | undefined;

export function getMacOSVersion(): string | undefined {
  if (macOSVersion || !isMacOS) {
    return macOSVersion;
  }
  try {
    const { stdout } = Bun.spawnSync({
      cmd: ["sw_vers", "-productVersion"],
    });
    return (macOSVersion = stdout.toString().trim());
  } catch (error) {
    console.warn("Failed to detect macOS version:", error);
  }
}

export function isMacOSVersionAtLeast(minVersion: number): boolean {
  const macOSVersion = getMacOSVersion();
  if (!macOSVersion) {
    return false;
  }
  return parseFloat(macOSVersion) >= minVersion;
}

export function readableStreamFromArray(array) {
  return new ReadableStream({
    pull(controller) {
      for (let entry of array) {
        controller.enqueue(entry);
      }
      controller.close();
    },
  });
}

let hasGuardMalloc = -1;
export function forceGuardMalloc(env) {
  if (process.platform !== "darwin") {
    return;
  }

  if (hasGuardMalloc === -1) {
    hasGuardMalloc = Number(fs.existsSync("/usr/lib/libgmalloc.dylib"));
  }

  if (hasGuardMalloc === 1) {
    env.DYLD_INSERT_LIBRARIES = "/usr/lib/libgmalloc.dylib";
    env.MALLOC_PROTECT_BEFORE = "1";
    env.MallocScribble = "1";
    env.MallocGuardEdges = "1";
    env.MALLOC_FILL_SPACE = "1";
    env.MALLOC_STRICT_SIZE = "1";
  } else {
    console.warn("Guard malloc is not available on this platform for some reason.");
  }
}

/**
 * Inside a `describe.concurrent`: no more than `count` of its tests are under way. A test takes its slot in
 * `beforeEach`, where its own timeout is not running yet.
 */
export function testsAtOnce(count: number): void {
  const waiting: (() => void)[] = [];
  beforeEach(async () => {
    if (count > 0) count--;
    else await new Promise<void>(resolve => waiting.push(resolve));
  }, Infinity);
  afterEach(() => {
    const next = waiting.shift();
    if (next) next();
    else count++;
  });
}

/**
 * Gets a secret from the environment.
 *
 * In Buildkite, secrets must be retrieved using the `buildkite-agent secret get` command
 * and are not available as an environment variable.
 */
export function getSecret(name: string): string | undefined {
  let value = process.env[name]?.trim();

  // When not running in CI, allow the secret to be missing.
  if (!isCI) {
    return value;
  }

  // In Buildkite, secrets must be retrieved using the `buildkite-agent secret get` command
  if (!value && isBuildKite) {
    const { exitCode, stdout } = spawnSync({
      cmd: ["buildkite-agent", "secret", "get", name],
      stdout: "pipe",
      env: ciEnv,
      stderr: "inherit",
    });
    if (exitCode === 0) {
      value = stdout.toString().trim();
    }
  }

  // Throw an error if the secret is not found, so the test fails in CI.
  if (!value) {
    let hint;
    if (isBuildKite) {
      hint = `Create a secret with the name "${name}" in the Buildkite UI.
https://buildkite.com/docs/pipelines/security/secrets/buildkite-secrets`;
    } else {
      hint = `Define an environment variable with the name "${name}".`;
    }

    throw new Error(`Secret not found: ${name}\n${hint}`);
  }

  // Set the secret in the environment so that it can be used in tests.
  process.env[name] = value;

  return value;
}

export function assertManifestsPopulated(absCachePath: string, registryUrl: string) {
  const { npm_manifest_test_helpers } = require("bun:internal-for-testing");
  const { parseManifest } = npm_manifest_test_helpers;

  for (const file of fs.readdirSync(absCachePath)) {
    if (!file.endsWith(".npm")) continue;

    const manifest = parseManifest(join(absCachePath, file), registryUrl);
    expect(manifest.versions.length).toBeGreaterThan(0);
  }
}

// Make it easier to run some node tests. Node's --expose-gc gc() is a
// synchronous full collection, so force must default to true here: a bare
// Bun.gc would take the async path, whose conservative scan can land on a
// stack state that pins dead objects forever under gc()-polling loops.
Object.defineProperty(globalThis, "gc", {
  value: function gc(force: boolean | { execution?: string } = true) {
    if (typeof force === "object" && force?.execution === "async") return Promise.resolve(void Bun.gc(true));
    return Bun.gc(!!force);
  },
  writable: true,
  enumerable: false,
  configurable: true,
});

export function waitForFileToExist(path: string, interval_ms: number) {
  while (!fs.existsSync(path)) {
    sleepSync(interval_ms);
  }
}

/** Linux only. `state` is the third field of `/proc/<pid>/task/<tid>/stat`: "T" is stopped, "Z" is a zombie. */
export async function untilEveryThreadIs(state: string, pid: number) {
  const states = () =>
    fs.readdirSync(`/proc/${pid}/task`).map((tid, _, listed) => {
      try {
        const stat = fs.readFileSync(`/proc/${pid}/task/${tid}/stat`, "utf8");
        const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        // The listing ends early at a thread that goes away meanwhile.
        return Number(fields[17]) === listed.length ? fields[0] : "?";
      } catch {
        return "X";
      }
    });
  const deadline = performance.now() + 30_000;
  while (states().some(other => other !== state)) {
    if (performance.now() > deadline) throw new Error(`threads of ${pid}: ${states()}`);
    await Bun.sleep(1);
  }
}

export function libcPathForDlopen() {
  switch (process.platform) {
    case "linux":
      switch (libcFamily) {
        case "glibc":
          return "libc.so.6";
        case "musl":
          return "/usr/lib/libc.so";
      }
    case "darwin":
      return "libc.dylib";
    case "android":
      return "libc.so";
    case "freebsd":
      return "libc.so.7";
    default:
      throw new Error(`libcPathForDlopen: unsupported platform ${process.platform}`);
  }
}

export function cwdScope(cwd: string) {
  const original = process.cwd();
  process.chdir(cwd);
  return {
    [Symbol.dispose]() {
      process.chdir(original);
    },
  };
}

export function rmScope(path: string) {
  return {
    [Symbol.dispose]() {
      fs.rmSync(path, { recursive: true, force: true });
    },
  };
}

export function textLockfile(version: number, pkgs: any): string {
  return JSON.stringify({
    lockfileVersion: version,
    configVersion: 1,
    ...pkgs,
  });
}

/**
 * Builds the gzipped tarball GitHub serves for `/repos/<owner>/<repo>/tarball/<ref>`: one
 * root directory, which GitHub names `<owner>-<repo>-<short sha>`, with the repository's
 * files inside it. `bun install` reads the dependency's resolved commit (the lockfile's
 * third tuple element and the installed `.bun-tag`) from the archive's first entry, which
 * is why the root directory gets an entry of its own ahead of the files.
 *
 * Serve the bytes from a local server and pass its URL as `GITHUB_API_URL` to install
 * `owner/repo#ref` dependencies without contacting api.github.com.
 */
export function githubTarball(rootDir: string, files: Record<string, string | Uint8Array>) {
  const entries: Record<string, string | Uint8Array> = { [`${rootDir}/`]: "" };
  for (const [path, contents] of Object.entries(files)) entries[`${rootDir}/${path}`] = contents;
  return new Bun.Archive(entries, { compress: "gzip" }).bytes();
}

/**
 * A git repository on disk standing in for one on a real host, for the cases whose point is the specifier
 * (`bitbucket:user/repo`, `git@github.com:user/repo.git`): bun has to turn it into one of `cloneUrls`, which git then
 * rewrites to the local repository (`url.<base>.insteadOf`). A bun spawned with the returned `env` cannot reach the
 * host: git refuses every transport but `file`, so a clone URL that is not listed fails.
 */
export async function hostedGitRepository(cloneUrls: string[], files: Record<string, string>) {
  const dir = tempDir("git-dep-hosted", files);
  const git = async (...args: string[]) => {
    await using proc = Bun.spawn({
      cmd: ["git", ...args],
      cwd: String(dir),
      env: {
        ...bunEnv,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (exitCode !== 0) throw new Error(`git ${args.join(" ")} exited with ${exitCode}: ${stderr}`);
    return stdout.trim();
  };
  await git("-c", "init.defaultBranch=main", "init", "--quiet");
  await git("add", "-A", "--force");
  await git("-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "init");
  const key = `url.${Bun.pathToFileURL(String(dir)).href}.insteadOf`;
  const config: Record<string, string> = { GIT_ALLOW_PROTOCOL: "file", GIT_CONFIG_COUNT: `${cloneUrls.length}` };
  cloneUrls.forEach((url, i) => {
    config[`GIT_CONFIG_KEY_${i}`] = key;
    config[`GIT_CONFIG_VALUE_${i}`] = url;
  });
  return {
    /** Of its only commit. */
    sha: await git("rev-parse", "HEAD"),
    env: { ...bunEnv, ...config },
    [Symbol.dispose]: () => dir[Symbol.dispose](),
  };
}

export async function readdirSorted(path: string): Promise<string[]> {
  const results = await readdir(path);
  results.sort();
  return results;
}

/**
 * Helper function for making automatically lazily-executed promises.
 *
 * The difference is that the promise has not already started to be evaluated when it is created,
 * only when you await it does it execute the function.
 *
 * @example
 * ```ts
 * function createMyFixture() {
 *   return {
 *     start: lazyPromiseLike(() => fetch("https://example.com")),
 *     stop: lazyPromiseLike(() => fetch("https://example.com")),
 *   }
 * }
 *
 * const { start, stop } = createMyFixture();
 *
 * await start; // Calls only the start function
 * ```
 *
 * @param fn A function to make lazily evaluated.
 * @returns A promise-like object that will evaluate the function when `then` is called.
 */
export function lazyPromiseLike<T>(fn: () => Promise<T>): PromiseLike<T> {
  let p: Promise<T>;

  return {
    then(onfulfilled, onrejected) {
      if (!p) {
        p = fn();
      }
      return p.then(onfulfilled, onrejected);
    },
  };
}

export async function gunzipJsonRequest(req: Request) {
  const buf = await req.arrayBuffer();
  const inflated = Bun.gunzipSync(buf);
  const body = JSON.parse(Buffer.from(inflated).toString("utf-8"));
  return body;
}
/**
 * HTML content from example.com, used as a test fixture to replace
 * external calls to example.com with local server responses.
 */
export const exampleHtml = Buffer.from(
  "PCFkb2N0eXBlIGh0bWw+CjxodG1sPgogIDxoZWFkPgogICAgPHRpdGxlPkV4YW1wbGUgRG9tYWluPC90aXRsZT4KCiAgICA8bWV0YSBjaGFyc2V0PSJ1dGYtOCIgLz4KICAgIDxtZXRhIGh0dHAtZXF1aXY9IkNvbnRlbnQtdHlwZSIgY29udGVudD0idGV4dC9odG1sOyBjaGFyc2V0PXV0Zi04IiAvPgogICAgPG1ldGEgbmFtZT0idmlld3BvcnQiIGNvbnRlbnQ9IndpZHRoPWRldmljZS13aWR0aCwgaW5pdGlhbC1zY2FsZT0xIiAvPgogICAgPHN0eWxlIHR5cGU9InRleHQvY3NzIj4KICAgICAgYm9keSB7CiAgICAgICAgYmFja2dyb3VuZC1jb2xvcjogI2YwZjBmMjsKICAgICAgICBtYXJnaW46IDA7CiAgICAgICAgcGFkZGluZzogMDsKICAgICAgICBmb250LWZhbWlseToKICAgICAgICAgIC1hcHBsZS1zeXN0ZW0sIHN5c3RlbS11aSwgQmxpbmtNYWNTeXN0ZW1Gb250LCAiU2Vnb2UgVUkiLCAiT3BlbiBTYW5zIiwgIkhlbHZldGljYSBOZXVlIiwgSGVsdmV0aWNhLCBBcmlhbCwKICAgICAgICAgIHNhbnMtc2VyaWY7CiAgICAgIH0KICAgICAgZGl2IHsKICAgICAgICB3aWR0aDogNjAwcHg7CiAgICAgICAgbWFyZ2luOiA1ZW0gYXV0bzsKICAgICAgICBwYWRkaW5nOiAyZW07CiAgICAgICAgYmFja2dyb3VuZC1jb2xvcjogI2ZkZmRmZjsKICAgICAgICBib3JkZXItcmFkaXVzOiAwLjVlbTsKICAgICAgICBib3gtc2hhZG93OiAycHggM3B4IDdweCAycHggcmdiYSgwLCAwLCAwLCAwLjAyKTsKICAgICAgfQogICAgICBhOmxpbmssCiAgICAgIGE6dmlzaXRlZCB7CiAgICAgICAgY29sb3I6ICMzODQ4OGY7CiAgICAgICAgdGV4dC1kZWNvcmF0aW9uOiBub25lOwogICAgICB9CiAgICAgIEBtZWRpYSAobWF4LXdpZHRoOiA3MDBweCkgewogICAgICAgIGRpdiB7CiAgICAgICAgICBtYXJnaW46IDAgYXV0bzsKICAgICAgICAgIHdpZHRoOiBhdXRvOwogICAgICAgIH0KICAgICAgfQogICAgPC9zdHlsZT4KICA8L2hlYWQ+CgogIDxib2R5PgogICAgPGRpdj4KICAgICAgPGgxPkV4YW1wbGUgRG9tYWluPC9oMT4KICAgICAgPHA+CiAgICAgICAgVGhpcyBkb21haW4gaXMgZm9yIHVzZSBpbiBpbGx1c3RyYXRpdmUgZXhhbXBsZXMgaW4gZG9jdW1lbnRzLiBZb3UgbWF5IHVzZSB0aGlzIGRvbWFpbiBpbiBsaXRlcmF0dXJlIHdpdGhvdXQKICAgICAgICBwcmlvciBjb29yZGluYXRpb24gb3IgYXNraW5nIGZvciBwZXJtaXNzaW9uLgogICAgICA8L3A+CiAgICAgIDxwPjxhIGhyZWY9Imh0dHBzOi8vd3d3LmlhbmEub3JnL2RvbWFpbnMvZXhhbXBsZSI+TW9yZSBpbmZvcm1hdGlvbi4uLjwvYT48L3A+CiAgICA8L2Rpdj4KICA8L2JvZHk+CjwvaHRtbD4K",
  "base64",
).toString();
/**
 * Creates a local HTTP or HTTPS server serving example.com HTML content.
 * Useful for testing without external network calls.
 *
 * @param protocol - Protocol to use: "https" (default) or "http"
 * @returns Object with server URL, optional CA cert, server instance, and cleanup methods
 *
 * @example
 * ```ts
 * const site = exampleSite("http");
 * const response = await fetch(site.url);
 * site.stop();
 * ```
 *
 * @example Using disposal pattern
 * ```ts
 * using site = exampleSite();
 * await fetch(site.url, { tls: { ca: site.ca } });
 * // server automatically stopped when scope exits
 * ```
 */
export function exampleSite(protocol: "https" | "http" = "https") {
  const server = Bun.serve({
    port: 0,
    tls: protocol === "https" ? tls : undefined,
    hostname: "127.0.0.1",
    fetch(req) {
      return new Response(exampleHtml, {
        headers: {
          "Content-Type": "text/html",
        },
      });
    },
  });
  return {
    url: server.url,
    ca: protocol === "https" ? tls.cert : undefined,
    server,
    stop() {
      return server.stop(true);
    },
    async [Symbol.asyncDispose]() {
      await server.stop(true);
    },
  };
}
export function normalizeBunSnapshot(snapshot: string, optionalDir?: string) {
  if (optionalDir) {
    snapshot = snapshot
      .replaceAll(fs.realpathSync.native(optionalDir).replaceAll("\\", "/"), "<dir>")
      .replaceAll(optionalDir, "<dir>");
  }

  // Remove timestamps from test result lines that start with (pass), (fail), (skip), or (todo)
  snapshot = snapshot.replace(/^((?:pass|fail|skip|todo)\) .+) \[[\d.]+\s?m?s\]$/gm, "$1");

  return (
    snapshot
      .replaceAll("\r\n", "\n")
      .replaceAll("\\", "/")
      .replaceAll(fs.realpathSync.native(process.cwd()).replaceAll("\\", "/"), "<cwd>")
      .replaceAll(fs.realpathSync.native(os.tmpdir()).replaceAll("\\", "/"), "<tmp>")
      .replaceAll(fs.realpathSync.native(os.homedir()).replaceAll("\\", "/"), "<home>")
      // look for [\d\d ms] or [\d\d s] with optional periods
      .replace(/\s\[[\d.]+\s?m?s\]/gm, "")
      .replace(/^\[[\d.]+\s?m?s\]/gm, "")
      // line numbers in stack traces like at FunctionName (NN:NN)
      // it must specifically look at the stacktrace format
      .replace(/^\s+at (.*?)\(.*?:\d+(?::\d+)?\)/gm, "    at $1(file:NN:NN)")
      // Handle version strings in error messages like "Bun v1.2.21+revision (platform arch)"
      // This needs to come before the other version replacements
      .replace(/Bun v[\d.]+(?:-[\w.]+)?(?:\+[\w]+)?(?:\s+\([^)]+\))?/g, "Bun v<bun-version>")
      .replaceAll(Bun.version_with_sha, "<version> (<revision>)")
      .replaceAll(Bun.revision, "<revision>")
      .trim()
  );
}

export function nodeModulesPackages(nodeModulesPath: string): string {
  const packages: string[] = [];

  function scanDirectory(dir: string, relativePath: string = "") {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = join(dir, entry.name);

        if (entry.isDirectory()) {
          if (entry.name === ".bun-cache") {
            // Skip .bun-cache directories
            continue;
          }

          const newRelativePath = relativePath ? `${relativePath}/${entry.name}` : entry.name;

          // Check if this directory contains a package.json
          const packageJsonPath = join(fullPath, "package.json");
          if (fs.existsSync(packageJsonPath)) {
            try {
              const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
              const name = packageJson.name || "unknown";
              const version = packageJson.version || "unknown";
              packages.push(`${newRelativePath}/${name}@${version}`);
            } catch {
              // If package.json is invalid, still include the path
              packages.push(`${newRelativePath}/[invalid-package.json]`);
            }
          }

          // Recursively scan subdirectories (including nested node_modules)
          scanDirectory(fullPath, newRelativePath);
        }
      }
    } catch (err) {
      // Ignore errors for directories we can't read
    }
  }

  scanDirectory(nodeModulesPath);

  // Sort the packages alphabetically
  packages.sort();

  return packages.join("\n");
}

/**
 * Env additions for `bun install` in tests whose dependencies trigger
 * puppeteer's browser download. The dev-server-puppeteer launcher prefers a
 * system Chromium when one is installed (CI bootstraps one on every Linux
 * flavor), and several platforms have no Chrome for Testing build at all
 * (linux-arm64, windows-arm64 CI). Skip the download there: it wastes ~150MB
 * per run, and a half-extracted download left in the shared agent cache by an
 * earlier failed run makes @puppeteer/browsers refuse every later install
 * ("browser folder exists but the executable is missing").
 */
export function getPuppeteerInstallEnv(): Record<string, string> {
  const hasSystemChromium = !!(
    Bun.which("chromium-browser") ||
    Bun.which("chromium") ||
    Bun.which("chrome") ||
    Bun.which("google-chrome-stable") ||
    Bun.which("google-chrome")
  );
  const skipBrowserDownload =
    hasSystemChromium ||
    (process.platform === "linux" && process.arch === "arm64") ||
    (process.platform === "win32" && (!!process.env.CI || !!process.env.BUILDKITE));
  if (skipBrowserDownload) {
    return { PUPPETEER_SKIP_DOWNLOAD: "1" };
  }
  // No system browser: download into a fresh per-run cache instead of the
  // shared agent-global one — a half-extracted download left there by an
  // earlier failed run otherwise blocks every later install. Pass the same
  // env to whatever later launches puppeteer so it finds the browser.
  return { PUPPETEER_CACHE_DIR: tmpdirSync("puppeteer-cache") };
}

const compiledFixtures = new Map<string, string>();
export function compileFixture(sourcePath: string, options: { flags?: string[] } = {}): string {
  const cacheKey = sourcePath + "\0" + (options.flags ?? []).join("\0");
  const cached = compiledFixtures.get(cacheKey);
  if (cached) return cached;

  const outDir = tmpdirSync("ffi-fixture-");
  const base = basename(sourcePath).replace(/\.c$/, "");
  const libExt = isWindows ? "dll" : isMacOS ? "dylib" : "so";
  const flagsTag = options.flags?.length ? "-" + Bun.hash((options.flags ?? []).join(" ")).toString(36) : "";
  const outPath = join(outDir, `${base}${flagsTag}.${libExt}`);

  const cc = which("cc") || which("clang") || which("gcc");
  if (!cc) throw new Error("compileFixture: no C compiler (cc/clang/gcc) found in $PATH");

  const cmd = isWindows
    ? [cc, sourcePath, "-shared", "-o", outPath, ...(options.flags ?? [])]
    : [cc, sourcePath, "-shared", "-fPIC", "-O2", "-o", outPath, ...(options.flags ?? [])];
  const { exitCode, stderr } = spawnSync({ cmd, cwd: outDir, stdout: "inherit", stderr: "pipe", env: bunEnv });
  if (exitCode !== 0) {
    throw new Error(
      `compileFixture: \`${cmd.join(" ")}\` failed (exit ${exitCode}):\n${stderr?.toString?.() ?? stderr}`,
    );
  }
  compiledFixtures.set(cacheKey, outPath);
  return outPath;
}

export const rss: () => number = process.memoryUsage.rss;

/**
 * The `test` of a file that judges by the memory of its own process. ASAN's quarantine keeps freed blocks resident, so
 * under ASAN the file runs again in a child without one, and its tests are skipped in this process.
 */
export function testThatMeasuresOwnMemory(file: string): typeof test {
  if (!isASAN || process.env.ASAN_OPTIONS?.includes("quarantine_size_mb=0")) return test;
  test(
    "in a child without ASAN's quarantine",
    async () => {
      await using child = Bun.spawn({
        cmd: [bunExe(), "test", "--timeout=270000", file],
        env: withoutAsanQuarantine(bunEnv),
        stdio: ["ignore", "inherit", "inherit"],
      });
      expect(await child.exited).toBe(0);
    },
    270_000,
  );
  return test.skip as typeof test;
}

/** Read exactly `len` bytes from `fd` at absolute `offset`. */
export function preadExact(fd: number, offset: number, len: number): Buffer {
  const buf = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const n = fs.readSync(fd, buf, got, len - got, offset + got);
    if (n === 0) throw new Error(`short read at ${offset}`);
    got += n;
  }
  return buf;
}

/** One ELF64 program header, fields as in Elf64_Phdr. */
export interface Elf64ProgramHeader {
  type: number;
  flags: number;
  offset: bigint;
  vaddr: bigint;
  paddr: bigint;
  filesz: bigint;
  memsz: bigint;
  align: bigint;
}

/** Program headers of an ELF64 binary (either endianness). */
export function readElf64ProgramHeaders(path: string): Elf64ProgramHeader[] {
  const fd = openSync(path, "r");
  try {
    const ehdr = preadExact(fd, 0, 64);
    if (ehdr.readUInt32BE(0) !== 0x7f454c46) throw new Error("not ELF");
    if (ehdr[4] !== 2) throw new Error("only ELF64 supported"); // EI_CLASS
    const le = ehdr[5] === 1; // EI_DATA
    const u16 = (b: Buffer, o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
    const u32 = (b: Buffer, o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
    const u64 = (b: Buffer, o: number) => (le ? b.readBigUInt64LE(o) : b.readBigUInt64BE(o));

    const e_phoff = Number(u64(ehdr, 32));
    const e_phentsize = u16(ehdr, 54);
    const e_phnum = u16(ehdr, 56);

    const headers: Elf64ProgramHeader[] = [];
    for (let i = 0; i < e_phnum; i++) {
      const ph = preadExact(fd, e_phoff + i * e_phentsize, e_phentsize);
      headers.push({
        type: u32(ph, 0),
        flags: u32(ph, 4),
        offset: u64(ph, 8),
        vaddr: u64(ph, 16),
        paddr: u64(ph, 24),
        filesz: u64(ph, 32),
        memsz: u64(ph, 40),
        align: u64(ph, 48),
      });
    }
    return headers;
  } finally {
    closeSync(fd);
  }
}

const dtUnknownReaddirMarker = "dt-unknown-readdir-shim: rewrote getdents64 d_type";
let dtUnknownReaddirShim: Promise<string> | undefined;

async function compileDtUnknownReaddirShim(): Promise<string> {
  const cc = which("cc") || which("clang") || which("gcc");
  if (!cc) throw new Error("dtUnknownReaddir: no C compiler (cc/clang/gcc) found in $PATH");
  const shim = join(tmpdirSync("dt-unknown-readdir-"), "shim.so");
  const source = join(import.meta.dir, "fixtures", "dt-unknown-readdir-shim.c");
  const proc = Bun.spawn({
    cmd: [cc, "-shared", "-fPIC", "-O2", `-DMARKER="${dtUnknownReaddirMarker}"`, "-o", shim, source, "-ldl"],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  if (exitCode !== 0)
    throw new Error(`dtUnknownReaddir: compiling the shim failed (exit ${exitCode}):\n${stderr || stdout}`);
  return shim;
}

/**
 * Runs bun as if on a filesystem whose readdir does not report entry types
 * (FUSE, some NFS servers, XFS formatted with `ftype=0`), without needing such a
 * mount: `env()` preloads a shim that zeroes `d_type` in every `getdents64`
 * record. The shim prints `marker` to stderr the first time it does so; assert
 * on it, otherwise a test here passes vacuously if bun ever stops issuing
 * `getdents64` through libc's `syscall()` wrapper, which is what the shim hooks.
 */
export const dtUnknownReaddir = {
  /** Linux with a C compiler; `skipIf(!dtUnknownReaddir.available)`. */
  get available(): boolean {
    return isLinux && !!(which("cc") || which("clang") || which("gcc"));
  },
  marker: dtUnknownReaddirMarker,
  /**
   * Compiles the shim the first time it is called. Call it from `beforeAll`
   * (the compiler can take several seconds on a loaded machine) and spawn bun
   * with the returned env.
   */
  async env(): Promise<NodeJS.Dict<string>> {
    const shim = await (dtUnknownReaddirShim ??= compileDtUnknownReaddirShim());
    return { ...bunEnv, LD_PRELOAD: bunEnv.LD_PRELOAD ? `${shim}:${bunEnv.LD_PRELOAD}` : shim };
  },
};

/**
 * Hexadecimal, octal and binary integers as text, each with its exact value. Most lie between two
 * doubles: 600 from a fixed seed, then ties, neighbours of ties and the edge of `Infinity`.
 */
export function integersThatNeedRounding(): [string, bigint][] {
  // prefix, digits to draw from, longest
  const prefixes: [string, string, number][] = [
    ["0x", "0123456789abcdefABCDEF", 40],
    ["0X", "0123456789abcdef", 40],
    ["0o", "01234567", 50],
    ["0b", "01", 140],
  ];
  const cases: [string, bigint][] = [];
  const add = (prefix: string, digits: string) =>
    cases.push([prefix + digits, BigInt(prefix.toLowerCase() + digits.replaceAll("_", ""))]);
  let state = 12345;
  const random = (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
  for (let i = 0; i < 600; i++) {
    const [prefix, alphabet, longest] = prefixes[random(prefixes.length)];
    let digits = "";
    for (let length = 1 + random(longest); length > 0; length--) digits += alphabet[random(alphabet.length)];
    add(prefix, digits);
  }
  const edges = [
    // halfway between two doubles, and one off either side of halfway
    2n ** 53n + 1n,
    2n ** 53n + 3n,
    2n ** 64n + 2n ** 11n,
    2n ** 64n + 2n ** 11n + 1n,
    2n ** 64n + 3n * 2n ** 11n,
    2n ** 200n + 2n ** 147n - 1n,
    2n ** 200n + 2n ** 147n,
    2n ** 200n + 2n ** 147n + 1n,
    // the largest values that are finite, and the first that are not
    2n ** 1024n - 2n ** 970n - 1n,
    2n ** 1024n - 2n ** 970n,
    2n ** 1024n,
    2n ** 5000n,
    0n,
    2n ** 64n - 1n,
  ];
  for (const [prefix, alphabet] of prefixes) {
    const radix = new Set(alphabet.toLowerCase()).size;
    for (const edge of edges) add(prefix, edge.toString(radix));
  }
  add("0x", Buffer.alloc(100, "0").toString() + "b3c8bf81fdf2247");
  add("0x", "b3c8_bf81_fdf2_247");
  return cases;
}

/**
 * For what a timeout of `node:vm` does to a callback. `run` spawns a script that starts with `prelude`, in which
 * `withTimeout(f)` calls `f` and prints the code of the error, and `hang()` waits for the timeout.
 * A timeout that comes before `hang()` proves nothing, so `run` is called again with a longer one.
 */
export async function withVmTimeout<T extends { exitCode: number }>(run: (prelude: string) => Promise<T>): Promise<T> {
  const tooEarly = 75;
  for (let timeout = 100; ; timeout *= 4) {
    const result = await run(`
      const vm = require("node:vm");
      let deadline, hangs;
      const withTimeout = f => {
        const [script, context] = [new vm.Script("f()"), vm.createContext({ f })];
        [deadline, hangs] = [performance.now() + ${timeout}, false];
        try {
          script.runInContext(context, { timeout: ${timeout} });
        } catch (error) {
          if (error.code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw error;
          if (!hangs) process.exit(${tooEarly});
          console.log(error.code);
        } finally {
          deadline = undefined;
        }
      };
      const hang = () => {
        if (deadline === undefined) throw new Error("hang() outside of withTimeout()");
        if (performance.now() >= deadline) process.exit(${tooEarly});
        hangs = true;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      };
    `);
    if (result.exitCode !== tooEarly || timeout > 5000) return result;
  }
}
