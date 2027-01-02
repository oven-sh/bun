// The build makes the first of each.
class Store {
  rows = new Map();
}
let map = new Map();
let set = new Set();
let store = new Store();
let optional = new Map();
let table = {};

const kind = process.argv[2];
let sum = 0;
function add(key, made) {
  if (kind === "map") return map.set(key, made).get(0);
  if (kind === "set") return set.add(made).values().next().value;
  if (kind === "store") return store.rows.set(key, made).get(0);
  if (kind === "optional" && optional) return optional.set(key, made).get(0);
  return ((table["k" + key] = made), table.k0);
}
setTimeout(() => {
  for (let n = 0; n < 250; n++) {
    const made = { bytes: new Uint8Array(1 << 20).fill(1), self: null };
    sum += add(n, (made.self = made)).self.bytes[n];
  }
  if (kind === "keys") for (let n = 0; n < 2e4; n++) table[(n + "k").padEnd(1e4, "k")] = table.k0;
  setTimeout(replace, 1);
}, 1);
function replace() {
  map = new Map();
  set = new Set();
  store = new Store();
  optional = null;
  table = {};
  console.log(sum);
  setTimeout(() => {}, 1e6);
}
