// Rows that a for-of loop steps through and reads by index, where rows and lists change under it.
"use strict";
const out = [];
const show = v =>
  Object.is(v, -0) ? "-0" : typeof v + ":" + (typeof v === "object" && v ? JSON.stringify(v) : String(v));
const say = (name, make) => {
  let s;
  try {
    s = show(make());
  } catch (e) {
    s = e.constructor.name + ":" + e.message;
  }
  out.push(name + " " + s);
};
const P = t => JSON.parse(t);
const rows = {
  ints: () => P("[[1,2,3],[4,5,6],[7,8,9]]"),
  doubles: () => P("[[1.5,2.5,3],[0.1,-0.5,6]]"),
  mixed: () => P("[[1,2,3],[1.5,2,3],[4,5,6]]"),
  strings: () => P('[["a","b","c"],[1,2,3]]'),
  late: () => P('[[1,2,3],[4,5,6],["x",2,3],[7,8,9]]'),
  short: () => P("[[1,2,3],[4,5],[6],[]]"),
  nulls: () => P("[[1,2,3],null,[4,5,6]]"),
  objects: () => P('[[1,2,3],{"0":4,"1":5,"2":6},[7,8,9]]'),
  texts: () => P('[[1,2,3],"789",[4,5,6]]'),
  numbers: () => P("[[1,2,3],5,[4,5,6]]"),
  big: () => P("[[2147483647,2147483647,2147483647],[9007199254740991,9007199254740991,3],[1e308,1e308,10]]"),
  zeros: () => P("[[-0,0,-0],[0,-0,5]]"),
  nan: () => [
    [NaN, 1, 2],
    [1, NaN, 3],
    [Infinity, -Infinity, 1],
  ],
  holes: () => [
    [1, , 3],
    [, 2, 3],
    [4, 5, 6],
  ],
  undef: () => [
    [1, undefined, 3],
    [4, 5, 6],
  ],
  bigints: () => [
    [1, 2, 3],
    [1n, 2n, 3n],
  ],
  bools: () => P("[[true,false,true],[1,2,3]]"),
  typed: () => [new Uint8Array([1, 2, 3]), [4, 5, 6], new Float64Array([1.5, 2.5, 3])],
  empty: () => P("[]"),
  nested: () => P("[[[1],[2],[3]],[4,5,6]]"),
  heir: () => {
    class H extends Array {}
    return [H.from([1, 2, 3]), [4, 5, 6]];
  },
  frozen: () => [Object.freeze([1, 2, 3]), [4, 5, 6]],
  listHoles: () => [[1, 2, 3], , [4, 5, 6]],
  getter: () => {
    const r = [1, 2, 3];
    Object.defineProperty(r, 1, {
      get() {
        out.push("got");
        return 9;
      },
    });
    return [[1, 1, 1], r, [2, 2, 2]];
  },
  proxy: () => [
    [1, 2, 3],
    new Proxy([4, 5, 6], {
      get(t, k) {
        out.push("get " + String(k));
        return t[k];
      },
    }),
  ],
  iterable: () =>
    new Set([
      [1, 2, 3],
      [4, 5, 6],
    ]),
  map: () =>
    new Map([
      [1, 2],
      [3, 4],
    ]),
  generator: () =>
    (function* () {
      yield [1, 2, 3];
      yield [4, 5, 6];
    })(),
  text: () => "abc",
  notIterable: () => 5,
  object: () => P('{"a":1}'),
  nothing: () => null,
  own: () => {
    const l = P("[[1,2,3],[4,5,6]]");
    l[Symbol.iterator] = function* () {
      yield [10, 20, 30];
    };
    return l;
  },
};
function sum(l) {
  let t = 0;
  for (const r of l) {
    const a = r[0],
      b = r[1],
      c = r[2];
    t += a + b * c;
  }
  return t;
}
function two(l) {
  let t = 0;
  for (const r of l) t += r[0] * r[1];
  return t;
}
function text(l) {
  let t = "";
  for (const r of l) t += r[0] + "," + r[1] + ";";
  return t;
}
function least(l) {
  let m = Infinity;
  for (const r of l) if (r[0] < m) m = r[0] - r[1];
  return m;
}
function inner(l) {
  let t = 0;
  for (const r of l) for (let j = 0; j < r.length; j++) t += r[j] * 2;
  return t;
}
function stop(l) {
  let t = 0;
  for (const r of l) {
    if (r[0] > 3) break;
    t += r[1] - r[2];
  }
  return t;
}
function skip(l) {
  let t = 0;
  for (const r of l) {
    if (r[0] === 4) continue;
    t += r[1] * r[2];
  }
  return t;
}
function labels(l) {
  let t = 0;
  outer: for (const r of l)
    for (const q of l) {
      if (r[0] === q[1]) continue outer;
      t += r[0] * q[1] - r[2];
    }
  return t;
}
function early(l) {
  for (const r of l) if (r[0] * r[1] > 10) return r[2];
  return -1;
}
function known(l) {
  let n = 0,
    t = 0;
  for (const r of l) {
    n++;
    t += r[0] * n + r[1];
  }
  return t + "/" + n;
}
const counts = { sum, two, text, least, inner, stop, skip, labels, early, known };
for (let turn = 0; turn < 30; turn++) {
  const from = out.length;
  for (const k in rows) for (const c in counts) say(k + "." + c, () => counts[c](rows[k]()));
  if (turn !== 0 && turn !== 12 && turn !== 29) out.length = from;
}
const grow = l => {
  let t = 0,
    n = 0;
  for (const r of l) {
    t += r[0] * r[1];
    if (n++ < 5) l.push([n, n, n]);
  }
  return t;
};
const shrink = l => {
  let t = 0;
  for (const r of l) {
    t += r[0] * r[1];
    l.pop();
  }
  return t;
};
const shift = l => {
  let t = 0;
  for (const r of l) {
    t += r[0] * r[1];
    l.shift();
  }
  return t;
};
const swap = l => {
  let t = 0;
  for (const r of l) {
    t += r[0] * r[1];
    l[l.length - 1] = ["s", 2, 3];
  }
  return t;
};
const clear = l => {
  let t = 0;
  for (const r of l) {
    t += r[0] * r[1];
    l.length = 0;
  }
  return t;
};
const write = l => {
  let t = 0;
  for (const r of l) {
    r[0] = r[1] * 2;
    r[1] = t;
    t += r[0] * r[2];
  }
  return t + JSON.stringify(l);
};
const kind = l => {
  let t = 0;
  for (const r of l) {
    t += r[0] * r[1];
    r[0] = "now a text";
  }
  return t + JSON.stringify(l);
};
const next = l => {
  let t = 0,
    n = 0;
  for (const r of l) {
    t += r[0] * r[1];
    if (l[++n]) l[n][0] = 0.5;
  }
  return t + JSON.stringify(l);
};
const alias = l => {
  let t = 0;
  for (const r of l) {
    l[0][1] += 1;
    t += r[0] * r[1];
  }
  return t + JSON.stringify(l);
};
const called = l => {
  let t = 0;
  const f = r => {
    r.length = 1;
    return r[0];
  };
  for (const r of l) {
    t += r[0] * r[1] + f(r);
  }
  return t + JSON.stringify(l);
};
const changes = { grow, shrink, shift, swap, clear, write, kind, next, alias, called };
for (let turn = 0; turn < 30; turn++) {
  const from = out.length;
  for (const k of ["ints", "doubles", "mixed", "late", "short", "holes", "nulls", "frozen", "typed"])
    for (const c in changes) say(k + "." + c, () => changes[c](rows[k]()));
  if (turn !== 0 && turn !== 12 && turn !== 29) out.length = from;
}
const steady = P(JSON.stringify(Array.from({ length: 50 }, (_, i) => [i, i + 1, i * 2])));
for (let i = 0; i < 2000; i++) sum(steady);
say("steady", () => sum(steady));
steady[25] = ["z", 1, 2];
say("one text", () => sum(steady));
steady[25] = [0.5, 1.5, 2.5];
say("one double", () => sum(steady));
steady[49].length = 1;
say("last short", () => sum(steady));
steady.push(null);
say("last null", () => sum(steady));
console.log(out.join("\n"));
