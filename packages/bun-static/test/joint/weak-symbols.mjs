// Symbols as targets and as weak keys, in random graphs. Takes a seed and a number of steps. With an even seed, the engine has the roots.
let seed = +process.argv[2];
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % n;
function need(condition, what, id) {
  if (!condition) (console.error(what, id), process.exit(1));
}
const hold = seed % 2 ? x => () => x : (0, eval)("/* bun:jsc */ x => () => x" + " ".repeat(process.argv.length));
const [nodes, roots, values, ballast] = [[], [], new WeakMap(), new WeakSet()];
const registry = new FinalizationRegistry(id => {
  need(!nodes[id].calls++, "a second callback", id);
  need(!nodes[id].refs.some(ref => ref.deref()), "a callback for what a WeakRef still has", id);
});
let [turn, last] = [0];
/** What is dead may come back, but then it has its entry. */
function show(id) {
  const node = nodes[id];
  const target = node.refs[below(2)].deref();
  need(target ? !node.isCleared : node.turn !== turn, "a WeakRef has changed its mind", id);
  if (!target) return void (node.isCleared = true);
  need(+target.description === id, "a WeakRef has another target", id);
  need(values.get(target)?.[0].description === node.next?.toString(), "a target has lost its entry", id);
  if (((node.turn = turn), !below(4))) node.refs[below(2)] = new WeakRef(target);
  return target;
}
function step() {
  const id = nodes.length;
  const target = below(4) ? Symbol(id) : { description: String(id) };
  const node = (nodes[id] = { refs: [new WeakRef(target), new WeakRef(target)], turn, calls: 0, isCleared: false });
  const earlier = () => id - below(Math.min(id + 1, 4 << below(14)));
  const [next, other] = [earlier(), earlier()];
  const value = below(2) && show(next);
  if ((registry.register(target, id), value)) (values.set(target, [value]), (node.next = next));
  if (!below(4) && show(other)) roots[below(40)] = [other, hold(show(other))];
  const root = roots[below(40)];
  if (!root) return;
  // Only this WeakRef shows it, and dies at once.
  if (!below(8)) return (new WeakRef(root[1]()), (nodes[root[0]].turn = turn), (roots[roots.indexOf(root)] = null));
  for (let at = root[0], left = below(4); at !== undefined && left--; at = nodes[at].next) need(show(at), "lost", at);
}
for (let n = 0; n < +process.argv[3]; n++) {
  if (!below(1000)) for (let k = below(20000); k--;) last = Symbol();
  if (!below(3000)) for (let k = below(20000); k--;) ballast.add(Symbol());
  if ((step(), below(300))) continue;
  for (let k = 0; k < 2000; k++)
    if (nodes[nodes.length - 1 - k]?.turn === turn && !below(4)) show(nodes.length - 1 - k);
  (await new Promise(done => setImmediate(done)), turn++, below(20) || Bun.gc(true));
}
console.log(
  JSON.stringify({
    made: nodes.length,
    called: nodes.filter(node => node.calls).length,
    used: [typeof last, typeof registry],
  }),
);
