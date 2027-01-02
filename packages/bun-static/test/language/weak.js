using resource = { [Symbol.dispose]: () => console.log("disposed") };
console.log("start");
const pause = () => new Promise(resolve => setTimeout(resolve, 0));
const finalized = [];
const registry = new FinalizationRegistry(kind => finalized.push(kind));
const holders = [];
function make(kind) {
  const target = { kind };
  if (kind === "cycle") target.self = () => target;
  if (kind === "held") holders.push({ unread: target });
  registry.register(target, kind, target);
  if (kind === "unregistered") registry.unregister(target);
  return new WeakRef(target);
}
const kinds = ["plain", "cycle", "held", "unregistered"];
const refs = kinds.map(kind => Array.from({ length: 100 }, () => make(kind)));
for (let n = 0; n < 50 && finalized.length < 150; n++) (await pause(), Bun.gc(true));
// Bun scans its stack, and may keep a few.
console.log(
  refs.map(list => Math.round(list.filter(ref => ref.deref()).length / 100)),
  [...new Set(finalized)].sort(),
);

const table = new WeakMap();
const first = {};
let last = first;
for (let n = 0; n < 30000; n++) {
  const key = { padding: new Array(100).fill(n) };
  table.set(key, { key });
  if (n % 100 === 0) table.set(last, (last = { n }));
}
let length = 0;
for (let key = first; key; key = table.get(key)) length++;
console.log(length);

outer: for (using inner = { [Symbol.dispose]: () => console.log("left") }; length > 299; length--) continue outer;
class Secret {
  #value;
  constructor(value) {
    this.#value = value;
  }
}
console.log([1, 2].map(n => Bun.deepMatch([new Secret({ n })], [new Secret({ n: 1, more: 2 })])));
