// Reflection, proxies, dictionaries and collections: each operation with each sort of operand, once before and once after it is cached.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FUNCTIONS, RUNTIME } from "../src/runtime";
import { build, run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

async function linesOf(command: string[], env = {}) {
  const { out, errors, code } = await run(command, env, 600);
  expect({ errors, code }).toEqual({ errors: "", code: 0 });
  return out.split("\n");
}

// Optimized code of the engine sorts a short array with other comparisons.
const UNOPTIMIZED = { BUN_JSC_useDFGJIT: "0" };

describe.concurrent.skipIf(!hasTier).each(["reflection", "proxies", "collections", "symbols"])("%s", name => {
  const source = join(import.meta.dir, "objects", `${name}.mjs`);
  test("behave as in Bun", async () => {
    using directory = scratch();
    const exe = directory.file("exe");
    expect(await build(source, exe, [])).toBe("");
    expect(await linesOf([exe])).toEqual(await linesOf([process.execPath, source], UNOPTIMIZED));
  }, 900_000);

  test("behave as in Bun with a profile, checks and frequent collections", async () => {
    using directory = scratch();
    const [exe, profile] = ["exe", "profile"].map(directory.file);
    const expected = await linesOf([process.execPath, source], UNOPTIMIZED);
    for (const step of ["--record", "--profile"]) {
      expect(await build(source, exe, ["--check", step, profile])).toBe("");
      expect(await linesOf([exe], { BUN_STATIC_STRESS: "500" })).toEqual(expected);
    }
  }, 900_000);
});

test.concurrent.skipIf(!hasTier)(
  "the usual cases do without the prelude",
  async () => {
    using directory = scratch();
    const [exe, profile] = ["exe", "profile"].map(directory.file);
    expect(await build(join(import.meta.dir, "objects/quick.mjs"), exe, ["--record", profile])).toBe("");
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
  "a symbol in a variable gets a site",
  async () => {
    using directory = scratch();
    const [exe, kept] = ["exe", "kept"].map(directory.file);
    expect(await build(join(import.meta.dir, "objects/symbols.mjs"), exe, ["--keep", kept])).toBe("");
    const parts = readdirSync(kept).filter(name => /^part.*\.ir$/.test(name));
    const code = parts.map(name => readFileSync(join(kept, name), "utf8")).join("");
    for (const stub of ["part_get_by_symbol", "part_set_by_symbol"])
      expect(new RegExp(`(Invoke|Call) i\\w? ${FUNCTIONS.get(stub)!.index + 1} `).test(code)).toBe(true);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier)(
  "deleted keys are not passed over and over",
  async () => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(
      source,
      `const rest = ({ [process.argv0]: first, ...others }) => others;
      for (const use of [o => Object.assign({}, o), o => ({ ...o }), rest, Object.getOwnPropertySymbols]) {
        const o = {};
        for (let n = 0; n < 1e6; n++) o["k" + n] = n;
        for (let n = 1; n < 1e6; n++) delete o["k" + n];
        const start = process.cpuUsage();
        for (let n = 0; n < 2e4; n++) use(o);
        console.log(process.cpuUsage(start).user < 2e6);
      }`,
    );
    expect(await build(source, exe, [])).toBe("");
    expect(await linesOf([exe])).toEqual(["true", "true", "true", "true", ""]);
  },
  900_000,
);

test.concurrent.skipIf(!hasTier).each([
  ["closed", "parts", "x"],
  ["open", "parts,closed", "x"],
  ["dynamic", "parts,closed", "(process.argv[9] ? Bun[process.argv[9]](x) : x)"],
])(
  "maps and sets with inference behave as in Bun, %s",
  async (_, without, leaked) => {
    using directory = scratch();
    const [source, exe] = ["chains.mjs", "exe"].map(directory.file);
    const text = readFileSync(join(import.meta.dir, "objects/chains.mjs"), "utf8");
    writeFileSync(source, text.replace("x => x;", `x => ${leaked};`));
    expect(await build(source, exe, ["--without", without, "--check"])).toBe("");
    expect(await linesOf([exe], { BUN_STATIC_STRESS: "5000" })).toEqual(await linesOf([process.execPath, source]));
  },
  900_000,
);
