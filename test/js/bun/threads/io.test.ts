import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls } from "harness";
import { join } from "node:path";

const env = {
  ...Object.fromEntries(Object.entries(bunEnv).filter(([name]) => !/_proxy$/i.test(name))),
  NODE_NO_WARNINGS: "1",
  TEST_TLS: JSON.stringify(tls),
};

function spawn(scenario: string, cwd?: string) {
  return Bun.spawn({
    cmd: [bunExe(), "--useJSThreads", join(import.meta.dir, "io-fixture.ts"), scenario],
    env,
    cwd,
    stdin: "pipe",
    stderr: "pipe",
  });
}

async function run(scenario: string) {
  using dir = tempDir("threads-io", {});
  await using proc = spawn(scenario, String(dir));
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

async function expectResult(scenario: string, result: unknown) {
  expect(await run(scenario)).toEqual({ stdout: JSON.stringify(result) + "\n", stderr: "", exitCode: 0 });
}

const perThread = <T>(result: (index: number) => T) => [0, 1, 2, 3].map(result);

describe.concurrent("I/O on threads", () => {
  test.each(
    Object.entries({
      "synchronous fs": perThread(i => `${i},xy ${i}xy 3 b,file ${i}/missing`),
      "asynchronous fs": perThread(i => `${i}${i}${i}${i}`),
      "fs.watch": perThread(i => `file${i}`),
      "readSync into WebAssembly memory": [0, 97, 98, 99, 0, 97, 98, 0],
      "collects during spawnSync": [7, 7],
      "collects during calls that do not end": true,
      "compression and key derivation": perThread(() => "true,true,true,true,fdbabe1c"),
      "fetch": perThread(i => `${i}0,${i}1,${i}2`),
      "a server on each thread, over shared state": [perThread(() => "true"), 40],
      "handler that resumes on another thread": [false, "elsewhere", "thrown true store"],
      "handler that races with the thread that settles it": 100,
      "WebSocket": perThread(String),
      "TCP and UDP": perThread(i => `${i}${i}`),
      "node:http": perThread(String),
      "handles of another thread": [Array(4).fill("ConcurrentAccessError"), "still open"],
      "spawn and shell": perThread(i => `${i}\n0f${i}\n`),
      "dns": perThread(i => `127.0.0.1 10.0.0.${i}`),
      "TLS defaults": ["refused refused", "trusted trusted", "refused refused", "trusted trusted", "refused refused"],
      "proxy variables": ["direct direct", "proxied proxied", "direct direct"],
      "CSRF secret": perThread(() => true),
      "Postgres": [3, 3, 3, 3, 3],
    }),
  )("%s", expectResult);

  // These block on a FIFO.
  test.skipIf(isWindows).each(
    Object.entries({
      "buffer is transferred during readSync": [0, 0, 0],
      "collects during readFileSync": "abc",
    }),
  )("%s", expectResult);

  test("collects during prompt", async () => {
    await using proc = spawn("collects during prompt");
    await proc.stderr.getReader().read();
    proc.stdin.write("answer\n");
    await proc.stdin.end();
    expect((await proc.stdout.text()).trim()).toBe('"answer"');
    expect(await proc.exited).toBe(0);
  });

  test("console messages do not interleave", async () => {
    const { stdout, ...rest } = await run("console lines");
    const messages = stdout.replace(/(\d)\1{4999}/g, "<$1>").replace(/\s/g, "");
    expect(messages.split(/(?<=\])/).sort()).toEqual(perThread(i => Array(25).fill(`${i}<${i}>["<${i}>"]`)).flat());
    expect(rest).toEqual({ stderr: "", exitCode: 0 });
  });

  test("console counters, timers and groups are the realm's", async () => {
    expect(await run("console state")).toEqual({
      stdout: "c: 1\nc: 2\n  indented\nc: 3\n",
      stderr: expect.stringMatching(/^\[[\d.]+m?s\] t 1\n\[[\d.]+m?s\] t\n$/),
      exitCode: 0,
    });
  });

  test("formatting a message can wait for a thread that prints", async () => {
    expect(await run("console waits for a thread that prints")).toEqual({
      stdout: "inner\nouter end\n",
      stderr: "",
      exitCode: 0,
    });
  });
});
