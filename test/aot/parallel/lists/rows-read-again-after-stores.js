// Grids: rows that a loop reads again after it has stored into a row, rows of every kind, shared rows, arrays that hold themselves.
const log = [];
function show(v, d = 0) {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "function") return "fn";
  if (typeof v === "string") return JSON.stringify(v);
  if (d > 3) return "..";
  if (Array.isArray(v)) {
    let s = "[" + v.length + ":",
      n = 0;
    for (const k of Object.keys(v)) {
      if (n++ > 12) break;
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
let effects = 0;
function effect(x) {
  effects++;
  return x;
}
function attempt(name, f) {
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      s = show(f());
    } catch (e) {
      s = "threw " + (e && e.constructor && e.constructor.name) + " " + String(e && e.message).slice(0, 40);
    }
    log.push(name + " " + s + " " + effects);
  }
}
class Below extends Array {}

attempt("c0", () => {
  const xs = [0, 2, 4, 4, 5, 3, 0, 5, 3, 5, 5, 0],
    ys = [1, 2, 4, 0, 0, 3, 2, 3, 4, 0, 0, 3];
  const g = Array.from({ length: 5 }, () => Array.from({ length: 6 }, (_, i) => i * 1)),
    h = (() => {
      const one = [14, 3, 12, 15, 3, 4];
      return [one, one, one, one, one];
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    const r = g[y];
    if (i === 7) g[y] = [9, 15, 7, 4, 0, 8, 0, 15];
    r[x] ||= 5;
    if (g[x][y] < 5) r[x] = 1;
  }
  return [s, g, h];
});
const g1 = Array.from({ length: 4 }, () => [4, 11, 1, 6, 1, 0]),
  h1 = Array.from({ length: 4 }, () => [true, false, true, false, true, false]),
  xs1 = [3, 3, 4, 5, 3, 1, 5, 3, 2, 2, 0, 4],
  ys1 = [2, 2, 1, 2, 2, 3, 3, 3, 2, 3, 2, 0];
function f1() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    g1[y][x] += 0.5;
    if (i === 5) g1.length = 2;
  }
  return [s, g1, h1];
}
attempt("c1", () => f1());
attempt("c2", () => {
  const xs = [7, 1, 6, 3, 3, 0, 7, 1, 6, 0, 1, 0],
    ys = [0, 2, 3, 3, 2, 3, 0, 1, 2, 1, 0, 1];
  const g = (() => {
      const one = [11, 9, 1, 2, 6, 11, 14, 15];
      return [one, one, one, one];
    })(),
    h = (() => {
      const one = [15, 14, 12, 13, 14, 3, 11, 5];
      return [one, one, one, one];
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 4;
    const r = g[y];
    if (i === 6) Object.freeze(g[y]);
    r[x] = r[x] & 7;
    s += r[x];
    const t461704 = r[x];
    r[x] = g[x][y];
    g[y + 1][x] = g[y + 1][x];
    if (i === 6) g[y][x] = undefined;
  }
  return [s, g, h];
});
function f3(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    for (let d = 0; d < 2; d++) {
      const r = g[y];
      effects++;
      g[y][x] = r[x];
      if (i === 4) g[1].length = 2;
    }
  }
  return [s, g, h];
}
attempt("c3", () =>
  f3(
    Array.from({ length: 4 }, () => [7, 3.25, 7, 1.5, 7, 7, 0.5, 7]),
    Array.from({ length: 4 }, () => [6, 6, 3, 6, 2, 1, 4]),
    [1, 7, 0, 2, 5, 7, 2, 1, 2, 4, 4, 1],
    [2, 2, 0, 1, 2, 2, 3, 1, 3, 2, 2, 1],
  ),
);
attempt("c4", () => {
  const xs = [3, 2, 3, 2, 1, 4, 1, 5, 3, 0, 3, 3],
    ys = [3, 3, 2, 2, 0, 0, 1, 2, 0, 0, 2, 2];
  const g = [
      [6, 3, 6, 5, 1, undefined],
      [6, 3, 6, 5, 1, undefined],
      [6, 3, 6, 5, 1, undefined],
      Below.from([1, 2, 3, 4, 5, 6]),
    ],
    h = [
      [true, false, false, true, false, false],
      [true, false, false, true, true, true],
      new Array(6).fill(0),
      [0.5, 3.25, 7, 3.25, 2, -0],
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 4;
    s += h[y][x];
    g[y][x] -= "t";
    log.push("e" + i);
  }
  return [s, g, h];
});
attempt("c5", () => {
  const xs = [0, 2, 1, 1, 3, 0, 0, 3, 3, 3, 3, 0],
    ys = [0, 4, 2, 1, 3, 2, 0, 0, 0, 4, 1, 3];
  const g = [
      [2, 12, 0, 7],
      [2, 12, 0, 7],
      [2, 12, 0, 7],
      [2, 12, 0, 7],
      [2, 12, 0, 7],
    ],
    h = [
      new Array(4).fill(-1),
      new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
        get(t, k, r) {
          effects += 7;
          return Reflect.get(t, k, r);
        },
        set(t, k, v, r) {
          effects += 70;
          return Reflect.set(t, k, v, r);
        },
      }),
      new Array(4).fill(-1),
      new Array(4).fill(-1),
      new Array(4).fill(-1),
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 6;
    s += g[y + 1][x];
    g[y][x] -= 1;
  }
  return [s, g, h];
});
const g6 = (() => {
    const one = Array.from({ length: 4 }, (_, i) => i * 1);
    return [one, one, one, one];
  })(),
  h6 = [[7, 4, 1, 8], [7, 4, 1, 8], [7, 4, 1, 8], []],
  xs6 = [1, 3, 3, 3, 2, 1, 2, 1, 3, 3, 3, 0],
  ys6 = [2, 0, 3, 2, 2, 2, 1, 3, 3, 0, 0, 1];
function f6() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    const r = g6[y];
    if (i === 2) h6[y] = g6[y];
    g6[y][x + 1] += 1;
    g6[y][x + 1] = g6[y][x + 1] & 7;
    s += r[x] === x ? 1 : 2;
    g6[x][y]++;
  }
  return [s, g6, h6];
}
attempt("c6", () => f6());
attempt("c7", () => {
  const xs = [0, 1, 4, 3, 1, 1, 5, 1, 0, 5, 1, 0],
    ys = [5, 0, 5, 5, 2, 2, 3, 2, 2, 1, 4, 0];
  const g = (() => {
      const one = [12, 10, 7, 5, 7, 0];
      return [one, one, one, one, one, one];
    })(),
    h = Array.from({ length: 6 }, () => [4, 1, 8, 5, 12, 6]);
  let s = 0,
    i = 0;
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 6; x++) {
      i++;
      s += h[y][x];
      h[y][x] = h[y][x] & 7;
      if (g[y][0] > -1) g[y][0] = g[y][0] - s;
      else g[y][0] = g[y][0] + 1;
      if (i === 4) g[y].push(1);
    }
  return [s, g, h];
});
attempt("c8", () => {
  const xs = [3, 0, 0, 0, 1, 3, 4, 5, 0, 1, 1, 3],
    ys = [0, 1, 0, 2, 1, 2, 3, 3, 3, 4, 5, 0];
  const g = Array.from({ length: 6 }, () => [".", ".", "#", "#", ".", "."]),
    h = Array.from({ length: 6 }, () => [6, 0, 5, 14, 8, 8]);
  let s = 0,
    i = 0;
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 6; x++) {
      i++;
      g[y][0]++;
    }
  return [s, g, h];
});
function f9(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    if (g[y][x] < 1) g[y][x] = 7;
  }
  return [s, g, h];
}
attempt("c9", () =>
  f9(
    [
      new Array(6).fill(0),
      { 0: 1, 1: 2, 2: 3, length: 3 },
      [3, 3, 11, 5, 0, 11],
      new Array(6).fill(-1),
      new Array(6).fill(0),
    ],
    Array.from({ length: 5 }, () => Array.from({ length: 6 }, (_, i) => i * 0.5)),
    [4, 5, 2, 2, 3, 1, 3, 4, 0, 2, 4, 1],
    [3, 4, 4, 3, 2, 4, 0, 3, 4, 2, 0, 0],
  ),
);
function f10(g, h, xs, ys) {
  let s = 0,
    i = 0;
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 6; x++) {
      i++;
      const r = g[y];
      g[y][x] = 3;
      const t430738 = h[y][x];
      h[y][x] = r[x];
      g[y][x + 1] = 3;
      if (g[x][y] < i) g[y][x] = 3;
    }
  return [s, g, h];
}
attempt("c10", () =>
  f10(
    (() => {
      const one = [3.25, 2, 1.5, -0, 7, -0];
      return [one, one, one, one, one];
    })(),
    Array.from({ length: 5 }, () => [2, 2, 8, 11, 13, 9]),
    [4, 1, 4, 1, 4, 0, 3, 4, 3, 5, 5, 2],
    [0, 2, 3, 0, 4, 0, 2, 0, 4, 0, 0, 1],
  ),
);
attempt("c11", () => {
  const xs = [3, 0, 0, 3, 2, 0, 0, 0, 1, 1, 0, 1],
    ys = [3, 4, 1, 3, 0, 1, 2, 3, 1, 1, 1, 2];
  const g = Array.from({ length: 5 }, () => [0.5, 7, 7, -0]),
    h = [
      new Array(4).fill(Infinity),
      new Array(4).fill(Infinity),
      new Array(4).fill(Infinity),
      new Array(4).fill(Infinity),
      new Array(4).fill(Infinity),
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 5;
    if (g[y][x] > 5) g[y][x] = g[y][x] - 2;
    else g[y][x] = g[y][x] + 2;
    if (g[x][y] > i) g[x][y] = g[x][y] - 5;
    else g[x][y] = g[x][y] + -0;
    g[y + 1][x] = Math.max(g[y + 1][x], h[y][x]);
  }
  return [s, g, h];
});
attempt("c12", () => {
  const xs = [3, 6, 1, 2, 7, 7, 7, 0, 3, 0, 5, 3],
    ys = [0, 3, 2, 3, 2, 1, 1, 3, 1, 0, 1, 2];
  const g = (() => {
      const one = [4, 6, 11, 7, 0, 12, 15, 3];
      return [one, one, one, one];
    })(),
    h = [
      Array.from({ length: 8 }, (_, i) => i * 1),
      Array.from({ length: 8 }, (_, i) => i * 0.5),
      Array.from({ length: 8 }, (_, i) => i * 1),
      Array.from({ length: 8 }, (_, i) => i * 1),
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    const r = g[y];
    r[x] ||= 2;
    effect(i);
  }
  return [s, g, h];
});
const g13 = [
    [4, 1, 10, 7],
    [4, 1, 10, 7],
    [4, 1, 10, 7],
    [4, 1, 10, 7],
    [4, 1, 10, 7],
    [6, 2, 4, 9],
  ],
  h13 = Array.from({ length: 6 }, () => [2, 0.5, 0.5, 3.25]),
  xs13 = [1, 0, 1, 0, 3, 3, 3, 2, 3, 2, 3, 1],
  ys13 = [2, 2, 3, 3, 4, 3, 3, 1, 3, 3, 1, 1];
function f13() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    for (let d = 0; d < 2; d++) {
      g13[y][x] = g13[y][x] & 7;
      if (!g13[y][x]) s++;
    }
  }
  return [s, g13, h13];
}
attempt("c13", () => f13());
attempt("c14", () => {
  const xs = [4, 4, 2, 2, 2, 4, 2, 4, 0, 0, 5, 0],
    ys = [2, 2, 5, 2, 4, 0, 4, 4, 3, 1, 1, 5];
  const g = [
      [4, 2, 1, 0, 2, 1.5],
      Array.from({ length: 6 }, (_, i) => i * 1),
      Array.from({ length: 6 }, (_, i) => i * 1),
      [[1], [2], [3]],
      Array.from({ length: 6 }, (_, i) => i * 1),
      [false, true, false, true, false, true],
    ],
    h = [
      [13, 0, 0, 12, 8, 10],
      [13, 0, 0, 12, 8, 10],
      [[1], [2], [3]],
      [13, 0, 0, 12, 8, 10],
      new Array(6).fill(NaN),
      [13, 0, 0, 12, 8, 10],
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    const r = g[y];
    s += r[x];
  }
  return [s, g, h];
});
const g15 = Array.from({ length: 6 }, () => [9, 10, 4, 4]),
  h15 = [
    [1.5, -0, 3.25, 2],
    [1.5, -0, 3.25, 2],
    [1.5, -0, 3.25, 2],
    Array.from({ length: 4 }, (_, i) => i * 0.5),
    [1.5, -0, 3.25, 2],
    "abcdefgh",
  ],
  xs15 = [0, 2, 2, 3, 3, 3, 1, 3, 2, 2, 3, 1],
  ys15 = [2, 2, 3, 3, 3, 1, 0, 3, 3, 2, 0, 4];
function f15() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 7;
    for (let d = 0; d < 2; d++) {
      const r = g15[y];
      g15[y][0] = r[x];
    }
  }
  return [s, g15, h15];
}
attempt("c15", () => f15());
function f16(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 7;
    const r = g[y];
    r[x] += i;
    g[y][0] = r[x] + i;
    h[y][x] = Math.max(h[y][x], g[y][x]);
  }
  return [s, g, h];
}
attempt("c16", () =>
  f16(
    Array.from({ length: 6 }, () => new Array(6).fill(1e12)),
    Array.from({ length: 6 }, () => ["#", ".", ".", "#", "#", "."]),
    [1, 4, 5, 1, 3, 3, 1, 0, 0, 2, 5, 2],
    [3, 0, 4, 5, 5, 1, 0, 2, 3, 4, 4, 1],
  ),
);
const g17 = [
    [2, 4, 5, 7, 12, 4, 10, 15],
    [3.25, 2, 0.5, 2, 7, 1.5, -0, 2],
    [-0, 3.25, 3.25, -0, 0.5, 2, -0, 1.5],
    Below.from([1, 2, 3, 4, 5, 6]),
    [-0, 3.25, 3.25, -0, 0.5, 2, -0, 1.5],
    [0.5, 0.5, -0, 7, -0, 3.25, 2, -0],
  ],
  h17 = [
    [true, false, true, false, true, false, true, true],
    [true, false, true, false, true, false, true, true],
    [true, false, true, false, true, false, true, true],
    [6, 0, 0, 7, 2, 3, 8, 1.5],
    [true, false, true, false, true, false, true, true],
    new Uint8Array(8),
  ],
  xs17 = [0, 0, 0, 5, 0, 5, 0, 6, 3, 3, 0, 0],
  ys17 = [2, 3, 2, 1, 5, 4, 3, 2, 5, 5, 0, 5];
function f17() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 6;
    const r = g17[y];
    s += r[x];
    g17[y][x] = -1;
    r[x] += 1;
    s += g17[y][x] === 2 ? 1 : 2;
  }
  return [s, g17, h17];
}
attempt("c17", () => f17());
function f18(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 5;
    const r = g[y];
    r[x] += 1;
    g[0][x] = g[y][x];
  }
  return [s, g, h];
}
attempt("c18", () =>
  f18(
    [[0.5, 7, 1.5, 3.25, -0, 2], [0.5, 7, 1.5, 3.25, -0, 2], [0.5, 7, 1.5, 3.25, -0, 2], "abcdefgh"],
    Array.from({ length: 4 }, () => Array.from({ length: 6 }, (_, i) => i * 0.5)),
    [5, 4, 4, 1, 1, 2, 4, 1, 1, 1, 5, 1],
    [1, 1, 1, 2, 2, 3, 2, 3, 2, 3, 1, 1],
  ),
);
function f19(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    if (!g[y][x]) s++;
    g[y][x] = g[y][x] & 7;
    if (i === 7) g[y] = [5, 1, 8, 8, 14, 2, 4, 14];
  }
  return [s, g, h];
}
attempt("c19", () =>
  f19(
    Array.from({ length: 4 }, () => [5, 4, 10, 9]),
    [new Array(4).fill(-1), new Array(4).fill(-1), new Array(4).fill(-1), [2, 7, 0.5, 2]],
    [3, 1, 2, 1, 3, 3, 1, 1, 2, 2, 2, 3],
    [3, 2, 2, 2, 3, 0, 2, 1, 1, 3, 2, 3],
  ),
);
const g20 = [
    [10, 13, 4, 9],
    [10, 13, 4, 9],
    [10, 13, 4, 9],
    [10, 13, 4, 9],
  ],
  h20 = (() => {
    const one = [2, 9, 0, 9];
    return [one, one, one, one];
  })(),
  xs20 = [2, 3, 1, 2, 3, 0, 3, 1, 0, 3, 3, 3],
  ys20 = [3, 3, 3, 1, 3, 0, 3, 3, 3, 0, 0, 3];
function f20() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 5;
    const r = g20[y];
    s += r[x] + g20[y][0];
  }
  return [s, g20, h20];
}
attempt("c20", () => f20());
function f21(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    const r = g[y];
    g[y][x] = Math.max(g[y][x], r[x]);
    s += g[y][x];
    g[y][x] += -1;
  }
  return [s, g, h];
}
attempt("c21", () =>
  f21(
    (() => {
      const one = [0, 9, 9, 9, 11, 5, 2, 15];
      return [one, one, one, one, one];
    })(),
    (() => {
      const one = [2, 0.5, 3.25, 2, 0.5, 2, 3.25, -0];
      return [one, one, one, one, one];
    })(),
    [2, 7, 3, 1, 6, 0, 4, 2, 6, 5, 0, 1],
    [0, 2, 4, 1, 3, 0, 4, 0, 3, 0, 1, 0],
  ),
);
const g22 = Array.from({ length: 5 }, () => [true, false, false, true, true, true]),
  h22 = Array.from({ length: 5 }, () => [3.25, 2, 3.25, 3.25, 1.5, 2]),
  xs22 = [5, 2, 3, 2, 2, 5, 3, 4, 0, 3, 2, 5],
  ys22 = [2, 0, 1, 3, 1, 3, 0, 0, 1, 1, 0, 1];
function f22() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 6;
    try {
      const r = g22[y];
      r[x] ||= 3;
      h22[y][x] += y;
      g22[y][x + 1] = g22[y + 1][x];
    } catch (e) {
      s += 100;
    }
  }
  return [s, g22, h22];
}
attempt("c22", () => f22());
function f23(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 5;
    const t608240 = g[y][x + 1];
    g[y][x + 1] = g[y][x];
  }
  return [s, g, h];
}
attempt("c23", () =>
  f23(
    Array.from({ length: 5 }, () => [12, 9, 2, 1, 11, 10]),
    [
      [13, 15, 15, 3, 3, 4],
      [13, 15, 15, 3, 3, 4],
      [3.25, 0.5, -0, 1.5, 3.25, -0],
      new Array(6).fill(2147483647),
      [13, 15, 15, 3, 3, 4],
    ],
    [5, 3, 4, 2, 4, 3, 1, 4, 0, 5, 1, 4],
    [1, 3, 0, 0, 2, 2, 4, 1, 4, 4, 4, 3],
  ),
);
function f24(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    const r = g[y];
    r[x]++;
    g[y][x] = g[y][x] + 1;
    if (i === 8) g[y] = h[y];
    const t147914 = g[y][x];
    g[y][x] = g[y][x];
    s += r[x] === 5 ? 1 : 2;
  }
  return [s, g, h];
}
attempt("c24", () =>
  f24(
    (() => {
      const one = new Array(4).fill(0.5);
      return [one, one, one, one];
    })(),
    Array.from({ length: 4 }, () => [10, 3, 0, 9]),
    [1, 1, 2, 0, 1, 2, 0, 2, 3, 0, 0, 2],
    [2, 0, 0, 2, 1, 0, 1, 0, 1, 0, 1, 0],
  ),
);
const g25 = Array.from({ length: 4 }, () => new Array(4).fill(1e12)),
  h25 = [Array.from({ length: 4 }, (_, i) => i * 0.5), [-0, 2, 0.5, 7], "abcdefgh", [true, false, false, false]],
  xs25 = [2, 0, 1, 3, 1, 0, 3, 2, 2, 3, 3, 1],
  ys25 = [0, 3, 2, 0, 1, 3, 0, 1, 1, 3, 3, 0];
function f25() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 5;
    s += g25[y + 1][x];
  }
  return [s, g25, h25];
}
attempt("c25", () => f25());
function f26(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 10,
      y = (i * 3) % 6;
    const r = g[y];
    r[x] = Math.max(r[x], g[y][x]);
    s += r[x];
    r[x] -= 2;
  }
  return [s, g, h];
}
attempt("c26", () =>
  f26(
    [
      [false, false, true, true, true, false, true, false],
      [12, 15, 4, 5, 11, 11, 7, 6],
      [12, 15, 4, 5, 11, 11, 7, 6],
      [true, true, false, false, true, true, false, false],
      [12, 15, 4, 5, 11, 11, 7, 6],
    ],
    [
      [".", ".", "#", ".", "#", ".", ".", "#"],
      [".", ".", "#", ".", "#", ".", ".", "#"],
      [[1], [2], [3]],
      [".", ".", "#", ".", "#", ".", ".", "#"],
      [".", ".", "#", ".", "#", ".", ".", "#"],
    ],
    [3, 6, 7, 4, 6, 1, 1, 7, 4, 2, 5, 4],
    [4, 0, 0, 0, 4, 0, 2, 1, 0, 4, 1, 3],
  ),
);
attempt("c27", () => {
  const xs = [0, 1, 3, 1, 1, 0, 1, 3, 2, 2, 1, 2],
    ys = [4, 0, 0, 3, 0, 5, 3, 0, 0, 4, 4, 3];
  const g = [
      [6, 14, 2, 15],
      [6, 14, 2, 15],
      [6, 14, 2, 15],
      [true, false, true, false],
      [6, 14, 2, 15],
      [6, 14, 2, 15],
    ],
    h = [
      [3, 6, 6, 15],
      new Array(4).fill(0.5),
      new Array(4).fill(0.5),
      new Array(4).fill(0.5),
      [5, 6, 3, "x"],
      new Array(4).fill(0.5),
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 6;
    if (i === 6) g[2][1] = "z";
    if (g[y][x + 1] < 3) g[y][x] = 5;
  }
  return [s, g, h];
});
const g28 = [[4, 11, 14, 6], new Float64Array(8), ["#", "#", ".", "#"], [4, 11, 14, 6]],
  h28 = [
    [7, 6, 3, undefined],
    new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
      get(t, k, r) {
        effects += 7;
        return Reflect.get(t, k, r);
      },
      set(t, k, v, r) {
        effects += 70;
        return Reflect.set(t, k, v, r);
      },
    }),
    [12, 15, 12, 14],
    [0, 13, 5, 2],
  ],
  xs28 = [3, 0, 3, 2, 3, 0, 1, 1, 3, 2, 3, 1],
  ys28 = [3, 0, 1, 0, 2, 2, 0, 0, 2, 0, 1, 0];
function f28() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 5;
    for (let d = 0; d < 2; d++) {
      const r = g28[y];
      if (i === 7) g28[y] = [6, 15, 6, 3, 0, 5, 15, 12];
      s += r[x];
      s += g28[0][x];
      if (i === 4) g28[1].length = 2;
      s += h28[y][x] | 0;
      g28[y][0] = g28[y][0] & 7;
    }
  }
  return [s, g28, h28];
}
attempt("c28", () => f28());
function f29(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 5;
    if (!g[0][x]) s++;
    s += g[y][x];
    if (g[y][x] < 1e10) g[y][x] = -1;
    if (i === 9) break;
  }
  return [s, g, h];
}
attempt("c29", () =>
  f29(
    (() => {
      const one = [2, 0.5, 7, 2];
      return [one, one, one, one];
    })(),
    [[9, 13, 6, 0], Array.from({ length: 4 }, (_, i) => i * 0.5), [9, 13, 6, 0], [9, 13, 6, 0]],
    [1, 2, 3, 2, 1, 3, 0, 1, 1, 0, 2, 0],
    [1, 1, 2, 3, 1, 2, 3, 1, 2, 3, 0, 2],
  ),
);
function f30(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 5;
    g[y + 1][x]++;
  }
  return [s, g, h];
}
attempt("c30", () =>
  f30(
    [
      [".", ".", "#", ".", "#", "#"],
      [".", ".", "#", ".", "#", "#"],
      [".", ".", "#", ".", "#", "#"],
      [".", ".", "#", ".", "#", "#"],
      [".", ".", "#", ".", "#", "#"],
    ],
    [[14, 8, 12, 6, 10, 15], [14, 8, 12, 6, 10, 15], [14, 8, 12, 6, 10, 15], [14, 8, 12, 6, 10, 15], []],
    [2, 4, 1, 5, 4, 5, 5, 2, 3, 5, 5, 3],
    [4, 1, 0, 3, 0, 3, 1, 1, 4, 3, 0, 1],
  ),
);
function f31(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    for (let d = 0; d < 2; d++) {
      const r = g[y];
      g[y][x + 1]++;
      if (r[x] < x) g[y][x] = 3;
      if (!r[x]) s++;
      if (i === 4) g[1].length = 2;
    }
  }
  return [s, g, h];
}
attempt("c31", () =>
  f31(
    (() => {
      const one = [1.5, -0, 1.5, 2, 3.25, 1.5];
      return [one, one, one, one, one];
    })(),
    Array.from({ length: 5 }, () => [".", ".", ".", ".", ".", "#"]),
    [4, 1, 4, 1, 2, 4, 4, 1, 1, 3, 1, 3],
    [2, 4, 3, 2, 2, 4, 1, 2, 4, 1, 4, 2],
  ),
);
const g32 = (() => {
    const one = [7, 0, 12, 14];
    return [one, one, one, one, one, one];
  })(),
  h32 = [
    [8, 15, 11, 5],
    [4, 11, 14, 1],
    [11, 7, 8, 5],
    [8, 15, 11, 5],
    [8, 15, 11, 5],
    [8, 15, 11, 5],
  ],
  xs32 = [2, 1, 3, 1, 2, 2, 2, 3, 1, 3, 2, 1],
  ys32 = [1, 5, 5, 5, 5, 0, 3, 0, 0, 4, 3, 0];
function f32() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 6;
    const r = g32[y];
    r[x] = Math.max(r[x], g32[y + 1][x]);
    if (i === 4) g32[y].push(1);
    r[x]++;
    const t223131 = r[x];
    r[x] = r[x];
    if (i === 4) g32[y].push(1);
  }
  return [s, g32, h32];
}
attempt("c32", () => f32());
function f33(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 5;
    if (i === 6) g[y][x] = 0.5;
    s += h[y][x] + h[y][x];
    if (g[0][x] > i) g[0][x] = g[0][x] - i;
    else g[0][x] = g[0][x] + 3;
  }
  return [s, g, h];
}
attempt("c33", () =>
  f33(
    Array.from({ length: 5 }, () => [6, 2, 13, 11, 4, 4, 1, 9]),
    Array.from({ length: 5 }, () => [3, 4, 14, 5, 1, 14, 10, 9]),
    [1, 0, 7, 2, 0, 2, 0, 2, 3, 6, 2, 6],
    [1, 2, 3, 4, 4, 0, 2, 0, 4, 1, 3, 0],
  ),
);
function f34(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    const r = g[y];
    if (i === 7) g[y] = [4, 3, 14, 12, 6, 0, 5, 4];
    r[x] -= 2;
    g[y + 1][x] = g[y][x];
    g[y][x] += i;
    if (i === 6) Object.freeze(g[y]);
  }
  return [s, g, h];
}
attempt("c34", () =>
  f34(
    Array.from({ length: 6 }, () => [10, 1, 13, 7]),
    Array.from({ length: 6 }, () => new Array(4).fill(0.5)),
    [3, 1, 0, 1, 3, 3, 1, 0, 1, 2, 3, 0],
    [5, 0, 0, 4, 1, 0, 4, 3, 3, 2, 4, 4],
  ),
);
attempt("c35", () => {
  const xs = [2, 1, 3, 2, 2, 0, 0, 1, 0, 2, 1, 3],
    ys = [4, 0, 1, 3, 1, 4, 3, 0, 4, 4, 0, 0];
  const g = [
      Array.from({ length: 4 }, (_, i) => i * 1),
      [-0, -0, 3.25, 0.5],
      [-0, -0, 3.25, 0.5],
      [-0, -0, 3.25, 0.5],
      [-0, -0, 3.25, 0.5],
    ],
    h = Array.from({ length: 5 }, () => [6, 6, 4, null]);
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    const r = g[y];
    log.push("e" + i);
    g[x][y] = g[y + 1][x] + 2;
    if (i === 6) g[2][1] = "z";
    r[x] ||= 1;
  }
  return [s, g, h];
});
function f36(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    s += h[y][x];
    s += g[y][x];
    s += h[y][x];
  }
  return [s, g, h];
}
attempt("c36", () =>
  f36(
    [
      [11, 4, 14, 4, 0, 7, 11, 9],
      [11, 4, 14, 4, 0, 7, 11, 9],
      [11, 4, 14, 4, 0, 7, 11, 9],
      [10, 12, 6, 14, 5, 8, 3, 2],
      [11, 4, 14, 4, 0, 7, 11, 9],
      [3, 10, 9, 15, 12, 13, 4, 4],
    ],
    Array.from({ length: 6 }, () => [5, 5, 13, 8, 7, 8, 7, 2]),
    [5, 0, 2, 7, 0, 2, 2, 5, 6, 1, 7, 0],
    [5, 3, 4, 2, 2, 5, 0, 5, 3, 5, 1, 5],
  ),
);
const g37 = [
    new Array(8).fill(Infinity),
    [11, 2, 2, 13, 6, 10, 6, 10],
    new Array(8).fill(Infinity),
    new Array(8).fill(Infinity),
    [false, true, true, false, false, true, false, true],
    new Array(8).fill(Infinity),
  ],
  h37 = Array.from({ length: 6 }, () => new Array(8).fill(1e12)),
  xs37 = [1, 1, 2, 0, 0, 6, 3, 5, 7, 6, 0, 5],
  ys37 = [2, 0, 0, 0, 3, 4, 2, 1, 5, 4, 5, 5];
function f37() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 6;
    g37[y][x + 1] = g37[y][x + 1] & 7;
    g37[x][y] += x;
    g37[y][x] += i;
  }
  return [s, g37, h37];
}
attempt("c37", () => f37());
attempt("c38", () => {
  const xs = [3, 2, 3, 7, 0, 1, 5, 3, 0, 4, 4, 4],
    ys = [2, 2, 3, 1, 1, 0, 3, 0, 1, 3, 3, 1];
  const g = [
      [7, 9, 5, 3, 8, 13, 10, 12],
      [13, 11, 15, 15, 2, 13, 11, 6],
      [7, 9, 5, 3, 8, 13, 10, 12],
      [7, 9, 5, 3, 8, 13, 10, 12],
      [7, 9, 5, 3, 8, 13, 10, 12],
    ],
    h = Array.from({ length: 5 }, () => [5, 11, 2, 1, 4, 15, 0, 6]);
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    if (i === 6) g[2][1] = "z";
    g[y][x] = Math.max(g[y][x], g[y][x]);
  }
  return [s, g, h];
});
function f39(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 5;
    for (let d = 0; d < 2; d++) {
      const r = g[y];
      if (g[y + 1][x] < i) g[y][x] = 5;
      if (i === 4) g[1].length = 2;
      s += r[x] + g[y][x];
    }
  }
  return [s, g, h];
}
attempt("c39", () =>
  f39(
    Array.from({ length: 5 }, () => [".", "#", "#", "#"]),
    [
      [14, 0, 11, 4],
      [false, true, false, true],
      [4, 1, 12, 9],
      [14, 0, 11, 4],
      [14, 0, 11, 4],
    ],
    [1, 3, 2, 2, 1, 0, 2, 0, 0, 0, 0, 2],
    [1, 4, 3, 4, 1, 2, 2, 0, 1, 3, 3, 2],
  ),
);
function f40(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 6;
    for (let d = 0; d < 2; d++) {
      const r = g[y];
      g[y][x] = g[0][x] + i;
      r[x] = s;
    }
  }
  return [s, g, h];
}
attempt("c40", () =>
  f40(
    [
      [2, 1.5, 2, 0.5, 1.5, 0.5, 7, 2],
      [5, 0, 7, 1, 1, 8, 5, 2147483648],
      [5, 0, 7, 1, 1, 8, 5, 2147483648],
      [0.5, 7, 0.5, 7, 3.25, 0.5, 1.5, 0.5],
      [5, 0, 7, 1, 1, 8, 5, 2147483648],
      [5, 0, 7, 1, 1, 8, 5, 2147483648],
    ],
    [
      [14, 14, 7, 6, 10, 5, 7, 15],
      [14, 14, 7, 6, 10, 5, 7, 15],
      new Array(8).fill(0.5),
      null,
      [14, 14, 7, 6, 10, 5, 7, 15],
      [14, 14, 7, 6, 10, 5, 7, 15],
    ],
    [5, 4, 1, 7, 5, 1, 0, 4, 0, 2, 1, 7],
    [2, 1, 1, 0, 3, 2, 0, 3, 4, 5, 1, 2],
  ),
);
const g41 = [
    [2, 7, 6, 8, 8],
    Object.freeze([1, 2, 3, 4, 5, 6, 7, 8]),
    [2, 7, 6, 8, 8],
    [2, 7, 6, 8, 8],
    [2, 7, 6, 8, 8],
    [2, 7, 6, 8, 8],
  ],
  h41 = [
    [1, 6, 10, 14, 8, 7],
    [1, 6, 10, 14, 8, 7],
    [1, 6, 10, 14, 8, 7],
    [1, 6, 10, 14, 8, 7],
    [[1], [2], [3]],
    [1, 6, 10, 14, 8, 7],
  ],
  xs41 = [3, 5, 3, 1, 3, 3, 1, 4, 4, 2, 5, 4],
  ys41 = [3, 5, 0, 2, 4, 0, 1, 3, 5, 3, 5, 1];
function f41() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs41[i],
      y = ys41[i];
    const r = g41[y];
    if (i === 3) delete g41[y][x];
    if (r[x] < -1) g41[y][x + 1] = 5;
    g41[y + 1][x] += x;
    g41[y][x] += 3;
    s += g41[y][x] + g41[0][x];
  }
  return [s, g41, h41];
}
attempt("c41", () => f41());
function f42(g, h, xs, ys) {
  let s = 0,
    i = 0;
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 8; x++) {
      i++;
      s += g[y][x];
      if (i === 6) g[2][1] = "z";
    }
  return [s, g, h];
}
attempt("c42", () =>
  f42(
    Array.from({ length: 4 }, () => new Array(8).fill(Infinity)),
    (() => {
      const one = new Array(8).fill(0.5);
      return [one, one, one, one];
    })(),
    [4, 1, 2, 6, 6, 3, 0, 6, 0, 3, 2, 2],
    [2, 1, 0, 2, 0, 1, 0, 2, 1, 3, 2, 1],
  ),
);
function f43(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 7;
    if (g[y][x] < x) g[y][x] = Infinity;
    const t732027 = g[y + 1][x];
    g[y + 1][x] = g[y][x + 1];
    g[y][x + 1] = g[y][x + 1] & 7;
    if (g[0][x] > i) g[0][x] = g[0][x] - x;
    else g[0][x] = g[0][x] + Infinity;
    if (i === 9) break;
  }
  return [s, g, h];
}
attempt("c43", () =>
  f43(
    [[13, 7, 13, 1], new Array(4).fill(0.5), [13, 7, 13, 1], [13, 7, 13, 1], ["#", "#", "#", "#"], [13, 7, 13, 1]],
    [
      [3, 12, 3, 8],
      [3, 12, 3, 8],
      [3, 12, 3, 8],
      [3, 12, 3, 8],
      [3, 12, 3, 8],
      [true, false, false, true],
    ],
    [1, 0, 3, 1, 3, 0, 2, 0, 3, 2, 0, 0],
    [2, 3, 4, 4, 0, 3, 1, 4, 1, 4, 0, 2],
  ),
);
function f44(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 5;
    const t633466 = g[x][y];
    g[x][y] = g[y][x];
    g[y][x] -= x;
    log.push("e" + i);
  }
  return [s, g, h];
}
attempt("c44", () =>
  f44(
    (() => {
      const one = [true, false, false, false, true, true];
      return [one, one, one, one, one];
    })(),
    [
      [0, 11, 6, 8, 9, 13],
      [0, 11, 6, 8, 9, 13],
      [0, 11, 6, 8, 9, 13],
      [6, 14, 7, 9, 4, 0],
      (() => {
        const a = [1, 2, 3, 4, 5, 6];
        Object.defineProperty(a, 2, {
          get() {
            effects += 100;
            return 9;
          },
          set(v) {
            effects += 1000;
          },
          configurable: true,
          enumerable: true,
        });
        return a;
      })(),
    ],
    [1, 2, 3, 4, 2, 2, 4, 5, 3, 0, 0, 4],
    [0, 4, 1, 0, 0, 1, 3, 2, 4, 4, 0, 1],
  ),
);
function f45(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 6;
    const r = g[y];
    g[y + 1][x] = g[y + 1][x] & 7;
    s += g[y][x] === -1 ? 1 : 2;
    if (i === 4) g[y].push(1);
    r[x] ||= NaN;
    log.push("e" + i);
  }
  return [s, g, h];
}
attempt("c45", () =>
  f45(
    [
      [15, 14, 7, 8, 3, 11, 11, 1],
      [15, 14, 7, 8, 3, 11, 11, 1],
      [15, 14, 7, 8, 3, 11, 11, 1],
      [15, 14, 7, 8, 3, 11, 11, 1],
      [15, 14, 7, 8, 3, 11, 11, 1],
      [[1], [2], [3]],
    ],
    Array.from({ length: 6 }, () => [1.5, 2, 3.25, 1.5, 3.25, 3.25, 2, -0]),
    [2, 6, 5, 2, 4, 4, 7, 5, 6, 2, 4, 0],
    [1, 3, 5, 0, 1, 1, 5, 5, 3, 2, 1, 0],
  ),
);
const g46 = Array.from({ length: 4 }, () => [5, 2, 7, 3]),
  h46 = [new Array(4).fill(0), new Array(4).fill(0), new Array(4).fill(0), new Float64Array(8)],
  xs46 = [0, 3, 0, 0, 0, 2, 1, 0, 0, 2, 0, 1],
  ys46 = [0, 2, 2, 2, 2, 3, 2, 3, 3, 0, 0, 2];
function f46() {
  let s = 0,
    i = 0;
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      i++;
      s += g46[y][x] === 1 ? 1 : 2;
    }
  return [s, g46, h46];
}
attempt("c46", () => f46());
function f47(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 5;
    g[y][x] = g[y + 1][x] + 1;
    if (g[y][x + 1] < i) g[y][0] = i;
    s += g[x][y] | 0;
  }
  return [s, g, h];
}
attempt("c47", () =>
  f47(
    [
      [-0, 3.25, 1.5, 1.5, 1.5, 1.5],
      [-0, 3.25, 1.5, 1.5, 1.5, 1.5],
      null,
      [-0, 3.25, 1.5, 1.5, 1.5, 1.5],
      [-0, 3.25, 1.5, 1.5, 1.5, 1.5],
    ],
    (() => {
      const one = [0.5, 7, 7, -0, 0.5, 1.5];
      return [one, one, one, one, one];
    })(),
    [2, 2, 4, 2, 3, 4, 4, 0, 0, 1, 5, 1],
    [4, 3, 1, 4, 2, 0, 0, 2, 4, 2, 4, 0],
  ),
);
attempt("c48", () => {
  const xs = [0, 2, 1, 3, 0, 1, 1, 0, 3, 2, 0, 1],
    ys = [3, 0, 3, 0, 0, 0, 1, 1, 3, 3, 3, 3];
  const g = [[3, 3, 2, 4], [3, 3, 2, 4], new Array(4).fill(Infinity), [0.5, 2, 3.25, 7]],
    h = [Array.from({ length: 4 }, (_, i) => i * 0.5), [0.5, 2, 2, 1.5], [0.5, 2, 2, 1.5], [0.5, 2, 2, 1.5]];
  let s = 0,
    i = 0;
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      i++;
      const r = g[y];
      g[0][x] = r[x] + 1;
      if (i === 8) g[y] = h[y];
      h[y][x] = g[x][y];
      if (i === 4) g[y].push(1);
    }
  return [s, g, h];
});
function f49(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    g[0][x]++;
  }
  return [s, g, h];
}
attempt("c49", () =>
  f49(
    [[0, 4, 10, 1], [0, 11, 12, 4], Array.from({ length: 4 }, (_, i) => i * 0.5), Below.from([1, 2, 3, 4, 5, 6])],
    (() => {
      const one = [0, 2, 11, 7];
      return [one, one, one, one];
    })(),
    [0, 3, 3, 0, 1, 3, 2, 3, 3, 3, 1, 3],
    [3, 0, 2, 2, 2, 1, 3, 2, 3, 0, 2, 0],
  ),
);
attempt("c50", () => {
  const xs = [2, 0, 0, 2, 5, 4, 4, 1, 2, 5, 1, 1],
    ys = [3, 1, 0, 2, 1, 1, 1, 1, 1, 3, 3, 0];
  const g = (() => {
      const one = [1.5, 7, 0.5, 0.5, 1.5, 2];
      return [one, one, one, one];
    })(),
    h = (() => {
      const one = new Array(6).fill(Infinity);
      return [one, one, one, one];
    })();
  let s = 0,
    i = 0;
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 6; x++) {
      i++;
      const r = g[y];
      if (i === 7) g[y] = [false, true, false, true, true, true, false, false];
      const t716706 = g[y][x + 1];
      g[y][x + 1] = r[x];
    }
  return [s, g, h];
});
attempt("c51", () => {
  const xs = [4, 7, 0, 7, 2, 0, 1, 4, 7, 4, 0, 1],
    ys = [1, 1, 2, 4, 1, 3, 5, 0, 1, 0, 1, 0];
  const g = [
      [0.5, 1.5, 2, 7, 2, 0.5, 2, 3.25],
      (() => {
        const a = [1, 2, 3, 4, 5, 6];
        Object.defineProperty(a, 2, {
          get() {
            effects += 100;
            return 9;
          },
          set(v) {
            effects += 1000;
          },
          configurable: true,
          enumerable: true,
        });
        return a;
      })(),
      Array.from({ length: 8 }, (_, i) => i * 1),
      Array.from({ length: 8 }, (_, i) => i * 1),
      Array.from({ length: 8 }, (_, i) => i * 1),
      Array.from({ length: 8 }, (_, i) => i * 1),
    ],
    h = [
      [12, 8, 8, 13, 5, 0, 7, 10],
      [12, 8, 8, 13, 5, 0, 7, 10],
      [12, 8, 8, 13, 5, 0, 7, 10],
      [12, 8, 8, 13, 5, 0, 7, 10],
      [12, 8, 8, 13, 5, 0, 7, 10],
      [12, 8, 8, 13, 5, 0, 7, 10],
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 6;
    try {
      const r = g[y];
      if (g[x][y] < x) g[y][x] = 2;
      g[y][x + 1] += 5;
      const t11527 = g[0][x];
      g[0][x] = r[x];
      g[y + 1][x] = g[y][x + 1];
    } catch (e) {
      s += 100;
    }
  }
  return [s, g, h];
});
const g52 = Array.from({ length: 6 }, () => [1.5, 2, 0.5, 3.25, 1.5, -0, 1.5, 7]),
  h52 = [
    new Array(8).fill(Infinity),
    [0.5, 7, 7, 2, -0, 3.25, 3.25, 3.25],
    Array.from({ length: 8 }, (_, i) => i * 1),
    [0.5, 7, 7, 2, -0, 3.25, 3.25, 3.25],
    [0.5, 7, 7, 2, -0, 3.25, 3.25, 3.25],
    new Float64Array(8),
  ],
  xs52 = [4, 0, 7, 5, 0, 6, 7, 2, 3, 6, 4, 5],
  ys52 = [5, 3, 4, 2, 1, 5, 4, 1, 0, 1, 2, 1];
function f52() {
  let s = 0,
    i = 0;
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 8; x++) {
      i++;
      if (i === 4) g52[y].push(1);
      if (!g52[0][x]) s++;
    }
  return [s, g52, h52];
}
attempt("c52", () => f52());
attempt("c53", () => {
  const xs = [1, 2, 1, 4, 6, 3, 3, 4, 6, 5, 3, 1],
    ys = [5, 5, 4, 1, 2, 4, 2, 3, 3, 1, 1, 5];
  const g = [
      new Array(8).fill(Infinity),
      new Array(8).fill(Infinity),
      [0, 3, 12, 1, 13, 5, 5, 0],
      [4, 2, 15, 2, 0, 0, 9, 0],
      [7, 6, 7, 0, 14, 15, 12, 14],
      new Array(8).fill(0),
    ],
    h = (() => {
      const one = new Array(8).fill(1e12);
      return [one, one, one, one, one, one];
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    for (let d = 0; d < 2; d++) {
      s += g[y][x];
      g[0][x] = 2;
    }
  }
  return [s, g, h];
});
const g54 = [
    [10, 14, 9, 13, 8, 3],
    [10, 14, 9, 13, 8, 3],
    [10, 14, 9, 13, 8, 3],
    [10, 14, 9, 13, 8, 3],
  ],
  h54 = (() => {
    const one = new Array(6).fill(-0);
    return [one, one, one, one];
  })(),
  xs54 = [4, 0, 3, 2, 3, 3, 5, 0, 5, 0, 0, 1],
  ys54 = [1, 2, 1, 3, 3, 3, 2, 2, 1, 2, 0, 0];
function f54() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    g54[y][x]++;
    s += h54[y][x] === 5 ? 1 : 2;
    if (g54[y][0] > x) g54[y][0] = g54[y][0] - 1;
    else g54[y][0] = g54[y][0] + 7;
  }
  return [s, g54, h54];
}
attempt("c54", () => f54());
function f55(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 6;
    g[y][x] -= 1;
    s += g[y][x] | 0;
    if (i === 2) h[y] = g[y];
    h[y][x] = 2;
  }
  return [s, g, h];
}
attempt("c55", () =>
  f55(
    [
      [0.5, 1.5, 3.25, -0, -0, 1.5],
      undefined,
      [0.5, 1.5, 3.25, -0, -0, 1.5],
      [13, 10, 2, 2, 14, 13],
      [2, 7, 6, 10, 2, 1],
      [0.5, 1.5, 3.25, -0, -0, 1.5],
    ],
    [
      [1, 2, 10, 6, 0, 2],
      [7, 1.5, -0, 0.5, 3.25, 0.5],
      [0.5, 0.5, 3.25, 1.5, 2, 2],
      new Uint8Array(8),
      [1, 7, 3, 8, 11, 0],
      [7, 0, 5, 5, 6],
    ],
    [4, 4, 5, 4, 3, 5, 0, 2, 3, 3, 2, 3],
    [4, 5, 2, 2, 5, 4, 4, 5, 4, 2, 4, 0],
  ),
);
function f56(g, h, xs, ys) {
  let s = 0,
    i = 0;
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 8; x++) {
      i++;
      const t581905 = g[x][y];
      g[x][y] = g[0][x];
      if (g[y + 1][x] < 1) g[y][x] = -1;
      g[0][x] = 5;
    }
  return [s, g, h];
}
attempt("c56", () =>
  f56(
    Array.from({ length: 6 }, () => [1, 8, 13, 3, 6, 9, 7, 6]),
    Array.from({ length: 6 }, () => Array.from({ length: 8 }, (_, i) => i * 0.5)),
    [5, 3, 1, 1, 5, 0, 7, 2, 7, 6, 5, 3],
    [0, 5, 4, 2, 2, 4, 3, 3, 2, 0, 0, 0],
  ),
);
function f57(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 6;
    for (let d = 0; d < 2; d++) {
      const r = g[y];
      r[x] = h[y][x];
      if (i === 8) g[y] = h[y];
      g[y][x] = g[y][x];
    }
  }
  return [s, g, h];
}
attempt("c57", () =>
  f57(
    (() => {
      const one = new Array(6).fill(2147483647);
      return [one, one, one, one, one, one];
    })(),
    (() => {
      const one = [7, 3, 6, 0, 4, "x"];
      return [one, one, one, one, one, one];
    })(),
    [4, 4, 2, 1, 1, 1, 1, 1, 5, 4, 5, 5],
    [4, 5, 2, 0, 1, 3, 0, 1, 1, 4, 0, 3],
  ),
);
attempt("c58", () => {
  const xs = [3, 2, 3, 2, 3, 3, 3, 4, 1, 2, 5, 2],
    ys = [1, 3, 3, 2, 2, 2, 0, 0, 0, 2, 2, 2];
  const g = Array.from({ length: 4 }, () => [11, 7, 12, 11, 15, 2]),
    h = [
      [".", "#", "#", "#", "#", "#"],
      [true, true, false, true, false, true],
      [".", "#", "#", "#", "#", "#"],
      [".", "#", "#", "#", "#", "#"],
    ];
  let s = 0,
    i = 0;
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 6; x++) {
      i++;
      g[y][x] ||= -1;
      g[x][y] = -1;
      g[y + 1][x] = g[y + 1][x] & 7;
    }
  return [s, g, h];
});
function f59(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 4;
    s += g[y][x] + g[y][x];
    g[y][x] ||= 1;
    if (i === 6) g[2][1] = "z";
    s += g[y + 1][x];
  }
  return [s, g, h];
}
attempt("c59", () =>
  f59(
    [new Array(6).fill(Infinity), new Array(6).fill(Infinity), new Array(6).fill(Infinity), new Uint8Array(8)],
    Array.from({ length: 4 }, () => new Array(6).fill(2147483647)),
    [1, 2, 0, 4, 4, 3, 1, 4, 4, 1, 4, 5],
    [2, 0, 0, 2, 1, 0, 1, 3, 1, 2, 1, 3],
  ),
);
attempt("c60", () => {
  const xs = [3, 5, 2, 2, 3, 4, 4, 2, 3, 5, 1, 2],
    ys = [3, 0, 4, 1, 0, 0, 3, 4, 2, 3, 4, 4];
  const g = [
      [2, 2, 0, 8, 15, 4],
      [2, 2, 0, 8, 15, 4],
      [4, 15, 5, 3, 7, 5],
      new Uint8Array(8),
      [false, true, false, true, false, true],
    ],
    h = [
      [7, 8, 4, 5, 4, 10],
      Object.freeze([1, 2, 3, 4, 5, 6, 7, 8]),
      [0, 10, 7, 6, 9, 9],
      [1, 1, 7, 6, 1, 2],
      [7, 8, 4, 5, 4, 10],
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 5;
    const r = g[y];
    g[y][x] = g[y][x] & 7;
    r[x] ||= 1;
    g[x][y] = g[y][x + 1] + 3;
  }
  return [s, g, h];
});
const g61 = [[8, 9, 4, 14, 2, 6], [8, 9, 4, 14, 2, 6], Object.freeze([1, 2, 3, 4, 5, 6, 7, 8]), [8, 9, 4, 14, 2, 6]],
  h61 = Array.from({ length: 4 }, () => [4, 8, 4, 2, 3, 4]),
  xs61 = [2, 2, 4, 3, 5, 2, 3, 4, 0, 5, 2, 2],
  ys61 = [2, 1, 3, 3, 2, 3, 3, 3, 2, 0, 1, 0];
function f61() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    g61[y][x]++;
    const t702890 = g61[y][0];
    g61[y][0] = g61[y][x];
  }
  return [s, g61, h61];
}
attempt("c61", () => f61());
const g62 = [
    [false, false, true, false],
    new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
      get(t, k, r) {
        effects += 7;
        return Reflect.get(t, k, r);
      },
      set(t, k, v, r) {
        effects += 70;
        return Reflect.set(t, k, v, r);
      },
    }),
    [5, 4, 2, 9],
    [4, 9, 12, 12],
    [5, 4, 2, 9],
    [5, 4, 2, 9],
  ],
  h62 = Array.from({ length: 6 }, () => [3, 0, 8]),
  xs62 = [3, 2, 3, 0, 2, 2, 3, 1, 1, 1, 3, 1],
  ys62 = [0, 5, 4, 0, 2, 0, 3, 4, 0, 1, 0, 3];
function f62() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 6;
    if (i === 3) delete g62[y][x];
    if (g62[0][x] < -0) g62[0][x] = Infinity;
    g62[y][x] -= i;
    g62[y][x] = 3;
  }
  return [s, g62, h62];
}
attempt("c62", () => f62());
attempt("c63", () => {
  const xs = [0, 2, 2, 0, 2, 1, 1, 2, 3, 0, 3, 1],
    ys = [2, 4, 1, 3, 1, 1, 2, 3, 2, 1, 1, 1];
  const g = [
      [5, 0, 13, 10],
      [1.5, 1.5, -0, -0],
      [1, 4, 1, , 3],
      Array.from({ length: 4 }, (_, i) => i * 1),
      [1.5, 1.5, -0, -0],
    ],
    h = Array.from({ length: 5 }, () => new Array(4).fill(0));
  let s = 0,
    i = 0;
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 4; x++) {
      i++;
      const r = g[y];
      g[y][x + 1] -= i * 0.5;
      r[x] = g[0][x];
    }
  return [s, g, h];
});
function f64(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 6;
    const r = g[y];
    log.push("e" + i);
    s += g[y][x] === i ? 1 : 2;
    if (i === 9) break;
    s += r[x] | 0;
  }
  return [s, g, h];
}
attempt("c64", () =>
  f64(
    [
      [13, 5, 3, 10, 4, 14],
      [14, 0, 5, 15, 3, 11],
      new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
        get(t, k, r) {
          effects += 7;
          return Reflect.get(t, k, r);
        },
        set(t, k, v, r) {
          effects += 70;
          return Reflect.set(t, k, v, r);
        },
      }),
      [2, 9, 11, 4, 8, 10],
      new Array(6).fill(2147483647),
    ],
    [
      [4, 10, 5, 8, 14, 9],
      [4, 10, 5, 8, 14, 9],
      [4, 10, 5, 8, 14, 9],
      [4, 10, 5, 8, 14, 9],
      [4, 10, 5, 8, 14, 9],
    ],
    [1, 1, 1, 1, 3, 3, 3, 0, 2, 5, 2, 0],
    [4, 2, 2, 4, 4, 0, 3, 0, 2, 3, 1, 2],
  ),
);
const g65 = (() => {
    const one = [2, 2, 2, 2];
    return [one, one, one, one, one];
  })(),
  h65 = [
    Array.from({ length: 4 }, (_, i) => i * 0.5),
    Array.from({ length: 4 }, (_, i) => i * 0.5),
    [-0, 2, -0, -0],
    new Array(4).fill(NaN),
    Array.from({ length: 4 }, (_, i) => i * 0.5),
  ],
  xs65 = [1, 0, 2, 2, 1, 1, 3, 1, 1, 3, 2, 3],
  ys65 = [2, 0, 1, 4, 1, 1, 1, 1, 4, 4, 1, 3];
function f65() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs65[i],
      y = ys65[i];
    try {
      g65[0][x] = g65[0][x] & 7;
      if (!g65[y][x]) s++;
      const t825621 = h65[y][x];
      h65[y][x] = g65[y + 1][x];
    } catch (e) {
      s += 100;
    }
  }
  return [s, g65, h65];
}
attempt("c65", () => f65());
attempt("c66", () => {
  const xs = [1, 0, 0, 7, 7, 3, 3, 5, 6, 3, 6, 6],
    ys = [3, 3, 3, 2, 0, 3, 1, 1, 5, 3, 2, 3];
  const g = [
      [8, 14, 10, 0, 1, 4, 9, 12],
      Array.from({ length: 8 }, (_, i) => i * 0.5),
      [8, 14, 10, 0, 1, 4, 9, 12],
      [8, 14, 10, 0, 1, 4, 9, 12],
      [8, 14, 10, 0, 1, 4, 9, 12],
      new Uint8Array(8),
    ],
    h = Array.from({ length: 6 }, () => [12, 7, 3, 6, 8, 1, 10, 9]);
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 6;
    s += g[y][x];
  }
  return [s, g, h];
});
const g67 = [new Array(4).fill(-1), [7, 0.5, 3.25, 7], [1.5, -0, 2, 1.5], new Array(4).fill(-1), new Array(4).fill(-1)],
  h67 = [["#", ".", "#", "."], new Array(4).fill(0), ["#", ".", ".", "."], "abcdefgh", [".", ".", ".", "."]],
  xs67 = [2, 1, 0, 2, 1, 2, 3, 0, 2, 2, 1, 3],
  ys67 = [0, 2, 1, 0, 3, 1, 4, 4, 3, 3, 4, 4];
function f67() {
  let s = 0,
    i = 0;
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 4; x++) {
      i++;
      const r = g67[y];
      g67[0][x] += -1;
      s += g67[y][0];
      r[x] += 1;
    }
  return [s, g67, h67];
}
attempt("c67", () => f67());
function f68(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 6;
    try {
      g[y][x] = i;
      s += g[y][x] | 0;
      if (g[y][x] > 5) g[y][x] = g[y][x] - 1;
      else g[y][x] = g[y][x] + 3;
    } catch (e) {
      s += 100;
    }
  }
  return [s, g, h];
}
attempt("c68", () =>
  f68(
    [
      [1, 0, 2, 4],
      [0, 15, 13, 11],
      [0, 8, 14, 15],
      [0, 15, 13, 11],
      [0, 15, 13, 11],
    ],
    [new Array(4).fill(0), new Array(4).fill(-0), new Array(4).fill(-0), new Array(4).fill(-0), [10, 0, 13, 1]],
    [1, 0, 1, 3, 3, 2, 1, 2, 1, 1, 3, 0],
    [2, 3, 0, 4, 1, 3, 2, 0, 3, 3, 4, 2],
  ),
);
const g69 = [
    [true, true, true, true, false, false],
    Array.from({ length: 6 }, (_, i) => i * 1),
    [11, 2, 12, 5, 6, 14],
    Array.from({ length: 6 }, (_, i) => i * 1),
    Object.seal([1, 2, 3, 4]),
    [6, 5, 8, 2, 2, "x"],
  ],
  h69 = Array.from({ length: 6 }, () => [3, 5, 9, 14, 12, 3]),
  xs69 = [5, 5, 2, 4, 4, 0, 0, 5, 0, 3, 1, 4],
  ys69 = [0, 3, 3, 2, 1, 0, 0, 2, 1, 0, 0, 3];
function f69() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 7;
    const r = g69[y];
    if (i === 2) h69[y] = g69[y];
    s += r[x] + g69[y][x];
    if (g69[y][x] > 5) g69[y][x] = g69[y][x] - -1;
    else g69[y][x] = g69[y][x] + 5;
    g69[0][x] = g69[y][x + 1] + 2;
  }
  return [s, g69, h69];
}
attempt("c69", () => f69());
attempt("cs0", () => {
  const xs = [1, 0, 0, 3, 0, 3, 0, 2, 3, 1, 3, 0],
    ys = [3, 0, 3, 1, 2, 3, 0, 3, 2, 2, 2, 3];
  const g = Array.from({ length: 4 }, () => new Array(4).fill(1e12)),
    h = (() => {
      const a = [new Array(4).fill(0), [1.5, 7, 7, 0.5], [-0, 7, -0, 2], ["#", "#", ".", "."]];
      a[1] = a;
      return a;
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    s += g[0][x] + g[y + 1][x];
    g[y][0] ||= x;
    g[y][0] -= 1;
    if (i === 5) continue;
  }
  return [s, g, h];
});
function fs1(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 5;
    const r = g[y];
    s += g[y][x + 1] + g[y + 1][x];
    if (r[x] < 3) h[y][x] = 1;
    const t586677 = g[0][x];
    g[0][x] = g[0][x];
  }
  return [s, g, h];
}
attempt("cs1", () =>
  fs1(
    Array.from({ length: 5 }, () => [0, 7, 9, 15, 15, 9, 10, 14]),
    (() => {
      const a = [
        [1, 8, 2, 5, 5, 8, 4, null],
        new Array(8).fill(0),
        new Array(8).fill(-0),
        [5, 15, 1, 7, 11, 2, 9, 13],
        new Array(8).fill(NaN),
      ];
      a[3] = a;
      return a;
    })(),
    [6, 2, 6, 4, 4, 0, 7, 5, 4, 7, 6, 5],
    [2, 2, 4, 1, 3, 3, 3, 4, 3, 4, 4, 2],
  ),
);
function fs2(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    h[y][x] ||= undefined;
    g[y][x] += i;
  }
  return [s, g, h];
}
attempt("cs2", () =>
  fs2(
    [
      [0.5, 1.5, 7, 1.5, 0.5, 7],
      [-0, 3.25, 7, 7, 1.5, -0],
      [2, 14, 8, 0, 3, 12],
      Array.from({ length: 6 }, (_, i) => i * 0.5),
      [0.5, 1.5, 7, 1.5, 0.5, 7],
    ],
    [new Array(6).fill(-1), new Array(6).fill(-1), null, [".", "#", "#", "#", "#", "."], new Array(6).fill(-1)],
    [5, 4, 3, 3, 4, 1, 5, 4, 1, 5, 2, 0],
    [2, 4, 0, 2, 2, 3, 0, 1, 3, 2, 4, 0],
  ),
);
attempt("cs3", () => {
  const xs = [3, 4, 1, 1, 2, 3, 4, 3, 0, 5, 0, 3],
    ys = [5, 2, 4, 1, 1, 3, 4, 4, 3, 3, 2, 2];
  const g = (() => {
      const a = [
        [13, 11, 11, 5, 3, 9],
        [2, 15, 6, 1, 7, 8],
        [2, 4, 0, 5, 8, undefined],
        new Array(6).fill(1e12),
        new Array(6).fill(NaN),
        [false, true, true, true, true, false],
      ];
      a[5] = a;
      return a;
    })(),
    h = (() => {
      const a = [
        [2, 2, -0, 3.25, 1.5, 2],
        [1.5, 0.5, 1.5, -0, 7, -0],
        [1, 5, 14, 0, 13, 6],
        [2, -0, 0.5, 7, 7, -0],
        [1.5, 0.5, 1.5, -0, 2, 7],
        [7, 5, 6, 7, 4, 1.5],
      ];
      a[5] = a;
      return a;
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    try {
      g[y][x] += 1;
    } catch (e) {
      s += 100;
    }
  }
  return [s, g, h];
});
attempt("cs4", () => {
  const xs = [2, 2, 5, 5, 3, 0, 5, 2, 0, 5, 1, 2],
    ys = [4, 1, 3, 4, 1, 0, 1, 4, 1, 4, 0, 4];
  const g = [
      new Array(6).fill(0),
      [7, 13, 7, 8, 8, 9],
      [0.5, -0, 2, 0.5, 2, 7],
      new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
        get(t, k, r) {
          effects += 7;
          return Reflect.get(t, k, r);
        },
        set(t, k, v, r) {
          effects += 70;
          return Reflect.set(t, k, v, r);
        },
      }),
      [7, 13, 7, 8, 8, 9],
    ],
    h = Array.from({ length: 5 }, () => [7, 7, 7, 1.5, 0.5, 7]);
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 5;
    const r = g[y];
    g[x][y] = 5;
    r[x] += 2;
    if (r[x] < 5) r[x] = 2;
  }
  return [s, g, h];
});
const gs5 = (() => {
    const a = [
      new Array(6).fill(-1),
      [5, 8, 15, 1, 8, 7],
      [true, true, true, true, false, true],
      ["#", "#", "#", "#", ".", "."],
      [8, 5, 6, 5, 0, "x"],
    ];
    a[0] = a;
    return a;
  })(),
  hs5 = (() => {
    const a = [
      [true, false, false, false, true, false],
      [true, true, false, false, true, false],
      [7, 1.5, 2, -0, 1.5, 3.25],
      [true, false, true, false, false, false],
      [5, 5, 13, 0, 13, 9],
    ];
    a[0] = a;
    return a;
  })(),
  xss5 = [4, 2, 2, 2, 0, 1, 1, 0, 5, 3, 3, 5],
  yss5 = [4, 4, 4, 3, 0, 0, 3, 4, 4, 0, 1, 1];
function fs5() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 6;
    gs5[y + 1][x] = 2;
    if (gs5[x][y] < x) gs5[y][x] = -1;
    s += gs5[x][y];
    gs5[x][y]++;
  }
  return [s, gs5, hs5];
}
attempt("cs5", () => fs5());
function fs6(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    const r = g[y];
    if (i === 5) continue;
    g[y][x] = Math.max(g[y][x], g[y + 1][x]);
    r[x] = 1;
  }
  return [s, g, h];
}
attempt("cs6", () =>
  fs6(
    (() => {
      const a = [
        [false, false, true, true, false, false, false, true],
        [false, true, false, true, true, true, false, false],
        [5, 14, 4, 1, 12, 10, 10, 9],
        [5, 3, 4, 15, 3, 13, 7, 5],
        [3, 13, 0, 11, 0, 7, 10, 6],
      ];
      a[1] = a;
      return a;
    })(),
    (() => {
      const a = [
        new Array(8).fill(-0),
        [7, 11, 6, 12, 2, 4, 11, 4],
        new Array(8).fill(-1),
        [10, 14, 4, 11, 13, 4, 3, 8],
        Array.from({ length: 8 }, (_, i) => i * 1),
      ];
      a[2] = a;
      return a;
    })(),
    [7, 3, 3, 1, 7, 5, 0, 6, 5, 0, 0, 2],
    [4, 0, 0, 1, 4, 3, 1, 1, 3, 1, 3, 2],
  ),
);
function fs7(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    g[y][x] = i + 1;
    s += g[y][x];
  }
  return [s, g, h];
}
attempt("cs7", () =>
  fs7(
    Array.from({ length: 5 }, () => new Array(8).fill(0.5)),
    [
      ["#", ".", "#", ".", ".", "#", "#", "#"],
      new Array(8).fill(-0),
      ["#", ".", "#", ".", ".", "#", "#", "#"],
      Object.seal([1, 2, 3, 4]),
      ["#", ".", "#", ".", ".", "#", "#", "#"],
    ],
    [7, 7, 0, 1, 3, 2, 3, 4, 4, 7, 4, 1],
    [4, 2, 1, 0, 1, 0, 1, 1, 2, 1, 4, 0],
  ),
);
function fs8(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    const r = g[y];
    r[x]++;
    g[y][0] = Math.max(g[y][0], h[y][x]);
  }
  return [s, g, h];
}
attempt("cs8", () =>
  fs8(
    (() => {
      const a = [
        [0, 13, 5, 0, 15, 3, 14, 12],
        [4, 14, 7, 8, 4, 3, 5, 1],
        new Array(8).fill(0.5),
        [5, 15, 11, 14, 4, 5, 7, 6],
        [10, 12, 13, 4, 2, 9, 12, 4],
      ];
      a[4] = a;
      return a;
    })(),
    (() => {
      const a = [
        Array.from({ length: 8 }, (_, i) => i * 0.5),
        new Array(8).fill(0),
        [true, false, false, true, false, true, false, false],
        [15, 0, 9, 4, 7, 4, 11, 12],
        ["#", "#", ".", "#", "#", ".", ".", "."],
      ];
      a[3] = a;
      return a;
    })(),
    [1, 4, 4, 1, 1, 7, 6, 6, 5, 5, 0, 7],
    [1, 0, 1, 0, 4, 0, 2, 0, 4, 2, 4, 3],
  ),
);
attempt("cs9", () => {
  const xs = [0, 1, 2, 1, 2, 2, 2, 1, 0, 2, 2, 2],
    ys = [2, 1, 5, 4, 5, 4, 0, 5, 3, 0, 0, 0];
  const g = (() => {
      const a = [
        [5, 14, 14, 4],
        [false, true, false, true],
        [3.25, 1.5, 3.25, 3.25],
        [15, 13, 13, 4],
        [8, 7, 6],
        new Array(4).fill(0.5),
      ];
      a[5] = a;
      return a;
    })(),
    h = (() => {
      const a = [
        new Array(4).fill(0),
        [11, 3, 7, 9],
        new Array(4).fill(NaN),
        [7, 4, 13, 14],
        [10, 15, 7, 3],
        [15, 5, 13, 9],
      ];
      a[0] = a;
      return a;
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    g[y + 1][x]++;
  }
  return [s, g, h];
});
function fs10(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 6;
    const r = g[y];
    if (i === 4) g[1].length = 2;
    s += g[y][x + 1];
    g[y][x + 1]++;
    r[x]++;
  }
  return [s, g, h];
}
attempt("cs10", () =>
  fs10(
    [
      [false, false, false, false, false, false],
      [false, false, false, false, false, false],
      "abcdefgh",
      ["#", "#", ".", ".", "#", "#"],
      [2, 15, 5, 11, 5, 5],
      new Array(6).fill(0),
    ],
    (() => {
      const a = [
        [5, 8, 6, 4, 8],
        [6, 6, 15, 7, 0, 12],
        [2, 3.25, -0, 0.5, 0.5, 2],
        new Array(6).fill(0.5),
        [".", "#", "#", ".", ".", "."],
        Array.from({ length: 6 }, (_, i) => i * 1),
      ];
      a[0] = a;
      return a;
    })(),
    [2, 1, 0, 2, 4, 0, 3, 4, 5, 5, 4, 3],
    [2, 4, 3, 1, 3, 4, 2, 5, 1, 1, 2, 2],
  ),
);
function fs11(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 5;
    g[y][x] += i;
    if (i === 5) g.length = 2;
  }
  return [s, g, h];
}
attempt("cs11", () =>
  fs11(
    (() => {
      const one = [8, 2, 7, 11];
      return [one, one, one, one, one];
    })(),
    [
      [10, 0, 14, 3],
      [10, 0, 14, 3],
      [true, false, false, false],
      [10, 0, 14, 3],
      [10, 0, 14, 3],
    ],
    [1, 3, 3, 1, 1, 0, 1, 3, 1, 0, 1, 0],
    [2, 4, 3, 4, 1, 3, 1, 0, 4, 4, 1, 0],
  ),
);
const gs12 = (() => {
    const a = [
      [".", ".", "#", "."],
      [false, false, false, true],
      [true, false, true, false],
      [9, 10, 5, 13],
      [1.5, 2, 3.25, 1.5],
      [".", ".", ".", "#"],
    ];
    a[5] = a;
    return a;
  })(),
  hs12 = Array.from({ length: 6 }, () => [-0, 7, -0, 1.5]),
  xss12 = [0, 0, 1, 3, 1, 3, 1, 2, 2, 2, 1, 3],
  yss12 = [4, 0, 1, 4, 1, 3, 2, 0, 0, 5, 1, 0];
function fs12() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 6;
    try {
      if (gs12[y][x] > i) gs12[y][x] = gs12[y][x] - "t";
      else gs12[y][x] = gs12[y][x] + -1;
      if (gs12[y][x] > 2) gs12[y][x] = gs12[y][x] - y;
      else gs12[y][x] = gs12[y][x] + y;
    } catch (e) {
      s += 100;
    }
  }
  return [s, gs12, hs12];
}
attempt("cs12", () => fs12());
const gs13 = Array.from({ length: 6 }, () => [4, 12, 7, 15, 7, 8]),
  hs13 = (() => {
    const a = [
      new Array(6).fill(2147483647),
      [-0, -0, -0, 3.25, 7, -0],
      [true, true, false, false, false, true],
      new Array(6).fill(2147483647),
      new Array(6).fill(1e12),
      [".", "#", "#", "#", "#", "#"],
    ];
    a[5] = a;
    return a;
  })(),
  xss13 = [0, 4, 2, 1, 0, 5, 2, 1, 0, 4, 4, 2],
  yss13 = [0, 0, 0, 4, 4, 5, 4, 0, 1, 3, 1, 5];
function fs13() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 7;
    for (let d = 0; d < 2; d++) {
      const r = gs13[y];
      gs13[y][x] ||= i;
      if (r[x] < 1e10) gs13[y][x] = -1;
    }
  }
  return [s, gs13, hs13];
}
attempt("cs13", () => fs13());
attempt("cs14", () => {
  const xs = [0, 1, 4, 0, 4, 4, 5, 0, 4, 5, 4, 3],
    ys = [4, 2, 5, 5, 5, 3, 3, 0, 5, 5, 1, 2];
  const g = (() => {
      const a = [
        [14, 2, 11, 7, 2, 9],
        new Array(6).fill(0),
        new Array(6).fill(-1),
        [2, 6, 1, 8, 5, , 3],
        Array.from({ length: 6 }, (_, i) => i * 1),
        [1, 8, 1, 9, 9, 4],
      ];
      a[5] = a;
      return a;
    })(),
    h = (() => {
      const one = [5, 5, 4, 8, 0];
      return [one, one, one, one, one, one];
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 8,
      y = (i * 3) % 7;
    try {
      const r = g[y];
      r[x] = r[x] & 7;
      if (i === 5) continue;
      s += g[0][x] === i ? 1 : 2;
      const t794356 = g[y + 1][x];
      g[y + 1][x] = g[y][x];
      if (g[y][x] > x) g[y][x] = g[y][x] - i;
      else g[y][x] = g[y][x] + 5;
    } catch (e) {
      s += 100;
    }
  }
  return [s, g, h];
});
attempt("cs15", () => {
  const xs = [1, 1, 1, 0, 2, 2, 2, 0, 1, 2, 3, 2],
    ys = [3, 3, 0, 3, 2, 3, 0, 1, 2, 2, 3, 1];
  const g = (() => {
      const a = [
        [5, 7, 11, 2],
        Array.from({ length: 4 }, (_, i) => i * 0.5),
        [4, 1, 7, 2147483648],
        new Array(4).fill(0),
      ];
      a[0] = a;
      return a;
    })(),
    h = (() => {
      const a = [
        ["#", ".", "#", "#"],
        [7, 6, 14, 13],
        [3, 14, 7, 3],
        [1, 1, 1, 13],
      ];
      a[3] = a;
      return a;
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    if (g[y][x] > 2) g[y][x] = g[y][x] - y;
    else g[y][x] = g[y][x] + -1;
    if (g[0][x] < 2) g[x][y] = -1;
    if (g[x][y] > 3) g[x][y] = g[x][y] - 0.5;
    else g[x][y] = g[x][y] + 1;
  }
  return [s, g, h];
});
attempt("cs16", () => {
  const xs = [0, 2, 2, 2, 3, 2, 3, 3, 0, 2, 0, 1],
    ys = [0, 0, 1, 1, 2, 1, 1, 2, 1, 1, 4, 3];
  const g = (() => {
      const a = [
        [6, 6, 5],
        [2, 0.5, 7, 7],
        [0, 9, 10, 0],
        [7, 12, 5, 14],
        [7, 5, 6, 2147483648],
        [0.5, 1.5, 7, 1.5],
      ];
      a[5] = a;
      return a;
    })(),
    h = (() => {
      const a = [
        new Array(4).fill(1e12),
        [3.25, 1.5, 3.25, 2],
        ["#", ".", "#", "."],
        [1, 2, 1, undefined],
        [6, 3, 7, null],
        [false, true, false, true],
      ];
      a[0] = a;
      return a;
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    s += g[y][x];
  }
  return [s, g, h];
});
function fs17(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 4;
    const r = g[y];
    s += g[y + 1][x] | 0;
    s += r[x];
    s += g[y][0] + h[y][x];
  }
  return [s, g, h];
}
attempt("cs17", () =>
  fs17(
    (() => {
      const a = [new Array(4).fill(-1), new Array(4).fill(0), [8, 11, 12, 15], [8, 12, 14, 12]];
      a[0] = a;
      return a;
    })(),
    (() => {
      const a = [Array.from({ length: 4 }, (_, i) => i * 1), [0, 14, 7, 11], [15, 9, 8, 7], [13, 14, 3, 7]];
      a[0] = a;
      return a;
    })(),
    [1, 2, 1, 2, 2, 1, 0, 3, 2, 3, 0, 3],
    [0, 2, 1, 0, 2, 1, 2, 3, 0, 1, 0, 1],
  ),
);
const gs18 = (() => {
    const a = [
      new Array(6).fill(Infinity),
      [".", "#", "#", "#", ".", "."],
      [5, 11, 3, 11, 12, 10],
      Array.from({ length: 6 }, (_, i) => i * 0.5),
      Array.from({ length: 6 }, (_, i) => i * 1),
    ];
    a[4] = a;
    return a;
  })(),
  hs18 = (() => {
    const a = [
      Array.from({ length: 6 }, (_, i) => i * 1),
      new Array(6).fill(-0),
      new Array(6).fill(Infinity),
      [1, 10, 8, 8, 6, 6],
      [0.5, 1.5, 7, 3.25, 2, 3.25],
    ];
    a[3] = a;
    return a;
  })(),
  xss18 = [4, 4, 3, 0, 3, 4, 2, 2, 1, 5, 1, 1],
  yss18 = [4, 1, 1, 2, 2, 4, 2, 0, 3, 0, 1, 1];
function fs18() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    try {
      if (i === 3) delete gs18[y][x];
      gs18[y][x] = Math.max(gs18[y][x], gs18[y][x]);
      gs18[y][x + 1] ||= 3;
      s += gs18[y][x];
      const t195807 = gs18[y][x + 1];
      gs18[y][x + 1] = hs18[y][x];
    } catch (e) {
      s += 100;
    }
  }
  return [s, gs18, hs18];
}
attempt("cs18", () => fs18());
const gs19 = Array.from({ length: 6 }, () => [11, 14, 9, 10]),
  hs19 = (() => {
    const a = [
      [5, 7, 2, 10],
      new Array(4).fill(-0),
      [3, 9, 5, 10],
      [13, 1, 6, 5],
      [5, 7, 15, 3],
      new Array(4).fill(NaN),
    ];
    a[5] = a;
    return a;
  })(),
  xss19 = [2, 0, 0, 2, 2, 1, 0, 0, 1, 3, 2, 0],
  yss19 = [0, 1, 1, 5, 0, 3, 1, 4, 3, 2, 3, 0];
function fs19() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i % 6,
      y = (i * 3) % 7;
    const r = gs19[y];
    gs19[y + 1][x] = r[x];
    s += gs19[x][y];
  }
  return [s, gs19, hs19];
}
attempt("cs19", () => fs19());
attempt("cs20", () => {
  const xs = [0, 1, 2, 4, 5, 4, 4, 2, 2, 3, 0, 0],
    ys = [2, 1, 1, 5, 5, 4, 0, 3, 2, 2, 0, 0];
  const g = (() => {
      const a = [
        [5, 6, 2, 7, 5, , 3],
        [true, false, true, false, true, false],
        [15, 0, 6, 6, 11, 14],
        [true, false, true, true, true, true],
        [1, 2, 3, 10, 3, 3],
        [5, 2, 1, 14, 4, 0],
      ];
      a[5] = a;
      return a;
    })(),
    h = (() => {
      const a = [
        [".", "#", ".", "#", "#", "#"],
        ["#", ".", "#", ".", ".", "."],
        [15, 11, 9, 9, 11, 13],
        [false, false, true, false, true, true],
        new Array(6).fill(0),
        Array.from({ length: 6 }, (_, i) => i * 0.5),
      ];
      a[0] = a;
      return a;
    })();
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    try {
      g[y][x + 1] -= 2;
      if (g[x][y] > 1) g[x][y] = g[x][y] - -1;
      else g[x][y] = g[x][y] + 1e10;
      s += h[y][x];
      g[y][x] = g[y][x + 1];
    } catch (e) {
      s += 100;
    }
  }
  return [s, g, h];
});
function fs21(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = i & 3,
      y = (i * 3) & 3;
    s += g[y][x];
  }
  return [s, g, h];
}
attempt("cs21", () =>
  fs21(
    (() => {
      const one = Array.from({ length: 6 }, (_, i) => i * 1);
      return [one, one, one, one];
    })(),
    [
      [11, 2, 2, 5, 9, 0],
      new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
        get(t, k, r) {
          effects += 7;
          return Reflect.get(t, k, r);
        },
        set(t, k, v, r) {
          effects += 70;
          return Reflect.set(t, k, v, r);
        },
      }),
      [11, 2, 2, 5, 9, 0],
      [11, 2, 2, 5, 9, 0],
    ],
    [1, 1, 3, 3, 3, 1, 4, 1, 0, 0, 0, 3],
    [3, 0, 0, 2, 0, 2, 2, 1, 1, 3, 0, 2],
  ),
);
const gs22 = Array.from({ length: 4 }, () => [6, 5, 11, 8]),
  hs22 = (() => {
    const one = new Array(4).fill(NaN);
    return [one, one, one, one];
  })(),
  xss22 = [2, 2, 2, 2, 0, 3, 2, 3, 0, 2, 1, 2],
  yss22 = [1, 0, 0, 2, 2, 3, 0, 1, 0, 0, 1, 0];
function fs22() {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 4,
      y = (i * 3 + 1) % 4;
    const r = gs22[y];
    const t828190 = r[x];
    r[x] = gs22[0][x];
    if (i === 4) gs22[1].length = 2;
  }
  return [s, gs22, hs22];
}
attempt("cs22", () => fs22());
attempt("cs23", () => {
  const xs = [3, 5, 0, 0, 0, 5, 1, 5, 4, 4, 3, 3],
    ys = [2, 0, 4, 2, 4, 4, 2, 2, 4, 3, 3, 2];
  const g = Array.from({ length: 5 }, () => [11, 8, 12, 2, 5, 3]),
    h = [
      [5, 8, 3, 4, 4, 1.5],
      [10, 12, 11, 11, 10, 4],
      Object.freeze([1, 2, 3, 4, 5, 6, 7, 8]),
      [5, 7, 9, 13, 13, 5],
      [5, 7, 9, 13, 13, 5],
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = xs[i],
      y = ys[i];
    const r = g[y];
    s += g[y][x] | 0;
    if (i === 6) g[y][x] = 0.5;
    g[y][0] = Math.max(g[y][0], r[x]);
    if (g[0][x] > "t") g[0][x] = g[0][x] - i;
    else g[0][x] = g[0][x] + i;
  }
  return [s, g, h];
});
function fs24(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 6;
    const r = g[y];
    g[y + 1][x] = g[y][x + 1];
    g[y + 1][x]++;
    g[x][y] = -0;
    if (!r[x]) s++;
  }
  return [s, g, h];
}
attempt("cs24", () =>
  fs24(
    (() => {
      const a = [
        [9, 9, 3, 14, 6, 14, 8, 15],
        [10, 3, 14, 1, 5, 9, 8, 9],
        new Array(8).fill(NaN),
        [12, 6, 7, 2, 2, 3, 2, 3],
        [3.25, -0, 0.5, -0, 3.25, 3.25, 2, 3.25],
        [1.5, 7, 7, 7, 2, 1.5, -0, 3.25],
      ];
      a[3] = a;
      return a;
    })(),
    [
      [".", ".", "#", "#", ".", "#", ".", "."],
      [".", ".", "#", "#", ".", "#", ".", "."],
      [-0, 0.5, 7, 1.5, 3.25, 1.5, 3.25, 2],
      [".", ".", "#", "#", ".", "#", ".", "."],
      [".", ".", "#", "#", ".", "#", ".", "."],
      [8, 1, 3, 1, 4, 5, 1, , 3],
    ],
    [2, 0, 5, 7, 0, 5, 0, 2, 3, 1, 2, 2],
    [2, 5, 4, 3, 0, 2, 5, 0, 4, 1, 3, 2],
  ),
);
attempt("cs25", () => {
  const xs = [0, 0, 3, 3, 2, 4, 3, 3, 1, 3, 3, 2],
    ys = [1, 0, 1, 3, 1, 3, 3, 1, 2, 2, 3, 1];
  const g = (() => {
      const a = [
        Array.from({ length: 6 }, (_, i) => i * 1),
        Array.from({ length: 6 }, (_, i) => i * 1),
        [7, 2, 7, 7, 7, 0.5],
        ["#", ".", ".", "#", ".", "#"],
      ];
      a[0] = a;
      return a;
    })(),
    h = [
      [0.5, 7, 3.25, 7, 7, 0.5],
      [[1], [2], [3]],
      [true, true, false, true, true, true],
      [7, 1.5, -0, 0.5, -0, 7],
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 4;
    g[y][x] ||= -1;
  }
  return [s, g, h];
});
attempt("cs26", () => {
  const xs = [2, 1, 0, 2, 3, 5, 5, 4, 5, 0, 2, 4],
    ys = [2, 3, 1, 2, 1, 1, 2, 3, 1, 0, 3, 3];
  const g = (() => {
      const a = [new Array(6).fill(0.5), new Array(6).fill(0), [7, 3.25, 0.5, 0.5, 0.5, 7], [7, -0, 3.25, 1.5, 2, 7]];
      a[2] = a;
      return a;
    })(),
    h = [
      [8, 0, 7, 1, 5, null],
      [8, 0, 7, 1, 5, null],
      [1, 9, 8, 9, 1, 7],
      [8, 0, 7, 1, 5, null],
    ];
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 6,
      y = (i * 3 + 1) % 4;
    g[y][x] = Math.max(g[y][x], g[y][x]);
    s += g[y + 1][x] === i ? 1 : 2;
  }
  return [s, g, h];
});
function fs27(g, h, xs, ys) {
  let s = 0,
    i = 0;
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 4; x++) {
      i++;
      const r = g[y];
      r[x] = r[x] + undefined;
      s += g[y][x] | 0;
      s += g[y][x];
      s += g[y][x];
      effects++;
    }
  return [s, g, h];
}
attempt("cs27", () =>
  fs27(
    Array.from({ length: 5 }, () => Array.from({ length: 4 }, (_, i) => i * 0.5)),
    Array.from({ length: 5 }, () => [false, true, true, false]),
    [2, 3, 1, 2, 1, 1, 2, 0, 1, 3, 1, 0],
    [3, 0, 0, 4, 4, 4, 0, 1, 1, 4, 0, 0],
  ),
);
function fs28(g, h, xs, ys) {
  let s = 0;
  for (let i = 0; i < 12; i++) {
    const x = (i * 5 + 3) % 8,
      y = (i * 3 + 1) % 4;
    for (let d = 0; d < 2; d++) {
      const r = g[y];
      g[y][0] = Math.max(g[y][0], r[x]);
      g[y][x] = g[y][x] & 7;
      g[y][x]++;
    }
  }
  return [s, g, h];
}
attempt("cs28", () =>
  fs28(
    Array.from({ length: 4 }, () => [11, 12, 1, 8, 7, 12, 2, 7]),
    Array.from({ length: 4 }, () => [10, 7, 0, 13, 8, 2, 3, 5]),
    [4, 0, 2, 2, 7, 2, 5, 3, 6, 5, 5, 1],
    [0, 2, 3, 3, 0, 3, 2, 3, 2, 1, 1, 0],
  ),
);
attempt("cs29", () => {
  const xs = [3, 1, 2, 2, 0, 2, 0, 1, 1, 3, 3, 0],
    ys = [2, 3, 1, 2, 3, 5, 4, 0, 2, 2, 4, 0];
  const g = Array.from({ length: 6 }, () => [10, 4, 13, 5]),
    h = (() => {
      const a = [
        [2, 6, 0, "x"],
        Array.from({ length: 4 }, (_, i) => i * 1),
        [3.25, 0.5, 2, 7],
        [14, 1, 6, 6],
        [true, false, false, false],
        new Array(4).fill(Infinity),
      ];
      a[0] = a;
      return a;
    })();
  let s = 0,
    i = 0;
  for (let y = 0; y < 6; y++)
    for (let x = 0; x < 4; x++) {
      i++;
      const r = g[y];
      if (!g[y][x]) s++;
      if (r[x] > x) r[x] = r[x] - 1;
      else r[x] = r[x] + 7;
      if (i === 4) g[y].push(1);
    }
  return [s, g, h];
});
{
  const ks = [5, 5, 1, 4, 4, 4, 5, 0, 4, 5, 4, 2],
    js = [0, 3, 0, 0, 0, 1, 3, 3, 3, 1, 1, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 0;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (g[j][k] > 5) g[j][k] = g[j][k] - 3;
    }
    return s;
  };
  attempt("c0", () => [run(g, 24), run(g, 12), g]);
  Object.freeze(g[2]);
  attempt("d0", () => [run(g, 30), g]);
}
{
  const ks = [5, 3, 3, 2, 5, 4, 0, 3, 4, 4, 4, 1],
    js = [3, 1, 0, 2, 1, 2, 1, 3, 1, 4, 0, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 0;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      g[j][k] = g[j][k] + -1;
      const t = g[j][k];
      g[j][k] = g[j][k];
      g[j][k] = t;
      s += g[j][k];
    }
    return s;
  };
  attempt("c1", () => [run(g, 24), run(g, 12), g]);
  attempt("d1", () => [run(g, 30), g]);
}
{
  const ks = [4, 2, 3, 1, 1, 5, 2, 4, 5, 5, 5, 1],
    js = [3, 1, 1, 1, 2, 1, 0, 2, 2, 2, 2, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = y * 3 + x;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      s += g[j][k];
      s += g[j][k] - g[j][k];
    }
    return s;
  };
  attempt("c2", () => [run(24), run(12), g]);
  attempt("d2", () => [run(30), g]);
}
{
  const ks = [5, 1, 2, 1, 2, 2, 5, 5, 2, 3, 4, 4],
    js = [0, 2, 3, 1, 2, 0, 2, 0, 1, 1, 3, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (g[j][k] === k) s++;
      s += g[j][k];
    }
    return s;
  };
  attempt("c3", () => [run(24), run(12), g]);
  Object.freeze(g[2]);
  attempt("d3", () => [run(30), g]);
}
{
  const ks = [1, 5, 3, 0, 4, 1, 3, 1, 4, 3, 2, 2],
    js = [4, 4, 2, 1, 3, 1, 0, 3, 1, 4, 4, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x === 5 ? undefined : y);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      g[j][k] = g[j][k] - 1;
      g[j][k] += i & 1 ? 1 : -1;
    }
    return s;
  };
  attempt("c4", () => [run(g, 24), run(g, 12), g]);
  g[2] = undefined;
  attempt("d4", () => [run(g, 30), g]);
}
{
  const ks = [3, 1, 3, 4, 1, 3, 5, 2, 3, 5, 2, 5],
    js = [4, 4, 0, 1, 4, 0, 3, 1, 2, 4, 4, 0];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y ^ x));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      if (g[j][k] > i) g[j][k] = g[j][k] - 5;
      const t = g[j][k];
      g[j][k] = g[j][k];
      g[j][k] = t;
    }
    return s;
  };
  attempt("c5", () => [run(24), run(12), g]);
  g.length = 4;
  attempt("d5", () => [run(30), g]);
}
{
  const ks = [2, 5, 4, 0, 2, 0, 1, 4, 3, 0, 4, 2],
    js = [0, 4, 4, 4, 0, 2, 3, 4, 0, 4, 3, 3];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      g[(j + 1) % 5][k] += 1;
      if (g[j][(k + 1) % 6] > 7) g[j][(k + 1) % 6] = g[j][(k + 1) % 6] - 5;
    }
    return s;
  };
  attempt("c6", () => [run(24), run(12), g]);
  Object.freeze(g[2]);
  attempt("d6", () => [run(30), g]);
}
{
  const ks = [2, 1, 4, 1, 4, 5, 5, 3, 2, 1, 1, 3],
    js = [4, 1, 4, 0, 1, 0, 3, 1, 4, 2, 1, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x === 5 ? undefined : y);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > 5) g[j][k] = g[j][k] - 1073741824;
      else g[j][k] = g[j][k] + 3;
      g[j][k] = (g[j][k] * 2) | 0;
    }
    return s;
  };
  attempt("c7", () => [run(g, 24), run(g, 12), g]);
  g.length = 4;
  attempt("d7", () => [run(g, 30), g]);
}
{
  const ks = [0, 4, 4, 1, 5, 2, 3, 4, 3, 5, 2, 2],
    js = [4, 3, 0, 2, 2, 0, 2, 1, 2, 2, 3, 0];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y ^ x));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      if (g[j][k] & 1) g[j][k] = g[j][k];
      if (g[j][(k + 1) % 6] > 1) g[j][(k + 1) % 6] = g[j][(k + 1) % 6] - -1;
      else g[j][(k + 1) % 6] = g[j][(k + 1) % 6] + 7;
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c8", () => [run(24), run(12), g]);
  g[3] = g;
  attempt("d8", () => [run(30), g]);
}
{
  const ks = [1, 5, 3, 5, 0, 0, 0, 1, 5, 5, 0, 2],
    js = [4, 1, 4, 3, 1, 1, 0, 4, 0, 3, 2, 3];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 7;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      g[0][k] += 1;
      g[0][k] = g[(j + 1) % 5][k] + 3;
      s += g[j][k];
    }
    return s;
  };
  attempt("c9", () => [run(g, 24), run(g, 12), g]);
  g[2] = undefined;
  attempt("d9", () => [run(g, 30), g]);
}
{
  const ks = [2, 4, 1, 4, 2, 3, 0, 1, 0, 4, 1, 0],
    js = [4, 4, 4, 0, 2, 3, 1, 0, 3, 4, 1, 2];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (x === 3 ? 0.5 : y)));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > k) g[j][k] = g[j][k] - 1;
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c10", () => [run(24), run(12), g]);
  delete g[1][1];
  attempt("d10", () => [run(30), g]);
}
{
  const ks = [1, 0, 0, 5, 0, 0, 3, 1, 1, 1, 5, 3],
    js = [2, 4, 0, 4, 0, 1, 4, 3, 1, 1, 4, 2];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 7));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      s += g[j][k];
      g[j][k] = g[j][k] + 7;
    }
    return s;
  };
  attempt("c11", () => [run(24), run(12), g]);
  g[1].length = 3;
  attempt("d11", () => [run(30), g]);
}
{
  const ks = [4, 4, 0, 0, 4, 5, 0, 3, 3, 1, 0, 0],
    js = [3, 2, 0, 0, 4, 2, 1, 3, 1, 3, 0, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x - y;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k] = g[(j + 1) % 5][k] - 1;
      s += g[(j + 1) % 5][k];
    }
    return s;
  };
  attempt("c12", () => [run(24), run(12), g]);
  attempt("d12", () => [run(30), g]);
}
{
  const ks = [5, 1, 1, 1, 5, 2, 4, 0, 0, 3, 5, 1],
    js = [1, 4, 2, 0, 3, 0, 0, 0, 1, 3, 1, 0];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 1 ? -0 : x)));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      if (g[j][k] > j) g[j][k] = g[j][k] - 2;
    }
    return s;
  };
  attempt("c13", () => [run(24), run(12), g]);
  g[0] = "abcdef";
  attempt("d13", () => [run(30), g]);
}
{
  const ks = [3, 4, 5, 2, 4, 4, 1, 4, 1, 3, 2, 0],
    js = [4, 4, 0, 3, 0, 0, 0, 0, 2, 3, 3, 4];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y + 0.25));
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > 1) g[j][k] = g[j][k] - 3;
      else g[j][k] = g[j][k] + 2;
      s += g[j][k];
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c14", () => [run(g, 24), run(g, 12), g]);
  attempt("d14", () => [run(g, 30), g]);
}
{
  const ks = [5, 4, 2, 5, 0, 1, 5, 3, 3, 5, 1, 1],
    js = [4, 2, 3, 2, 3, 1, 2, 1, 3, 2, 1, 0];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y * 3 + x));
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      s += g[k % 5][j];
      s += g[0][k] - g[0][k];
    }
    return s;
  };
  attempt("c15", () => [run(g, 24), run(g, 12), g]);
  Object.freeze(g[2]);
  attempt("d15", () => [run(g, 30), g]);
}
{
  const ks = [2, 1, 2, 2, 4, 5, 1, 4, 3, 1, 3, 4],
    js = [4, 0, 0, 1, 3, 2, 4, 4, 4, 0, 0, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 0;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      g[j][k] = g[j][k] - k;
      s += g[j][(k + 1) % 6];
      s += g[j][k];
    }
    return s;
  };
  attempt("c16", () => [run(24), run(12), g]);
  g[1] = [1.5, 2.5, 3, 4, 5, 6];
  attempt("d16", () => [run(30), g]);
}
{
  const ks = [4, 4, 5, 5, 4, 5, 4, 1, 0, 4, 4, 3],
    js = [1, 1, 3, 2, 2, 1, 1, 1, 4, 0, 1, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(7);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k] += 3;
      s += g[j][k];
    }
    return s;
  };
  attempt("c17", () => [run(g, 24), run(g, 12), g]);
  attempt("d17", () => [run(g, 30), g]);
}
{
  const ks = [3, 5, 4, 2, 0, 0, 5, 0, 1, 4, 3, 3],
    js = [1, 2, 4, 4, 4, 2, 1, 2, 2, 4, 4, 1];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x * 1073741824));
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > 7) g[j][k] = g[j][k] - i;
      else g[j][k] = g[j][k] + k;
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c18", () => [run(g, 24), run(g, 12), g]);
  attempt("d18", () => [run(g, 30), g]);
}
{
  const ks = [3, 5, 5, 4, 0, 5, 4, 1, 0, 4, 3, 1],
    js = [3, 4, 2, 4, 3, 0, 4, 2, 3, 2, 1, 3];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (g[j][k] & 1) g[j][k] = g[j][k];
      s += g[j][k];
      s += g[j][k];
    }
    return s;
  };
  attempt("c19", () => [run(g, 24), run(g, 12), g]);
  attempt("d19", () => [run(g, 30), g]);
}
{
  const ks = [1, 2, 0, 3, 0, 2, 3, 5, 3, 3, 3, 2],
    js = [4, 4, 3, 2, 0, 3, 2, 4, 2, 4, 0, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x * 1073741824;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c20", () => [run(g, 24), run(g, 12), g]);
  attempt("d20", () => [run(g, 30), g]);
}
{
  const ks = [4, 3, 0, 1, 3, 0, 2, 4, 5, 4, 0, 5],
    js = [1, 3, 3, 3, 4, 3, 1, 2, 3, 2, 0, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y + 0.25);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      if (g[j][k] & 1) g[j][k] = g[j][k];
    }
    return s;
  };
  attempt("c21", () => [run(24), run(12), g]);
  attempt("d21", () => [run(30), g]);
}
{
  const ks = [2, 2, 2, 2, 1, 0, 2, 1, 1, 4, 2, 1],
    js = [3, 0, 2, 0, 4, 4, 2, 1, 4, 0, 0, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x * 1073741824;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] === 3) s++;
      g[j][k] = 3;
      s += g[j][k];
    }
    return s;
  };
  attempt("c22", () => [run(24), run(12), g]);
  attempt("d22", () => [run(30), g]);
}
{
  const ks = [4, 0, 5, 3, 1, 4, 1, 1, 2, 3, 1, 2],
    js = [0, 2, 0, 2, 3, 2, 2, 4, 4, 1, 1, 3];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y * 3 + x));
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      const t = g[j][k];
      g[j][k] = g[j][k];
      g[j][k] = t;
      if (g[j][k] > (i & 1 ? 1 : -1)) g[j][k] = g[j][k] - 1073741824;
    }
    return s;
  };
  attempt("c23", () => [run(g, 24), run(g, 12), g]);
  g[1] = [1.5, 2.5, 3, 4, 5, 6];
  attempt("d23", () => [run(g, 30), g]);
}
{
  const ks = [1, 0, 0, 5, 2, 4, 4, 5, 1, 4, 3, 0],
    js = [3, 0, 0, 3, 2, 2, 1, 4, 4, 0, 2, 3];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x === 2 && y === 1 ? 2147483648 : x + y;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > 7) g[j][k] = g[j][k] - 1;
    }
    return s;
  };
  attempt("c24", () => [run(24), run(12), g]);
  g[4][2] = 2147483648;
  attempt("d24", () => [run(30), g]);
}
{
  const ks = [0, 4, 5, 1, 3, 5, 4, 3, 0, 1, 5, 1],
    js = [1, 2, 0, 2, 1, 1, 4, 2, 3, 1, 3, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(7);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      g[(j + 1) % 5][k] = -1;
      s += g[j][k];
    }
    return s;
  };
  attempt("c25", () => [run(24), run(12), g]);
  g[1].length = 3;
  attempt("d25", () => [run(30), g]);
}
{
  const ks = [5, 4, 1, 3, 3, 1, 1, 3, 4, 5, 5, 0],
    js = [4, 1, 1, 1, 0, 1, 4, 0, 0, 0, 3, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = y === 2 ? 1e12 : x;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (i === 7) g[j] = [0.5, 1, 1, 1, 1, 1];
      s += g[j][k];
    }
    return s;
  };
  attempt("c26", () => [run(24), run(12), g]);
  delete g[1][1];
  attempt("d26", () => [run(30), g]);
}
{
  const ks = [3, 5, 2, 3, 2, 2, 2, 2, 5, 5, 3, 3],
    js = [3, 0, 0, 2, 1, 3, 4, 1, 2, 2, 0, 0];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x === 5 ? undefined : y);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      if (i === 7) g[j] = [1, 2, 3, 4, 5, 6];
      s += g[j][(k + 1) % 6];
    }
    return s;
  };
  attempt("c27", () => [run(g, 24), run(g, 12), g]);
  g[2] = undefined;
  attempt("d27", () => [run(g, 30), g]);
}
{
  const ks = [5, 1, 2, 5, 2, 5, 1, 1, 5, 0, 1, 3],
    js = [4, 2, 3, 4, 3, 2, 2, 4, 4, 4, 4, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = y === 2 ? 1e12 : x;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k] = g[j][k] - (i & 1 ? 1 : -1);
      s += g[j][k];
    }
    return s;
  };
  attempt("c28", () => [run(24), run(12), g]);
  g[3] = g;
  attempt("d28", () => [run(30), g]);
}
{
  const ks = [3, 5, 4, 4, 3, 0, 2, 1, 0, 3, 4, 3],
    js = [2, 2, 0, 0, 4, 2, 3, 0, 3, 3, 4, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x === 5 ? undefined : y;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      if (g[j][k] > i) g[j][k] = g[j][k] - 7;
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c29", () => [run(24), run(12), g]);
  g[1].length = 3;
  attempt("d29", () => [run(30), g]);
}
{
  const ks = [2, 5, 2, 4, 1, 0, 0, 4, 5, 4, 3, 1],
    js = [3, 2, 3, 0, 4, 1, 3, 1, 3, 4, 2, 3];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y ^ x));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (i === 7) g[j] = g[0];
      g[j][k] = g[j][k] + 3;
    }
    return s;
  };
  attempt("c30", () => [run(24), run(12), g]);
  delete g[1][1];
  attempt("d30", () => [run(30), g]);
}
{
  const ks = [0, 4, 3, 3, 4, 0, 4, 0, 5, 1, 0, 1],
    js = [4, 2, 4, 3, 1, 2, 2, 2, 0, 4, 4, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 0;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k] = (g[j][k] * 2) | 0;
    }
    return s;
  };
  attempt("c31", () => [run(24), run(12), g]);
  g[0] = "abcdef";
  attempt("d31", () => [run(30), g]);
}
{
  const ks = [1, 1, 4, 5, 4, 1, 4, 3, 4, 5, 4, 5],
    js = [2, 4, 1, 2, 2, 4, 3, 2, 1, 2, 3, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x * 1073741824);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k]++;
      g[j][(k + 1) % 6]++;
    }
    return s;
  };
  attempt("c32", () => [run(24), run(12), g]);
  g[1].length = 3;
  attempt("d32", () => [run(30), g]);
}
{
  const ks = [2, 0, 4, 0, 0, 1, 4, 5, 1, 3, 5, 5],
    js = [0, 4, 2, 3, 4, 2, 1, 1, 1, 3, 0, 1];
  const g = Array.from({ length: 5 }, (_, y) =>
    Array.from({ length: 6 }, (_, x) => (x === 2 && y === 1 ? 2147483648 : x + y)),
  );
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] & 1) g[j][k] = g[j][k];
    }
    return s;
  };
  attempt("c33", () => [run(24), run(12), g]);
  g[3] = g;
  attempt("d33", () => [run(30), g]);
}
{
  const ks = [4, 1, 1, 1, 3, 4, 0, 2, 5, 5, 5, 1],
    js = [2, 4, 2, 3, 2, 1, 3, 2, 1, 4, 2, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 0;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[k % 5][j] = g[k % 5][j];
      s += g[j][k];
    }
    return s;
  };
  attempt("c34", () => [run(24), run(12), g]);
  attempt("d34", () => [run(30), g]);
}
{
  const ks = [1, 5, 5, 4, 5, 1, 2, 3, 2, 3, 3, 5],
    js = [4, 4, 4, 0, 4, 4, 0, 1, 2, 0, 2, 0];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x * 1073741824;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      if (g[j][k] > i) g[j][k] = g[j][k] - 2;
      if (g[k % 5][j] < -1) {
        g[k % 5][j] += -1;
        s++;
      } else s += g[k % 5][j];
    }
    return s;
  };
  attempt("c35", () => [run(g, 24), run(g, 12), g]);
  delete g[1][1];
  attempt("d35", () => [run(g, 30), g]);
}
{
  const ks = [0, 3, 3, 5, 0, 4, 5, 4, 5, 5, 2, 1],
    js = [3, 0, 2, 3, 1, 0, 4, 2, 4, 2, 3, 2];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 1 ? -0 : x)));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k]--;
    }
    return s;
  };
  attempt("c36", () => [run(24), run(12), g]);
  attempt("d36", () => [run(30), g]);
}
{
  const ks = [3, 4, 2, 4, 2, 5, 1, 2, 5, 3, 0, 3],
    js = [1, 3, 2, 3, 4, 3, 3, 2, 0, 3, 1, 0];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 0;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      g[j][k] = Math.max(g[j][k], 2);
      g[j][k] = (g[j][k] * 2) | 0;
    }
    return s;
  };
  attempt("c37", () => [run(g, 24), run(g, 12), g]);
  attempt("d37", () => [run(g, 30), g]);
}
{
  const ks = [3, 3, 2, 3, 5, 4, 5, 2, 4, 5, 5, 2],
    js = [1, 3, 0, 4, 3, 0, 2, 1, 4, 0, 0, 3];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(7);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      g[0][k] = g[0][k] - 1;
    }
    return s;
  };
  attempt("c38", () => [run(g, 24), run(g, 12), g]);
  attempt("d38", () => [run(g, 30), g]);
}
{
  const ks = [3, 1, 4, 4, 2, 5, 0, 5, 4, 0, 3, 2],
    js = [4, 3, 2, 4, 0, 3, 0, 4, 1, 3, 2, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x === 5 ? undefined : y);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k] = (g[j][k] * 2) | 0;
    }
    return s;
  };
  attempt("c39", () => [run(24), run(12), g]);
  delete g[1][1];
  attempt("d39", () => [run(30), g]);
}
{
  const ks = [4, 2, 3, 2, 1, 2, 5, 4, 3, 2, 4, 4],
    js = [1, 1, 4, 4, 3, 3, 4, 0, 4, 1, 4, 2];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 7));
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      g[j][k] = g[j][k] + 5;
      g[j][k] = (g[j][k] * 2) | 0;
    }
    return s;
  };
  attempt("c40", () => [run(g, 24), run(g, 12), g]);
  g[1].length = 3;
  attempt("d40", () => [run(g, 30), g]);
}
{
  const ks = [1, 4, 4, 2, 4, 1, 1, 3, 2, 4, 1, 5],
    js = [3, 3, 1, 2, 2, 4, 3, 3, 2, 2, 3, 3];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = y === 1 ? -0 : x;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > (i & 1 ? 1 : -1)) g[j][k] = g[j][k] - j;
      if (g[j][k] & 1) g[j][k] = g[j][k];
    }
    return s;
  };
  attempt("c41", () => [run(24), run(12), g]);
  g[3] = g;
  attempt("d41", () => [run(30), g]);
}
{
  const ks = [3, 3, 2, 4, 4, 5, 5, 1, 0, 5, 2, 2],
    js = [0, 1, 4, 1, 0, 3, 2, 2, 3, 4, 0, 0];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y & 1 ? x * 0.5 : x);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      g[(j + 1) % 5][k] += j;
    }
    return s;
  };
  attempt("c42", () => [run(24), run(12), g]);
  attempt("d42", () => [run(30), g]);
}
{
  const ks = [2, 5, 4, 1, 3, 1, 3, 3, 3, 4, 5, 0],
    js = [0, 0, 0, 4, 1, 2, 3, 2, 2, 2, 4, 1];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 7));
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      const t = g[j][k];
      g[j][k] = g[0][k];
      g[0][k] = t;
      g[j][k]++;
      s += g[j][k];
    }
    return s;
  };
  attempt("c43", () => [run(g, 24), run(g, 12), g]);
  g[2] = undefined;
  attempt("d43", () => [run(g, 30), g]);
}
{
  const ks = [1, 2, 2, 0, 5, 1, 5, 1, 4, 5, 0, 3],
    js = [2, 1, 3, 0, 1, 3, 0, 1, 0, 1, 2, 4];
  const g = Array.from({ length: 5 }, (_, y) =>
    Array.from({ length: 6 }, (_, x) => (x === 2 && y === 1 ? 2147483648 : x + y)),
  );
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      if (g[(j + 1) % 5][k] === j) s++;
    }
    return s;
  };
  attempt("c44", () => [run(24), run(12), g]);
  g[2] = undefined;
  attempt("d44", () => [run(30), g]);
}
{
  const ks = [0, 3, 2, 0, 0, 2, 0, 1, 5, 4, 0, 1],
    js = [1, 3, 0, 2, 3, 3, 1, 1, 0, 0, 3, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(7);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      if (g[j][k] & 1) g[j][k] = g[j][k];
      if (i === 7) g[j] = [1, 2, 3, 4, 5, 6];
      s += g[j][k];
    }
    return s;
  };
  attempt("c45", () => [run(24), run(12), g]);
  g[2] = undefined;
  attempt("d45", () => [run(30), g]);
}
{
  const ks = [3, 2, 4, 4, 0, 0, 4, 1, 0, 5, 0, 2],
    js = [1, 0, 2, 2, 0, 0, 2, 1, 1, 2, 1, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y ^ x);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      s += g[j][k];
      const t = g[k % 5][j];
      g[k % 5][j] = g[k % 5][j];
      g[k % 5][j] = t;
      s += g[j][k];
    }
    return s;
  };
  attempt("c46", () => [run(g, 24), run(g, 12), g]);
  g[1].length = 3;
  attempt("d46", () => [run(g, 30), g]);
}
{
  const ks = [4, 5, 0, 0, 3, 2, 4, 3, 0, 5, 0, 2],
    js = [2, 2, 3, 4, 3, 4, 3, 0, 3, 4, 1, 3];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 2 ? 1e12 : x)));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (g[(j + 1) % 5][k] & 1) g[(j + 1) % 5][k] = g[(j + 1) % 5][k];
      g[j][k] = (g[j][k] * 2) | 0;
    }
    return s;
  };
  attempt("c47", () => [run(24), run(12), g]);
  g[2] = g[1];
  attempt("d47", () => [run(30), g]);
}
{
  const ks = [0, 1, 5, 0, 4, 2, 3, 4, 0, 3, 3, 4],
    js = [4, 0, 0, 2, 2, 0, 0, 3, 3, 1, 2, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y + 0.25);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      g[j][k] = g[j][k] - 1;
    }
    return s;
  };
  attempt("c48", () => [run(24), run(12), g]);
  attempt("d48", () => [run(30), g]);
}
{
  const ks = [3, 5, 3, 1, 5, 5, 0, 5, 2, 3, 1, 4],
    js = [4, 3, 4, 1, 3, 4, 2, 0, 4, 3, 0, 4];
  const g = Array.from({ length: 5 }, (_, y) =>
    Array.from({ length: 6 }, (_, x) => (x === 2 && y === 1 ? 2147483648 : x + y)),
  );
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      s += g[(j + 1) % 5][k];
      if (g[j][k] > 1) g[j][k] = g[j][k] - 5;
    }
    return s;
  };
  attempt("c49", () => [run(g, 24), run(g, 12), g]);
  g[3] = g;
  attempt("d49", () => [run(g, 30), g]);
}
{
  const ks = [5, 5, 2, 3, 0, 3, 3, 5, 5, 1, 4, 3],
    js = [3, 3, 4, 0, 2, 1, 2, 0, 3, 1, 4, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(7);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (g[j][k] === 1) s++;
    }
    return s;
  };
  attempt("c50", () => [run(g, 24), run(g, 12), g]);
  attempt("d50", () => [run(g, 30), g]);
}
{
  const ks = [5, 0, 3, 0, 2, 3, 5, 4, 0, 1, 5, 0],
    js = [0, 4, 2, 2, 0, 2, 0, 3, 3, 3, 4, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y * 3 + x);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (i === 7) g[j] = new Array(6).fill(3);
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c51", () => [run(g, 24), run(g, 12), g]);
  attempt("d51", () => [run(g, 30), g]);
}
{
  const ks = [2, 5, 1, 0, 2, 4, 1, 3, 1, 0, 3, 1],
    js = [2, 0, 3, 3, 1, 3, 3, 0, 3, 3, 3, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y + 0.25);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[(j + 1) % 5][k] > i) g[(j + 1) % 5][k] = g[(j + 1) % 5][k] - (i & 1 ? 1 : -1);
      else g[(j + 1) % 5][k] = g[(j + 1) % 5][k] + (i & 1 ? 1 : -1);
      s += g[j][k];
    }
    return s;
  };
  attempt("c52", () => [run(24), run(12), g]);
  g[4][2] = 0.5;
  attempt("d52", () => [run(30), g]);
}
{
  const ks = [1, 3, 2, 1, 2, 0, 0, 1, 4, 3, 3, 2],
    js = [2, 1, 2, 3, 4, 1, 4, 2, 0, 2, 4, 0];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y * 3 + x);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > 3) g[j][k] = g[j][k] - k;
      g[j][k] += j;
    }
    return s;
  };
  attempt("c53", () => [run(g, 24), run(g, 12), g]);
  g[2] = undefined;
  attempt("d53", () => [run(g, 30), g]);
}
{
  const ks = [0, 1, 3, 3, 5, 4, 4, 2, 1, 2, 0, 1],
    js = [2, 0, 2, 0, 1, 4, 4, 2, 2, 3, 1, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x * 1073741824);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[k % 5][j] < k) {
        g[k % 5][j] += 3;
        s++;
      } else s += g[k % 5][j];
      s += g[k % 5][j];
    }
    return s;
  };
  attempt("c54", () => [run(24), run(12), g]);
  delete g[1][1];
  attempt("d54", () => [run(30), g]);
}
{
  const ks = [0, 5, 2, 4, 0, 3, 0, 0, 3, 5, 0, 0],
    js = [0, 1, 2, 3, 2, 2, 4, 3, 1, 3, 4, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x === 5 ? undefined : y);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5) & 3,
        j = (i * 3) & 3;
      g[j][(k + 1) % 6] = g[j][(k + 1) % 6] + 2;
      g[j][k] = g[j][k] + 0.5;
    }
    return s;
  };
  attempt("c55", () => [run(g, 24), run(g, 12), g]);
  g[3] = g;
  attempt("d55", () => [run(g, 30), g]);
}
{
  const ks = [4, 2, 3, 3, 4, 0, 5, 5, 2, 1, 2, 5],
    js = [1, 1, 0, 0, 3, 1, 4, 4, 1, 3, 0, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 7;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[j][k] > 4) g[j][k] = g[j][k] - 1073741824;
      else g[j][k] = g[j][k] + 2;
      g[j][(k + 1) % 6]++;
    }
    return s;
  };
  attempt("c56", () => [run(g, 24), run(g, 12), g]);
  g[2] = undefined;
  attempt("d56", () => [run(g, 30), g]);
}
{
  const ks = [0, 1, 1, 2, 1, 2, 2, 1, 2, 0, 0, 0],
    js = [1, 3, 3, 1, 1, 3, 2, 3, 4, 1, 0, 4];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x - y));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      g[j][k] = Math.max(g[j][k], 4);
      if (i === 7) g[j] = new Array(6).fill(3);
    }
    return s;
  };
  attempt("c57", () => [run(24), run(12), g]);
  g[4][2] = 2147483648;
  attempt("d57", () => [run(30), g]);
}
{
  const ks = [3, 0, 1, 2, 0, 5, 3, 2, 0, 1, 3, 2],
    js = [3, 4, 0, 4, 0, 3, 1, 4, 0, 1, 2, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x - y);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k] = g[j][k];
      s += g[0][k] - g[j][k];
      s += g[j][k];
    }
    return s;
  };
  attempt("c58", () => [run(g, 24), run(g, 12), g]);
  attempt("d58", () => [run(g, 30), g]);
}
{
  const ks = [0, 0, 5, 1, 5, 0, 0, 5, 3, 2, 0, 5],
    js = [0, 4, 2, 3, 0, 4, 4, 0, 3, 4, 3, 0];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x - y;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      g[j][k] = (g[j][k] * 2) | 0;
      s += g[j][k];
    }
    return s;
  };
  attempt("c59", () => [run(g, 24), run(g, 12), g]);
  g[3] = g;
  attempt("d59", () => [run(g, 30), g]);
}
{
  const ks = [3, 5, 2, 2, 4, 3, 3, 3, 1, 3, 0, 1],
    js = [1, 3, 1, 2, 2, 4, 2, 0, 1, 0, 1, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x === 5 ? undefined : y;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      g[k % 5][j] = g[0][k];
      s += g[j][k];
      s += g[j][k];
    }
    return s;
  };
  attempt("c60", () => [run(g, 24), run(g, 12), g]);
  attempt("d60", () => [run(g, 30), g]);
}
{
  const ks = [4, 3, 0, 0, 0, 0, 2, 5, 3, 3, 3, 2],
    js = [1, 4, 2, 0, 4, 4, 2, 0, 2, 4, 0, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x === 5 ? undefined : y);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      g[(j + 1) % 5][k] = (g[(j + 1) % 5][k] * 2) | 0;
    }
    return s;
  };
  attempt("c61", () => [run(24), run(12), g]);
  g[1].length = 3;
  attempt("d61", () => [run(30), g]);
}
{
  const ks = [2, 0, 1, 2, 3, 1, 1, 0, 4, 3, 0, 2],
    js = [2, 4, 0, 4, 4, 4, 3, 4, 3, 1, 2, 3];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x === 2 && y === 1 ? 2147483648 : x + y;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][k] = g[j][k] + 1;
    }
    return s;
  };
  attempt("c62", () => [run(g, 24), run(g, 12), g]);
  attempt("d62", () => [run(g, 30), g]);
}
{
  const ks = [5, 2, 4, 1, 3, 3, 3, 4, 5, 4, 0, 2],
    js = [1, 2, 0, 3, 4, 0, 1, 0, 1, 1, 3, 3];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(x * 1073741824);
    g.push(row);
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      s += g[j][k] - g[j][k];
      if (g[k % 5][j] === -1) s++;
    }
    return s;
  };
  attempt("c63", () => [run(24), run(12), g]);
  g[3] = g;
  attempt("d63", () => [run(30), g]);
}
{
  const ks = [5, 5, 0, 3, 1, 2, 3, 2, 2, 2, 3, 1],
    js = [2, 1, 3, 0, 3, 3, 1, 2, 0, 1, 0, 1];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y === 1 ? -0 : x);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = i % 6,
        j = ((i / 2) | 0) % 5;
      g[0][k] = (g[0][k] * 2) | 0;
      s += g[j][k];
    }
    return s;
  };
  attempt("c64", () => [run(g, 24), run(g, 12), g]);
  attempt("d64", () => [run(g, 30), g]);
}
{
  const ks = [5, 3, 4, 1, 5, 1, 2, 2, 3, 4, 0, 4],
    js = [3, 1, 2, 0, 0, 4, 3, 3, 3, 2, 0, 0];
  const g = [];
  for (let y = 0; y < 5; y++) {
    const row = [];
    for (let x = 0; x < 6; x++) row.push(y === 3 ? 4294967296 + x : 2);
    g.push(row);
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (g[j][k] > 3) g[j][k] = g[j][k] - 4;
      g[j][k]++;
      s += g[j][k];
    }
    return s;
  };
  attempt("c65", () => [run(g, 24), run(g, 12), g]);
  delete g[1][1];
  attempt("d65", () => [run(g, 30), g]);
}
{
  const ks = [3, 5, 2, 1, 2, 3, 0, 4, 1, 1, 2, 2],
    js = [3, 1, 0, 0, 1, 4, 2, 1, 3, 4, 4, 4];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = x;
  }
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      g[j][(k + 1) % 6] = g[j][(k + 1) % 6] + i;
    }
    return s;
  };
  attempt("c66", () => [run(24), run(12), g]);
  attempt("d66", () => [run(30), g]);
}
{
  const ks = [0, 2, 4, 0, 3, 1, 4, 4, 2, 5, 3, 4],
    js = [1, 2, 1, 0, 4, 3, 2, 0, 2, 1, 2, 4];
  const g = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y + 0.25));
  const run = function (n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = ks[i % 12],
        j = js[i % 12];
      if (g[(j + 1) % 5][k] === 3) s++;
      g[j][k]++;
    }
    return s;
  };
  attempt("c67", () => [run(24), run(12), g]);
  attempt("d67", () => [run(30), g]);
}
{
  const ks = [1, 5, 5, 0, 1, 4, 3, 3, 4, 3, 1, 1],
    js = [2, 2, 0, 2, 0, 4, 3, 2, 1, 3, 4, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = y & 1 ? x * 0.5 : x;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      if (g[0][k] & 1) g[0][k] = g[0][k];
    }
    return s;
  };
  attempt("c68", () => [run(g, 24), run(g, 12), g]);
  attempt("d68", () => [run(g, 30), g]);
}
{
  const ks = [3, 2, 4, 3, 3, 2, 0, 5, 0, 2, 1, 3],
    js = [1, 2, 0, 3, 0, 4, 0, 2, 0, 1, 3, 2];
  const g = [];
  for (let y = 0; y < 5; y++) {
    g.push(new Array(6).fill(0));
    for (let x = 0; x < 6; x++) g[y][x] = 0;
  }
  const run = function (g, n) {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const k = (i * 5 + 3) % 6,
        j = (i * 3 + 3) % 5;
      s += g[j][k];
      s += g[j][k];
    }
    return s;
  };
  attempt("c69", () => [run(g, 24), run(g, 12), g]);
  g.length = 4;
  attempt("d69", () => [run(g, 30), g]);
}
let digest = 0;
for (const line of log) for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
if (process.argv[2] === "all") for (const line of log) console.log(line);
console.log(log.length, digest, effects);
for (let i = 0; i < log.length; i += 17) console.log(log[i].slice(0, 160));
