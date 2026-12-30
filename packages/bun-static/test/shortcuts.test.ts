// The operators and built-ins that code in parts has quick ways for, each with the operands that it has to leave to the prelude.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chunksOf, useChunks } from "../src/parts/chunks";
import { scan } from "../src/parts/scan";
import { FUNCTIONS, RUNTIME, SHORTCUTS } from "../src/runtime";
import { build, run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const ZONES = ["UTC", "America/New_York", "Australia/Lord_Howe", "Pacific/Apia", "Asia/Kathmandu"];
const sourceOf = (name: string) => join(import.meta.dir, "shortcuts", `${name}.mjs`);
async function linesOf(command: string[], env = {}) {
  // With TZ, dates.mjs changes built-ins. With TZDIR, the shortcuts leave most zones to the prelude.
  const { out, errors, code } = await run(command, { TZ: undefined, TZDIR: undefined, ...env }, 600);
  expect({ errors, code }).toEqual({ errors: "", code: 0 });
  return out.split("\n");
}

const NAMES = ["bigints", "dates", "formats", "library", "made", "matches", "patterns", "strings", "sums", "views"];
describe.concurrent.skipIf(!hasTier).each(NAMES)("%s", name => {
  const source = sourceOf(name);
  test("behave as in Bun", async () => {
    using directory = scratch();
    const exe = directory.file("exe");
    expect(await build(source, exe, [])).toBe("");
    for (const TZ of name === "dates" || name === "formats" ? ZONES : ["UTC"])
      expect(await linesOf([exe], { TZ })).toEqual(await linesOf([process.execPath, source], { TZ }));
  }, 900_000);

  test.each(["--check", "--sealed"])(
    "behave as in Bun with a profile and %s",
    async flag => {
      using directory = scratch();
      const [exe, profile] = ["exe", "profile"].map(directory.file);
      const expected = await linesOf([process.execPath, source]);
      for (const step of ["--record", "--profile"]) {
        expect(await build(source, exe, [flag, step, profile])).toBe("");
        expect(await linesOf([exe], { BUN_STATIC_STRESS: "500" })).toEqual(expected);
      }
    },
    900_000,
  );
});

test.concurrent.skipIf(!hasTier).each([
  ["a pattern does not call what the program has replaced", "changed"],
  ["a typed array goes by what the program has replaced", "changed-views"],
  ["a sorted copy of numbers is as in Bun", "sorted"],
])(
  "%s",
  async (_, name) => {
    using directory = scratch();
    const [source, exe] = [sourceOf(name), directory.file("exe")];
    expect(await build(source, exe, [])).toBe("");
    expect(await linesOf([exe])).toEqual(await linesOf([process.execPath, source]));
  },
  900_000,
);

test.concurrent.skipIf(!hasTier).each(["list.toSorted", "new Float64Array(list).sort", "[...list, -0].sort"])(
  "%s is about as fast as sort with plain numbers",
  async method => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(
      source,
      `const list = Array.from({ length: 20_000 }, Math.random);
      const ways = [() => ${method}((a, b) => a - b), () => list.slice().sort((a, b) => a - b)];
      const least = [Infinity, Infinity];
      for (let n = 0; n < 200; n++) {
        const start = performance.now();
        list[n] = ways[n % 2]()[n + 1];
        least[n % 2] = Math.min(least[n % 2], performance.now() - start);
      }
      console.log(least[0] / least[1]);`,
    );
    expect(await build(source, exe, [])).toBe("");
    // With a call for each comparison, it takes about ten times as long.
    expect(Number((await linesOf([exe]))[0])).toBeLessThan(3);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "a sum is one concatenation",
  async () => {
    using directory = scratch();
    const [source, exe, kept] = ["main.mjs", "exe", "kept"].map(directory.file);
    await Bun.write(
      source,
      `const word = process.argv[2];
    console.log("<" + word + ">");`,
    );
    expect(await build(source, exe, ["--keep", kept])).toBe("");
    const parts = readdirSync(kept).filter(name => /^part.*\.ir$/.test(name));
    const code = parts.map(name => readFileSync(join(kept, name), "utf8")).join("");
    expect(code).toMatch(new RegExp(`(Invoke|Call) i\\w? ${FUNCTIONS.get("part_sum3")!.index + 1} `));
    expect(await linesOf([exe, "two"])).toEqual(["<two>", ""]);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "sums share their long operands",
  async () => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(
      source,
      `const [a, b] = process.argv.slice(2), kept = [], before = process.memoryUsage.rss();
    for (let n = 0; n < 5000; n++) kept.push(a + "-" + b, a + "-" + b + n, "<" + a + "-" + b + ">");
    console.log(process.memoryUsage.rss() - before < 50e6, kept.length);`,
    );
    expect(await build(source, exe, [])).toBe("");
    expect(await linesOf([exe, ...["a", "b"].map(x => Buffer.alloc(30000, x).toString())])).toEqual(["true 15000", ""]);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "the shortcuts do without the prelude",
  async () => {
    using directory = scratch();
    const [exe, profile] = ["exe", "profile"].map(directory.file);
    expect(await build(sourceOf("quick"), exe, ["--record", profile])).toBe("");
    async function marksAfter(word: string) {
      await linesOf([exe, word]);
      const words = new Uint32Array(await Bun.file(profile).arrayBuffer());
      // The lane of this run is the last one. The fourth word has its size.
      return words
        .subarray(-words[3] / 4)
        .slice(0, RUNTIME.MARKS)
        .filter(Boolean).length;
    }
    const idle = await marksAfter("idle");
    expect(await marksAfter("quick")).toBe(idle);
    expect(await marksAfter("slow")).toBeGreaterThan(idle);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "a list of arguments outlives what a bound function allocates",
  async () => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(
      source,
      `import EventEmitter from "node:events";
      const [seen, litter] = [new Set(), []];
      const emitter = new EventEmitter().on("x", ((...all) => seen.add(all.join())).bind(null, 0));
      for (let n = process.argv.length; n < 20_000; n++) {
        emitter.emit("x", 1, 2, 3, 4, 5, 6);
        litter[n % 64] = new Array(n % 29).fill(0.5);
      }
      console.log(...seen);`,
    );
    const cli = [process.execPath, join(import.meta.dir, "../cli.ts")];
    await linesOf([...cli, source, "-o", exe, "--without", "inference"], { BUN_STATIC_INSPECT: "1" });
    expect(await linesOf([exe], { BUN_STATIC_INSPECT: "7x3" })).toEqual(["0,1,2,3,4,5,6", ""]);
  },
  900_000,
);

test("no shortcut has the name of another function, which the emitter would call instead", () => {
  expect([...SHORTCUTS.values()].filter(name => FUNCTIONS.has(name))).toEqual([]);
});

test("patterns are guessed from constants", () => {
  const source = readFileSync(sourceOf("patterns"), "utf8");
  useChunks(chunksOf(source, [0]));
  const expected = Array.from(source.matchAll(/\/\/ guess: (.*)/g), match => match[1]);
  expect(scan(source, 0, source.length, [])!.patterns).toEqual(expected);
});

test.skipIf(!hasTier)(
  "more patterns are compiled if a profile has seen them at work",
  async () => {
    const { compilePattern, lowerMatchers } = await import("../src/parts/matchers");
    const codes = Array.from({ length: 60 }, (_, n) => compilePattern(`/${n}${"[ab]c".repeat(300)}`).code!);
    const count = (isBusy: boolean, isProfiled: boolean) =>
      lowerMatchers(codes, false, Array(codes.length).fill(isBusy), false, isProfiled).chosen.length;
    expect(count(true, true)).toBe(codes.length);
    expect(Math.max(count(true, false), count(false, true))).toBeLessThan(codes.length);
  },
  120_000,
);
