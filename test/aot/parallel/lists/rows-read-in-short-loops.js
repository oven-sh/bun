// Nests of written bounds that read rows off a field: getters, proxies, prototypes, sparse and frozen rows, rows replaced in the loop.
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
        .slice(0, 6)
        .map(k => k + "=" + show(v[k], d + 1))
        .join(",") +
      "}"
    );
  return typeof v === "function" ? "fn" : typeof v === "string" ? JSON.stringify(v) : String(v);
}
const text =
  '{"rows":[[1,2,3,4,5,6],[2,3,4,5,6,7],[3,4,5,6,7,8],[4,5,6,7,8,9],[5,6,7,8,9,10]],"other":[[9,8,7,6,5,4],[1,1],[2,2,2],[3],[4,4,4,4]],"at":3,"name":"t"}';
const parse = () => JSON.parse(text);
const self = { d: null };
function change(v) {
  effects += 100;
  if (v && typeof v === "object" && !Object.isFrozen(v)) v.rows = [[3, 3], [3, 3], [3, 3], [3]];
}
function hook() {
  const d = self.d;
  if (d && d.rows) {
    effects += 7;
    try {
      d.rows = d.other;
    } catch {}
  }
}
const tail = "ws";
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        t += D.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: { 0: [1, 2], 1: [3, 4], length: 2 }, other: [[1], [2]], at: 2 },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("likelist" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.seal(d.rows[2]);
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sealed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = D.rows[0].length;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < D.at; x++) {
        if (++n > 300) break;
        t += other.rows[y][x];
        if (h > 20 && !done) {
          done = true;
          Object.defineProperty(D, "rows", {
            get() {
              effects++;
              return D.other;
            },
            configurable: true,
          });
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          Object.setPrototypeOf(
            d.rows[1],
            Object.create(Array.prototype, {
              2: {
                get() {
                  effects++;
                  return 70;
                },
                set(v) {
                  effects += 1000 + v;
                },
              },
            }),
          );
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparseabove" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.rows.length; y++) {
        effects++;
        for (let x = 0; x < D.rows[y].length; x++) {
          if (++n > 300) break;
          h += D.rows[y][x];
          h = (h * 31 + D.rows[y][x]) | 0;
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1] = d.rows[0];
          d.rows[4] = d.rows[2];
          d.other[0] = d.rows[3];
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sharedrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: ["abc", "de", ["f", "g"]], other: ["x", "y", "z"], at: 2 },
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = new Proxy(d.rows[2], {
            get(t, k, r) {
              effects += 5;
              return Reflect.get(t, k, r);
            },
            set(t, k, v, r) {
              effects += 100;
              return Reflect.set(t, k, v);
            },
          });
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxyrow" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.rows.length; y++) {
      for (let x = 0; x < 4; x++) {
        if (++n > 300) break;
        if (x === 0 && y === 3) {
          done = true;
          change(D);
        }
        h += D.rows[D.at][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          class L extends Array {
            get 1() {
              effects++;
              return [7, 7, 7];
            }
          }
          const d = parse();
          const l = new L();
          l[0] = d.rows[0];
          l.length = 2;
          d.rows = l;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1] = d.rows[0];
          d.rows[4] = d.rows[2];
          d.other[0] = d.rows[3];
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sharedrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          const r = d.rows;
          r.rows = r;
          return r;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("listrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][5000000] = 1;
          d.rows[1].length = 6;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("slow" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      const height = this.d.rows.length,
        width = 3;
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < this.d.rows[y].length; x++) {
          if (++n > 300) break;
          const r = this.d.rows[y];
          h += r[x];
          h += this.d.rows[y][x];
          if (h > 20 && !done) {
            done = true;
            Object.setPrototypeOf(this.d, null);
          }
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          Object.defineProperty(d, "rows", {
            get() {
              if (++effects % 7 === 0) r.pop();
              return r;
            },
            configurable: true,
          });
          return d;
        })(),
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shrinking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          Object.defineProperty(d, "rows", {
            get() {
              effects++;
              return r;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("getter" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.rows[1]);
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozenrow" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < D.rows.length; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        if (x === 1) {
          done = true;
          D.rows[y].push(4);
        }
        D.rows[y][x] = h & 7;
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          class L extends Array {
            get 1() {
              effects++;
              return [7, 7, 7];
            }
          }
          const d = parse();
          const l = new L();
          l[0] = d.rows[0];
          l.length = 2;
          d.rows = l;
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          Object.setPrototypeOf(
            d.rows[1],
            Object.create(Array.prototype, {
              2: {
                get() {
                  effects++;
                  return 70;
                },
                set(v) {
                  effects += 1000 + v;
                },
              },
            }),
          );
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparseabove" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.rows.length; y++) {
        for (let x = 0; x < D.rows[y].length; x++) {
          if (++n > 300) break;
          if (n === 9) {
            done = true;
            delete D.rows[y][x + 1];
          }
          D.rows[y][x] = 0.5;
          t += D.rows[y][x];
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1] = d.rows[0];
          d.rows[4] = d.rows[2];
          d.other[0] = d.rows[3];
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sharedrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = null,
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("null" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = d.rows;
          d.rows[3] = d;
          d[0] = 5;
          d[1] = 6;
          d.length = 2;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("rowitself" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.at; y++) {
      effects++;
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        h = (h * 31 + D.rows[y][x]) | 0;
        if (x === 0 && y === 3) {
          done = true;
          Object.defineProperty(D, "rows", {
            get() {
              effects++;
              return D.other;
            },
            configurable: true,
          });
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          Object.defineProperty(d, "rows", {
            get() {
              effects++;
              return r;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("getter" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = null;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("nullrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][5000000] = 1;
          d.rows[1].length = 6;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("slow" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.at; y++) {
      effects++;
      for (let x = 0; x < 4; x++) {
        if (++n > 300) break;
        h = (h * 31 + D.rows[y][x]) | 0;
        if (y === 1 && x === 2) {
          done = true;
          D.rows[y].fill(0.5);
        }
        t += D.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.seal(d.rows[2]);
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sealed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = null,
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("null" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < 5; y++) {
      for (let x = 0; x < 4; x++) {
        if (++n > 300) break;
        D.rows[y][x] += 1;
        D.rows[y][x] += 1;
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = d.rows;
          d.rows[3] = d;
          d[0] = 5;
          d[1] = 6;
          d.length = 2;
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("rowitself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = new Proxy(d.rows[2], {
            get(t, k, r) {
              effects += 5;
              return Reflect.get(t, k, r);
            },
            set(t, k, v, r) {
              effects += 100;
              return Reflect.set(t, k, v);
            },
          });
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxyrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [[], [], []], other: [[], []], at: 0 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("empty" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.at; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        t += D.rows[y][x + 1];
        if (x === 3) {
          done = true;
          delete D.rows;
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [new Float64Array([1, 2, 3]), [4, 5], new Uint8Array([6, 7])], other: [[1], [2], [3]], at: 2 },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [[], [], []], other: [[], []], at: 0 },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("empty" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < D.rows.length; y++) {
      effects++;
      for (let x = 0; x < 4; x++) {
        if (++n > 300) break;
        other.rows[y][x] = x;
        if (x === 0 && y === 3) {
          done = true;
          D.rows[y][x] = "s";
        }
        if (D.rows[y][x] === 0) h++;
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxy" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse().rows;
          d.rows = d;
          d.other = d;
          d.at = 2;
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("itself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxy" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = 3;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < D.rows[0].length; x++) {
          if (++n > 300) break;
          other.rows[y][x] = x;
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          Object.setPrototypeOf(
            d.rows[1],
            Object.create(Array.prototype, {
              2: {
                get() {
                  effects++;
                  return 70;
                },
                set(v) {
                  effects += 1000 + v;
                },
              },
            }),
          );
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparseabove" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = d.rows;
          d.rows[3] = d;
          d[0] = 5;
          d[1] = 6;
          d.length = 2;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("rowitself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          const r = d.rows;
          r.rows = r;
          return r;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("listrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][1] = undefined;
          d.rows[2][0] = "q";
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedelement" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 1; y < D.rows.length; y++) {
        for (let x = 0; x < D.rows[0].length; x++) {
          if (++n > 300) break;
          if (D.rows[y][x] === 5) h++;
          if (x === 0 && y === 3) {
            done = true;
            Object.freeze(D.rows[y]);
          }
          if (D.rows[y - 1][x] > 2) h += D.rows[D.at][x];
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [[], [], []], other: [[], []], at: 0 },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("empty" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: { 0: [1, 2], 1: [3, 4], length: 2 }, other: [[1], [2]], at: 2 },
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("likelist" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: { 0: [1, 2], 1: [3, 4], length: 2 }, other: [[1], [2]], at: 2 },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("likelist" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < D.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.rows[0].length; x++) {
        if (++n > 300) break;
        if (h > 20 && !done) {
          done = true;
          D = { rows: [[2, 2], [2], [2, 2, 2]], other: [[1], [2], [3]] };
        }
        D.rows[y][x] = 0.5;
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.seal(d.rows[2]);
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sealed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.other = d.rows;
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shared" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.at; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        h = Math.max(h, D.rows[y]?.[x]);
        if (y === 2 && x === 1) {
          done = true;
          delete D.rows[y][x + 1];
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows,
            o = d.other;
          let n = 0;
          Object.defineProperty(d, "rows", {
            get() {
              effects++;
              return n++ % 3 ? r : o;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("alternating" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][1] = undefined;
          d.rows[2][0] = "q";
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedelement" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.rows[1]);
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozenrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [[], [], []], other: [[], []], at: 0 },
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("empty" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.rows.length; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        if (y === 1 && x === 2) {
          done = true;
          other.rows[y] = [8, 8];
        }
        if (D.rows[y][x] > 2) h += D.rows[y]?.[x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          const r = d.rows;
          r.rows = r;
          return r;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("listrows" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      for (let y = 0; y < 5; y++) {
        effects++;
        for (let x = 0; x < this.d.rows[y].length; x++) {
          if (++n > 300) break;
          h += this.d.rows[0][x] - this.d.rows[y]?.[x];
          if (n === 9) {
            done = true;
            this.d.rows = null;
          }
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          Object.defineProperty(d, "rows", {
            get() {
              if (++effects % 7 === 0) r.pop();
              return r;
            },
            configurable: true,
          });
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shrinking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          delete d.rows[3];
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          class L extends Array {
            get 1() {
              effects++;
              return [7, 7, 7];
            }
          }
          const d = parse();
          const l = new L();
          l[0] = d.rows[0];
          l.length = 2;
          d.rows = l;
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.at; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        if (y === 1 && x === 2) {
          done = true;
          Object.assign(D, { rows: D.other });
        }
        if (D.rows[y][x] > 2) h += D.rows[y][x];
        other.rows[y][x] = h & 3;
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: ["abc", "de", ["f", "g"]], other: ["x", "y", "z"], at: 2 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.rows[1]);
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozenrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        D.rows[y][x] = h;
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows,
            o = d.other;
          let n = 0;
          Object.defineProperty(d, "rows", {
            get() {
              effects++;
              return n++ % 3 ? r : o;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("alternating" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          Object.setPrototypeOf(
            d.rows[1],
            Object.create(Array.prototype, {
              2: {
                get() {
                  effects++;
                  return 70;
                },
                set(v) {
                  effects += 1000 + v;
                },
              },
            }),
          );
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparseabove" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxy" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.at; y++) {
      effects++;
      for (let x = 0; x < 4; x++) {
        if (++n > 300) break;
        h += D.rows[y][x];
        h += D.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          delete d.rows[3];
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          delete d.rows;
          Object.setPrototypeOf(d, {
            get rows() {
              effects++;
              return r;
            },
          });
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("above" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = d.rows;
          d.rows[3] = d;
          d[0] = 5;
          d[1] = 6;
          d.length = 2;
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("rowitself" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = D.rows[0].length;
    for (let k = 0; k < 3; k++)
      for (let y = 1; y < height; y++) {
        for (let x = 0; x < D.rows[y].length; x++) {
          if (++n > 300) break;
          D.rows[y][x] = y * 2;
          if (x === 3) {
            done = true;
            D.rows.length = y + 1;
          }
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][1] = undefined;
          d.rows[2][0] = "q";
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedelement" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: { 0: [1, 2], 1: [3, 4], length: 2 }, other: [[1], [2]], at: 2 },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("likelist" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      const height = this.d.rows.length,
        width = this.d.rows[0].length;
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < width; x++) {
          if (++n > 300) break;
          if (y === 1 && x === 2) {
            done = true;
            change(this.d);
          }
          h += this.d.rows[y][x];
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.rows[1]);
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozenrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.rows[1]);
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozenrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          Object.defineProperty(d, "rows", {
            get() {
              if (++effects % 7 === 0) r.pop();
              return r;
            },
            configurable: true,
          });
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shrinking" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.rows.length; y++) {
      for (let x = 0; x < 4; x++) {
        if (++n > 300) break;
        other.rows[y][x] = x;
        if (x === 0 && y === 3) {
          done = true;
          D.rows.push([1, 2]);
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.seal(d.rows[2]);
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sealed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: { 0: [1, 2], 1: [3, 4], length: 2 }, other: [[1], [2]], at: 2 },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("likelist" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          Object.setPrototypeOf(
            d.rows[1],
            Object.create(Array.prototype, {
              2: {
                get() {
                  effects++;
                  return 70;
                },
                set(v) {
                  effects += 1000 + v;
                },
              },
            }),
          );
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparseabove" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = D.rows[0].length;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        other.rows[y][x] = 0.25;
        if (x === 1) {
          done = true;
          D.rows = D.other;
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          const r = d.rows;
          r.rows = r;
          return r;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("listrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxy" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = d.rows;
          d.rows[3] = d;
          d[0] = 5;
          d[1] = 6;
          d.length = 2;
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("rowitself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = 3;
    for (let k = 0; k < 3; k++)
      for (let y = 1; y < D.at; y++) {
        for (let x = 0; x < D.rows[y].length; x++) {
          if (++n > 300) break;
          if (n === 9) {
            done = true;
            D["ro" + tail] = D.other;
          }
          h += D.rows[y][x];
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][1] = undefined;
          d.rows[2][0] = "q";
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedelement" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.other = d.rows;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shared" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.seal(d.rows[2]);
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sealed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [[], [], []], other: [[], []], at: 0 },
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("empty" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < D.rows.length; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        if (n === 9) {
          done = true;
          D.rows[y][x] = "s";
        }
        const r = D.rows[y];
        h += r[x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          delete d.rows;
          Object.setPrototypeOf(d, {
            get rows() {
              effects++;
              return r;
            },
          });
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("above" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          class L extends Array {
            get 1() {
              effects++;
              return [7, 7, 7];
            }
          }
          const d = parse();
          const l = new L();
          l[0] = d.rows[0];
          l.length = 2;
          d.rows = l;
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse().rows;
          d.rows = d;
          d.other = d;
          d.at = 2;
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("itself" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        t += D.rows[y][x];
        if (n === 9) {
          done = true;
          D.rows[y].fill(0.5);
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][5000000] = 1;
          d.rows[1].length = 6;
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("slow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][1] = undefined;
          d.rows[2][0] = "q";
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedelement" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxy" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse().rows;
          d.rows = d;
          d.other = d;
          d.at = 2;
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("itself" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = D.rows[0].length;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < D.at; x++) {
          if (++n > 300) break;
          D.rows[y][x] += 1;
          h += D.rows[x & 1][y];
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: { 0: [1, 2], 1: [3, 4], length: 2 }, other: [[1], [2]], at: 2 },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("likelist" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][5000000] = 1;
          d.rows[1].length = 6;
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("slow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1] = d.rows[0];
          d.rows[4] = d.rows[2];
          d.other[0] = d.rows[3];
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sharedrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows;
          Object.defineProperty(d, "rows", {
            get() {
              effects++;
              return r;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("getter" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      const height = this.d.rows.length,
        width = this.d.rows[0].length;
      for (let y = 1; y < height; y++) {
        for (let x = 0; x < this.d.rows[y].length; x++) {
          if (++n > 300) break;
          if (h > 20 && !done) {
            done = true;
            delete this.d.rows;
          }
          h += this.d.other[y][x];
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows = new Proxy(d.rows, {
            get(t, k, r) {
              effects += 3;
              return Reflect.get(t, k, r);
            },
          });
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxyrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][5000000] = 1;
          d.rows[1].length = 6;
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("slow" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = D.rows[0].length;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < width; x++) {
          if (++n > 300) break;
          D.rows[y][x]++;
          const r = D.rows[y];
          h += r[x];
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [new Float64Array([1, 2, 3]), [4, 5], new Uint8Array([6, 7])], other: [[1], [2], [3]], at: 2 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxy" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.seal(d.rows[2]);
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sealed" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.rows.length,
      width = 3;
    for (let y = 0; y < D.at; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        h = Math.max(h, D.rows[y]?.[x]);
        if (x === 2) {
          done = true;
          delete D.rows[y][x + 1];
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: [[], [], []], other: [[], []], at: 0 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("empty" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          const r = d.rows;
          r.rows = r;
          return r;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("listrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { rows: { 0: [1, 2], 1: [3, 4], length: 2 }, other: [[1], [2]], at: 2 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("likelist" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.at; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        const r = D.rows[y];
        h += r[x];
        if (h > 20 && !done) {
          done = true;
          D.rows[y][x] = "s";
        }
        h += D.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.other = d.rows;
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shared" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        h = Math.max(h, D.rows[y][x]);
        if (x === 3) {
          done = true;
          D.rows = D.other;
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = new Proxy(d.rows[2], {
            get(t, k, r) {
              effects += 5;
              return Reflect.get(t, k, r);
            },
            set(t, k, v, r) {
              effects += 100;
              return Reflect.set(t, k, v);
            },
          });
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxyrow" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      const height = this.d.rows.length,
        width = 3;
      for (let y = 0; y < this.d.rows.length; y++) {
        for (let x = 0; x < this.d.rows[y].length; x++) {
          if (++n > 300) break;
          h += other.rows[y][x];
          if (y === 2 && x === 1) {
            done = true;
            this.d["ro" + tail] = this.d.other;
          }
          h = (h * 31 + other.rows[y][x]) | 0;
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          class L extends Array {
            get 1() {
              effects++;
              return [7, 7, 7];
            }
          }
          const d = parse();
          const l = new L();
          l[0] = d.rows[0];
          l.length = 2;
          d.rows = l;
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          const r = d.rows;
          r.rows = r;
          return r;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("listrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      for (let y = 1; y < 3; y++) {
        for (let x = 0; x < this.d.at; x++) {
          if (++n > 300) break;
          h = Math.max(h, this.d.rows[y]?.[x]);
          if (n === 9) {
            done = true;
            this.d.rows.pop();
          }
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows.forEach(r => Object.freeze(r));
          Object.freeze(d.rows);
          return Object.freeze(d);
        })(),
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("proxy" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          Object.setPrototypeOf(
            d.rows[1],
            Object.create(Array.prototype, {
              2: {
                get() {
                  effects++;
                  return 70;
                },
                set(v) {
                  effects += 1000 + v;
                },
              },
            }),
          );
          return d;
        })(),
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparseabove" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = d.rows;
          d.rows[3] = d;
          d[0] = 5;
          d[1] = 6;
          d.length = 2;
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("rowitself" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      for (let k = 0; k < 3; k++)
        for (let y = 0; y < this.d.at; y++) {
          for (let x = 0; x < this.d.rows[y].length; x++) {
            if (++n > 300) break;
            h = (h * 31 + this.d.rows[y][x]) | 0;
            h += this.d.rows[y][x];
          }
        }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          Object.setPrototypeOf(
            d.rows[1],
            Object.create(Array.prototype, {
              2: {
                get() {
                  effects++;
                  return 70;
                },
                set(v) {
                  effects += 1000 + v;
                },
              },
            }),
          );
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparseabove" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(d) {
      this.d = d;
    }
    go(other) {
      let h = 0,
        t = "",
        n = 0,
        done = false;
      for (let y = 0; y < this.d.rows.length; y++) {
        effects++;
        for (let x = 0; x < this.d.rows[y].length; x++) {
          if (++n > 300) break;
          if (y === 2 && x === 1) {
            done = true;
            self.d = this.d;
            hook();
          }
          h = (h * 31 + this.d.rows[y][x]) | 0;
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("spread" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          const r = d.rows;
          r.rows = r;
          return r;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("listrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.rows,
            o = d.other;
          let n = 0;
          Object.defineProperty(d, "rows", {
            get() {
              effects++;
              return n++ % 3 ? r : o;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("alternating" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][1] = undefined;
          d.rows[2][0] = "q";
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedelement" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = null;
          return d;
        })(),
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("nullrow" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        if (D.rows[D.at][x] === 0) h++;
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.rows[1][2];
          delete d.rows[3];
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.other = d.rows;
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shared" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          class L extends Array {
            get 1() {
              effects++;
              return [7, 7, 7];
            }
          }
          const d = parse();
          const l = new L();
          l[0] = d.rows[0];
          l.length = 2;
          d.rows = l;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][1] = undefined;
          d.rows[2][0] = "q";
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedelement" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.rows.length; y++) {
      for (let x = 0; x < D.rows[y].length; x++) {
        if (++n > 300) break;
        h = Math.max(h, D.rows[y][x]);
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { rows: d?.rows, other: d?.other, at: 1 };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[2] = d.rows;
          d.rows[3] = d;
          d[0] = 5;
          d[1] = 6;
          d.length = 2;
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("rowitself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          other: [
            [1, 2],
            [3, 4],
          ],
          at: 2,
        },
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.rows[1][5000000] = 1;
          d.rows[1].length = 6;
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("slow" + " " + s + " " + effects);
  }
}
for (const line of log) console.log(line);
