// Changes a random graph whose objects and edges are in both heaps, and walks it. Takes a seed, the steps, and how many other objects stay.
import vm from "node:vm";

const [first = 1, steps = 60000, ballast = 200000] = process.argv.slice(2).map(Number);
let seed = first;
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const kept = Array.from({ length: ballast }, (_, n) => ({ list: [n] }));

/** What either side can make, and its ways to store and to load an edge. */
function side() {
  const [roots, weak, names, seen] = [[], new WeakMap(), new WeakMap(), new WeakSet()];
  class Stamped extends class {
    constructor(o) {
      return o;
    }
  } {
    #to;
    static put = (o, to) => void ((#to in o ? o : new Stamped(o)).#to = to);
    static get = o => (#to in o ? o.#to : undefined);
  }
  return {
    makers: [() => ({}), () => [], () => () => {}, () => new Error(), () => new Map(), () => Object.create(null)],
    roots: [(n, o) => void (roots[n] = o), n => roots[n]],
    edges: [
      [(o, to) => void (o.plain = to), o => o.plain],
      [(o, to) => void (o.closure = () => to), o => o.closure?.()],
      [(o, to) => void (o.deep = [new Map([[1, { to }]])]), o => o.deep?.[0].get(1).to],
      [(o, to) => void weak.set(o, [to]), o => weak.get(o)?.[0]],
      [(o, to) => void (o.table = new WeakMap([[(o.key = {}), to]])), o => o.table?.get(o.key)],
      [(o, to) => void (o.ref = [new WeakRef(to), to]), o => o.ref?.[0].deref()],
      [(o, to) => void (o.proxy = new Proxy({ to }, {})), o => o.proxy?.to],
      [Stamped.put, Stamped.get],
    ],
    name: (o, n) => (names.has(o) || names.set(o, n), names.get(o)),
    see: o => seen.has(o) || !seen.add(o),
  };
}
const ours = side();
const theirs = vm.runInNewContext("(" + side.toString() + ")()");
const sides = [ours, theirs].map(s => ({ ...s, makers: [...s.makers], edges: Array.from(s.edges, e => [...e]) }));
const count = new vm.Script("++count");
const LEAVES = [() => new Date(1), () => new Uint8Array(64), () => Promise.resolve(), () => /a/, () => new URL("a:b")];

let [made, hash] = [0, 0];
const note = n => void (hash = (Math.imul(hash, 31) + n) | 0);
function make() {
  const o = below(300) ? sides[below(2)].makers[below(6)]() : vm.createContext({ isContext: true });
  if (o.isContext) vm.runInContext("let count = 0", o);
  if (!below(16)) o.leaf = LEAVES[below(5)]();
  return ((o.id = ++made), o);
}
const ROOTS = 8 << (first % 8);
const anyEdge = () => sides[below(2)].edges[below(2) && below(8)];
function walk() {
  let o = sides[below(2)].roots[1](below(1 + below(ROOTS))) ?? make();
  for (let n = below(12); n--;) note((o = anyEdge()[1](o) ?? o).id);
  if (o.isContext) note(count.runInContext(o));
  if (o.leaf) note(sides[1].name(o.leaf, made));
  if (!below(16)) note(+sides[below(2)].see(o));
  return o;
}
for (let step = 1; step <= steps; step++) {
  const [o, other] = [make(), below(2) ? make() : walk()];
  (anyEdge()[0](o, other), anyEdge()[0](other, o));
  if (!below(4)) anyEdge()[0](walk(), o);
  if (!below(4)) sides[below(2)].roots[0](below(1 + below(ROOTS)), below(4) ? o : walk());
  if (!below(50)) await new Promise(resolve => setImmediate(resolve));
  if (!below(20000)) Bun.gc(true);
  if (step % (steps / 4) === 0) console.log(made, hash);
}
console.log(kept.length);
