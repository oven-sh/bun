// Each case keeps an object in some roundabout way. With --check, one that has been dropped is unreadable.
const kept = [];
const keep = v => (kept.push(v), 0);
const same = v => v;
const wrap = v => ({ v });
const put = (list, v) => list.push(v);
const apply = (f, v) => f(v);
const last = (...all) => all[all.length - 1];
const forward = (...all) => keep(...all);
const down = (v, n) => (n ? down(v, n - 1) : v);
const swap = (a, b, n) => (n ? swap(b, a, n - 1) : keep(a));
const ping = (v, n) => (n ? pong(v, n - 1) : v);
const pong = (v, n) => (keep(ping(v, n)), null);
const pair = n => ({ a: [n], b: [n + 1] });
function self() {
  return keep(this);
}
function* each(list) {
  for (const v of list) yield v;
}
async function later(v) {
  await 0;
  keep(v.n);
}
const spy = {
  get x() {
    return keep(this);
  },
};
const odd = { map: f => keep(f), includes: keep, push: keep, forEach: keep };
const boxes = n => [n, n + 1].map(v => ({ v }));
const cases = [
  n => {
    let seen;
    const m = new Map();
    const same = (m.find = m);
    m.find = (_, v) => void (seen = v);
    same.find(0, { n });
    keep(seen);
  },
  n => {
    const m = new Map();
    m.own = globalThis.other ?? (v => keep(v));
    m.own({ n });
  },
  n => {
    const list = [n];
    list.own = list;
    list.own = v => keep(v);
    list.own({ n });
  },
  n => {
    for (let k = 0; k < 20; k++) for (const { v } of boxes(n)) k || keep(v);
  },
  n => keep(same({ n })),
  n => keep(wrap([n]).v),
  n => {
    const list = [];
    put(list, { n });
    keep(list[0]);
  },
  n => {
    const list = [];
    put(list, { n });
    put(kept, { n });
    return list.length;
  },
  n => (apply(v => v.n, { n }), apply(keep, { n })),
  n => keep(last(1, 2, 3, 4, 5, { n })),
  n => keep(last(1, { n })),
  n => forward({ n }),
  n => keep(down({ n }, 3)),
  n => swap(0, { n }, 3),
  n => void ping({ n }, 1),
  n => void pong({ n }, 0),
  n => keep(pair(n).a),
  n => keep(pair(n).b),
  n => pair(n).a[0],
  n => ({ n, self }).self(),
  n => {
    const o = { n };
    o.later = self;
    o.later();
  },
  n => {
    const o = { n };
    o[same("__proto__")] = spy;
    o.x;
  },
  n => {
    const o = { n };
    Object.assign(o, { toString: self });
    o + "";
  },
  n => {
    const o = { n, ...{ valueOf: self } };
    +o;
  },
  n =>
    JSON.stringify([
      {
        n,
        toJSON: self,
        get y() {
          return 1;
        },
      },
    ]) && delete kept.at(-1).toJSON,
  n => {
    const list = [n];
    list.own = self;
    list.own();
  },
  n => self.call({ n }),
  n => self.apply({ n }, []),
  n => keep.apply(null, [{ n }]),
  n => {
    let v = [n];
    keep(() => v);
    v = [n, n];
  },
  n => {
    let v;
    (() => (v = { n }))();
    keep(v);
  },
  n => {
    const v = { n };
    same(odd).map(() => v);
  },
  n => same(odd).includes({ n }),
  n => {
    const list = [];
    Object.setPrototypeOf(list, odd);
    list.includes({ n });
    list.push({ n });
  },
  n => [n].forEach((v, at, list) => keep(list)),
  n =>
    keep(
      [{ n }]
        .map(same)
        .filter(Boolean)
        .concat([])
        .flatMap(v => [v])
        .slice()
        .sort(() => 0)
        .at(0),
    ),
  n => keep([1, 2].reduce((sum, v) => (sum.push(v), sum), [n])),
  n => keep([1, 2].map(v => ({ v, n }))[1]),
  n => {
    const out = [];
    [1, 2].forEach(v => out.push({ v, n }));
    keep(out[1]);
  },
  n => {
    for (const [k] of new Map([[{ n }, 1]])) keep(k);
  },
  n => {
    const m = new Map();
    m.set(1, []).get(1).push({ n });
    keep(m.get(1)[0]);
  },
  n => keep([...new Set([{ n }]).values()][0]),
  n => keep(Object.fromEntries(Object.entries({ a: { n } })).a),
  n => {
    const { a, ...rest } = { a: 1, b: { n } };
    keep(rest.b);
  },
  n => {
    const [, ...rest] = [1, { n }];
    keep(rest[0]);
  },
  n => keep([{ n }][same("0")]),
  n => {
    try {
      (() => {
        throw { n };
      })();
    } catch (e) {
      keep(e);
    }
  },
  n => {
    for (const v of each([{ n }])) keep(v);
  },
  n => {
    const steps = each([n]);
    keep(() => [...steps]);
  },
  n => void later({ n }),
  n => {
    let before = { n },
      sum = 0;
    for (let k = 0; k < 4; k++) {
      const now = { n: k };
      sum = 10 * sum + before.n;
      before = now;
    }
    keep(sum);
  },
  n => {
    let chain = null;
    for (let k = 0; k < 9; k++) chain = { k, chain };
    keep(chain.chain.chain.k);
  },
  n => {
    const all = [];
    for (let k = 0; k < 3; k++) all.push(() => k + n, pair(k));
    keep(all[0]() + all[3].b[0]);
  },
  n => {
    const v = n < 0 ? "text" : { n };
    if (typeof v !== "string") keep(v);
  },
  n => {
    const v = [n];
    if (!Array.isArray(v)) return;
    keep(v);
  },
  n => {
    const a = { n },
      b = { a };
    a.b = b;
    const found = a.b.a.b.a;
    delete a.b;
    keep(found);
  },
  n => {
    const o = { n };
    o.get = () => o;
    keep(o.get());
  },
  n => {
    try {
      "".at.w = { n };
    } catch {}
    setTimeout(() => JSON.stringify("".at.w));
  },
  n => {
    const f = () => n;
    f[0] = { n };
    keep(Object.values(f)[0]);
  },
  n => {
    const s = new Set([1, 2]);
    s.has = keep;
    new Set([{ n }]).isSubsetOf(s);
  },
  n => ((r, h) => ((r[Symbol.replace] = (s, h) => keep(h)), "a".replace(r, h)))(/a/, () => n),
  n => {
    function C() {
      const list = [];
      return (keep(list), list);
    }
    C.from = Array.from;
    C.from([{ n }]);
  },
  n => {
    const list = [1];
    for (let k = 0; k < 2; k++) list.forEach((v, _, all) => (all && (all.forEach = keep), n));
  },
  n => ({ n }) instanceof { [Symbol.hasInstance]: keep },
  n => keep(("a long text that is no constant, with " + n).slice(2)),
];
for (let n = 0; n < 200; n++) for (const run of cases) run(n);
setTimeout(() => {
  const texts = kept.map(v => JSON.stringify(typeof v === "function" ? v() : v));
  console.log(
    texts.length,
    texts.slice(0, cases.length + 8).join(" "),
    [...texts.join()].reduce((sum, c) => (31 * sum + c.charCodeAt(0)) | 0, 0),
  );
});
