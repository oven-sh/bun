// JSON.stringify() of objects and lists of objects in one another, beside methods, getters and replacers that change what is being written.
class Point {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}
class Told {
  constructor(v) {
    this.v = v;
  }
  toJSON(key) {
    return { told: this.v, key };
  }
}
class Got {
  constructor(v) {
    this.v = v;
  }
  get twice() {
    return this.v * 2;
  }
}
class Maybe {
  constructor(v, has) {
    this.v = v;
    this.toJSON = has ? () => "own " + v : undefined;
  }
}
const say = (name, make) => {
  let text;
  try {
    text = make();
  } catch (error) {
    text = error.name;
  }
  console.log(name, typeof text === "string" && text.length > 300 ? text.length + " " + Bun.hash(text) : text);
};
const four = i => [
  { id: i, name: "n" + i },
  { sku: "x", n: i },
  { id: -i, name: "" },
  { sku: "y", n: 0.5 },
];
say("four", () => JSON.stringify({ total: 4, rows: four(7) }));
say("rows of fours", () => JSON.stringify([{ rows: four(1) }, { rows: four(2) }, { rows: [] }, { rows: [{}] }]));
say("numbers", () =>
  JSON.stringify({
    a: [{ z: -0, n: NaN, i: 1 / 0, j: -1 / 0, big: 2 ** 53, small: 5e-324 }],
    b: [-0, NaN, { c: [-0, NaN] }],
  }),
);
say("absent", () =>
  JSON.stringify({
    a: [{ b: undefined }, undefined, null, { c: null }],
    d: [, { e: 1 }],
    f: [{ g: 1 }, , { h: [, ,] }],
    i: { j: undefined },
  }),
);
say("functions", () => JSON.stringify({ a: [{ f() {}, b: 1 }, () => 1, Symbol("s"), { s: Symbol("t") }] }));
say("wide", () => JSON.stringify({ a: [{ b: "€" }, { c: "\ud800", 'k"ሴ': [{ d: '\n"\\' }] }] }));
say("big integers", () => JSON.stringify({ a: [{ b: 1n }] }));
say("big integers below", () => JSON.stringify({ a: [{ b: 1 }, { c: { d: [{ e: 2n }] } }] }));

say("a method on a prototype, none", () =>
  JSON.stringify({ a: new Point(1, 2), l: [new Point(3, { q: new Point(5, 6) })] }),
);
Point.prototype.toJSON = function () {
  return "P" + this.x;
};
say("a method on a prototype, there", () =>
  JSON.stringify({ a: new Point(1, 2), l: [new Point(3, 4), { q: new Point(5, 6) }] }),
);
delete Point.prototype.toJSON;
say("a method on a prototype, gone", () => JSON.stringify({ a: new Point(1, 2), l: [new Point(3, 4)] }));
say("a method put there by a method", () =>
  JSON.stringify({
    l: [
      new Point(1, 2),
      {
        t: {
          toJSON() {
            Point.prototype.toJSON = () => "late";
            return 1;
          },
        },
      },
      new Point(3, 4),
      { p: [new Point(5, 6)] },
    ],
  }),
);
delete Point.prototype.toJSON;
say("a method taken away by a method", () => {
  Point.prototype.toJSON = () => "early";
  return JSON.stringify({
    l: [
      new Point(1, 2),
      {
        t: {
          toJSON() {
            delete Point.prototype.toJSON;
            return 1;
          },
        },
      },
      new Point(3, 4),
      { p: [new Point(5, 6)] },
    ],
  });
});
say("own methods", () =>
  JSON.stringify({
    l: [new Maybe(1, false), new Maybe(2, true), new Maybe(3, false)],
    m: { n: new Maybe(4, true), o: new Maybe(5, false) },
  }),
);
say("an own method given later", () => {
  const p = new Point(1, 2),
    q = new Point(3, 4),
    r = { l: [p, q], s: { p, q } };
  const before = JSON.stringify(r);
  q.toJSON = () => "Q";
  const there = JSON.stringify(r);
  delete q.toJSON;
  return before + there + JSON.stringify(r);
});
say("told", () => JSON.stringify({ l: [new Told(1), { t: new Told([{ u: new Told(2) }]) }], w: { t: new Told(3) } }));
say("got", () =>
  JSON.stringify({
    l: [
      new Got(1),
      {
        get g() {
          return [{ h: 1 }];
        },
      },
    ],
  }),
);

say("a method that grows its list", () => {
  const l = [
    { a: 1 },
    {
      toJSON() {
        l.push({ b: 2 }, { c: 3 });
        return 0;
      },
    },
    { d: 4 },
  ];
  return JSON.stringify({ l }) + l.length;
});
say("a method that cuts its list", () => {
  const l = [
    { a: 1 },
    {
      toJSON() {
        l.length = 2;
        return 0;
      },
    },
    { d: 4 },
    { e: 5 },
  ];
  return JSON.stringify({ l }) + l.length;
});
say("a getter that changes its list", () => {
  const l = [
    { a: 1 },
    {
      get g() {
        l[2] = { z: [l.length] };
        l.unshift({ y: 1 });
        return 0;
      },
    },
    { d: 4 },
    { e: 5 },
  ];
  return JSON.stringify({ l }) + l.length;
});
say("a getter that changes its holder", () => {
  const o = {
    a: { b: 1 },
    get g() {
      o.c = [{ d: 9 }];
      o.a = 7;
      return o.a;
    },
    c: [{ d: 1 }],
  };
  return JSON.stringify({ o, l: [o] });
});
say("a getter that names the next", () => {
  const n = new Point(1, 2);
  return JSON.stringify({
    l: [
      {
        get g() {
          n.extra = [1];
          n.toJSON = () => "n";
          return 0;
        },
      },
      n,
      { n },
    ],
  });
});

say("cycle in an object", () => {
  const o = { a: { b: null } };
  o.a.b = o;
  return JSON.stringify(o);
});
say("cycle through a list", () => {
  const o = { l: [{ x: 1 }] };
  o.l.push({ o });
  return JSON.stringify(o);
});
say("cycle through lists", () => {
  const l = [{ x: 1 }],
    m = [{ l }];
  l.push({ m });
  return JSON.stringify({ l });
});
say("a list in itself", () => {
  const l = [{ x: 1 }];
  l.push(l);
  return JSON.stringify({ l });
});
say("lists in lists", () =>
  JSON.stringify({
    l: [[[{ a: 1 }], [], [[2, "x"], { b: [] }]], [[], 1], ["\u20ac", [3]], [, 4], [undefined, [null]], new Told([[5]])],
    m: [[[[[]]]]],
    n: [[{ a: 1 }, { a: 2 }], { c: [[{ d: 3 }, { e: 4 }]] }],
  }),
);
say("cycle through lists in lists", () => {
  const l = [[[]]];
  l[0][0].push([l]);
  return JSON.stringify({ l });
});
say("lists of lists deep", () => {
  let l = [1];
  for (let i = 0; i < 3000; i++) l = [l, [i]];
  return JSON.stringify({ l }) + JSON.stringify({ l }, null, 0).length;
});
say("shared, no cycle", () => {
  const s = { q: [{ a: 1 }] };
  return JSON.stringify({ a: s, b: [s, s], c: { s } });
});
for (const depth of [50, 700, 5000, 39000, 41000, 200000]) {
  say("objects deep " + depth, () => {
    let o = { v: 1 };
    for (let i = 0; i < depth; i++) o = { v: o };
    return JSON.stringify(o);
  });
  say("lists deep " + depth, () => {
    let o = { v: 1 };
    for (let i = 0; i < depth; i++) o = { v: [o] };
    return JSON.stringify([o]);
  });
  say("cycle deep " + depth, () => {
    const last = { v: null };
    let o = last;
    for (let i = 0; i < depth; i++) o = { v: [o, { w: i }] };
    last.v = o;
    return JSON.stringify(o);
  });
}

const value = { a: [{ b: 1, c: [{ d: "x" }, [], {}] }, { b: 2 }], e: { f: [{ b: [1, { g: 2 }] }] } };
for (const space of [2, "\t", 0, 12, "--"])
  say("indent " + JSON.stringify(space), () => JSON.stringify(value, null, space));
say("replaced by a function", () =>
  JSON.stringify(value, (k, v) => (k === "c" ? [{ r: 1 }] : typeof v === "number" ? -v : v)),
);
say("replaced by names", () => JSON.stringify(value, ["a", "b", "e", "f"], 1));
say("a replacer that puts a method there", () => {
  const text = JSON.stringify({ l: [new Point(1, 2), { p: new Point(3, 4) }, new Point(5, 6)] }, function (k, v) {
    if (k === "p") Point.prototype.toJSON = () => "put";
    return v;
  });
  delete Point.prototype.toJSON;
  return text;
});

const kinds = [
  i => ({ a: i, b: "t" + i }),
  i => ({ b: i, a: "t" }),
  i => new Point(i, [new Point(1, 2)]),
  i => new Told(i),
  i => [],
  i => [i, [i]],
  i => [{ z: i }],
  i => new Date(1000 * i),
  i => JSON.parse('{"q":' + i + ',"r":[{"s":1}]}'),
  i => {
    const o = { a: i };
    o["extra" + i] = { more: [i] };
    return o;
  },
  i => Object.create({ up: 1 }),
  i => NaN,
  i => 'q"\n' + i,
  i => "€" + i,
  i => Object.freeze({ z: [i] }),
  i => "x".repeat(700 + i),
  i => ({ 1: i, b: { 2: i } }),
  i => {
    const o = { a: 1, b: { c: i } };
    delete o.a;
    return o;
  },
];
let all = "";
for (const a of kinds)
  for (const b of kinds)
    for (const space of [undefined, 1]) {
      all += JSON.stringify({ p: a(1), q: { r: b(2), s: a(3) }, t: [a(4), b(5), a(6), b(7)] }, null, space) + "\n";
      all +=
        JSON.stringify(
          [{ p: [a(1), a(2), b(3)] }, { p: [b(1)] }, { p: [a(1), [b(2)], { w: [a(3), b(4)] }] }],
          null,
          space,
        ) + "\n";
    }
say("kinds in kinds", () => all);
const rows = [];
for (let i = 0; i < 3000; i++)
  rows.push({ id: i, kids: four(i % 90), in: { in: { v: [i / 3, i], s: "y".repeat(i % 200) } } });
say("many", () => JSON.stringify({ rows, again: { rows } }));
