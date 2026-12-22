// BUN_AOT_FURTHER_BUILDS: a build forks in front of the engine, once for each line of flags. run-parallel.ts makes two of the builds behind the first so.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { existsSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { processesBelow } from "./harness/memory-limit";
import { run } from "./harness/run";
import { reportsToTheRunnerAlone, withoutCoreDump } from "./harness/without-core-dump";
import { describe, test } from "./supported";

const guesses = `let sum = 0;
for (const point of JSON.parse('[{ "x": 1 }, { "x": 2 }]')) sum += point.x;
console.log(sum);
`;
const programs = {
  "tsconfig.json": "{}",
  "typed.ts": guesses,
  "plain.mjs": "console.log(process.argv.length);\n",
  // The bundler leaves a task for the thread that read these, which a fork does not have.
  "glob/main.js": `console.log(Object.keys(import.meta.glob("./parts/*.cjs", { eager: true })));\n${guesses}`,
  "glob/parts/one.cjs": "exports.one = 1;\n",
  // The fault that the flag plants is seen where proofs are checked, and by nobody else.
  "proofs-fail.ts": "// Flags: --aot-testing=UnderstateEffects:Summary/f0/Throws\nconsole.log(1);\n",
  "all-fail.ts": "// Flags: --aot-testing=ReverseFunctionSourceEntries\nconsole.log(() => 1, () => 2);\n",
  "is-refused.mjs": "console.log(;\n",
  // Its forks end well and leave no file to rename.
  "writes-nothing.mjs": "// Flags: --aot-testing=NoExecutable\nconsole.log(1);\n",
  // The bundler has threads of its own for a page.
  "page.mjs": `import page from "./index.html";\nconsole.log(typeof page);\n`,
  "index.html": "<!doctype html>\n",
  "holds-what-changes.mjs": `import text from "./changes.txt" with { type: "text" };\nconsole.log(typeof text);\n`,
  "takes-long.mjs": `import { inspect } from "node:util";\nconsole.log(inspect(1));\n`,
  "waits.mjs": "// Flags: --aot-testing=WaitInWalk\nconsole.log(1);\n",
};
const env = { ...bunEnv, BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: "1", BUN_AOT_WRITES_PROGRAM_ALONE: "1" };
const build = (entry: string, ...flags: string[]) => [
  ...[bunExe(), "build", "--compile", "--aot", "--aot-threads=1", ...flags],
  ...[entry, "--outfile", "program"],
];
const linesOfForks = (stderr: string) => stderr.match(/^\[aot\] further build .*$/gm) ?? [];

/** Calls `end` as soon as the fork waits in the engine. */
async function endWhileForkWaits(end: (build: number, fork: number) => void) {
  using folder = tempDir("shared-front-end", { ...programs, program: "of an earlier build" });
  await using child = Bun.spawn({
    cmd: withoutCoreDump(build("./plain.mjs")),
    cwd: String(folder),
    env: reportsToTheRunnerAlone({ ...env, BUN_AOT_FURTHER_BUILDS: "--aot-testing=WaitInWalk" }),
    stdio: ["ignore", "ignore", "pipe"],
    timeout: 60_000,
    killSignal: "SIGKILL",
  });
  let stderr = "";
  // The fork holds the pipe too, so it has ended where the pipe has.
  for await (const chunk of child.stderr) {
    const waited = stderr.includes("AOT: waiting in walk\n");
    stderr += Buffer.from(chunk);
    if (!waited && stderr.includes("AOT: waiting in walk\n")) end(child.pid, processesBelow(child.pid)[1]);
  }
  await child.exited;
  return {
    forks: linesOfForks(stderr),
    still: stderr.match(/^Still .*$/gm) ?? [],
    hasFileOfFork: existsSync(join(String(folder), "program.1")),
    end: child.signalCode ?? child.exitCode,
  };
}

function drive(root: string, files: string[], numberOfBuild: number, ...words: string[]) {
  const driver = join(import.meta.dir, "run-parallel.ts");
  return Bun.spawn({
    cmd: [bunExe(), driver, `--root=${root}`, "--one-guess-in=3", ...words, ...files.map(it => join(root, it))],
    cwd: root,
    env: { ...bunEnv, BUILDKITE_BUILD_NUMBER: String(numberOfBuild) },
    stdio: ["ignore", "pipe", "pipe"],
  });
}
async function outcomeOf(driver: ReturnType<typeof drive>, root: string, more = (_stderr: string) => ({})) {
  const [stdout, stderr, exitCode] = await Promise.all([driver.stdout.text(), driver.stderr.text(), driver.exited]);
  const lines = stdout
    .split("\n")
    .filter(Boolean)
    .map(line => JSON.parse(line))
    .filter(({ state }) => state !== "compiling");
  const of = (said: (line: any) => unknown) =>
    Object.fromEntries(lines.map(line => [line.file.slice(root.length + 1), said(line)]));
  return {
    ...more(stderr),
    ways: of(({ ways }) => ways),
    messages: of(({ message }) => message),
    forks: /^.* builds in forks .*$/m.exec(stderr)?.[0],
    exitCode,
  };
}
/** The first fork below the driver that has come to the engine and is not `other`. */
async function forkInEngine(driver: ReturnType<typeof drive>, other?: number) {
  const compiles = (pid: number) => {
    try {
      return readdirSync(`/proc/${pid}/task`).some(
        thread => readFileSync(`/proc/${pid}/task/${thread}/comm`, "utf8") === "AOT build\n",
      );
    } catch {
      return false;
    }
  };
  while (driver.exitCode === null) {
    const [, build, fork] = processesBelow(driver.pid);
    if (fork && fork !== other && compiles(fork)) return { build, fork };
    await Bun.sleep(5);
  }
  throw new Error("the driver ended first");
}
const ways = (compiled: string, erased: string, guesses: string, proofs: string) => ({
  "compiled": compiled,
  "under --aot-erase-types": erased,
  "under --aot-testing=FailSpeculations:3": guesses,
  "under --aot-harden=proof-checks": proofs,
});

// The sanitizer's run time and its allocator have threads and locks of their own: such a Bun does not fork.
describe.skipIf(!isLinux || isASAN)("builds that share their front end", () => {
  const further = ["--aot-testing=FailSpeculations:3", "--aot-harden=proof-checks --aot-testing=CheckWalkAtRunTime"];

  test.each(["./typed.ts", "./glob/main.js"])("%s: each writes the bytes that it writes by itself", async entry => {
    using folder = tempDir("shared-front-end", programs);
    const hashOf = (name: string) => Bun.hash(readFileSync(join(String(folder), name)));
    const apart: ReturnType<typeof hashOf>[] = [];
    for (const flags of ["", ...further]) {
      const { exitCode } = await run(build(entry, ...flags.split(" ").filter(Boolean)), String(folder), env);
      expect(exitCode).toBe(0);
      apart.push(hashOf("program"));
    }
    expect(new Set(apart).size).toBe(3);
    const { stderr, exitCode } = await run(build(entry), String(folder), {
      ...env,
      BUN_AOT_FURTHER_BUILDS: further.join("\n"),
    });
    expect(linesOfForks(stderr)).toEqual([
      "[aot] further build 1",
      "[aot] further build 1 ended by exit code 0",
      "[aot] further build 2",
      "[aot] further build 2 ended by exit code 0",
    ]);
    expect(["program", "program.1", "program.2"].map(hashOf)).toEqual(apart);
    expect(exitCode).toBe(0);
  });

  test.each<[string, string[], Record<string, string | undefined>]>([
    ["with two threads", build("./plain.mjs", "--aot-threads=2"), {}],
    ["beside threads that the build counts on", build("./page.mjs"), {}],
    [
      "outside Bun's tests",
      build("./plain.mjs", "--no-compile-runtime"),
      { BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: undefined },
    ],
    ...["--aot-erase-types", "--aot-check=Validate", "--aot-testing=LowersInParts", "--aot-testing=None", "-x"].map(
      (flag): [string, string[], Record<string, string>] => [
        `for ${flag}`,
        build("./plain.mjs"),
        { BUN_AOT_FURTHER_BUILDS: `${further[0]}\n--aot-harden=proof-checks ${flag}` },
      ],
    ),
  ])("nothing forks %s", async (_, cmd, more) => {
    using folder = tempDir("shared-front-end", programs);
    const { stderr, exitCode } = await run(cmd, String(folder), {
      ...env,
      BUN_AOT_FURTHER_BUILDS: further[0],
      ...more,
    });
    expect(linesOfForks(stderr)).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test("a fork whose file can't be kept says so, and the first build goes on", async () => {
    using folder = tempDir("shared-front-end", programs);
    const { stderr, exitCode } = await run(build("./plain.mjs", "--aot-testing=NoExecutable"), String(folder), {
      ...env,
      BUN_AOT_FURTHER_BUILDS: further[0],
    });
    expect(linesOfForks(stderr)).toEqual(["[aot] further build 1", "[aot] further build 1 ended by errno 2"]);
    expect(exitCode).toBe(0);
  });

  test("a fork that a signal ends is named, and the first build goes on", async () => {
    expect(await endWhileForkWaits((_, fork) => process.kill(fork, "SIGKILL"))).toEqual({
      forks: ["[aot] further build 1", "[aot] further build 1 ended by signal 9"],
      still: [],
      hasFileOfFork: false,
      end: 0,
    });
  });

  test.each(["SIGTERM", "SIGKILL"])("a fork ends with a first build that gets %s, and says where", async signal => {
    expect(await endWhileForkWaits(build => process.kill(build, signal))).toEqual({
      forks: ["[aot] further build 1"],
      still: [expect.stringMatching(/^Still compiling .+ in walk\.$/)],
      hasFileOfFork: false,
      end: signal,
    });
  });

  test("run-parallel.ts judges each by itself, and builds one program in 64 apart too", async () => {
    using folder = tempDir("shared-front-end", programs);
    const files = [
      ...["plain.mjs", "typed.ts", "proofs-fail.ts", "all-fail.ts"],
      ...["is-refused.mjs", "page.mjs", "writes-nothing.mjs"],
    ];
    await using driver = drive(String(folder), files, 65, "--jobs=1");
    expect(await outcomeOf(driver, String(folder))).toEqual({
      ways: {
        "plain.mjs": ways("pass", "no types to erase", "pass", "pass"),
        "typed.ts": ways("pass", "pass", "pass", "pass"),
        "proofs-fail.ts": ways("pass", "pass", "pass", "fail"),
        "all-fail.ts": ways("fail", "fail", "fail", "fail"),
        "is-refused.mjs": ways("fail", "fail", "fail", "fail"),
        "page.mjs": ways("pass", "no types to erase", "pass", "pass"),
        "writes-nothing.mjs": ways("fail", "no types to erase", "fail", "fail"),
      },
      messages: expect.objectContaining({
        "proofs-fail.ts": "under --aot-harden=proof-checks: the build ended with exit code 1",
        "writes-nothing.mjs": "the build wrote no executable",
      }),
      forks: "8 of 14 builds in forks of the first | 3 held against a build apart",
      exitCode: 1,
    });
  });

  test("run-parallel.ts fails what has other bytes where it is built apart", async () => {
    using folder = tempDir("shared-front-end", programs);
    symlinkSync("/proc/sys/kernel/random/uuid", join(String(folder), "changes.txt"));
    await using driver = drive(String(folder), ["holds-what-changes.mjs"], 0, "--jobs=1");
    expect(await outcomeOf(driver, String(folder))).toEqual({
      ways: { "holds-what-changes.mjs": ways("fail", "no types to erase", "fail", "fail") },
      messages: { "holds-what-changes.mjs": "built apart it has other bytes than where it shares the front end" },
      forks: "2 of 2 builds in forks of the first | 3 held against a build apart",
      exitCode: 1,
    });
  });

  test("run-parallel.ts fails what writes no file where it is built apart too", async () => {
    using folder = tempDir("shared-front-end", programs);
    await using driver = drive(String(folder), ["writes-nothing.mjs"], 0, "--jobs=1");
    expect(await outcomeOf(driver, String(folder))).toMatchObject({
      messages: { "writes-nothing.mjs": "the build wrote no executable" },
      exitCode: 1,
    });
  });

  test("run-parallel.ts fails the fork in which a build ended, and builds the others apart", async () => {
    using folder = tempDir("shared-front-end", programs);
    await using driver = drive(String(folder), ["takes-long.mjs"], 1, "--jobs=1");
    const outcome = outcomeOf(driver, String(folder));
    const { build } = await forkInEngine(driver);
    process.kill(-build, "SIGTERM");
    expect(await outcome).toEqual({
      ways: { "takes-long.mjs": ways("pass", "no types to erase", "fail", "pass") },
      messages: { "takes-long.mjs": "under --aot-testing=FailSpeculations:3: the build ended with SIGTERM" },
      forks: "1 of 2 builds in forks of the first | 0 held against a build apart",
      exitCode: 1,
    });
  });

  test("run-parallel.ts gives each build its own time limit", async () => {
    using folder = tempDir("shared-front-end", programs);
    await using driver = drive(String(folder), ["waits.mjs"], 1, "--jobs=1", "--seconds-of-a-build=7");
    // A build is asked to end three seconds before its limit.
    const outcome = outcomeOf(driver, String(folder), stderr => ({
      outlivedOneLimitByTheWait: Number(/ 1 builds: ([\d.]+) s/.exec(stderr)?.[1]) > 4 + 1.4,
    }));
    const { fork } = await forkInEngine(driver);
    // A clock is what is tested: this is time of the fork, which the first build is not charged.
    await Bun.sleep(1500);
    process.kill(fork, "SIGKILL");
    process.kill((await forkInEngine(driver, fork)).fork, "SIGKILL");
    expect(await outcome).toEqual({
      outlivedOneLimitByTheWait: true,
      ways: { "waits.mjs": ways("fail", "no types to erase", "fail", "fail") },
      messages: { "waits.mjs": expect.stringMatching(/^the build ended with SIGTERM: it ran over 7 s /) },
      forks: "2 of 2 builds in forks of the first | 0 held against a build apart",
      exitCode: 1,
    });
  });

  test("run-parallel.ts builds all apart where it has slots to spare", async () => {
    using folder = tempDir("shared-front-end", programs);
    await using driver = drive(String(folder), ["plain.mjs"], 0, "--jobs=3");
    expect(await outcomeOf(driver, String(folder))).toEqual({
      ways: { "plain.mjs": ways("pass", "no types to erase", "pass", "pass") },
      messages: { "plain.mjs": undefined },
      forks: undefined,
      exitCode: 0,
    });
  });
});
