// Functions that replace matches, with groups, names, offsets, nested and re-entrant matches; callbacks of the engine with one to six arguments; small Sets and Maps built, searched and changed.
const texts = [
  "a1b2c3",
  "",
  "x",
  "2024-05-06 and 1999-12-31",
  "\u{1F600}a\u{1F601}1",
  "ééé111",
  "aaa",
  "key=value&x=1&y=",
  "no digits",
  "İı" + "7",
];
const show = v =>
  v === undefined ? "undefined" : typeof v === "string" ? JSON.stringify(v) : Object.is(v, -0) ? "-0" : String(v);
function list(re, f) {
  let s = "";
  for (const t of texts)
    s += show(t.replace(re, f)) + " " + re.lastIndex + " " + show(RegExp.lastMatch) + show(RegExp.$1) + "; ";
  return s;
}
console.log(list(/\d/g, d => d * 2));
console.log(list(/\d/, d => d * 2));
console.log(list(/(\d)(-)?/g, (m, a, b, at, whole) => [m, a, b, at, whole.length].join("|")));
console.log(list(/(\d+)-(\d+)-(\d+)/g, (m, a, b, c) => c + "/" + b + "/" + a));
console.log(list(/(?:)/g, (m, at) => at));
console.log(list(/./gu, (m, at) => m + at));
console.log(list(/\u{1F600}|1/gu, (m, at) => "<" + at + ">"));
console.log(
  list(/a|(1)/g, function () {
    return arguments.length + show(RegExp.lastMatch) + show(RegExp.$1);
  }),
);
console.log(list(/[a-z]+=/g, m => m.replace(/[a-z]/g, c => c.toUpperCase())));
const same = /\w/g;
console.log(list(same, (m, at) => (at > 2 ? m : "[" + "pq".replace(same, x => x + at) + "]")));
console.log(list(/\d/y, d => d + "!"));
console.log(list(/^./gm, m => m.toUpperCase()));
console.log(list(/(?<year>\d{4})-(?<month>\d\d)/g, (...a) => JSON.stringify(a)));
for (const f of [
  () => {
    throw new Error("thrown");
  },
  () => Symbol("s"),
  () => ({
    toString() {
      return "object";
    },
  }),
  () => undefined,
  () => 1.5,
  () => -0,
]) {
  try {
    console.log(show("a1b2".replace(/\d/g, f)));
  } catch (error) {
    console.log(error.name, RegExp.lastMatch);
  }
}
function turns(n) {
  let s = 0;
  for (let k = 0; k < n; k++) {
    s +=
      "a1b2c3".replace(/\d/g, d => d * k).length + "x-y".replace(/(x)-(y)/, (m, a, b, at, t) => b + a + at + t).length;
  }
  return s;
}
console.log(turns(3), turns(500));
console.log(
  JSON.stringify(
    {
      a: {
        toJSON(key) {
          return key + "!";
        },
      },
      b: [
        {
          toJSON(key) {
            return key;
          },
        },
      ],
    },
    (k, v) => (typeof v === "string" ? v + k : v),
  ),
  JSON.parse('[1,{"a":[2,3]}]', function (k, v) {
    return typeof v === "number" ? v + k.length : v;
  }),
);
console.log(
  [5, 1, 4].sort((a, b) => a - b).join(),
  Array.from({ length: 3 }, (v, i) => [v, i].join()),
  new Map([
    [1, 2],
    [3, 4],
  ]).forEach((v, k, m) => console.log(v, k, m.size)),
  [1, 2].reduceRight((a, b, i, l) => a + b + i + l.length),
  Reflect.apply((a, b, c, d, e, f) => [a, b, c, d, e, f].join(), null, [1, 2, 3, 4, 5, 6]),
  new Float64Array([3, 1, 2]).sort((a, b) => b - a).join(),
);
function small(n) {
  let s = "";
  for (let k = 0; k < n; k++) {
    const a = new Set([1, 2, 3]),
      b = new Set([k, 1.5, "x", k + 1, k]),
      c = new Map([
        [k, 1],
        ["k", 2],
        [k + 0.5, 3],
      ]),
      d = new Set(["p", "q", "p", "r" + (k % 3)]);
    b.add(2).add(k).add(-0).add(NaN).add(NaN);
    a.delete(2);
    a.add(9).add(2);
    for (let i = 0; i < k % 7; i++) {
      a.add(i * 10);
      c.set("k" + i, i);
      d.add(i);
    }
    c.delete("k");
    c.set("k", 5);
    s =
      [
        a.has(1),
        a.has(2),
        a.has(3),
        a.has(4),
        a.size,
        [...a].join(),
        b.size,
        [...b].map(show).join(),
        b.has(0),
        b.has(NaN),
        c.get(k),
        c.get(k + 0.5),
        c.get("k"),
        c.size,
        [...c.keys()].join(),
        d.size,
        [...d].join(),
        d.has("r" + (k % 3)),
      ].join(" ") +
      "\n" +
      s.slice(0, 500);
  }
  return s;
}
console.log(small(9));
console.log(small(300).length);
function full(n) {
  const s = new Set(),
    m = new Map();
  let out = "";
  for (let i = 0; i < n; i++) {
    s.add((i * 7) % 13);
    m.set(((i * 5) % 11) + 0.25, i);
    out += s.size + ":" + m.size + (s.has(i) ? "y" : "n") + (m.get(i + 0.25) ?? "-") + " ";
  }
  s.forEach(x => {
    if (x % 3 === 0) s.delete(x);
  });
  for (let i = 0; i < 5; i++) s.add(i + 100);
  return out + [...s].join() + [...m].join(";");
}
for (const n of [1, 3, 4, 7, 8, 9, 12, 30]) console.log(full(n));
