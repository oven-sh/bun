// Counting loops and guessed callees. With an argument, they also get what no profile has seen.

const bytes = Buffer.from('ab "c\\"d" {e}\n'.repeat(30));
const loops = {
  count(b, i, end) {
    let n = 0;
    for (; i < end; i++) if (b[i] === 10) n++;
    return [n, i];
  },
  back(b, from, end) {
    let i = end;
    while (i > from && b[--i] !== 123);
    return i;
  },
  lexer(b, i, end) {
    const found = [];
    outer: while (i < end) {
      const c = b[i++];
      if (c === 123 || c === "{") found.push(i);
      else if (c === 34)
        for (; b[i] !== 34; i++) {
          if (i >= end) break outer;
          if (b[i] === 92) i += 1;
        }
    }
    return [found, i];
  },
  codes(s, i, end) {
    let last = "none";
    try {
      for (; i < end; last = i++) if (s.charCodeAt(i) > 125) break;
    } catch {
      return ["threw", i, last];
    }
    return [i, last];
  },
  copy(b, i, end) {
    const out = b instanceof Uint8Array ? new Uint8Array(8) : [];
    for (let at = end - end; i < end && at < 9;) out[at++] = b[i++];
    return [[...out], i];
  },
  *between(b, i, end) {
    while (i < end) {
      let j = i;
      while (j < end && b[j] !== 32) j++;
      yield j;
      i = ++j;
    }
  },
};
const show = x =>
  JSON.stringify(x, (_, v) => (typeof v === "object" ? v : typeof v + (Object.is(v, -0) ? "-0" : String(v))));
function attempt(f, ...args) {
  try {
    const result = f(...args);
    return show(result?.next ? [...result] : result);
  } catch (error) {
    return error.name;
  }
}

class Point {
  constructor(x) {
    this.x = x;
    this.target = new.target.name;
  }
}
const twice = x => 2 * x;
const adder = n => x => x + n;
const sites = [
  [f => f(3, 4, 5, 6, 7), () => twice],
  [f => f(3), adder],
  [f => f(0, -0), () => Object.is],
  [C => new C(3), () => Point],
  [o => o.size, () => new Map([[1, 2]])],
  [o => [o.x, o.y, "x" in o, "z" in o], n => ({ x: n, y: 1 })],
  [o => ["x" in o, o.x], n => ({ ["k" + (n % 5)]: n, x: 1 })],
  [o => [o.x, o.change(), o.x, o.y], n => ({ x: n, y: 1, change() {} })],
];

for (let n = 0; n < 300; n++) for (const [site, usual] of sites) site(usual(n));
for (const [name, f] of Object.entries(loops)) console.log(attempt(f, name === "codes" ? `${bytes}` : bytes, 0, 400));

if (process.argv[2]) {
  const failing = {
    0: 34,
    get 3() {
      throw new RangeError();
    },
    charCodeAt: n => failing[n],
  };
  const subjects = [
    bytes,
    `${bytes}`,
    "aé{あ",
    [34, , 10, 123.5],
    new Int8Array([-1, 10]),
    new Float64Array([NaN, 10]),
    failing,
    0,
    5e-324,
    null,
  ];
  const ranges = [
    [0, 20],
    [-0, 0],
    [-2, 5],
    [0.5, 6],
    ["1", 9],
    [1n, 4n],
    [undefined, 3],
    [null, 3],
    [2 ** 31 - 2, 2 ** 31 + 2],
    [2 ** 32 - 1, 2 ** 32 + 15],
    [-(2 ** 31) - 2, -(2 ** 31) + 1],
  ];
  for (const f of Object.values(loops))
    for (const b of subjects) console.log(ranges.map(range => attempt(f, b, ...range)).join(" "));

  const others = () => [
    ...[
      undefined,
      null,
      true,
      0,
      5e-324,
      2e-323,
      1.5,
      "x",
      1n,
      Symbol(),
      [],
      new Set([1, 2]),
      Object.create(Map.prototype),
    ],
    ...[
      twice,
      adder("a"),
      Math.max,
      Point,
      class Other extends Point {},
      twice.bind(0, 9),
      new Proxy(twice, {}),
      (...all) => all,
    ],
    ...[
      { __proto__: { x: 1, z: 2 } },
      new Proxy({}, { has: () => true }),
      {
        x: 1,
        y: 2,
        change() {
          delete this.x;
        },
      },
    ],
  ];
  for (const [site] of sites)
    console.log(
      others()
        .map(other => attempt(site, other))
        .join(" "),
    );
}
