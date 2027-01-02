// Rings that go back and forth between the heaps, where only a reaction of a pending promise leads to the next link.
import vm from "node:vm";

let seed = +process.argv[2] * 7919 + 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const engine = vm.runInThisContext(`({
  box: value => ({ value }),
  react: (promise, f) => void promise.then(f),
  wait: async (promise, f) => { await promise; f(); },
  gate: () => Promise.withResolvers(),
})${" ".repeat(process.argv.length)}`);

const fail = () => Promise.reject(new Error());
async function* items(promise) {
  yield promise;
}
const WAYS = [
  (promise, f) => promise.then(f),
  (promise, f) => promise.then(f, fail),
  (promise, f) => promise.then().then(f),
  (promise, f) => promise.then(fail).catch(f),
  (promise, f) => promise.finally(f),
  (promise, f) => [promise.then(), promise.then(f), promise.then()],
  (promise, f) => new Promise(resolve => resolve(promise)).then(f),
  (promise, f) => Promise.all([f, promise]).then(([f]) => f()),
  (promise, f) => Promise.allSettled([promise, promise]).then(f),
  (promise, f) => Promise.any([promise]).then(f),
  (promise, f) => Promise.race([promise]).then(f),
  async (promise, f) => (await promise, f()),
  (promise, f) => items(promise).next().then(f),
  engine.react,
  engine.wait,
];

const LENGTH = 24;
let [passed, freed] = [0, 0];
const registry = new FinalizationRegistry(() => freed++);
function link(next, n) {
  const gate = below(4) ? Promise.withResolvers() : engine.gate();
  const box = engine.box({ next, name: "link " + n });
  WAYS[below(WAYS.length)](gate.promise, () => {
    if (box.value.name === "link " + n) passed++;
    box.value.next.resolve();
  });
  return gate;
}
function ring() {
  const last = { resolve() {}, first: undefined };
  let gate = last;
  for (let n = 0; n < LENGTH; n++) gate = link(gate, n);
  registry.register(last, 0);
  return (last.first = gate);
}

const turn = () => new Promise(resolve => setImmediate(resolve));
const kept = [];
for (let n = 0; n < 100; n++) {
  (kept.push(ring()), ring());
  await turn();
  if (n % 16 === 0) Bun.gc(true);
}
// The stacks are scanned conservatively.
for (let n = 0; n < 20 && freed < 90; n++) (Bun.gc(true), await turn());
console.log(freed >= 90 && freed <= 100 ? "freed" : freed);
for (const gate of kept.splice(0)) gate.resolve();
await turn();
console.log(passed / LENGTH);
