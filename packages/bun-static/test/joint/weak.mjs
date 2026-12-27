// Each object of the graphs has WeakRefs and registrations. Ends with how many of them have outlasted the roots. It also runs in Bun.
import { runInNewContext, runInThisContext } from "node:vm";
import { runWith } from "./code.mjs";

function need(condition, what, id) {
  if (!condition) (console.error(what, id), process.exit(1));
}
const nodes = [];
function onGone(registry, entry) {
  const { id, isSymbol } = entry;
  need(entry.state === "registered" && entry.registry === registry, "a callback that is not due", id);
  need(!nodes[id][isSymbol ? "ofSymbol" : "ref"].deref(), "a callback for what a WeakRef still has", id);
  ((entry.state = "called"), (nodes[id].isGone = true));
}
// More than have a label.
const registries = Array.from({ length: 400 }, (_, n) => new FinalizationRegistry(entry => onGone(n, entry)));
function register(o, below) {
  const { id } = o.tag;
  const entry = {
    id,
    registry: below(below(2) ? 2 : 400),
    state: "registered",
    token: below(3),
    isSymbol: !!o.tag.symbol && !below(2),
  };
  registries[entry.registry].register(entry.isSymbol ? o.tag.symbol : o, entry, [undefined, o, nodes[id]][entry.token]);
  nodes[id].entries.push(entry);
}
function unregister(id, kind, token, below) {
  const { entries } = nodes[id];
  const { registry } = entries[below(entries.length)];
  const due = entries.filter(e => e.registry === registry && e.token === kind && e.state === "registered");
  need(registries[registry].unregister(token) === due.length > 0, "unregister has the wrong result", id);
  for (const entry of due) entry.state = "unregistered";
}
const watcher = {
  made(o, below) {
    const ofSymbol = below(8) ? undefined : new WeakRef((o.tag.symbol = Symbol(o.tag.id)));
    nodes[o.tag.id] = { ref: new WeakRef(o), ofSymbol, entries: [], isGone: false };
    register(o, below);
    // This one dies first.
    if (!below(4)) new FinalizationRegistry(() => {}).register(o, [o.tag.id]);
  },
  reached(found, below) {
    for (const [id, o] of found) {
      const node = nodes[id];
      need(node.ref.deref() === o && node.ofSymbol?.deref() === o.tag.symbol && !node.isGone, "lost", id);
      if (!below(20)) node.ref = new WeakRef(o);
      if (!below(20)) register(o, below);
      if (!below(20)) unregister(id, 1, o, below);
    }
    // What is dead may come back, but then it is whole.
    for (let n = 0; n < 6 && nodes.length; n++) {
      const id = nodes.length - 1 - below(Math.min(nodes.length - 1, below(2) ? 50 : 5000));
      const o = nodes[id].ref.deref();
      need(!o || (o.tag.id === id && !nodes[id].isCleared), "a WeakRef has another target", id);
      for (const other of [o, o?.left, o?.right, o?.left?.right]) need(!other || other.tag.isIntact(), "damaged", id);
      need((nodes[id].ofSymbol?.deref()?.description ?? id) == id, "a WeakRef has another symbol", id);
      if (((nodes[id].isCleared = !o), !below(4))) unregister(id, 2, nodes[id], below);
    }
  },
  async ended() {
    for (let n = 0; n < 8; n++) (Bun.gc(true), await new Promise(done => setTimeout(done, 20)));
    const left = nodes.filter(node => node.ref.deref()).length;
    // Symbols are only looked for once there are many.
    const waiting = nodes.flatMap(node => node.entries).filter(e => e.state === "registered" && !e.isSymbol).length;
    console.log(JSON.stringify({ made: nodes.length, left, waiting, registries: registries.length }));
  },
};
runWith(text => (+process.argv[2] % 2 ? runInNewContext : runInThisContext)(text), watcher);
