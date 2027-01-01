// Fork/join algorithms with barriers, locks and lock-free queues.
import { rounds } from "./lib/shared.ts";

function eq(a: unknown, b: unknown, w: string) {
  if (a !== b) throw new Error(`FAIL ${w} ${a} ${b}`);
}
let seed = 1;
const rnd = () => (seed = (seed * 48271) % 2147483647);
function fork(n: number, f: (i: number) => void) {
  const ts: Thread[] = [];
  for (let i = 0; i < n; i++) ts.push(new Thread(f, i));
  for (const t of ts) t.join();
}
class Barrier {
  private lock = new Lock();
  private c = new Condition();
  private n = 0;
  private gen = 0;
  constructor(private size: number) {}
  wait() {
    this.lock.hold(() => {
      const g = this.gen;
      if (++this.n == this.size) {
        this.n = 0;
        this.gen++;
        this.c.notifyAll();
      } else while (g == this.gen) this.c.wait(this.lock);
    });
  }
}
function msort(a: number[], d: number): number[] {
  if (!d) return a.sort((x, y) => x - y);
  const t = new Thread(msort, a.slice(0, a.length >> 1), d - 1),
    r = msort(a.slice(a.length >> 1), d - 1),
    l = t.join(),
    o: number[] = [];
  let i = 0,
    j = 0;
  while (i < l.length || j < r.length) o.push(j >= r.length || (i < l.length && l[i] <= r[j]) ? l[i++] : r[j++]);
  return o;
}
class Body {
  vx = 0;
  constructor(
    public x: number,
    public m: number,
  ) {}
}
function nbody(T: number) {
  const b = Array.from({ length: 64 }, (_, i) => new Body(i * i, i + 1)),
    bar = new Barrier(T);
  fork(T, t => {
    for (let s = 0; s < 20; s++) {
      for (let i = t; i < 64; i += T) for (const o of b) b[i].vx += (o.m * (o.x - b[i].x)) / (1 + (o.x - b[i].x) ** 2);
      bar.wait();
      for (let i = t; i < 64; i += T) b[i].x += b[i].vx;
      bar.wait();
    }
  });
  return b.reduce((s, o) => s + o.x, 0);
}
function heat(T: number) {
  let a = Array.from({ length: 40 }, (_, y) => new Array<number>(40).fill(y ? 0 : 100)),
    b = a.map(r => r.slice());
  const bar = new Barrier(T);
  fork(T, t => {
    for (let s = 0; s < 30; s++) {
      for (let y = 1; y < 39; y++)
        for (let x = 1 + t; x < 39; x += T) b[y][x] = (a[y - 1][x] + a[y + 1][x] + a[y][x - 1] + a[y][x + 1]) / 4;
      bar.wait();
      if (!t) [a, b] = [b, a];
      bar.wait();
    }
  });
  return a.flat().reduce((x, y) => x + y);
}
interface N {
  dist: number;
  edges: N[];
  parent?: N;
}
function bfs(T: number) {
  seed = 5;
  const g: N[] = Array.from({ length: 3000 }, () => ({ dist: -1, edges: [] }));
  for (const n of g) for (let k = 0; k < 4; k++) n.edges.push(g[rnd() % 3000]);
  let f = [g[0]];
  g[0].dist = 0;
  for (let d = 1; f.length; d++) {
    const out: N[][] = new Array(T);
    fork(T, t => {
      const mine: N[] = (out[t] = []);
      for (let i = t; i < f.length; i += T)
        for (const e of f[i].edges)
          if (Atomics.compareExchange(e, "dist", -1, d) == -1) {
            e.parent = f[i];
            mine.push(e);
          }
    });
    f = out.flat();
  }
  return g.reduce((s, n) => s + n.dist + (n.parent ? n.dist - n.parent.dist : 0), 0);
}
class QN<T> {
  next: QN<T> | null = null;
  constructor(public v: T) {}
}
class MSQ {
  head = new QN(0);
  tail = this.head;
  push(v: number) {
    const n = new QN(v),
      q: MSQ = this;
    for (;;) {
      const t = Atomics.load(q, "tail"),
        nx = Atomics.compareExchange(t, "next", null, n);
      Atomics.compareExchange(q, "tail", t, nx ?? n);
      if (!nx) return;
    }
  }
  pop() {
    const q: MSQ = this;
    for (;;) {
      const h = Atomics.load(q, "head"),
        n = Atomics.load(h, "next");
      if (!n) return;
      if (Atomics.compareExchange(q, "head", h, n) === h) return n.v;
    }
  }
}
class Account {
  static count = 0;
  readonly id = Atomics.add(Account, "count", 1);
  lock = new Lock();
  #bal = 1000n;
  log: string[] = [];
  get bal() {
    return this.#bal;
  }
  move(to: Account, n: bigint) {
    if (to === this) return;
    const [a, b] = this.id < to.id ? [this, to] : [to, this];
    a.lock.hold(() =>
      b.lock.hold(() => {
        this.#bal -= n;
        to.#bal += n;
        to.log.push(`${n}`);
      }),
    );
  }
}
const w = [nbody(1), heat(1), bfs(1)];
for await (const r of rounds()) {
  const a = Array.from({ length: 5000 }, rnd);
  eq(msort(a.slice(), 3).join(), a.sort((x, y) => x - y).join(), "sort");
  eq(nbody(4), w[0], "nbody");
  eq(heat(4), w[1], "heat");
  eq(bfs(4), w[2], "bfs");
  const q = new MSQ(),
    s = { sum: 0 };
  fork(4, () => {
    for (let i = 1; i <= 2000; i++) {
      q.push(i * 1e6 + 0.5);
      Atomics.add(s, "sum", q.pop()!);
    }
  });
  eq(s.sum, 4 * (2001000e6 + 1000), "msq");
  const acc: Account[] = new Array(8);
  fork(8, i => {
    acc[i] = new Account();
  });
  fork(4, t => {
    for (let i = 0; i < 1000; i++) acc[(i * 3 + t) & 7].move(acc[(i * 5 + 1) & 7], BigInt(i));
  });
  eq(
    acc.reduce((s, a) => s + a.bal, 0n),
    8000n,
    "bank",
  );
  const shards = Array.from({ length: 4 }, () => ({ lock: new Lock(), d: {} as Record<string, number> }));
  fork(4, () => {
    for (let i = 0; i < 2000; i++) {
      const k = i & 1 ? "w" + (i % 500) : String(i % 500),
        sh = shards[i % 4];
      sh.lock.hold(() => {
        sh.d[k] = (sh.d[k] ?? 0) + 1;
      });
    }
  });
  eq(shards.flatMap(s => Object.values(s.d)).filter(v => v == 16).length, 500, "wc");
  function* gen() {
    for (let i = 0; i < 1000; i++) yield { i };
  }
  const it = gen(),
    gl = new Lock(),
    res = new Array(1000);
  fork(4, () => {
    for (;;) {
      const n = gl.hold(() => it.next());
      if (n.done) return;
      const i = n.value.i;
      res[i] = i < 300 ? i : i < 600 ? i + 0.5 : "s" + i;
    }
  });
  eq(res.filter((v, i) => v === (i < 300 ? i : i < 600 ? i + 0.5 : "s" + i)).length, 1000, "gen");
}
