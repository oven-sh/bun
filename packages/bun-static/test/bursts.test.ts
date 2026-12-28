// Single steps that take much of the memory, and what they leave for the next one.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { once } from "node:events";
import net from "node:net";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const within = (megabytes: number) => ({ ...bunEnv, BUN_STATIC_MEMORY_MB: `${megabytes}` });
const source = (name: string) => join(import.meta.dir, "scarcity", name + ".mjs");

describe.skipIf(!hasTier || isASAN)("bursts", () => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = bunEnv) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const build = (name: string) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), source(name), "-o", name, "--without", "inference"]);
  beforeAll(async () => {
    directory = tempDir("bun-static-bursts", {});
    await Promise.all(["bursts", "requests", "stale"].map(build));
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  async function peakOf(name: string, limit: number) {
    const outputs = [run(["./bursts", name, "1"], within(limit)), run([bunExe(), source("bursts"), name, "1"])];
    const [[found, peak], [expected]] = (await Promise.all(outputs)).map(text => text.split(/ (?=\S+\n$)/));
    return (expect(found).toBe(expected), +peak);
  }
  test.each([
    ["gunzip", 300, 300],
    ["inflated", 300, 280],
    ["urls", 300, 135],
    ["upper", 400, 258],
    ["escape", 1000, 240],
    ["slashes", 150, 150],
    ["form", 300, 240],
    ["spaces", 150, 150],
    ["sort", 220, 220],
    ["sums", 300, 290],
    ["branches", 300, 245],
    ["prefix", 300, 200],
    ["prefixes", 300, 290],
  ])("the peak of %s", async (name, limit, most) => expect(await peakOf(name, limit)).toBeLessThan(most), 60_000);
  test.each(["letters", "escapes", "paths", "forms"])("long %s are as in Bun", name => peakOf(name, 100), 60_000);
  test("a stale word does not keep a huge view", async () => {
    // Otherwise it would inherit the peak of this process.
    expect(await run(["sh", "-c", "./stale; exit"], within(800))).toBe("70000007 true\n");
  }, 60_000);
  test.each(["parts", "closed,parts"])(
    "a collection does not list the strings of a local list again, without %s",
    async without => {
      const command = [bunExe(), join(import.meta.dir, "../cli.ts"), source("locals"), "--without", without];
      await Promise.all([run([...command, "-o", "locals"]), run([...command, "-o", "checked", "--check"])]);
      expect(await run(["./checked", "20000", "3"])).toStartWith("0 ");
      const [wrong, peak] = (await run(["./locals", "5e6", "1001"])).split(" ").map(Number);
      expect(wrong).toBe(0);
      expect(peak).toBeLessThan(290);
    },
    600_000,
  );

  async function serve(kind: string, limit: number) {
    const proc = Bun.spawn(["./requests", kind], { cwd: String(directory), env: within(limit) });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    const ask = async (path: string, body?: string | Buffer) =>
      (await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body, headers })).text();
    return { port, ask, [Symbol.dispose]: () => proc.kill() };
  }
  test.each([
    ["own", "/form"],
    ["engine", "/form"],
    ["engine", "/slowForm"],
    ["engine", "/json"],
  ])(
    "what a large request leaves is gone before the next one: %s, %s",
    async (kind, path) => {
      using server = await serve(kind, 400);
      const body = path === "/json" ? '{"a":'.repeat(3e6) + 0 + "}".repeat(3e6) : "a&".repeat(4e6);
      const [answer, first] = [await server.ask(path, body), +(await server.ask("/peak"))];
      for (let n = 0; n < 3; n++) expect(await server.ask(path, body)).toBe(answer);
      // TODO: what a handler holds across turns is sometimes still there at the next request.
      if (path === "/slowForm") return;
      expect(+(await server.ask("/peak"))).toBeLessThan(1.3 * first);
    },
    60_000,
  );

  test("the short strings of a long list from the engine are shared", async () => {
    using server = await serve("engine", 715);
    await server.ask("/json", "[" + '"ab",'.repeat(2.66e7) + "0]");
    expect(+(await server.ask("/peak"))).toBeLessThan(700);
  }, 60_000);

  test("a large heap does not copy the answers that wait", async () => {
    using server = await serve("own", 1400);
    const before = (await server.ask("/fill"), +(await server.ask("/peak")));
    const clients = Array.from({ length: 100 }, () => net.connect(server.port, "127.0.0.1"));
    for (const client of clients)
      (client.write("GET /page HTTP/1.1\r\nHost: a\r\n\r\n"), await once(client, "readable"));
    const after = +(await server.ask("/peak"));
    for (const client of clients) client.destroy();
    expect(after - before).toBeLessThan(100);
  }, 120_000);

  test("JSON.stringify is not slow for many of the engine's bytes", async () => {
    using server = await serve("engine", 0);
    expect(await server.ask("/bytes", Buffer.alloc(7e7, 1))).toBe("140000026");
  }, 60_000);

  test("the text of a long list from the engine is not in both heaps", async () => {
    using server = await serve("engine", 1700);
    expect(await server.ask("/bytes", Buffer.alloc(9.44e7, 255))).toBe("377600026");
    expect(+(await server.ask("/peak"))).toBeLessThan(1700);
  }, 60_000);
});

describe.skipIf(!hasTier || isASAN)("the headers of requests", () => {
  let directory: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    directory = tempDir("bun-static-headers", {});
    const here = (path: string) => join(import.meta.dir, path);
    const cmd = [bunExe(), here("../cli.ts"), here("scarcity/headers.mjs"), "-o", "server", "--without", "inference"];
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: bunEnv });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  type Fields = [string, string][];
  const USUAL = Object.entries({ host: "a", connection: "close" });
  async function start() {
    const env = { ...bunEnv, BUN_STATIC_MEMORY_MB: "50" };
    const proc = Bun.spawn(["./server"], { cwd: String(directory), env });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    async function ask(path: string, fields: Fields = []) {
      const socket = net.connect(port, "127.0.0.1");
      const lines = [...USUAL, ...fields].map(field => field.join(": ") + "\r\n").join("");
      socket.write("GET " + path + " HTTP/1.1\r\n" + lines + "\r\n", "latin1");
      return JSON.parse(String(Buffer.concat(await Array.fromAsync(socket))).split("\r\n\r\n")[1]);
    }
    /** Returns the size of the heap while all wait, and their answers. */
    async function hold(requests: [string, Fields][], between?: () => Promise<void>) {
      const answers = [];
      for (const request of requests) {
        await between?.();
        if (answers.push(ask(...request)) % 100 === 0) while ((await ask("/count")) < answers.length);
      }
      return { size: await ask("/size"), answers: await Promise.all(answers) };
    }
    return { ask, hold, [Symbol.dispose]: () => proc.kill(9) };
  }
  const many = (n: number): Fields =>
    Array.from({ length: 190 }, (_, k) => [
      "x-" + n + "-" + k,
      ["", "a", "\xe9\t\xff"][k] ?? ("v" + k).padEnd(n % 7 || k % 90 ? 0 : 511 + (n % 2), "l"),
    ]);

  test.each([false, true])(
    "are small in node:http until they are read (others are: %p)",
    async readsOthers => {
      using server = await start();
      const all = Array.from({ length: 1500 }, (_, n) => many(n).slice(0, n));
      const read = async () => expect(await server.ask("/host", many(0))).toBe("a");
      const requests = all.map((fields): [string, Fields] => ["/read", fields]);
      const { size, answers } = await server.hold(requests, readsOthers ? read : undefined);
      const sent = all.map(fields => [...USUAL, ...fields]);
      expect(answers).toEqual(sent.map(fields => [Object.fromEntries(fields), fields.flat()]));
      expect(size).toBeLessThan(18);
    },
    120_000,
  );

  test("are not kept by one of their values", async () => {
    using server = await start();
    const fields = [...many(0).slice(0, 30), ...Object.entries({ short: "a".repeat(100), long: "b".repeat(15000) })];
    const { answers } = await server.hold(Array(1000).fill(["/keep", fields]));
    expect(answers).toEqual(Array(1000).fill(100));
    // The server may have yet to see that the connections are closed.
    let size = Infinity;
    for (const end = Date.now() + 10_000; size >= 3 && Date.now() < end;) size = await server.ask("/size");
    expect(size).toBeLessThan(3);
  }, 120_000);
});
