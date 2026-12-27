// See static_tier/returns.h.

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const MODES = {
  closed: ["--without", "parts"],
  open: ["--without", "closed"],
  parts: ["--without", "inference"],
  sealed: ["--without", "inference", "--sealed"],
};
/** Each flattens the rope, and allocates nothing else. */
const READS = [
  "s === other",
  "s < other",
  "other.includes(s)",
  "s.startsWith(other)",
  "s.endsWith(other)",
  "set.has(s)",
  "list.indexOf(s)",
  "s.trim().length",
  "Number(s) || 1",
  "parseFloat(s)",
  "bytes.write(s)",
];
const loopOver = (read: string) => `
  for (let n = 0; n < 250; n++) all[n] = 1000 + n + ".5" + long + (1000 + n);
  for (let n = 0; n < 250; n++) {
    const s = all[n];
    all[n] = "";
    sum += +(${read});
  }
  console.log(sum);`;
const PROGRAM = `import { readFileSync } from "node:fs";
  const long = "abcdefgh".repeat(250000 + Math.min(process.argv.length, 0)), other = ("0000.5" + long + "000A").toLowerCase();
  const [list, bytes, all] = [[other, "a"], Buffer.alloc(100), [""]];
  const set = new Set(Array.from({ length: 50 }, (_, n) => "key" + n));
  let sum = 0;
  ${READS.map(loopOver).join("")}
  console.error(/VmHWM:(.*) kB/.exec(readFileSync("/proc/self/status", "utf8"))[1]);`;

describe.skipIf(!hasTier || isASAN)("a loop that only reads ropes collects them", () => {
  test.concurrent.each(Object.entries(MODES))("%s", async (_, flags) => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(source, PROGRAM);
    const build = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags];
    expect(await run(build, {}, 600)).toMatchObject({ code: 0 });
    const [expected, found] = await Promise.all([run([process.execPath, source], {}, 600), run([exe], {}, 600)]);
    expect(found).toMatchObject({ out: expected.out, code: 0 });
    expect(parseInt(found.errors) / 1024).toBeLessThan(200);
  });
});

describe.skipIf(!hasTier)("an operation may throw while it has a detour", () => {
  const FAILING = ["BigInt(s)", "JSON.parse(s)", "decodeURIComponent(s)", "(frozen[s] = 1)", "refusing[s]"];
  test.concurrent.each(Object.entries(MODES))("%s", async (mode, flags) => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    const uses = mode === "closed" ? ["decodeURIComponent(s)"] : FAILING;
    const objects = "const frozen = Object.freeze({}), refusing = new Proxy({}, { get() { throw 1; } });";
    await Bun.write(
      source,
      `${mode === "closed" ? "" : objects}
      let caught = 0, last;
      for (let n = Math.min(process.argv.length, 0); n < 300; n++) {
        const s = n + "%";
        ${uses.map(use => `try { last = ${use}; } catch { caught++; }`).join("")}
      }
      console.log(last ?? caught);`,
    );
    const build = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, "--check", ...flags];
    expect(await run(build, {}, 600)).toMatchObject({ code: 0 });
    for (const BUN_STATIC_STRESS of "1234")
      expect(await run([exe], { BUN_STATIC_STRESS }, 600)).toMatchObject({ out: 300 * uses.length + "\n", code: 0 });
  });
});

test("the runtime reads no return address that may be a detour", () => {
  const folder = join(import.meta.dir, "../../../src/jsc/bindings/static_tier");
  const reads = (name: string) => readFileSync(join(folder, name), "utf8").includes("__builtin_return_address");
  expect(readdirSync(folder).filter(name => name.endsWith(".h") && reads(name))).toEqual(["returns.h"]);
});
