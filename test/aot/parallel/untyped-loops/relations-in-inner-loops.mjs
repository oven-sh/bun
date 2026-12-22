let T = process.argv.length,
  C = 0;
const A = [];
function* GEN() {
  try {
    yield 2;
    yield 1;
    yield 3;
  } finally {
    T += 100;
  }
}
function f() {
  C++;
}
const show = v => {
  try {
    return Object.is(v, -0)
      ? "-0"
      : Array.isArray(v)
        ? "[" + v.map(show).join() + "]"
        : typeof v === "object" && v !== null
          ? "o"
          : typeof v + ":" + String(v);
  } catch (e) {
    return "E";
  }
};
function f0(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  try {
    for (const v of x) {
      const u = v;
      for (let j = 0; j < y.length && j < 6; j++) {
        if (q.k >= 2) {
          out[out.length] = v;
        }
        if (q.k > s) {
          s = s + y[j];
        }
      }
      {
        let j = -1;
        while (++j < 4) {
          if (y[j] > y[j]) {
            out[out.length] = v;
          }
        }
      }
    }
  } catch (e) {
    s += 1000;
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f1(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const v of x) {
    for (let j = 0; j < y.length && j < 6; j++) {
      if (v.length >= 1.5) k = j;
      else s++;
      if (v.length < v.length) {
        return show(s);
      }
      if (v >= y[j].length) {
        z[j] = y[j];
      }
    }
    i++;
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f2(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const [i0, v] of Object.entries(x)) {
    for (let j = 0; j < y.length && j < 6; j++) {
      if (y[j] === z[j]) {
        s = s + y[j];
      }
      if (y[j] === y[j].length) {
        f();
      }
      if (y[j].length < y[j]) {
        s = s + y[j];
      }
    }
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f3(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const [i0, v] of Object.entries(x)) {
    s++;
    {
      let j = -1;
      while (++j < 4) {
        continue;
      }
    }
    out.push(v);
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f4(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const v of x) {
    for (let j = 0; j < y.length && j < 6; j++) {
      t += "x";
      k = j;
      if (v.length !== "b") set.add(y[j]);
      else out[out.length] = v;
    }
    i++;
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f5(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  try {
    for (const v of x) {
      s++;
      for (let j = 0; j < y.length && j < 6; j++) {
        if (y[j].length <= 2) {
          A[A.length] = j;
        }
      }
    }
  } catch (e) {
    s += 1000;
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f6(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  try {
    for (const [i0, v] of Object.entries(x)) {
      s++;
      {
        let j = -1;
        while (++j < 4) {
          if (y[j] === q.k) {
            m = y[j];
          }
          if (y[i % 3] > v) {
            continue;
          }
          if (y[j] >= v.length) {
            A.push(y[j]);
          }
        }
      }
      for (let j = 0; j < y.length && j < 6; j++) {
        if (z[j] >= y[j]) {
          s += 2;
        }
        if (q.k < v) {
          q.k = y[j];
        }
        if (v < v) {
          A[A.length] = j;
        }
      }
    }
  } catch (e) {
    s += 1000;
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f7(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const v of x) {
    {
      let j = -1;
      while (++j < 4) {
        if (y[j].length === y[j].length) {
          y[j] = v;
        }
        if (y[j] === v) {
          s++;
        }
        if (y[j] > w) {
          map.set(j, y[j]);
        }
      }
    }
    i++;
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f8(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const [i0, v] of Object.entries(x)) {
    {
      let j = -1;
      while (++j < 4) {
        q.n++;
        if (y[j] === z[j]) {
          k = j;
        }
        if (q.k < z[j]) {
          m = y[j];
        }
      }
    }
    for (let j = 0; j < y.length && j < 6; j++) {
      if (v !== y[j]) f();
      else z[j] = y[j];
      if (y[i % 3] !== q.k) A[A.length] = j;
      else map.set(j, y[j]);
      if (v.length < 1.5) {
        s++;
      }
    }
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
function f9(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const [i0, v] of Object.entries(x)) {
    for (let j = 0; j < y.length && j < 6; j++) {
      if (z[j] < 2) {
        out.push(y[j]);
      }
    }
  }
  return [
    show(s),
    t,
    show(m),
    k,
    out.map(show).join(),
    [...set].map(show).join(),
    map.size,
    z.map(show).join(),
    show(q.k),
    q.n,
    C,
    A.length,
    show(w),
  ].join(" ");
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9 },
  lists = [
    () => JSON.parse('["x","y"]'),
    () => [2147483648, 1],
    () => Object.freeze([2, 1, 3]),
    () => [true, 2],
    () => [1n, 2n],
    () => "cab",
    () => [1.5, 0.5, 2],
    () => [1, , 3],
  ],
  ws = [2, 1.5, "b", undefined, null, 2n, { length: 1 }];
for (const f in fs)
  for (let a = 0; a < lists.length; a++)
    for (let z = 0; z < 4; z++) {
      let r;
      A.length = 0;
      try {
        r = fs[f](
          lists[a](),
          lists[(a + z) % lists.length](),
          [1, 2, 3, 4].slice(0, 1 + z),
          ws[(a + z) % 7],
          JSON.parse('{"k":2,"n":0}'),
        );
      } catch (e) {
        r = e.name;
      }
      console.log(f, a, z, r, T, A.map(show).join());
    }
