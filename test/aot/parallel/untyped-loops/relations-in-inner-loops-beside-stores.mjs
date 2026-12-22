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
  for (const [i0, v] of Object.entries(x)) {
    s++;
    for (let j = 0; j < y.length && j < 6; j++) {
      if (q.k < v.length) {
        out.push(y[j]);
      }
      if (y[j] !== v) {
        q.k = y[j];
      }
      if (v <= w) {
        map.set(j, y[j]);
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
    for (let j = 3; j >= 0; j--) {
      if (y[j] > q.k) {
        out.push(y[j]);
      }
      if (y[j].length >= y[j].length) {
        set.add(y[j]);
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
function f2(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const v of x) {
    s++;
    for (let j = 3; j >= 0; j--) {
      if (w === v.length) {
        w = y[j];
      }
      if (w < y[j].length) {
        q.n++;
      }
      if (y[j].length <= v) {
        q.k = y[j];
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
function f3(x, y, z, w, q) {
  let s = 0,
    t = "",
    m,
    k = 0,
    i = 0;
  const out = [],
    set = new Set(),
    map = new Map();
  for (const v of x) {
    s++;
    for (let j = 0; j < y.length && j < 6; j++) {
      if (y[j].length !== v.length) {
        A[A.length] = j;
      }
      z[j] = w;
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
    s++;
    for (let j = 0; j < y.length && j < 6; j++) {
      if (y[j] >= y[j]) {
        z[j] = y[j];
      }
    }
    {
      let j = -1;
      while (++j < 4) {
        map.set(j, y[j]);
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
      {
        let j = -1;
        while (++j < 4) {
          if (y[j].length > z[j]) {
            continue;
          }
          C++;
          if (w !== z[j]) {
            set.add(y[j]);
          }
        }
      }
      for (let j = 0; j < y.length && j < 6; j++) {
        z[j] = y[j];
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
  for (const v of x) {
    const u = v;
    for (let j = 0; j < y.length && j < 6; j++) {
      if (q.k > w) {
        A.push(y[j]);
      }
      if (v <= q.k) {
        q.k = j;
      }
    }
    {
      let j = -1;
      while (++j < 4) {
        if (v < 2) {
          s = s + y[j];
        }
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
    const u = v;
    for (let j = 0; j < y.length && j < 6; j++) {
      if (y[j] !== z[j]) {
        out.push(j);
      }
      if (v.length > y[j]) {
        z[j] = y[j];
      }
      if (w > w) {
        s = s + y[j];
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
  try {
    for (const v of x) {
      for (let j = 0; j < y.length && j < 6; j++) {
        if (y[j] === y[j].length) A.push(y[j]);
        else out[out.length] = v;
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
function f9(x, y, z, w, q) {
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
      if (y[j].length <= q.k) z[0] = s;
      else break;
      if (y[j] !== 1.5) s += 2;
      else s++;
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
    () => [{ length: 2 }, { length: 1 }],
    () => new Float64Array([2, 1]),
    () => [3, 1, 2, 5],
    () => [NaN, 1, -0],
    () => [
      {
        valueOf() {
          T++;
          return 2;
        },
      },
      1,
    ],
    () => [],
    () => ["ab", "c", "def"],
    () => [1.5, 0.5, 2],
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
