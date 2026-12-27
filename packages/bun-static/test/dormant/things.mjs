// Things of many layouts, which can be changed and read at random.
let seed = +process.argv[3] || 1;
export const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const word = () => "w" + below(1e6) + "-".repeat(below(30));
const leaf = () => [word, () => ({ n: below(100) }), () => [word()], () => below(1e6) / 8, () => null][below(5)]();
const leaves = count => Array.from({ length: count }, leaf);
class Secret {
  #value = leaf();
  swap = () => void (this.#value = leaf());
  get value() {
    return this.#value;
  }
}
const notes = new WeakMap();
let source;
const list = items => ({
  change: () => (below(2) ? items.push(leaf()) : below(2) ? items.shift() : (items[below(items.length + 1)] = leaf())),
  read: () => items,
});
const KINDS = [
  () => list(leaves(below(6))),
  () => list(leaves(below(60))),
  () => list(leaves(below(100) ? 1 : 1000 + below(4000))),
  () => {
    const items = leaves(20);
    while (items.length) items.shift();
    return list(items);
  },
  () => {
    const o = { a: leaf(), b: leaf() };
    return { change: () => (o["abcdefghijk"[below(11)]] = leaf()), read: () => o };
  },
  () => {
    const o = Object.fromEntries(leaves(2 + below(20)).map(value => [word(), value]));
    const change = () => (delete o[Object.keys(o)[0]], (o[word()] = leaf()));
    return (change(), { change, read: () => o });
  },
  () => {
    const map = new Map(leaves(below(100) ? below(12) : 1500).map(key => [key, leaf()]));
    return {
      change: () => (below(2) ? map.set(leaf(), leaf()) : map.delete(map.keys().next().value)),
      read: () => [...map.keys()].map(key => [key, map.get(key)]),
    };
  },
  () => {
    const [key, own] = [{}, new WeakMap()];
    const ref = new WeakRef(key);
    const change = () => (notes.set(key, leaf()), own.set(key, leaf()).set({}, leaf()));
    return (change(), { change, read: () => [notes.get(key), own.get(key), ref.deref() === key] });
  },
  () => {
    const secret = new Secret();
    return { change: secret.swap, read: () => secret.value };
  },
  () => {
    const heir = Object.create({ inherited: leaf() });
    return { change: () => (Object.getPrototypeOf(heir).inherited = leaf()), read: () => heir.inherited };
  },
  () => {
    let text = word().repeat(below(20)).slice(3);
    return { change: () => (text = below(2) ? text + "é→" + word() : text.slice(1)), read: () => text };
  },
  () => {
    const numbers = Float64Array.from(leaves(2 + below(9)), () => below(99)).subarray(1);
    return { change: () => numbers[0]++, read: () => [...numbers] };
  },
  () => {
    const steps = (function* (kept) {
      for (;;) kept = (yield kept) ?? kept;
    })(leaf());
    return { change: () => steps.next(leaf()), read: () => steps.next().value };
  },
  () => {
    let [big, symbol, error] = [BigInt(below(1e6)) ** 9n, Symbol(word()), new Error(word())];
    return { change: () => big++, read: () => [String(big), symbol.description, error.message] };
  },
  () => {
    const numbers = Array.from({ length: below(80) }, () => below(2 ** 23) * 512.5);
    return { change: () => numbers.push(below(99) / 8), read: () => numbers };
  },
  () => {
    // A collection may give these characters of their own. Other things have pieces of the same text.
    const piece = () => (source = source && below(3) ? source : leaves(400).join()).substr(below(999), 300);
    const pieces = [piece(), piece()];
    return { change: () => (pieces[below(2)] = piece()), read: () => pieces };
  },
  () => {
    // Only the promise leads to what waits for it, and to that leaf.
    const REACTIONS = [
      (promise, kept) => promise.then(value => [kept, value]),
      (promise, kept) => promise.then(value => Promise.reject(value)).catch(value => [kept, value]),
      (promise, kept) => Promise.all([kept, promise]),
      (promise, kept) => Promise.allSettled([promise, promise.then(() => kept), promise.finally(() => kept)]),
      async (promise, kept) => [kept, await promise],
    ];
    let resolve, result;
    function change() {
      resolve?.(leaf());
      const promise = new Promise(done => (resolve = done));
      REACTIONS[below(REACTIONS.length)](promise, leaf()).then(value => (result = value));
    }
    return (change(), { change, read: () => [result] });
  },
];
export const thing = () => KINDS[below(KINDS.length)]();
export function digest(things) {
  let sum = 0;
  for (const text of things.map(it => JSON.stringify(it.read())))
    for (let n = 0; n < text.length; n++) sum = (Math.imul(sum, 31) + text.charCodeAt(n)) | 0;
  return sum;
}
