// A checker that finds nothing may be checking nothing. Each one gets a copy of the compiler with a planted mistake.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { plant, type Mistake } from "./plant";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");
const PACKAGE = join(import.meta.dir, "..");

async function run(env: object, ...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { text: stdout + stderr, exitCode };
}

const WRONG_TYPE: Mistake = ["models.txt", /(isWellFormed\(\).*r = )boolean/, "$1undefined | string"];
const LOST_FLOW: Mistake = ["models.txt", /(\n  slice\(.*r = new array); r\[\] = this\[\]/, "$1"];
const NO_BOUNDS: Mistake = ["emit.ts", /need\(.*\(length, affix.length\)\)\);/, ""];
const ANY_NAN: Mistake = ["emit.ts", /need\(this.#op\("Equal", line, line\)\), /, ""];
const ANY_VIEW: Mistake = ["emit.ts", /(?<=: \()need\(isIt\), /, "tags[k] === 30 || $&"];
const ANY_FLOAT: Mistake = ["emit.ts", /need\(this.#isNumber\(v\)\)(?=;\n +if \(tag === CLAMPED)/, "isInteger && $&"];
const ANY_INTEGER: Mistake = ["optimize.ts", /PLANTED = 0/, "PLANTED = 1"];
const LAST_BYTE: Mistake = ["binary.ts", /w.int\(size - 1\)/, "w.int(size - 2)"];
const ANY_SHAPE: Mistake = ["binary.ts", /need\(.*data_view_shape.*/, ""];
const WRONG_PLACE: Mistake = ["emit.ts", /(?<=, )PLACE.elements\)/g, "PLACE.bytes)"];
const ALL_DEAD: Mistake = ["optimize.ts", /PLANTED = 0/, "PLANTED = 2"];
const FAST_PATH: Mistake = ["emit.ts", /key.constant === "endsWith", need/, "false, need"];
const SLOW_PATH: Mistake = ["emit.ts", /("endsWith", need\), )shortly/, "$1() => this.#int(2)"];
const READS_TWICE: Mistake = [
  "emit.ts",
  /finish\(second\(\)/,
  'finish((this.#instr.op === "get" && second(), second())',
];
const SHARED_SLOT: Mistake = ["emit.ts", /site.maker === this.#instr.op && /, ""];
const FRAMES_ALL: Mistake = ["emit.ts", /if \(site.needsRegion\) return false;/, ""];
const UNCHECKED: Mistake = ["drops.ts", /!made.size/, "true"];
const LOST_STORE: Mistake = ["borrows.ts", /\n +this.#storeAll\(summary, call\);/, ""];
const WHOLE_TEXT: Mistake = ["borrows.ts", /if \(sort === TEXT\) return \[hold\];/, ""];
const UNPLANNED: Mistake = [
  "emit.ts",
  /this.#make\("array0"\)/,
  'this.#stub(this.#body.storage ? "owned_array0" : "array0")',
];
const OWN_OPERAND: Mistake = ["emit.ts", /this.#onHeap\(\(\) => this.#call\(i\)\)/, "this.#call(i)!"];
const EARLY_DROP: Mistake = ["plans.ts", /!live.has\(head\) && /, ""];
const LOST_RETURN: Mistake = ["plans.ts", /summary.returned.size \|\| /, ""];
const NEVER_CONVERTS: Mistake = ["borrows.ts", /if \(!CONVERSIONS.every.*/, ""];
const NEVER_SENDS: Mistake = [
  "borrows.ts",
  /if \(hold.exit \|\| \(hold.sort.name === "function" && !isDeep\)\)/,
  "if (hold.exit)",
];
const LOST_TEXT: Mistake = ["borrows.ts", /const made = this.sortMadeBy\(i\);/, "if (sort === TEXT) return; $&"];
const NEVER_RUNS: Mistake = ["borrows.ts", / && !body.facts.at\(i.index\).isReached/, ""];
const ALL_NUMBERS: Mistake = ["../image.ts", /\(N\|\[Niuf\]/, "([NRP]|[Niuf]"];

const TYPES = `${Array.from("abcdefgh", (f, n) => `function ${f.repeat(n + 1)}(s) { const x = s.isWellFormed(); globalThis.x = x; }\n${f.repeat(n + 1)}("" + process.pid);`).join("\n")}
console.log("right");`;
// It looks after each call, since a collection during one leaves its object to the collector.
const KEEPS = `let kept, isRight = true;
function f(n) { for (let k = 0, all = []; k < 2; k++) all.push({ n }), (kept = all.slice()[0]); }
for (let k = 0; k < 9; k++) f(process.pid), (isRight &&= kept.n === process.pid);
console.log(isRight ? "right" : "wrong");`;
const ends = (rounds: number) => `let count = 0;
function f(s) { if (s.endsWith(".js")) count++; }
for (let n = 0; n < ${rounds}; n++) f(process.pid + ".js");
console.log(count === ${rounds} ? "right" : "wrong");`;
const FLOATS = `const view = new Float64Array(8).fill(process.pid);
globalThis.x = process.pid;
function f(list, n) { list[0] = globalThis.x; globalThis.x = list[n & 7]; }
for (let n = 0; n < 5000; n++) f(view, n);
console.log(globalThis.x === process.pid ? "right" : "wrong");`;
const BYTES = `globalThis.f = (view, at, count) => { for (let n = 0; n < count; n++) view.setUint32(at, view.getUint32(at) + n * 2); };
const view = new DataView(new ArrayBuffer(8));
for (let n = 0; n < 5000; n++) f(view, 4, 3);
console.log(view.getUint32(4) === 30000 ? "right" : "wrong");`;
const TOTAL = `globalThis.f = (list, at, count) => { for (let n = 0; n < count; n++) list[at] = list[0] + n * 2; };
const list = [0, 0];
for (let n = 0; n < 5000; n++) f(list, 0, 3);
console.log(list[0] === 30000 ? "right" : "wrong");`;
const SUMS = `globalThis.f = (x, count) => { for (let n = 0; n < count; n++) x = (x + n) | 0; return x; };
for (let n = 0; n < 5000; n++) f(n, 4);
console.log(f(1.5, 0) + f(1, 3) === 5.5 ? "right" : "wrong");`;

describe.concurrent.skipIf(!hasTier)("a planted mistake", () => {
  test.each<[string, Mistake, string, object, string[], RegExp]>([
    ["doubts of a type", WRONG_TYPE, TYPES, { BUN_STATIC_DOUBT: "1" }, [], /refuted\ttype/],
    ["doubts of an owner", LOST_FLOW, KEEPS, { BUN_STATIC_DOUBT: "1" }, ["--without", "solver"], /refuted/],
    ["--check", LOST_FLOW, KEEPS, {}, ["--without", "solver", "--check"], /wrong|fatal|panic/],
    [
      "the test of operands",
      LOST_FLOW,
      KEEPS,
      { BUN_STATIC_DANGLING: "1" },
      ["--without", "solver", "--check"],
      /dropped object/,
    ],
    [
      "the search for dangling references",
      LOST_FLOW,
      KEEPS.replace("kept.n", "process.pid"),
      { BUN_STATIC_DANGLING: "1" },
      ["--without", "solver", "--check"],
      /still reachable/,
    ],
    ["the audit", NO_BOUNDS, ends(5000), { BUN_STATIC_AUDIT: "1" }, [], /has no proof of bounds/],
    ["the audit, in a NaN", ANY_NAN, FLOATS, { BUN_STATIC_AUDIT: "1" }, [], /has no proof of a number/],
    ["the audit, in a kind of array", ANY_VIEW, FLOATS, { BUN_STATIC_AUDIT: "1" }, [], /has no proof of a typed array/],
    ["the audit, in a stored float", ANY_FLOAT, FLOATS, { BUN_STATIC_AUDIT: "1" }, [], /has no proof of a number/],
    ["the audit, in the last byte", LAST_BYTE, BYTES, { BUN_STATIC_AUDIT: "1" }, [], /has no proof of/],
    ["the audit, in a DataView", ANY_SHAPE, BYTES, { BUN_STATIC_AUDIT: "1" }, [], /has no proof of a slot/],
    ["rechecks, in a place", WRONG_PLACE, TOTAL, { BUN_STATIC_RECHECK: "1" }, [], /refuted\tload/],
    ["rechecks, in a hunch", ANY_INTEGER, SUMS, { BUN_STATIC_RECHECK: "1" }, [], /refuted\trewrite/],
    ["rechecks, in a dead store", ALL_DEAD, SUMS, { BUN_STATIC_RECHECK: "1" }, [], /refuted\trewrite/],
    ["chaos, in a fast path", FAST_PATH, ends(9), { BUN_STATIC_CHAOS: "3" }, [], /wrong/],
    ["chaos, in a type", WRONG_TYPE, TYPES, { BUN_STATIC_CHAOS: "3" }, [], /proven to have type/],
    ["fickle checks", SLOW_PATH, ends(5000), { BUN_STATIC_FICKLE: "1" }, [], /wrong/],
  ])("is found by %s", async (_, mistake, program, env, flags, finding) => {
    using directory = tempDir("bun-static-checkers", { "main.mjs": program });
    const [exe, profile, sound] = [`${directory}/main`, `${directory}/profile`, join(PACKAGE, "cli.ts")];
    async function outcome(cli: string, env: object, ...flags: string[]) {
      const built = await run(env, bunExe(), cli, exe + ".mjs", "-o", exe, "--sealed", ...flags);
      return (built.exitCode ? built : await run({}, exe)).text;
    }
    expect(await outcome(sound, {}, "--record", profile)).toBe("right\n");
    expect(await outcome(sound, env, "--profile", profile, ...flags)).toBe("right\n");
    expect(await outcome(plant(`${directory}`, mistake), env, "--profile", profile, ...flags)).toMatch(finding);
  });

  test("is found by --check, in a barrier for an object of the image", async () => {
    using directory = tempDir("bun-static-checkers", {
      "main.mjs": `const holders = Array.from({ length: 64 }, () => ({ list: null, text: "" })), kept = [];
      function main(count) {
        for (const holder of holders) holder.list = [count];
        // A small heap only gets full collections.
        for (let n = 0; n < count; n++) kept.push([n]);
        for (let n = 0; n < count; n++) holders[n & 63].text = "n" + kept[n][0];
        console.log(holders.every(({ list, text }) => +text.slice(1) >= list[0] - 64) ? "right" : "wrong");
      }
      main(50_000 * process.argv.length);`,
    });
    const exe = `${directory}/main`;
    async function outcome(cli: string) {
      const built = await run({}, bunExe(), cli, exe + ".mjs", "-o", exe, "--strict", "--check");
      return (built.exitCode ? built : await run({}, exe)).text;
    }
    expect(await outcome(join(PACKAGE, "cli.ts"))).toBe("right\n");
    const mistake: Mistake = ["../emit.ts", /isFresh \|\| (?=!this.plan.isTraced)/, "$&!v.type.cls.length || "];
    expect(await outcome(plant(`${directory}`, mistake))).toContain("a store has no barrier");
  });

  test("is found by --check, in the outline of a reference to the image", async () => {
    using directory = tempDir("bun-static-checkers", {
      "main.mjs": `let counters = Array.from({ length: 4 }, (_, n) => ({ count: n + 1, text: "" }));
      const holders = [];
      setImmediate(() => {
        for (let n = 0; n < 4; n++) holders.push({ counter: counters[n], uses: 0 });
        holders.push(holders[process.argv.length & 3]);
        counters = null;
        setImmediate(() => {
          for (let n = 0; n < 50_000; n++) holders[n & 3].counter.text = "n" + holders[n % 5].uses++;
          console.log(holders.every(({ counter }) => counter.count++ > 0) ? "right" : "wrong");
        });
      });`,
    });
    const exe = `${directory}/main`;
    async function outcome(cli: string) {
      const built = await run({}, bunExe(), cli, exe + ".mjs", "-o", exe, "--strict", "--check");
      expect(built).toMatchObject({ exitCode: 0 });
      return (await run({}, exe)).text;
    }
    expect(await outcome(join(PACKAGE, "cli.ts"))).toBe("right\n");
    const mistake: Mistake = ["../emit.ts", /stepsTo\(T.hasRef\)/, "stepsTo(() => false)"];
    expect(await outcome(plant(`${directory}`, mistake))).toMatch(/wrong|fatal|panic/);
  });

  const FILLS =
    /this.#replace\(\s*(this.#op\("Add", this.#fixedPointer\("Slots", o, 12\), this.#op\("ZExt32", offset\)\)),[^;]*;/;
  test.each<[string, RegExp, string]>([
    ["nothing wrong", FILLS, "$&"],
    ["no room", /need\(this.#op\("Below", .*, room\)\);/, ""],
    ["no new shape", /this.#choose\("v", shape, reshape.*/, "reshape();"],
    ["no value", FILLS, ""],
    ["a value on one way only", FILLS, 'this.#choose("v", offset, () => { $& }, () => {});'],
    ["a read of the new slot", FILLS, "this.#load($1, 0); $&"],
    ["a collection before the new shape", FILLS, '$& this.#stub("array0");'],
    ["an old answer", /(need.*)\n( +const \[shape, offset\].*)/, '$2 this.#stub("set_at", o, site, value); $1'],
    ["the site of a getter", /#setBySite\(a, site/, "#setBySite(a, this.#site(key, undefined, true)"],
  ])("is audited in a store by a site, with %s", async (_, right, wrong) => {
    using directory = tempDir("bun-static-checkers", { "main.mjs": "globalThis.put = (o, v) => { o.key = v; };" });
    const [exe, cli] = [join(String(directory), "main"), plant(String(directory), ["emit.ts", right, wrong])];
    const built = await run(
      { BUN_STATIC_AUDIT: "1" },
      bunExe(),
      cli,
      exe + ".mjs",
      "-o",
      exe,
      "--without",
      "inference",
    );
    expect(built.text).toMatch(wrong === "$&" ? /compiled in parts/ : /has no proof of a (cache|slot in place)/);
  });

  // The first ones fail the check of the emitted code, and the others end in the prelude, which releases the region.
  test.each<[string, Mistake, string, RegExp?]>([
    [
      "a stub without a plan",
      UNPLANNED,
      "kept.push(LIST.filter(x => x > n % 3)); return LIST.map(x => x).join();",
      /has no proof/,
    ],
    ["an owned operand", OWN_OPERAND, "return [n, ...TABLE.keys()];", /is an operand/],
    ["one slot for many objects", SHARED_SLOT, "const all = wrap(); return all[0].x + all[1].x * n;", /after its drop/],
    [
      "an early drop",
      EARLY_DROP,
      "let p = [n]; for (const x of LIST) { const q = [x]; q.push(p[0]); p = q; } return p[1];",
      /after its drop/,
    ],
    [
      "an early drop of what also comes to a guessed getter",
      EARLY_DROP,
      `let p = [n]; const usual = (globalThis.usual ??= { get me() { return this; } });
      for (const x of LIST) { const q = [x]; q.push(p[0]); p = q; globalThis.me = (n < 0 ? q : usual).me; } return p[1];`,
      /after its drop/,
    ],
    [
      "a lost store in a callee that may be missing",
      LOST_STORE,
      `const box = { v: 0 }, put = n >= 0 && ((box, v) => { box.v = v; });
      put(box, [n]); return box;`,
      /after its drop/,
    ],
    [
      "a lost store in a method that may be missing",
      LOST_STORE,
      `const box = { v: 0 }, api = { put: n >= 0 && ((box, v) => { box.v = v; }) };
      api.put(box, [n]); return box;`,
      /after its drop/,
    ],
    ["a frame for what may be released", FRAMES_ALL, "return second(n)[0];", /has no proof/],
    ["a lost return", LOST_RETURN, "return [n];", /after its drop|is returned/],
    [
      "a string that is its own character",
      WHOLE_TEXT,
      "return [...`\\ud83d${String.fromCharCode(0xde00 + (n & 63))}`][0];",
    ],
    ["a conversion that keeps", NEVER_CONVERTS, "return [{ n, toString() { return kept.push(this); } }].join();"],
    ["a function for the engine", NEVER_SENDS, "return [() => n].join().length > 0;"],
  ])("does no harm if it is %s", async (_, mistake, body, finding = undefined) => {
    const program = `const [kept, LIST, TABLE] = [[], [1, 2, 3], new Map([[1, 2]])];
globalThis.f = n => { ${body} };
function wrap() { return LIST.map(x => ({ x })); }
function pair(n) { return { a: [n], b: [n + 1] }; }
function second(n) { const p = pair(n); if (n === 4000) kept.push(JSON.stringify(p.a)); return p.b; }
const around = n => (n + ",a").split(",").length + kept.push(f(n));
for (let n = 0; n < 5000; n++) around(n);
console.log(JSON.stringify(kept));`;
    using directory = tempDir("bun-static-checkers", { "main.mjs": program });
    const [exe, profile, cli] = [`${directory}/main`, `${directory}/profile`, plant(`${directory}`, mistake)];
    const build = (...flags: string[]) => run({}, bunExe(), cli, exe + ".mjs", "-o", exe, "--sealed", ...flags);
    const expected = await run({}, bunExe(), exe + ".mjs");
    for (const flag of ["--record", "--profile"]) {
      expect(await build(flag, profile)).toMatchObject({ exitCode: 0 });
      expect(await run({}, exe)).toEqual(expected);
    }
    const checked = await build("--profile", profile, "--check", "--explain");
    expect(checked.text).toMatch(finding ?? /:2:\d+: (string|object|function).*owned by the/);
    if (!finding) expect(await run({}, exe)).toEqual(expected);
  });

  test("is found by the inspector if a reference is said to be a number", async () => {
    using directory = tempDir("bun-static-checkers", {});
    const [exe, cli] = [join(String(directory), "main"), plant(String(directory), ALL_NUMBERS)];
    const [source, env] = [join(import.meta.dir, "stale/counter.mjs"), { BUN_STATIC_INSPECT: "1" }];
    expect(await run(env, bunExe(), cli, source, "-o", exe, "--without=parts")).toMatchObject({ exitCode: 0 });
    expect((await run(env, exe)).text).toContain("inspector: what a root points at");
  });

  async function fuzz(kind: string, mistakes: Mistake[], cases: number, seed: number) {
    using directory = tempDir("bun-static-checkers", {});
    const env = { [kind]: "1", CASES: `${cases}`, COMPILER: plant(`${directory}`, ...mistakes) };
    return (await run(env, bunExe(), join(import.meta.dir, "fuzzers/proofs/run.ts"), `${seed}`, "1")).text;
  }
  test.each<Parameters<typeof fuzz>>([
    ["JOURNEYS", [LOST_STORE], 400, 5],
    ["WEBS", [LOST_STORE], 250, 5],
    ["SURPRISES", [READS_TWICE], 1500, 2],
    ["PIPES", [SHARED_SLOT, UNCHECKED], 1000, 2],
    ["TEXTS", [LOST_TEXT], 400, 4],
    ["ESCAPES", [NEVER_RUNS, UNCHECKED], 100, 4],
  ])("is found by the fuzzer of %s", async (kind, mistakes, cases, seed) => {
    expect(await fuzz(kind, mistakes, cases, seed)).toMatch(/^## seed \d+: (bun: |exit 70: (refuted|fatal))/m);
  });

  // drops.ts has the first emitted again. The prelude iterates a string, and a slice of all of one leaves that to the collector.
  test.each<Parameters<typeof fuzz>>([
    ["PIPES", [SHARED_SLOT], 1000, 2],
    ["TEXTS", [WHOLE_TEXT], 400, 4],
  ])("leaves nothing to find for the fuzzer of %s", async (kind, mistakes, cases, seed) => {
    expect(await fuzz(kind, mistakes, cases, seed)).toBe(`0 findings in ${cases} cases\n`);
  });
});
