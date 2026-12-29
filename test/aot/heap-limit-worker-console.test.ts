import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { hasHardenedMalloc } from "./hardened-malloc";
import { afterAll } from "./harness/default-timeout";
import { run } from "./harness/run";
import { beforeAll, describe, test } from "./supported";

// In a node:worker_threads Worker, console.log writes to a stream that is written in JavaScript, so it allocates.

// With hardened malloc, cells of another size do not get the blocks of the first fill.
const leastOfSecondFill = hasHardenedMalloc ? 0 : 100;

const fills = (method: string) => `let returned = 0;
const thrown: unknown[] = [];
function fill(make: (index: number) => bigint) {
  thrown.push(null);
  const lists: bigint[][] = [];
  try {
    for (;;) {
      const items: bigint[] = [];
      lists.push(items);
      for (let index = 0; index < 1024; index++) items.push(make(index));
    }
  } catch {
    try {
      console.${method}("caught");
      returned++;
    } catch (error) {
      thrown[thrown.length - 1] = error;
    }
  }
  return lists.length;
}
const filled = fill(index => BigInt(index) + 1n) > 100 && fill(index => BigInt(index) << 64n) > ${leastOfSecondFill};
console.${method}("the end", filled, returned);
for (const error of thrown) console.${method}("thrown:", error instanceof Error ? JSON.stringify(error.stack) : error);
`;

describe("in a Worker whose heap is full", () => {
  const folder = tempDir("aot-heap-limit-worker-console", {
    "program.ts": `import { Worker } from "node:worker_threads";
const worker = new Worker(process.argv[2] === "log" ? new URL("./log.ts", import.meta.url) : new URL("./error.ts", import.meta.url)); // @ts-expect-error
worker.on("error", error => console.log("the worker ended:", error.constructor.name));
worker.on("exit", code => console.log("exit", code));
`,
    "log.ts": fills("log"),
    "error.ts": fills("error"),
  });
  afterAll(() => folder[Symbol.dispose]());

  beforeAll(async () => {
    const built = await run(
      [bunExe(), "build", "--compile", "--aot", "program.ts", "log.ts", "error.ts", "--outfile", "program"],
      String(folder),
    );
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({
      stderr: expect.not.stringMatching(/^error\b/m),
      exitCode: 0,
    });
  }, 120_000);

  test.concurrent.each(["log", "error"])(
    "console.%s prints or throws",
    async method => {
      const { stdout, stderr, exitCode } = await run([join(String(folder), "program"), method], String(folder), {
        ...bunEnv,
        BUN_JSC_markedBlockCageSizeInMB: "64",
      });
      const output = (method === "log" ? stdout : stderr).split("\n");
      const lines = output.filter(line => !line.startsWith("thrown:"));
      const printed = lines.filter(line => line === "caught").length;
      const rest = method === "log" ? ["exit 0", ""] : [""];
      const expected = {
        lines: [...Array(printed).fill("caught"), `the end true ${printed}`, ...rest],
        exitCode: 0,
      };
      // Where each call that threw was interrupted.
      if (!Bun.deepEquals({ lines, exitCode }, expected)) console.error(output.join("\n"));
      expect({ lines, exitCode }).toEqual(expected);
    },
    120_000,
  );
});

test("a Console hands a line to its stream once, whatever write() throws", async () => {
  using folder = tempDir("aot-console-writes-a-line-once", {
    "program.cjs": `const { Console } = require("node:console");
const { Writable } = require("node:stream");
const fs = require("node:fs");
function throwOnce() {
  if (throwOnce.done) return;
  throwOnce.done = true;
  throw new RangeError("Out of memory");
}
const stream = new Writable({
  write(chunk, encoding, done) {
    fs.writeSync(1, chunk);
    done();
    throwOnce();
  },
});
new Console(stream).log("through a stream that finishes at once");
throwOnce.done = false;
const writer = {
  write(text) {
    fs.writeSync(1, text);
    throwOnce();
  },
  listenerCount: () => 1,
  removeListener() {},
};
new Console(writer).log("through an object with a method write");
`,
  });
  const expected = {
    stdout: "through a stream that finishes at once\nthrough an object with a method write\n",
    stderr: "",
    exitCode: 0,
  };
  expect(await run([bunExe(), "run", "program.cjs"], String(folder))).toEqual(expected);
}, 120_000);
