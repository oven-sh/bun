import { afterAll, beforeAll, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";

const cases = Object.entries({
  "threads run at the same time": 20,
  "module variables are shared": 4000,
  "a module variable keeps what a thread stored in it alive": ["round 0", "round 1", "round 2"],
  "a module variable holds views of different lengths": [true],
  "threads reach a site for the first time together": [[0, 1, 4, 9], true, 1, 1, 1],
  "each thread caches properties by itself": [201600],
  "an error has the stack of its thread": ["inner,outer,thrownBy"],
  "exceptions pass through native frames": [200, 200, 200, 200],
  "a read of null throws": ["TypeError"],
  "stack overflow": ["RangeError"],
  "a loop stops for other threads": 4950,
  "recursion stops for other threads": 4950,
  "tail calls stop for other threads": 4950,
  "tail calls of values stop for other threads": 4950,
  "Math.random": true,
  "interpreted code calls compiled code": "0,RangeError 1,RangeError 4,RangeError 9,RangeError",
  "threads share an array iterator of a context": 200000,
  "a thread starts threads": "0,1 1,4",
  "a Worker and its threads have their own variables": [4000, 4000, 0],
  "exit while threads run": true,
});

async function run(cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout: stdout.trim(), stderr, exitCode };
}

let dir: ReturnType<typeof tempDir>;
let executable: string;

beforeAll(async () => {
  dir = tempDir("threads-compiled-runtime", {});
  executable = join(String(dir), isWindows ? "program.exe" : "program");
  const fixture = join(import.meta.dir, "compiled-runtime-fixture.ts");
  expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
}, 120_000);

afterAll(() => dir[Symbol.dispose]());

test.concurrent.each(cases)("%s", async (name, expected) => {
  expect(await run([executable, name])).toEqual({ stdout: JSON.stringify(expected), stderr: "", exitCode: 0 });
});

// A program of its own: warnings go straight to the descriptor only while nothing has made process.stderr.
test.concurrent(
  "threads print their first warnings together, each in one piece",
  async () => {
    using dir = tempDir("threads-first-warning", {
      "main.js": `
        const gate = { waiting: 4 };
        async function warn(letter) {
          process.nextTick(() => {
            for (Atomics.sub(gate, "waiting", 1); Atomics.load(gate, "waiting"); );
          });
          process.emitWarning(Buffer.alloc(2_000_000, letter).toString());
          await new Promise(setImmediate);
        }
        for (const thread of [..."ABCD"].map(letter => new Thread(warn, letter))) thread.join();`,
    });
    const program = join(String(dir), "program.exe");
    const build = await run([bunExe(), "compile", join(String(dir), "main.js"), "--outfile", program]);
    expect(build).toMatchObject({ exitCode: 0 });
    const { stderr, exitCode } = await run([program]);
    const lines = stderr
      .replace(/A{9,}|B{9,}|C{9,}|D{9,}/g, letters => `${letters.length} ${letters[0]}`)
      .replace(/^\(node:\d+\) |^\(Use .*\n/gm, "")
      .trim()
      .split("\n");
    expect({ lines: lines.sort(), exitCode }).toEqual({
      lines: [..."ABCD"].map(letter => `Warning: 2000000 ${letter}`),
      exitCode: 0,
    });
  },
  120_000,
);

test.concurrent("the VMs of all threads are destroyed", async () => {
  expect(await run([executable, "module variables are shared"], { BUN_DESTRUCT_VM_ON_EXIT: "1" })).toEqual({
    stdout: "4000",
    stderr: "",
    exitCode: 0,
  });
});
