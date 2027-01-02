// Makes random graphs through both heaps, and prints how many objects of the engine a collection has wrongly freed or kept.
import { trace } from "./trace.js";

// Only the engine runs text that is not known until now and mentions bun:jsc.
const Box = new Function(`/* bun:jsc */
  const [all, roots] = [[], []];
  return class Box${process.pid} {
    constructor() {
      this.to = [];
      all.push(new WeakRef(this));
    }
    static link = (box, o) => void box.to.push(o);
    static hold = o => void roots.push(o);
    static isAlive = n => !!all[n].deref();
  };
`)();

let seed = +process.argv[2] || 1;
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const [entries, roots] = [new WeakMap(), []];

/** For each box, whether it has to stay. */
const expected = [];
function makeGraph(size) {
  const [share, reach, isAcyclic] = [2 + below(12), 2 + below(40), below(2)];
  const isBox = Array.from({ length: size }, () => !below(share));
  const nodes = isBox.map(is => (is ? new Box() : { to: [] }));
  const edges = nodes.map(() => []);
  for (let count = size + below(2 * size); count--;) {
    const from = below(size);
    const to = from + below(reach) * (isAcyclic || below(2) ? 1 : -1);
    if (to < 0 || to >= size) continue;
    edges[from].push(to);
    if (isBox[from]) Box.link(nodes[from], nodes[to]);
    else if (below(16)) nodes[from].to.push(nodes[to]);
    else entries.set(nodes[from], { value: nodes[to], next: entries.get(nodes[from]) });
  }
  const reached = new Set(Array.from({ length: below(4) }, () => below(size)));
  for (const n of reached) below(4) ? Box.hold(nodes[n]) : roots.push(nodes[n]);
  for (const n of reached) for (const to of edges[n]) reached.add(to);
  nodes.fill(undefined);
  isBox.forEach((is, n) => is && expected.push(reached.has(n)));
}

for (let n = 0; n < 1000; n++) makeGraph(2 + below(150));
await new Promise(resolve => setTimeout(resolve, 1));
trace();
const counts = { live: 0, lost: 0, dead: 0, kept: 0, roots: roots.length };
expected.forEach((stays, n) => counts[Box.isAlive(n) ? (stays ? "live" : "kept") : stays ? "lost" : "dead"]++);
console.log(JSON.stringify(counts));
