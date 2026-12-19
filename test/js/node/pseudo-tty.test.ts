// https://github.com/nodejs/node/blob/v26.12.1/test/pseudo-tty/testcfg.py
import { afterAll, beforeAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { copyFileSync, existsSync, linkSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "test", "pseudo-tty");
const lines = (text: string) =>
  text
    .split("\n")
    .map(line => line.trimEnd())
    .filter(Boolean);

// Not a symlink: children started through process.execPath have to be `node` too.
const bin = tempDir("pseudo-tty", {});
const node = join(String(bin), "node");
beforeAll(() => {
  try {
    linkSync(bunExe(), node);
  } catch {
    copyFileSync(bunExe(), node);
  }
});
afterAll(() => bin[Symbol.dispose]());

for (const out of new Bun.Glob("*.out").scanSync(dir)) {
  const name = out.slice(0, -".out".length);
  const path = join(dir, name);
  // Node skips the suite on Windows too.
  test.skipIf(isWindows)(name, async () => {
    const source = readFileSync(`${path}.js`, "utf8");
    const flags = /^\/\/ Flags: (.*)/m.exec(source)?.[1].split(" ") ?? [];
    const env = /^\/\/ Env: (.*)/m.exec(source)?.[1].split(" ") ?? [];
    const chunks: Buffer[] = [];
    const drained = Promise.withResolvers<void>();
    await using proc = Bun.spawn({
      // tools/pseudo-tty.py turns ONLCR off.
      cmd: ["sh", "-c", 'stty -onlcr && exec "$@"', "sh", node, ...flags, `${path}.js`],
      env: {
        ...bunEnv,
        CI: undefined,
        FORCE_COLOR: undefined,
        NO_COLOR: undefined,
        NODE_NO_WARNINGS: undefined,
        NODE_SKIP_FLAG_CHECK: "true",
        TERM: "xterm-256color",
        ...Object.fromEntries(env.map(pair => pair.split("="))),
      },
      terminal: { data: (_, chunk) => void chunks.push(Buffer.from(chunk)), exit: () => drained.resolve() },
    });
    if (existsSync(`${path}.in`)) proc.terminal!.write(readFileSync(`${path}.in`));
    await Promise.all([proc.exited, drained.promise]);

    const expected = lines(readFileSync(`${path}.out`, "utf8")).map(line =>
      line.includes("*")
        ? expect.stringMatching(new RegExp(`^${line.split("*").map(RegExp.escape).join(".*")}$`))
        : line,
    );
    expect(lines(Buffer.concat(chunks).toString())).toEqual(expected);
    expect(proc.exitCode).toBe(0);
  });
}

const interrupt = `process.kill(process.pid, "SIGINT");`;
const interrupted = "KEYBOARD_INTERRUPT: Script execution was interrupted by `SIGINT`";
test.concurrent.skipIf(isWindows).each([
  [
    "--trace-sigint ends a blocked thread",
    `${interrupt} Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)`,
    interrupted,
  ],
  [
    "--trace-sigint outlasts a listener",
    `process.on("SIGINT", Date).off("SIGINT", Date); ${interrupt} for (;;);`,
    interrupted,
  ],
  ["stdin finishes", `stream.pipeline(["a"], process.stdin, error => console.log(!error))`, "atrue"],
  [
    "a destroyed stdin refuses writes",
    `process.stdin.destroy().write("a", error => console.log(error.code))`,
    "ERR_STREAM_DESTROYED",
  ],
  ["FORCE_COLOR=0 holds once stdout is read", `process.stdout.columns; console.log({ a: 1 })`, "{ a: 1 }"],
])("%s", async (_, source, expected) => {
  let output = "";
  const drained = Promise.withResolvers<void>();
  await using proc = Bun.spawn({
    cmd: [node, "--trace-sigint", "-e", source],
    env: { ...bunEnv, NO_COLOR: undefined, FORCE_COLOR: "0", TERM: "xterm-256color" },
    terminal: { data: (_, chunk) => void (output += Buffer.from(chunk)), exit: () => drained.resolve() },
  });
  await Promise.all([proc.exited, drained.promise]);
  expect(lines(output)[0]).toBe(expected);
  expect(proc.signalCode ?? proc.exitCode).toBe(expected === interrupted ? "SIGINT" : 0);
});

test.concurrent.skipIf(isWindows)("--trace-sigint shows the frame that called a timer", async () => {
  await using proc = Bun.spawn({
    cmd: [node, "--trace-sigint", "-e", `setTimeout(() => { ${interrupt} for (;;); })`],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stderr] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("at listOnTimeout (node:internal/timers");
  expect(proc.signalCode).toBe("SIGINT");
});

test.concurrent.skipIf(isWindows)("stdin reads on in its TTYWRAP after a 'data' listener throws", async () => {
  const source = `const types = new Map();
    let depth = 0;
    async_hooks.createHook({
      init: (id, type) => types.set(id, type),
      before: id => types.get(id) === "TTYWRAP" && depth++,
      after: id => types.get(id) === "TTYWRAP" && depth--,
    }).enable();
    process.on("uncaughtException", () => console.log("caught"));
    process.stdin.on("data", chunk => {
      console.log(types.get(async_hooks.executionAsyncId()) + " " + depth);
      if (chunk.includes("a")) throw new Error();
      process.stdin.destroy();
    });
    console.log("ready");`;
  const steps = [
    ["ready", "a\n"],
    ["caught", "b\n"],
  ];
  let output = "";
  const drained = Promise.withResolvers<void>();
  await using proc = Bun.spawn({
    cmd: [node, "-e", source],
    env: bunEnv,
    terminal: {
      data(terminal, chunk) {
        output += Buffer.from(chunk);
        if (steps.length && output.endsWith(steps[0][0] + "\r\n")) terminal.write(steps.shift()![1]);
      },
      exit: () => drained.resolve(),
    },
  });
  await Promise.all([proc.exited, drained.promise]);
  // Without the echo of the input.
  expect(lines(output).filter(line => line.length > 1)).toEqual(["ready", "TTYWRAP 1", "caught", "TTYWRAP 1"]);
  expect(proc.exitCode).toBe(0);
});
