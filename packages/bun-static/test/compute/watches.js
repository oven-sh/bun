// All of these targets together would fill the heap within one job.
const registry = new FinalizationRegistry(() => {});
const kept = [];
let sum = 0;
for (let n = 0; n < 30000; n++) {
  const target = { n, text: "a".repeat(100000 + process.argv.length) };
  const reference = new WeakRef(target);
  registry.register(target, n, target);
  sum += reference.deref().text.length + registry.unregister(target);
  if (n % 1000 === 0) kept.push(reference);
  sum += new WeakRef(kept[n % kept.length]).deref().deref().n;
}
console.log(sum, kept.map(reference => reference.deref().n).join());
