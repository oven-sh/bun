import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, isMusl, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
/** The megabytes that each case has to do with. With 0, only its result counts. */
// prettier-ignore
const LIMITS = {
  margins: { text: 0, texts: 0, decoding: 245, pieces: 200, letters: 160, normal: 0, numbers: 0, nested: 330, chain: 260, rows: 320, matches: 0, query: 220, capitals: 700 },
  copies: { spread: 130, assign: 140, clone: 140, inspect: 250, variables: 250, cookies: 0, json5: 0, lengths: 200, form: 170, odd: 0 },
  aliases: { anchors: 500, results: 100 },
  chunks: { chunks: 280, others: 0 },
  crossings: { repeated: 750 },
  documents: { returns: 0, controls: 0, wide: 0, scalars: 0, encodings: 0, attribute: 0, atoms: 0, gaps: 0 },
  gifts: { keys: 460, indices: 425, members: 0, records: 0, yaml: 0 },
  indices: { order: 0, copy: 250 },
  parsers: { tokens: 200, document: 200, pairs: 810, entries: 2500, semicolons: 0, normalForms: 0, ligatures: 200, merged: 250, values: 350, trailing: 0 },
  prefixes: { read: 450 },
  rests: { runs: 0 },
  sharing: { lifetimes: 0 },
  trays: { changes: 0, columns: 270, kinds: 280, escaped: 470, listed: 250 },
};
/** Where only some kinds of programs have one. */
const OWN_LIMITS: Record<string, Record<string, number>> = {
  inference: { anchors: 0, cookies: 145, json5: 300, copy: 210, returns: 230, controls: 180, wide: 700 },
  parts: { text: 195, matches: 155, records: 370, copy: 340 },
  "parts,closed": { text: 195 },
};
/** Where a program is to stay within its limit although it could have this much. */
const MEMORY: Record<string, number> = {
  capitals: 850,
  pairs: 1000,
  entries: 3000,
  ligatures: 1000,
  values: 8000,
  repeated: 1000,
  wide: 1000,
};
const sourceOf = (name: string) => join(import.meta.dir, "scarcity", name + ".mjs");

describe.skipIf(!hasTier).each(Object.keys(OWN_LIMITS))("no more memory than Bun, --without %s", without => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return stdout.split(" ");
  }
  const build = (name: string, output: string, ...flags: string[]) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", output, "--without", without, ...flags]);
  beforeAll(async () => {
    directory = tempDir("bun-static-margins", {});
    await Promise.all(Object.keys(LIMITS).flatMap(p => [isASAN || build(p, p), build(p, p + "-checked", "--check")]));
  }, 900_000);
  afterAll(() => directory[Symbol.dispose]());

  test.if(without !== "inference" && !isASAN)(
    "all of a nearly full heap can be written to",
    async () => {
      await build("written", "written");
      const [isWhole, peak] = await run(["./written"], { BUN_STATIC_MEMORY_MB: "1000" });
      expect(isWhole).toBe("true");
      expect(+peak).toBeLessThan(1000);
    },
    300_000,
  );

  test.if(without === "inference" && !isASAN)(
    "what a long turn has left goes before the next, even if its input went at once",
    async () => {
      await build("turns", "turns");
      const env = { ...bunEnv, BUN_STATIC_MEMORY_MB: "1000" };
      await using server = Bun.spawn({ cmd: ["./turns"], cwd: String(directory), env });
      const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
      let size = 0;
      for (const step of ["start", ...Array(30).fill("read"), "parse", "answer", ...Array(5).fill("read")])
        size = (await (await fetch(`http://127.0.0.1:${port}/${step}`)).json()).size;
      expect(size).toBeLessThan(200);
    },
    300_000,
  );

  describe.if(without === "inference" && !isASAN)("a result that is no larger than its input goes too", () => {
    beforeAll(() => build("inputs", "inputs"), 300_000);
    const reads = (count: number): string[] => Array(count).fill("make,input,1,10");
    test.each([
      ["if that was freed after it", [...reads(33), "linger", "make,result,33,10/drop,input/collect/linger"]],
      ["if that was freed before it", [...reads(33), "linger", "drop,input/collect/make,result,33,10/linger"]],
      ["if it is one block", [...reads(28), "linger", "make,result,1,280/drop,input/collect/linger"]],
      ["if that has taken a long turn too", ["make,input,33,10/linger", "make,result,33,10/drop,input/linger"]],
    ])(
      "%s",
      async (_, steps) => {
        const env = { ...bunEnv, BUN_STATIC_MEMORY_MB: "1000" };
        await using server = Bun.spawn({ cmd: ["./inputs"], cwd: String(directory), env });
        const port = parseInt(Buffer.from((await server.stdout.getReader().read()).value!).toString());
        const sizes = [];
        // With more growth, an ordinary collection would free it. The last step only asks for the size.
        for (const step of [...steps, "make,input,1,10/drop,result", "drop,result"])
          sizes.push((await (await fetch(`http://127.0.0.1:${port}/${step}`)).json()).size);
        expect(sizes.at(-1), `measured ${sizes}`).toBeLessThan(200);
      },
      60_000,
    );
  });

  test.if(without === "inference" && !isASAN)(
    "the next long text counts as fresh memory too",
    async () => {
      await build("regrown", "regrown");
      const [isRight, kept] = await run(["./regrown"]);
      expect(isRight).toBe("true");
      expect(+kept).toBeLessThan(100);
    },
    300_000,
  );

  describe.if(without === "inference" && !isASAN)("with the engine", () => {
    beforeAll(() => build("engine", "engine"), 300_000);
    const within = (limit: number, name: string) => run(["./engine", name], { BUN_STATIC_MEMORY_MB: String(limit) });
    test("only starts malloc's thread if one call could use up the memory", async () => {
      expect((await within(16000, "threads")).join()).not.toContain("scavenger");
      expect((await within(2000, "threads")).join()).toContain("scavenger");
    });
    test("looks for no cycles through a script's typed arrays", async () => {
      const [length, peak] = await within(350, "handles");
      expect(length).toBe("15000");
      expect(+peak).toBeLessThan(350);
    }, 120_000);
    test("copies a large answer once", async () => {
      const [length, peak] = await within(2000, "answer");
      expect(length).toBe("200000000");
      expect(+peak).toBeLessThan(480);
    });
    test.skipIf(isMusl || !hasTier || +readFileSync("/proc/sys/vm/max_map_count", "utf8") > 2 ** 20)(
      "copies a string if it runs out of mappings",
      async () => {
        expect(await within(350, "mappings")).toEqual(["ab\n"]);
      },
      60_000,
    );
  });

  describe.if(without !== "inference" && !isASAN)("with handles", () => {
    test("a large heap that only grows is not marked again and again", async () => {
      await build("growing", "growing");
      const [isWhole, ratio] = await run(["./growing"], { BUN_STATIC_MEMORY_MB: "1000" });
      expect(isWhole).toBe("true");
      expect(+ratio).toBeLessThan(1.7);
    }, 300_000);
    test("a large heap is not marked for its handles right after a joint collection", async () => {
      await build("settled", "settled");
      const [isWhole, ratio] = await run(["./settled"]);
      expect(isWhole).toBe("true");
      expect(+ratio).toBeLessThan(0.5);
    }, 300_000);
    test("the search for cycles takes no memory for each object of a tree", async () => {
      await build("held", "held");
      const [isWhole, peak] = await run(["./held"], { BUN_STATIC_MEMORY_MB: "1000" });
      expect(isWhole).toBe("true");
      expect(+peak).toBeLessThan(1000);
    }, 300_000);
    test("small chunks that pile up are parked before memory is short", async () => {
      expect(+(await run(["./chunks", "chunks", "1"], { BUN_STATIC_MEMORY_MB: "8000" }))[1]).toBeLessThan(300);
    }, 120_000);
  });

  for (const [program, limits] of Object.entries(LIMITS))
    describe.each(Object.entries(limits))("%s", (name, usual) => {
      const limit = OWN_LIMITS[without][name] ?? usual;
      test.skipIf(isASAN)(
        "within its limit",
        async () => {
          const [[expected], [result, peak]] = await Promise.all([
            run([bunExe(), sourceOf(program), name, "1"]),
            run(["./" + program, name, "1"], { BUN_STATIC_MEMORY_MB: String(MEMORY[name] ?? (limit || 300)) }),
          ]);
          expect(result).toBe(expected);
          if (limit) expect(+peak).toBeLessThanOrEqual(limit);
        },
        120_000,
      );
      test("under stress", async () => {
        const scale = /^(texts?|decoding|pieces|letters|normal)$/.test(name) ? "0.07" : "0.001";
        const [expected] = await run([bunExe(), sourceOf(program), name, scale]);
        const runs = ["2", "7", "13"].map(BUN_STATIC_STRESS =>
          run(["./" + program + "-checked", name, scale], { BUN_STATIC_STRESS }),
        );
        for (const [result] of await Promise.all(runs)) expect(result).toBe(expected);
      }, 300_000);
    });
});
