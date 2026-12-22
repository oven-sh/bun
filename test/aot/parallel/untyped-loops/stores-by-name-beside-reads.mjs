let T = process.argv.length;
const get = o => o.n,
  set = (o, v) => {
    o.n = v;
  };
let G = JSON.parse('{"n":0}');
const show = v => {
  try {
    return Object.is(v, -0) ? "-0" : typeof v === "object" && v !== null ? "o" : typeof v + ":" + String(v);
  } catch (e) {
    return "E";
  }
};
const dump = o => {
  try {
    return Object.keys(o)
      .map(
        k =>
          k +
          "=" +
          (Array.isArray(o[k]) || ArrayBuffer.isView(o[k]) ? [...o[k]].slice(0, 9).map(show).join() : show(o[k])),
      )
      .join(";");
  } catch (e) {
    return "D";
  }
};
class H {
  constructor(l) {
    this.n = 1;
    this.m = 2.5;
    this.l = l;
    this.x = "h";
    this.q = { n: 1 };
  }
}
class A {
  get n() {
    T++;
    return this.a | 0;
  }
  set n(v) {
    T += 2;
    this.a = v;
  }
  constructor(l) {
    this.l = l;
    this.m = 1;
  }
}
class S extends H {
  set m(v) {
    T++;
  }
  get m() {
    return 7;
  }
}
const HOLD = [
  l => Object.assign(JSON.parse('{"n":0,"m":3,"x":1.5,"q":{"n":2}}'), { l }),
  l => ({ n: 1, m: 2, l, x: "y", q: { n: 3 } }),
  l => new H(l),
  l => Object.assign(Object.create({ n: 4, m: 5 }), { l, q: { n: 0 } }),
  l => new A(l),
  l => Object.freeze({ n: 1, m: 2, l, x: 3, q: {} }),
  l => Object.assign([1, 2], { n: 0, m: 1, l, q: { n: 1 } }),
  l => Object.assign(() => 1, { n: 0, m: 2, l, q: {} }),
  l => new Proxy({ n: 0, m: 1, l, q: {} }, {}),
  l => Object.assign(Object.create(null), { m: 1, n: 2, l, x: 0, q: { n: 1 } }),
  l => new S(l),
  l => {
    const o = {};
    for (let i = 0; i < 70; i++) o["k" + i] = i;
    o.n = 1;
    o.m = 2;
    o.l = l;
    o.q = { n: 5 };
    return o;
  },
  l => ({ m: 1.5, n: 2.5, l, q: { n: 0.5 } }),
];
function f0(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  for (let w = 0; w < 2; w++)
    for (let i = 0; i < 8; i++) {
      if (v > 3) G.n = s;
      s += o.q.n | 0;
    }
  return show(s) + show(t) + out.map(show).join();
}
function f1(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  let i = 0;
  do {
    p.q.n = i;
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f2(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  for (let i = 0; i < 9; i++) {
    set(G, i);
    o[key] = s;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f3(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
    q.n = p.n + 1;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f4(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
    if (i === 6) o.fresh = i;
    o.n = i;
    G.n++;
    q.n++;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f5(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  let i = 0;
  do {
    s += G[kx];
    o.l[i & 7] = G[key];
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f6(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  for (let i = 0; i < 9; i++) {
    if (get(o) === o[key]) s++;
    s++;
    set(p, i);
  }
  return show(s) + show(t) + out.map(show).join();
}
function f7(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  for (let i = 0; i < 9; i++) {
    o.n = i;
    o.x = p.l[i & 7];
    s += q[kx];
    q.l[i & 7] = p.l[i & 7];
  }
  return show(s) + show(t) + out.map(show).join();
}
function f8(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  try {
    for (let i = 0; i < 9; i++) {
      if (q.n > 100) break;
      o.n++;
      o.m--;
      out.push(q.m);
    }
  } catch (e) {
    s += 1000;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f9(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  let i = 0;
  do {
    q.n = i;
    if (i * 0.5 === i) s++;
    out.push(G.x);
    s++;
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f10(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  let i = 0;
  do {
    q.m--;
    if (get(o) > 3) q.n = s;
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f11(o, p, v, key, kx, c) {
  let s = 0,
    t = "",
    q = o;
  const out = [];
  for (let i = 0; i < 20; i++) {
    o.m = s;
  }
  return show(s) + show(t) + out.map(show).join();
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11 },
  lists = [
    () => [1, , 3],
    () => [1, 2, 3, 4, 5, 2147483647, 1e9, 8],
    () => [1, 2, 3, 4, 5, 6, 7, 8],
    () => [0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5],
    () => undefined,
    () => new Uint8Array(8).fill(3),
  ],
  vs = [1, 2.5, "q", undefined, 2147483647, [9, 9]],
  ks = ["n", "m", "l", "x", "zz", 0],
  cs = [
    o => {},
    o => {
      o.n = 50;
    },
    o => {
      T++;
    },
    o => {
      o.l = [0];
    },
  ];
let W = 0;
for (const f in fs)
  for (const k of lists)
    for (let z = 0; z < 8; z++) {
      let a, o, p;
      W++;
      try {
        o = HOLD[z ? W % HOLD.length : 0](k());
        p = z === 3 || z === 6 ? o : HOLD[(W + z) % HOLD.length](z & 1 ? o.l : lists[W % 6]());
        G = z & 2 ? o : p;
        a = fs[f](o, p, vs[W % 6], ks[z % 6], ks[(W + z) % 6], cs[W % 4]);
      } catch (e) {
        a = e.name;
      }
      console.log(f, z, a, T, dump(o), dump(p));
    }
