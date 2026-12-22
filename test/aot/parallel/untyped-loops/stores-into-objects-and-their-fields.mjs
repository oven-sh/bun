let T = process.argv.length;
const some = T > 99 ? "" : "{";
const T1 = some + '"n":0,"m":3,"x":1.5}',
  T2 = some + '"x":"h","m":2.5,"n":"t"}',
  T3 = some + '"q":1,"l":2,"n":7,"m":8,"x":9,"a":1,"b":2,"c":3,"d":4}',
  LK = T > 99 ? "" : "l",
  QK = T > 99 ? "" : "q",
  NK = T > 99 ? "" : "n";
const parse = text => JSON.parse(text);
const get = o => o.n,
  set = (o, v) => {
    o.n = v;
  };
let G = parse(T1);
let heard = 0;
const show = v => {
  try {
    return Object.is(v, -0)
      ? "-0"
      : typeof v === "object" && v !== null
        ? "o"
        : typeof v === "function"
          ? "f"
          : typeof v + ":" + String(v);
  } catch (e) {
    return "E";
  }
};
const dump = (o, depth = 2) => {
  try {
    return Object.keys(o)
      .filter(k => k.length < 3 || k === "fresh")
      .map(
        k =>
          k +
          "=" +
          (Array.isArray(o[k]) || ArrayBuffer.isView(o[k])
            ? [...o[k]].slice(0, 9).map(show).join()
            : k === QK && depth
              ? "{" + dump(o[k], depth - 1) + "}"
              : show(o[k])),
      )
      .join(";");
  } catch (e) {
    return "D";
  }
};
const accessor = (o, key) =>
  Object.defineProperty(o, key, {
    get() {
      heard++;
      return 4;
    },
    set(x) {
      heard += 10;
    },
    configurable: true,
    enumerable: true,
  });
const many = o => {
  for (let i = 0; i < 80; i++) o["k" + i] = i;
  delete o.k7;
  return o;
};
const BARE = [
  () => parse(T1),
  () => parse(T1),
  () => parse(T1),
  () => parse(T2),
  () => parse(T3),
  () => Object.freeze(parse(T1)),
  () => Object.defineProperty(parse(T1), NK, { writable: false }),
  () => accessor(parse(T1), NK),
  () => Object.create(parse(T1)),
  () => Object.create(accessor(parse(T1), NK)),
  () => Object.assign(Object.create(null), parse(T1)),
  () => Object.assign([1, 2], parse(T1)),
  () => Object.assign(() => 1, parse(T1)),
  () => new Proxy(parse(T1), {}),
  () =>
    new Proxy(parse(T1), {
      set(x, k, y) {
        heard += 3;
        x[k] = y;
        return true;
      },
    }),
  () => many(parse(T1)),
  () => Object.assign(new Map(), parse(T1)),
  () => {
    const o = parse(T1);
    Object.create(o);
    return o;
  },
  () => {
    const o = parse(T1);
    delete o[NK];
    o[NK] = 6;
    return o;
  },
  () => Object.preventExtensions(parse(T2)),
  () => Object.assign(new Error("e"), parse(T2)),
];
const SHARED = parse(T1);
const Q = [
  z => BARE[0](),
  z => BARE[z % BARE.length](),
  z => SHARED,
  z => undefined,
  z => 5,
  z => "text",
  z => null,
  z => BARE[(z * 7) % BARE.length](),
];
const make = (z, l) => {
  const o = BARE[z % BARE.length]();
  try {
    o[LK] = l;
  } catch (e) {}
  try {
    o[QK] = z % 11 === 3 ? o : Q[z % 5 ? 0 : z % Q.length](z);
  } catch (e) {}
  if (z % 13 === 4)
    try {
      accessor(o, QK);
    } catch (e) {}
  return o;
};
function f0(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  try {
    for (let i = 0; i < w; i++) {
      if (i === 2) h = p;
      G.m = undefined;
    }
  } catch (e) {
    s += 1000;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f1(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  try {
    for (let z = 0; z < 2; z++)
      for (let i = 0; i < w; i++) {
        h.n = p.n;
      }
  } catch (e) {
    s += 1000;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f2(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  for (let i = 0; i < 9; i++) {
    s += "t" + i;
    o.q.m = v;
    G.q.n = o.x;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f3(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  for (let i = 0; i < 9; i++) {
    if (i === 6) o.fresh = i;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f4(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  for (let i = 0; i < w; i++) {
    t += p[key];
    h.n += o.q.n + 1;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f5(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  for (let i = 0; i < w; i++) {
    if (o.q.n > 100) break;
    if (o.n > 100) break;
  }
  return show(s) + show(t) + out.map(show).join();
}
function f6(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  let i = 0;
  do {
    G.q.m = i > 4;
    s += 2;
    s++;
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f7(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  let i = 0;
  do {
    p.q[key] = i > 4;
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f8(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  let i = 0;
  do {
    if (i === 3) Object.freeze(h);
    if (i === 5) G = p;
    if (i === 6) p.q = o;
    p.q.m--;
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f9(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  let i = 0;
  do {
    if (i === 4) delete G.q.m;
  } while (++i < 9);
  return show(s) + show(t) + out.map(show).join();
}
function f10(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
    s += 2;
    if (i === 3) Object.freeze(p.q);
  }
  return show(s) + show(t) + out.map(show).join();
}
function f11(o, p, v, key, kx, c, w) {
  let s = 0,
    t = "",
    h = o;
  const out = [];
  try {
    for (let i = 8; i >= 0; i--) {
      out.push(o.l[i & 7]);
      if (o > 3) G.q.n = s;
      p.q.n += s;
      s += 2;
    }
  } catch (e) {
    s += 1000;
  }
  return show(s) + show(t) + out.map(show).join();
}
const fs = [f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11],
  lists = [
    () => new Int32Array([1, 2, 3, 4, 5, 6, 7, 8]),
    () => undefined,
    () => [1, 2, 3, 4, 5, 6, 7, 8],
    () => [parse(T1), 2, 3, 4, 5, 6, 7, 8],
    () => ["a", "b", "c", "d", "e", "f", "g", "h"],
  ],
  vs = [1, 2.5, "q", undefined, 2147483647, parse(T2), null, true],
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
    o => {
      o.q = SHARED;
    },
  ];
let W = 0;
for (let f = 0; f < fs.length; f++)
  for (const k of lists)
    for (let z = 0; z < 14; z++) {
      let a, o, p;
      W++;
      try {
        const u = z < 5 ? 0 : W;
        o = make(u, k());
        p = z === 3 || z === 6 ? o : make(z & 1 ? W * 3 : 0, z & 2 ? o.l : lists[W % lists.length]());
        G = z & 2 ? o : p;
        a = fs[f](o, p, vs[W % vs.length], ks[z % 6], ks[(W + z) % 6], cs[W % cs.length], [9, 0, 1, 4, 20][z % 5]);
      } catch (e) {
        a = e.name;
      }
      console.log(f, z, a, T, heard, dump(o), dump(p));
    }
