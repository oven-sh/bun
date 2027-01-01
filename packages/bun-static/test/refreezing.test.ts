// See static_tier/thawed.h. ropes.test.ts has all kinds of reads.

import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({
    cmd: isASAN ? ["setarch", "-R", ...cmd] : cmd,
    cwd: String(cwd),
    stderr: "pipe",
    env: { ...bunEnv, ...env },
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return stdout;
}
const build = (cwd: string, ...flags: string[]) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "--without", "inference", ...flags]);

const HISTORY = String.raw`const pause = () => new Promise(setImmediate);
const size = () => (Bun.gc(true), process.memoryUsage().heapUsed / 1e6);
async function work() {
  for (const end = performance.now() + 1500; performance.now() < end; await pause()) globalThis.last = Array.from({ length: 999 }, (_, k) => [k]);
}
// This pays for the compression.
await work();
const empty = size();
const make = (length, word) => Array.from({ length }, (_, n) => Buffer.from((word + n + (n % 4 ? " of some text\n" : " →\n")).repeat(1200)).toString());
const texts = make(400, "line ");
// More text brings about another move.
for (let n = 0; n < 40 && process.argv[2] && size() - empty > 1; n++) (globalThis.more = make(50, "more " + n)), await work(), (globalThis.more = null);
const sizes = [size() - empty];
let count = 0;
const share = +process.argv[2], slices = (globalThis.slices = []);
// All in one job.
for (let pass = 0; pass < 8; pass++) {
  for (const text of texts) (count += text.split(/\n/).length), slices.push(text.slice(pass, pass + share * text.length));
  sizes.push(size() - empty);
}
console.log(JSON.stringify({ sizes, result: count + ":" + Bun.hash(texts.join()) }));`;

test.concurrent.skipIf(!hasTier)(
  "strings are compressed again after a read, unless they are read often",
  async () => {
    using cwd = tempDir("bun-static-refreezing", { "main.mjs": HISTORY });
    const { result } = JSON.parse(await run(cwd, [bunExe(), "main.mjs"]));
    async function states(name: string, ...flags: string[]) {
      await build(cwd, "--sealed", "-o", name, ...flags);
      const found = JSON.parse(await run(cwd, ["./" + name, "0"]));
      expect(found.result).toBe(result);
      return found.sizes.map((size: number) => (size < 2 ? "cold" : size > 7 ? "flat" : size)).join(" ");
    }
    expect(await Promise.all([states("usual"), states("main", "--with", "refreezing")])).toEqual([
      "cold flat flat flat flat flat flat flat flat",
      "cold cold cold cold cold cold flat flat flat",
    ]);
    // Each pass keeps a slice of each text. Only short ones are worth copies.
    const [short, ...long] = await Promise.all(
      ["0.01", "0.2", "0.6"].map(async share => JSON.parse(await run(cwd, ["./main", share])).sizes),
    );
    expect(short[3]).toBeLessThan(3);
    expect(Math.max(...long.flat())).toBeLessThan(15);
  },
  600_000,
);

// Each of these may collect while it has a string, its characters or a slice of it.
const READERS = String.raw`import { readFile, writeFile } from "node:fs/promises";
let seed = +process.argv[2], sum = 0;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const fresh = () => Array.from({ length: 40 + below(below(9) ? 200 : 2000) }, () => "line " + below(30)).join(below(3) ? "\n" : "€\n");
const texts = Array.from({ length: 24 }, fresh), kept = texts.map(() => "");
const any = () => texts[below(texts.length)];
const churn = x => (below(40) ? (globalThis.last = [x, {}]) : Bun.gc(!below(2)), x);
function* steps(s) { for (let n = 0; n < s.length; n += 97) yield s.charCodeAt(n); }
const readers = [
  () => any().replace(/e 1(\d)/g, (_, digit) => churn(digit)),
  () => any().replaceAll("e 2", churn),
  () => any().split("\n").map(churn).join(),
  () => any().slice(below(99)),
  () => any() + "more",
  () => any() + any(),
  () => [any(), any(), any()].join(churn("-")),
  () => [any(), any(), any()].sort()[1],
  () => [any(), any(), any()].sort((a, b) => churn(a < b ? -1 : +(a > b)))[0],
  () => (/e 7/.test(any()), Bun.gc(true), RegExp.leftContext + RegExp.rightContext),
  () => (churn(), RegExp.input),
  () => /1([^]*)2/.exec(any())?.[1] ?? "",
  () => [...any().matchAll(/2\d/g).map(churn)].join(),
  () => [...steps(any()).map(churn)].join(),
  () => { let hash = 0; for (let s = any(), n = 0; n < s.length; n++) hash = (hash * 31 + s.charCodeAt(n % 99 ? n : churn(n))) | 0; return "" + hash; },
  () => { let count = 0; for (const c of any()) if (c === "7") count += churn(1); return "" + count; },
  () => Object.keys(churn({ [any()]: churn(1), [any()]: churn(2) })).join(),
  () => Object.entries(JSON.parse(JSON.stringify({ [any()]: [any(), {}], [any()]: { [any()]: 1 } }))).join(),
  () => JSON.stringify([any(), { toJSON: () => churn(any().toUpperCase()) }, any()]),
  () => "" + new Set(texts).has(churn(any().toLowerCase())),
  () => Buffer.from(any()).toString("latin1"),
  async () => { const written = writeFile("file", any()); return Bun.gc(true), await written, readFile("file", "utf8"); },
];
const see = s => (sum = Bun.hash.crc32(s, sum));
for (let n = 0; n < 1500; n++) {
  const made = readers[below(readers.length)](), at = below(kept.length);
  see(kept[at]), (kept[at] = typeof made === "string" ? made : await made);
  if (!below(3)) texts[below(texts.length)] = fresh();
  if (!below(6)) await new Promise(setImmediate);
}
console.log([...texts, ...kept].map(see).at(-1));`;

test.concurrent.skipIf(!hasTier).each([[[]], [["--sealed"]]])(
  "whatever reads a string keeps its characters %j",
  async flags => {
    using cwd = tempDir("bun-static-refreezing", { "main.mjs": READERS });
    for (const more of flags.length ? ["--record", "--profile"].map(flag => [flag, "profile"]) : [[]]) {
      await build(cwd, "-o", "main", "--with", "refreezing", "--check", ...flags, ...more);
      for (const [n, env] of [
        { BUN_STATIC_STRESS: "2x100" },
        { BUN_STATIC_STRESS: "3x100" },
        { BUN_STATIC_INSPECT: "5" },
      ].entries())
        expect(await run(cwd, ["./main", `${n + 1}`], env)).toBe(await run(cwd, [bunExe(), "main.mjs", `${n + 1}`]));
    }
  },
  600_000,
);
