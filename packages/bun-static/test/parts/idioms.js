// See src/parts/idioms.ts. With an argument, the sites get what the profile has not seen.

const seen = [];
const own = (o, key) => Object.assign(o, { [key]: () => ["own"].values() });
const texts = () => ["", "abc", "a1b22", "\u3042 1", "x".repeat(300) + 1];
const maps = () => [
  new Map(),
  new Map([
    [1, 2],
    ["a", [3]],
  ]),
];
const lists = () => [
  [],
  [1, 1, "a", 2],
  [NaN, NaN, -0, 0, , undefined, 1n, 1n],
  "ab,ab".split(","),
  [..."abcabcabcabcd"],
];
function others() {
  const [thinned, begun] = [new Map(lists()[4].entries()), new Set([1, 2]).values()];
  (thinned.delete(3), begun.next());
  return [
    ...[
      undefined,
      null,
      1,
      Symbol(),
      { toString: () => (/c/.test("c"), "7") },
      new String("1"),
      thinned,
      begun,
      new Set(),
      new Set([1, 2]),
    ],
    ...[
      own(new Map(), "values"),
      own(new Set([1]), Symbol.iterator),
      own([1], Symbol.iterator),
      own(new Set([1]).keys(), Symbol.iterator),
    ],
    ...[
      Object.freeze([1]),
      Object.setPrototypeOf(new Map([[1, 2]]), null),
      { replace: re => (seen.push(re.lastIndex++), re.source) },
    ],
    ...[texts, maps, lists].flatMap(f => f()),
  ];
}
const SITES = [
  [texts, s => /(\d)(z)?/.test(s)],
  [texts, s => /\p{Script=Hiragana}|(?<n>b)/v.test(s ? s : "b")],
  [texts, s => /e/.test(/\d/.test(s))],
  [texts, s => /b/?.test?.(s)],
  [
    texts,
    s => [
      ...(function* () {
        yield /b/.test((yield) ?? s);
      })(),
    ],
  ],
  [texts, s => s.replace(/\d/g, "<$&>")],
  [texts, s => s.replace(/b/y, "-")],
  [texts, s => s.replaceAll(/\d/g, "")],
  [texts, s => s.replaceAll(/\d/, "")],
  [maps, m => [0, ...m.values(), ...m.keys(), ...m.entries()]],
  [
    texts,
    s => [
      s.startsWith("a"),
      s.startsWith("abc"),
      s.startsWith("abc\0"),
      s.startsWith("a1b22"),
      s.startsWith("a1b23"),
      s.startsWith("xxxxxxxx"),
    ],
  ],
  [texts, s => [s.endsWith("1"), s.endsWith("bc"), s.endsWith("1b22"), s.endsWith("xxxxxx1"), s.endsWith("xxxxxxxx")]],
  [
    lists,
    list => [
      [0, ,].concat(list),
      [].concat(list, {}),
      [1].concat({ 0: list, length: 1, [Symbol.isConcatSpreadable]: true }),
      [].concat(new Proxy([list], {})),
    ],
  ],
  [
    maps,
    m => {
      const out = [];
      m.forEach(function (x, key, all) {
        if (this.push(x, key, all === m) < 90) (m.delete(key), (m.set ?? m.add).call(m, out.length, x));
      }, out);
      return out;
    },
  ],
  [texts, s => [s, "ab", "ab\0", "", "abcd", "abcda", "abc\xff", "\xe9", "a1b2", "b".slice(1), "a"].sort()],
  [
    texts,
    s =>
      [s, { s }, { s, 0: 1 }, { [Symbol.split]: s }, /a/, new Map(), Object.create(null, { s: {} })].map(o => [
        Object.getOwnPropertySymbols(Object(o)).length,
        Object(o) === o && typeof o !== "function" && Reflect.ownKeys(o),
      ]),
  ],
  [
    texts,
    s => {
      const o = Object.create({}),
        has = () => Symbol.split in o;
      return [
        has(),
        has(),
        (o.__proto__[Symbol.split] = undefined),
        has(),
        has(),
        delete o.__proto__[Symbol.split],
        has(),
      ];
    },
  ],
  [
    texts,
    s =>
      "0000-01-01T00 0001-01-01T00 1900-03-01T00 2000-02-28T00 2000-03-01T00 2023-08-31T00 2023-09-31T00 1969-12-31T23 2000-02-29T12 1900-02-29T12 2024-13-01T00 2024-00-10T00 2024-04-31T00 2024-04-00T00 2024-01-01T24 9999-12-31T23 2024-01-0:T00"
        .split(" ")
        .map(day => ["00:00.000Z", "59:59.999Z", "60:00.000Z", "00:60.000Z"].map(rest => Date.parse(day + ":" + rest))),
  ],
  [
    texts,
    s => {
      const sum = n => `a longer text ${n}` + [],
        first = sum(1);
      return [sum(2), first];
    },
  ],
  [
    maps,
    () => {
      const q = new Map();
      let sum = 0;
      for (let n = 0; n < 500; n++)
        if (n === 300) q.clear();
        else if (q.set(n, 1e3).size > 90)
          for (const [key] of q) {
            (q.delete(key), (sum = (3 * sum + key) | 0));
            if (key & 1) break;
          }
      return [sum, ...q.keys()];
    },
  ],
  [maps, m => Array.of(1, ...m.values())],
  [lists, list => [1, ...new Set(list), ...list]],
  [
    lists,
    list => {
      const out = [];
      for (const x of list) out.push(out.push(x));
      return out;
    },
  ],
  [lists, list => [list.push([1]), list.push(2), list.at(-2)]],
];
for (const [usual, f] of SITES)
  for (let round = 300; round--;)
    for (const x of round || !process.argv[2] ? usual() : others()) {
      let result;
      try {
        result = (/^/.test(""), f(x));
      } catch (error) {
        result = error.name;
      }
      if (!round) seen.push([result, RegExp.lastMatch, RegExp.$1]);
    }
console.log(JSON.stringify(seen, (_, x) => (typeof x === "object" ? x : Object.is(x, -0) ? "-0" : String(x))));
