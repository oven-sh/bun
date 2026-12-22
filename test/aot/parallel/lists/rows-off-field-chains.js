// Nests that read rows off a chain of two fields of an object that nobody knows: getters, proxies, prototypes, classes, missing names, fields replaced in the loop.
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
  '{"deep":{"rows":[[1,2,3,4,5,6],[2,3,4,5,6,7],[3,4,5,6,7,8],[4,5,6,7,8,9],[5,6,7,8,9,10]],"other":[[9,8,7,6,5,4],[1,1],[2,2,2],[3],[4,4,4,4]],"at":3,"below":{"rows":[[7,7,7],[8,8],[9]]}},"rows":[[1,1],[2,2]],"other":[[5],[6],[7]],"spare":{"rows":[[6,6,6,6],[7,7],[8,8,8],[1],[2]],"other":[[1]],"at":2},"at":3,"name":"t"}';
const parse = () => JSON.parse(text);
const self = { d: null };
function change(v) {
  effects += 100;
  if (v && typeof v === "object" && !Object.isFrozen(v)) v.deep = { rows: [[3, 3], [3, 3], [3, 3], [3]] };
}
function hook() {
  const d = self.d;
  if (d && d.deep) {
    effects += 7;
    try {
      d.deep = d.spare;
    } catch {}
  }
}
const tail = "ep",
  tail2 = "ws";
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = 3;
    for (let y = 0; y < D.deep.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.deep.rows[0].length; x++) {
        if (++n > 300) break;
        D.deep.rows[y][x] = 0.5;
        if (h > 20 && !done) {
          done = true;
          Object.defineProperty(D, "deep", {
            get() {
              effects++;
              return D.spare;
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
      const d = parse(),
        o = { ...d };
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
        o = d;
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
          const d = parse(),
            r = d.deep,
            o = d.spare;
          let n = 0;
          Object.defineProperty(d, "deep", {
            get() {
              effects++;
              return n++ % 3 ? r : o;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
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
          Object.freeze(d.deep);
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
      const d = parse(),
        o = { deep: d?.deep, spare: d?.spare };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("plain2" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < D.deep.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        h += D.deep.below.rows[y][x];
        h = (h * 31 + D.deep.rows[y][x]) | 0;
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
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
      const d = (() => {
          class Deep {
            constructor(v) {
              Object.assign(this, v);
            }
            get extra() {
              return 1;
            }
          }
          const d = parse();
          d.deep = new Deep(d.deep);
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("class" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          deep: {
            rows: [
              [1, 2.5],
              [3, 4],
            ],
            other: [[4], [5]],
            at: 1,
          },
          rows: 1,
          other: 2,
        },
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literals" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: ["abc", ["d", "e"]], other: [["f"]], at: 1 } },
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("texts" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.at; x++) {
        if (++n > 300) break;
        t += D.deep.rows[y + 1][x];
        h += D.deep.rows[y + 1][x];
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
      const d = (() => {
          const d = parse(),
            r = d.deep,
            o = d.spare;
          let n = 0;
          Object.defineProperty(d, "deep", {
            get() {
              effects++;
              return n++ % 3 ? r : o;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = d;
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
          const d = parse(),
            r = d.deep;
          delete d.deep;
          Object.setPrototypeOf(d, {
            get deep() {
              effects++;
              return r;
            },
          });
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("above" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        if (x === 0) {
          done = true;
          D.deep.rows[y] = [5, 5, 5];
        }
        if (D.deep.rows[y][x] === 4) h++;
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = "abc",
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("primitive" + " " + s + " " + effects);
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
      const d = (() => {
          const d = parse();
          d.deep = d;
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("self" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          deep: {
            rows: [
              [1, 2.5],
              [3, 4],
            ],
            other: [[4], [5]],
            at: 1,
          },
          rows: 1,
          other: 2,
        },
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literals" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.assign(new Map(), d.deep);
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("map" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = D.deep.rows[0].length;
    for (let y = 1; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (++n > 300) break;
        h += D.deep.rows[y]?.[x];
        if (x === 0) {
          done = true;
          D.deep["ro" + tail2] = D.deep.other;
        }
        h += other.deep.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { deep: d?.deep, spare: d?.spare };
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
      const d = { ...parse() },
        o = { ...d };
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
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
          return d;
        })(),
        o = { ...d };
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
          const d = parse();
          d.deep = Object.assign(new Map(), d.deep);
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("map" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.create(d.deep);
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerinherited" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.deep.at; y++) {
        for (let x = 0; x < 4; x++) {
          if (++n > 300) break;
          if (D.deep.rows[y][x] > 2) h += D.deep.rows[y][x];
          if (y === 2 && x === 1) {
            done = true;
            Object.defineProperty(D, "deep", {
              get() {
                effects++;
                return D.spare;
              },
              configurable: true,
            });
          }
        }
      }
    return show([h, t.slice(-12), n, D]);
  };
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
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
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
            r = d.deep;
          Object.defineProperty(d, "deep", {
            get() {
              effects++;
              return r;
            },
            set(v) {
              effects += 50;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("getter" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = null,
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("nothing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            l = [1, 2];
          Object.assign(l, d.deep);
          d.deep = l;
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("list" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < D.deep.at; x++) {
        if (++n > 300) break;
        h += D.deep.below.rows[y][x] - D.deep.rows[y][x + 1];
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { deep: d?.deep, spare: d?.spare };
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
          d.deep = Object.create(d.deep);
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerinherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.assign(new Map(), d.deep);
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("map" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: 5 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("number" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { other: [[1]] } },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedrows" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        if (x === 1) {
          done = true;
          D.deep = D.spare;
        }
        t += D.deep.rows[y][x];
        D.deep.rows[y][x] = y * 2;
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = d;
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
        o = { ...d };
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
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
      const d = {
          deep: {
            rows: [
              [1, 2.5],
              [3, 4],
            ],
            other: [[4], [5]],
            at: 1,
          },
          rows: 1,
          other: 2,
        },
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literals" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.create(d.deep);
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerinherited" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.deep.rows.length; y++) {
        for (let x = 0; x < D.deep.rows[0].length; x++) {
          if (++n > 300) break;
          t += other.deep.rows[y][x];
          if (D.deep.rows[0][x] === 3) h++;
          if (n === 9) {
            done = true;
            D["de" + tail] = D.spare;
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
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
      const d = parse(),
        o = { ...d };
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
      const d = null,
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("nothing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: 5 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("number" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.assign(() => 1, d.deep);
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("function" + " " + s + " " + effects);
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
      const height = this.d.deep.rows.length,
        width = this.d.deep.rows[0].length;
      for (let k = 0; k < 3; k++)
        for (let y = 0; y < this.d.deep.rows.length; y++) {
          for (let x = 0; x < width; x++) {
            if (++n > 300) break;
            h += this.d.deep.rows[y][x];
            if (y === 1 && x === 2) {
              done = true;
              this.d = { deep: { rows: [[2, 2], [2], [2, 2, 2]] } };
            }
            h += this.d.deep.below.rows[y][x];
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
          class Deep {
            get rows() {
              effects++;
              return this.held;
            }
          }
          const d = parse(),
            m = new Deep();
          m.held = d.deep.rows;
          m.other = d.deep.other;
          m.at = 2;
          d.deep = m;
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("method" + " " + s + " " + effects);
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
      const d = {
          deep: {
            rows: [
              [1, 2.5],
              [3, 4],
            ],
            other: [[4], [5]],
            at: 1,
          },
          rows: 1,
          other: 2,
        },
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literals" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: [new Float64Array([1, 2, 3]), [4, 5]], other: [[1]], at: 1 } },
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.assign(() => 1, d.deep);
          return d;
        })(),
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("function" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 1; y < D.deep.at; y++) {
        for (let x = 0; x < D.deep.rows[y].length; x++) {
          if (++n > 300) break;
          h = Math.max(h, D.deep.rows[y]?.[x]);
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
          d.deep = d;
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("self" + " " + s + " " + effects);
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
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: [new Float64Array([1, 2, 3]), [4, 5]], other: [[1]], at: 1 } },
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
      const d = (() => {
          const d = parse();
          d.deep = new Proxy(d.deep, {
            get(t, k, r) {
              effects += 3;
              return Reflect.get(t, k, r);
            },
          });
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerproxy" + " " + s + " " + effects);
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
      for (let y = 0; y < this.d.deep.rows.length; y++) {
        for (let x = 0; x < this.d.deep.rows[y].length; x++) {
          if (++n > 300) break;
          t += this.d.spare.rows[y][x];
          h += this.d.deep?.rows[y][x];
        }
      }
      return show([h, t.slice(-12), n, this.d]);
    }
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = parse();
      s = new C(d).go(o);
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
            r = d.deep.rows;
          Object.defineProperty(d.deep, "rows", {
            get() {
              effects++;
              return r;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innergetter" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = null,
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("nothing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = 3;
    for (let y = 0; y < D.deep.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.deep.at; x++) {
        if (++n > 300) break;
        if (y === 2 && x === 1) {
          done = true;
          self.d = D;
          hook();
        }
        h += D.deep.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: ["abc", ["d", "e"]], other: [["f"]], at: 1 } },
        o = parse();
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { ...d };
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
      const d = (() => {
          const d = parse(),
            l = [1, 2];
          Object.assign(l, d.deep);
          d.deep = l;
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("list" + " " + s + " " + effects);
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
    log.push("nothing" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = D.deep.rows[0].length;
    for (let y = 0; y < D.deep.rows.length; y++) {
      effects++;
      for (let x = 0; x < width; x++) {
        if (++n > 300) break;
        t += D.deep.rows[y][x];
        if (y === 2 && x === 1) {
          done = true;
          Object.assign(D, { deep: D.spare });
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
          d.deep = d;
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("self" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            l = [1, 2];
          Object.assign(l, d.deep);
          d.deep = l;
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("list" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: "text", rows: 1 },
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("text" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.spare = d.deep;
          return d;
        })(),
        o = parse();
      s = go(d, o);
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
    const height = D.deep.rows.length,
      width = D.deep.rows[0].length;
    for (let k = 0; k < 3; k++)
      for (let y = 1; y < height; y++) {
        for (let x = 0; x < D.deep.rows[y].length; x++) {
          if (++n > 300) break;
          if (x === 2) {
            done = true;
            D.deep = { rows: [[2, 2], [2], [2, 2, 2]], other: [[1]] };
          }
          t += D.spare.rows[y][x];
        }
      }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { deep: d?.deep, spare: d?.spare };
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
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
          const d = parse(),
            l = [1, 2];
          Object.assign(l, d.deep);
          d.deep = l;
          return d;
        })(),
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("list" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.assign(() => 1, d.deep);
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("function" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: ["abc", ["d", "e"]], other: [["f"]], at: 1 } },
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("texts" + " " + s + " " + effects);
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
      for (let y = 0; y < this.d.deep.rows.length; y++) {
        effects++;
        for (let x = 0; x < this.d.deep.rows[y].length; x++) {
          if (++n > 300) break;
          {
            const r = this.d.deep.rows[y];
            h += r[x];
          }
          if (h > 20 && !done) {
            done = true;
            delete this.d.deep.rows;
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
          d.deep = Object.assign(() => 1, d.deep);
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("function" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.create(d.deep);
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerinherited" + " " + s + " " + effects);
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
        o = { deep: d?.deep, spare: d?.spare };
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
          d.deep = Object.assign(new Map(), d.deep);
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("map" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        h += D.deep.rows[y][x];
        if (x === 0 && y === 3) {
          done = true;
          D.deep = D.spare;
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: 5 },
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("number" + " " + s + " " + effects);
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
      const d = Object.create(parse()),
        o = d;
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
      const d = Object.create(parse()),
        o = parse();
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
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        if (y === 1 && x === 2) {
          done = true;
          D.deep = D.spare;
        }
        if (D.deep.rows[y + 1][x] > 2) h += D.deep.other[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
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
          class Deep {
            get rows() {
              effects++;
              return this.held;
            }
          }
          const d = parse(),
            m = new Deep();
          m.held = d.deep.rows;
          m.other = d.deep.other;
          m.at = 2;
          d.deep = m;
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("method" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.deep);
          return Object.freeze(d);
        })(),
        o = { ...d };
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
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = { ...d };
      s = go(d, o);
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
    for (let y = 0; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        if (other.deep.rows[y][x] > 2) h += D.deep.rows[D.deep.at][x];
        h += D.deep.below.rows[y][x];
        if (y === 1 && x === 2) {
          done = true;
          D.deep.rows[y] = undefined;
        }
      }
    }
    return show([h, t.slice(-12), n, D]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: [new Float64Array([1, 2, 3]), [4, 5]], other: [[1]], at: 1 } },
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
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
      const d = null,
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("nothing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: [new Float64Array([1, 2, 3]), [4, 5]], other: [[1]], at: 1 } },
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = d;
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("self" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 1; y < 5; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        {
          const r = D.deep.rows[y];
          h += r[x];
        }
        h += D.deep.below.rows[y][x] - D.deep.rows[y][x];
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
      const d = null,
        o = { deep: d?.deep, spare: d?.spare };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("nothing" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          class Deep {
            get rows() {
              effects++;
              return this.held;
            }
          }
          const d = parse(),
            m = new Deep();
          m.held = d.deep.rows;
          m.other = d.deep.other;
          m.at = 2;
          d.deep = m;
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("method" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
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
      const d = { deep: { rows: ["abc", ["d", "e"]], other: [["f"]], at: 1 } },
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("texts" + " " + s + " " + effects);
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
      const height = this.d.deep.rows.length,
        width = 3;
      for (let k = 0; k < 3; k++)
        for (let y = 0; y < this.d.deep.rows.length; y++) {
          for (let x = 0; x < this.d.deep.rows[y].length; x++) {
            if (++n > 300) break;
            h += this.d.deep.rows[y][x];
            if (x === 0 && y === 3) {
              done = true;
              this.d.deep.rows = this.d.deep.other;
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
        o = d;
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
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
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
          d.deep = Object.assign(() => 1, d.deep);
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("function" + " " + s + " " + effects);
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
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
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
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.deep.rows.length; y++) {
        effects++;
        for (let x = 0; x < D.deep.rows[y].length; x++) {
          if (++n > 300) break;
          h += D.deep.rows[y][x] - D.deep.rows[y][x];
          if (x === 0 && y === 3) {
            done = true;
            D.deep.rows = D.deep.other;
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
      const d = { deep: 5 },
        o = { deep: d?.deep, spare: d?.spare };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("number" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.deep,
            o = d.spare;
          let n = 0;
          Object.defineProperty(d, "deep", {
            get() {
              effects++;
              return n++ % 3 ? r : o;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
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
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = d;
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {},
        o = parse();
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("missing" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = D.deep.rows[0].length;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.deep.at; y++) {
        effects++;
        for (let x = 0; x < width; x++) {
          if (++n > 300) break;
          if (x === 2) {
            done = true;
            Object.assign(D, { deep: D.spare });
          }
          h += D.deep.rows[0][x];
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
      const d = "abc",
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("primitive" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: null },
        o = { ...d };
      s = go(d, o);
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
          Object.freeze(d.deep);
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
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.deep.rows[0].length; x++) {
        if (++n > 300) break;
        h = Math.max(h, D.deep.rows[y][x]);
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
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
      const d = { deep: "text", rows: 1 },
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("text" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {
          deep: {
            rows: [
              [1, 2.5],
              [3, 4],
            ],
            other: [[4], [5]],
            at: 1,
          },
          rows: 1,
          other: 2,
        },
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literals" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {},
        o = { deep: d?.deep, spare: d?.spare };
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
      const d = { deep: null },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("null" + " " + s + " " + effects);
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
        for (let y = 0; y < this.d.deep.rows.length; y++) {
          effects++;
          for (let x = 0; x < 4; x++) {
            if (++n > 300) break;
            if (y === 2 && x === 1) {
              done = true;
              Object.defineProperty(this.d, "deep", {
                get() {
                  effects++;
                  return this.d.spare;
                },
                configurable: true,
              });
            }
            h += other.deep.rows[y][x] - this.d.deep?.rows[y][x];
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
        o = parse();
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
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
          class Deep {
            constructor(v) {
              Object.assign(this, v);
            }
            get extra() {
              return 1;
            }
          }
          const d = parse();
          d.deep = new Deep(d.deep);
          return d;
        })(),
        o = parse();
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("class" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: null },
        o = d;
      s = new C(d).go(o);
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
          d.spare = d.deep;
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shared" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.deep.rows.length; y++) {
        for (let x = 0; x < D.deep.at; x++) {
          if (++n > 300) break;
          h += D.spare.rows[y][x];
          if (D.deep.rows[y][x] === 3) h++;
          if (n === 9) {
            done = true;
            D.deep.rows.length = y;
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
          Object.freeze(d.deep);
          return Object.freeze(d);
        })(),
        o = { deep: d?.deep, spare: d?.spare };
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
      const d = (() => {
          const d = parse(),
            l = [1, 2];
          Object.assign(l, d.deep);
          d.deep = l;
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("list" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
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
          const d = parse();
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = 3;
    for (let y = 0; y < D.deep.at; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        h += D.deep.rows[0][x];
        if (D.deep.rows[y][x] > 2) h += D.deep.rows[0][x];
        if (h > 20 && !done) {
          done = true;
          delete D.deep.rows;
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
      const d = "abc",
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("primitive" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = parse();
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
      const d = (() => {
          const d = parse();
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: 5 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("number" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        {
          const r = D.deep.rows[y];
          h += r[x];
        }
        if (n === 9) {
          done = true;
          delete D.deep.rows;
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
      const d = { deep: { other: [[1]] } },
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.deep);
          return Object.freeze(d);
        })(),
        o = { ...d };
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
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
      const d = { deep: { other: [[1]] } },
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedrows" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        if (n === 9) {
          done = true;
          D.deep.rows = D.deep.other;
        }
        D.deep.rows[y][x] += 1;
        if (D.deep.rows[y][x] > 2) h += D.deep.rows[0][x];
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
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: [new Float64Array([1, 2, 3]), [4, 5]], other: [[1]], at: 1 } },
        o = parse();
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
      const d = { deep: { rows: ["abc", ["d", "e"]], other: [["f"]], at: 1 } },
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
      const d = (() => {
          const d = parse();
          d.spare = d.deep;
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("shared" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        D.deep.rows[y][x] = y * 2;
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
          class Deep {
            constructor(v) {
              Object.assign(this, v);
            }
            get extra() {
              return 1;
            }
          }
          const d = parse();
          d.deep = new Deep(d.deep);
          return d;
        })(),
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("class" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse(),
            r = d.deep;
          delete d.deep;
          Object.setPrototypeOf(d, {
            get deep() {
              effects++;
              return r;
            },
          });
          return d;
        })(),
        o = { ...d };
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
      const d = {},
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
      const d = (() => {
          class Deep {
            get rows() {
              effects++;
              return this.held;
            }
          }
          const d = parse(),
            m = new Deep();
          m.held = d.deep.rows;
          m.other = d.deep.other;
          m.at = 2;
          d.deep = m;
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("method" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = 3;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < D.deep.rows[y].length; x++) {
          if (++n > 300) break;
          if (x === 0 && y === 3) {
            done = true;
            self.d = D;
            hook();
          }
          if (D.rows[y][x] === 2) h++;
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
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
          const d = parse();
          d.deep = Object.create(d.deep);
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerinherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          d.deep = Object.assign(new Map(), d.deep);
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("map" + " " + s + " " + effects);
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
      const d = { deep: "text", rows: 1 },
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("text" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.deep.rows.length; y++) {
        for (let x = 0; x < D.deep.rows[0].length; x++) {
          if (++n > 300) break;
          D.deep.rows[y][x] = 0.5;
        }
      }
    return show([h, t.slice(-12), n, D]);
  };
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
          const d = parse(),
            r = d.deep.rows;
          Object.defineProperty(d.deep, "rows", {
            get() {
              effects++;
              return r;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innergetter" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          Object.freeze(d.deep);
          return Object.freeze(d);
        })(),
        o = { deep: d?.deep, spare: d?.spare };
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
          d.deep = Object.assign(() => 1, d.deep);
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("function" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        h += D.deep.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { other: [[1]] } },
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedrows" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { ...parse() },
        o = { deep: d?.deep, spare: d?.spare };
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
      const d = (() => {
          const d = parse(),
            r = d.deep;
          delete d.deep;
          Object.setPrototypeOf(d, {
            get deep() {
              effects++;
              return r;
            },
          });
          return d;
        })(),
        o = { ...d };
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
      const d = { deep: { other: [[1]] } },
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("undefinedrows" + " " + s + " " + effects);
  }
}
{
  let D, other;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      effects++;
      for (let x = 0; x < 4; x++) {
        if (++n > 300) break;
        D.deep.rows[y][x]++;
        h = Math.max(h, D.rows[y][x]);
        if (y === 1 && x === 2) {
          done = true;
          D.deep.rows.length = y;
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
      const d = { deep: null },
        o = { ...d };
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
          const d = parse(),
            r = d.deep.rows;
          Object.defineProperty(d.deep, "rows", {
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
    log.push("innergetter" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = parse(),
        o = { deep: d?.deep, spare: d?.spare };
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
          class Deep {
            get rows() {
              effects++;
              return this.held;
            }
          }
          const d = parse(),
            m = new Deep();
          m.held = d.deep.rows;
          m.other = d.deep.other;
          m.at = 2;
          d.deep = m;
          return d;
        })(),
        o = { ...d };
      s = ((D = d), (other = o), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("method" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < 3; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        if (y === 2 && x === 1) {
          done = true;
          other.deep = other.spare;
        }
        t += D.deep.rows[y][x];
      }
    }
    return show([h, t.slice(-12), n, D]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: 5 },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("number" + " " + s + " " + effects);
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
      const d = { deep: { rows: ["abc", ["d", "e"]], other: [["f"]], at: 1 } },
        o = parse();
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
      const d = Object.create(parse()),
        o = d;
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
      const d = (() => {
          const d = parse();
          d.deep = new Proxy(d.deep, {
            get(t, k, r) {
              effects += 3;
              return Reflect.get(t, k, r);
            },
          });
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerproxy" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    const height = D.deep.rows.length,
      width = 3;
    for (let k = 0; k < 3; k++)
      for (let y = 0; y < D.deep.rows.length; y++) {
        effects++;
        for (let x = 0; x < D.deep.rows[y].length; x++) {
          if (++n > 300) break;
          if (y === 2 && x === 1) {
            done = true;
            D.deep.rows[y] = undefined;
          }
          if (D.deep.rows[y][x] > 2) h += D.deep.other[y][x];
        }
      }
    return show([h, t.slice(-12), n, D]);
  };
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
          d.deep = Object.create(d.deep);
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innerinherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = { deep: { rows: ["abc", ["d", "e"]], other: [["f"]], at: 1 } },
        o = parse();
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
      const d = (() => {
          const d = parse(),
            r = d.deep.rows;
          Object.defineProperty(d.deep, "rows", {
            get() {
              effects++;
              return r;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innergetter" + " " + s + " " + effects);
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
        effects++;
        for (let x = 0; x < this.d.deep.rows[y].length; x++) {
          if (++n > 300) break;
          h += this.d.deep.rows[this.d.deep.at][x];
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
          Object.freeze(d.deep);
          return Object.freeze(d);
        })(),
        o = d;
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
          const d = parse();
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = {},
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
          class Deep {
            constructor(v) {
              Object.assign(this, v);
            }
            get extra() {
              return 1;
            }
          }
          const d = parse();
          d.deep = new Deep(d.deep);
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("class" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = "abc",
        o = d;
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("primitive" + " " + s + " " + effects);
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
        for (let y = 0; y < this.d.deep.rows.length; y++) {
          effects++;
          for (let x = 0; x < this.d.deep.rows[y].length; x++) {
            if (++n > 300) break;
            if (y === 1 && x === 2) {
              done = true;
              this.d.deep.rows.length = y;
            }
            h = (h * 31 + this.d.deep?.rows[y][x]) | 0;
            this.d.deep.rows[y][x]++;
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
          return d;
        })(),
        o = { ...d };
      s = new C(d).go(o);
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
            r = d.deep.rows;
          Object.defineProperty(d.deep, "rows", {
            get() {
              effects++;
              return r;
            },
            enumerable: true,
            configurable: true,
          });
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("innergetter" + " " + s + " " + effects);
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
      const d = parse(),
        o = { deep: d?.deep, spare: d?.spare };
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
          const d = parse();
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
          return d;
        })(),
        o = { deep: d?.deep, spare: d?.spare };
      s = new C(d).go(o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
}
{
  function go(D, other) {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.rows.length; y++) {
      effects++;
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        h += D.deep.rows[y][x] - D.deep.rows[y][x];
        if (y === 1 && x === 2) {
          done = true;
          D.deep = D.spare;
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
          d.deep = { rows: [[1, 2], [3]], other: [[4], [5]], at: 1 };
          return d;
        })(),
        o = parse();
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literal" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = Object.create(parse()),
        o = { deep: d?.deep, spare: d?.spare };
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
      const d = new Proxy(parse(), {
          get(t, k, r) {
            effects += 10;
            return Reflect.get(t, k, r);
          },
        }),
        o = { ...d };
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
      const d = {
          deep: {
            rows: [
              [1, 2.5],
              [3, 4],
            ],
            other: [[4], [5]],
            at: 1,
          },
          rows: 1,
          other: 2,
        },
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("literals" + " " + s + " " + effects);
  }
}
{
  const go = (D, other) => {
    let h = 0,
      t = "",
      n = 0,
      done = false;
    for (let y = 0; y < D.deep.at; y++) {
      for (let x = 0; x < D.deep.rows[y].length; x++) {
        if (++n > 300) break;
        if (D.deep.rows[y][x] === 4) h++;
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
          for (const r of d.deep.rows) for (let i = 0; i < r.length; i++) r[i] += 0.5;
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
      const d = "abc",
        o = { ...d };
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("primitive" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const d = (() => {
          const d = parse();
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
          return d;
        })(),
        o = d;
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
          const d = parse();
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
          return d;
        })(),
        o = { ...d };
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
          const d = parse();
          delete d.deep.rows[1][2];
          delete d.deep.rows[3];
          return d;
        })(),
        o = d;
      s = go(d, o);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 70);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
}
for (const line of log) console.log(line);
