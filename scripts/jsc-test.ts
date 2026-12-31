/** Builds and runs JavaScriptCore's own tests. vendor/jsc/README.md says where they come from. */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { testedBuildPath, type TestedBuild } from "./build/jsc-tests.ts";
import { jscTestsPath, jscTreePath } from "./build/jsc-tree.ts";
import { lockBuildDir } from "./build/lock.ts";
import { findBun } from "./build/tools.ts";
import { escapeHtml, isBuildkite, markBuildkiteStepReported, reportAnnotationToBuildkite } from "./buildkite.ts";
import { checkOutTests, fail, repo } from "./jsc-upstream.ts";

const usage = `usage: bun run jsc:test [filter] [options] [--<option of scripts/build.ts>=<value>...]

  filter            Part of a test's name. For JSTests a regular expression, for names like stress/big-int-mod.js.ftl-eager.
                    One that starts with its collection (stress/, modules.yaml/) is faster, and looks only there
  --suite=<a,b>     JSTests, testaot, testb3, testair, testmasm, testFFI, TestWTF, checks (sources, machine code).
                    The default is all of them, or JSTests with a filter
  --skip=<a,b>      Not these suites
  --quick           JSTests in a few of their modes, without the slow ones
  -j<N>             How many commands of the build, and JSTests, run at once
  --build-only
  --no-build        Test what was last built
  --symbols=<file>  Only check the symbols of an executable that links the engine. Can be repeated`;

const options = {
  "suite": { type: "string" },
  "skip": { type: "string" },
  "quick": { type: "boolean" },
  "jobs": { type: "string", short: "j" },
  "build-only": { type: "boolean" },
  "no-build": { type: "boolean" },
  "symbols": { type: "string", multiple: true },
  "help": { type: "boolean" },
} as const;
const isForBuild = (arg: string) => /^--[\w-]+=/.test(arg) && !(arg.slice(2, arg.indexOf("=")) in options);
const buildArgs = process.argv.slice(2).filter(isForBuild);
const args = process.argv.slice(2).filter(arg => !isForBuild(arg));
const { values, positionals: filter } = parseArgs({ args, options, allowPositionals: true });

const tests = join(repo, jscTestsPath);
const logs = join(tests, "logs");
const tool = (name: string) => join(repo, jscTreePath, "Tools", "Scripts", name);
const programOf = (build: TestedBuild, name: string) => resolve(repo, build.buildDir, name);

const failed: string[] = [];

/** `body` returns a summary, or throws. One that fails does not keep the others from running. */
async function step(name: string, body: () => string | Promise<string>): Promise<void> {
  console.log(`--- ${name}`);
  const start = performance.now();
  try {
    console.log(`${await body()} (${Math.round((performance.now() - start) / 1000)}s)`);
  } catch (error) {
    failed.push(name);
    const text = (error as Error).message.slice(0, 50_000);
    // The second line unfolds the group in Buildkite's log.
    console.log(isBuildkite ? `${text}\n^^^ +++` : text);
    const title = escapeHtml(`${name} on ${process.env.BUILDKITE_STEP_KEY}`);
    const content = `<details><summary>${title}</summary>\n\n<pre>${escapeHtml(text)}</pre>\n</details>\n\n`;
    reportAnnotationToBuildkite({ label: `${process.env.BUILDKITE_STEP_KEY}`, content });
  }
}

interface RunOptions {
  onLine?: (line: string) => void;
  /** The lines to show if it fails, in front of its last ones. */
  failures?: (lines: string[]) => string[];
}

/** Returns the lines that the command printed, which are also in logs/<name>.log. */
async function run(name: string, command: string[], { onLine, failures }: RunOptions = {}): Promise<string[]> {
  const log = join(logs, `${name}.log`);
  mkdirSync(logs, { recursive: true });
  writeFileSync(log, "");
  // CI's machines have no limits. Some tests crash on purpose, and others recurse until the stack is full.
  const child = spawn("sh", ["-c", 'ulimit -c 0; ulimit -S -s 8176; exec "$@" 2>&1', "sh", ...command], {
    cwd: tests,
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      // The shell leaks at exit, tests run out of memory, and WebAssembly handles its faults.
      ASAN_OPTIONS: "detect_leaks=0:allocator_may_return_null=1:allow_user_segv_handler=1",
      JSCTEST_memoryLimit: String(4 * 2 ** 30),
      ...process.env,
    },
  });
  const lines: string[] = [];
  child.stdout.on("data", chunk => appendFileSync(log, chunk));
  createInterface({ input: child.stdout }).on("line", line => {
    lines.push(line);
    onLine?.(line);
  });
  const [code, signal] = await once(child, "close");
  if (code === 0) return lines;
  const shown = [
    ...(failures?.(lines).slice(0, 200) ?? []),
    ...matching(/^(?!(Running|Skipping) \S+$)/)(lines).slice(-40),
  ].map(line => line.slice(0, 1000));
  throw new Error([`${name} ended with ${signal ?? code}. From ${log}:`, ...new Set(shown)].join("\n"));
}

const matching = (pattern: RegExp) => (lines: string[]) => lines.filter(line => pattern.test(line));
const numberIn = (lines: string[], pattern: RegExp) => Number(matching(pattern)(lines).at(-1)?.match(pattern)![1] ?? 0);

function passed(count: number): string {
  if (count === 0) throw new Error("No test ran.");
  return `${count} passed`;
}

async function runJSTests(build: TestedBuild): Promise<string> {
  const root = join(tests, "run");
  rmSync(root, { recursive: true, force: true });
  // webkitdirs.pm knows a checkout by the two under Source.
  for (const directory of ["run/bin", "Source/JavaScriptCore", "Source/WebCore"]) {
    mkdirSync(join(tests, directory), { recursive: true });
  }
  symlinkSync(programOf(build, "jsc"), join(root, "bin", "jsc"));
  const results = (name: string) => {
    const file = join(root, "bin", "jsc-stress-results", name);
    return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  };
  // Setting every collection up takes the runner most of a minute, however few tests match.
  const collection = /^(stress|\w+\.yaml)\/[^|]*$/.exec(filter[0] ?? "")?.[1];
  const isOfOneCollection = collection !== undefined && existsSync(join(tests, "JSTests", collection));
  let started = 0;
  // run-jsc-stress-tests, which this starts, exits with 0 when tests fail. This does not.
  const command = [
    ...["perl", "Tools/Scripts/run-javascriptcore-tests", "--jsc-only", "--no-build", `--root=${root}`],
    isOfOneCollection ? `--extra-tests=JSTests/${collection}` : "--jsc-stress",
    ...["--mozilla-tests", "--no-fail-fast", "--memory-limited", build.debug ? "--debug" : "--release"],
    ...(build.asan ? ["--asan", "--no-slow"] : []),
    ...(values.quick ? ["--quick"] : []),
    ...(values.jobs ? [`--child-processes=${values.jobs}`] : []),
    ...filter.map(pattern => `--filter=${pattern}`),
  ];
  await run("JSTests", command, {
    onLine(line) {
      if (line.startsWith("FAIL: ")) console.log(line);
      else if (line.startsWith("Running ") && ++started % 10_000 === 0) console.log(`${started} started`);
    },
    failures(lines) {
      // What each test printed in one of its modes.
      const names = new Set(new Map(results("failed").map(name => [name.replace(/\.[^.]+$/, ""), name])).values());
      return lines.filter(line => names.has(line.slice(0, line.indexOf(": "))));
    },
  });
  return passed(results("passed").length);
}

async function runTestAot(build: TestedBuild): Promise<string> {
  const directory = join(repo, jscTreePath, "Source", "JavaScriptCore", "aot", "tests");
  const args = filter.length > 0 ? ["run", directory, `--filter=${filter}`] : ["all", directory];
  const lines = await run("testaot", [programOf(build, "testaot"), ...args], { failures: matching(/^FAIL /) });
  return passed(numberIn(lines, /^(\d+) passed, /));
}

async function runCompilerTests(build: TestedBuild, name: string): Promise<string> {
  const args = name === "testb3" && filter.length > 0 ? ["-filter", ...filter] : filter;
  const lines = await run(name, [programOf(build, name), ...args]);
  return passed(matching(/: OK!$/)(lines).length);
}

async function runTestFFI(build: TestedBuild): Promise<string> {
  return passed(numberIn(await run("testFFI", [programOf(build, "testFFI"), ...filter]), /^OK: (\d+) checks passed/));
}

async function runTestWTF(build: TestedBuild): Promise<string> {
  // Not StackTraceTest: the engine is compiled without unwind tables, so backtrace() sees one frame.
  const command = [programOf(build, "TestWTF"), "--gtest_brief=0", `--gtest_filter=*${filter}*-StackTraceTest.*`];
  const lines = await run("TestWTF", command, { failures: matching(/^(?!\[( RUN +| +OK |-+| DISABLED )\]|$)/) });
  return passed(numberIn(lines, /^\[ +PASSED +\] (\d+) /));
}

const runTool = async (interpreter: string, name: string, ...args: string[]) =>
  (await run(name.replace(/^.*\/|\.\w+$/g, ""), [interpreter, tool(name), ...args], { failures: all => all })).at(-1)!;

function refuseSymbols(nmArgs: string[], pattern: RegExp, why: string): string {
  const symbols = execFileSync("llvm-nm", nmArgs, { cwd: repo, encoding: "utf8", maxBuffer: 1 << 29 });
  if (symbols.trim() === "") throw new Error(`llvm-nm ${nmArgs.join(" ")} lists no symbols.`);
  const found = matching(pattern)(symbols.split("\n"));
  if (found.length > 0) throw new Error([why, ...found].join("\n"));
  return "none";
}

async function checkSymbols(executable: string): Promise<void> {
  await step(`ClassInfo addresses in ${executable}`, () =>
    runTool("python3", "check-classinfo-uniqueness.py", executable),
  );
  await step(`_FORTIFY_SOURCE wrappers in ${executable}`, () =>
    refuseSymbols(
      ["--defined-only", executable],
      / \w+\.inline(\.llvm\.\d+)?$/,
      "These were not inlined, so they cannot see the size of the destination and check nothing:",
    ),
  );
}

async function checkSources(): Promise<void> {
  const bun = findBun(process.platform === "darwin" ? "darwin" : "linux");
  await step("syntax and imports of the generators that no build runs", async () => {
    const jsc = join(repo, jscTreePath, "Source", "JavaScriptCore");
    // asm.ts for the ARM64E, RISCV64 and C_LOOP backends, which it imports only when asked for them.
    const scripts = ["offlineasm/asm.ts", "Scripts/postprocess-asm.ts"].map(script => join(jsc, script));
    await run("bundle-generators", [bun, "build", "--target=bun", "--outdir=run/generators", ...scripts]);
    return "they bundle";
  });
  await step("offlineasm's signing", () => runTool(bun, "aot/test-offlineasm-signing.ts"));
  await step("offlineasm's BTI", () => runTool(bun, "aot/test-offlineasm-bti.ts"));
  await step("the TypeScript generators against the Ruby ones", () => runTool(bun, "compare-jsc-generators.ts"));
  await step("functions in static tables", () => runTool(bun, "aot/check-function-rows-of-static-tables.ts"));
  await step("removable definitions", () => runTool("python3", "aot/check-removable-definitions.py"));
  await step("built-in names are static atoms", () => runTool(bun, "check-built-in-names-are-static-atoms.ts"));
}

async function checkMachineCode(build: TestedBuild): Promise<void> {
  if (build.nm !== undefined) process.env.PATH = dirname(build.nm) + delimiter + process.env.PATH;
  const jsc = programOf(build, "jsc");
  await checkSymbols(jsc);
  if (build.abi === "gnu" && !build.debug) {
    await step("assertions of libstdc++ in aot/", () =>
      refuseSymbols(
        ["--undefined-only", "--print-file-name", ...build.aotObjects],
        /__glibcxx_assert_fail/,
        "These print when an assertion of libstdc++ fails. Behind aot/support/AOTStandardLibraryAssertions.h they trap:",
      ),
    );
  }
  // The expected rows are those of this target. Any other has rows of its own.
  if (build.abi === "gnu" && build.arch === "x64" && build.lto) {
    const expected = tool("aot/structures-decoded-behind-calls-expected.txt");
    await step("structures decoded behind calls", () =>
      runTool("python3", "aot/find-structures-decoded-behind-calls.py", jsc, "--expected", expected),
    );
  }
  if (build.branchProtection) {
    await step("signed return addresses", () => {
      const [driver, ...flags] = build.linkCommand;
      const libraries = ["libstdc++.a", "libgcc.a", "libgcc_eh.a", "libatomic.a", "libc_nonshared.a"].map(name =>
        execFileSync(driver!, [...flags, `-print-file-name=${name}`], { encoding: "utf8" }).trim(),
      );
      return runTool("python3", "check-signed-return-addresses.py", jsc, ...libraries);
    });
    await step("indirect branch targets", () => runTool("python3", "check-indirect-branch-targets.py", jsc));
  }
}

const suites: Record<string, { programs: string[]; run: (build: TestedBuild, name: string) => Promise<string> }> = {
  testFFI: { programs: ["testFFI"], run: runTestFFI },
  testmasm: { programs: ["testmasm"], run: runCompilerTests },
  testair: { programs: ["testair"], run: runCompilerTests },
  testb3: { programs: ["testb3"], run: runCompilerTests },
  TestWTF: { programs: ["TestWTF"], run: runTestWTF },
  testaot: { programs: ["testaot", "jsc"], run: runTestAot },
  JSTests: { programs: ["jsc"], run: runJSTests },
};

async function buildAndTest(): Promise<void> {
  const all = ["checks", ...Object.keys(suites)];
  const asked = values.suite?.split(",") ?? (filter.length > 0 ? ["JSTests"] : all);
  const skipped = values.skip?.split(",") ?? [];
  const names = asked.filter(name => !skipped.includes(name));
  if (names.length === 0 || ![...asked, ...skipped].every(name => all.includes(name))) fail(usage);

  mkdirSync(tests, { recursive: true });
  await lockBuildDir(tests, console.log);
  console.log(`--- Checking the tests out in ${jscTestsPath}`);
  checkOutTests(tests);
  if (names.includes("checks") && !values["build-only"]) await checkSources();

  if (!values["no-build"]) {
    const targets = [...new Set(names.flatMap(name => suites[name]?.programs ?? ["jsc"]))];
    const command = [
      ...["scripts/build.ts", "--profile=release", "--buildkite=off", "--jsc-tests=on", ...buildArgs],
      ...(values.jobs ? [`-j${values.jobs}`] : []),
      ...targets.map(target => `--target=${target}`),
    ];
    if (spawnSync(process.execPath, command, { cwd: repo, stdio: "inherit" }).status !== 0) fail("The build failed.");
  }
  if (values["build-only"]) return;

  if (!existsSync(join(repo, testedBuildPath))) fail("Nothing has been built yet. Leave out --no-build.");
  const build: TestedBuild = JSON.parse(readFileSync(join(repo, testedBuildPath), "utf8"));
  if (names.includes("checks")) await checkMachineCode(build);
  const running = names.filter(name => name in suites);
  if (build.branchProtection && running.length > 0) {
    await step("pointer authentication", () => {
      if (/\bpaca\b/.test(readFileSync("/proc/cpuinfo", "utf8"))) return "this processor has it";
      throw new Error(
        "This processor signs nothing, so the tests of signed return addresses pass whatever the code does.",
      );
    });
    await step("branch target identification", () => {
      if (/\bbti\b/.test(readFileSync("/proc/cpuinfo", "utf8"))) return "this processor has it";
      throw new Error("This processor checks no branch targets, so the tests of BTI pass whatever the code does.");
    });
  }
  for (const name of running) await step(name, () => suites[name]!.run(build, name));
}

if (values.help || filter.length > 1 || (values["no-build"] && buildArgs.length > 0)) fail(usage);
if (process.platform === "win32") fail("WebKit's test runner needs sh and make. Run this on Linux or macOS.");
if (values.symbols === undefined) await buildAndTest();
else for (const executable of values.symbols) await checkSymbols(resolve(executable));
if (failed.length > 0) {
  console.error(`Failed: ${failed.join(", ")}`);
  markBuildkiteStepReported();
  process.exitCode = 1;
}
