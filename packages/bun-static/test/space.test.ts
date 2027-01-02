// What is kept takes no more than in plain Bun, whatever it was made from.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { cases } from "./space/cases";
import { hasTier } from "./tier";

async function run(cmd: string[], env = {}) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
async function build(entry: string, exe: string, flags: string[]) {
  expect(await run([bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...flags])).toMatchObject({
    exitCode: 0,
  });
}
const MODES = { inferred: ["--without", "parts"], parts: ["--without", "inference"] };
const SIZES = {
  "part/slice/key": 100_000,
  "part/split/key-and-field": 100_000,
  "part/lower/list": 100_000,
  "value/map-drained/list": 10_000,
};
// Only in parts. Each has its size, and the most megabytes that it may add to those of a run with next to nothing.
const BOUNDS = {
  "kept/value/int/sparse": [500_000, 50],
  "large/data/for-in/ints": [30_000_000, 155],
  "large/format/base64/lines": [100_000_000, 218],
  "large/format/toml/text": [50_000_000, 140],
  "large/format/yaml/text": [50_000_000, 140],
  "large/format/xml/text": [50_000_000, 140],
  "large/json/json5/escaped": [50_000_000, 165],
  "large/bytes/gzip/words": [50_000_000, 125],
  "large/bytes/zstd/words": [50_000_000, 155],
  "large/text/encode-uri/escapes": [30_000_000, 160],
};
const PRINT_PEAK = String.raw`
import { readFileSync as readStatus } from "node:fs";
console.log(/VmHWM:\s*(\d+)/.exec(readStatus("/proc/self/status", "utf8"))[1]);`;
async function peakOf(...cmd: string[]) {
  const { stdout, ...rest } = await run(cmd);
  expect(rest).toEqual({ stderr: "", exitCode: 0 });
  return Number(stdout.trim().split("\n").at(-1));
}

describe.concurrent.skipIf(!hasTier)("space", () => {
  test.skipIf(isASAN)(
    "a long text moves into its cell with only one huge page to spare",
    async () => {
      using directory = tempDir("bun-static-space", {
        "main.mjs": String.raw`import { readFileSync } from "node:fs";
          const status = () => readFileSync("/proc/self/status", "latin1").match(/(?<=Vm(HWM|RSS):\s+)\d+/g);
          status();
          globalThis.text = "<".repeat(+process.argv[2]);
          globalThis.escaped = RegExp.escape(text);
          const [peak, now] = status();
          console.log(peak - now);`,
      });
      const exe = `${directory}/main`;
      await build(exe + ".mjs", exe, MODES.parts);
      // It depends on the addresses, and on where the text ends.
      for (let n = 0; n < 30; n++) expect(await peakOf(exe, String(1e7 + 2e4 * n))).toBeLessThan(2600);
    },
    300_000,
  );

  for (const [mode, flags] of Object.entries(MODES)) {
    test.skipIf(isASAN).each(Object.entries(SIZES))(
      `%s, ${mode}`,
      async (name, size) => {
        using directory = tempDir("bun-static-space", {
          "main.mjs": cases.find(each => each.name === "kept/" + name)!.source + PRINT_PEAK,
        });
        const exe = `${directory}/main`;
        await build(exe + ".mjs", exe, flags);
        expect(await peakOf(exe, String(size))).toBeLessThan(
          1.5 * (await peakOf(bunExe(), exe + ".mjs", String(size))),
        );
      },
      300_000,
    );

    test(`long parts that have got their own characters survive young collections, ${mode}`, async () => {
      using directory = tempDir("bun-static-space", {
        "main.mjs": `const [kept, others] = [[], []];
          const text = (n, size) => Buffer.alloc(size, "text-" + n + ";").latin1Slice();
          let wrong = 0;
          for (let n = 0; n < 1500; n++) {
            kept.push(text(n, 400_000).slice(0, 40_000));
            for (let k = 0; k < 5000; k++) others[(n * 5000 + k) % 30_000] = { n, k, name: "x" + k };
            if (n % 100 === 99) kept.forEach((part, k) => (wrong += part !== text(k, 40_000)));
            await new Promise(resolve => setImmediate(resolve));
          }
          console.log(wrong, others.length);`,
      });
      await build(`${directory}/main.mjs`, `${directory}/main`, flags);
      expect(await run([`${directory}/main`])).toEqual({ stdout: "0 30000\n", stderr: "", exitCode: 0 });
    }, 300_000);

    test(`parts and sums under stress, ${mode}`, async () => {
      using directory = tempDir("bun-static-space", {});
      const [entry, exe] = [join(import.meta.dir, "space/texts.js"), `${directory}/main`];
      await build(entry, exe, [...flags, "--check"]);
      for (const seed of ["0", "1", "2", "3", "4", "5"])
        expect(await run([exe, seed], { BUN_STATIC_STRESS: seed })).toEqual(await run([bunExe(), entry, seed]));
    }, 300_000);
  }

  test.skipIf(isASAN).each([
    [
      "in a program that has made a symbol",
      `const size = Number(process.argv[2]), symbol = Symbol(process.argv[2]), kept = new Map();
      for (let n = 0; n < size; n++) kept.set(n, { part: partOfText(n), symbol });
      console.log(kept.get(5).part, kept.get(5).symbol.description);`,
    ],
    [
      "in a list that the build has made",
      `const kept = new Array(100_000).fill("");
      for (let n = 0; n < Number(process.argv[2]); n++) kept[n] = partOfText(n);
      console.log(kept[5]);`,
    ],
  ])(
    "a part lets go of its owner %s",
    async (_, source) => {
      const start = `const written = text => (text.includes("#") ? "" : text);
        const partOfText = n => written((n + "-abcdefghij").repeat(160)).slice(5, 65).toLowerCase();`;
      using directory = tempDir("bun-static-space", { "main.mjs": start + source + PRINT_PEAK });
      const exe = `${directory}/main`;
      await build(exe + ".mjs", exe, MODES.inferred);
      expect(await peakOf(exe, "100000")).toBeLessThan(1.5 * (await peakOf(bunExe(), exe + ".mjs", "100000")));
    },
    300_000,
  );

  test("a part keeps its owner while another thread has it", async () => {
    using directory = tempDir("bun-static-space", {
      "main.mjs": `import { pbkdf2 } from "node:crypto";
        import { stat } from "node:fs/promises";
        const name = process.execPath, ballast = Array.from({ length: 200_000 }, (_, id) => ({ id, name }));
        const partOfText = n => (name + "\\n" + n + "x".repeat(5000)).split("\\n")[0];
        for (let n = 0; n < 4 * navigator.hardwareConcurrency; n++) pbkdf2("a", "b", 200_000, 32, "sha512", () => {});
        const calls = Promise.allSettled(Array.from({ length: 3000 }, (_, n) => stat(partOfText(n))));
        Bun.gc(true);
        for (let n = 0; n < 6000; n++) ballast[n].name = "y".repeat(5000 + name.length + (n % 8));
        console.log((await calls).filter(call => call.reason).length, ballast.length);`,
    });
    await build(`${directory}/main.mjs`, `${directory}/main`, MODES.parts);
    expect(await run([`${directory}/main`])).toEqual({ stdout: "0 200000\n", stderr: "", exitCode: 0 });
  }, 300_000);

  test.each(["parts", "closed,parts", "inference"])(
    "and while a thread writes it to a file, without %s",
    async without => {
      using directory = tempDir("bun-static-space", {
        "main.mjs": `import { readFileSync } from "node:fs";
          import { writeFile } from "node:fs/promises";
          const pipes = process.argv.slice(2), ballast = Array.from({ length: 200_000 * pipes.length }, (_, id) => ({ id, name: "" }));
          const partOfText = n => (n + "A;").repeat(100_000).toLowerCase().slice(1, 100_000);
          const calls = pipes.map((pipe, n) => writeFile(pipe, partOfText(n)));
          await new Promise(resolve => setTimeout(resolve));
          for (let n = 0; n < 300; n++) ballast[n].name = "XYZ".repeat(100_000).toLowerCase();
          console.log(pipes.filter((pipe, n) => readFileSync(pipe, "utf8") !== partOfText(n)).length, ballast[0].name.length);
          await Promise.all(calls);`,
      });
      const pipes = [0, 1, 2, 3].map(n => `${directory}/${n}`);
      await run(["mkfifo", ...pipes]);
      await build(`${directory}/main.mjs`, `${directory}/main`, ["--without", without, "--file-calls=threads"]);
      expect(await run([`${directory}/main`, ...pipes])).toEqual({ stdout: "0 300000\n", stderr: "", exitCode: 0 });
    },
    300_000,
  );

  test.skipIf(isASAN).each(Object.entries(BOUNDS))(
    "%s exists once",
    async (name, [size, most]) => {
      using directory = tempDir("bun-static-space", {
        "main.mjs": cases.find(each => each.name === name)!.source + PRINT_PEAK,
      });
      const exe = `${directory}/main`;
      await build(exe + ".mjs", exe, MODES.parts);
      expect(((await peakOf(exe, String(size))) - (await peakOf(exe, "1"))) >> 10).toBeLessThan(most);
    },
    300_000,
  );

  test.skipIf(isASAN)(
    "large requests use the pages of those before them",
    async () => {
      using directory = tempDir("bun-static-space", {});
      const [exe, file, body] = [`${directory}/main`, `${directory}/file`, Buffer.alloc(60 << 20, "abc")];
      await Promise.all([build(join(import.meta.dir, "space/server.js"), exe, MODES.parts), Bun.write(file, body)]);
      const bodies = { text: body, bytes: body, gunzip: Bun.gzipSync(body), file: Buffer.from(file) };
      const faults: Record<string, number> = {};
      for (const [route, given] of Object.entries(bodies)) {
        await using server = Bun.spawn([exe, route], { env: bunEnv });
        const url = Buffer.from((await server.stdout.getReader().read()).value!).toString();
        const counts: number[] = [];
        while (counts.length < 24) {
          const [length, count] = (await (await fetch(url, { method: "POST", body: given })).json()) as number[];
          expect(length).toBe(body.length);
          counts.push(count);
        }
        // Of the pages of a body, on average.
        const share = (counts[23] - counts[7]) / 16 / (body.length / 4096);
        if (share > 0.5) faults[route] = share;
      }
      expect(faults).toEqual({});
    },
    300_000,
  );

  test.each([[[]], [["--check"]], [["--check", "--sealed"]]])(
    "what is moved stays the same %j",
    async flags => {
      using directory = tempDir("bun-static-space", {});
      const [entry, exe] = [join(import.meta.dir, "space/copies.js"), `${directory}/main`];
      await build(entry, exe, [...MODES.parts, ...flags]);
      for (const seed of ["0", "1", "2"])
        expect(await run([exe, seed], { BUN_STATIC_STRESS: seed })).toEqual(await run([bunExe(), entry, seed]));
    },
    600_000,
  );

  test.skipIf(isASAN).each(["[]", "{}"])(
    "a kept %s that gets two more elements stays as large",
    async empty => {
      using directory = tempDir("bun-static-space", {
        "main.mjs": `
          const all = [];
          for (const [from, to] of [[0, 224], [224, Number(process.argv[2])]])
            for (let n = 0; n < 40_000; n++) {
              const kept = (all[n] ??= ${empty});
              for (let k = from; k < to; k++) kept[k] = k;
              if (n % 100 === 0) await new Promise(setImmediate);
            }
          ${PRINT_PEAK}`,
      });
      const exe = `${directory}/main`;
      await build(exe + ".mjs", exe, MODES.parts);
      expect(await peakOf(exe, "226")).toBeLessThan(1.15 * (await peakOf(exe, "224")));
    },
    300_000,
  );

  test("false lengths do not make gunzip collect", async () => {
    using directory = tempDir("bun-static-space", {
      "main.mjs": `
          import { gunzipSync, gzipSync } from "node:zlib";
          const packed = gzipSync(Buffer.alloc(300_000), { level: 0 });
          packed.writeUInt32LE(Number(process.argv[2]), packed.length - 4);
          let errors = 0;
          for (let n = 0; n < 300; n++) await Promise.try(gunzipSync, packed).catch(() => errors++);
          console.log(errors);`,
    });
    const exe = `${directory}/main`;
    await build(exe + ".mjs", exe, MODES.parts);
    async function collections(length: string) {
      const { stderr, ...rest } = await run([exe, length], { BUN_STATIC_STATS: "1" });
      expect(rest).toEqual({ stdout: "300\n", exitCode: 0 });
      return Number(/collections: (\d+)/.exec(stderr)![1]);
    }
    expect(await collections("250e6")).toBeLessThan((await collections("1")) + 50);
  }, 300_000);

  test.skipIf(isASAN)(
    "a few thin arrays are as fast as full ones",
    async () => {
      using directory = tempDir("bun-static-space", {
        "main.mjs": `
          function time(step) {
            const list = [];
            for (let n = 0; n < 400_000; n += step) list[n] = process.argv.length;
            let least = Infinity;
            for (let round = 0; round < 100; round++) {
              const start = performance.now();
              if (list.indexOf(-round) >= 0) throw new Error("found");
              least = Math.min(least, performance.now() - start);
            }
            return least;
          }
          console.log(time(20) / time(1));`,
      });
      const exe = `${directory}/main`;
      await build(exe + ".mjs", exe, MODES.parts);
      expect(parseFloat((await run([exe])).stdout)).toBeLessThan(5);
    },
    300_000,
  );
});
