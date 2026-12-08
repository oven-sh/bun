import { AsyncLocalStorage } from "node:async_hooks";
type T = Promise<number>;
const log: string[] = [];
process.on("exit", () => {
  console.log(log.join("\n"));
});
const as = new AsyncLocalStorage<string>();
const p = (s: unknown): void => {
  log.push(String(s));
};
const th = (o: object): T => o as unknown as T;
async function tick(name: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    p(name + i);
    await null;
  }
}
async function one(k: number): Promise<number> {
  return k;
}
async function show(name: string, make: () => unknown): Promise<void> {
  try {
    const v = await (make() as T);
    p(name + " = " + (typeof v === "object" && v !== null ? Object.keys(v as object).join() : String(v)));
  } catch (e) {
    p(name + " ! " + (e instanceof Error ? e.name + ":" + e.message : String(e)));
  }
}
class C {
  constructor(public k: number) {}
  then(f: (v: number) => void, r: (e: unknown) => void): void {
    p("C.then " + this.k + " " + typeof f + " " + typeof r + " " + f.length + r.length);
    f(this.k);
  }
}
class D extends C {
  then(f: (v: number) => void, r: (e: unknown) => void): void {
    r(new TypeError("D" + this.k));
    f(1);
  }
}
class G {
  get then(): (f: (v: number) => void) => void {
    p("get then");
    return f => f(7);
  }
}
class S extends Promise<number> {
  then<A, B>(
    f?: ((v: number) => A | PromiseLike<A>) | null,
    r?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    p("S.then");
    return super.then(f, r);
  }
}
const shapes: [string, () => unknown][] = [
  [
    "literal",
    () => ({
      then(f: (v: number) => void) {
        f(1);
      },
    }),
  ],
  ["arrow", () => ({ then: (f: (v: number) => void) => f(2) })],
  ["class", () => new C(3)],
  ["derived rejects", () => new D(4)],
  ["getter", () => new G()],
  [
    "getter throws",
    () => ({
      get then(): number {
        throw new RangeError("g");
      },
    }),
  ],
  [
    "throws",
    () => ({
      then() {
        throw new Error("t");
      },
    }),
  ],
  [
    "throws a number",
    () => ({
      then() {
        throw 12;
      },
    }),
  ],
  [
    "throws undefined",
    () => ({
      then() {
        throw undefined;
      },
    }),
  ],
  [
    "throws after resolve",
    () => ({
      then(f: (v: number) => void) {
        f(5);
        throw new Error("late");
      },
    }),
  ],
  [
    "throws after reject",
    () => ({
      then(_f: unknown, r: (v: unknown) => void) {
        r("r");
        throw new Error("late");
      },
    }),
  ],
  [
    "resolves twice",
    () => ({
      then(f: (v: number) => void, r: (v: unknown) => void) {
        f(6);
        f(7);
        r(8);
      },
    }),
  ],
  [
    "rejects then resolves",
    () => ({
      then(f: (v: number) => void, r: (v: unknown) => void) {
        r("x");
        f(7);
      },
    }),
  ],
  [
    "nested",
    () => ({
      then(f: (v: unknown) => void) {
        f({
          then(g: (v: number) => void) {
            p("inner");
            g(9);
          },
        });
      },
    }),
  ],
  [
    "nested throws",
    () => ({
      then(f: (v: unknown) => void) {
        f({
          then() {
            throw new Error("inner");
          },
        });
      },
    }),
  ],
  [
    "resolves with promise",
    () => ({
      then(f: (v: unknown) => void) {
        f(one(10));
      },
    }),
  ],
  [
    "resolves with rejected",
    () => ({
      then(f: (v: unknown) => void) {
        f(Promise.reject(new Error("rp")));
      },
    }),
  ],
  [
    "resolves with itself",
    () => {
      let n = 0;
      const o: { then(f: (v: unknown) => void): void } = {
        then(f: (v: unknown) => void) {
          if (n++ < 3) f(o);
          else f(11);
        },
      };
      return o;
    },
  ],
  [
    "async then",
    () => ({
      async then(f: (v: number) => void) {
        p("a1");
        f(12);
        await null;
        p("a2");
      },
    }),
  ],
  [
    "async then waits",
    () => ({
      async then(f: (v: number) => void) {
        const v = await one(13);
        f(v);
      },
    }),
  ],
  [
    "later",
    () => ({
      then(f: (v: number) => void) {
        queueMicrotask(() => {
          p("later");
          f(14);
        });
      },
    }),
  ],
  [
    "timer",
    () => ({
      then(f: (v: number) => void) {
        setTimeout(() => f(15), 1);
      },
    }),
  ],
  [
    "by then",
    () => ({
      then(f: (v: number) => void) {
        Promise.resolve(16).then(f);
      },
    }),
  ],
  [
    "bound",
    () => ({
      then: function (this: number, f: (v: number) => void) {
        f(this);
      }.bind(17 as unknown as object & number),
    }),
  ],
  [
    "native then",
    () => {
      const q = Promise.resolve(18);
      return { then: q.then.bind(q) };
    },
  ],
  [
    "proxy",
    () =>
      new Proxy(
        {
          then(f: (v: number) => void) {
            f(19);
          },
        },
        {
          get(t, k, r) {
            p("trap " + String(k));
            return Reflect.get(t, k, r);
          },
        },
      ),
  ],
  [
    "proxy function",
    () => ({
      then: new Proxy(function (f: (v: number) => void) {
        f(20);
      }, {}),
    }),
  ],
  ["not callable", () => ({ then: 5, a: 1 })],
  ["null then", () => ({ then: null, b: 1 })],
  ["undefined then", () => ({ then: undefined, c: 1 })],
  [
    "deleted",
    () => {
      const o: { then?: (f: (v: number) => void) => void; d: number } = {
        then(f) {
          f(1);
        },
        d: 1,
      };
      delete o.then;
      return o;
    },
  ],
  [
    "added",
    () => {
      const o: { [k: string]: unknown } = { e: 1 };
      o["th" + "en"] = (f: (v: number) => void) => f(21);
      return o;
    },
  ],
  [
    "inherited",
    () =>
      Object.create({
        then(f: (v: number) => void) {
          f(22);
        },
      }),
  ],
  [
    "null prototype",
    () =>
      Object.assign(Object.create(null), {
        then(f: (v: number) => void) {
          f(23);
        },
      }),
  ],
  [
    "function",
    () =>
      Object.assign(() => 1, {
        then(f: (v: number) => void) {
          f(24);
        },
      }),
  ],
  [
    "array",
    () =>
      Object.assign([1, 2], {
        then(f: (v: number) => void) {
          f(25);
        },
      }),
  ],
  ["subclass", () => new S(r => r(26))],
  [
    "this",
    () => ({
      k: 27,
      then(this: { k: number }, f: (v: number) => void) {
        f(this.k);
      },
    }),
  ],
  [
    "arguments",
    () => ({
      then() {
        p("args " + arguments.length);
        (arguments[0] as (v: number) => void)(28);
      },
    }),
  ],
  [
    "deep",
    () => ({
      then(f: (v: number) => void) {
        const d = (n: number): number => (n === 0 ? 0 : 1 + d(n - 1));
        f(d(200));
      },
    }),
  ],
  [
    "overflow",
    () => ({
      then() {
        const d = (n: number): number => 1 + d(n + 1);
        d(0);
      },
    }),
  ],
  [
    "calls async",
    () => ({
      then(f: (v: number) => void) {
        one(1).then(() => p("in between"));
        f(29);
      },
    }),
  ],
  ["constructor", () => ({ then: class {} })],
];
for (const [name, make] of shapes) await show(name, make);
for (const [name, make] of shapes) {
  const t = tick("t", 6);
  await show(name, make);
  await t;
}
async function loop(n: number): Promise<number> {
  let t = 0;
  for (let k = 0; k < n; k++)
    t =
      (t +
        (await th({
          then(f: (v: number) => void): void {
            f(k);
          },
        }))) |
      0;
  return t;
}
async function loopCatch(n: number): Promise<number> {
  let t = 0;
  for (let k = 0; k < n; k++) {
    try {
      t =
        (t +
          (await th({
            then(f: (v: number) => void): void {
              if (k % 3 === 0) throw new Error("k" + k);
              f(k);
            },
          }))) |
        0;
    } catch (e) {
      t = (t + (e as Error).message.length) | 0;
    } finally {
      t = (t + 1) | 0;
    }
  }
  return t;
}
const all = await Promise.all([loop(300), loop(7), loopCatch(300), tick("x", 4), loop(50)]);
p(all.join());
async function* gen(n: number): AsyncGenerator<number> {
  for (let k = 0; k < n; k++) yield await th(new C(k));
}
for await (const v of gen(3)) p("gen " + v);
async function* genThen(): AsyncGenerator<unknown> {
  yield th({
    then(f: (v: number) => void) {
      f(31);
    },
  });
  try {
    yield th({
      then() {
        throw new Error("y");
      },
    });
  } catch (e) {
    p("caught " + (e as Error).message);
  }
}
try {
  for await (const v of genThen()) p("genThen " + String(v));
} catch (e) {
  p("out " + (e as Error).message);
}
for await (const v of [
  th({
    then(f: (v: number) => void) {
      f(32);
    },
  }),
  one(33),
])
  p("arr " + v);
async function returns(): Promise<number> {
  return th({
    then(f: (v: number) => void) {
      f(34);
    },
  });
}
p(await returns());
p(
  (
    await Promise.all([
      th(new C(1)),
      one(2),
      3,
      th({
        then(f: (v: number) => void) {
          f(4);
        },
      }),
    ])
  ).join(),
);
p(
  JSON.stringify(
    await Promise.allSettled([
      th(new D(1)),
      one(2),
      th({
        then() {
          throw 3;
        },
      }),
    ]),
  ).length,
);
p(
  await Promise.race([
    th({
      then(f: (v: number) => void) {
        f(5);
      },
    }),
    one(6),
  ]),
);
p(
  await Promise.any([
    th({
      then() {
        throw 3;
      },
    }),
    one(6),
  ]),
);
async function context(name: string, n: number): Promise<void> {
  await as.run(name, async () => {
    for (let k = 0; k < n; k++) {
      const v = await th({
        then(f: (v: number) => void) {
          p(name + " in " + as.getStore());
          f(k);
        },
      });
      p(name + v + " " + as.getStore());
    }
  });
  p(name + " out " + as.getStore());
}
await Promise.all([context("A", 4), context("B", 3), loop(3), tick("y", 3)]);
await as.run("outer", async () => {
  const v = await th({
    then(f: (v: number) => void) {
      as.run("inside", () => f(41));
    },
  });
  p(v + " " + as.getStore());
});
let resolveLater: ((v: number) => void) | null = null;
async function waits(): Promise<number> {
  return await th({
    then(f: (v: number) => void) {
      resolveLater = f;
    },
  });
}
const w = waits();
await tick("z", 3);
resolveLater!(51);
resolveLater!(52);
p(await w);
async function garbage(n: number): Promise<number> {
  let t = 0;
  for (let k = 0; k < n; k++) {
    const big = new Array<number>(200).fill(k);
    t =
      (t +
        (await th({
          big,
          then(this: { big: number[] }, f: (v: number) => void): void {
            f(this.big[7]!);
          },
        })) +
        big.length) |
      0;
  }
  return t;
}
p(await garbage(500));
p(await as.run("g", () => garbage(300)));
p("end");
