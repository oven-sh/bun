// Keys that are read off arrays (undefined or a number): histograms, updates, rows, invariant keys, filled arrays.
const log = [];
function show(v, d = 0) {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "bigint") return v + "n";
  if (typeof v === "function") return "fn";
  if (typeof v === "symbol") return "sym";
  if (typeof v === "string") return JSON.stringify(v);
  if (d > 2) return "..";
  if (Array.isArray(v)) {
    let s = "[" + v.length + ":",
      n = 0;
    for (const k of Object.keys(v)) {
      if (n++ > 30) break;
      s += k + "=" + show(v[k], d + 1) + ",";
    }
    return s + "]";
  }
  if (ArrayBuffer.isView(v)) return Object.prototype.toString.call(v) + Array.prototype.join.call(v, ",");
  if (typeof v === "object" && v !== null)
    return (
      "{" +
      Object.keys(v)
        .map(k => k + "=" + show(v[k], d + 1))
        .join(",") +
      "}"
    );
  return String(v);
}
function attempt(name, f) {
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      s = show(f());
    } catch (e) {
      s = "threw " + (e && e.constructor && e.constructor.name) + " " + String(e && e.message).slice(0, 40);
    }
    log.push(name + " " + s);
  }
}
let effects = 0;
function effect(x) {
  effects++;
  return x;
}

attempt("c0", () => {
  const k = Array.from({ length: 8 }, (_, i) => (i * 3) % 6),
    n = k.length;
  const a = [8, 1, 1, 3, undefined, 1, 1, 7, 1, 8];
  let b = [7, -0, 0.5, 2, -0, 0.5, 3.25, -0, -0, -0];
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      s += a[q];
      effect(i);
    }
  }
  return [s, a, b];
});
const k1 = [1, 2, 1, 0, 1, 1],
  a1 = new Array(8).fill(0),
  b1 = new Array(8).fill(0.5);
function f1(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += a1[k1[k1[i]]] === i ? 1 : 2;
    if (a1[k1[i] - 1] > 0.5) s++;
    s = a1[k1[k1[i]]]++ + s;
    if (i === 5) break;
  }
  return [s, a1, b1];
}
attempt("c1", () => f1(k1.length));
const k2 = [5, 5, 3, 4, 5, 7, 6, 6, 4, 6],
  a2 = Array.from({ length: 12 }, (_, i) => [i, i * 2, undefined]),
  b2 = new Array(12).fill(-1);
function f2(n) {
  const m = new Array(n + 4).fill(-0);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k2[i];
    const cur = a2[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b2[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    s += a2[q];
  }
  return [s, d, m, a2, b2];
}
attempt("c2", () => f2(k2.length));
attempt("c3", () => {
  const k = [2, 0, 3, 0, 2, 0, 4294967295, 3, 0, 0],
    n = k.length;
  const a = [3.25, -0, 0.5, 3.25, 0.5, 0.5, 0.5, 3.25, 1.5, 0.5, 7, 2];
  let b = new Int32Array(12);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    a[q] += 2;
  }
  return [s, a, b];
});
function f4(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      s += a[q] === i ? 1 : 2;
    }
  }
  return [s, a, b];
}
attempt("c4", () => {
  const k = [
    6,
    1,
    7,
    5,
    7,
    7,
    6,
    2,
    6,
    {
      valueOf() {
        effects++;
        return 1;
      },
    },
  ];
  return f4(k, [-0, 2, 0.5, -0, 2, 2, 3.25, -0, 3.25, 7, -0, 0.5], [, 6, 5, 5, 4, 1, 5, 5, 2, 1, 7, 2], k.length);
});
function f5(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      s += a[q];
    }
  }
  return [s, a, b];
}
attempt("c5", () => {
  const k = [2, 2, 3, 4, 5, 4, 0, 1];
  return f5(
    k,
    ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"],
    [23, 40, 28, 45, 42, 30, 15, 7, 34, 30],
    k.length,
  );
});
const k6 = [2, 2, 3, 1, 3, 2, 2, 1],
  a6 = Array.from({ length: 10 }, (_, i) => i * 1),
  b6 = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"];
function f6(n) {
  let s = 0,
    i = 0;
  let q = k6[0];
  while (i < n && q !== undefined) {
    s += a6[q];
    b6[q] += 3;
    s += a6[q] === i ? 1 : 2;
    q = k6[q];
    i++;
  }
  return [s, a6, b6];
}
attempt("c6", () => f6(k6.length));
attempt("c7", () => {
  const k = [3, 6, 6, 6, 6, 0, 3, 3, 2147483648, 3],
    n = k.length;
  const a = new Array(12).fill(0);
  let b = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10", "t11"];
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      const q = k[i];
      if (b[k[q]] < 7) b[k[q]] = -1;
      b[q] += 2;
      a[q] += 7;
    } catch (e) {
      s += 100;
    }
  }
  return [s, a, b];
});
const k8 = [0, 1, 5, 4294967295, 3, 4],
  a8 = Array.from({ length: 8 }, (_, i) => [i, i * 2, undefined]),
  b8 = new Float64Array(8);
function f8(n) {
  const m = new Array(n + 4).fill(-0);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k8[i];
    const cur = a8[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b8[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    a8[q]++;
  }
  return [s, d, m, a8, b8];
}
attempt("c8", () => f8(k8.length));
attempt("c9", () => {
  const k = [3, 5, 4, 2, 5, 3, 4, undefined],
    n = k.length;
  const a = Array.from({ length: 10 }, (_, i) => i * 2);
  let b = Object.freeze([6, 6, 3, 0, 0, 1, 1, 7, 4, 3]);
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      const q = k[i] + 1;
      s += a[q];
    } catch (e) {
      s += 100;
    }
  }
  return [s, a, b];
});
function f10(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    b[k[i]] = b[k[i]];
  }
  return [s, a, b];
}
attempt("c10", () => {
  const k = Array.from({ length: 8 }, (_, i) => (i * 3) % 4);
  return f10(
    k,
    new Float64Array(10),
    Array.from({ length: 10 }, (_, i) => [i, i * 2, undefined]),
    k.length,
  );
});
attempt("c11", () => {
  const k = [3, 2, 0, 2, 2, 3],
    n = k.length;
  const a = [2, 2, 7, 0.5, 7, 7, 7, 3.25];
  let b = [7, 0.5, 1.5, 0.5, 2, 0.5, 0.5, 0.5];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    s += --b[q - 1];
    s += a[q] === i ? 1 : 2;
  }
  return [s, a, b];
});
const k12 = [2, 2, 1, 0, 5, 4, 4, 4],
  a12 = [49, 49, 40, 2, 44, 23, 27, 12, 21, 4],
  b12 = [20, 42, 3, 2, 39, 48, 0, 2, 11, 35];
function f12(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      a12[k12[i]] -= 7;
      s += a12[k12[i] + 1]?.v ?? 3;
    } catch (e) {
      s += 100;
    }
  }
  return [s, a12, b12];
}
attempt("c12", () => f12(k12.length));
function f13(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i] - 1;
    s = a[q - 1]++ + s;
  }
  return [s, a, b];
}
attempt("c13", () => {
  const k = [3, 0, 3, 1, 3, 2, 2, 2];
  return f13(k, new Array(10).fill(-0), [3.25, -0, 3.25, 7, 7, -0, -0, -0, 1.5, 3.25], k.length);
});
function f14(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[n - i];
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      if (a[q] > i + 1) s++;
    }
  }
  return [s, a, b];
}
attempt("c14", () => {
  const k = [5, 3, 3, 0, 5, 4, 2, 0];
  return f14(
    k,
    [7, 8, 4, undefined, 8, 5, 3, 7, 6, 1],
    Array.from({ length: 10 }, (_, i) => ({ v: i, w: i * 2 })),
    k.length,
  );
});
function f15(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    a[k[q]]++;
    if (b[q] < i + 1) b[q] = i + 1;
    s += a[q];
  }
  return [s, a, b];
}
attempt("c15", () => {
  const k = [5, 1, 3, 0, 1, 3, 0, 7];
  return f15(k, [-0, 7, -0, 2, 3.25, 3.25, 3.25, 0.5, 2, 3.25], [37, 48, 14, 18, 9, 18, 14, 41, 7, 8], k.length);
});
attempt("c16", () => {
  const k = [1, 5, 4, -0, 1, 5],
    n = k.length;
  const a = [2, 3, 2, 2147483648, 0, 4, 2, 6];
  let b = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      s += a[q];
    }
  }
  return [s, a, b];
});
attempt("c17", () => {
  const k = [0, 1, 3, 2, 2, 2, 3, 3],
    n = k.length;
  const a = [2, -0, 3.25, 7, 0.5, 2, 3.25, 0.5, 0.5, -0];
  let b = [27, 16, 23, 39, 36, 5, 23, 41, 20, 37];
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      if (a[q] < 0.5) a[q] = 0.5;
      s += String(b[q]).length;
      s += String(a[q]).length;
    }
  }
  return [s, a, b];
});
const k18 = [1, 0, 0, 4, 4, 0, 0, undefined, 2, 1],
  a18 = [16, 9, 25, 35, 7, 8, 45, 34, 19, 22, 24, 41],
  b18 = [5, 8, 7, 1, 0, 2, 8, undefined, 4, 5, 4, 4];
function f18(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k18[i] + 1;
    a18[q + 1]++;
    s += a18[q];
  }
  return [s, a18, b18];
}
attempt("c18", () => f18(k18.length));
function f19(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    k[i] = 0;
    const q = k[i] - 1;
    s += String(b[q]).length;
  }
  return [s, a, b];
}
attempt("c19", () => {
  const k = [0, 2, 2, 3, 3, 0, , 2, 2, 1];
  return f19(
    k,
    [1.5, 7, 0.5, 1.5, 1.5, 3.25, 1.5, 1.5, 1.5, 0.5, 2, 3.25],
    Array.from({ length: 12 }, (_, i) => i * 0.5),
    k.length,
  );
});
function f20(k, a, b, n) {
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      b[q] -= i;
      s += b[q]?.v ?? 3;
      s += a[q]?.v ?? 3;
      log.push("e" + i);
    }
  }
  return [s, a, b];
}
attempt("c20", () => {
  const k = [3, 2, 1, 4, 5, 4, 0, 0, 0, 0];
  return f20(k, [22, 26, 18, 29, 3, 43, 14, 44, 33, 16, 11, 27], new Array(12).fill(-1), k.length);
});
const k21 = [4, 4, 0, 0, 2, 1.5, 4, 2],
  a21 = new Array(10).fill(NaN),
  b21 = new Array(10).fill(-1);
function f21(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k21[i];
    a21[q] += i * 0.5;
  }
  return [s, a21, b21];
}
attempt("c21", () => f21(k21.length));
const k22 = [3, 2, 0, 0, 0, 1],
  a22 = new Array(8).fill(0),
  b22 = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"];
function f22(n) {
  const m = new Array(n + 4).fill(-0);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k22[i];
    const cur = a22[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b22[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    b22[q] += i * 0.5;
  }
  return [s, d, m, a22, b22];
}
attempt("c22", () => f22(k22.length));
const k23 = [0, 2, 1, 0, 3, 2],
  a23 = [2, -0, 1.5, 1.5, 7, 3.25, 7, 1.5],
  b23 = new Array(8).fill(Infinity);
function f23(n) {
  let s = 0,
    i = 0;
  let q = k23[0];
  while (i < n && q !== undefined) {
    s += a23[q]?.[1] ?? 5;
    b23[q] = 3;
    s += b23[q]?.[1] ?? 5;
    q = k23[q];
    i++;
  }
  return [s, a23, b23];
}
attempt("c23", () => f23(k23.length));
attempt("c24", () => {
  const k = Array.from({ length: 8 }, (_, i) => (i * 3) % 8),
    n = k.length;
  const a = new Array(10).fill(0);
  let b = [undefined, 7, 5, 2, 7, 8, 8, 5, 4, 8];
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (a[k[i]] > i + 1) s++;
    a[k[i]] += 3;
    s += b[k[i]];
  }
  return [s, a, b];
});
const k25 = [1, 0, 3, 3, 3, 2],
  a25 = [2, -0, -0, 3.25, 1.5, 2, 2, 3.25],
  b25 = [-0, 3.25, 3.25, 1.5, 3.25, 3.25, 1.5, 1.5];
function f25(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += 1;
    const q = k25[i];
    s = b25[k25[q]]++ + s;
  }
  return [s, a25, b25];
}
attempt("c25", () => f25(k25.length));
const k26 = [6, 3, 4, 5, 6, 5, 5, 4],
  a26 = Array.from({ length: 10 }, (_, i) => ({ v: i, w: i * 2 })),
  b26 = [4, 8, 1, 0, 1, 5, 5, 4, 2147483648, 0];
function f26(n) {
  const m = new Array(n + 4).fill(1e12);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k26[i];
    const cur = a26[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b26[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    s = b26[q]++ + s;
  }
  return [s, d, m, a26, b26];
}
attempt("c26", () => f26(k26.length));
function f27(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      const q = k[i];
      b[q] = i;
    } catch (e) {
      s += 100;
    }
  }
  return [s, a, b];
}
attempt("c27", () => {
  const k = [7, 6, 6, 5, 2, 0, 6, 1, 7, 1];
  return f27(
    k,
    [1.5, 2, -0, 3.25, 0.5, 7, 3.25, 0.5, 0.5, 3.25, 2, 2],
    [6, 6, 6, 2, 6, 4, "x", 5, 6, 4, 3, 0],
    k.length,
  );
});
const k28 = [3, 3, 1, 0, Infinity, 3],
  a28 = new Array(8).fill(-0),
  b28 = new Array(8).fill(Infinity);
function f28(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      k28[i] = 0;
      b28[k28[i] - 1] = i;
      s += a28[k28[i] - 1]?.[1] ?? 5;
      if (i === 4) b28[0] = "z";
      s += a28[k28[i]];
    } catch (e) {
      s += 100;
    }
  }
  return [s, a28, b28];
}
attempt("c28", () => f28(k28.length));
function f29(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i === 5) break;
    const q = k[i] - 1;
    a[k[q]] = 1;
    a[q] = i;
    k[2] = undefined;
  }
  return [s, a, b];
}
attempt("c29", () => {
  const k = [0, 0, 0, 0, 3, 1, 1, 1, 2, 1];
  return f29(
    k,
    [1.5, 0.5, -0, 2, 2, 2, -0, 2, -0, 1.5, 3.25, 0.5],
    [7, 3.25, 2, 3.25, 3.25, 7, 0.5, 0.5, -0, 2, -0, 7],
    k.length,
  );
});
const k30 = [3, 1, 4, 7, 3, 1, 6, 5],
  a30 = new Array(10).fill(1e12),
  b30 = new Array(10).fill(0.5);
function f30(n) {
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k30[r];
    for (let i = 0; i < n; i++) {
      s += a30[q];
      if (a30[q] > -1) s++;
    }
  }
  return [s, a30, b30];
}
attempt("c30", () => f30(k30.length));
attempt("c31", () => {
  const k = [0, 4, 5, 3, 5, 0, 2, 0],
    n = k.length;
  const a = new Array(10).fill(Infinity);
  let b = Array.from({ length: 10 }, (_, i) => i * 0.5);
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      b[q]++;
      if (i === 3) continue;
    }
  }
  return [s, a, b];
});
function f32(k, a, b, n) {
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      s += b[q]?.[1] ?? 5;
      a[q] = i;
      effects++;
    }
  }
  return [s, a, b];
}
attempt("c32", () => {
  const k = [6, 7, 1, 4, 3, 0, 7, 4];
  return f32(
    k,
    Array.from({ length: 10 }, (_, i) => i * 2),
    new Array(10).fill(Infinity),
    k.length,
  );
});
function f33(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      b[q] -= i;
    }
  }
  return [s, a, b];
}
attempt("c33", () => {
  const k = Array.from({ length: 8 }, (_, i) => (i * 3) % 6);
  return f33(k, [44, 41, 49, 3, 40, 19, 24, 29, 35, 27], [-0, 0.5, 2, -0, 1.5, 0.5, 7, 0.5, 1.5, -0], k.length);
});
function f34(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i] - 1;
    s += b[q];
    s += a[q];
    s += String(b[q]).length;
  }
  return [s, a, b];
}
attempt("c34", () => {
  const k = [2, 6, 0, 0, 7, 2];
  return f34(
    k,
    [33, 38, 42, 12, 49, 31, 48, 39],
    Array.from({ length: 8 }, (_, i) => i * 2),
    k.length,
  );
});
const k35 = [3, 2, 1, 2, 1, 0, 1, 3, 2147483648, 0],
  a35 = Object.freeze([0, 0, 1, 4, 4, 1, 7, 2, 1, 6, 2, 6]),
  b35 = [7, -0, 2, 3.25, 2, 7, -0, 1.5, 7, 1.5, -0, 7];
function f35(n) {
  let s = 0,
    i = 0;
  let q = k35[0];
  while (i < n && q !== undefined) {
    s += a35[q]?.v ?? 3;
    q = k35[q];
    i++;
  }
  return [s, a35, b35];
}
attempt("c35", () => f35(k35.length));
const k36 = [1, 4, 1, Infinity, 3, 3],
  a36 = Array.from({ length: 8 }, (_, i) => [i, i * 2, 0.5]),
  b36 = [-0, 2, 1.5, 1.5, 3.25, 7, 0.5, 3.25];
function f36(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (a36[k36[i] + 1] < 2) a36[k36[i] + 1] = 2;
    a36[k36[k36[i]]] ??= i + 1;
  }
  return [s, a36, b36];
}
attempt("c36", () => f36(k36.length));
attempt("c37", () => {
  const k = Array.from({ length: 6 }, (_, i) => (i * 3) % 6),
    n = k.length;
  const a = [28, 26, 20, 10, 12, 45, 31, 30];
  let b = [2, 7, 1.5, 7, 1.5, 0.5, 0.5, 0.5];
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i === 4) b[0] = "z";
    s += a[k[k[i]]];
    s += b[k[i]]?.v ?? 3;
  }
  return [s, a, b];
});
function f38(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[k[i]];
    s += --a[k[q]];
    s += 1;
  }
  return [s, a, b];
}
attempt("c38", () => {
  const k = [0, 4, 4, 7, 1, 2, 7, 2, 6, 7];
  return f38(
    k,
    new Array(12).fill(1e12),
    Array.from({ length: 12 }, (_, i) => i * 2),
    k.length,
  );
});
const k39 = [0, 2, 0, 2, 1, 1],
  a39 = Array.from({ length: 8 }, (_, i) => [i, i * 2, 0.5]),
  b39 = [3.25, 0.5, 3.25, 7, 3.25, 2, 0.5, -0];
function f39(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      s += 1;
      a39[k39[i] - 1] += s;
      s += a39[k39[i]];
    } catch (e) {
      s += 100;
    }
  }
  return [s, a39, b39];
}
attempt("c39", () => f39(k39.length));
function f40(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i === 4) a[1] = 0.5;
    s += --b[k[i]];
  }
  return [s, a, b];
}
attempt("c40", () => {
  const k = [2, 1, 4, 5, 4, 2, 3, 1, undefined, 3];
  return f40(
    k,
    [7, 42, 28, 28, 30, 47, 31, 24, 24, 49, 15, 36],
    Array.from({ length: 12 }, (_, i) => i * 0.5),
    k.length,
  );
});
const k41 = [3, 1, 1, 3, 1, 0, 0, undefined, 3, 3],
  a41 = [2, 7, 2, 2, 7, 7, -0, 3.25, 0.5, 1.5, 3.25, -0],
  b41 = [0.5, 2, 3.25, 3.25, 1.5, 0.5, 3.25, 7, 0.5, -0, 7, 7];
function f41(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k41[i] + 1;
    a41[k41[q]] += 0.5;
    a41[q]++;
    s += b41[q - 1];
  }
  return [s, a41, b41];
}
attempt("c41", () => f41(k41.length));
attempt("c42", () => {
  const k = [1, 3, 2, 2, 1],
    n = k.length;
  const a = [2, 2, 7, -0, -0, 7, 0.5, 7];
  let b = Array.from({ length: 8 }, (_, i) => ({ v: i, w: i * 2 }));
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    b[q]++;
  }
  return [s, a, b];
});
const k43 = [4, 5, 2, 1, 4294967295, 3],
  a43 = new Array(8).fill(-0),
  b43 = Object.freeze([4, 1, 4, 6, 5, 6, 6, 7]);
function f43(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += b43[i];
    const q = k43[k43[i]];
    a43[q - 1] += 7;
    s += b43[q];
  }
  return [s, a43, b43];
}
attempt("c43", () => f43(k43.length));
const k44 = new Uint8Array([2, 2, 0, 1, 2, 2, 2, 1]),
  a44 = Array.from({ length: 10 }, (_, i) => i * 2),
  b44 = [-0, 0.5, -0, 2, 7, 0.5, 7, 2, 1.5, 0.5];
function f44(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k44[k44[i]];
    b44[q] = a44[q];
    s = b44[k44[q]]++ + s;
  }
  return [s, a44, b44];
}
attempt("c44", () => f44(k44.length));
const k45 = Array.from({ length: 10 }, (_, i) => (i * 3) % 8),
  a45 = new Array(12).fill(0.5),
  b45 = [-0, 2, 0.5, 0.5, 1.5, 0.5, 3.25, 3.25, 2, 3.25, 3.25, 1.5];
function f45(n) {
  const m = new Array(n + 4).fill(NaN);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k45[i];
    const cur = a45[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b45[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    a45[q] -= -1;
  }
  return [s, d, m, a45, b45];
}
attempt("c45", () => f45(k45.length));
attempt("c46", () => {
  const k = [4, 1, 4, 4, 4, 3, 5, 1.5],
    n = k.length;
  const a = [4, 1, 0, 5, 5, 4, 4, null, 7, 8];
  let b = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"];
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      b[q] = i;
      s += a[q]?.[1] ?? 5;
      effects++;
    }
  }
  return [s, a, b];
});
attempt("c47", () => {
  const k = [4, 4, 2, 6, 7, 5],
    n = k.length;
  const a = [2, 0.5, 3.25, 2, 3.25, 7, 0.5, 1.5];
  let b = new Array(8).fill(NaN);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    s += String(b[q - 1]).length;
  }
  return [s, a, b];
});
const k48 = [0, 2, 0, 2, "1", 3, 0, 1],
  a48 = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"],
  b48 = Array.from({ length: 10 }, (_, i) => [i, i * 2, 0.5]);
function f48(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    a48[k48[i]]++;
    s += b48[k48[k48[i]]];
    if (i === 4) b48[0] = "z";
  }
  return [s, a48, b48];
}
attempt("c48", () => f48(k48.length));
const k49 = [2, 1, 1, 0, 2, 2],
  a49 = [0.5, 7, 2, 1.5, 2, -0, 1.5, 0.5],
  b49 = Array.from({ length: 8 }, (_, i) => i * 0.5);
function f49(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    k49[2] = undefined;
    const q = k49[i];
    if (b49[q + 1] < 0.5) b49[q + 1] = i + 1;
  }
  return [s, a49, b49];
}
attempt("c49", () => f49(k49.length));
function f50(k, a, b, n) {
  let s = 0,
    i = 0;
  let q = k[0];
  while (i < n && q !== undefined) {
    b[q] = b[q];
    a[q] = 3;
    q = k[q];
    i++;
  }
  return [s, a, b];
}
attempt("c50", () => {
  const k = [0, 1, 0, 1, 3, 1, 0, 1];
  return f50(
    k,
    [7, 1, 19, 11, 3, 13, 26, 3, 25, 32],
    Array.from({ length: 10 }, (_, i) => ({ v: i, w: i * 2 })),
    k.length,
  );
});
function f51(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    s += --a[q];
    s += a[q - 1];
    k[2] = undefined;
  }
  return [s, a, b];
}
attempt("c51", () => {
  const k = [3, 3, 1, 0, 4, 4, undefined, 3, 5, 2];
  return f51(
    k,
    [7, 0.5, 1.5, 7, 1.5, 3.25, 7, -0, 7, 3.25, 7, 0.5],
    [1.5, 3.25, 2, 3.25, 3.25, 2, 2, 0.5, 7, 0.5, 7, 3.25],
    k.length,
  );
});
function f52(k, a, b, n) {
  const m = new Array(n + 4).fill(-0);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    const cur = a[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    a[q] = i * 0.5;
  }
  return [s, d, m, a, b];
}
attempt("c52", () => {
  const k = new Uint8Array([4, 0, 5, 4, 4, 4]);
  return f52(
    k,
    Array.from({ length: 8 }, (_, i) => i * 0.5),
    [21, 34, 31, 34, 21, 36, 8, 31],
    k.length,
  );
});
const k53 = [2, 5, 4, 1, 1, "x", 0, 5],
  a53 = new Array(10).fill(0.5),
  b53 = [-0, 2, 0.5, 3.25, 3.25, 1.5, 7, 7, 7, 1.5];
function f53(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    b53[i] = i;
    s += a53[k53[i]]?.[1] ?? 5;
    b53[k53[i] - 1] = -1;
    a53[k53[i]]++;
  }
  return [s, a53, b53];
}
attempt("c53", () => f53(k53.length));
const k54 = [5, 2, 1, 4, 4, 0, 4, 1, 4, 0],
  a54 = [14, 32, 9, 34, 13, 13, 39, 4, 1, 42, 39, 37],
  b54 = [3.25, 7, 3.25, -0, 7, 3.25, 1.5, 0.5, 2, 0.5, 1.5, -0];
function f54(n) {
  const m = new Array(n + 4).fill(Infinity);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k54[i];
    const cur = a54[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b54[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    a54[q] = a54[q];
  }
  return [s, d, m, a54, b54];
}
attempt("c54", () => f54(k54.length));
function f55(k, a, b, n) {
  const m = new Array(n + 4).fill(0);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    const cur = a[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    s += b[q];
  }
  return [s, d, m, a, b];
}
attempt("c55", () => {
  const k = [3, 0, 3, 0, 0, 3];
  return f55(k, new Array(8).fill(-1), [37, 12, 42, 45, 28, 5, 34, 31], k.length);
});
attempt("c56", () => {
  const k = [
      1,
      3,
      3,
      7,
      3,
      {
        valueOf() {
          effects++;
          return 1;
        },
      },
    ],
    n = k.length;
  const a = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"];
  let b = Array.from({ length: 8 }, (_, i) => ({ v: i, w: i * 2 }));
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    a[q - 1] ??= i + 1;
  }
  return [s, a, b];
});
function f57(k, a, b, n) {
  let s = 0,
    i = 0;
  let q = k[0];
  while (i < n && q !== undefined) {
    s = a[q]++ + s;
    q = k[q];
    i++;
  }
  return [s, a, b];
}
attempt("c57", () => {
  const k = [2, 1, 3, 2, 0, 1, 3, 2];
  return f57(k, [1.5, 4, 1, 4, 5, 2, 4, 8, 0, 0], new Array(10).fill(0.5), k.length);
});
attempt("c58", () => {
  const k = [2, 7, 2, 5, 6, 6, 99, 4, 6, 4],
    n = k.length;
  const a = new Array(12).fill(Infinity);
  let b = [8, 0, 39, 2, 18, 27, 14, 36, 32, 13, 46, 32];
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    a[q + 1] = i;
    if (i === 5) break;
    a[k[q]]++;
  }
  return [s, a, b];
});
const k59 = Array.from({ length: 10 }, (_, i) => (i * 3) % 6),
  a59 = new Array(12).fill(NaN),
  b59 = Array.from({ length: 12 }, (_, i) => ({ v: i, w: i * 2 }));
function f59(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k59[n - i];
    for (let j = 0; j < 2; j++) {
      s += a59[q]?.[j] ?? 0;
      a59[q] ??= i * 0.5;
    }
  }
  return [s, a59, b59];
}
attempt("c59", () => f59(k59.length));
attempt("c60", () => {
  const k = [3, 3, 2, 1, 2, 3, 1, 2],
    n = k.length;
  const a = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"];
  let b = new Array(10).fill(0);
  let s = 0;
  for (let i = 0; i < n; i++) {
    try {
      a.push(1);
      s += String(a[k[i]]).length;
    } catch (e) {
      s += 100;
    }
  }
  return [s, a, b];
});
function f61(k, a, b, n) {
  let s = 0,
    i = 0;
  let q = k[0];
  while (i < n && q !== undefined) {
    s = a[q]++ + s;
    a[q] = i;
    q = k[q];
    i++;
  }
  return [s, a, b];
}
attempt("c61", () => {
  const k = [5, 0, 6, 6, 6, 3, 5, null, 6, 3];
  return f61(
    k,
    ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10", "t11"],
    [2, 3.25, 0.5, 0.5, 7, -0, 1.5, 3.25, 2, 1.5, 1.5, 2],
    k.length,
  );
});
attempt("c62", () => {
  const k = [1, 1, 1, 0, 1, 3, 1, -0, 1, 3],
    n = k.length;
  const a = new Float64Array(12);
  let b = new Array(12).fill(0);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    a[k[q]] += i;
  }
  return [s, a, b];
});
attempt("c63", () => {
  const k = [0, 4, 1, 1, 2, 3],
    n = k.length;
  const a = Array.from({ length: 8 }, (_, i) => ({ v: i, w: i * 2 }));
  let b = [3, 8, 4, 6, 8, undefined, 4, 7];
  let s = 0;
  for (let i = 0; i < n; i++) {
    a[k[k[i]]] = 7;
  }
  return [s, a, b];
});
const k64 = [0, 2, 0, 3, 3, 3, 1, 0, 1, 3],
  a64 = new Array(12).fill(-1),
  b64 = [2, "x", 7, 7, 3, 0, 7, 0, 7, 3, 3, 8];
function f64(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    b64[k64[i]]++;
    k64[i] = 0;
    a64[k64[i] - 1] = a64[k64[i] - 1];
    s += a64[k64[i] - 1]?.v ?? 3;
  }
  return [s, a64, b64];
}
attempt("c64", () => f64(k64.length));
const k65 = [2, 1, 1, 1, 1, 5, 2, 3, 5, 3],
  a65 = [8, 5, 1, 3, 8, 2, 1, 4, 8, 7, 2, 1.5],
  b65 = [0, 11, 6, 35, 9, 28, 8, 15, 40, 1, 13, 19];
function f65(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    a65[k65[i]]++;
    s = a65[k65[i] + 1]++ + s;
    b65[k65[i]] ??= i * 0.5;
  }
  return [s, a65, b65];
}
attempt("c65", () => f65(k65.length));
function f66(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      s += a[q] === i ? 1 : 2;
    }
  }
  return [s, a, b];
}
attempt("c66", () => {
  const k = [2, 4, 0, 4, 2, 0];
  return f66(k, new Float64Array(8), [37, 10, 16, 21, 37, 11, 36, 13], k.length);
});
const k67 = [3, 3, 3, 2, 4, 2147483648, 2, 2],
  a67 = [8, 2, 23, 24, 39, 32, 4, 10, 45, 5],
  b67 = Object.freeze([4, 7, 6, 7, 0, 2, 3, 4, 2, 4]);
function f67(n) {
  const m = new Array(n + 4).fill(-1);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k67[i];
    const cur = a67[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b67[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    s += String(a67[q]).length;
  }
  return [s, d, m, a67, b67];
}
attempt("c67", () => f67(k67.length));
function f68(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    s = b[k[i] + 1]++ + s;
  }
  return [s, a, b];
}
attempt("c68", () => {
  const k = [
    4,
    3,
    4,
    2,
    4,
    5,
    0,
    2,
    {
      valueOf() {
        effects++;
        return 1;
      },
    },
    0,
  ];
  return f68(k, new Array(12).fill(-1), new Array(12).fill(0), k.length);
});
const k69 = new Array(10).fill(1.5),
  a69 = [6, 0, 4, 8, null, 0, 3, 0, 6, 7, 5, 3],
  b69 = Object.freeze([7, 5, 2, 2, 2, 0, 2, 5, 7, 0, 8, 4]);
function f69(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    effects++;
    s += b69[k69[i] - 1];
  }
  return [s, a69, b69];
}
attempt("c69", () => f69(k69.length));
attempt("c70", () => {
  const k = [4, 5, 2, 0, 6, 0],
    n = k.length;
  const a = Array.from({ length: 8 }, (_, i) => i * 0.5);
  let b = [46, 8, 29, 8, 31, 24, 25, 30];
  let s = 0;
  for (let i = 0; i < n; i++) {
    if (i === 4) a[1] = 0.5;
    s += a[k[i]] === i ? 1 : 2;
    b[i] = i;
    s += a[k[i] + 1];
    s += a[k[i] - 1] === i ? 1 : 2;
  }
  return [s, a, b];
});
const k71 = Array.from({ length: 8 }, (_, i) => (i * 3) % 8),
  a71 = new Array(10).fill(-1),
  b71 = Array.from({ length: 10 }, (_, i) => i * 1);
function f71(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k71[i];
    b71[q] += 7;
    if (i === 4) a71[1] = 0.5;
    b71[q] ??= -1;
  }
  return [s, a71, b71];
}
attempt("c71", () => f71(k71.length));
attempt("c72", () => {
  const k = [1, 0, 3, 3, 1, 0, 1, 1, 1, 2],
    n = k.length;
  const a = [3.25, 7, 1.5, -0, -0, 3.25, 1.5, 3.25, 7, 2, 3.25, 7];
  let b = new Array(12).fill(-1);
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += b[k[i]]?.v ?? 3;
    s += a[k[i]] === i ? 1 : 2;
  }
  return [s, a, b];
});
attempt("c73", () => {
  const k = [1, 2, 0, 3, 0, 1],
    n = k.length;
  const a = Object.freeze([0, 1, 3, 8, 6, 4, 0, 2]);
  let b = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7"];
  let s = 0;
  for (let i = 0; i < n; i++) {
    k[i] = 0;
    s += a[k[k[i]]];
    effects++;
    a[k[i]]++;
    s += b[k[i] + 1];
  }
  return [s, a, b];
});
function f74(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += String(b[k[i] + 1]).length;
  }
  return [s, a, b];
}
attempt("c74", () => {
  const k = [
    0,
    1,
    0,
    4,
    4,
    {
      valueOf() {
        effects++;
        return 1;
      },
    },
    2,
    3,
    1,
    4,
  ];
  return f74(k, [44, 30, 27, 13, 34, 6, 9, 42, 46, 22, 49, 30], new Array(12).fill(0), k.length);
});
attempt("c75", () => {
  const k = [5, 5, 4, null, 3, 0],
    n = k.length;
  const a = [17, 39, 14, 25, 31, 27, 16, 5];
  let b = [6, undefined, 6, 4, 7, 1, 8, 3];
  const m = new Array(n + 4).fill(-1);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    const cur = a[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    a[q]++;
  }
  return [s, d, m, a, b];
});
const k76 = [1, 0, 5, 4, 1, 2, 2, 1],
  a76 = [2, 2, 7, 0.5, 0.5, 7, 7, 1.5, 0.5, 2],
  b76 = new Float64Array(10);
function f76(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k76[n - i];
    s += String(b76[q]).length;
    a76[q] += i + 1;
  }
  return [s, a76, b76];
}
attempt("c76", () => f76(k76.length));
function f77(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    a[q]++;
    s = a[q]++ + s;
    a[q]++;
  }
  return [s, a, b];
}
attempt("c77", () => {
  const k = [5, 4, 2, 5, , 0];
  return f77(k, [4, 9, 15, 11, 26, 14, 2, 30], new Int32Array(8), k.length);
});
attempt("c78", () => {
  const k = [4, 4, 7, 1, 7, 0, Infinity, 0],
    n = k.length;
  const a = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"];
  let b = Array.from({ length: 10 }, (_, i) => i * 0.5);
  const m = new Array(n + 4).fill(-1);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    const cur = a[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    s += b[q]?.v ?? 3;
  }
  return [s, d, m, a, b];
});
const k79 = [1, 3, 1, 3, 3, 1],
  a79 = [13, 9, 7, 37, 30, 38, 19, 45],
  b79 = Array.from({ length: 8 }, (_, i) => ({ v: i, w: i * 2 }));
function f79(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k79[i] + 1;
    for (let j = 0; j < 2; j++) {
      s += a79[q]?.[j] ?? 0;
      s += a79[q] === i ? 1 : 2;
    }
  }
  return [s, a79, b79];
}
attempt("c79", () => f79(k79.length));
function f80(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      a[q] ??= -1;
    }
  }
  return [s, a, b];
}
attempt("c80", () => {
  const k = new Uint8Array([0, 3, 0, 0, 0, 0, 1, 0]);
  return f80(k, new Array(10).fill(0), new Array(10).fill(-0), k.length);
});
attempt("c81", () => {
  const k = [5, 3, 1, 3, 5, 5, 1, 1, 5, 1],
    n = k.length;
  const a = [39, 45, 49, 20, 24, 47, 46, 17, 1, 31, 16, 8];
  let b = new Array(12).fill(0);
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      s += String(a[q]).length;
    }
  }
  return [s, a, b];
});
function f82(k, a, b, n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i];
    a[q]++;
  }
  return [s, a, b];
}
attempt("c82", () => {
  const k = [1, 7, 4, 5, 6, 1, 4, 99];
  return f82(k, [0, 5, 7, 32, 18, 22, 30, 47, 12, 11], [28, 2, 6, 42, 22, 48, 13, 36, 3, 19], k.length);
});
attempt("c83", () => {
  const k = [5, 3, 7, 5, 0, -1, 5, 0],
    n = k.length;
  const a = [4, 35, 2, 9, 30, 49, 0, 13, 29, 1];
  let b = ["t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"];
  let s = 0;
  for (let i = 0; i < n; i++) {
    s += a[k[i]];
    s += --a[k[i]];
  }
  return [s, a, b];
});
attempt("c84", () => {
  const k = [4, 0, 7, 2, NaN, 5, 4, 6],
    n = k.length;
  const a = new Int32Array(10);
  let b = Array.from({ length: 10 }, (_, i) => [i, i * 2, i ^ 1]);
  let s = 0;
  for (let i = 0; i < n; i++) {
    const q = k[i] - 1;
    for (let j = 0; j < 2; j++) {
      s += a[q]?.[j] ?? 0;
      if (a[q] > 3) s++;
    }
  }
  return [s, a, b];
});
attempt("c85", () => {
  const k = [2, 2, 6, 1, 5, , 7, 0],
    n = k.length;
  const a = new Array(10).fill(NaN);
  let b = [14, 24, 5, 40, 40, 38, 31, 44, 42, 41];
  let s = 0;
  for (let r = 0; r < 3; r++) {
    const q = k[r];
    for (let i = 0; i < n; i++) {
      if (a[q] > 2) s++;
      a.push(1);
    }
  }
  return [s, a, b];
});
const k86 = [3, 2, 1, 3, 3, 1, 1, 99, 2, 3],
  a86 = Array.from({ length: 12 }, (_, i) => i * 1),
  b86 = new Array(12).fill(0.5);
function f86(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    b86[i] = i;
    const q = k86[n - i];
    a86[q] ??= s;
  }
  return [s, a86, b86];
}
attempt("c86", () => f86(k86.length));
const k87 = [0, 1, 0, 5, 2, 0],
  a87 = [36, 20, 44, 28, 1, 40, 3, 40],
  b87 = [0.5, 1.5, 0.5, 0.5, 2, 2, 1.5, 7];
function f87(n) {
  const m = new Array(n + 4).fill(-1);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k87[i];
    const cur = a87[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b87[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    s += a87[q] === i ? 1 : 2;
  }
  return [s, d, m, a87, b87];
}
attempt("c87", () => f87(k87.length));
attempt("c88", () => {
  const k = [2, 5, 2, 3, 4, 2, 1, 3],
    n = k.length;
  const a = Object.freeze([5, 8, 4, 2, 7, 1, 0, 5, 4, 0]);
  let b = Array.from({ length: 10 }, (_, i) => i * 0.5);
  let s = 0;
  for (let i = 0; i < n; i++) {
    a[k[i]]++;
    a[k[i]]++;
  }
  return [s, a, b];
});
const k89 = [0, 0, 0, 1, 5, 7, 2, 4294967295],
  a89 = new Array(10).fill(-0),
  b89 = [0, 7, NaN, 6, 6, 0, 7, 2, 0, 5];
function f89(n) {
  const m = new Array(n + 4).fill(-0);
  let s = 0,
    d = Infinity;
  for (let i = 0; i < n; i++) {
    const q = k89[i];
    const cur = a89[q] - i;
    if (cur < m[q]) {
      m[q] = cur;
      b89[q] = i;
    }
    if (m[i] < d) {
      d = m[i];
      s = i;
    }
    s += a89[q];
  }
  return [s, d, m, a89, b89];
}
attempt("c89", () => f89(k89.length));
let digest = 0;
for (const line of log) for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
if (process.argv[2] === "all") for (const line of log) console.log(line);
console.log(log.length, effects, digest);
for (let i = 0; i < log.length; i += 17) console.log(log[i].slice(0, 160));
