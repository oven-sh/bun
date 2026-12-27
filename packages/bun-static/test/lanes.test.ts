import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier, targetsASAN } from "./tier";

const hasLanes = hasTier && /^flags.* avx2 .*bmi2/m.test(readFileSync("/proc/cpuinfo", "utf8"));
// The best kind of lanes, those for AVX2, and none.
const IMPLEMENTATIONS = hasLanes ? [undefined, "haswell", "westmere"] : [undefined];

const each = (length: number, text: (n: number) => string, between = ", ") =>
  Array.from({ length }, (_, n) => text(n)).join(between);
const cases = (length: number, text: (n: number) => string) =>
  `switch (at) { ${each(length, n => `case ${n}: return ${text(n)};`, " ")} }`;
const fields = (length: number) =>
  `get(o, at) { ${cases(length, n => `o.f${n}`)} }, set(o, at, v) { ${cases(length, n => `o.f${n} = v`)} }`;
// Around the multiples of what is read at once.
const fixedKinds = [1, 2, 3, 4, 5, 7, 8, 9, 13, 17, 33, 41].map(
  length => `
  { length: ${length}, make: () => ({ ${each(length, n => `f${n}: leaf()`)} }), ${fields(length)} },
  { length: ${length}, leaf: box, make: () => ({ weight: random(99) / 7, ${each(length, n => `f${n}: box()`)} }), ${fields(length)} },
  { length: ${length}, leaf: box, Class: class { constructor() { ${each(length, n => `this.f${n} = ${n % 3 ? "box" : "leaf"}()`)}; } }, make() { return new this.Class(); }, ${fields(length)} },
  { length: ${length}, make() { const ${each(length, n => `c${n} = leaf()`)}; return at => { ${cases(length, n => `c${n}`)} }; }, get: (f, at) => f(at), set() {} },
  { length: ${length}, make() { let ${each(length, n => `c${n} = leaf()`)}; return (at, v) => { ${cases(length, n => `v ? (c${n} = v) : c${n}`)} }; }, get: (f, at) => f(at), set: (f, at, v) => f(at, v) },`,
);

// Each leaf has a single holder. If a collection misses one, another takes its place, and the sum is off.
const PROGRAM = `let seed = process.argv.length, ids = 0;
const random = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % limit;
const box = () => ({ id: ids++, next: null });
const text = length => (ids++).toString(36).padEnd(length, "-").toUpperCase();
const longest = +(process.env.LONGEST ?? 40);
function leaf() {
  switch (random(12)) {
    case 0: return text(8 + random(longest));
    case 1: return text(300).slice(1, 200);
    case 2: return text(300) + text(280);
    case 3: return random(1e6) / 7;
    case 4: return BigInt(ids++) << 70n;
    case 5: return new Int32Array(1 + random(30)).fill(ids++);
    default: return box();
  }
}
// A collection gives it its own characters.
const excerpt = () => text(4000).slice(0, 700);
function hash(v) {
  if (typeof v === "object") return v.id ?? v.at(-1);
  if (typeof v !== "string") return typeof v === "bigint" ? Number(v >> 70n) : v | 0;
  let sum = v.length;
  for (let n = 0; n < 5; n++) sum = (sum * 31 + v.charCodeAt(n) + (v.charCodeAt(300 + n) | 0)) | 0;
  return sum;
}

const names = Array.from({ length: 200 }, (_, n) => "f" + n);
const list = length => Array.from({ length }, leaf);
function named(o, length) {
  for (let n = 0; n < length; n++) o[names[n]] = leaf();
  return o;
}
const byName = { get: (o, at) => o[names[at]], set: (o, at, v) => (o[names[at]] = v) };
const byIndex = { get: (o, at) => o[at], set: (o, at, v) => (o[at] = v) };
const byKey = { get: (o, at) => o.table.get(o.keys[at]), set: (o, at, v) => o.table.set(o.keys[at], v) };
const keyed = Table => length => {
  const keys = Array.from({ length }, box);
  return { keys, table: new Table(keys.map(key => [key, leaf()])) };
};
function* waiting(v) {
  for (;;) v = (yield v) ?? v;
}
const kinds = [${fixedKinds.join("")}
  ...[6, 20, 80, 1500].map(most => ({ most, make: list, ...byIndex })),
  ...[6, 200].flatMap(most => [() => ({}), () => list(2), () => () => most, () => new Uint8Array(3)].map(empty => ({ most, make: length => named(empty(), length), ...byName }))),
  ...[() => ({}), () => [], () => () => ids].map(empty => ({ most: 3, make: length => Object.setPrototypeOf(empty(), named({}, length)), ...byName })),
  { length: 3, make: () => [leaf(), leaf(), leaf()], ...byIndex },
  { most: 30, make(length) { const a = list(length + 40); while (a.length > length) a.shift(); return a; }, ...byIndex },
  { most: 3, leaf: excerpt, make: length => Array.from({ length }, excerpt), ...byIndex },
  { most: 40, make: keyed(Map), ...byKey },
  { most: 4, make: keyed(WeakMap), ...byKey },
  { most: 6, make: length => Object.fromEntries(Array.from({ length }, () => [Symbol(text(12)), 0])), get: (o, at) => Object.getOwnPropertySymbols(o)[at].description, set() {} },
  { most: 40, make: length => Object.fromEntries(Array.from({ length }, () => ["-" + text(12), 0])), get: (o, at) => Object.keys(o)[at], set() {} },
];
function hold(kind) {
  const length = kind.length ?? 1 + random(1 + random(kind.most));
  return { kind, length, holder: kind.make(length) };
}
const held = Array.from({ length: kinds.length * process.argv[2] }, (_, n) => hold(kinds[n % kinds.length]));
const recent = new Array(64).fill(null);

// Only a promise leads to what waits for it.
let seen = 0;
const see = v => (seen = (seen * 31 + hash(v)) | 0);
const handler = (v = leaf()) => () => see(v);
const reactions = [
  p => p.then(handler()),
  p => p.catch(handler()).then(handler()),
  p => p.then(handler(), handler()).then(see),
  p => p.finally(handler()),
  p => Promise.all([leaf(), p]).then(all => all.forEach(see)),
  p => Promise.race([p]).then(handler()),
  p => new Promise(resolve => resolve(p)).then(handler()),
  async (p, v = leaf()) => (await p, see(v)),
  async (p, settled = Promise.resolve(leaf())) => (await p.then(handler()), see(await settled)),
];
const promises = [];

for (let round = 0; round < 12; round++) {
  for (let n = 0; n < 5 * process.argv[2]; n++) {
    promises.push(Promise.withResolvers());
    reactions[random(reactions.length)](promises[random(promises.length)].promise);
  }
  await 0;
  for (let n = 0; n < 2 * held.length; n++) {
    const at = random(held.length), { kind, length, holder } = held[at];
    if (random(16)) kind.set(holder, random(length), (kind.leaf ?? leaf)());
    else held[at] = hold(kind);
    for (let k = 0; k < 4; k++) (recent[random(64)] = box()).next = [recent, list(random(12))];
  }
  if (round % 4 === 3) Bun.gc(true);
  let sum = 0;
  for (const { kind, length, holder } of held) for (let at = 0; at < length; at++) sum = (sum * 31 + hash(kind.get(holder, at))) | 0;
  console.log(sum);
}
for (const { resolve } of promises) resolve(leaf());
setTimeout(() => console.log(seen));`;

const AFTER_BURST = `const recent = new Array(64).fill(null);
function timeOfGarbage() {
  const start = process.cpuUsage();
  for (let n = 0; n < 1e7; n++) recent[n & 63] = { n, list: [n, n] };
  const { user, system } = process.cpuUsage(start);
  return user + system;
}
const medianTime = () => Array.from({ length: 11 }, timeOfGarbage).sort((a, b) => a - b)[5];
const before = medianTime();
// The last ones keep the top of the heap where it is.
const kept = Array.from({ length: 35_000 }, (_, b) => Array.from({ length: 1000 }, (_, a) => ({ a, b, c: null })));
kept.fill(null, 0, -3), Bun.gc(true), Bun.gc(true), medianTime();
console.log(medianTime() / before, kept.length);`;

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toMatchObject({ exitCode: 0 });
  return { stdout, usesLanes: /^objects in lanes: \d{5}/m.test(stderr) };
}
const COMPILE = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main"];
const IN_PARTS = ["--without", "inference"];
async function compare(cwd: string, size: number, { isOn = true, env = {} } = {}) {
  const { stdout } = await run(cwd, [bunExe(), "main.mjs", `${size}`], env);
  for (const implementation of IMPLEMENTATIONS) {
    // There would be no lanes in a heap that starts above 4 GB.
    const all = {
      ...env,
      BUN_STATIC_UPPER_SEED: "0",
      BUN_STATIC_STATS: "lanes",
      SIMDUTF_FORCE_IMPLEMENTATION: implementation,
    };
    const usesLanes = isOn && hasLanes && implementation !== "westmere";
    expect(await run(cwd, ["./main", `${size}`], all), implementation ?? "best").toEqual({ stdout, usesLanes });
  }
}

describe.concurrent.skipIf(!hasTier)("the collector keeps what all kinds and sizes of objects hold", () => {
  const directory = () => tempDir("bun-static-lanes", { "main.mjs": PROGRAM });

  test("by default", async () => {
    using cwd = directory();
    await run(cwd, [...COMPILE, ...IN_PARTS]);
    await compare(cwd, 60);
  }, 600_000);

  test("with packed objects", async () => {
    using cwd = directory();
    await run(cwd, [...COMPILE, ...IN_PARTS, "--sealed", "--record", "main.profile"]);
    await run(cwd, ["./main", "10"]);
    await run(cwd, [...COMPILE, ...IN_PARTS, "--sealed", "--profile", "main.profile"]);
    await compare(cwd, 60);
  }, 600_000);

  test("with --check", async () => {
    using cwd = directory();
    await run(cwd, [...COMPILE, ...IN_PARTS, "--check"]);
    await compare(cwd, 5);
  }, 600_000);

  test("under the inspector", async () => {
    using cwd = directory();
    const env = { BUN_STATIC_INSPECT: "1" };
    await run(cwd, [...COMPILE, ...IN_PARTS], env);
    await compare(cwd, 5, { env });
  }, 600_000);

  test("in spans", async () => {
    using cwd = directory();
    await run(cwd, [...COMPILE, ...IN_PARTS]);
    await compare(cwd, 30, { env: { LONGEST: "40000" } });
  }, 600_000);

  test("with bytes outside of the heap", async () => {
    using cwd = directory();
    await run(cwd, [...COMPILE, ...IN_PARTS], { BUN_STATIC_ACT_LARGE: "1" });
    await compare(cwd, 30);
  }, 600_000);

  // AddressSanitizer has its shadow there.
  test.skipIf(isASAN || targetsASAN)(
    "while the upper heap starts",
    async () => {
      using cwd = directory();
      await run(cwd, [...COMPILE, ...IN_PARTS], { BUN_STATIC_LOWER_HEAP: "12" });
      await compare(cwd, 120);
    },
    600_000,
  );

  test("with --without lanes", async () => {
    using cwd = directory();
    await run(cwd, [...COMPILE, "--without", "inference,lanes"]);
    await compare(cwd, 20, { isOn: false });
  }, 600_000);
});

test.skipIf(!hasLanes || isASAN || targetsASAN)(
  "the lanes skip the free pages that a burst has left",
  async () => {
    using cwd = tempDir("bun-static-lanes", { "main.mjs": AFTER_BURST });
    await run(cwd, [...COMPILE, ...IN_PARTS]);
    expect(parseFloat((await run(cwd, ["./main"], { BUN_STATIC_UPPER_SEED: "0" })).stdout)).toBeLessThan(1.9);
  },
  600_000,
);
