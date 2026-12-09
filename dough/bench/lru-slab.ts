import { measure } from "./harness.ts";

type Entry = { key: i32; value: i32; before: u32; after: u32 };

function unlink(all: Entry[], i: u32): void {
  const { before, after } = all[i];
  all[before].after = after;
  all[after].before = before;
}

measure(8, () => {
  const all: Entry[] = [{ key: 0, value: 0, before: 0, after: 0 }], free: u32[] = [], byKey = new Map<i32, u32>();
  let x: i32 = 1, sum: i32 = 0;
  for (let i = 0; i < 2000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const key = (x >>> 12) & (x >>> 3) & 0xffff;
    let at = byKey.get(key);
    if (at !== undefined) {
      unlink(all, at);
    } else {
      at = free.pop() ?? all.length;
      if (at === all.length) all.push({ key, value: i, before: 0, after: 0 });
      else all[at] = { key, value: i, before: 0, after: 0 };
      byKey.set(key, at);
      if (byKey.size > 4096) {
        const last = all[0].before;
        byKey.delete(all[last].key);
        unlink(all, last);
        free.push(last);
      }
    }
    const first = all[0].after;
    all[at].before = 0;
    all[at].after = first;
    all[first].before = at;
    all[0].after = at;
    sum = (sum + all[at].value) | 0;
  }
  return sum;
});
