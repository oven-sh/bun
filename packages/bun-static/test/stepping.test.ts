import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

const sourceOf = (name: string) => join(import.meta.dir, "stepping", name + ".mjs");

describe.skipIf(!hasTier).each(["parts", "parts,closed", "inference"])("many small steps, --without %s", without => {
  let directory: ReturnType<typeof tempDir>;
  async function run(cmd: string[], env = {}) {
    await using proc = Bun.spawn({ cmd, cwd: String(directory), stderr: "pipe", env: { ...bunEnv, ...env } });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
    return { stdout, stderr };
  }
  const build = (name: string, ...flags: string[]) =>
    run([bunExe(), join(import.meta.dir, "../cli.ts"), sourceOf(name), "-o", name, "--without", without, ...flags]);
  const peakOf = async (cmd: string[], env = {}) => +(await run(cmd, env)).stdout.split(" ")[1];
  beforeAll(() => void (directory = tempDir("bun-static-stepping", {})));
  afterAll(() => directory[Symbol.dispose]());

  test.skipIf(isASAN)(
    "the parser of a long URL keeps no former buffers",
    async () => {
      await build("url");
      expect(await peakOf(["./url", "18400000"], { BUN_STATIC_MEMORY_MB: "512" })).toBeLessThan(420);
    },
    300_000,
  );

  // The system library has streams and forms of its own.
  describe.if(without !== "inference")("in the engine", () => {
    test.concurrent.each(["order", "values", "context", "iterators", "copies", "calls"])(
      "%s as in Bun",
      async name => {
        const [expected] = await Promise.all([run([bunExe(), sourceOf(name)]), build(name, "--check")]);
        for (const env of [
          {},
          { BUN_STATIC_STATS: "requests" },
          { BUN_STATIC_STRESS: "2" },
          { BUN_STATIC_STRESS: "7" },
        ])
          expect((await run(["./" + name], env)).stdout).toBe(expected.stdout);
      },
      600_000,
    );

    test("thousands of tiny chunks that a request brings at once are joined", async () => {
      await build("tiny");
      const [few, many, padded, mixed, ...invalid] = (await run(["./tiny"])).stdout.trim().split("\n");
      expect([few, ...invalid]).toEqual(["4000,true", "400", "400", "400"]);
      expect([many, padded, mixed].map(line => line.split(",")[1])).toEqual(["true", "true", "true"]);
      expect(Math.max(parseInt(many), parseInt(padded))).toBeLessThan(9e5);
    }, 300_000);

    describe.skipIf(isASAN)("costs", () => {
      beforeAll(() => build("costs"), 300_000);
      test.each([
        ["loop", 4.1],
        ["read", 5.1],
        ["form", 0.1],
      ])("requests for each step of %s", async (name, most) => {
        const { stderr } = await run(["./costs", name, "2000"], { BUN_STATIC_STATS: "requests" });
        expect(stderr.split("\n").length / 2000).toBeLessThan(most);
      });
      test("new chunks need no wrappers", async () => {
        expect(await peakOf(["./costs", "text", "500000"])).toBeLessThan(200);
      }, 120_000);
      describe.if(without === "parts,closed")("cycles", () => {
        test("are not looked for among small chunks", async () => {
          expect(await peakOf(["./costs", "keep", "4000000"])).toBeLessThan(630);
        }, 120_000);
      });
      test("a waiting loop and its stream are freed", async () => {
        expect(await peakOf(["./costs", "abandon", "50000"])).toBeLessThan(300);
      }, 120_000);
    });

    test.skipIf(isASAN)(
      "weak entries go with their keys",
      async () => {
        await build("keys");
        for (const kept of ["0", "70000"]) expect(await peakOf(["./keys", kept])).toBeLessThan(350);
      },
      300_000,
    );

    test.skipIf(isASAN)(
      "very many arrays do not crowd the index of handles",
      async () => {
        await build("index");
        expect(+(await run(["./index"])).stdout).toBeLessThan(10);
      },
      300_000,
    );

    describe.skipIf(isASAN)("the program's own chunks", () => {
      beforeAll(() => build("chunks"), 300_000);
      const isClosed = without === "parts";
      test.if(isClosed)(
        "leave it closed",
        async () => expect(JSON.stringify(await build("values", "--explain"))).not.toContain("objects are dynamic"),
        300_000,
      );
      test.each(isClosed ? ["loop", "sink", "promises"] : ["loop", "sink"])(
        "take little memory if they are kept, by %s",
        async how => expect(await peakOf(["./chunks", how, "keep", "2000000", "12"])).toBeLessThan(300),
        120_000,
      );
      test.each(["loop", "promises"])("are read without requests, by %s", async how => {
        const { stderr } = await run(["./chunks", how, "parse", "1000", "900"], { BUN_STATIC_STATS: "requests" });
        expect(stderr.split("\n").length / 1000).toBeLessThan(20);
      });
    });
  });
});
