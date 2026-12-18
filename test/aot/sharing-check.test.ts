// --aot-testing=CheckSharingAtRunTime (aot/runtime/AOTSharingCheck.cpp in JavaScriptCore). ReportNoAccessAsShared stands for an analysis
// that is wrong. In none of these programs do two accesses overlap.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { slot, spawned, withoutCoreDump, withoutCrashReport } from "./harness/commands";
import { describe, test } from "./supported";

// Without the flag, a debug or ASAN build writes the backtrace of a stop to stdout.
const commandThatMayStop = (dir: string) =>
  withoutCoreDump([join(dir, "main.exe"), "--debug-crash-handler-use-trace-string"]);

const check = (...lines: string[]) => checkWith("CheckSharingAtRunTime,ReportNoAccessAsShared", ...lines);

async function checkWith(switches: string, ...lines: string[]) {
  using dir = tempDir("sharing-check", { "main.mjs": lines.join("\n") });
  const spawn = (...cmd: string[]) => slot(() => spawned(cmd, String(dir), { ...bunEnv, ...withoutCrashReport }));
  expect(await spawn(bunExe(), "compile", "main.mjs", `--aot-testing=${switches}`, "--outfile=main.exe")).toMatchObject(
    { exitCode: 0 },
  );
  const { stderr, exitCode } = await spawn(...commandThatMayStop(String(dir)));
  const failure = /sharing check failed: (.*)/.exec(stderr)?.[1];
  if (!failure) expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  else expect(exitCode).not.toBe(0);
  return failure?.replace(/ compiled for one thread at \S*main.mjs:(\d+):\d+/g, " in line $1");
}

describe.concurrent("the check of sharing", () => {
  test("stops a write of a thread to what the main thread has", async () => {
    expect(await check(`const list = [];`, `new Thread(() => list.push(1)).join();`)).toBe(
      "a write in line 2 on thread 1 goes to what another thread has (Array)",
    );
  });

  test("stops a write behind a read of another thread", async () => {
    expect(await check(`const o = { a: 1 };`, `new Thread(() => o.a).join();`, `o.a = 2;`)).toBe(
      "a write in line 3 on thread 0 meets a read in line 2 on thread 1 (Object)",
    );
  });

  test("finds a write between the publication and the first touch of another thread", async () => {
    expect(
      await check(
        `const lock = new Lock();`,
        `lock.hold(() => { const list = [], box = { list };`,
        `  new Thread(box => { lock.hold(() => {}); return box.list.length; }, box);`,
        `  list.push(1); });`,
      ),
    ).toBe("a read in line 3 on thread 1 meets a write in line 4 on thread 0 (Array)");
  });

  test("lets pass writes before the publication, to other names and to a result", async () => {
    expect(
      await check(
        `function run() { const o = { list: [], count: 0 }; o.list.push(1);`,
        `  const result = new Thread(o => { const copy = [...o.list]; copy.push(2); return copy; }, o).join();`,
        `  o.count = result.push(3); new Thread(list => list.length, result).join(); }`,
        `for (let i = 0; i < 20; i++) { run(); Bun.gc(true); }`,
      ),
    ).toBeUndefined();
  });

  // The next Worker has its VM and its objects where the last one had them.
  test("forgets the objects of a Worker that was terminated", async () => {
    expect(
      await checkWith(
        "CheckSharingAtRunTime",
        `if (Bun.isMainThread) for (let i = 0; i < 20; i++) {`,
        `  const worker = new Worker(import.meta.url), closed = new Promise(resolve => worker.addEventListener("close", resolve));`,
        `  await new Promise((resolve, reject) => ((worker.onmessage = resolve), (worker.onerror = reject)));`,
        `  worker.terminate(); await closed;`,
        `} else {`,
        `  class Point { constructor(x) { this.x = x; } }`,
        `  const lock = new Lock(), turn = new Condition(), box = { rounds: 0, last: null };`,
        `  const run = i => { for (;;) { const points = Array.from({ length: 100 }, (_, k) => new Point(i + k)); points.push(new Point(i));`,
        `    lock.hold(() => { box.rounds++; box.last = points; turn.notifyAll(); if (box.rounds === 100) postMessage(0); turn.wait(lock); }); } };`,
        `  for (let i = 0; i < 4; i++) new Thread(run, i); }`,
      ),
    ).toBeUndefined();
  });
});

// AssumeMainSideStaysOnMainThread stands for an analysis that misses the way by which the code gets to a thread.
describe.concurrent("code for the main thread does not run on another", () => {
  const ran = `console.log("ran on", Thread.current.id)`;
  const pending = `const { promise, resolve, reject } = Promise.withResolvers();`;
  const imports = (name: string) => `await new Thread(() => import("./${name}")).asyncJoin();`;
  const cases: Record<string, [stopsIn: string, main: string, others?: Record<string, string>]> = {
    "a module": ["late.mjs", imports("late.mjs"), { "late.mjs": ran }],
    "a module that awaits": ["late.mjs", imports("late.mjs"), { "late.mjs": `${ran}; await null;` }],
    "a CommonJS file": ["late.cjs", `new Thread(() => require("./late.cjs")).join();`, { "late.cjs": ran }],
    "a module behind an await": [
      "main.mjs",
      `${pending} setTimeout(() => new Thread(() => resolve())); await promise; ${ran};`,
    ],
    "a function behind an await": [
      "late",
      `${pending} async function late() { await promise; ${ran}; } late(); new Thread(() => resolve()).join();`,
    ],
    "the handler of an await": [
      "late",
      `${pending} async function late() { try { await promise; } catch { ${ran}; } } late(); new Thread(() => reject()).join();`,
    ],
    "an async generator behind an await": [
      "late",
      `${pending} async function* late() { await promise; ${ran}; } late().next(); new Thread(() => resolve()).join();`,
    ],
    "an async generator at its first step": [
      "late",
      `async function* late() { ${ran}; yield 1; } const it = late(); new Thread(() => void it.next()).join();`,
    ],
    "a listener that may use its rest parameter": [
      "late",
      `process.on("it", function late(a, ...rest) { ${ran}; if (a) console.log(rest); }); new Thread(() => process.emit("it")).join();`,
    ],
    "a listener whose parameters are not as declared": [
      "late",
      `import { late } from "./late.ts"; process.on("it", late); new Thread(() => process.emit("it", 1, null)).join();`,
      {
        "late.ts": `export function late(a: number, b: number) { ${ran}; let s = 0; for (let i = 0; i < a; i++) s += a * b + i; return s; }`,
      },
    ],
    "a reaction": ["late", `${pending} promise.then(function late() { ${ran}; }); new Thread(() => resolve()).join();`],
    "a listener": [
      "late",
      `process.on("it", function late() { ${ran}; }); new Thread(() => process.emit("it")).join();`,
    ],
  };

  async function run(name: string, ...switches: string[]) {
    const [, main, others] = cases[name];
    using dir = tempDir("main-thread-check", { "main.mjs": main, ...others });
    const spawn = (...cmd: string[]) => slot(() => spawned(cmd, String(dir), { ...bunEnv, ...withoutCrashReport }));
    const flags = [`--aot-testing=${["AssumeNoAddon", ...switches]}`];
    expect(await spawn(bunExe(), "compile", "main.mjs", ...flags, "--outfile=main.exe")).toMatchObject({ exitCode: 0 });
    return await spawn(...commandThatMayStop(String(dir)));
  }

  async function expectStop(name: string, ...switches: string[]) {
    const { stdout, stderr, exitCode } = await run(name, "AssumeMainSideStaysOnMainThread", ...switches);
    expect(stdout).toBe("");
    expect(/main-thread check failed in (.*)/.exec(stderr)?.[1]).toContain(cases[name][0]);
    expect(stderr).toContain("Build with --aot-testing=ShareEverything to work around it");
    expect(exitCode).not.toBe(0);
  }

  // Such a reaction only leaves the main thread if a Thread adds it.
  const awaiting = Object.keys(cases).filter(name => cases[name][1].startsWith(pending));
  for (const name of awaiting.filter(name => cases[name][0] === "late")) {
    const [, start, settle] = /(.*) new Thread\(\(\) => (.*)\)\.join/.exec(cases[name][1].slice(pending.length))!;
    const steps = `const steps = (function* () { ${start} })();`;
    cases[`${name}, from a generator`] = [
      "late",
      `${pending} ${steps} new Thread(() => { steps.next(); ${settle}; }).join();`,
    ];
  }

  test.each(awaiting)("%s stays there", async name => {
    for (const switches of [["AssumeMainSideStaysOnMainThread"], []])
      expect(await run(name, ...switches)).toMatchObject({ stdout: "ran on 0\n", stderr: "", exitCode: 0 });
  });

  test.each(Object.keys(cases).filter(name => !awaiting.includes(name)))("%s", async name => {
    await expectStop(name);
    expect(await run(name)).toMatchObject({ stdout: "ran on 1\n", stderr: "", exitCode: 0 });
  });

  test("unless it is built as the message says", async () => {
    const result = await run("a module", "AssumeMainSideStaysOnMainThread", "ShareEverything");
    expect(result).toMatchObject({ stdout: "ran on 1\n", stderr: "", exitCode: 0 });
  });

  test.each(["a module", "a listener"])("%s that is written straight", name =>
    expectStop(name, "ForceStraightCompilation"),
  );
});

describe.concurrent("a module that is taken to start before any thread does not start after one", () => {
  test.each([
    ["a module", `console.log("ran");`, ""],
    ["a module that awaits", `console.log("ran"); await null;`, ""],
    ["a module that is written straight", `console.log("ran");`, ",ForceStraightCompilation"],
  ])("%s", async (_, body, more) => {
    using dir = tempDir("starts-alone-check", {
      "main.mjs": `import "./first.mjs"; ${body}`,
      "first.mjs": `new Thread(() => {}).join(); console.log("first");`,
    });
    const spawn = (...cmd: string[]) => slot(() => spawned(cmd, String(dir), { ...bunEnv, ...withoutCrashReport }));
    const flag = `--aot-testing=AssumeModulesStartAlone${more}`;
    expect(await spawn(bunExe(), "compile", "main.mjs", flag, "--outfile=main.exe")).toMatchObject({ exitCode: 0 });
    const { stdout, stderr, exitCode } = await spawn(...commandThatMayStop(String(dir)));
    expect(stdout).toBe("first\n");
    expect(stderr).toMatch(/check failed in \S*main.mjs.*\s+a module that was compiled to start before any Thread/);
    expect(exitCode).not.toBe(0);
  });
});
