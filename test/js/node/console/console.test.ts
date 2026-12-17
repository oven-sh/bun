import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { Console } from "node:console";

import { Writable } from "node:stream";

function writable() {
  let intoString = "";
  const { promise, resolve } = Promise.withResolvers();
  const stream = new Writable({
    write(chunk) {
      intoString += chunk.toString();
    },
    destroy() {
      resolve(intoString);
    },
    autoDestroy: true,
  });

  (stream as any).write = (chunk: any) => {
    intoString += Buffer.from(chunk).toString("utf-8");
  };

  return [stream, () => promise] as const;
}

describe("console.Console", () => {
  test("global instanceof Console", () => {
    expect(global.console).toBeInstanceOf(Console);
  });

  test("new Console instanceof Console", () => {
    const c = new Console({ stdout: process.stdout, stderr: process.stderr });
    expect(c).toBeInstanceOf(Console);
  });

  test("it can write to a stream", async () => {
    console.log();
    const [stream, value] = writable();
    const c = new Console({ stdout: stream, stderr: stream, colorMode: false });
    c.log("hello");
    c.log({ foo: "bar" });
    stream.end();
    expect(await value()).toBe("hello\n{ foo: 'bar' }\n");
  });

  test("can enable colors", async () => {
    const [stream, value] = writable();
    const c = new Console({ stdout: stream, stderr: stream, colorMode: true });
    c.log("hello");
    c.log({ foo: "bar" });
    stream.end();
    expect(await value()).toBe("hello\n{ foo: \u001B[32m'bar'\u001B[39m }\n");
  });

  test("stderr and stdout are separate", async () => {
    const [out, outValue] = writable();
    const [err, errValue] = writable();
    const c = new Console({ stdout: out, stderr: err });
    c.log("hello world!");
    c.error("uh oh!");
    out.end();
    err.end();
    expect(await outValue()).toBe("hello world!\n");
    expect(await errValue()).toBe("uh oh!\n");
  });
});

test("console._stdout", () => {
  // @ts-ignore
  expect(console._stdout).toBe(process.stdout);

  expect(Object.getOwnPropertyDescriptor(console, "_stdout")).toEqual({
    value: process.stdout,
    writable: true,
    enumerable: false,
    configurable: true,
  });
});

test("console._stderr", () => {
  // @ts-ignore
  expect(console._stderr).toBe(process.stderr);

  expect(Object.getOwnPropertyDescriptor(console, "_stderr")).toEqual({
    value: process.stderr,
    writable: true,
    enumerable: false,
    configurable: true,
  });
});

async function run(source: string, argv0 = "node", env = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", source],
    argv0,
    env: { ...bunEnv, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Node's global console writes through the live process.stdout.write and
// process.stderr.write, so a replaced `write` sees every message.
describe.concurrent("as node, the global console writes through a replaced process.stdout.write", () => {
  test("every entry point reaches the replaced write once, as one string", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const out = [], err = [];
      const ow = process.stdout.write, ew = process.stderr.write;
      process.stdout.write = function (chunk) { out.push(chunk); return true; };
      process.stderr.write = function (chunk) { err.push(chunk); return true; };
      console.log("log", { a: 1 });
      console.info("info");
      console.debug("debug");
      console.log();
      console.count("c");
      console.count("c");
      console.table([{ a: 1 }]);
      console.group("grp");
      console.log("inner");
      console.groupEnd();
      console.dir({ d: 1 });
      console.error("error");
      console.warn("warn");
      console.error();
      console.assert(false);
      console.assert(false, "assert %s", "msg");
      console.time("t");
      console.timeLog("t", "extra", { b: 2 });
      console.timeEnd("t");
      process.stdout.write = ow;
      process.stderr.write = ew;
      console.log(JSON.stringify({ out: out.map(s => s.replace(/^t: [\\d.]+m?s/, "t: T")), err }));
    `);
    expect(stderr).toBe("");
    expect(JSON.parse(stdout)).toEqual({
      out: [
        "log { a: 1 }\n",
        "info\n",
        "debug\n",
        "\n",
        "c: 1\n",
        "c: 2\n",
        "┌─────────┬───┐\n│ (index) │ a │\n├─────────┼───┤\n│ 0       │ 1 │\n└─────────┴───┘\n",
        "grp\n",
        "  inner\n",
        "{ d: 1 }\n",
        "t: T extra { b: 2 }\n",
        "t: T\n",
      ],
      err: ["error\n", "warn\n", "\n", "Assertion failed\n", "Assertion failed: assert msg\n"],
    });
    expect(exitCode).toBe(0);
  });

  test("console.trace goes to the replaced stderr write", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const ow = process.stderr.write;
      const seen = [];
      process.stderr.write = function (chunk) { seen.push(chunk); return true; };
      console.trace("tr");
      process.stderr.write = ow;
      console.log(seen.length, JSON.stringify(seen[0].split("\\n").slice(0, 2)));
    `);
    expect(stderr).toBe("");
    expect(stdout).toMatch(/^1 \["Trace: tr","    at .*"\]\n$/);
    expect(exitCode).toBe(0);
  });

  test("a throwing or non-callable write is ignored, like node", async () => {
    const { stdout, stderr, exitCode } = await run(`
      const ow = process.stdout.write;
      process.stdout.write = function () { throw new Error("boom"); };
      console.log("swallowed");
      console.count("swallowed");
      process.stdout.write = 42;
      console.log("dropped");
      process.stdout.write = ow;
      console.log("after");
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe("after\n");
    expect(exitCode).toBe(0);
  });

  test("a write that logs again, an accessor write, and a deleted write", async () => {
    const source = `
      const ow = process.stdout.write;
      let depth = 0;
      process.stdout.write = function (chunk) {
        if (depth++ < 1) console.log("nested:" + String(chunk).trim());
        return ow.call(this, "W:" + chunk);
      };
      console.log("outer");
      process.stdout.write = ow;
      console.log("restored");
      Object.defineProperty(process.stdout, "write", {
        get() { return (chunk) => ow.call(process.stdout, "G:" + chunk); },
        configurable: true,
      });
      console.log("accessor");
      delete process.stdout.write;
      console.log("prototype");
    `;
    const { stdout, stderr, exitCode } = await run(source);
    expect(stderr).toBe("");
    expect(stdout).toBe("W:nested:outer\nW:outer\nrestored\nG:accessor\nprototype\n");
    expect(exitCode).toBe(0);
  });

  test("an error from a forwarding write is dropped, like node: write after end", async () => {
    const afterEnd = await run(`
      const ow = process.stdout.write;
      process.stdout.write = function (c, ...r) { return ow.call(this, c, ...r); };
      process.stdout.end();
      console.log("after-end");
      process.stderr.write("alive\\n");
    `);
    expect(afterEnd.stdout).toBe("");
    expect(afterEnd.stderr).toBe("alive\n");
    expect(afterEnd.exitCode).toBe(0);
  });

  // `head` closes the pipe after one line. The lines are more than a pipe holds, so a later write fails.
  test.skipIf(isWindows)("an error from a forwarding write is dropped, like node: EPIPE", async () => {
    const source = `
      const ow = process.stdout.write;
      process.stdout.write = function (c, ...r) { return ow.call(this, c, ...r); };
      const pad = Buffer.alloc(80, "x").toString();
      for (let i = 0; i < 1000; i++) console.log("line " + i + pad);
      process.stderr.write("done " + process.exitCode + "\\n");
    `;
    await using proc = Bun.spawn({
      cmd: ["bash", "-c", `set -o pipefail; (exec -a node "$0" -e "$1") | head -1`, bunExe(), source],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("line 0" + Buffer.alloc(80, "x").toString() + "\n");
    expect(stderr).toBe("done undefined\n");
    expect(exitCode).toBe(0);
  });

  test("a stack overflow in the replaced write is not dropped, like node", async () => {
    const { stdout, stderr, exitCode } = await run(`
      process.stdout.write = function () { console.log("again"); };
      console.log("x");
    `);
    expect(stdout).toBe("");
    expect(stderr).toContain("RangeError: Maximum call stack size exceeded");
    expect(exitCode).toBe(1);
  });

  test("an error thrown while a message is formatted is not dropped", async () => {
    const { stdout, stderr, exitCode } = await run(`
      process.stdout.write = function () { return true; };
      process.stderr.write = function () { return true; };
      const bad = { [Symbol.for("nodejs.util.inspect.custom")]() { throw new Error("from inspect"); } };
      console.time("t");
      try { console.timeLog("t", bad); } catch (e) { process.exitCode = e.message === "from inspect" ? 3 : 1; }
    `);
    expect(stdout).toBe("");
    expect(stderr).toBe("");
    expect(exitCode).toBe(3);
  });

  test("console.clear and console.count reach the replaced write", async () => {
    const source = `
      const out = [], err = [];
      const ew = process.stderr.write;
      process.stdout.write = function (chunk) { out.push(chunk); return true; };
      process.stderr.write = function (chunk) { err.push(chunk); return true; };
      console.clear();
      process.stdout.isTTY = true;
      console.clear();
      console.count("c");
      process.stderr.write = ew;
      process.stderr.write(JSON.stringify({ out, err }));
    `;
    const env = { NO_COLOR: undefined, FORCE_COLOR: "1", TERM: "xterm" };
    const { stdout, stderr, exitCode } = await run(source, "node", env);
    expect(stdout).toBe("");
    expect(JSON.parse(stderr)).toEqual({
      out: ["\x1b[1;1H", "\x1b[0J", "c: 1\n"],
      err: [],
    });
    expect(exitCode).toBe(0);
  });

  test("a stream whose structure JSC flattens keeps routing", async () => {
    // 200 added properties turn the stream into a dictionary. The deletes and the hot loop make JSC flatten it,
    // which renumbers its property offsets in place.
    const { stdout, stderr, exitCode } = await run(`
      const s = process.stdout;
      const ow = s.write;
      for (let i = 0; i < 200; i++) s["p" + i] = i;
      delete s.write;
      s.write = function (c) { return ow.call(this, "W:" + c); };
      for (let i = 0; i < 200; i++) delete s["p" + i];
      for (let i = 0; i < 2000; i++) console.log("x");
    `);
    expect(stderr).toBe("");
    expect(stdout).toBe(Buffer.alloc(2000 * "W:x\n".length, "W:x\n").toString());
    expect(exitCode).toBe(0);
  });

  test("a Web Worker's console follows the worker's own process.stdout.write", async () => {
    using dir = tempDir("console-worker", {
      "main.js": `
        const w = new Worker(new URL("./worker.js", import.meta.url).href);
        w.onmessage = e => { console.log("seen=" + JSON.stringify(e.data)); w.terminate(); };
      `,
      "worker.js": `
        const seen = [];
        const ow = process.stdout.write;
        process.stdout.write = function (c) { seen.push(String(c)); return ow.call(this, c); };
        console.log("from-worker");
        console.count("c");
        process.stdout.write = ow;
        postMessage(seen);
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js"],
      argv0: "node",
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe('from-worker\nc: 1\nseen=["from-worker\\n","c: 1\\n"]\n');
    expect(exitCode).toBe(0);
  });

  test.each(["node", "bun"])("as %s, the console is in order with process.stdout.write", async argv0 => {
    const { stdout, stderr, exitCode } = await run(
      `
      process.stdout.write("a\\n"); console.log("b"); process.stdout.write("c\\n"); console.log("d");
      process.stderr.write("A\\n"); console.error("B"); process.stderr.write("C\\n"); console.error("D");
    `,
      argv0,
    );
    expect(stdout).toBe("a\nb\nc\nd\n");
    expect(stderr).toBe("A\nB\nC\nD\n");
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("as bun, the global console writes to the descriptor", () => {
  test("whatever process.stdout.write and console._stdout are", async () => {
    const source = `
      process.stdout.write = text => console.log("[x]", text);
      process.stdout.write("a");
      console.log("b");
      console._stdout = { write() {} };
      console.log("c");
    `;
    expect(await run(source, "bun")).toEqual({ stdout: "[x] a\nb\nc\n", stderr: "", exitCode: 0 });
  });

  test.skipIf(isWindows)("all of the output reaches a slow reader before process.exit()", async () => {
    await using proc = Bun.spawn({
      cmd: [
        "bash",
        "-c",
        // `read` takes one byte at a time.
        `"$0" -e "$1" | { lines=0; while read -r _; do lines=$((lines + 1)); done; echo $lines; }`,
        bunExe(),
        `process.stdout.write = process.stdout.write.bind(process.stdout);
        const line = Buffer.alloc(999, "a").toString();
        for (let i = 0; i < 300; i++) console.log(line);
        process.exit(0);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "300\n", stderr: "", exitCode: 0 });
  });
});

test.each(["log", "error"] as const)("Console#%s of one string does not ask for the color depth", method => {
  const seen: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      seen.push(String(chunk));
      callback();
    },
  });
  Object.defineProperty(stream, "isTTY", { get: () => void seen.push("isTTY") });
  const inspectOptions = {};
  new Console({ stdout: stream, inspectOptions })[method]("100%% %s");
  expect(seen).toEqual(["100%% %s\n"]);
  expect(Object.keys(inspectOptions)).toEqual([]);
});
