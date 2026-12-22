// Sets and the keys of maps, spread into lists of every kind.
const all = process.argv[2] === "all";
let lines = 0,
  hash = 0;
function say(line) {
  lines++;
  for (let i = 0; i < line.length; i++) hash = (hash * 31 + line.charCodeAt(i)) | 0;
  if (all) console.log(line.slice(0, 240));
  else if (lines % 23 === 0) console.log(lines, hash);
}
function show(x) {
  return Object.is(x, -0)
    ? "-0"
    : typeof x === "bigint"
      ? x + "n"
      : typeof x === "symbol"
        ? "symbol"
        : Array.isArray(x)
          ? "[" + Array.from({ length: x.length }, (_, i) => (i in x ? show(x[i]) : "hole")).join() + "]"
          : typeof x === "object" && x
            ? "{" + Object.keys(x).join() + "}"
            : String(x);
}
const keyLists = {
  none: [],
  one: [7],
  ints: [3, 1, 2, 0, -5, 2147483647, -2147483648],
  smalls: Array.from({ length: 20 }, (_, i) => i * 7),
  many: Array.from({ length: 300 }, (_, i) => i * 3),
  huge: Array.from({ length: 5000 }, (_, i) => (i * 37) % 9000),
  doubles: [0.5, 1.5, NaN, Infinity, 1e300],
  bigInts: [2147483648, 4294967295, 2 ** 53],
  mixed: [1, "a", null, undefined, true, 2.5, "a", NaN],
  zeros: [0, -0, 1],
  texts: ["a", "b", "a long string of many letters", "", "日本"],
  objects: [{ a: 1 }, { b: 2 }, [1], () => 1],
  symbols: [Symbol.iterator, Symbol("x")],
  bigs: [1n, 2n, 1n],
  intsThenText: [1, 2, 3, "x"],
  intsThenDouble: [1, 2, 3, 0.25],
  textThenInt: ["x", 1],
  undef: [undefined],
  nul: [null],
  bools: [true, false],
  negative: [-1, -2, -3],
  holes: [1, , 3],
  chars: [..."hello world"],
  longInts: Array.from({ length: 256 }, (_, i) => i),
  mostly: Array.from({ length: 100 }, (_, i) => (i % 10 === 9 ? "s" + i : i)),
};
const changes = {
  kept: s => s,
  deletedFirst: s => {
    for (const k of s.keys()) {
      s.delete(k);
      break;
    }
    return s;
  },
  deletedSome: s => {
    let i = 0;
    for (const k of [...s.keys()]) if (i++ % 3 === 1) s.delete(k);
    return s;
  },
  deletedAll: s => {
    for (const k of [...s.keys()]) s.delete(k);
    return s;
  },
  cleared: s => {
    s.clear();
    return s;
  },
  refilled: s => {
    const k = [...s.keys()];
    s.clear();
    for (const x of k.reverse()) s instanceof Map ? s.set(x, 1) : s.add(x);
    return s;
  },
  grown: s => {
    for (let i = 0; i < 40; i++) s instanceof Map ? s.set("g" + i, i) : s.add("g" + i);
    return s;
  },
  moved: s => {
    const k = s.keys().next().value;
    if (s.delete(k)) s instanceof Map ? s.set(k, 2) : s.add(k);
    return s;
  },
  walked: s => {
    for (const k of s.keys()) if (k === 1) break;
    return s;
  },
  copied: s => (s instanceof Map ? new Map(s) : new Set(s)),
};
const spreads = {
  plain: s => [...s],
  front: s => [1, 2, ...s],
  text: s => ["t", ...s, "u"],
  doubles: s => [0.5, ...s],
  twice: s => [...s, ...s],
  keys: s => [...s.keys()],
  values: s => [...s.values()],
  entries: s => [...s.entries()].map(String),
  objects: s => [{}, ...s],
  nan: s => [NaN, ...s, 1],
  undef: s => [undefined, ...s],
  from: s => Array.from(s),
  fromKeys: s => Array.from(s.keys()),
  call: s => Math.max(...s),
  apply: s =>
    String.fromCharCode.apply(
      null,
      [...s].filter(x => Number.isInteger(x) && x >= 0 && x < 200),
    ),
  made: s => new Array(...s),
  push: s => {
    const l = [9];
    l.push(...s);
    return l;
  },
  rest: s => {
    const [a, ...r] = s;
    return [a, r];
  },
  args: s => ((...a) => a)(...s),
  concat: s => [0].concat([...s]),
  sorted: s => [...s].sort(),
  stepped: s => {
    const it = s.keys();
    it.next();
    return [...it];
  },
  closed: s => {
    const it = s.values();
    while (!it.next().done);
    return [...it];
  },
  amid: s => {
    for (const k of s.keys()) return [...s];
    return "none";
  },
  sum: s => [...s].reduce((a, b) => a + (typeof b === "number" ? b : 1), 0),
  after: s => {
    const l = [...s];
    l.push("end");
    l[0] = 0.5;
    l.length += 1;
    return l;
  },
};
for (let turn = 0; turn < 2; turn++)
  for (const k of Object.keys(keyLists))
    for (const c of Object.keys(changes))
      for (const kind of ["set", "map"])
        for (const n of Object.keys(spreads)) {
          let r;
          try {
            const s = changes[c](
              kind === "set" ? new Set(keyLists[k]) : new Map(keyLists[k].map((x, i) => [x, i % 4 ? i : "v" + i])),
            );
            r = show(spreads[n](s));
            r += " " + s.size;
          } catch (e) {
            r = "! " + e.constructor.name + " " + e.message;
          }
          say([k, c, kind, n, r].join(" "));
        }
const big = new Set([1, 2, 3]);
let total = 0;
for (let i = 0; i < 2000; i++) {
  big.add(i);
  total += [...big].length;
}
say("grown " + total);
console.log("lines", lines, hash);
