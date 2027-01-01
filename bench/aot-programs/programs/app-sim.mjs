import { rand, start, done } from "../harness.mjs";
class Queue {
  constructor(less) {
    this.a = [];
    this.less = less;
  }
  get size() {
    return this.a.length;
  }
  push(x) {
    const a = this.a;
    let i = a.length;
    a.push(x);
    while (i > 0) {
      const p = Math.floor((i - 1) / 2);
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop() {
    const a = this.a,
      top = a[0],
      x = a.pop();
    if (a.length) {
      a[0] = x;
      for (let i = 0; ;) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && this.less(a[c], a[m])) m = c;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}
class Emitter {
  handlers = {};
  on(n, f) {
    (this.handlers[n] ||= []).push(f);
  }
  emit(n, ...args) {
    this.handlers[n]?.forEach(f => f(...args));
  }
}
class LRU {
  map = new Map();
  constructor(max) {
    this.max = max;
  }
  get(k) {
    const v = this.map.get(k);
    if (v !== undefined) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k, v) {
    this.map.set(k, v);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
  }
}
const events = new Queue((a, b) => a.time < b.time);
let now = 0,
  sum = 0;
const after = (d, run) => events.push({ time: now + d, run });
class Server extends Emitter {
  cache = new LRU(200);
  handle(req) {
    const hit = this.cache.get(req.key);
    after(hit ? 0.5 : 5 + rand(100) / 10, () => {
      if (!hit) this.cache.set(req.key, { at: now });
      this.emit("done", req, !!hit);
    });
  }
}
const servers = Array.from({ length: 8 }, () => new Server()),
  send = () => {
    const key = rand(1 + rand(5000));
    servers[key % 8].handle({ key, sent: now });
  };
for (const s of servers)
  s.on("done", (req, hit) => {
    sum += now - req.sent + hit;
    after(rand(50) / 10, send);
  });
start();
for (let i = 0; i < 1000; i++) send();
for (let i = 0; i < 2500000; i++) {
  const e = events.pop();
  now = e.time;
  e.run();
}
done(sum.toFixed(1));
