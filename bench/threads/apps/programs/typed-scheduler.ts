// A work-stealing scheduler and lock-free structures, with typed fields that the compiler can use.
import { rounds } from "./lib/shared.ts";

function eq(a: unknown, b: unknown, w: string) {
  if (a !== b) throw new Error("FAIL " + w + " " + a + " " + b);
}
enum State {
  New,
  Running,
  Done,
}
abstract class Task<T> {
  state: State = State.New;
  pending = 0;
  dependents: Task<unknown>[] = [];
  result?: T;
  abstract run(): T;
  after(...deps: Task<unknown>[]) {
    for (const d of deps) d.dependents.push(this);
    this.pending = deps.length;
    return this;
  }
}
interface Doc {
  id: number;
  text: string;
  tokens?: string[];
  score?: number;
}
class Tokenize extends Task<Map<string, Set<Doc>>> {
  constructor(private doc: Doc) {
    super();
  }
  run() {
    const m = new Map<string, Set<Doc>>();
    for (const t of (this.doc.tokens = this.doc.text.trim().split(/\s+/))) m.set(t, new Set([this.doc]));
    this.doc.score = this.doc.id / 4;
    return m;
  }
}
class Merge extends Task<Map<string, Set<Doc>>> {
  constructor(
    private a: Task<Map<string, Set<Doc>>>,
    private b: Task<Map<string, Set<Doc>>>,
  ) {
    super();
    this.after(a, b);
  }
  run() {
    const m = this.a.result!;
    for (const [k, s] of this.b.result!) m.set(k, m.get(k)?.union(s) ?? s);
    delete this.b.result;
    return m;
  }
}
class SpinLock {
  held = false;
  with<T>(f: () => T): T {
    while (Atomics.exchange(this as SpinLock, "held", true)) Atomics.wait(this as SpinLock, "held", true, 1);
    try {
      return f();
    } finally {
      Atomics.store(this as SpinLock, "held", false);
      Atomics.notify(this as SpinLock, "held", 1);
    }
  }
}
class Ring<T> {
  slots = new Array<T | undefined>(16).fill(undefined);
  pos = new Int32Array(new SharedArrayBuffer(8));
  put(v: T) {
    const w = this.pos[1];
    while (w - Atomics.load(this.pos, 0) == 16) Atomics.wait(this.pos, 0, w - 16);
    this.slots[w & 15] = v;
    Atomics.store(this.pos, 1, w + 1);
    Atomics.notify(this.pos, 1);
  }
  take(): T {
    const r = this.pos[0];
    while (Atomics.load(this.pos, 1) == r) Atomics.wait(this.pos, 1, r);
    const v = this.slots[r & 15]!;
    Atomics.store(this.pos, 0, r + 1);
    Atomics.notify(this.pos, 0);
    return v;
  }
}
type Msg = { kind: "n"; n: number } | { kind: "s"; s: string } | [number, number] | (() => number);
function fork(n: number, f: (i: number) => void) {
  const ts: Thread[] = [];
  for (let i = 0; i < n; i++) ts.push(new Thread(f, i));
  for (const t of ts) t.join();
}
class Trie {
  kids: (Trie | null)[] = [null, null, null, null];
  count = 0;
  total(): number {
    let s = this.count;
    for (const k of this.kids) if (k) s += k.total();
    return s;
  }
}
let hits = 0,
  journal = "";
for await (const r of rounds()) {
  let rope = "";
  const docs: Doc[] = [];
  for (let id = 0; id < 64; id++) docs.push({ id, text: (rope += " w" + id) });
  let level: Task<Map<string, Set<Doc>>>[] = docs.map(d => new Tokenize(d));
  const qs = [0, 1, 2, 3].map(t => ({
    lock: new SpinLock(),
    q: level.filter((_, i) => i % 4 == t) as Task<unknown>[],
  }));
  while (level.length > 1)
    level = Array.from({ length: level.length / 2 }, (_, i) => new Merge(level[2 * i], level[2 * i + 1]));
  const root = level[0];
  fork(4, me => {
    for (let v = me; Atomics.load(root, "state") != State.Done; v++) {
      const w = qs[v & 3],
        t = w.lock.with(() => ((v & 3) == me ? w.q.pop() : w.q.shift()));
      if (!t) continue;
      eq(Atomics.exchange(t, "state", State.Running), State.New, "once");
      t.result = t.run();
      Atomics.store(t, "state", State.Done);
      for (const d of t.dependents) if (Atomics.sub(d, "pending", 1) == 1) qs[me].lock.with(() => qs[me].q.push(d));
    }
  });
  fork(4, () => {
    for (const d of docs) {
      eq(root.result!.get("w" + d.id)!.size, 64 - d.id, "idx");
      eq(d.tokens!.length + d.score!, d.id * 1.25 + 1, "doc");
    }
  });
  const ring = new Ring<Msg>(),
    c = new Thread(() => {
      let s = 0;
      for (let i = 0; i < 400; i++) {
        const m = ring.take();
        s += typeof m == "function" ? m() : Array.isArray(m) ? m[0] + m[1] : m.kind == "n" ? m.n : +m.s;
      }
      return s;
    });
  for (let i = 0; i < 100; i++) {
    ring.put({ kind: "n", n: i });
    ring.put({ kind: "s", s: "" + i });
    ring.put([i - 0.5, 0.5]);
    ring.put(() => i);
  }
  eq(c.join(), 19800, "ring");
  const ref = { cur: { v: 0, list: [] as number[] } };
  fork(4, t => {
    for (let i = 0; i < 50;) {
      const o = Atomics.load(ref, "cur");
      eq(o.v, o.list.length, "cow");
      if (Atomics.compareExchange(ref, "cur", o, { ...o, v: o.v + 1, list: [...o.list, t] }) === o) i++;
    }
  });
  eq(ref.cur.v, 200, "cow2");
  const trie = new Trie(),
    byKey: Record<string, number> = {},
    byId: number[] = [],
    sl = new SpinLock();
  hits = 0;
  journal = "";
  fork(4, t => {
    for (let i = 0; i < 300; i++) {
      let n = trie;
      for (let k = i; k; k >>= 2) {
        const fresh = new Trie();
        n = Atomics.compareExchange(n.kids, k & 3, null, fresh) ?? fresh;
      }
      Atomics.add(n, "count", 1);
      byKey[t + "_" + i] = i;
      if (i & 1) delete byKey[t + "_" + (i - 1)];
      byId[i * 4 + t] = i;
      sl.with(() => {
        hits++;
        journal += t;
      });
    }
  });
  eq(trie.total(), 1200, "trie");
  eq(Object.keys(byKey).length, 600, "keys");
  eq(
    byId.reduce((a, b) => a + b),
    179400,
    "ids",
  );
  eq(hits + journal.length, 2400, "hits");
}
