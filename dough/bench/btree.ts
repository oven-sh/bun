import { measure } from "./harness.ts";

const MOST = 15;

class Node {
  count: Int<0, 15> = 0;
  readonly keys: Inline<Int32Array, 15> = new Int32Array(15);
  readonly below: Node[] = [];

  place(key: i32): Int<0, 15> {
    let i: Int<0, 15> = 0;
    while (i < this.count && this.keys[i] < key) i++;
    return i;
  }

  has(key: i32): boolean {
    const i = this.place(key);
    return (i < this.count && this.keys[i] === key) || (this.below.length > 0 && this.below[i].has(key));
  }

  private put(i: Int<0, 15>, key: i32): void {
    for (let k = this.count; k > i; k--) this.keys[k] = this.keys[k - 1];
    this.keys[i] = key;
    this.count++;
  }

  split(i: Int<0, 15>): void {
    const full = this.below[i], right = new Node();
    for (let k = 0; k < 7; k++) right.keys[k] = full.keys[k + 8];
    if (full.below.length > 0) right.below.push(...full.below.splice(8));
    right.count = full.count = 7;
    this.put(i, full.keys[7]);
    this.below.splice(i + 1, 0, right);
  }

  add(key: i32): void {
    const i = this.place(key);
    if (this.below.length === 0) return this.put(i, key);
    if (this.below[i].count === MOST) this.split(i);
    this.below[i < this.count && this.keys[i] < key ? i + 1 : i].add(key);
  }
}

measure(6, () => {
  let root = new Node(), x: i32 = 1, found = 0;
  for (let i = 0; i < 600000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const key = x >>> 12;
    if (root.has(key)) {
      found++;
      continue;
    }
    if (root.count === MOST) {
      const above = new Node();
      above.below.push(root);
      above.split(0);
      root = above;
    }
    root.add(key);
  }
  return found;
});
