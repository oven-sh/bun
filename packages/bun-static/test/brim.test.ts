// What a server takes beyond its data, when that nearly fills its memory.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { once } from "node:events";
import http2 from "node:http2";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

describe.skipIf(!hasTier || isASAN).each(["inference", "parts", "parts,closed"])("brim, --without %s", without => {
  const isInParts = without === "inference";
  let directory: ReturnType<typeof tempDir>;
  beforeAll(async () => {
    directory = tempDir("bun-static-brim", {});
    const here = (path: string) => join(import.meta.dir, path);
    const cmd = [bunExe(), here("../cli.ts"), here("scarcity/brim.mjs"), "-o", "server", "--without", without];
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: bunEnv });
    expect({ stderr: await proc.stderr.text(), exitCode: await proc.exited }).toMatchObject({ exitCode: 0 });
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  async function start(kind: string, limit: number, filled = 0) {
    const env = { ...bunEnv, BUN_STATIC_MEMORY_MB: String(limit), BUN_JSC_logGC: "1" };
    const proc = Bun.spawn(["./server", kind], { cwd: String(directory), env, stderr: "pipe" });
    const log = proc.stderr.text();
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const connect = () => http2.connect("http://127.0.0.1:" + port).on("error", () => {});
    const session = connect();
    const ask = async (path: string) => Buffer.concat(await session.request({ ":path": path }).toArray());
    /** Ends the server, and returns how often its engine has collected, and how often it was made to. */
    async function download(count: number) {
      for (let n = 0; n < count; n++) expect((await ask("/bytes/" + n)).equals(Buffer.alloc(300000, n))).toBe(true);
      const text = (proc.kill(9), await log);
      const all = text.match(/=> (Eden|Full)Collection/g)!.length;
      return { all, forced: all - (text.match(/Requesting GC .*\n.*=> (Eden|Full)Collection/g)?.length ?? 0) };
    }
    await ask("/fill/" + filled);
    return { connect, ask, download, [Symbol.dispose]: () => proc.kill(9) };
  }

  test.skipIf(isInParts)(
    "output does not make the engine collect all the time",
    async () => {
      using server = await start("http2", 400, 320);
      expect((await server.download(1000)).all).toBeLessThan(200);
    },
    120_000,
  );

  test("the bytes of a response need no collection of the engine", async () => {
    using server = await start("serve", 400, 320);
    const began = performance.now();
    const { all, forced } = await server.download(1000);
    // On a busy machine, two or three more come by the clock each second.
    const byClock = 3 * Math.max(0, (performance.now() - began) / 1000 - 2);
    expect(forced - byClock).toBeLessThan(35);
    // The fewer responses survive, the sooner the engine collects by itself.
    expect(all - byClock).toBeLessThan(110);
  }, 120_000);
  test("they can still be used", async () => {
    using server = await start("serve", 400, 320);
    for (let n = 1; n < 50; n++) expect(String(await server.ask("/reuse/" + n))).toBe("true");
  }, 120_000);

  test.skipIf(!isInParts)(
    "garbage leaves most of the rest",
    async () => {
      using server = await start("serve", 1000, 840);
      expect(+(await server.ask("/churn"))).toBeLessThan(870);
    },
    120_000,
  );
  test.skipIf(!isInParts)(
    "but not beside an idle listener",
    async () => {
      using server = await start("serve", 1000, 840);
      expect(+(await server.ask("/alone"))).toBeGreaterThan(858);
    },
    120_000,
  );

  test("large buffers take few pages for their marks", async () => {
    using server = await start("serve", 250);
    expect(+(await server.ask("/tables"))).toBeLessThan(1200);
  }, 120_000);

  test("chunks that have been copied are freed within the turn", async () => {
    using server = await start("http2", 300);
    const session = server.connect();
    const streams = Array.from({ length: 50 }, () => session.request({ ":path": "/join" }).on("error", () => {}));
    await Promise.all(streams.map(stream => once(stream, "readable")));
    expect(+(await server.ask("/"))).toBeLessThan(330);
  }, 120_000);
});

describe.skipIf(!hasTier || isASAN)("brim, the wrappers of bodies", () => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: unknown[], env = {}) {
    await using proc = Bun.spawn(cmd.map(String), {
      cwd: String(directory),
      env: { ...bunEnv, ...env },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return (expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 }), parseInt(stdout));
  }
  beforeAll(async () => {
    directory = tempDir("bun-static-bodies", {});
    const here = (path: string) => join(import.meta.dir, path);
    await run([bunExe(), here("../cli.ts"), here("scarcity/bodies.mjs"), "-o", "bodies", "--without", "parts"]);
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  test.each([
    ["do not pile up", [40000, 1000, 17000], 3000],
    ["stay for one that is cached", [30, 1, 17000], 8],
    ["stay for slices", [40, 10, 40000], 15],
  ])(
    "%s",
    async (_, counts, limit) => {
      expect(await run(["./bodies", ...counts], { BUN_STATIC_MEMORY_MB: "1000" })).toBeLessThan(limit);
    },
    120_000,
  );
});
