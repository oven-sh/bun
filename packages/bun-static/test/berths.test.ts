// See static_tier/berths.h.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { isASAN } from "../../../test/harness";
import { run, scratch } from "./fuzzers/parts/batch";
import { hasTier } from "./tier";

const PARTS = ["--without", "inference"];
const FLAGS = [...PARTS, "--with", "berths"];

async function build(source: string, exe: string, flags: string[], env = {}) {
  const command = [process.execPath, join(import.meta.dir, "../cli.ts"), source, "-o", exe, ...flags];
  expect(await run(command, env, 600)).toMatchObject({ code: 0 });
}

// Several series at once, which grow, shrink and jump. A new buffer has to be zeroed, and no cell may lose its contents.
const RANDOM = `
  let state = +process.argv[2], sum = 0;
  const below = n => (state = (state * 48271) % 2147483647) % n, unit = +process.argv[3];
  const sizes = [3, 4, 7, 7, 12, 20, 30, 45].map(n => n * unit), slots = [], small = [];
  const makers = [
    bytes => bytes,
    bytes => bytes.slice(1),
    bytes => new Uint8Array(bytes.buffer.transfer(bytes.length - below(9000))),
    bytes => Buffer.from(bytes.buffer).latin1Slice(),
    bytes => Buffer.from(bytes.buffer).latin1Slice() + String.fromCharCode(bytes[0]),
    bytes => Buffer.from(String.fromCharCode(bytes[0]).repeat(bytes.length).toWellFormed()),
  ];
  function check(cell, code) {
    const bytes = typeof cell === "string" ? Buffer.from(cell, "latin1") : cell;
    for (let at = bytes.length - 1; at >= 0; at -= 1021) if (bytes[at] !== code) throw new Error(at + " of " + bytes.length);
    sum += bytes.length;
  }
  for (let n = 0, count = 1; n < 1500; n++) {
    if (n % 100 === 0) count = 1 + below(8) * below(2);
    const series = (below(count) + (n >> 7)) % 8, slot = 3 * series + below(3), code = 1 + below(127);
    sizes[series] = below(200) ? sizes[series] + below(unit >> 4) - (unit >> 6) : (3 + below(40)) * unit;
    const bytes = new Uint8Array(sizes[series]);
    if (check(bytes, 0), slots[slot]) check(...slots[slot]);
    slots[slot] = [makers[below(2) * below(6)](bytes.fill(code)), code];
    for (let k = below(2) * below(unit >> 5); k--; ) small[below(500)] = { n, list: [n] };
    if (!below(9)) await new Promise(setImmediate);
    if (!below(300)) Bun.gc(true);
  }
  console.log(sum, small.every(o => o.n === o.list[0]));`;

// Two frames take turns, and each is a little longer than the last. Some small cells stay in between.
const FRAMES = `
  const frames = [], recent = [], log = [];
  for (let n = 0; n < 1000; n++) {
    frames[n % 2] = new Uint8Array(1e6 + 3000 * n + process.argv.length).fill(1);
    for (let k = 0; k < 5000; k++) recent[k % 200] = { k, list: [k, n] };
    for (let k = 0; k < 12; k++) log.push(recent[16 * k]);
    await new Promise(setImmediate);
  }
  const status = require("node:fs").readFileSync("/proc/self/status", "latin1"), sizeOf = name => parseInt(status.split(name + ":")[1]);
  console.log((sizeOf("VmHWM") - sizeOf("RssFile") - sizeOf("RssShmem")) / 1024, log.length);`;

const AFTERWARDS = `
  frames.fill(null);
  for (let n = 0; n < 5000; n++) frames[0] = new Uint8Array(3e5).fill(1), await new Promise(setImmediate);
  console.log(process.memoryUsage().arrayBuffers);`;

describe.concurrent.skipIf(!hasTier)("buffers and texts that are replaced again and again", () => {
  test.each([[[]], [["--sealed"]]])(
    "keep their contents %j",
    async flags => {
      using directory = scratch();
      const [source, exe] = ["main.mjs", "exe"].map(directory.file);
      await Bun.write(source, RANDOM);
      await build(source, exe, [...FLAGS, "--check", ...flags]);
      for (const [seed, unit, env] of [
        [1, 70000, {}],
        [2, 100000, { BUN_STATIC_FENCES: "1" }],
        [3, 4000, { BUN_STATIC_STRESS: "2" }],
        [4, 20000, { BUN_STATIC_STRESS: "3" }],
      ] as const) {
        const expected = await run([process.execPath, source, `${seed}`, `${unit}`], {}, 600);
        expect(expected).toMatchObject({ code: 0 });
        expect(await run([exe, `${seed}`, `${unit}`], env, 600)).toEqual(expected);
      }
    },
    600_000,
  );

  test("satisfy the inspector", async () => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(source, FRAMES + AFTERWARDS);
    await build(source, exe, FLAGS, { BUN_STATIC_INSPECT: "1" });
    for (const seed of [1, 2, 3])
      expect(await run([exe], { BUN_STATIC_INSPECT: seed + "x3" }, 600)).toMatchObject({ code: 0 });
  }, 600_000);

  test("leave no pages taken once they have stopped", async () => {
    using directory = scratch();
    const [source, exe] = ["main.mjs", "exe"].map(directory.file);
    await Bun.write(source, FRAMES + AFTERWARDS);
    await build(source, exe, FLAGS);
    // The last two frames may have got old.
    expect(parseInt((await run([exe], {}, 600)).out.split("\n")[1])).toBeLessThan(11e6);
  }, 600_000);

  test.skipIf(isASAN)(
    "take the pages of those that have died",
    async () => {
      using directory = scratch();
      const source = directory.file("main.mjs");
      await Bun.write(source, FRAMES);
      const [peak, otherwise] = await Promise.all(
        [FLAGS, PARTS].map(async (flags, n) => {
          const exe = directory.file("exe" + n);
          await build(source, exe, flags);
          const peaks: number[] = [];
          // Each peak varies by several megabytes from run to run.
          while (peaks.length < 41) peaks.push(parseFloat((await run([exe], {}, 600)).out));
          return peaks.sort((a, b) => a - b)[20];
        }),
      );
      expect(peak).toBeLessThan(otherwise - 2);
    },
    600_000,
  );
});
