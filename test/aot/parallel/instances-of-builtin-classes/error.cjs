"use strict";
let hits = 0;
class Failure extends Error {
  constructor(m) {
    super(m);
    this.code = 7;
  }
}
class K {
  constructor(a) {
    this.a = a;
  }
}
class L extends K {}
class N {
  constructor(a) {
    this.a = a;
  }
}
class Bag extends Map {}
function F() {
  this.f = 1;
}
const B = K.bind(null),
  BM = Map.bind(null),
  P = new Proxy(Map, {
    get(t, k, r) {
      hits += 10;
      return Reflect.get(t, k, r);
    },
  }),
  H = {
    [Symbol.hasInstance](x) {
      hits += 100;
      if (x && typeof x === "object" && "a" in x) x.a = 99;
      return !!x;
    },
  };
function show(v) {
  return v === undefined ? "u" : v === null ? "n" : typeof v;
}

const made = [];
for (let i = 0; i < 33; i++) {
  const k = i;
  made.push(
    [
      { a: 1, b: i },
      [i],
      new Map([[i, 1]]),
      new Set([i]),
      new Date(i),
      /x/,
      new Error("e" + i),
      new TypeError("t"),
      new Failure("f"),
      new K(i),
      new L(i),
      new N(i),
      Object.create(null),
      Object.create(Map.prototype),
      Object.create(K.prototype),
      () => i,
      K,
      Map,
      i,
      "t",
      null,
      undefined,
      Promise.resolve(i),
      new Proxy({ a: 2 }, {}),
      new Proxy(
        {},
        {
          getPrototypeOf() {
            hits++;
            return Error.prototype;
          },
        },
      ),
      Object.setPrototypeOf({ a: 3 }, Date.prototype),
      new Bag([[1, i]]),
      new Uint8Array(2),
      Symbol.iterator,
      5n,
      new URL("http://x/"),
      new F(),
      Object.freeze({ a: 4 }),
    ][k],
  );
}
function loop(list) {
  const r = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    let x;
    try {
      x = p instanceof Error;
    } catch (e) {
      x = e.constructor.name;
    }
    r.push(i, x, show(p), p && typeof p === "object" ? p.a : 0);
  }
  return r.join();
}
function narrow(list) {
  const r = [];
  for (const p of list) {
    try {
      if (p instanceof Error) r.push("y", typeof p.size, p.a, p.code, p.length);
      else r.push("n", p == null ? 0 : p.a);
    } catch (e) {
      r.push(e.constructor.name);
    }
  }
  return r.join();
}
const points = [];
for (let i = 0; i < 8; i++) points.push({ x: i, y: i & 1 ? "t" : i, z: null });
function records(n) {
  let s = 0;
  const r = [];
  for (let i = 0; i < n; i++) {
    const p = points[i & 7];
    let x;
    try {
      x = p instanceof Error;
    } catch (e) {
      x = e.message;
    }
    s += p.x;
    if (typeof p.y === "number") s += p.y;
    if (x === true) s += 1000;
    r.push(x, p.z, Object.keys(p).length);
    p.z = i;
  }
  return s + r.join();
}
const ks = [new K(1), new L(2), new N(3)];
function objects(n) {
  const r = [];
  for (let i = 0; i < n; i++) {
    const p = ks[i % 3];
    let x;
    try {
      x = p instanceof Error;
    } catch (e) {
      x = e.constructor.name;
    }
    r.push(x, p.a);
    p.a = i;
  }
  return r.join();
}
console.log(loop(made));
console.log(narrow(made));
console.log(records(9));
console.log(objects(7));
console.log(
  made
    .map(p => {
      try {
        return p instanceof Error ? 1 : 0;
      } catch (e) {
        return "!";
      }
    })
    .join(""),
);
console.log(hits);
