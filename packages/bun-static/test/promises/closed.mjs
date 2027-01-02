// As random.mjs, with what a closed program supports. Takes the first seed and their number.
let state = 0;
let [events, promises, settlers] = [[], [], []];
const below = n => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 8) % n;
const pick = list => list[below(list.length)];

function keep(promise) {
  const name = promises.push(promise);
  promise.then(
    x => void events.push(name + ":" + x),
    x => void events.push(name + "!" + x),
  );
}
function settleLater(resolve, reject) {
  settlers.push(() => (below(3) ? resolve("v" + below(100)) : reject("e" + below(100))));
}
const pending = () => new Promise(settleLater);
function item() {
  const n = below(8);
  return n < 5 ? pick(promises) : n < 6 ? pending() : n < 7 ? { then: settleLater } : "i" + below(100);
}
function items() {
  const list = [];
  for (let n = below(5); n--;) list.push(item());
  return list;
}
function* slowly() {
  for (let n = below(5); n--;) (pick(settlers)(), yield item());
  if (!below(4)) throw "stopped";
}
const someItems = () => (below(4) ? items() : slowly());
async function waiter() {
  const first = await pick(promises);
  return below(2) ? pick(promises) : first + (await item());
}
const outcome = x => (x.status === "fulfilled" ? "+" + x.value : "-" + x.reason);
const STEPS = [
  () => keep(pending()),
  () => keep(Promise.resolve("r" + below(100))),
  () => pick(settlers)(),
  () => pick(settlers)(),
  () => keep(pick(promises).then(() => pick(promises))),
  () => keep(pick(promises).catch(x => "c" + x)),
  () => keep(pick(promises).finally(() => pick(settlers)())),
  () => keep(waiter()),
  () => keep(Promise.all(someItems()).then(all => all.join())),
  () => keep(Promise.allSettled(someItems()).then(all => all.map(outcome).join())),
  () => keep(Promise.race(someItems())),
];

const turn = () => new Promise(resolve => setImmediate(resolve));
for (let seed = +process.argv[2], end = seed + +process.argv[3]; seed < end; seed++) {
  [state, events, promises, settlers] = [Math.imul(seed, 0x9e3779b1), [], [], []];
  keep(pending());
  for (let n = 4 + (seed % 40); n--;) {
    pick(STEPS)();
    if (!below(4)) await (below(3) ? 0 : turn());
  }
  for (const settle of settlers.slice()) settle();
  await turn();
  console.log(seed, events.join(" "));
}
