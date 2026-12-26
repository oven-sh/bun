import { fullGC, gcAndSweep } from "bun:jsc";

for (const collect of [gcAndSweep, fullGC]) {
  const refs = Array.from({ length: 100 }, (_, n) => new WeakRef({ n }));
  await new Promise(resolve => setTimeout(resolve, 1));
  console.log(typeof collect(), refs.filter(ref => ref.deref()).length < 10);
}
