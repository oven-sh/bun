// What an addon ties to an object lasts as long as the object.
const loaded = { exports: {} };
process.dlopen(loaded, process.argv[2]);
const addon = loaded.exports;

const samples = () => [{}, [], () => {}, new Error(), new Uint8Array(8), new ArrayBuffer(8), new Date(), new Map()];
async function collect() {
  for (let n = 0; n < 4; n++) (Bun.gc(true), await new Promise(resolve => setImmediate(resolve)));
}

const [wrapped, watched, tagged, referred, released] = [samples(), samples(), samples(), samples(), samples()];
wrapped.forEach(o => addon.wrap(o));
watched.forEach(o => addon.watch(o));
tagged.forEach(o => addon.tag(o));
referred.forEach(o => addon.refer(o));
released.forEach(o => addon.referAndRelease(o));
// Only the engine leads to these, by way of static objects.
const holder = new FormData().getAll("a");
samples().forEach(o => (addon.wrap(o), holder.push({ inner: { o } })));
await collect();
console.log(addon.finalized(), watched.length);
console.log(wrapped.map(o => addon.isWrapped(o)).join());
console.log(holder.map(x => addon.isWrapped(x.inner.o)).join());
console.log(tagged.map(o => addon.isTagged(o)).join());
console.log([...referred, ...released].map((o, n) => addon.targetAt(n) === o).join());

if (process.argv[3]) {
  for (let n = 0; n < 2500; n++) samples().forEach(o => addon.wrap(o));
  await collect();
  console.log(addon.finalized() > 10000);
  console.log([...wrapped, ...holder.map(x => x.inner.o)].every(o => addon.isWrapped(o)));
}
