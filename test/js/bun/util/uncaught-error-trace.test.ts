// What Bun prints for an error that nothing caught says where the error was made, as Node does, however often it was
// thrown again on the way.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

async function traceOf(source: string, stdin?: string) {
  using dir = tempDir("uncaught-trace", { "main.mjs": source });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs"],
    cwd: String(dir),
    env: bunEnv,
    stdin: stdin === undefined ? "ignore" : new Blob([stdin]),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const frames = stderr.match(/^\s+at .*$/gm) ?? [];
  return { frames: frames.map(it => it.trim().replace(/\(?\S*main\.mjs:(\d+):\d+\)?$/, "main.mjs:$1")), exitCode };
}

const origin = `function origin() { throw new Error("made here"); }\n`;
const made = [`at origin main.mjs:1`];

const kept: [string, string][] = [
  ["a timer", `let kept; try { origin(); } catch (e) { kept = e; }\nsetTimeout(function later() { throw kept; }, 1);`],
  ["a tick", `try { origin(); } catch (e) { process.nextTick(function again(e) { throw e; }, e); }`],
  ["an immediate", `try { origin(); } catch (e) { setImmediate(() => { throw e; }); }`],
  ["a microtask", `try { origin(); } catch (e) { queueMicrotask(() => { throw e; }); }`],
  [
    "a listener",
    `import { EventEmitter } from "node:events"; const it = new EventEmitter();\nit.on("error", e => { throw e; });\ntry { origin(); } catch (e) { setTimeout(() => it.emit("error", e), 1); }`,
  ],
];

for (const [name, rest] of kept) {
  test.concurrent(`an error thrown again in ${name}`, async () => {
    const { frames, exitCode } = await traceOf(origin + rest);
    expect(frames.slice(0, 1)).toEqual(made);
    expect(exitCode).toBe(1);
  });

  test.concurrent(`an error thrown again in ${name} whose stack was read`, async () => {
    const { frames, exitCode } = await traceOf(origin + rest.replace("(e) {", "(e) { e.stack;"));
    expect(frames.slice(0, 1)).toEqual(made);
    expect(exitCode).toBe(1);
  });
}

test.concurrent(
  "an error that is thrown where it was not made is printed with the frames of that throw too",
  async () => {
    const main = `const kept = (function maker() { return new Error("made here"); })();
function thrower() {
  throw kept;
}
setTimeout(function later() {
  thrower();
}, 1);`;
    using dir = tempDir("uncaught-trace-of-throw", { "main.mjs": main });
    await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    const printed = stderr.replaceAll("\\", "/").replace(/\(?\S*\/main\.mjs:(\d+):\d+\)?/g, "main.mjs:$1");
    expect(printed).toMatch(
      /at maker main\.mjs:1\n(?: +at main\.mjs:1\n)? +thrown from:\n +at thrower main\.mjs:3\n +at later main\.mjs:6\n/,
    );
    expect(exitCode).toBe(1);
  },
);

for (const reads of [false, true]) {
  test.concurrent(`an error made by the code of a module${reads ? " whose stack was read" : ""}`, async () => {
    const read = reads ? "kept.stack;" : "";
    using dir = tempDir("uncaught-trace-of-module", {
      "kept.mjs": `export const kept = new Error("made here"); ${read}\n`,
      "main.mjs": `import { kept } from "./kept.mjs";\nsetTimeout(function later() {\n  Bun.gc(true);\n  throw kept;\n}, 1);`,
      "here.mjs": `const here = new Error("here"); ${read}\nthrow here;`,
    });
    const run = async (file: string) => {
      await using proc = Bun.spawn({ cmd: [bunExe(), file], cwd: String(dir), env: bunEnv, stderr: "pipe" });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      expect(exitCode).toBe(1);
      return [...stderr.matchAll(/(thrown from:)|(?:^|[\\/])(\w+\.mjs:\d+):\d+\)?$/gm)].map(it => it[1] ?? it[2]);
    };
    const [kept, here] = await Promise.all([run("main.mjs"), run("here.mjs")]);
    expect(kept).toEqual(["kept.mjs:1", "thrown from:", "main.mjs:4"]);
    expect(here).toHaveLength(1);
  });
}

test.concurrent("the caret is where the program called what threw", async () => {
  const main = `function load() { const value = JSON.parse("{"); return value; }
try { load(); } catch (e) { e.stack; console.error(e); }`;
  using dir = tempDir("uncaught-trace-caret", { "main.mjs": main });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const caret = stderr.split("\n").find(line => line.trim() === "^")!;
  const [, column] = stderr.match(/at load \(.*main\.mjs:1:(\d+)\)/)!;
  expect(caret.indexOf("^")).toBe("1 | ".length + Number(column) - 1);
  expect(exitCode).toBe(0);
});

test.concurrent("a test that throws an error made elsewhere shows where it threw", async () => {
  using dir = tempDir("uncaught-trace-in-test", {
    "kept.test.ts": `import { test } from "bun:test";
const kept = { error: new RangeError("kept"), make() { return new RangeError("made"); } };
test("kept", () => {
  throw kept.error;
});
test("made by a helper", () => {
  throw kept.make();
});`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "test"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const lines = [...stderr.matchAll(/(thrown from:)|kept\.test\.ts:(\d+):\d+/g)].map(it => it[1] ?? Number(it[2]));
  expect(lines).toEqual([2, "thrown from:", 4, 2, 7]);
  expect(exitCode).toBe(1);
});

test.concurrent("a test that throws where its error was made, or further up, lists the frames once", async () => {
  using dir = tempDir("uncaught-trace-listed", {
    "listed.test.ts": `import { test } from "bun:test";
import assert from "node:assert";
interface Config {
  name: string;
}
function check(config: Config) {
  assert.strictEqual(config.name, "b");
}
test("assertion", () => {
  check({ name: "a" });
});
function parse(config: Config) {
  throw new Error(config.name);
}
function load() {
  try {
    parse({ name: "c" });
  } catch (error) {
    void (error as Error).stack;
    throw error;
  }
}
test("thrown again", () => {
  load();
});
test("made by the test", () => {
  const error = new Error("made");
  void error.stack;
  function thrower() {
    throw error;
  }
  thrower();
});`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "test"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const lines = [...stderr.matchAll(/(thrown from:)|listed\.test\.ts:(\d+):\d+/g)].map(it => it[1] ?? Number(it[2]));
  expect(lines).toEqual([7, 10, 13, 17, 24, 27, "thrown from:", 30, 32]);
  expect(exitCode).toBe(1);
});

for (const [name, throwAgain] of [
  ["a function without a name", `queueMicrotask(() => { throw e; });`],
  ["a function with a name", `queueMicrotask(function later() { throw e; });`],
]) {
  for (const reads of [false, true]) {
    test.concurrent(`an error thrown again by ${name}${reads ? " whose stack was read" : ""}`, async () => {
      const main = `function origin() { throw new Error("made here"); }
try {
  origin();
} catch (e) {
  ${reads ? "e.stack;" : ""}
  ${throwAgain}
}`;
      using dir = tempDir("uncaught-trace-again", { "main.mjs": main });
      await using proc = Bun.spawn({ cmd: [bunExe(), "main.mjs"], cwd: String(dir), env: bunEnv, stderr: "pipe" });
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
      const lines = [...stderr.matchAll(/(thrown from:)|main\.mjs:(\d+):\d+/g)].map(it => it[1] ?? Number(it[2]));
      expect(lines).toEqual([1, 3, "thrown from:", 6]);
      expect(exitCode).toBe(1);
    });
  }
}

test.concurrent("a report lists the frames of an assertion once", async () => {
  using dir = tempDir("uncaught-trace-reports", {
    "listed.test.ts": `import { test } from "bun:test";
import assert from "node:assert";
function check(name: string) {
  assert.strictEqual(name, "b");
}
test("assertion", () => {
  check("a");
});`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--reporter=junit", "--reporter-outfile=report.xml"],
    cwd: String(dir),
    env: { ...bunEnv, GITHUB_ACTIONS: "true" },
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const linesIn = (text: string) => [...text.matchAll(/listed\.test\.ts:(\d+):\d+/g)].map(it => Number(it[1]));
  const annotation = stderr.split("\n").find(line => line.startsWith("::error"))!;
  expect(linesIn(annotation)).toEqual([4, 7]);
  expect(linesIn(await Bun.file(`${dir}/report.xml`).text())).toEqual([4, 7]);
  expect(exitCode).toBe(1);
});

test.concurrent("an error made in a helper names the helper", async () => {
  const { frames } = await traceOf(
    `function make() { return new TypeError("x"); }\nfunction thrower() {\n  throw make();\n}\nsetTimeout(thrower, 1);`,
  );
  expect(frames.slice(0, 2)).toEqual(["at make main.mjs:1", "at thrower main.mjs:3"]);
});

test.concurrent("an error thrown where it was made lists the frames beyond Error.stackTraceLimit", async () => {
  const { frames } = await traceOf(
    `Error.stackTraceLimit = 2;\nfunction deep(n) { if (n) return deep(n - 1) + 1; throw new Error("x"); }\nsetTimeout(() => deep(6), 1);`,
  );
  expect(frames.length).toBeGreaterThanOrEqual(7);
});

test.concurrent("a stack of the program's own without frames leaves those of the throw", async () => {
  const { frames } = await traceOf(
    `const e = new Error("x"); e.stack = "nothing of the kind";\nsetTimeout(function later() { throw e; }, 1);`,
  );
  expect(frames).toEqual(["at later main.mjs:2"]);
});

test.concurrent("what is no Error has the frames of its throw", async () => {
  const { frames } = await traceOf(`setTimeout(function later() { throw { a: 1 }; }, 1);`);
  expect(frames).toEqual(["at later main.mjs:1"]);
});

const thrower = `function listener() { throw new Error("made here"); }\n`;
const listeners: [string, string][] = [
  ["data", `process.stdin.on("data", listener);`],
  ["once data", `process.stdin.once("data", listener);`],
  ["readable", `process.stdin.on("readable", listener);`],
  ["end", `process.stdin.resume(); process.stdin.on("end", listener);`],
  [
    "keypress",
    `import rl from "node:readline"; rl.emitKeypressEvents(process.stdin); process.stdin.on("keypress", listener);`,
  ],
  ["line", `import rl from "node:readline"; rl.createInterface({ input: process.stdin }).on("line", listener);`],
];
for (const [name, rest] of listeners) {
  test.concurrent(`an error of a listener of standard input: ${name}`, async () => {
    const { frames, exitCode } = await traceOf(thrower + rest, "abc\n");
    expect(frames.slice(0, 1)).toEqual(["at listener main.mjs:1"]);
    expect(frames.join()).not.toContain("rethrowUncaught");
    expect(exitCode).toBe(1);
  });
}

for (const [event, request] of [
  ["upgrade", "GET / HTTP/1.1\\r\\nHost: a\\r\\nConnection: Upgrade\\r\\nUpgrade: x\\r\\n\\r\\n"],
  ["connect", "CONNECT a:1 HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n"],
]) {
  test.concurrent(`an error of a listener of a server: ${event}`, async () => {
    const { frames, exitCode } = await traceOf(
      thrower +
        `import http from "node:http"; import net from "node:net";
const server = http.createServer().on("${event}", listener).listen(0, () => {
  net.connect(server.address().port).on("error", () => {}).write("${request}");
});`,
    );
    expect(frames.slice(0, 1)).toEqual(["at listener main.mjs:1"]);
    expect(exitCode).toBe(1);
  });
}

test.concurrent("an error that loses its frames while it is printed isn't given those of the throw", async () => {
  const source = `class Failure extends Error { get message() { void this.stack; return "failed"; } }
exports.work = function work(error) {
  if (error) throw error;
  return new Failure();
};`;
  using dir = tempDir("uncaught-trace-without-frames", {
    "kept.test.cjs": `const Module = require("node:module");
const { test } = require("bun:test");
const module_ = new Module("/made-up/work.js");
module_.filename = "/made-up/work.js";
module_._compile(${JSON.stringify(source)}, "/made-up/work.js");
const kept = module_.exports.work();
test("kept", () => module_.exports.work(kept));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "./kept.test.cjs"],
    cwd: String(dir),
    env: bunEnv,
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const lines = [...stderr.matchAll(/(thrown from:)|at work \(.*work\.js:(\d+):\d+\)/g)].map(
    it => it[1] ?? Number(it[2]),
  );
  expect(lines).toEqual([4, "thrown from:", 3]);
  expect(stderr).not.toContain("throw error;");
  expect(exitCode).toBe(1);
});

const calledInPlace = `function report(name, run) {
  try {
    run();
  } catch (error) {
    const [, caller] = error.stack.match(/:\\d+:\\d+\\)?\\n.*:(\\d+:\\d+)\\)?(?:\\n|$)/);
    console.log(name, caller);
  }
}
report("function", () => {
  (function () {
    throw new Error();
  })();
});
report("named function", () => {
  (function thrower() {
    throw new Error();
  })(1,
     2);
});
report("arrow function", () => {
  (() => {
    throw new Error();
  })(
    1,
  );
});
report("unary", () => {
  !function () {
    throw new Error();
  }();
});
report("statements behind the one that throws", () => {
  (function (it) {
    if (it) throw new Error();
    return it;
  })(1);
});
report("tag", () => {
  (function () {
    throw new Error();
  })\`x\`;
});
`;

for (const build of [undefined, ["--target=bun"], ["--target=bun", "--minify"]]) {
  test.concurrent(
    `the stack of an error thrown by an immediately called function has the position of the call${build ? `: ${build.join(" ")}` : ""}`,
    async () => {
      using dir = tempDir("called-in-place", { "main.mjs": calledInPlace });
      const run = async (...args: string[]) => {
        await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd: String(dir), env: bunEnv, stderr: "inherit" });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        expect(exitCode).toBe(0);
        return stdout;
      };
      if (build) await run("build", ...build, "--sourcemap=linked", "main.mjs", "--outfile=out.js");
      expect(await run(build ? "out.js" : "main.mjs")).toBe(
        "function 12:5\nnamed function 17:5\narrow function 23:5\nunary 30:4\nstatements behind the one that throws 36:5\ntag 41:5\n",
      );
    },
  );
}
