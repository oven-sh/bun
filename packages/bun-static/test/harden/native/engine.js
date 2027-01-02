// Values that only the engine has for a while, and objects of the engine that only static code has.

import vm from "node:vm";
import { below, pick, times } from "./data.js";
import { collect, now } from "./world.js";

const GUEST = `/* bun:jsc */ (() => {
  const [slots, texts, views, notes] = [[], [], [], new WeakMap()];
  const swap = (list, n, x) => [list[n], (list[n] = x)][0];
  return {
    swap: (n, x) => swap(slots, n, x),
    swapText: (n, s) => swap(texts, n, n & 1 ? s : n & 2 ? s.slice(1) : s + "é") ?? "",
    swapBytes: (n, x) => Array.prototype.join.call(swap(views, n, new Uint8Array(x.buffer, x.byteOffset, x.length))?.subarray(-300) ?? []),
    slice: (s, n) => s.slice(n),
    concat: (a, b) => a + b,
    stringify: x => JSON.stringify(x),
    parse: s => JSON.parse(s.length < 50000 ? s : "[]"),
    wrap: x => ({ x, list: [x] }),
    bytes: x => new Uint8Array(x.subarray(0, 9000)),
    closure: x => () => x,
    visit: (list, f) => Array.from(list, x => [f(x), x]),
    throws(f) { try { f(); } catch (error) { return error; } },
    keys: o => Object.entries(o),
    note: (key, x) => void notes.set(key, { x }),
    noted: key => notes.get(key).x,
    instance: x => new (class { own = x; method() { return x; } })(),
    change(o, n, x) { n & 1 ? (o.own = x) : n & 2 ? (Object.getPrototypeOf(o).method = () => x) : n & 4 ? (o.method = () => [x]) : delete o.method; },
    litter() { for (let n = 0; n < 20; n++) new Uint8Array(1 << 20); },
  };
})()`;
let guests;
/** Having a second realm changes how long wrappers live, so some runs have none. */
const guest = () =>
  pick((guests ??= below(2) ? [(0, eval)(GUEST)] : [vm.runInThisContext(GUEST), vm.runInNewContext(GUEST)]));
const opened = x => (typeof x === "function" ? opened(x()) : x);
const kept = [];
/** Returns what an earlier one gives. */
function later(read) {
  const n = below(below(2) ? 4 : 40);
  return opened([kept[n], (kept[n] = read)][0]);
}

export const call = (name, ...args) => ((now.work += 5000), guest()[name](...args));
export const swap = x => opened(call("swap", below(12), x));
export const swapText = s => call("swapText", below(12), s);
export const swapBytes = bytes => call("swapBytes", below(12), Buffer.from(bytes));
export const keep = (name, x) => later(call(name, x));
export function cycle(s) {
  const ours = { s };
  ours.theirs = call("wrap", ours);
  return later(below(2) ? readCycle.bind(null, ours.theirs) : readCycle.bind(null, { x: ours }));
}
const readCycle = ({ x }) => [x.theirs.list[0] === x, x.theirs.x.s];
export function weakly(x) {
  const [key, { note, noted }] = [call("wrap", 0), guest()];
  return (note(key, x), later(noted.bind(null, key)));
}
export function context(x) {
  if ((guest(), guests.length < 2) || below(8)) return;
  const sandbox = vm.createContext({ x });
  const read = vm.runInContext("const y = [x]; x = 0; () => y[0]", sandbox);
  return later(below(2) ? read : vm.runInContext.bind(null, "y[0]", sandbox));
}
const instances = [];
/** Static code remembers where it has found a member, and its handle. */
export function members(x) {
  const n = below(3);
  const o = (instances[n] = (below(5) && instances[n]) || call("instance", x));
  return times(6, at => (below(4) || call("change", o, below(8), below(2) ? at : x), meddle(), [o.own, o.method()]));
}
export function meddle() {
  const n = below(30);
  if (n < 2) now.work += 1e5;
  n ? n === 1 && call("litter") : collect();
}
