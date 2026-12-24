// A Bun.ModuleGraph closes what has been opened inside of it, and drops the answers that it waits for.
// Most of that is left to the engine, which knows its own. This does the same for the rest.
// Spelled: \bModuleGraph\b|\b__readsDisk\b

const [graphFrameIn, isStopped] = [$prelude.graphFrameIn, $prelude.isDisposedFrame];
const graphOf = context => $prelude.graphOf(context);
const firstContextOf = context => $prelude.firstContextOf(context);
const isDisposed = context => isStopped($prelude.engineFrameIn(context));

/** For each graph with something open: a frame of it, and how to close each of those without an event. */
const owners = new Map();
const graphs = new WeakMap();
function closeDisposed() {
  for (const [graph, { frame, closers }] of owners)
    if (isStopped(frame)) (owners.delete(graph), closers.forEach((close, o) => close(o)));
}
let isListening = false;
function own(o, close) {
  const graph = graphOf($sys.context());
  if (!graph) return;
  isListening ||= ($prelude.engine("onDisposal", closeDisposed), true);
  const frame = graphFrameIn($sys.context());
  owners.getOrInsertComputed(graph, () => ({ frame, closers: new Map() })).closers.set(o, close);
  graphs.set(o, graph);
  if (isStopped(frame)) queueMicrotask(closeDisposed);
}
function disown(o) {
  const owner = owners.size && owners.get(graphs.get(o));
  if (owner && owner.closers.delete(o) && !owner.closers.size) owners.delete(graphs.get(o));
  if (owner) graphs.delete(o);
}
function contextOfOwner(o) {
  const owner = owners.size && owners.get(graphs.get(o));
  if (owner) return $prelude.contextFor(owner.frame, undefined);
}
function inGraphOf(context, f) {
  const outer = $sys.context();
  if (graphOf(outer) === graphOf(context)) return f();
  try {
    return ($sys.setContext(context), f());
  } finally {
    $sys.setContext(outer);
  }
}
function unlessDisposed(f, drop) {
  const context = $sys.context();
  return graphOf(context) ? value => (isDisposed(context) ? drop?.(value) : f(value)) : f;
}

module.exports = { graphOf, firstContextOf, isDisposed, own, disown, contextOfOwner, inGraphOf, unlessDisposed };
