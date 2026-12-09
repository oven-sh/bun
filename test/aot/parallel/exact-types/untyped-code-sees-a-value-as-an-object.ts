// Whatever code without types does with an object that embeds values, it and the typed code behind it see what they would of ordinary objects.
// COUNTER: EmbeddedValuesMadeObjects >= 200
import type { Exact, Value, int32 } from "bun";
import { inspect, isDeepStrictEqual } from "node:util";
import { runInNewContext } from "node:vm";

type Position = Value<{ line: int32; column: int32 }>;
type Location = Value<{ start: Position; end: Position }>;
interface Base extends Exact<{ loc?: Location | null; range?: Value<[int32, int32]> }> {}
interface Leaf extends Base { kind: "leaf"; name: string }
interface Box extends Base { kind: "box"; a: int32; b: int32; c: boolean; size: Value<{ width: number; isFixed: boolean }> }
type Item = Leaf | Box;

function place(item: Item, n: int32) {
  item.loc = { start: { line: n, column: 2 }, end: { line: 3, column: -2147483648 } };
  item.range = [n, 9];
}
const makers: (() => Item)[] = [
  () => ({ kind: "leaf", loc: { start: { line: 1, column: 2 }, end: { line: 3, column: 4 } }, name: "n", range: [5, 6] }),
  () => ({ kind: "box", size: { width: -0, isFixed: true }, a: 1, b: 2, c: false, loc: null }),
  () => { const box: Box = { kind: "box", a: 1, b: 2, c: true, size: { width: NaN, isFixed: false } }; place(box, 7); return box; },
  () => ({ kind: "leaf", name: "bare" }),
];
const read = (item: Item) => [item.loc?.start.line, item.loc?.end.column, item.range?.[1], !item.loc, item.loc === null, item.kind === "box" ? [item.size.width, item.size.isFixed] : 0];

const name = process.argv[9] ?? "loc";
const uses: ((o: any, twin: any) => unknown)[] = [
  o => 0, o => o.loc, o => o[name], o => o.loc === o.loc && o.range === o.range, (o, twin) => o.loc === twin.loc, o => typeof o.loc,
  o => JSON.stringify(o), o => JSON.stringify(o, null, 1), o => JSON.stringify(o, (k, v) => v), o => structuredClone(o), o => Bun.inspect(o),
  o => Object.keys(o), o => Object.values(o), o => Object.entries(o), o => Reflect.ownKeys(o), o => Object.getOwnPropertyDescriptors(o),
  o => { const all = []; for (const key in o) all.push(key, o[key]); return all; }, o => ["loc" in o, Object.hasOwn(o, name)],
  o => ({ ...o }).loc === o.loc, o => ({ first: 1, ...o }), o => Object.assign({}, o).range === o.range, ({ kind, ...rest }) => rest,
  (o, twin) => Object.assign(o, twin).loc === twin.loc, o => Object.assign(o, { loc: 1, range: "text" }), o => { const copy = { ...o }; place(copy, 8); return [read(copy), copy]; },
  (o, twin) => [Bun.deepEquals(o, twin, true), isDeepStrictEqual(o, twin)], o => new WeakSet([o.loc]).has(o.loc),
  o => void (o.loc.start.line = "changed"), o => o.range.unshift(0.5), o => void (o.loc.start = null), o => void (o.size.width = {}),
  o => void (o.loc = { start: { line: 10 }, end: {} }), o => void (o.loc = 5), o => void (o.loc = undefined), o => void (o[name] = false), o => void (o.loc = () => 1),
  o => delete o.loc, o => delete o[name] && void (o.other = 1), o => void (o[0] = 1),
  o => Object.isFrozen(Object.freeze(o)), o => Object.isSealed(Object.seal(o)), o => void Object.preventExtensions(o), o => void Object.freeze(o.loc),
  o => void Object.defineProperty(o, name, { writable: false }), o => void Object.defineProperty(o, name, { enumerable: false }),
  o => void Object.defineProperty(o, name, { get: () => ({ start: { line: "got" }, end: {} }), set: v => console.log("set", v), configurable: true }),
  o => void Object.setPrototypeOf(o, { set loc(v: unknown) { console.log("inherited", v); } }), o => void Object.setPrototypeOf(o, null),
  o => { const heir = Object.create(o), seen = []; for (let i = 0; i < 4; i++) { seen.push(heir.loc, read(heir)); place(o, i | 0); } return seen; },
  o => { const keys: unknown[] = [], proxy = new Proxy(o, { get: (t, k) => (keys.push(k), t[k]) }); place(proxy, 4); return [read(proxy), keys]; },
  o => { const before = o.loc; place(o, 11); return [before, before === o.loc]; },
  o => new Function("o", "let n = 0; for (let i = 0; i < 99; i++) n += o.loc.start.line++; return n" + " ".repeat(process.argv.length))(o), o => runInNewContext("o.loc", { o }) instanceof Object,
  o => read(JSON.parse(JSON.stringify(o)) as Item), o => read(5 as any), o => place("text" as any, 1), o => void Bun.gc(true),
];
function attempt(what: () => unknown) {
  try { return inspect(what(), { depth: 9, breakLength: Infinity, compact: true }); } catch (error) { return (error as Error).name; }
}
// Twice, for what the first time leaves in caches.
for (let round = 0; round < 2; round++)
  for (const [index, use] of uses.entries())
    for (const make of makers) {
      const item = make();
      console.log(index, [() => use(item, make()), () => read(item), () => place(item, 20), () => read(item), () => item].map(attempt).join(" | "));
    }
