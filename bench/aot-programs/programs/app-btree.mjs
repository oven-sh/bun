import { rand, start, done } from "../harness.mjs";
class Page {
  constructor(leaf) {
    this.leaf = leaf;
    this.keys = [];
    this.values = [];
    this.next = null;
  }
}
class BTree {
  #root = new Page(true);
  constructor(compare) {
    this.compare = compare;
  }
  #upper(keys, key) {
    let lo = 0,
      hi = keys.length;
    while (lo < hi) {
      const m = Math.floor((lo + hi) / 2);
      if (this.compare(keys[m], key) <= 0) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  #leaf(key) {
    let p = this.#root;
    while (!p.leaf) p = p.values[this.#upper(p.keys, key)];
    return p;
  }
  get(key) {
    const p = this.#leaf(key),
      i = this.#upper(p.keys, key) - 1;
    return i >= 0 && p.keys[i] === key ? p.values[i] : undefined;
  }
  *from(key) {
    for (let p = this.#leaf(key); p; p = p.next)
      for (let i = this.#upper(p.keys, key); i < p.keys.length; i++) yield [p.keys[i], p.values[i]];
  }
  set(key, value) {
    const s = this.#insert(this.#root, key, value);
    if (s) {
      const r = new Page(false);
      r.keys = [s.key];
      r.values = [this.#root, s.page];
      this.#root = r;
    }
  }
  #insert(p, key, value) {
    const i = this.#upper(p.keys, key);
    if (p.leaf) {
      if (i && p.keys[i - 1] === key) p.values[i - 1] = value;
      else {
        p.keys.splice(i, 0, key);
        p.values.splice(i, 0, value);
      }
    } else {
      const s = this.#insert(p.values[i], key, value);
      if (s) {
        p.keys.splice(i, 0, s.key);
        p.values.splice(i + 1, 0, s.page);
      }
    }
    if (p.keys.length < 32) return null;
    const page = new Page(p.leaf);
    page.keys = p.keys.splice(16);
    page.values = p.values.splice(16);
    if (p.leaf) {
      page.next = p.next;
      p.next = page;
    }
    return { key: p.leaf ? page.keys[0] : p.keys.pop(), page };
  }
}
start();
const nums = new BTree((a, b) => a - b),
  names = new BTree((a, b) => (a < b ? -1 : a > b ? 1 : 0));
let sum = 0;
for (let i = 0; i < 400000; i++) {
  nums.set(rand(300000), i);
  names.set("user" + rand(50000), i);
  sum += (nums.get(rand(300000)) ?? 0) + (names.get("user" + rand(50000)) ?? 0);
  if (i % 16 === 0) {
    let k = 0;
    for (const [, v] of nums.from(rand(300000))) {
      sum += v;
      if (++k === 40) break;
    }
  }
}
done(sum);
