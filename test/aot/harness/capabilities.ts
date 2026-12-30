// What a machine, a build or an environment must have for some tests of this folder to run. CI prints nothing of a file that passes: not how
// many tests it skipped, nor what it said on stderr. So a test that skips itself for want of one of these is seen by nobody, and a lane
// that loses one goes on passing. A skip of that kind asks `without()`, and ../what-this-lane-can.test.ts holds what every lane has
// against ../what-this-lane-can.json.
// The file that finds a thing says how: `declare()`. This file imports none of the large ones, so a test loads only what it asks for.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { findBuiltinTable } from "./builtin-table";

// test/harness.ts imports ../hardened.ts, which imports this file: so this file imports nothing of "harness", whose constants are not yet made while it runs.
const bunExe = () => process.execPath;

export const capabilities = [
  "AOT builtin table",
  "jsc",
  "testaot",
  "AOT engine tests",
  "AOT shell scripts",
  "--trim support",
  "instruction counter",
  "ptrace single-stepping",
  "hardened build",
  "locked environment",
  "guard pages",
  "C compiler",
  "python3",
  "canary build",
  "bun test runs files in name order",
  "non-root user",
  "Node.js 24.2 or newer",
] as const;
export type Capability = (typeof capabilities)[number];

const {
  EXPECTED_PLATFORM_OS: os = { darwin: "darwin", win32: "windows" }[process.platform as string] ?? process.platform,
  EXPECTED_PLATFORM_ARCH: arch = process.arch === "arm64" ? "aarch64" : process.arch,
  EXPECTED_PLATFORM_ABI: abi = existsSync("/etc/alpine-release") ? "musl" : undefined,
  EXPECTED_PLATFORM_PROFILE: profile = /asan|debug/.exec(basename(process.execPath))?.[0],
} = process.env;
/** By what .buildkite/ci.ts tells a step that tests a build. AOT_LANE: a bench with a line of its own. */
export const lane = process.env.AOT_LANE ?? [os, arch, abi, profile].filter(Boolean).join("-");

// CI shows what a file said only where the file fails. ../what-this-lane-can.test.ts leaves what it found here, and every file of the
// folder that runs behind it in the same temporary folder says it again, so that whatever fails there carries it.
export const whereTheLineOfThisLaneLies = join(tmpdir(), `what-this-lane-can.${lane}.json`);
// A script that a test starts says nothing: its stderr may be held against a text.
const isTestFile = /\.test\.[cm]?[jt]sx?$/.test(Bun.main);
if (isTestFile && existsSync(whereTheLineOfThisLaneLies))
  console.error(`lane ${lane} can: ${readFileSync(whereTheLineOfThisLaneLies, "utf8")}`);

type Probe = () => string | undefined;
const probes = new Map<Capability, Probe>();
const answers = new Map<Capability, string | undefined>();

/** `whyNot` answers why it is not to be had here, in words for whoever reads a log. Undefined: it is. */
export function declare(capability: Capability, whyNot: Probe): void {
  probes.set(capability, whyNot);
}

/** Why `capability` is not to be had here. Undefined: it is. The first answer stands, and goes to stderr once. */
export function without(capability: Capability): string | undefined {
  if (answers.has(capability)) return answers.get(capability);
  const probe = probes.get(capability);
  if (!probe) throw new Error(`no probe for "${capability}" is loaded: import the file that calls declare("${capability}", ...)`);
  const reason = probe();
  answers.set(capability, reason);
  if (isTestFile)
    console.error(
      `lane ${lane}: ${capability}: ${reason === undefined ? "available" : `unavailable, skipping the tests that need it: ${reason}`}`,
    );
  return reason;
}

declare("AOT builtin table", () =>
  findBuiltinTable(bunExe())
    ? undefined
    : `AOT_BUILTIN_TABLE is not set and there is no aot_builtin_table.json next to ${bunExe()}`,
);
export const cCompiler = process.env.CC || Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
declare("C compiler", () => (cCompiler ? undefined : "$CC is not set and none of cc, gcc or clang is in PATH"));
declare("python3", () => (Bun.which("python3") ? undefined : "python3 is not in PATH"));
declare("non-root user", () =>
  process.getuid?.() === 0 ? "the tests run as root, which can open any file, so permission errors can't be tested" : undefined,
);
// scripts/agent.ts asks as much of the Node.js that runs it, and scripts/runner.node.ts imports it. Where PATH has no `node`, `bun run`
// puts one there that is Bun: it reads BUN_OPTIONS, which a test means for the Bun that its Node.js starts.
declare("Node.js 24.2 or newer", () => {
  const node = Bun.which("node");
  if (!node) return "node is not in PATH";
  const whatItIs = "process.versions.bun ? 'Bun' : process.versions.node";
  let answer: string;
  try {
    answer = Bun.spawnSync([node, "-p", whatItIs], { stderr: "ignore" }).stdout.toString().trim();
  } catch (error) {
    return `${node} does not start: ${error}`;
  }
  return Bun.semver.satisfies(answer, ">=24.2.0") ? undefined : `${node} says that it is "${answer}"`;
});
declare("canary build", () =>
  Bun.spawnSync([bunExe(), "--revision"]).stdout.toString().includes("-canary")
    ? undefined
    : "this Bun is a release build, not a canary",
);
// No test may lean on it: a test names its test files behind `bun test`. The table says which file systems the lanes have.
declare("bun test runs files in name order", () => {
  const project = mkdtempSync(join(tmpdir(), "aot-order-of-test-files-"));
  mkdirSync(join(project, "tests"));
  for (const name of ["a", "m", "z"])
    writeFileSync(join(project, "tests", `${name}.test.js`), `test("${name}", () => console.error("RAN ${name}"));\n`);
  const { stderr } = Bun.spawnSync([bunExe(), "test"], { cwd: project, stderr: "pipe", stdout: "ignore" });
  rmSync(project, { recursive: true, force: true });
  const ran = [...stderr.toString().matchAll(/^RAN (.)$/gm)].map(match => match[1]).join(" ");
  return ran === "a m z"
    ? undefined
    : `in a project under ${tmpdir()} with tests/a.test.js, tests/m.test.js and tests/z.test.js, bun test ran ${ran ? `them in the order "${ran}"` : "none of them"}, expected "a m z"`;
});
