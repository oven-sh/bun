// In the CPU profile of a compiled executable a compiled function has what every other function has: a file:// URL, the line of its
// definition and sampled lines, all in the original source.
// Runs alone: it counts the samples that a timer takes.
import { expect } from "bun:test";
import { readFileSync, rmSync } from "fs";
import { bunEnv, bunExe, isDebug, isLinux, isWindows, tempDir } from "harness";
import { join } from "path";
import { cCompiler, without } from "./harness/capabilities";
import { built, spawned } from "./harness/commands";
import { test } from "./supported";

const source = `const deadline = Date.now() + 300;
let total = 0;
function hot(n: number): number {
  const squares = new Map<number, number[]>();
  for (let i = 0; i < n; i++) squares.set(i, [i, i * i]);
  let sum = 0;
  for (const [, pair] of squares) sum += pair[1] % 7;
  return sum;
}
while (Date.now() < deadline) total += hot(10_000);
console.log(total > 0);
`;
const lines = source.split("\n");
const definitionLine = lines.indexOf("function hot(n: number): number {");
const lastLine = lines.indexOf("}", definitionLine);

type ProfileNode = {
  id: number;
  children?: number[];
  callFrame: { functionName: string; scriptId: string; url: string; lineNumber: number };
  hitCount: number;
  positionTicks?: { line: number; ticks: number }[];
};

function readNodes(file: string): ProfileNode[] {
  return JSON.parse(readFileSync(file, "utf8")).nodes;
}
async function buildProgram(cwd: string, ...args: string[]) {
  const build = await spawned([bunExe(), "build", "--compile", "--aot", ...args, "--outfile", "program"], cwd, {
    ...bunEnv,
    NO_COLOR: "1",
  });
  built(build);
  return build.stderr;
}
const buildProgramThatProfilesItself = (cwd: string, ...args: string[]) =>
  buildProgram(cwd, "--compile-exec-argv=--cpu-prof --cpu-prof-name=own.cpuprofile", ...args);
type HitCountsByCall = Record<string, number>;
// On a busy machine the thread that samples gets to run a few times in 100 ms, or not once. So this adds up runs until `check` passes,
// or has seen too many samples to blame that.
async function checkSamples(
  cwd: string,
  env: typeof bunEnv,
  check: (hits: HitCountsByCall) => void,
  onRun = (_: ProfileNode[]) => {},
  cmd = [join(cwd, "program")],
) {
  const hits: HitCountsByCall = {};
  let total = 0;
  for (const end = Date.now() + 20_000; ;) {
    const { stdout, exitCode } = await spawned(cmd, cwd, env);
    expect({ stdout, exitCode }).toEqual({ stdout: "true\n", exitCode: 0 });
    const nodes = readNodes(join(cwd, "own.cpuprofile"));
    rmSync(join(cwd, "own.cpuprofile"));
    expect(nodes.length).toBeGreaterThan(1);
    onRun(nodes);

    const byId = new Map(nodes.map(node => [node.id, node]));
    for (const caller of nodes) {
      for (const callee of (caller.children ?? []).map(id => byId.get(id)!)) {
        const call = `${caller.callFrame.functionName} > ${callee.callFrame.functionName}`;
        hits[call] = (hits[call] ?? 0) + callee.hitCount;
        total += callee.hitCount;
      }
    }

    const isLastRun = total >= 2000 || Date.now() >= end;
    if (total < 400 && !isLastRun) continue;
    try {
      return check(hits);
    } catch (error) {
      if (isLastRun) throw error;
    }
  }
}
// The steps take about as long as one another. A sample whose stack could not be read goes to (module).
const areMostlyIn =
  (...steps: string[][]) =>
  (allHits: HitCountsByCall) => {
    const { "(root) > (program)": _program, "(root) > (garbage collector)": _collector, ...hits } = allHits;
    const sum = (calls: string[]) => calls.reduce((sum, call) => sum + (hits[call] ?? 0), 0);
    const total = sum(Object.keys(hits));
    expect(hits).toSatisfy(
      () =>
        sum(steps.flat()) > total * 0.7 &&
        sum(["(root) > (module)"]) < total / 10 &&
        steps.every(calls => sum(calls) > total / steps.length / 3) &&
        steps.flat().every(call => hits[call] > total / 50),
    );
  };
const isHot = (node: ProfileNode) => node.callFrame.functionName === "hot";
const definitionLines = (nodes: ProfileNode[]) => [...new Set(nodes.map(node => node.callFrame.lineNumber))];

test("a compiled function in a CPU profile", async () => {
  using dir = tempDir("aot-cpu-profile-urls", { "main.ts": source });
  const cwd = String(dir);
  // With both formats the name gets each format's extension.
  const profilerFlags = "--cpu-prof --cpu-prof-md --cpu-prof-dir=profiles --cpu-prof-name=own";
  built(
    await spawned(
      [
        bunExe(),
        "build",
        "--compile",
        "--aot",
        `--compile-exec-argv=${profilerFlags}`,
        "main.ts",
        "--outfile",
        "program",
      ],
      cwd,
      bunEnv,
    ),
  );
  const compiled = await spawned([join(cwd, "program")], cwd, bunEnv);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: "true\n", exitCode: 0 });

  const nodes = readNodes(join(cwd, "profiles", "own.cpuprofile"));
  const hot = nodes.filter(isHot);
  expect(definitionLines(hot)).toEqual([definitionLine]);
  for (const node of hot) expect(node.callFrame.url).toMatch(/^file:\/\/.*\/main\.ts$/);

  // positionTicks has one-based lines.
  const sampledLines = hot.flatMap(node => node.positionTicks ?? []).map(tick => tick.line);
  expect(sampledLines.filter(line => line <= definitionLine || line > lastLine + 1)).toEqual([]);
  // Only a sample taken while hot() calls into the runtime has a position. Windows' timer resolution allows about 20 samples in 300 ms: too few to guarantee one.
  if (!isWindows) expect(sampledLines.filter(line => line > definitionLine + 1)).not.toBeEmpty();
  // The others count for the line of the definition.
  const sumOfTicks = (node: ProfileNode) => (node.positionTicks ?? []).reduce((sum, { ticks }) => sum + ticks, 0);
  expect(hot.map(sumOfTicks)).toEqual(hot.map(node => node.hitCount));

  expect(nodes.map(node => node.callFrame.url).filter(url => /^([A-Za-z]:|\/|\\\\)/.test(url))).toEqual([]);

  // The markdown profile shows a path, not a URL, and a one-based line.
  const markdown = readFileSync(join(cwd, "profiles", "own.md"), "utf8");
  const hotLocations = Array.from(markdown.matchAll(/\| `hot` \| `(.*)` \|$/gm), match => match[1]);
  expect(hotLocations).not.toBeEmpty();
  const isInsideHot = (location: string) => {
    const line = Number(/^(?!file:).*[\\/]main\.ts:(\d+)$/.exec(location)?.[1]);
    return line > definitionLine && line <= lastLine + 1;
  };
  expect(hotLocations.filter(location => !isInsideHot(location))).toEqual([]);

  const plain = await spawned(
    [bunExe(), "--cpu-prof", "--cpu-prof-dir=profiles", "--cpu-prof-name=plain.cpuprofile", "main.ts"],
    cwd,
    bunEnv,
  );
  expect(plain.exitCode).toBe(0);
  expect(definitionLines(readNodes(join(cwd, "profiles", "plain.cpuprofile")).filter(isHot))).toEqual([definitionLine]);
}, 120_000);

// Compiled code runs one job after another without returning to the code that entered it.
const jobs = `
  async function firstAsync() { await 0; busy("firstAsync"); }
  async function secondAsync() { await 0; busy("secondAsync"); }
  function handler() { busy("handler"); }
  function nextHandler() { busy("nextHandler"); }
  function microtask() { busy("microtask"); }
  async function* generator() { await 0; busy("generator"); yield 1; busy("consumer"); }
  async function consumer() { for await (const _ of generator()) busy("consumer"); }
  function timer() {
    busy("timer");
    firstAsync();
    secondAsync();
    Promise.resolve().then(handler).then(nextHandler);
    Promise.resolve().then(function firstOfChain() { busy("firstOfChain"); }).then(function secondOfChain() { busy("secondOfChain"); });
    queueMicrotask(microtask);
    consumer();
  }
  setTimeout(timer, 1);`;
const namesOfJobs = Array.from(jobs.matchAll(/busy\("(.+?)"\)/g), match => match[1]);
const missesStacks = { ...bunEnv, BUN_JSC_forceSamplingProfilerToMissStacks: "1" };

test("a job that returns before its stack is read belongs to its own function", async () => {
  using dir = tempDir("aot-cpu-profile-jobs", {
    "main.mjs": `
      let calls = 0;
      function busy() {
        calls++;
        for (const end = performance.now() + 60; performance.now() < end; );
      }
      process.on("exit", () => console.log(calls === ${namesOfJobs.length}));
      ${jobs}`,
  });
  const cwd = String(dir);
  expect(await buildProgramThatProfilesItself(cwd, "--explain=statistics", "main.mjs")).toMatch(
    /^ReactionChainsBuilt 1$/m,
  );

  const names = new Set<string>();
  await checkSamples(
    cwd,
    missesStacks,
    () => {
      expect([...names]).toEqual(expect.arrayContaining(namesOfJobs));
      expect([...names]).not.toContain("busy");
    },
    nodes => {
      for (const { callFrame } of nodes) if (callFrame.url.endsWith("/main.mjs")) names.add(callFrame.functionName);
    },
  );
});

test("so does a job or a module that starts the profile", async () => {
  const module = (name: string, imports = "") => `import { busy } from "./busy.mjs"; ${imports} busy("${name}");`;
  using dir = tempDir("aot-cpu-profile-started-by-job", {
    "busy.mjs": `
      import { Session } from "node:inspector";
      const session = new Session();
      session.connect();
      session.post("Profiler.enable");
      const found = [];
      export function busy(job) {
        const names = new Set();
        const deadline = Date.now() + 4000;
        for (let ms = 5, samples = 0; !names.size && samples < 50 && Date.now() < deadline; ms = Math.min(ms * 2, 1000)) {
          session.post("Profiler.start");
          for (const end = performance.now() + ms; performance.now() < end; );
          const { profile } = session.post("Profiler.stop");
          samples += profile.samples.length;
          for (const { hitCount, callFrame } of profile.nodes)
            if (hitCount && callFrame.url) names.add(callFrame.functionName + "@" + callFrame.url.split("/").at(-1));
        }
        found.push(job + " is in " + [...names]);
      }
      process.on("exit", () => console.log(found.sort().join("\\n")));`,
    "main.mjs": `
      ${module("main.mjs", `import "./imported.mjs"; import one from "./one.cjs"; import two from "./two.cjs"; globalThis.used = one + two;`)}
      ${jobs}
      setTimeout(() => import("./late.mjs").then(() => import("./late.cjs")), 1);`,
    "imported.mjs": module("imported.mjs"),
    "late.mjs": module("late.mjs", `import "./lateImport.mjs";`),
    "lateImport.mjs": module("lateImport.mjs"),
    "one.cjs": `require("./busy.mjs").busy("one.cjs"); module.exports = 1;`,
    "two.cjs": `require("./busy.mjs").busy("two.cjs"); module.exports = 2;`,
    "late.cjs": `require("./busy.mjs").busy("late.cjs"); module.exports = arguments.length;`,
  });
  const cwd = String(dir);
  await buildProgram(cwd, "main.mjs");

  const expected = [
    ...namesOfJobs.map(name => `${name} is in ${name}@main.mjs\n`),
    ...["main.mjs", "imported.mjs", "late.mjs", "lateImport.mjs"].map(file => `${file} is in (module)@${file}\n`),
    ...["one.cjs", "two.cjs", "late.cjs"].map(file => `${file} is in @${file}\n`),
  ].sort();
  for (const cmd of [[join(cwd, "program")], [bunExe(), "main.mjs"]]) {
    const { stdout, exitCode } = await spawned(cmd, cwd, missesStacks);
    expect({ stdout: stdout.replaceAll("\r\n", "\n"), exitCode }).toEqual({ stdout: expected.join(""), exitCode: 0 });
  }
});

test("a collection ends the profiles that nothing can stop, and no other", async () => {
  using dir = tempDir("aot-cpu-profile-dropped", {
    "main.mjs": `
      import { readdirSync, readFileSync } from "node:fs";
      import { Session } from "node:inspector";
      import { Worker } from "node:worker_threads";
      function startedSession() {
        const session = new Session();
        session.connect();
        session.post("Profiler.enable");
        session.post("Profiler.start");
        return session;
      }
      function busy(ms) {
        for (const end = performance.now() + ms; performance.now() < end; );
      }
      let hasSamples = false;
      for (let ms = 10; ms < 2000 && !hasSamples; ms *= 2) {
        const session = startedSession();
        for (let i = 0; i < 20; i++) startedSession();
        busy(ms);
        Bun.gc(true);
        hasSamples = session.post("Profiler.stop").profile.nodes.some(node => node.hitCount && node.callFrame.url);
      }
      if (${isLinux}) {
        // By what Linux leaves of the name "jsc.sampling-profiler.thread".
        const samplers = () =>
          readdirSync("/proc/self/task").filter(thread => {
            try {
              return readFileSync("/proc/self/task/" + thread + "/comm", "utf8").trim() === "thread";
            } catch {}
          }).length;
        globalThis.session = startedSession();
        for (const end = performance.now() + 20_000; !samplers() && performance.now() < end; ) await Bun.sleep(1);
        const started = samplers() > 0;
        globalThis.session = undefined;
        for (const end = performance.now() + 20_000; samplers() && performance.now() < end; Bun.gc(true)) await Bun.sleep(1);
        console.log(started, samplers());
      }

      const worker = new Worker(new URL("./worker.mjs", import.meta.url));
      // What was awaited last can stay in a slot of the frames above a script that nothing writes.
      async function dropAllButTheLast(count) {
        let stop;
        for (let i = 0; i < count; i++) ({ stop } = await worker.startCpuProfile());
        return stop;
      }
      const stop = await dropAllButTheLast(100);
      const kept = [];
      function unlessTooMany(error) {
        if (error.code !== "ERR_CPU_PROFILE_TOO_MANY") throw error;
      }
      for (const end = performance.now() + 20_000; kept.length < 99 && performance.now() < end; Bun.gc(true))
        for (let handle; (handle = await worker.startCpuProfile().catch(unlessTooMany)); ) kept.push(handle);
      console.log(hasSamples, kept.length, JSON.parse(await stop()).endTime > 0);
      await worker.terminate();`,
    "worker.mjs": `setInterval(() => {}, 1e6);`,
  });
  const cwd = String(dir);
  await buildProgram(cwd, "main.mjs", "worker.mjs");
  const { stdout, stderr, exitCode } = await spawned([join(cwd, "program")], cwd, bunEnv);
  expect({ stdout: stdout.replaceAll("\r\n", "\n"), stderr, exitCode }).toEqual({
    stdout: (isLinux ? "true 0\n" : "") + "true 99 true\n",
    stderr: "",
    exitCode: 0,
  });
});

test.skipIf(!without("hardened build"))("a program file has the frames that an executable has", async () => {
  using dir = tempDir("aot-cpu-profile-program-file", {
    "main.ts": `
      const list = Array.from({ length: 1000 }, (_, id) => ({ id }));
      function computes(): number { let sum = 0; for (let i = 0; i < 100_000; i++) sum = (sum * 31 + i) | 0; return sum; }
      function clones(): number { return structuredClone(list).length; }
      let total = 0;
      for (const step of [computes, clones])
        for (const end = Date.now() + 200; Date.now() < end; ) total |= step();
      console.log(total !== 0);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "--no-compile-runtime", "main.ts");

  await checkSamples(
    cwd,
    bunEnv,
    areMostlyIn(["(module) > computes"], ["clones > structuredClone"]),
    nodes => {
      for (const { callFrame } of nodes.filter(node => node.callFrame.functionName === "clones")) {
        expect(callFrame).toMatchObject({ url: expect.stringMatching(/^file:\/\/.*\/main\.ts$/), lineNumber: 3 });
      }
    },
    [bunExe(), "--aot-program-file", "program"],
  );
});

test("a job that calls no function is (program)", async () => {
  using dir = tempDir("aot-cpu-profile-jobs-without-function", {
    "main.mjs": `
      import { Session } from "node:inspector";
      const session = new Session();
      session.connect();
      session.post("Profiler.enable");
      session.post("Profiler.setSamplingInterval", { interval: 100 });
      async function before() { await 0; }
      const resolved = Promise.resolve();
      const right = [], wrong = [];
      const deadline = Date.now() + 30_000;
      // A thread that is kept from running collects samples wherever it happens to be, so one batch proves nothing.
      let hits = { "before": 0, "(program)": 0 };
      for (let jobs = 20_000; right.length < 3 && wrong.length < 3 && Date.now() < deadline; ) {
        resolved.then(() => session.post("Profiler.start"));
        before();
        for (let i = 0; i < jobs; i++) resolved.then();
        const { profile } = await resolved.then(() => session.post("Profiler.stop"));
        for (const { callFrame, hitCount } of profile.nodes)
          if (callFrame.functionName in hits) hits[callFrame.functionName] += hitCount;
        if (hits["before"] + hits["(program)"] < 50) {
          jobs = Math.min(jobs * 2, 1_000_000);
          continue;
        }
        (hits["(program)"] > 5 * hits["before"] ? right : wrong).push(hits);
        hits = { "before": 0, "(program)": 0 };
      }
      console.log(right.length > wrong.length || wrong);`,
  });
  const cwd = String(dir);
  await buildProgram(cwd, "main.mjs");

  const { stdout, exitCode } = await spawned([join(cwd, "program")], cwd, bunEnv);
  expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "true", exitCode: 0 });
});

test("a native function has a frame of its own", async () => {
  using dir = tempDir("aot-cpu-profile-native-functions", {
    "main.ts": `
      import { statSync } from "node:fs";
      const list = Array.from({ length: 1000 }, (_, id) => ({ id }));
      const text = JSON.stringify(list);
      const table: any = {
        clone: structuredClone,
        reviver(_key: string, value: unknown) { structuredClone(value); return value; },
        get other() { return 1; },
      };
      const key = (name: string) => (process.argv.length > 50 ? "" : name);
      function clones(): number { return structuredClone(list).length; }
      function clonesByValue(): number { return table[key("clone")](list).length; }
      function stats(): number { return statSync(process.execPath).size; }
      function constructs(): number { return new URL("https://example.com/" + text).pathname.length; }
      function revives(): number { return JSON.parse(text, table[key("reviver")]).length; }
      function maps(): number { return (list as any)[key("map")]((item: any) => item.id).length; }
      let total = 0;
      for (const step of [clones, clonesByValue, stats, constructs, revives, maps])
        for (const end = Date.now() + 200; Date.now() < end; ) total += step();
      function reacts() { for (const end = Date.now() + 200; Date.now() < end; ); }
      reacts.prototype.isMadeInFull = true;
      Promise.resolve().then(reacts.bind(null));
      console.log(total > 0);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  await checkSamples(
    cwd,
    bunEnv,
    hits =>
      expect(Object.keys(hits)).toEqual(
        expect.arrayContaining([
          "bound reacts > reacts",
          "clones > structuredClone",
          "clonesByValue > structuredClone",
          "stats > statSync",
          "constructs > URL",
          "revives > parse",
          "parse > reviver",
          "reviver > structuredClone",
          "maps > map",
        ]),
      ),
    nodes => expect(nodes.filter(({ callFrame }) => !callFrame.url && callFrame.scriptId !== "0")).toEqual([]),
  );
});

test("what the runtime does for a function without a frame of its own belongs to that function", async () => {
  using dir = tempDir("aot-cpu-profile-helpers", {
    "main.ts": `
      const flat = (text: string) => Buffer.from(text, "latin1").toString("latin1");
      const long = Buffer.alloc(20_000, "a").toString("latin1");
      const text = flat(long + "b");
      const names = Array.from({ length: 500 }, (_, id) => ({ name: flat("n" + (10_000 + id)) }));
      const table: any = {
        text,
        same: flat(long + "b"),
        other: flat(long + "c"),
        isLast(item: any) { return item.name === "n10499"; },
        get getter() { return text.indexOf(key("b")); },
      };
      const key = (name: string) => (process.argv.length > 50 ? "" : name);
      function finds(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += text.indexOf(key("b")); return sum; }
      function equals(): number { let sum = 0; const a = table[key("text")], b = table[key("same")]; for (let i = 0; i < 100; i++) sum += +(a === b); return sum; }
      function compares(): number { let sum = 0; const a = table[key("text")], b = table[key("other")]; for (let i = 0; i < 100; i++) sum += +(a < b); return sum; }
      function getters(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += table[key("getter")]; return sum; }
      function literals(): number { let sum = 0; const isLast = table[key("isLast")]; for (let i = 0; i < 10; i++) for (const item of names) sum += +isLast(item); return sum; }
      function adds(): number {
        let sum = 0;
        for (let i = 0; i < 10; i++) {
          table.add = function add() { return i + sum; };
          // A debug build would spend half of this step in the one collection of its 20,000 closures.
          for (let calls = 0; calls < ${isDebug ? 3000 : 300}; calls++) sum += table[key("add")]() & 1;
        }
        return sum;
      }
      let total = 0;
      // The clock is a system call on Alpine aarch64, and a signal that is on its way is delivered at the end of it.
      for (const step of [finds, equals, compares, getters, literals, adds])
        for (const end = Date.now() + 200; Date.now() < end; ) for (let i = 0; i < 8; i++) total += step();
      console.log(total > 0);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  await checkSamples(
    cwd,
    bunEnv,
    areMostlyIn(
      ["(module) > finds"],
      ["(module) > equals"],
      ["(module) > compares"],
      ["getters > getter"],
      ["literals > isLast"],
      ["(module) > adds", "adds > add"],
    ),
  );
});

test("a slow allocation and the capture of a stack belong to the function that asked for them", async () => {
  using dir = tempDir("aot-cpu-profile-slow-paths", {
    "main.ts": `
      const key = (name: string) => (process.argv.length > 50 ? "" : name);
      const table: any = {
        Base: class Base { x: number; constructor(x: number) { this.x = x; } },
        below(depth: number): number { return depth ? table[key("below")](depth - 1) + 1 : errors(); },
      };
      function heirs(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += Reflect.construct(table[key("Base")], [i], function () {}).x; return sum; }
      function errors(): number { let sum = 0; for (let i = 0; i < 25; i++) sum += new Error("").message.length; return sum; }
      function captures(): number { return table[key("below")](200) + 1; }
      Error.stackTraceLimit = 200;
      let total = 0;
      for (const step of [heirs, captures])
        for (let end = Date.now() + 400, rounds = 0; Date.now() < end || rounds < 30; rounds++) total += step();
      console.log(total > 0);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  await checkSamples(cwd, bunEnv, areMostlyIn(["heirs > Base"], ["below > errors"]));
});

test("a function is below the function that called it", async () => {
  using dir = tempDir("aot-cpu-profile-callers", {
    "main.ts": `
      const key = (name: string) => (process.argv.length > 50 ? "" : name);
      const table: any = {
        rest(...list: number[]) { return list.length; },
        counts() { return arguments.length; },
        Plain: function Plain(this: any, x: number) { this.x = table[key("rest")](x); },
        Class: class Class { x: number; constructor(x: number) { this.x = table[key("counts")](x); } },
        repeats(step: (x: number) => number) { let sum = 0; for (let i = 0; i < 10_000; i++) sum += step(i); return sum; },
      };
      const list = [1, 2];
      function callsRest(x: number): number { return table[key("rest")](x, x) + 1; }
      function callsCounts(x: number): number { return table[key("counts")](x, x, x) + 1; }
      function spreads(x: number): number { return table[key("counts")](...list) + x; }
      function makesPlain(x: number): number { return new table[key("Plain")](...list).x + x; }
      function makesClass(x: number): number { return new table[key("Class")](...list).x + x; }
      let total = 0;
      for (const step of [callsRest, callsCounts, spreads, makesPlain, makesClass])
        for (const end = Date.now() + 300; Date.now() < end; ) total += table[key("repeats")](step);
      console.log(total > 0);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  const callers: Record<string, string[]> = {
    repeats: ["(module)"],
    callsRest: ["repeats"],
    callsCounts: ["repeats"],
    spreads: ["repeats"],
    makesPlain: ["repeats"],
    makesClass: ["repeats"],
    Plain: ["makesPlain"],
    Class: ["makesClass"],
    rest: ["callsRest", "Plain"],
    counts: ["callsCounts", "spreads", "Class"],
  };
  await checkSamples(cwd, bunEnv, hits => {
    let right = 0;
    let wrong = 0;
    for (const [call, count] of Object.entries(hits)) {
      const [caller, callee] = call.split(" > ");
      if (callers[callee]?.includes(caller)) right += count;
      else if (callee in callers) wrong += count;
    }
    expect(hits).toSatisfy(() => right > 200 * wrong);
  });
});

test("an interpreted function has a frame of its own", async () => {
  using dir = tempDir("aot-cpu-profile-interpreted", {
    "main.ts": `
      const key = (name: string) => (process.argv.length > 50 ? "" : name);
      const text = Buffer.from(Buffer.alloc(200_000, "a").toString("latin1") + "b", "latin1").toString("latin1");
      const steps = (globalThis as any)[key("Function")]("text", "map", "compiled", "nothing", \`
        let next = 0;
        function interpreted() { return nothing | 0; }
        return {
          finds() { let sum = 0; for (let i = 0; i < 20; i++) sum += text.indexOf("b"); return sum; },
          sets() { for (let i = 0; i < 1000; i++) map.set((next = (next + 7919) & 0x3ffff) + 0.5, i); return 1; },
          gets() { for (let i = 0; i < 1000; i++) map.get((next = (next + 7919) & 0x3ffff) + 0.5); return 1; },
          evaluates() { return eval("let sum = 0; for (let i = 0; i < 10000; i++) sum += i & 3; sum"); },
          afterNative(end) { do for (let i = 0; i < 1000; i++) map.get(-1) | 0; while (Date.now() < end); return 1; },
          afterInterpreted(end) { do for (let i = 0; i < 1000; i++) interpreted(), nothing | 0; while (Date.now() < end); return 1; },
          afterCompiled(end) { do for (let i = 0; i < 1000; i++) compiled(i), nothing | 0; while (Date.now() < end); return 1; },
        }\`)(text, new Map(), (x: number) => x + 1);
      function callsFinds(): number { return steps.finds() + 1; }
      function callsSets(): number { return steps.sets() + 1; }
      function callsGets(): number { return steps.gets() + 1; }
      function callsEvaluates(): number { return steps.evaluates() + 1; }
      function callsAfterNative(end: number): number { return steps.afterNative(end) + 1; }
      function callsAfterInterpreted(end: number): number { return steps.afterInterpreted(end) + 1; }
      function callsAfterCompiled(end: number): number { return steps.afterCompiled(end) + 1; }
      let total = 0;
      for (const step of [callsFinds, callsSets, callsGets, callsEvaluates])
        for (const end = Date.now() + 200; Date.now() < end; ) for (let i = 0; i < 8; i++) total += step();
      const stepsWithClock = [callsAfterNative, callsAfterInterpreted, callsAfterCompiled];
      // The first call of each generates bytecode.
      for (const step of stepsWithClock) step(0);
      setImmediate(function outermost() { for (const step of stepsWithClock) step(Date.now() + 120); });
      console.log(total > 0);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  await checkSamples(cwd, bunEnv, allHits => {
    const calls = Object.entries(allHits);
    // The share of the loop around a short call depends on the build.
    const isLeftOut = (call: string) => /after|> sets$|> gets$/.test(call);
    const hits = Object.fromEntries(calls.filter(([call]) => !isLeftOut(call)));
    areMostlyIn(["finds > indexOf"], ["sets > set"], ["gets > get"], ["eval > "])(hits);
    expect(Object.keys(allHits)).toEqual(
      expect.arrayContaining([
        "callsFinds > finds",
        "callsSets > sets",
        "callsGets > gets",
        "callsEvaluates > evaluates",
        "evaluates > eval",
      ]),
    );

    // What it does between two calls goes neither to its caller nor, for want of a stack, to the outermost function.
    const between = ["Native", "Interpreted", "Compiled"].map(kind => allHits[`callsAfter${kind} > after${kind}`]);
    const inCallers = calls.reduce((sum, [call, count]) => sum + (call.includes("outermost") ? count : 0), 0);
    const inSteps = between.reduce((sum, count) => sum + count);
    expect(allHits).toSatisfy(() => between.every(count => count > inSteps / 10) && inCallers < inSteps / 40);
  });
});

test("a call that fails before it begins belongs to the function that makes it", async () => {
  using dir = tempDir("aot-cpu-profile-failed-call", {
    "main.ts": `
      const key = (name: string) => (process.argv.length > 50 ? "" : name);
      // It takes a while to write it into the message of an error.
      const number: any = 10n ** BigInt(2000 + process.argv.length);
      const accessors: any = { get x() { return number; }, set y(value: number) {} };
      const interpreted = (globalThis as any)[key("Function")]("number", \`
        return {
          calls() { for (let i = 0; i < 50; i++) try { number(); } catch {} },
          makesTailCall() { "use strict"; return number(); },
        }\`)(number);
      class Orphan extends (null as any) { constructor() { super(); } }
      class Subclass extends Promise<void> {}
      const queues = (queue: () => Promise<unknown>) => async function awaits() {
        for (let i = 0; i < 50; i++) try { await queue(); } catch {}
      };
      const steps = [
        interpreted.calls,
        function callsCompiled() { for (let i = 0; i < 50; i++) try { number(); } catch {} },
        function sets() { for (let i = 0; i < 50; i++) try { accessors.x = i; } catch {} },
        function gets() { for (let i = 0; i < 5000; i++) accessors.y; },
        function readsCallee() { for (let i = 0; i < 50; i++) try { arguments.callee; } catch {} },
        function constructs() { for (let i = 0; i < 50; i++) try { new Orphan(); } catch {} },
        queues(function plain() { return Promise.resolve().then(function job() { return interpreted.makesTailCall(); }); }),
        queues(function proxy() { return Promise.resolve().then(new Proxy(function target() { return interpreted.makesTailCall(); }, {})); }),
        queues(function subclass() { return Subclass.resolve().finally(function cleanup() { return interpreted.makesTailCall(); }); }),
      ];
      for (const step of steps) for (const end = Date.now() + 100; Date.now() < end; ) await step();
      console.log(true);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  await checkSamples(cwd, bunEnv, hits => {
    const hitsIn = (...names: string[]) =>
      Object.entries(hits).reduce((sum, [call, count]) => sum + (names.includes(call.split(" > ")[1]) ? count : 0), 0);
    const names = ["calls", "callsCompiled", "sets", "gets", "readsCallee", "Orphan", "job", "target", "cleanup"];
    const expected = names.map(name => hitsIn(name));
    expect(hits).toSatisfy(
      () =>
        Math.min(...expected) > Math.max(...expected) / 5 &&
        Math.min(...expected) > 3 * hitsIn("(unknown)", "(host)", ""),
    );
  });
});

test("a built-in function without a frame belongs to the function that returns its result", async () => {
  using dir = tempDir("aot-cpu-profile-tail-calls", {
    "main.ts": `
      const big = 10n ** BigInt(2000 + process.argv.length);
      const text = Buffer.alloc(200_000, "a").toString("latin1");
      const list = Array.from({ length: 1000 }, (_, i) => i);
      const getter = (function () { return Object.getOwnPropertyDescriptor(arguments, "callee")!.get!; })();
      const table: any = { nested() { return String(big); } };
      const jobs = [
        function converts() { return String(big); },
        function upper() { return text.toUpperCase(); },
        function joins() { return list.join(); },
        function keys() { return Object.keys(list); },
        function calls() { return table[process.argv.length > 50 ? "" : "nested"]().length; },
        new Proxy(function target() { return getter(); }, {}),
      ];
      for (const job of jobs)
        for (const end = Date.now() + 150; Date.now() < end; )
          for (let i = 0; i < 5; i++) try { await Promise.resolve().then(job); } catch {}
      console.log(true);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  await checkSamples(
    cwd,
    bunEnv,
    areMostlyIn(
      ["(root) > converts"],
      ["(root) > upper"],
      ["(root) > joins"],
      ["(root) > keys"],
      ["calls > nested"],
      ["(root) > target"],
    ),
  );
});

test("a function of WebAssembly has a frame of its own", async () => {
  using dir = tempDir("aot-cpu-profile-wasm", {
    // (table funcref (elem $leaf $framed))
    // (func $leaf (param $x i32) (result i32) (i32.mul (local.get $x) (local.get $x)))
    // (func $framed (param $x i32) (result i32) (i32.add (call_indirect (local.get $x) (i32.const 0)) (local.get $x)))
    // (func $loop (export "loop") (param $count i32) (param $callee i32) (result i32) ;; calls $callee $count times
    "module.wasm": Buffer.from(
      "0061736d01000000010c0260017f017f60027f7f017f030403000001040401700002070801046c6f6f7000020908010041000b0200010a35" +
        "030700200020006c0b0c002000410011000020006a0b1e01017f03402002200020011100006a2102200041016b22000d000b20020b" +
        "001c046e616d6501150300046c65616601066672616d656402046c6f6f70",
      "hex",
    ),
    "main.ts": `
      import path from "./module.wasm" with { type: "file" };
      const { exports } = new WebAssembly.Instance(new WebAssembly.Module(await Bun.file(path).bytes()));
      const loop = exports.loop as (count: number, callee: number) => number;
      let total = 0;
      for (const callee of [0, 1])
        for (const end = Date.now() + 500; Date.now() < end; ) total += loop(20_000, callee) | 1;
      console.log(total !== 0);`,
  });
  const cwd = String(dir);
  await buildProgramThatProfilesItself(cwd, "main.ts");

  await checkSamples(cwd, { ...bunEnv, BUN_JSC_crashIfInterpreterIsUsed: "1" }, hits =>
    expect(
      Object.keys(hits)
        .filter(call => call.includes("> .wasm-function"))
        .sort(),
    ).toEqual([
      ".wasm-function[framed] > .wasm-function[leaf]",
      ".wasm-function[loop] > .wasm-function[framed]",
      ".wasm-function[loop] > .wasm-function[leaf]",
      "wasm-stub > .wasm-function[loop]",
    ]),
  );
});

// musl keeps other values in rbp.
test.skipIf(!isLinux || process.arch !== "x64" || !!without("C compiler"))(
  "time in a C library that overwrites the frame pointer belongs to the function that called it",
  async () => {
    using dir = tempDir("aot-cpu-profile-frame-pointer", {
      "library.c": `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <math.h>
        #include <time.h>

        static void spin(void) {
          long count = 20000;
          __asm__ volatile("xor %%ebp, %%ebp\\n1: dec %0\\njnz 1b" : "+b"(count) : : "rbp", "cc");
        }

        #define SPIN_AND_CALL(name, ...) \\
          static __typeof__(name) *next; \\
          if (!next) next = dlsym(RTLD_NEXT, #name); \\
          spin(); \\
          return next(__VA_ARGS__)

        double sin(double x) { SPIN_AND_CALL(sin, x); }
        double pow(double x, double y) { SPIN_AND_CALL(pow, x, y); }
        int clock_gettime(clockid_t clock, struct timespec *time) { SPIN_AND_CALL(clock_gettime, clock, time); }`,
      "main.ts": `
        const table: any = {
          sine(x: number) { return Math.sin(x) + Math.sin(x + 1) * Math.sin(x + 2); },
          clock() { return performance.now() + performance.now() * performance.now(); },
          get getter() { return Date.now(); },
        };
        const key = (name: string) => (process.argv.length > 50 ? "" : name);
        function sines(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += Math.sin(i + 0.5); return sum; }
        function powers(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += (i + 0.5) ** 1.7; return sum; }
        function clocks(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += performance.now(); return sum; }
        function dates(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += new Date().getTime(); return sum; }
        function getters(): number { let sum = 0; for (let i = 0; i < 100; i++) sum += table[key("getter")]; return sum; }
        function alternates(): number {
          const both = [table[key("sine")], table[key("clock")]];
          let sum = 0;
          for (let i = 0; i < 100; i++) sum += both[i & 1](i + 0.5);
          return sum;
        }
        let total = 0;
        let spinsInEveryStep = true;
        for (const step of [sines, powers, clocks, dates, getters, alternates]) {
          let rounds = 0;
          for (const end = Date.now() + 100; Date.now() < end; rounds++) total += step();
          spinsInEveryStep &&= rounds < 1000; // 100 spins are 2 million cycles.
        }
        console.log(total > 0 && spinsInEveryStep);`,
    });
    const cwd = String(dir);
    const [library] = await Promise.all([
      spawned(
        [cCompiler!, "-w", "-shared", "-fPIC", "-O2", "-fomit-frame-pointer", "-o", "library.so", "library.c", "-ldl"],
        cwd,
        bunEnv,
      ),
      buildProgramThatProfilesItself(cwd, "main.ts"),
    ]);
    built(library);

    await checkSamples(
      cwd,
      { ...bunEnv, LD_PRELOAD: [join(cwd, "library.so"), bunEnv.LD_PRELOAD].filter(Boolean).join(":") },
      areMostlyIn(
        ["(module) > sines"],
        ["(module) > powers"],
        ["(module) > clocks"],
        ["dates > Date"],
        ["getters > getter"],
        ["alternates > sine", "alternates > clock"],
      ),
    );
  },
);
