import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, tempDir } from "harness";
import { join } from "node:path";

const fixture = join(import.meta.dir, "footprint-fixture.ts");

// A copy of it for each thread would be over every limit.
const large = Buffer.alloc(30_000, "x").toString();
const env = { ...bunEnv, ...Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`LARGE_${i}`, large])) };

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const ok = { stdout: "ok\n", stderr: "", exitCode: 0 };

function testLimits(command: () => string[], limits: Record<string, number>) {
  for (const [history, limit] of Object.entries(limits)) {
    test.concurrent.each(["blocked", "in its event loop", "ended"])(
      `a thread that ${history} and is %s takes less than ${limit} KB`,
      async where => expect(await run(...command(), where, history, String(limit))).toEqual(ok),
      60_000,
    );
  }
}

// The limits are for pages of 4 KB, blocks of 16 KB, and an allocator that does not write to what it hands out.
describe.skipIf(!isLinux || process.arch !== "x64" || isASAN || isDebug)("resident memory", () => {
  describe("bun --useJSThreads", () => {
    testLimits(() => [bunExe(), "--useJSThreads", fixture], { "has done nothing": 330, "has worked": 450 });
  });

  describe("bun compile", () => {
    let dir: ReturnType<typeof tempDir>;
    const executable = () => join(String(dir), "footprint");

    beforeAll(async () => {
      dir = tempDir("threads-footprint", {});
      expect(await run(bunExe(), "compile", fixture, "--outfile", executable())).toMatchObject({ exitCode: 0 });
    }, 120_000);

    afterAll(() => dir[Symbol.dispose]());

    testLimits(() => [executable()], { "has done nothing": 520, "has worked": 750 });
  });
});

test.concurrent("a thread that waits for long in a request handler keeps the request", async () => {
  const script = `
    const header = Buffer.alloc(12_000, "h").toString();
    const thread = new Thread(async () => {
      using server = Bun.serve({
        port: 0,
        async fetch(request) {
          // Until the thread has released its memory.
          Atomics.wait({ value: 0 }, "value", 0, 800);
          return new Response(request.headers.get("large") + (await request.text()));
        },
      });
      return await (await fetch(server.url, { method: "POST", headers: { large: header }, body: "body" })).text();
    });
    console.log((await thread.asyncJoin()) === header + "body" ? "ok" : "lost");
  `;
  expect(await run(bunExe(), "--useJSThreads", "-e", script)).toEqual(ok);
});

test.concurrent("threads have the whole environment after one of them has changed its own copy", async () => {
  const script = `
    const seenByChild = () =>
      Bun.spawnSync([process.execPath, "-p", "process.env.LARGE_3.length + ' ' + process.env.NO_PROXY"]).stdout.toString();
    process.env.NO_PROXY = "first";
    new Thread(() => {
      console.write(seenByChild());
      process.env.NO_PROXY = "second";
      console.write(seenByChild() + new Thread(seenByChild).join());
    }).join();
  `;
  expect(await run(bunExe(), "--useJSThreads", "-e", script)).toEqual({
    ...ok,
    stdout: "30000 first\n30000 second\n30000 second\n",
  });
});
