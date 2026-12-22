// Loops that store one value into a list that they read by a name or a row, also where the list changes under them.
// STATISTIC: ElementFillLoopsHoisted >= 3
// STATISTIC: ArrayRowsHoisted >= 10
const said = [];
let digest = 0,
  cases = 0,
  calls = 0;
const tells = process.argv[2] === "all";
function keep(text) {
  cases++;
  if (tells) console.log(text.slice(0, 260));
  for (let i = 0; i < text.length; i++) digest = (digest * 31 + text.charCodeAt(i)) | 0;
  if (cases % 307 === 1) said.push(text.slice(0, 170));
}
function show(x, d = 0) {
  try {
    return typeof x === "number"
      ? Object.is(x, -0)
        ? "-0"
        : String(x)
      : typeof x === "string"
        ? JSON.stringify(x)
        : typeof x === "bigint"
          ? x + "n"
          : x === undefined
            ? "u"
            : x === null
              ? "n"
              : d > 1
                ? "..."
                : Array.isArray(x) || ArrayBuffer.isView(x)
                  ? "[" +
                    Array.from({ length: Math.min(x.length, 14) }, (_, i) =>
                      i in x ? show(x[i], d + 1) : "_",
                    ).join() +
                    "]" +
                    x.length +
                    Object.keys(x).filter(k => !(k >= 0))
                  : typeof x === "object"
                    ? "{" + Object.keys(x).slice(0, 4) + "}"
                    : typeof x;
  } catch (e) {
    return "!" + e.constructor.name;
  }
}
const got = (o, name, value) =>
  Object.defineProperty(o, name, {
    get() {
      calls++;
      return value;
    },
    set(v) {
      calls += 100;
      value = v;
    },
    enumerable: true,
    configurable: true,
  });
const counting = v => ({
  valueOf() {
    calls++;
    return v;
  },
});
const values = [
  () => 0,
  () => 7,
  () => -1,
  () => -0,
  () => 0.5,
  () => NaN,
  () => Infinity,
  () => 2147483647,
  () => 2147483648,
  () => 1e300,
  () => "t",
  () => "",
  () => undefined,
  () => null,
  () => true,
  () => 3n,
  () => Symbol.iterator,
  () => counting(2),
  () => [1],
  () => () => 1,
];
const lists = [
  () => [1, 2, 3, 4, 5, 6, 7, 8],
  () => [1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5],
  () => ["a", "b", "c", "d", "e", "f", "g", "h"],
  () => [1, , 3, , 5, , 7, ,],
  () => [, 1.5, , 2.5, , , , ,],
  () => new Array(8),
  () => [],
  () => new Array(8).fill(0),
  () => new Array(8).fill(0.5),
  () => Object.freeze([1, 2, 3, 4, 5, 6, 7, 8]),
  () => Object.seal([1.5, 2, 3, 4, 5, 6, 7, 8]),
  () => new Int8Array(8),
  () => new Uint8ClampedArray(8),
  () => new Float64Array(8),
  () => new Float32Array(8),
  () => got([1, 2, 3, 4, 5, 6, 7, 8], 3, 9),
  () => new (class extends Array {})(1, 2, 3, 4, 5, 6, 7, 8),
  () => ({ length: 8, 0: 1 }),
  () => "letters!",
  () =>
    new Proxy([1, 2, 3, 4, 5, 6, 7, 8], {
      set(t, k, v) {
        calls++;
        t[k] = v;
        return true;
      },
      get(t, k) {
        calls += 10;
        return t[k];
      },
    }),
  () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8];
    a.name = 1;
    return a;
  },
  () => [NaN, -0, Infinity, 4, 5, 6, 7, 8],
  () => [2147483647, -2147483648, 3, 4, 5, 6, 7, 8],
];
function listed(c, w) {
  const h = JSON.parse('{"z":1}');
  h.items = c;
  for (let i = 0; i < h.items.length; i++) h.items[i] = w;
  return c;
}
function inner(c, w) {
  const h = JSON.parse('{"z":{"y":1}}');
  h.z.items = c;
  for (let i = 0; i < h.z.items.length; i++) h.z.items[i] = w;
  return c;
}
function rowNamed(c, w) {
  const h = JSON.parse('{"z":1}');
  h.rows = [[1, 2], c, [0.5, 1.5]];
  for (let y = 0; y < h.rows.length; y++) for (let x = 0; x < h.rows[y].length; x++) h.rows[y][x] = w;
  return h.rows;
}
function rowOfKey(c, w) {
  const g = [[1, 2], c, [0.5, 1.5]],
    y = JSON.parse("1");
  for (let x = 0; x < g[y].length; x++) g[y][x] = w;
  return g;
}
function alternates(c, w) {
  const d = [1, 2, 3, 4, 5, 6, 7, 8],
    h = JSON.parse('{"z":1}');
  let n = 0;
  Object.defineProperty(h, "items", {
    get() {
      calls++;
      return n++ & 1 ? c : d;
    },
  });
  for (let i = 0; i < 8; i++) h.items[i] = w;
  return [c, d, n];
}
function shrinks(c, w) {
  const h = JSON.parse('{"z":1}');
  let n = 0;
  Object.defineProperty(h, "items", {
    get() {
      if (++n === 4 && Array.isArray(c)) c.length = 2;
      return c;
    },
  });
  for (let i = 0; i < 8; i++) h.items[i] = w;
  return [c, n];
}
function ownHolder(c, w) {
  if (!c || typeof c !== "object" || Object.isFrozen(c) || !Object.isExtensible(c)) return "no";
  c.list = c;
  for (let i = 0; i < 8; i++) c.list[i] = w;
  return c.length;
}
function selfRow(c, w) {
  const g = [c, c, 3];
  g[2] = g;
  for (let y = 0; y < g.length; y++)
    for (let x = 0; x < 4; x++) {
      if (typeof g[y] !== "object" || !g[y]) return "gone" + y + x;
      g[y][x] = w;
    }
  return show(g[0]) + show(c);
}
function selfRowBare(c, w) {
  const g = [c, c, c, 3];
  g[3] = g;
  let n = 0;
  try {
    for (let x = 0; x < 6; x++) {
      g[3][x] = w;
      n++;
    }
  } catch (e) {
    return e.constructor.name + n + show(c);
  }
  return n + show(c) + show(g[0]);
}
function holderAsValue(c, w) {
  const h = JSON.parse('{"z":1}');
  h.items = c;
  for (let i = 0; i < h.items.length; i++) h.items[i] = h;
  return c.length;
}
function setterOnIndex(c, w) {
  const h = JSON.parse('{"z":1}');
  h.items = [1, 2, 3, 4, 5, 6, 7, 8];
  Object.defineProperty(h.items, 3, {
    set(v) {
      calls++;
      h.items = c;
    },
    get() {
      return 1;
    },
    configurable: true,
  });
  for (let i = 0; i < 8; i++) h.items[i] = w;
  return [h.items, c];
}
function swappedByArgument(c, w, v) {
  const h = JSON.parse('{"z":1}'),
    t = [0.5, 1.5];
  h.rows = [c, t, c, t];
  for (let y = 0; y < 4; y++) {
    const u = y & 1 ? w : v;
    for (let x = 0; x < h.rows[y].length; x++) h.rows[y][x] = u;
  }
  return [c, t];
}
function missing(c, w, v) {
  const h = JSON.parse('{"z":1}');
  let n = 0;
  try {
    for (let i = 0; i < 3; i++) {
      h.items[i] = w;
      n++;
    }
  } catch (e) {
    return e.constructor.name + n;
  }
  return n;
}
function ofClass(c, w) {
  const o = new Holder(c);
  o.fill(w);
  return o.cells;
}
class Holder {
  constructor(cells) {
    this.cells = cells;
  }
  fill(w) {
    for (let i = 0; i < this.cells.length; i++) this.cells[i] = w;
  }
}
function twice(c, w, v) {
  const h = JSON.parse('{"z":1}');
  h.a = c;
  h.b = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 8; i++) {
    h.a[i] = w;
    h.b[i] = v;
  }
  return [h.b, c];
}
function sameTwice(c, w, v) {
  const h = JSON.parse('{"z":1}');
  h.a = c;
  h.b = c;
  for (let i = 0; i < 8; i++) {
    h.a[i] = w;
    h.b[i] = v;
  }
  return c;
}
function down(c, w) {
  const h = JSON.parse('{"z":1}');
  h.items = c;
  for (let i = h.items.length - 1; i >= 0; i--) h.items[i] = w;
  return c;
}
for (const f of [
  listed,
  inner,
  rowNamed,
  rowOfKey,
  alternates,
  shrinks,
  ownHolder,
  selfRow,
  selfRowBare,
  holderAsValue,
  setterOnIndex,
  swappedByArgument,
  missing,
  ofClass,
  twice,
  sameTwice,
  down,
])
  for (const c of lists)
    for (let k = 0; k < values.length; k++) {
      calls = 0;
      const l = c(),
        w = values[k](),
        v = values[(k * 7 + 3) % values.length]();
      let answer;
      try {
        answer = show(f(l, w, v));
      } catch (x) {
        answer = x && x.constructor ? x.constructor.name : typeof x;
      }
      keep(f.name + " " + answer + show(l) + calls);
      if (k % 5 === 0) {
        let again;
        try {
          again = show(f(l, values[(k + 5) % values.length](), w));
        } catch (x) {
          again = x.constructor.name;
        }
        keep(f.name + " again " + again);
      }
    }
console.log(cases, digest);
for (const x of said) console.log(x);
