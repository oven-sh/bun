import { measure } from "./harness.ts";

class Entry {
  before: Entry = this;
  after: Entry = this;
  constructor(
    readonly key: i32,
    readonly value: i32,
  ) {}
  unlink(): void {
    this.before.after = this.after;
    this.after.before = this.before;
  }
  linkAfter(other: Entry): void {
    this.before = other;
    this.after = other.after;
    other.after.before = this;
    other.after = this;
  }
}

measure(8, () => {
  const ends = new Entry(0, 0), byKey = new Map<i32, Entry>();
  let x: i32 = 1, sum: i32 = 0;
  for (let i = 0; i < 2000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const key = (x >>> 12) & (x >>> 3) & 0xffff;
    let entry = byKey.get(key);
    if (entry !== undefined) {
      entry.unlink();
    } else {
      byKey.set(key, (entry = new Entry(key, i)));
      if (byKey.size > 4096) {
        byKey.delete(ends.before.key);
        ends.before.unlink();
      }
    }
    entry.linkAfter(ends);
    sum = (sum + entry.value) | 0;
  }
  return sum;
});
