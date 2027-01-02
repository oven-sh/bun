import { checkpoint, log } from "./common.js";

const turn = () => new Promise(resolve => setTimeout(resolve, 1));
const [finalized, kept, references] = [new Set(), [], []];
const registry = new FinalizationRegistry(n => finalized.add(n));
function make(n) {
  const o = { n };
  if (n & 1) o.self = o;
  if (n % 10 === 0) kept.push(o);
  registry.register(o, n, o);
  if (n % 10 === 1) registry.unregister(o);
  references.push(new WeakRef(o));
}
for (let n = 0; n < 1000; n++) make(n);
// The collector runs several times in this turn.
for (let n = 0; n < 3e5; n++) ((a, b) => ((a.b = b).a = a))({}, {});
log(references.every((reference, n) => reference.deref().n === n));
checkpoint();
for (let n = 0; n < 3; n++) (await turn(), Bun.gc(true), await turn());
log(references.filter(reference => reference.deref()).length < 150, finalized.size > 750);
log(
  kept.every(o => references[o.n].deref() === o),
  [...finalized].some(n => n % 10 < 2),
);
log(registry.unregister(kept[0]), registry.unregister(kept[0]), `${references[0]} ${registry}`);
for (const f of [
  () => new WeakRef(1),
  () => new WeakRef(Symbol.for("a")),
  () => typeof new WeakRef(Symbol()).deref(),
  () => new FinalizationRegistry(),
  () => registry.register(1),
  () => registry.register(kept, kept),
  () => registry.register(kept, 1, 1),
  () => registry.unregister(1),
])
  try {
    log(f());
  } catch (error) {
    log(`${error}`);
  }
