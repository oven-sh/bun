// What one load leaves must be gone when the next one needs the memory.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const within = (megabytes: number) => ({ ...bunEnv, BUN_STATIC_MEMORY_MB: `${megabytes}` });

describe.skipIf(!hasTier || isASAN)("a second load", () => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = bunEnv) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout;
  }
  const here = (path: string) => join(import.meta.dir, path);
  const build = (source: string, output: string, flags: string, env = bunEnv) =>
    run([bunExe(), here("../cli.ts"), source, "-o", output, ...flags.split(" ")], env);
  beforeAll(async () => {
    directory = tempDir("bun-static-twice", {
      "sign.mjs": `import { ptr } from "bun:ffi";
        const all = Array.from({ length: 10 * process.argv.length }, () => new Uint8Array(4e7));
        const last = ${process.arch === "arm64" ? 0x80402010 : 2 ** 31};
        const sides = all.map(bytes => (ptr(bytes) > last ? "above" : ptr(bytes) + 4e7 < 2 ** 31 ? "" : "across"));
        console.log([...new Set(sides)].join(""));`,
    });
    await Promise.all([
      build(here("scarcity/jobs.mjs"), "jobs", "--sealed --without=inference"),
      build(here("scarcity/twice.mjs"), "server", "--without=parts"),
      build(here("scarcity/requests.mjs"), "requests", "--without=inference"),
    ]);
    await build(here("scarcity/halves.mjs"), "halves", "--without=inference");
  }, 600_000);
  afterAll(() => directory[Symbol.dispose]());

  test.each(["interval", "immediate", "calls"])(
    "does not find the first in its frame: %s",
    async name => {
      // In any one run, a number may look like the address.
      const peaks = await Promise.all([1, 2, 3].map(() => run(["./jobs", name, "150"], within(240))));
      expect(Math.min(...peaks.map(Number))).toBeLessThan(240);
    },
    60_000,
  );

  test("is not where a sign bit points", async () => {
    await build("sign.mjs", "sign", "--without=inference");
    expect(await run(["./sign"], { ...bunEnv, BUN_STATIC_BYTES_INSIDE: "1" })).toBe("above\n");
  }, 600_000);

  test("is not kept by an iterator next to it", async () => {
    await build(here("stale/steps.mjs"), "steps", "--without=inference", { ...bunEnv, BUN_STATIC_LOWER_HEAP: "0.01" });
    const peaks = await Promise.all([1, 2, 3].map(() => run(["./steps", "droppedFromHelper"])));
    expect(Math.min(...peaks.map(Number))).toBeLessThan(80);
  }, 600_000);

  test("is not kept by half of a number in a caller's register", async () => {
    await build(here("scarcity/registers.mjs"), "registers", "--without=inference");
    const sizes = await Promise.all([1, 2, 3].map(() => run(["./registers", "43e6", "1.8e8"])));
    expect(Math.min(...sizes.map(Number))).toBeLessThan(150);
  }, 600_000);

  test("takes the memory that the engine's garbage had", async () => {
    await build(here("scarcity/refills.mjs"), "refills", "--sealed --without=inference");
    const shares = [];
    for (let n = 0; n < 3; n++) shares.push(Number(await run(["./refills", "20", "200"], within(512))));
    expect(Math.min(...shares)).toBeLessThan(0.25);
  }, 600_000);

  async function serve(limit: number, cmd = ["./server"]) {
    const proc = Bun.spawn(cmd, { cwd: String(directory), env: within(limit) });
    const port = parseInt(Buffer.from((await proc.stdout.getReader().read()).value!).toString());
    const headers = { "content-type": "application/x-www-form-urlencoded" };
    const ask = async (path: string, body?: Buffer) =>
      (await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body, headers })).json();
    return { ask, [Symbol.dispose]: () => proc.kill() };
  }

  /** For what depends on addresses or on timing. */
  async function expectAllButOneBelow(bound: number, runs: number, measure: () => Promise<number>) {
    const all = [];
    while (all.length < runs - +(Math.max(...all) < bound)) all.push(await measure());
    expect(all.sort((a, b) => a - b)[runs - 2], `measured ${all}`).toBeLessThan(bound);
  }

  test("can be joined although both heaps have held the first", async () => {
    const body = Buffer.alloc(168e6, "a");
    await expectAllButOneBelow(450, 6, async () => {
      using server = await serve(512);
      for (let n = 0; n < 4; n++) expect(await server.ask("/search", body)).toBe(-1);
      return await server.ask("/peak");
    });
  }, 60_000);

  test("needs no room for a copy if its buffer cannot grow in place", async () => {
    await build(here("scarcity/uploads.mjs"), "uploads", "--without=parts");
    const body = Buffer.alloc(290e6, "0123456789abc");
    for (let n = 0; n < 4; n++) {
      using server = await serve(450, ["./uploads"]);
      for (const _ of [1, 2, 3]) expect(await server.ask("/", body)).toBe(Bun.hash.crc32(body));
      expect(await server.ask("/")).toBeLessThan(450);
    }
  }, 600_000);

  test("does not meet the texts that the first has given to the engine", async () => {
    using server = await serve(1000);
    await server.ask("/lend/2e7");
    expect(await server.ask("/size")).toBeLessThan(80);
  }, 60_000);

  test("does not meet a list that half of a word of the server points into", async () => {
    // It depends on the addresses and the time. There are dozens of such words.
    await expectAllButOneBelow(5, 3, async () => {
      let misses = 0;
      for (let n = 0; n < 20; n++) {
        using server = await serve(512, ["./requests"]);
        for (const _ of [1, 2]) await server.ask("/spread", Buffer.alloc(43e6, "a"));
        misses += +((await server.ask("/peak")) > 600);
      }
      return misses;
    });
  }, 120_000);

  test("is not kept by the address that freeing the first has left on the stack", async () => {
    async function leastPeak(first: string) {
      // In any one run, a number may look like the address.
      let best = Infinity;
      for (let tries = 0; tries < 20 && best >= 450; tries++) {
        using server = await serve(512, ["./halves"]);
        for (const path of [first, "/both", "/peak"]) best = await server.ask(path);
      }
      return best;
    }
    const [alone, second] = [await leastPeak("/size"), await leastPeak("/slow")];
    expect(second, `measured ${[alone, second]}`).toBeLessThan(alone + 150);
  }, 120_000);

  test("does not meet a huge cell that the first has filled quickly", async () => {
    await expectAllButOneBelow(80, 5, async () => {
      using server = await serve(512, ["./halves"]);
      // The first turn of a server counts as long.
      for (const path of ["/size", "/quick"]) await server.ask(path);
      return await server.ask("/size");
    });
  }, 60_000);

  test("does not meet what has been answered after a timer", async () => {
    // On a busy machine, the question may come before the next attempt.
    let best = Infinity;
    for (let tries = 0; tries < 5 && best >= 150; tries++) {
      using server = await serve(400, ["./requests", "engine"]);
      const sizes = [];
      for (let n = 0; n < 3; n++)
        (await server.ask("/slowForm", Buffer.alloc(8e6, "a&")), sizes.push(await server.ask("/size")));
      best = Math.min(best, sizes.sort((a, b) => a - b)[1]);
    }
    expect(best).toBeLessThan(150);
  }, 60_000);

  test("is freed too if it has come right after the first was", async () => {
    const sizes = [];
    for (let n = 0; n < 3; n++) {
      using server = await serve(400, ["./requests", "engine"]);
      (await server.ask("/slowFill"), await server.ask("/slowFills"), sizes.push(await server.ask("/size")));
    }
    expect(Math.min(...sizes)).toBeLessThan(150);
  }, 60_000);

  test("does not meet it either if the engine has only answered a question", async () => {
    const sizes = [];
    for (let n = 0; n < 3; n++) {
      using server = await serve(400, ["./requests", "question"]);
      (await server.ask("/slowFill"), sizes.push(await server.ask("/size")));
    }
    expect(Math.min(...sizes)).toBeLessThan(150);
  }, 60_000);
});
