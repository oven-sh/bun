import { spawn, spawnSync } from "bun";
import { existsSync, mkdirSync, renameSync, statSync, symlinkSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { bunExe, bunEnv, isCI, isMusl, isWindows } from "../../harness";

// Tests that intentionally abort and should not generate core dumps when they abort
// due to a Node-API error
const abortingJsNativeApiTests = ["test_finalizer/test_fatal_finalize.js"];

// Must match the npm_config_target passed to node-gyp below (without the leading "v").
const NODE_HEADERS_VERSION = "26.12.1";

// Where CI's images have clang: the pinned LLVM on glibc, Alpine's own on musl (scripts/build/ci-images/spec.ts).
const linuxClang = !isMusl ? "/opt/llvm/bin/clang" : "/usr/bin/clang";

// node-gyp does not find this by itself: the agent's LOCALAPPDATA is elsewhere.
const windowsImageCache = "C:\\buildkite-agent\\AppData\\Local\\node-gyp\\Cache";

interface GypTarget {
  target_name: string;
  sources: string[];
  defines?: string[];
}

// Every binding.gyp in this suite is `{ targets: [{ target_name, sources[, defines] }] }`.
// Returns null for anything else so build() falls back to real node-gyp.
function parseSimpleBindingGyp(text: string): GypTarget[] | null {
  let parsed: any;
  try {
    // gyp files are python literals: allow comments, single quotes, and trailing commas.
    const json = text
      .split("\n")
      .filter(line => !/^\s*#/.test(line))
      .join("\n")
      .replace(/'/g, '"')
      .replace(/,(\s*[\]}])/g, "$1");
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  if (Object.keys(parsed).length !== 1 || !Array.isArray(parsed.targets) || parsed.targets.length === 0) return null;
  for (const target of parsed.targets) {
    for (const key of Object.keys(target)) {
      if (key !== "target_name" && key !== "sources" && key !== "defines") return null;
    }
    if (typeof target.target_name !== "string" || target.target_name.length === 0) return null;
    if (!Array.isArray(target.sources) || target.sources.length === 0) return null;
    const isC = (s: unknown) => typeof s === "string" && s.endsWith(".c");
    const isCxx = (s: unknown) => typeof s === "string" && s.endsWith(".cc");
    // A target must be all C or all C++ so one compiler driver handles it.
    if (!(target.sources.every(isC) || target.sources.every(isCxx))) return null;
    if (target.defines !== undefined) {
      if (!Array.isArray(target.defines) || !target.defines.every((d: unknown) => typeof d === "string")) return null;
    }
  }
  return parsed.targets;
}

// Read-only lookup of the directory node-gyp itself installs. Never downloads or
// mutates the cache; if it isn't complete we fall back to node-gyp (which fills it).
function findNodeDir(): string | null {
  const candidates: string[] = [];
  if (process.env.npm_config_devdir) candidates.push(process.env.npm_config_devdir);
  if (process.platform === "darwin") {
    candidates.push(join(homedir(), "Library", "Caches", "node-gyp"));
  } else if (isWindows) {
    if (isCI) candidates.push(windowsImageCache);
    if (process.env.LOCALAPPDATA) candidates.push(join(process.env.LOCALAPPDATA, "node-gyp", "Cache"));
  } else {
    if (process.env.XDG_CACHE_HOME) candidates.push(join(process.env.XDG_CACHE_HOME, "node-gyp"));
    candidates.push(join(homedir(), ".cache", "node-gyp"));
  }
  for (const devDir of candidates) {
    const base = join(devDir, NODE_HEADERS_VERSION);
    // node-gyp writes `installVersion` only after the headers finish extracting.
    const needed = ["installVersion", join("include", "node", "node_api.h")];
    if (isWindows) needed.push(join(process.arch, "node.lib"));
    if (needed.every(file => existsSync(join(base, file)))) return base;
  }
  return null;
}

function compilerFor(cxx: boolean): string {
  if (process.platform === "linux" && isCI) return cxx ? `${linuxClang}++` : linuxClang;
  if (cxx) return process.env.CXX || "c++";
  return process.env.CC || "cc";
}

function compileCommand(target: GypTarget, nodeDir: string, objectDir: string, output: string): string[] {
  const cxx = target.sources[0].endsWith(".cc");
  const common = [
    `-I${join(nodeDir, "include", "node")}`,
    `-DNODE_GYP_MODULE_NAME=${target.target_name}`,
    "-DBUILDING_NODE_EXTENSION",
    "-DDEBUG",
    "-D_DEBUG",
    ...(target.defines ?? []).map(define => `-D${define}`),
    ...target.sources,
  ];
  if (!isWindows) {
    return [
      compilerFor(cxx),
      ...(cxx ? ["-std=gnu++20"] : []),
      "-shared",
      "-fPIC",
      "-g",
      "-O0",
      ...(process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : []),
      ...common,
      "-o",
      output,
    ];
  }
  return [
    "cl.exe",
    // What these sources need of addon.gypi and common.gypi. win_delay_load_hook.cc is not
    // among it: src/jsc/bindings/NodeExeImportsWindows.cpp leaves it with nothing to do.
    "/nologo",
    "/LDd",
    "/MTd",
    "/Od",
    "/RTC1",
    ...(cxx ? ["/std:c++20", "/Zc:__cplusplus"] : []),
    "-DWIN32",
    "-DNOMINMAX",
    "-D_CRT_SECURE_NO_DEPRECATE",
    "-D_CRT_NONSTDC_NO_DEPRECATE",
    "-D_HAS_EXCEPTIONS=0",
    "-DUSING_UV_SHARED=1",
    ...common,
    `/Fo${objectDir}\\`,
    `/Fe${output}`,
    "/link",
    "/DELAYLOAD:node.exe",
    "/NOIMPLIB",
    "/NOEXP",
    "delayimp.lib",
    join(nodeDir, process.arch, "node.lib"),
  ];
}

// node-gyp's fixed per-addon bootstrap (bun x + python gyp configure + make) costs several
// seconds per directory. When binding.gyp is the trivial shape used by every addon in this
// suite and the node headers are already cached, one direct compiler invocation produces
// build/Debug/<target>.node in well under a second. Returns false to fall back.
export async function tryBuildFast(dir: string): Promise<boolean> {
  if (isWindows && !(isCI && process.env.VCToolsInstallDir)) return false;
  const targets = await parseBindingGyp(dir);
  if (targets === null) return false;
  const nodeDir = findNodeDir();
  if (nodeDir === null) return false;

  const outDir = join(dir, "build", "Debug");
  await mkdir(outDir, { recursive: true });

  const results = await Promise.all(
    targets.map(async target => {
      // Compile to a temporary name and rename so a partial artifact is never loadable.
      const output = join(outDir, `${target.target_name}.node`);
      const tmpOutput = join(outDir, `.${target.target_name}.${process.pid}.tmp.node`);
      const objectDir = `${output}.obj`;
      try {
        if (isWindows) await mkdir(objectDir, { recursive: true });
        const child = spawn({
          cmd: compileCommand(target, nodeDir, objectDir, tmpOutput),
          cwd: dir,
          stderr: "pipe",
          stdout: "pipe",
          stdin: "ignore",
          env: bunEnv,
        });
        const [printed, exitCode] = await Promise.all([outputOf(child), child.exited]);
        if (exitCode !== 0) {
          console.warn(
            `direct compile of ${target.target_name} in ${dir} failed, falling back to node-gyp:\n${printed}`,
          );
          return false;
        }
        renameSync(tmpOutput, output);
        return true;
      } catch (error) {
        console.warn(`direct compile of ${target.target_name} in ${dir} failed, falling back to node-gyp: ${error}`);
        return false;
      }
    }),
  );
  return results.every(Boolean);
}

// cl.exe, link.exe and MSBuild print their errors to stdout.
async function outputOf(child: { stdout: ReadableStream; stderr: ReadableStream }) {
  return (await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])).join("");
}

// `bun x node-gyp@11` installs node-gyp into the shared bunx cache on first use and
// links its bin dependencies (nopt, which, glob, semver) into the shared bin dir.
// Several addon builds doing that at once race on those links (EEXIST) and fail,
// so callers that build concurrently warm the cache once, serially, first.
export async function warmNodeGyp() {
  // Best effort: a failed warm-up must never stop the addon builds, which
  // install node-gyp themselves if the cache is cold.
  try {
    const child = spawn({
      cmd: [bunExe(), "--bun", "x", "node-gyp@11", "--version"],
      stderr: "pipe",
      stdout: "ignore",
      stdin: "ignore",
      env: bunEnv,
    });
    const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
    if (exitCode !== 0) console.warn(`warming node-gyp failed (builds will install it themselves):\n${stderr}`);
  } catch (error) {
    console.warn(`warming node-gyp failed (builds will install it themselves): ${error}`);
  }
}

export async function buildWithNodeGyp(dir: string) {
  const nodeDir = findNodeDir();
  const child = spawn({
    // `configure build` instead of `rebuild`: `clean` is pure waste (CI checkouts are always
    // cold) and skipping it keeps local re-runs incremental. No `--verbose`/`-j max`: every
    // addon here has 1-2 source files, and many of these build concurrently on one runner.
    cmd: [bunExe(), "--bun", "x", "node-gyp@11", "configure", "build", "--debug"],
    cwd: dir,
    stderr: "pipe",
    stdout: "pipe",
    stdin: "inherit",
    env: {
      ...bunEnv,
      npm_config_target: `v${NODE_HEADERS_VERSION}`,
      ...(nodeDir !== null ? { npm_config_devdir: dirname(nodeDir) } : {}),
      CXXFLAGS: (bunEnv.CXXFLAGS ?? "") + (process.platform == "win32" ? " -std=c++20" : " -std=gnu++20"),
      // on linux CI, node-gyp will default to g++ and the version installed there is very old,
      // so we make it use clang instead
      ...(process.platform == "linux" && isCI
        ? {
            CC: linuxClang,
            CXX: `${linuxClang}++`,
          }
        : {}),
    },
  });
  const [printed, exitCode] = await Promise.all([outputOf(child), child.exited]);
  if (exitCode !== 0) {
    throw new Error(`node-gyp build in ${dir} failed:\n${printed}`);
  }
}

// For the other tests that run node-gyp, which then download no headers.
export function linkWindowsImageCache(localAppData: string) {
  const headers = join(windowsImageCache, NODE_HEADERS_VERSION);
  const link = join(localAppData, "node-gyp", "Cache", NODE_HEADERS_VERSION);
  if (existsSync(headers) && !existsSync(link)) {
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(headers, link, "junction");
  }
  return link;
}

async function parseBindingGyp(dir: string): Promise<GypTarget[] | null> {
  const gypPath = join(dir, "binding.gyp");
  if (!existsSync(gypPath)) return null;
  return parseSimpleBindingGyp(await Bun.file(gypPath).text());
}

export async function isBuilt(dir: string): Promise<boolean> {
  const targets = await parseBindingGyp(dir);
  if (targets === null) return false;
  const mtime = (path: string) => (existsSync(path) ? statSync(path).mtimeMs : Infinity);
  const gyp = statSync(join(dir, "binding.gyp")).mtimeMs;
  return targets.every(target => {
    const artifact = join(dir, "build", "Debug", `${target.target_name}.node`);
    if (!existsSync(artifact)) return false;
    const built = statSync(artifact).mtimeMs;
    return built >= gyp && target.sources.every(source => built >= mtime(join(dir, source)));
  });
}


export async function build(dir: string) {
  if (await isBuilt(dir)) return;
  if (await tryBuildFast(dir)) return;
  await buildWithNodeGyp(dir);
}

function envFor(test: string) {
  return abortingJsNativeApiTests.includes(test)
    ? { ...bunEnv, BUN_INTERNAL_SUPPRESS_CRASH_ON_NAPI_ABORT: "1" }
    : bunEnv;
}

export function run(dir: string, test: string) {
  const result = spawnSync({
    cmd: [bunExe(), "run", test],
    cwd: dir,
    stderr: "inherit",
    stdout: "ignore",
    stdin: "inherit",
    env: envFor(test),
  });
  expect(result.success).toBeTrue();
  expect(result.exitCode).toBe(0);
}

// Non-blocking variant of run() so callers can execute the addon's .js tests concurrently.
export async function runAsync(dir: string, test: string) {
  const child = spawn({
    cmd: [bunExe(), "run", test],
    cwd: dir,
    stderr: "inherit",
    stdout: "ignore",
    stdin: "inherit",
    env: envFor(test),
  });
  const exitCode = await child.exited;
  expect(child.signalCode).toBeNull();
  expect(exitCode).toBe(0);
}
