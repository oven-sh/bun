import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir, tls } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fixture = join(import.meta.dir, "nodejs-fixture.cjs");
const cases = Array.from(readFileSync(fixture, "utf8").matchAll(/^  async "(.+)"\(\) \{/gm), ([, name]) => name);
const silent = { stdout: "", stderr: "", exitCode: 0 };

async function run(cmd: string[], files: Record<string, string> = {}) {
  using dir = tempDir("threads-nodejs", files);
  await using proc = Bun.spawn({
    cmd,
    env: { ...bunEnv, TLS_OPTIONS: JSON.stringify(tls), DATABASE_URL: ":memory:" },
    cwd: String(dir),
    stdin: Buffer.from("input"),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

function testCases(command: () => string[]) {
  test.concurrent.each(cases.filter(name => !/stdout|stderr/.test(name)))("%s", async name => {
    expect(await run([...command(), name])).toEqual(silent);
  });

  test.concurrent("stdout outlives the thread that made it", async () => {
    expect(await run([...command(), "stdout outlives the thread that made it"])).toEqual({
      ...silent,
      stdout: "abcde",
    });
  });

  // On Windows a write to a pipe is synchronous, also without threads.
  test.concurrent.skipIf(isWindows).each([
    ["socket", 'exec "$@"'],
    ["pipe", '"$@" | cat'],
  ])("a write to a full %s is queued", async (_, script) => {
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", script, "sh", ...command(), "writes to a full stdout"],
      env: bunEnv,
      stderr: "pipe",
      lazy: true,
    });
    const stderr = proc.stderr.getReader();
    expect(Buffer.from((await stderr.read()).value!).toString()).toBe("queued");
    const [stdout, rest, exitCode] = await Promise.all([proc.stdout.text(), stderr.read(), proc.exited]);
    expect(Buffer.from(rest.value ?? []).toString()).toBe("");
    const lines = stdout.split("\n");
    for (const id of "012") {
      const long = Buffer.alloc(2_000_000, id).toString();
      expect(lines.filter(line => line[0] === id).map(line => (line === long ? "long" : line.slice(0, 20)))).toEqual([
        "long",
        ...Array(99).fill(id),
      ]);
    }
    expect(exitCode).toBe(0);
  });

  test.concurrent.each(["stdout", "stderr"] as const)("no write to %s is lost or torn", async name => {
    const result = await run([...command(), `writes to ${name}`]);
    expect(result[name === "stdout" ? "stderr" : "stdout"]).toBe("");
    const lines = result[name].split("\n");
    for (const id of "0123") {
      const long = Buffer.alloc(300_000, id).toString();
      expect(lines.filter(line => line[0] === id).map(line => (line === long ? "long" : line.slice(0, 20)))).toEqual([
        ...Array(4).fill("long"),
        ...Array.from({ length: 200 }, (_, i) => `${id}:${i}`),
        `${id}:end`,
      ]);
    }
    expect(result.exitCode).toBe(0);
  });
}

describe("bun --useJSThreads", () => {
  testCases(() => [bunExe(), "--useJSThreads", fixture]);

  test.concurrent("a thread is the first to load node:worker_threads, and a thread of its Worker prints", async () => {
    const files = {
      "main.js": `
        new Thread(() => {
          const { Worker, isMainThread, threadId } = require("node:worker_threads");
          console.log(isMainThread, threadId);
          new Worker("./worker.js");
        });`,
      "worker.js": `
        console.log("before");
        new Thread(() => {
          console.log("joined");
          process.stdout.write(new TextEncoder().encode("bytes\\n"), () => console.log("callback"));
        }).join();
        console.log("after");
        new Thread(() => console.log("not joined"));`,
    };
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual({
      ...silent,
      stdout: "true 0\nbefore\njoined\nbytes\ncallback\nafter\nnot joined\n",
    });
  });

  test.concurrent("node:cluster is the main thread's", async () => {
    const files = {
      "main.js": `
        const assert = require("node:assert");
        const refused = call => new Thread(() => assert.throws(call, ConcurrentAccessError)).join();
        if (process.env.NODE_UNIQUE_ID) refused(() => require("node:cluster"));
        const cluster = require("node:cluster");
        if (cluster.isPrimary) {
          refused(() => cluster.fork());
          cluster.fork().on("exit", code => console.log("exit", String(code)));
        } else {
          for (const name of ["node:net", "node:http"]) {
            new Thread(async () => {
              const listen = async options => {
                const server = require(name).createServer().listen(options);
                await require("node:events").once(server, "listening");
                server.close();
              };
              await assert.rejects(listen({ port: 0 }), ConcurrentAccessError);
              await listen({ port: 0, exclusive: true });
              console.log(name);
            }).join().then(() => {});
          }
          cluster.worker.disconnect();
        }`,
    };
    expect(await run([bunExe(), "--useJSThreads", "main.js"], files)).toEqual({
      ...silent,
      stdout: "node:net\nnode:http\nexit 0\n",
    });
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-nodejs", {});
    executable = join(String(dir), isWindows ? "nodejs.exe" : "nodejs");
    expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
  }, 240_000);

  afterAll(() => dir[Symbol.dispose]());

  testCases(() => [executable]);
});
