const log: string[] = [];
const p = (s: string): void => {
  log.push(s);
};
process.on("exit", () => {
  console.log(log.join("\n"));
});
process.on("unhandledRejection", e => {
  p("unhandled " + show(e));
});
type F = (v?: unknown) => void;
function show(v: unknown): string {
  return v instanceof Error
    ? v.name + ":" + v.message
    : Array.isArray(v)
      ? "[" + v.length + "|" + Array.from(v, show).join(",") + "]"
      : typeof v === "object" && v !== null
        ? "o"
        : typeof v === "function"
          ? "f"
          : String(v);
}
async function one(k: number): Promise<number> {
  return k;
}
async function late(k: number): Promise<number> {
  await null;
  await null;
  return k;
}
async function bad(k: number): Promise<number> {
  if (k >= 0) throw new Error("bad" + k);
  return k;
}
async function badLate(k: number): Promise<number> {
  await null;
  if (k >= 0) throw new TypeError("late" + k);
  return k;
}
class Sub<T> extends Promise<T> {}
class SubThen extends Promise<number> {
  override then<A = number, B = never>(
    a?: ((v: number) => A | PromiseLike<A>) | null,
    b?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    p("subthen");
    return super.then(a, b);
  }
}
function ownThen(k: number): Promise<number> {
  const q = Promise.resolve(k);
  Object.defineProperty(q, "then", {
    value: function (f: F): void {
      p("own" + k);
      f(k + 100);
    },
    configurable: true,
  });
  return q;
}
function ownConstructor(k: number): Promise<number> {
  const q = Promise.resolve(k);
  Object.defineProperty(q, "constructor", {
    get() {
      p("ctor" + k);
      return Promise;
    },
  });
  return q;
}
function thenable(k: number): Promise<number> {
  return {
    then(f: F): void {
      p("th" + k);
      f(k);
    },
  } as unknown as Promise<number>;
}
function getter(k: number): Promise<number> {
  return {
    get then(): unknown {
      p("get" + k);
      return (f: F) => f(k);
    },
  } as unknown as Promise<number>;
}
function throws(k: number): Promise<number> {
  return {
    get then(): unknown {
      throw new RangeError("get" + k);
    },
  } as unknown as Promise<number>;
}
const never = new Promise<number>(() => {});
async function tell(name: string, q: Promise<unknown>): Promise<void> {
  try {
    const v = await q;
    p(name + " = " + show(v));
  } catch (e) {
    p(name + " ! " + show(e));
  }
}
async function tick(name: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    p(name + i);
    await null;
  }
}
async function suite(s: string): Promise<void> {
  const a = Promise.resolve(1),
    r = Promise.reject(new Error("r")),
    d = late(4);
  r.catch(() => {});
  await Promise.all([
    tell(s + "none", Promise.all([])),
    tick(s + "t", 9),
    tell(s + "values", Promise.all([1, "x", null, undefined, true, 2.5])),
  ]);
  await tell(s + "plain", Promise.all([a, a, d, a]));
  await Promise.all([
    tick(s + "u", 9),
    tell(s + "calls", Promise.all([one(1), late(2), one(3), late(4)])),
    tell(s + "mixed", Promise.all([a, 5, one(6), d, thenable(7), getter(8)])),
  ]);
  await Promise.all([
    tick(s + "v", 9),
    tell(s + "rejected", Promise.all([a, r, never])),
    tell(s + "bad", Promise.all([one(1), bad(2), badLate(3)])),
    tell(s + "badLate", Promise.all([never, badLate(3), badLate(4), bad(5)])),
  ]);
  await Promise.all([
    tick(s + "w", 9),
    tell(s + "sub", Promise.all([Sub.resolve(1), new SubThen(f => f(2)), a])),
    tell(s + "own", Promise.all([ownThen(1), a, ownThen(2)])),
    tell(s + "ctor", Promise.all([ownConstructor(1), a])),
  ]);
  await Promise.all([
    tick(s + "x", 9),
    tell(s + "throws", Promise.all([a, throws(1), thenable(2)])),
    tell(s + "object", Promise.all([{ a: 1 }, [1], () => 1, Symbol.iterator.toString()])),
  ]);
  await tell(
    s + "many",
    Promise.all([
      one(0),
      one(1),
      one(2),
      one(3),
      one(4),
      one(5),
      one(6),
      one(7),
      one(8),
      one(9),
      a,
      a,
      one(12),
      one(13),
      one(14),
      one(15),
      one(16),
      one(17),
      one(18),
      one(19),
      one(20),
      one(21),
      one(22),
      one(23),
      one(24),
      one(25),
      one(26),
      one(27),
      one(28),
      one(29),
      one(30),
      one(31),
      one(32),
      one(33),
      a,
      late(35),
      one(36),
      37,
    ]),
  );
  await tell(s + "nested", Promise.all([Promise.all([a, one(2)]), Promise.all([d, a]), Promise.allSettled([a, r])]));
  const got: number[] = await Promise.all([a, one(2), d]);
  got[7] = 9;
  got.push(3);
  p(s + "holes " + got.length + " " + (6 in got) + " " + Object.keys(got).join());
  const spread = [a, d, one(7)];
  await tell(s + "spread", Promise.all([...spread, a]));
  await tell(s + "array", Promise.all(spread));
  await tell(
    s + "settled",
    Promise.allSettled([a, r, bad(1)]).then(x => x.map(y => y.status)),
  );
  await tell(s + "race", Promise.race([never, d, a]));
  await tell(s + "any", Promise.any([r, bad(1), d]));
  let t = 0;
  for (let k = 0; k < 300; k++) {
    const g = await Promise.all([one(k), a, d, late(k)]);
    t += g[0]! + g[1]! + g[2]! + g[3]! + g.length;
  }
  p(s + "loop " + t);
  const big: { v: number[] }[] = [];
  for (let k = 0; k < 200; k++) {
    const g = await Promise.all([Promise.resolve({ v: [k] }), late(k).then(x => ({ v: [x, x] })), { v: [k, k, k] }]);
    big.push(...g);
  }
  p(s + "kept " + big.length + " " + big.reduce((n, o) => n + o.v.length + o.v[0]!, 0));
  let out: Promise<number[]> | null = null;
  {
    const g: number[] = [];
    out = Promise.all([thenable(1), (g.push(1), one(2))]);
  }
  await tell(s + "out", out);
  p(s + "end");
}
await suite("a");
await suite("c");
