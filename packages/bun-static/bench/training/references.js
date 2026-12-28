// A cache of WeakRefs, and registries.

import { nothing, pick, record, repeat, text } from "./common.js";

const [cache, recent] = [new Map(), []];
const forget = key => cache.get(key)?.deref() || cache.delete(key);
const registries = [forget, nothing].map(cleanup => new FinalizationRegistry(cleanup));
await repeat(20000, async n => {
  const [key, value, registry] = [n % 2 ? n : text(n), record(n), pick(registries, n >> 1)];
  (cache.set(key, new WeakRef(value)), cache.get(n >> 1)?.deref(), cache.get(key).deref());
  n % 3 ? registry.register(value, key) : registry.register(value, key, value);
  if (recent[n % 100] && n % 5 < 2) registry.unregister(recent[n % 100]);
  recent[n % 100] = value;
  if (n % 1000 === 0) Bun.gc(true);
  if (n % 20 === 0) await new Promise(setImmediate);
});
