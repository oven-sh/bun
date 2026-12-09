import { measure } from "./harness.ts";

class Timer {
  before: Timer | null = null;
  after: Timer | null = null;
  constructor(public due: u32) {}
}

class Wheel {
  private readonly heads: (Timer | null)[] = new Array<Timer | null>(256).fill(null);

  add(t: Timer): void {
    const first = this.heads[t.due & 255];
    t.before = null;
    t.after = first;
    if (first !== null) first.before = t;
    this.heads[t.due & 255] = t;
  }

  remove(t: Timer): void {
    if (t.before !== null) t.before.after = t.after;
    else this.heads[t.due & 255] = t.after;
    if (t.after !== null) t.after.before = t.before;
  }

  count(slot: u8, now: u32): int {
    let n = 0;
    for (let t = this.heads[slot]; t !== null; t = t.after) if (t.due <= now) n++;
    return n;
  }
}

measure(8, () => {
  const wheel = new Wheel(), timers: Timer[] = [];
  for (let i = 0; i < 10000; i++) {
    timers.push(new Timer(i));
    wheel.add(timers[i]);
  }
  let x: i32 = 1, sum = 0;
  for (let now = 0; now < 5000000; now++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const t = timers[(x >>> 8) % 10000];
    wheel.remove(t);
    t.due = now + ((x >>> 4) & 4095);
    wheel.add(t);
    if ((now & 63) === 0) sum += wheel.count(now & 255, now);
  }
  return sum;
});
