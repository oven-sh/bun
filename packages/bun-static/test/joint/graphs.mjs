// Random graphs over both heaps, and a model of them that only has numbers. See ../joint.test.ts.
// The model is checked against each object that can be reached, and printed at each census.

import { writeSync } from "node:fs";

let seed = +process.argv[2] * 7919 + 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[below(list.length)];

/** It never crosses, so the name is in the heap for as long as this is alive. */
class Tag {
  #name;
  constructor(id) {
    this.id = id;
    this.#name = String.fromCharCode(...[...("NODE" + (1e7 + id))].map(c => c.charCodeAt(0) + (c > "9" ? 128 : 0)));
  }
  isIntact() {
    return +this.#name.slice(4) === 1e7 + this.id;
  }
}
export const STATIC_KINDS = [
  () => ({}),
  () => [],
  () => () => {},
  () => new Uint8Array(40),
  () => new Uint8Array(5000),
  () => new Map(),
];

/**
 * The kinds make objects. "engine" has functions that run there.
 * With "tie", it keeps a value for as long as a key is alive, where static code cannot see it.
 * A "watcher" hears of each new object, and of those that can be reached.
 */
export async function run(kinds, tables, engine, watcher) {
  const roots = [undefined, undefined, undefined, undefined];
  const model = { roots: [0, 0, 0, 0], nodes: [undefined] };
  function make() {
    const isTable = tables.length > 0 && !below(6);
    const o = pick(isTable ? tables : kinds)();
    o.tag = new Tag(model.nodes.push({ slots: [0, 0], tied: 0, entries: isTable ? new Map() : undefined }) - 1);
    watcher?.made(o, below);
    return o;
  }
  /** Follows the model and the objects together. */
  function reach() {
    const found = new Map();
    const visit = (id, o) => {
      if (id ? o?.tag?.id !== id || !o.tag.isIntact() || (found.get(id) ?? o) !== o : o !== undefined)
        throw new Error("lost " + id);
      if (id) found.set(id, o);
    };
    model.roots.forEach((id, n) => visit(id, roots[n]));
    for (let size = 0; size < (size = found.size);)
      for (const [id, o] of found) {
        const { slots, tied, entries } = model.nodes[id];
        (visit(slots[0], o.left), visit(slots[1], o.right));
        if (tied) visit(tied, engine.tiedTo(o, id));
        for (const [key, value] of entries ?? []) if (found.has(key)) visit(value, o.get(found.get(key)));
      }
    watcher?.reached(found, below);
    return found;
  }
  function change() {
    const all = [...reach().values()];
    for (let n = below(24); n >= 0; n--) all.push(make());
    for (let n = below(3 * all.length); n >= 0; n--) {
      const [from, to, key] = [pick(all), below(5) ? pick(all) : undefined, pick(all)];
      const [node, id, step] = [model.nodes[from.tag.id], to?.tag.id ?? 0, below(12)];
      if (step === 0) {
        const at = below(4);
        ((roots[at] = to), (model.roots[at] = id));
      } else if (step === 1) engine.touch(from);
      else if (step < 4 && engine.tie) (engine.tie(from, from.tag.id, to), (node.tied = id));
      else if (step < 9 && node.entries) (from.set(key, to), node.entries.set(key.tag.id, id));
      // The engine has a copy of the properties of a typed array, which keeps an overwritten value.
      else if (from instanceof Uint8Array && node.slots[1 - (step % 2)]) continue;
      else if (step % 2) ((from.left = to), (node.slots[0] = id));
      else ((from.right = to), (node.slots[1] = id));
    }
  }
  const turn = f => new Promise(done => setImmediate(() => done(f())));
  for (let round = 0; round < +process.argv[3]; round++) {
    for (let n = below(3); n >= 0; n--) await turn(change);
    const alive = await turn(() => [...reach().keys()].sort((a, b) => a - b).join(" "));
    // See "take_census" in static_tier/joint.h. It collects from the one stack or the other.
    await turn(() => engine.signal(-424242.5 - (round % 2)));
    writeSync(1, "model " + (model.nodes.length - 1) + ": " + alive + "\n");
  }
  reach();
  if (watcher) (roots.fill(undefined), setImmediate(watcher.ended));
}
