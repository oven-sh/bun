// Nests that read rows off a field of an object that nobody knows: parsed, spread, with getters, proxies, prototypes, fields and rows replaced in the loop.
const log = [];
let effects = 0;
function show(v, d = 0) {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (d > 3) return "..";
  if (Array.isArray(v)) {
    let s = "[" + v.length + ":",
      n = 0;
    for (const k of Object.keys(v)) {
      if (n++ > 10) break;
      s += k + "=" + show(v[k], d + 1) + ",";
    }
    return s + "]";
  }
  if (typeof v === "object" && v)
    return (
      "{" +
      Object.keys(v)
        .map(k => k + "=" + show(v[k], d + 1))
        .join(",") +
      "}"
    );
  return typeof v === "function" ? "fn" : String(v);
}
function attempt(name, f) {
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      s = show(f());
    } catch (e) {
      s = "threw " + (e && e.constructor && e.constructor.name) + " " + String(e && e.message).slice(0, 60);
    }
    log.push(name + " " + s + " " + effects);
  }
}
const parse = (n, f, m = 6) =>
  JSON.parse(
    JSON.stringify({
      rows: Array.from({ length: n }, (_, y) => Array.from({ length: m }, (_, x) => f(y, x))),
      at: 1,
      name: "t",
    }),
  );
function makers(k) {
  switch (k) {
    case 0:
    case 1:
    case 2:
      return parse(5, (y, x) => y * 3 + x);
    case 3:
      return parse(5, (y, x) => y + x * 0.5);
    case 4:
      return { ...parse(5, (y, x) => y ^ x) };
    case 5: {
      const d = parse(5, (y, x) => x);
      Object.defineProperty(d, "rows", {
        get: (r => () => {
          effects++;
          return r;
        })(d.rows),
        enumerable: true,
        configurable: true,
      });
      return d;
    }
    case 6:
      return new Proxy(
        parse(5, (y, x) => x + 1),
        {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        },
      );
    case 7:
      return Object.create(parse(5, (y, x) => y));
    case 8: {
      const d = parse(5, (y, x) => y * x);
      d.rows[2] = null;
      return d;
    }
    case 9: {
      const d = parse(5, (y, x) => y * x);
      d.rows[3] = [1, , 3];
      return d;
    }
    case 10: {
      const d = parse(4, (y, x) => y);
      d.rows = { 0: [1, 2], 1: [3], length: 2 };
      return d;
    }
    case 11:
      return null;
    case 12:
      return undefined;
    case 13:
      return { rows: "abcd" };
    case 14:
      return { rows: [new Float64Array([1, 2, 3]), [4, 5], new Uint8Array(3)] };
    case 15:
      return Object.freeze(parse(3, (y, x) => x));
    case 16: {
      const d = parse(5, (y, x) => y + x);
      d.rows[1] = d.rows[0];
      d.rows[4] = d.rows;
      return d;
    }
    case 17:
      return parse(3, (y, x) => (x & 1 ? "a" : "bc"));
    case 18:
      return class {
        static rows = [
          [1, 2, 3],
          [4, 5, 6],
        ];
      };
    case 19:
      return Object.assign(() => 1, {
        rows: [
          [7, 8],
          [9, 10],
        ],
      });
    case 20: {
      const d = parse(5, (y, x) => x);
      d.rows.length = 2;
      return d;
    }
    case 21: {
      const m = new Map();
      m.rows = [
        [1, 2],
        [3, 4],
      ];
      return m;
    }
    case 22:
      return 7;
    default:
      return parse(6, (y, x) => (y === 2 ? x + 0.25 : x));
  }
}

function other(d) {
  effects += 100;
  if (d && typeof d === "object" && !Object.isFrozen(d)) d.rows = [[3, 3], [3, 3], [3, 3], [3]];
}
const g0 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      d.rows[y][x] += 1;
      h += d.rows[x & 1][y] - d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c0.0", () => g0(makers(0)));
attempt("c0.19", () => g0(makers(19)));
attempt("c0.6", () => g0(makers(6)));
attempt("c0.20", () => g0(makers(20)));
const g1 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      if (d.rows[y][x] > 2) h += d.rows[y][x];
      h = Math.max(h, d.rows[y][x]);
    }
  return [h, t.slice(-12), d];
};
attempt("c1.0", () => g1(makers(0)));
attempt("c1.21", () => g1(makers(21)));
attempt("c1.5", () => g1(makers(5)));
attempt("c1.3", () => g1(makers(3)));
class C2 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        if (this.d.rows[y]?.[x] === 5) h++;
        if (this.d.rows[y][x] > 2) h += this.d.rows[y]?.[x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c2.0", () => new C2(makers(0)).go());
attempt("c2.19", () => new C2(makers(19)).go());
attempt("c2.12", () => new C2(makers(12)).go());
attempt("c2.3", () => new C2(makers(3)).go());
class C3 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 1; y < 5; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        h += this.d.rows[y][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c3.0", () => new C3(makers(0)).go());
attempt("c3.23", () => new C3(makers(23)).go());
attempt("c3.21", () => new C3(makers(21)).go());
attempt("c3.18", () => new C3(makers(18)).go());
function f4(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c4.0", () => f4(makers(0)));
attempt("c4.18", () => f4(makers(18)));
attempt("c4.10", () => f4(makers(10)));
attempt("c4.9", () => f4(makers(9)));
function f5(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      h += d.rows[y][x] - d.rows[0][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c5.0", () => f5(makers(0)));
attempt("c5.2", () => f5(makers(2)));
attempt("c5.0", () => f5(makers(0)));
attempt("c5.6", () => f5(makers(6)));
function f6(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[0].length; x++) {
      if (++n > 400) break;
      if (d.rows[x & 1][y] === 3) h++;
    }
  return [h, t.slice(-12), d];
}
attempt("c6.0", () => f6(makers(0)));
attempt("c6.7", () => f6(makers(7)));
attempt("c6.17", () => f6(makers(17)));
attempt("c6.0", () => f6(makers(0)));
class C7 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        h += this.d.rows[y][x + 1];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c7.0", () => new C7(makers(0)).go());
attempt("c7.21", () => new C7(makers(21)).go());
attempt("c7.15", () => new C7(makers(15)).go());
attempt("c7.1", () => new C7(makers(1)).go());
function f8(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[0][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c8.0", () => f8(makers(0)));
attempt("c8.10", () => f8(makers(10)));
attempt("c8.7", () => f8(makers(7)));
attempt("c8.14", () => f8(makers(14)));
class C9 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < this.d.rows.length; y++)
      for (let x = 0; x < this.d.at; x++) {
        if (++n > 400) break;
        h = Math.max(h, this.d.rows[y][x]);
        this.d.rows[y][x] += 1;
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c9.0", () => new C9(makers(0)).go());
attempt("c9.12", () => new C9(makers(12)).go());
attempt("c9.16", () => new C9(makers(16)).go());
attempt("c9.8", () => new C9(makers(8)).go());
const g10 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
      d.rows[y][x] = h & 7;
    }
  return [h, t.slice(-12), d];
};
attempt("c10.0", () => g10(makers(0)));
attempt("c10.8", () => g10(makers(8)));
attempt("c10.16", () => g10(makers(16)));
attempt("c10.23", () => g10(makers(23)));
function f11(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h = Math.max(h, d.rows[y]?.[x]);
      t += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c11.0", () => f11(makers(0)));
attempt("c11.10", () => f11(makers(10)));
attempt("c11.0", () => f11(makers(0)));
attempt("c11.7", () => f11(makers(7)));
const g12 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      if (y === 2 && x === 1)
        Object.defineProperty(d, "rows", {
          get() {
            effects++;
            return [[1, 2], [3], [4, 5]];
          },
        });
      h += d.rows[x & 1][y] - d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c12.0", () => g12(makers(0)));
attempt("c12.2", () => g12(makers(2)));
attempt("c12.13", () => g12(makers(13)));
attempt("c12.14", () => g12(makers(14)));
const g13 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y]?.[x];
      t += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c13.0", () => g13(makers(0)));
attempt("c13.2", () => g13(makers(2)));
attempt("c13.23", () => g13(makers(23)));
attempt("c13.13", () => g13(makers(13)));
class C14 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < this.d.rows.length; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        h += this.d.rows[y][x] - this.d.rows[y][x];
        h += this.d.rows[y][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c14.0", () => new C14(makers(0)).go());
attempt("c14.6", () => new C14(makers(6)).go());
attempt("c14.19", () => new C14(makers(19)).go());
attempt("c14.23", () => new C14(makers(23)).go());
const g15 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c15.0", () => g15(makers(0)));
attempt("c15.1", () => g15(makers(1)));
attempt("c15.5", () => g15(makers(5)));
attempt("c15.3", () => g15(makers(3)));
const g16 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.at; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c16.0", () => g16(makers(0)));
attempt("c16.15", () => g16(makers(15)));
attempt("c16.19", () => g16(makers(19)));
attempt("c16.11", () => g16(makers(11)));
function f17(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      d.rows[y][x] = 0.5;
      h += d.rows[0][x] - d.rows[x & 1][y];
    }
  return [h, t.slice(-12), d];
}
attempt("c17.0", () => f17(makers(0)));
attempt("c17.14", () => f17(makers(14)));
attempt("c17.1", () => f17(makers(1)));
attempt("c17.6", () => f17(makers(6)));
function f18(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      if (y === 2 && x === 1) d.rows.push([1, 2]);
    }
  return [h, t.slice(-12), d];
}
attempt("c18.0", () => f18(makers(0)));
attempt("c18.1", () => f18(makers(1)));
attempt("c18.13", () => f18(makers(13)));
attempt("c18.4", () => f18(makers(4)));
const g19 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      t += d.rows[0][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c19.0", () => g19(makers(0)));
attempt("c19.20", () => g19(makers(20)));
attempt("c19.13", () => g19(makers(13)));
attempt("c19.12", () => g19(makers(12)));
const g20 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h = Math.max(h, d.rows[0][x]);
      h = Math.max(h, d.rows[y][x]);
    }
  return [h, t.slice(-12), d];
};
attempt("c20.0", () => g20(makers(0)));
attempt("c20.8", () => g20(makers(8)));
attempt("c20.18", () => g20(makers(18)));
attempt("c20.7", () => g20(makers(7)));
function f21(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x + 1] - d.rows[0][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c21.0", () => f21(makers(0)));
attempt("c21.23", () => f21(makers(23)));
attempt("c21.23", () => f21(makers(23)));
attempt("c21.12", () => f21(makers(12)));
function f22(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x + 1];
      h = Math.max(h, d.rows[y][x]);
    }
  return [h, t.slice(-12), d];
}
attempt("c22.0", () => f22(makers(0)));
attempt("c22.20", () => f22(makers(20)));
attempt("c22.4", () => f22(makers(4)));
attempt("c22.8", () => f22(makers(8)));
function f23(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x + 1] - d.rows[y][x + 1];
      if (d.rows[y][x] === 2) h++;
    }
  return [h, t.slice(-12), d];
}
attempt("c23.0", () => f23(makers(0)));
attempt("c23.12", () => f23(makers(12)));
attempt("c23.0", () => f23(makers(0)));
attempt("c23.1", () => f23(makers(1)));
function f24(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.at; x++) {
      if (++n > 400) break;
      t += d.rows[y][x + 1];
    }
  return [h, t.slice(-12), d];
}
attempt("c24.0", () => f24(makers(0)));
attempt("c24.12", () => f24(makers(12)));
attempt("c24.10", () => f24(makers(10)));
attempt("c24.11", () => f24(makers(11)));
function f25(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      d.rows[y][x] += 1;
    }
  return [h, t.slice(-12), d];
}
attempt("c25.0", () => f25(makers(0)));
attempt("c25.23", () => f25(makers(23)));
attempt("c25.11", () => f25(makers(11)));
attempt("c25.0", () => f25(makers(0)));
const g26 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x] - d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c26.0", () => g26(makers(0)));
attempt("c26.7", () => g26(makers(7)));
attempt("c26.6", () => g26(makers(6)));
attempt("c26.8", () => g26(makers(8)));
function f27(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      d.rows[y][x] += 1;
      h = Math.max(h, d.rows[0][x]);
    }
  return [h, t.slice(-12), d];
}
attempt("c27.0", () => f27(makers(0)));
attempt("c27.4", () => f27(makers(4)));
attempt("c27.22", () => f27(makers(22)));
attempt("c27.7", () => f27(makers(7)));
const g28 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c28.0", () => g28(makers(0)));
attempt("c28.16", () => g28(makers(16)));
attempt("c28.18", () => g28(makers(18)));
attempt("c28.3", () => g28(makers(3)));
class C29 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        h = Math.max(h, this.d.rows[y][x + 1]);
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c29.0", () => new C29(makers(0)).go());
attempt("c29.2", () => new C29(makers(2)).go());
attempt("c29.21", () => new C29(makers(21)).go());
attempt("c29.16", () => new C29(makers(16)).go());
function f30(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (y === 2 && x === 1) d.rows[y].length = 1;
    }
  return [h, t.slice(-12), d];
}
attempt("c30.0", () => f30(makers(0)));
attempt("c30.18", () => f30(makers(18)));
attempt("c30.17", () => f30(makers(17)));
attempt("c30.8", () => f30(makers(8)));
const g31 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      t += d.rows[y][x];
      d.rows[y][x] = y * 2;
    }
  return [h, t.slice(-12), d];
};
attempt("c31.0", () => g31(makers(0)));
attempt("c31.1", () => g31(makers(1)));
attempt("c31.22", () => g31(makers(22)));
attempt("c31.7", () => g31(makers(7)));
function f32(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (d.rows[y][x] === 4) h++;
    }
  return [h, t.slice(-12), d];
}
attempt("c32.0", () => f32(makers(0)));
attempt("c32.21", () => f32(makers(21)));
attempt("c32.6", () => f32(makers(6)));
attempt("c32.17", () => f32(makers(17)));
function f33(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c33.0", () => f33(makers(0)));
attempt("c33.3", () => f33(makers(3)));
attempt("c33.20", () => f33(makers(20)));
attempt("c33.21", () => f33(makers(21)));
const g34 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (d.rows[y][x] === 3) h++;
    }
  return [h, t.slice(-12), d];
};
attempt("c34.0", () => g34(makers(0)));
attempt("c34.13", () => g34(makers(13)));
attempt("c34.11", () => g34(makers(11)));
attempt("c34.10", () => g34(makers(10)));
function f35(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (d.rows[x & 1][y] === 2) h++;
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c35.0", () => f35(makers(0)));
attempt("c35.6", () => f35(makers(6)));
attempt("c35.21", () => f35(makers(21)));
attempt("c35.12", () => f35(makers(12)));
class C36 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < this.d.rows.length; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        this.d.rows[y][x] += 1;
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c36.0", () => new C36(makers(0)).go());
attempt("c36.18", () => new C36(makers(18)).go());
attempt("c36.13", () => new C36(makers(13)).go());
attempt("c36.7", () => new C36(makers(7)).go());
class C37 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < 5; y++)
      for (let x = 0; x < this.d.at; x++) {
        if (++n > 400) break;
        if (this.d.rows[y]?.[x] > 2) h += this.d.rows[y][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c37.0", () => new C37(makers(0)).go());
attempt("c37.3", () => new C37(makers(3)).go());
attempt("c37.6", () => new C37(makers(6)).go());
attempt("c37.1", () => new C37(makers(1)).go());
function f38(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      d.rows[y][x] = h & 7;
      if (y === 2 && x === 1) d.rows = null;
    }
  return [h, t.slice(-12), d];
}
attempt("c38.0", () => f38(makers(0)));
attempt("c38.11", () => f38(makers(11)));
attempt("c38.20", () => f38(makers(20)));
attempt("c38.2", () => f38(makers(2)));
class C39 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        h += this.d.rows[y][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c39.0", () => new C39(makers(0)).go());
attempt("c39.8", () => new C39(makers(8)).go());
attempt("c39.23", () => new C39(makers(23)).go());
attempt("c39.5", () => new C39(makers(5)).go());
const g40 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y + 1][x];
      t += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c40.0", () => g40(makers(0)));
attempt("c40.5", () => g40(makers(5)));
attempt("c40.6", () => g40(makers(6)));
attempt("c40.22", () => g40(makers(22)));
function f41(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[0][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c41.0", () => f41(makers(0)));
attempt("c41.1", () => f41(makers(1)));
attempt("c41.13", () => f41(makers(13)));
attempt("c41.13", () => f41(makers(13)));
function f42(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      d.rows[y][x] = undefined;
      d.rows[y][x] += 1;
    }
  return [h, t.slice(-12), d];
}
attempt("c42.0", () => f42(makers(0)));
attempt("c42.12", () => f42(makers(12)));
attempt("c42.4", () => f42(makers(4)));
attempt("c42.17", () => f42(makers(17)));
function f43(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (d.rows[y][x] > 2) h += d.rows[y][x + 1];
    }
  return [h, t.slice(-12), d];
}
attempt("c43.0", () => f43(makers(0)));
attempt("c43.17", () => f43(makers(17)));
attempt("c43.4", () => f43(makers(4)));
attempt("c43.19", () => f43(makers(19)));
const g44 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (y === 2 && x === 1) delete d.rows;
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c44.0", () => g44(makers(0)));
attempt("c44.11", () => g44(makers(11)));
attempt("c44.16", () => g44(makers(16)));
attempt("c44.17", () => g44(makers(17)));
class C45 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 1; y < 3; y++)
      for (let x = 0; x < 4; x++) {
        if (++n > 400) break;
        this.d.rows[y][x] = 0.5;
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c45.0", () => new C45(makers(0)).go());
attempt("c45.8", () => new C45(makers(8)).go());
attempt("c45.23", () => new C45(makers(23)).go());
attempt("c45.20", () => new C45(makers(20)).go());
function f46(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < d.at; x++) {
      if (++n > 400) break;
      d.rows[y][x] += 1;
    }
  return [h, t.slice(-12), d];
}
attempt("c46.0", () => f46(makers(0)));
attempt("c46.7", () => f46(makers(7)));
attempt("c46.14", () => f46(makers(14)));
attempt("c46.14", () => f46(makers(14)));
function f47(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      t += d.rows[y][x + 1];
    }
  return [h, t.slice(-12), d];
}
attempt("c47.0", () => f47(makers(0)));
attempt("c47.21", () => f47(makers(21)));
attempt("c47.1", () => f47(makers(1)));
attempt("c47.21", () => f47(makers(21)));
function f48(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      t += d.rows[y][x];
      if (d.rows[y][x] > 2) h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c48.0", () => f48(makers(0)));
attempt("c48.23", () => f48(makers(23)));
attempt("c48.23", () => f48(makers(23)));
attempt("c48.12", () => f48(makers(12)));
const g49 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x + 1];
    }
  return [h, t.slice(-12), d];
};
attempt("c49.0", () => g49(makers(0)));
attempt("c49.11", () => g49(makers(11)));
attempt("c49.8", () => g49(makers(8)));
attempt("c49.18", () => g49(makers(18)));
function f50(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (d.rows[y][x] === 4) h++;
    }
  return [h, t.slice(-12), d];
}
attempt("c50.0", () => f50(makers(0)));
attempt("c50.17", () => f50(makers(17)));
attempt("c50.19", () => f50(makers(19)));
attempt("c50.5", () => f50(makers(5)));
const g51 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[0].length; x++) {
      if (++n > 400) break;
      d.rows[y][x] += 1;
      d.rows[y][x] += 1;
    }
  return [h, t.slice(-12), d];
};
attempt("c51.0", () => g51(makers(0)));
attempt("c51.0", () => g51(makers(0)));
attempt("c51.18", () => g51(makers(18)));
attempt("c51.9", () => g51(makers(9)));
class C52 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 1; y < 5; y++)
      for (let x = 0; x < this.d.at; x++) {
        if (++n > 400) break;
        h += this.d.rows[0][x];
        if (this.d.rows[y][x] > 2) h += this.d.rows[y][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c52.0", () => new C52(makers(0)).go());
attempt("c52.7", () => new C52(makers(7)).go());
attempt("c52.18", () => new C52(makers(18)).go());
attempt("c52.9", () => new C52(makers(9)).go());
function f53(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 5; y++)
    for (let x = 0; x < d.rows[0].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
      if (d.rows[y][x] === 4) h++;
    }
  return [h, t.slice(-12), d];
}
attempt("c53.0", () => f53(makers(0)));
attempt("c53.13", () => f53(makers(13)));
attempt("c53.4", () => f53(makers(4)));
attempt("c53.16", () => f53(makers(16)));
function f54(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (y === 2 && x === 1)
        Object.defineProperty(d, "rows", {
          get() {
            effects++;
            return [[1, 2], [3], [4, 5]];
          },
        });
    }
  return [h, t.slice(-12), d];
}
attempt("c54.0", () => f54(makers(0)));
attempt("c54.15", () => f54(makers(15)));
attempt("c54.9", () => f54(makers(9)));
attempt("c54.3", () => f54(makers(3)));
class C55 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < this.d.rows.length; y++)
      for (let x = 0; x < 4; x++) {
        if (++n > 400) break;
        if (this.d.rows[y][x] === 4) h++;
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c55.0", () => new C55(makers(0)).go());
attempt("c55.8", () => new C55(makers(8)).go());
attempt("c55.12", () => new C55(makers(12)).go());
attempt("c55.12", () => new C55(makers(12)).go());
class C56 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 0; y < this.d.rows.length; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        t += this.d.rows[y + 1][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c56.0", () => new C56(makers(0)).go());
attempt("c56.21", () => new C56(makers(21)).go());
attempt("c56.15", () => new C56(makers(15)).go());
attempt("c56.5", () => new C56(makers(5)).go());
function f57(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      t += d.rows[y][x];
      if (d.rows[x & 1][y] > 2) h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c57.0", () => f57(makers(0)));
attempt("c57.18", () => f57(makers(18)));
attempt("c57.0", () => f57(makers(0)));
attempt("c57.16", () => f57(makers(16)));
const g58 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      t += d.rows[y][x];
      h += d.rows[0][x] - d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c58.0", () => g58(makers(0)));
attempt("c58.10", () => g58(makers(10)));
attempt("c58.4", () => g58(makers(4)));
attempt("c58.7", () => g58(makers(7)));
function f59(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < 4; x++) {
      if (++n > 400) break;
      if (d.rows[y + 1][x] > 2) h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
}
attempt("c59.0", () => f59(makers(0)));
attempt("c59.15", () => f59(makers(15)));
attempt("c59.7", () => f59(makers(7)));
attempt("c59.6", () => f59(makers(6)));
function f60(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < d.at; x++) {
      if (++n > 400) break;
      h = Math.max(h, d.rows[x & 1][y]);
    }
  return [h, t.slice(-12), d];
}
attempt("c60.0", () => f60(makers(0)));
attempt("c60.12", () => f60(makers(12)));
attempt("c60.20", () => f60(makers(20)));
attempt("c60.17", () => f60(makers(17)));
function f61(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 3; y++)
    for (let x = 0; x < d.at; x++) {
      if (++n > 400) break;
      h = Math.max(h, d.rows[0][x]);
    }
  return [h, t.slice(-12), d];
}
attempt("c61.0", () => f61(makers(0)));
attempt("c61.14", () => f61(makers(14)));
attempt("c61.15", () => f61(makers(15)));
attempt("c61.20", () => f61(makers(20)));
const g62 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x] - d.rows[y][x + 1];
    }
  return [h, t.slice(-12), d];
};
attempt("c62.0", () => g62(makers(0)));
attempt("c62.15", () => g62(makers(15)));
attempt("c62.10", () => g62(makers(10)));
attempt("c62.14", () => g62(makers(14)));
class C63 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 1; y < this.d.rows.length; y++)
      for (let x = 0; x < this.d.rows[y].length; x++) {
        if (++n > 400) break;
        h += this.d.rows[0][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c63.0", () => new C63(makers(0)).go());
attempt("c63.17", () => new C63(makers(17)).go());
attempt("c63.22", () => new C63(makers(22)).go());
attempt("c63.5", () => new C63(makers(5)).go());
const g64 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
      h += d.rows[y][x + 1];
    }
  return [h, t.slice(-12), d];
};
attempt("c64.0", () => g64(makers(0)));
attempt("c64.14", () => g64(makers(14)));
attempt("c64.5", () => g64(makers(5)));
attempt("c64.23", () => g64(makers(23)));
const g65 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      if (d.rows[y]?.[x] === 5) h++;
      t += d.rows[y + 1][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c65.0", () => g65(makers(0)));
attempt("c65.0", () => g65(makers(0)));
attempt("c65.23", () => g65(makers(23)));
attempt("c65.6", () => g65(makers(6)));
const g66 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      h += d.rows[y][x];
    }
  return [h, t.slice(-12), d];
};
attempt("c66.0", () => g66(makers(0)));
attempt("c66.14", () => g66(makers(14)));
attempt("c66.7", () => g66(makers(7)));
attempt("c66.2", () => g66(makers(2)));
function f67(d) {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 0; y < d.rows.length; y++)
    for (let x = 0; x < d.rows[0].length; x++) {
      if (++n > 400) break;
      if (d.rows[x & 1][y] === 2) h++;
      if (y === 2 && x === 1) d.rows = null;
    }
  return [h, t.slice(-12), d];
}
attempt("c67.0", () => f67(makers(0)));
attempt("c67.16", () => f67(makers(16)));
attempt("c67.2", () => f67(makers(2)));
attempt("c67.7", () => f67(makers(7)));
class C68 {
  constructor(d) {
    this.d = d;
  }
  go() {
    let n = 0;
    let h = 0,
      t = "";
    for (let y = 1; y < 3; y++)
      for (let x = 0; x < this.d.rows[0].length; x++) {
        if (++n > 400) break;
        t += this.d.rows[y][x];
        h += this.d.rows[y][x];
      }
    return [h, t.slice(-12), this.d];
  }
}
attempt("c68.0", () => new C68(makers(0)).go());
attempt("c68.16", () => new C68(makers(16)).go());
attempt("c68.11", () => new C68(makers(11)).go());
attempt("c68.2", () => new C68(makers(2)).go());
const g69 = d => {
  let n = 0;
  let h = 0,
    t = "";
  for (let y = 1; y < 5; y++)
    for (let x = 0; x < d.rows[y].length; x++) {
      if (++n > 400) break;
      d.rows[y][x] = 0.5;
      if (y === 2 && x === 1) d.rows[y] = [5, 5];
    }
  return [h, t.slice(-12), d];
};
attempt("c69.0", () => g69(makers(0)));
attempt("c69.12", () => g69(makers(12)));
attempt("c69.17", () => g69(makers(17)));
attempt("c69.11", () => g69(makers(11)));
let digest = 0;
for (const line of log) for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
if (process.argv[2] === "all") for (const line of log) console.log(line);
console.log(log.length, digest);
for (let i = 0; i < log.length; i += 17) console.log(log[i].slice(0, 160));
