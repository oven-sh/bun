import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { compare, type Mode } from "./fuzzers/parts/batch";
import { stretching } from "./fuzzers/parts/stretches";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd = ["setarch", "-R", ...cmd];
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** Compares the program with Bun, and returns how many collections it has needed. */
async function collectionsOf(source: string, isProfiled: boolean, flags: string[], without = "inference") {
  using cwd = tempDir("bun-static-stretches", { "main.mjs": source });
  const build = async (...more: string[]) => {
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--without", without];
    const built = await run(cwd, [...command, ...flags, ...more], { BUN_STATIC_VERIFY: "1", BUN_STATIC_AUDIT: "1" });
    expect(built).toMatchObject({ stderr: "", exitCode: 0 });
  };
  if (isProfiled) (await build("--record", "profile"), await run(cwd, ["./main", "training"]));
  await build(...(isProfiled ? ["--profile", "profile"] : []));
  const { stdout } = await run(cwd, [bunExe(), "main.mjs"]);
  const actual = await run(cwd, ["./main"], { BUN_STATIC_STATS: "1" });
  expect(actual).toMatchObject({ stdout, exitCode: 0 });
  return Number(/collections: (\d+)/.exec(actual.stderr)?.[1]);
}

const VECTOR = `class Vector {
  constructor(x, y) { this.x = x; this.y = y; }
  plus(other) { return new Vector(this.x + other.x, this.y + other.y); }
  times(factor) { return this.copy().scale(factor); }
  copy() { return new Vector(this.x, this.y); }
  scale(factor) { this.x *= factor; this.y *= factor; return this; }
  get norm() { return Math.sqrt(this.x * this.x + this.y * this.y); }
}`;
/** Each declares "f", which makes objects and returns a number. */
const SHORT_LIVED = {
  "instances of a class": `${VECTOR}
    const f = n => new Vector(n, 1).plus(new Vector(2, n).times(3)).norm;`,
  "the objects of a program that may have time limits": `${VECTOR}
    if (process.argv[9]) import("node:vm");
    const f = n => new Vector(n, 1).times(3).norm;`,
  "instances of an heir, with fields": `${VECTOR}
    class Weighted extends Vector { #weight = 2; extra = 1; constructor(x) { super(x, 1); } weigh() { return super.copy().x * this.#weight + this.extra; } }
    class Plain extends Weighted {}
    const f = n => new Plain(n).weigh();`,
  "instances of functions": `function Pair(low, high) { if (!(this instanceof Pair)) return new Pair(low, high); this.low = low; this.high = high; }
    Pair.prototype.swapped = function () { return Pair(this.high, this.low); };
    const f = n => new Pair(n, 2).swapped().swapped().low;`,
  "results of several shapes": `const half = n => n % 2 ? { ok: false, error: { code: n } } : { ok: true, value: n / 2 };
    function quarter(n) { const first = half(n); return first.ok ? half(first.value) : first; }
    function f(n) { const result = quarter(n); return result.ok ? result.value : result.error.code; }`,
  "tuples": `const divide = (n, by) => [Math.floor(n / by), n % by];
    function clock(n) { const [minutes, seconds] = divide(n, 60); return [...divide(minutes, 60), seconds]; }
    const f = n => clock(n)[n % 3];`,
  "closures and what they change": `const counter = n => () => ++n, twice = f => n => f(f(n)), adder = a => b => a + b;
    function f(n) { const next = counter(n); return twice(adder(next()))(next()); }`,
  "rest parameters": `function total(...all) { let sum = 0; for (const { value } of all) sum += value; return sum; }
    const forward = (...all) => total({ value: 1 }, ...all);
    const f = n => forward({ value: n }, { value: 2 });`,
  "the objects that a loop passes to its next round": `${VECTOR}
    function f(n) { let sum = new Vector(0, 0); for (let k = 0; k < n % 5; k++) sum = sum.plus(new Vector(k, n)); return sum.norm; }`,
};
const looping = (source: string) => `${source}
function loop(count) { let sum = 0; for (let n = 0; n < count; n++) sum += f(n); return sum; }
console.log(loop(process.argv[2] ? 1e4 : 3e6), loop(1));`;

/** Each is done between two runs of the same code. */
const CHANGES = {
  "an operand has valueOf": `other.y = { valueOf: () => note("valueOf", 2) }`,
  "an operand is a string": `other.y = "1"`,
  "an operand is a BigInt": `other.y = 1n`,
  "an object is null": `other = null`,
  "an object has getters": `other = { get x() { return note("x", 1); }, get y() { return note("y", "2"); } }`,
  "an object is a proxy": `other = new Proxy({ x: 1, y: "2" }, { get: (o, key) => note(key, o[key]) })`,
  "a method is replaced": `Vector.prototype.scale = function () { return note("scale", this); }`,
  "a getter becomes a value": `Object.defineProperty(Vector.prototype, "norm", { value: 7 })`,
  "the prototype gets a setter": `Object.defineProperty(Vector.prototype, "y", { set(y) { note("set " + y + Object.keys(this)); } })`,
  "the prototype gets a read-only property": `Object.defineProperty(Vector.prototype, "y", { value: 1 })`,
  "the prototype is frozen": `Object.freeze(Vector.prototype)`,
  "an element gets a getter": `Object.defineProperty(scales, 1, { get: () => note("element", "2") })`,
  "the prototype inherits from a proxy": `Object.setPrototypeOf(Vector.prototype, new Proxy({}, { set: (o, key, ...rest) => note(key, Reflect.set(o, key, ...rest)) }))`,
};
const OF_BUILT_INS = {
  "Object.prototype gets a setter": `Object.defineProperty(Object.prototype, "y", { set(y) { note("set " + y); } })`,
  "a function of Math is replaced": `Math.sqrt = x => note("sqrt", x)`,
  "the iterator of arrays is replaced": `Array.prototype[Symbol.iterator] = function* () { yield note("first", this[1]); yield this[0]; }`,
  "a hole leads to a getter": `delete scales[7]; Object.defineProperty(Object.prototype, 7, { get: () => note("hole", "2") })`,
  "arrays inherit an element": `Array.prototype[2] = 100`,
};
const changing = (change: string) => `${VECTOR}
let notes = "", other = new Vector(3, 4), scales = [2, 3, 4, 5, 6, 7, 8, 9];
Vector.prototype.x = 0;
const note = (text, value) => (notes += text + " ", value);
const both = v => [v, v.times(2)];
function f(n) { const pair = both(new Vector(n, 1).plus(other)), [a, b] = pair; return a.norm - scales[n & 7] * b.norm + (pair[2] ?? 0); }
function loop(count) {
  let sum = 0, rounds = 0;
  try { for (let n = 0; n < count; n++) { rounds++; sum += f(n); rounds++; } } catch (error) { note(error.name); }
  console.log(sum + " " + rounds + " " + notes);
}
loop(1e4);
if (!process.argv[2]) { ${change}; loop(200); }`;

describe.concurrent.skipIf(!hasTier).each([
  ["without a profile", false, []],
  ["sealed, with a profile", true, ["--sealed"]],
] as [string, boolean, string[]][])("%s", (_, isProfiled, flags) => {
  test.each(Object.entries(SHORT_LIVED))("%s are not made", async (_, source) => {
    // An owned object needs no collection.
    const without = (more: string) => collectionsOf(looping(source), isProfiled, flags, "inference,ownership" + more);
    expect(await without("")).toBeLessThan(5);
    expect(await without(",stretches")).toBeGreaterThan(50);
  });
  test.each(Object.entries({ ...CHANGES, ...(!isProfiled && OF_BUILT_INS) }))(
    "the usual code takes over if %s",
    async (_, change) => void (await collectionsOf(changing(change), isProfiled, flags)),
  );
  test("what outlives a stretch has its identity, its class and the order of its keys", async () => {
    const source = `${VECTOR}
    const kept = [];
    function loop(count) {
      for (let n = 0; n < count; n++) {
        const v = new Vector(n, 1).times(2).times(3), holder = { first: v, list: [v, n] };
        if (n % 2) v.odd = holder.list.length;
        holder.second = n % 3 ? v : v.copy();
        v.x++;
        kept[n % 6] = holder;
      }
    }
    loop(1e5), loop(1);
    for (const o of kept) console.log(JSON.stringify(o), o.first === o.list[0], o.first === o.second, o.second instanceof Vector);`;
    await collectionsOf(source, isProfiled, [...flags, "--check"]);
  });
  test.each([
    ["a loop whose generator is inlined", "tree", "for (const x of node.items()) sum += x * out.push(x);"],
    ["such a loop, with an array that exists", "tree", "for (const x of node.all()) sum += x * out.push(x);"],
    ["a spread of the keys of a map", "map", "sum += [n, ...node.keys()].join().length;"],
    ["such a spread, in an empty array", "map", "sum += [...node.keys()].join().length;"],
  ])("a stretch does not end between a call and %s", async (_, usual, statement) => {
    const source = `class Tree {
      constructor(list) { this.list = list; }
      *items() { for (let k = 0; k < this.list.length; k++) yield this.list[k]; }
      *all() { for (let k = 0; k < 2; k++) yield k; }
    }
    const list = [1, 2, 3], tree = new Tree(list), map = new Map([[4, 5]]), out = [];
    const leaf = v => ({ v, list, items() { return [this.v]; }, all() { return this.list; }, keys() { return this.list; } });
    function walk(count) {
      let sum = 0;
      for (let n = 0; n < count; n++) {
        out.length = 0;
        const node = n % 10 == 0 ? leaf(n) : ${usual};
        ${statement}
      }
      console.log(sum);
    }
    walk(1e5), walk(1);`;
    await collectionsOf(source, isProfiled, flags);
  });
  test("a stretch does not start between a read of a method that is left out and its call", async () => {
    const source = `const notes = [];
    function first(n) { return { pack: (...all) => all }.pack(notes.push(n)).length; }
    function second(n) { return { wrap: x => ({ x }) }.wrap(n % 2 ? notes.pop() : 1).x; }
    function third(n) { ({ drop: (...all) => all }).drop(notes.at?.(n)); }
    const all = new Map([[0, first], [1, second], [2, third]]);
    let sum = 0;
    for (let n = 0; n < 3e4; n++) sum += all.get(n % 3)(n) ?? 0;
    console.log(sum);`;
    await collectionsOf(source, isProfiled, flags);
  });
  test("a private field is read from what lacks it", async () => {
    const source = `class Base { constructor(o) { return o; } }
    class Secret extends Base { #x = 2; static wrap(o) { return { inner: [o.#x] }; } }
    function total(o, count) { let sum = 0; for (let n = 0; n < count; n++) sum += Secret.wrap(o).inner[0]; return sum; }
    const watched = o => new Proxy(o, new Proxy({}, { get: (_, trap) => console.log(trap) }));
    const others = [{}, 1, "text", Object.create(new Secret()), watched(new Secret()), new Secret(watched({})), new Secret([])];
    for (const o of others) {
      console.log(total(new Secret(), 1e4));
      try { process.argv[2] || console.log(total(o, 3)); } catch (error) { console.log(error.name); }
    }`;
    await collectionsOf(source, isProfiled, flags);
  });
  test("a getter is read from objects of several shapes, and changes", async () => {
    const source = `class Base { x = 1; get place() { return { x: this.x }; } }
    const all = [..."abcdef"].map(key => new (class extends Base { [key] = 1; })());
    function total(count) { let sum = 0; for (let n = 0; n < count; n++) for (const o of all) sum += o.place?.x ?? 0.5; console.log(sum); }
    total(1e4);
    if (!process.argv[2])
      for (const property of [{ value: { x: 2 } }, { get: () => ({ x: 3 }) }, { get: undefined, set() {} }])
        for (const o of [all[1], Object.getPrototypeOf(all[2]), Base.prototype])
          Object.defineProperty(o, "place", { ...property, configurable: true }), total(200);`;
    await collectionsOf(source, isProfiled, [...flags, "--check"]);
  });
  test("a time limit ends a loop that has no effects", async () => {
    const source = `import vm from "node:vm";
    ${VECTOR}
    function spin(count) { let v = new Vector(0, 0); for (let n = 0; n < count; n++) v = v.plus(new Vector(n, 1)); return v.x; }
    for (let n = 0; n < 1000; n++) spin(10);
    globalThis.spin = spin;
    try { if (!process.argv[2]) vm.runInThisContext("spin(Infinity)", { timeout: 50 }); } catch (error) { console.log(error.code); }
    console.log(spin(process.argv[2] ? 1e4 : 3e6));`;
    await collectionsOf(source, isProfiled, flags);
  });
  test.skipIf(isASAN)("random programs", async () => {
    const mode: Mode = { flags, profile: isProfiled ? "fresh" : undefined };
    const cases = Array.from({ length: 30 }, (_, seed) => stretching(seed, mode));
    expect(await compare(cases, mode, [{ seed: 1, change: -1 }])).toEqual([]);
  });
});
