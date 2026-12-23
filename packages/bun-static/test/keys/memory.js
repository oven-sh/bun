// Prints by how many megabytes the process has grown.

const column = n => `column ${n + process.argv.length}`;

function records(count) {
  const columns = Array.from({ length: 6 }, (_, n) => column(n));
  return Array.from({ length: count }, (_, n) => {
    const record = {};
    for (const name of columns) record[` ${name}`.trim()] = n;
    return record;
  });
}
/** Records that outgrow their shared shape. */
function wide() {
  const entries = Array.from({ length: 70 }, (_, n) => [column(n), n]);
  return Array.from({ length: 43_000 }, () => Object.fromEntries(entries));
}
/** Ever new keys, each of which comes often enough to look regular. */
function flood() {
  for (let n = 0; n < 50_000; n++) {
    const key = `${n}`.padStart(90, "x");
    for (let left = 80; left--;) globalThis.latest = { [key]: 1 };
    for (let left = 40; left--;) globalThis.latest = Object.assign({ [key]: 1 }, { a: 1, b: 2, c: 3 });
  }
}
function loops() {
  function Old() {
    this.own = 1;
  }
  for (let n = 0; n < 30; n++) Old.prototype[column(n)] = n;
  const o = new Old();
  let length = 0;
  for (let n = 0; n < 200_000; n++) for (const key in o) length += key.length;
  return length;
}
/** Prototypes that die young, after one loop or after enough for their names to be kept. */
function prototypes() {
  let count = 0;
  for (let n = 0; n < 1_000_000; n++) {
    const o = Object.create({ a: n, b: 2 });
    for (let left = n & 1 || 10; left--;) for (const key in o) count += key.length;
  }
  return count;
}
/** Large dictionaries, then empty ones of the same class. */
function empty() {
  function Dictionary() {}
  Dictionary.prototype = Object.create(null);
  for (let n = 0; n < 5000; n++) {
    const o = new Dictionary();
    for (let at = 0; at < 40; at++) o[column(at)] = n;
  }
  return Array.from({ length: 1_000_000 }, () => new Dictionary());
}
function gaps() {
  class Node {
    first = 1;
    second = 2;
    third = 3;
  }
  return Array.from({ length: 1_000_000 }, (_, n) => {
    const node = n & 1 ? new Node() : { first: n, second: 2, third: 3 };
    delete node.first;
    return node;
  });
}
/** So many shapes take turns that some of their steps share an entry for their votes. */
function turns() {
  const [firsts, seconds] = [[..."abcdefghij"], [..."klmnopqrstuvwxy"]];
  return Array.from({ length: 1_000_000 }, (_, n) => {
    const node = {};
    node.z = node[firsts[n % 10]] = node[seconds[Math.floor(n / 10) % 15]] = n;
    delete node[firsts[n % 10]];
    return node;
  });
}
/** Keys of the image in every order, after a delete. */
function orders() {
  const names = [..."abcdefghijklmnopqrstuvwxyz"];
  let seed = 1;
  for (let n = 0; n < 300_000; n++) {
    const o = { first: n, second: 2, third: 3 };
    delete o.first;
    for (let left = 8; left--;) o[names[(seed = (seed * 48271) % 2147483647) % 26]] = n;
    globalThis.latest = o;
  }
  return records(500_000);
}
/** Many keys, or any of a few, after a delete. */
function grown(count, isAdded) {
  const names = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$%&()*+,-./:;<=>"];
  return Array.from({ length: count }, (_, n) => {
    const o = { first: n, second: 2, third: 3 };
    delete o.first;
    for (let at = 0; at < names.length; at++) if (isAdded(n, at)) o[names[at]] = n;
    return o;
  });
}
function hidden() {
  const text = JSON.stringify(Object.fromEntries(Array.from({ length: 12 }, (_, n) => [column(n), n])));
  const key = column(1);
  return Array.from({ length: 300_000 }, () => Object.defineProperty(JSON.parse(text), key, { enumerable: false }));
}
const cases = {
  records: () => records(500_000),
  wide,
  flood,
  late: () => (flood(), records(2_000_000)),
  loops,
  prototypes,
  empty,
  gaps,
  turns,
  orders,
  grown: () => grown(50_000, () => true),
  optional: () => grown(300_000, (n, at) => at < 12 && (n >> at) & 1),
  hidden,
};

const before = process.memoryUsage.rss();
globalThis.kept = cases[process.argv[2]]();
console.log((process.memoryUsage.rss() - before) >> 20);
