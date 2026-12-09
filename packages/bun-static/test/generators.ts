// Program generators for fuzz.ts, one for each optimization that the object graph programs do not reach.

function grammar(seed: number, all: Record<string, string[]>) {
  let state = Bun.hash.crc32(`${seed}`);
  const below = (n: number) => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 10) % n;
  const forms = Object.fromEntries(
    Object.entries(all).map(([name, list]) => [name, list.filter((_, n) => n < 2 || below(5) < 2)]),
  );
  const expand = (text: string, depth = 0): string =>
    text.replace(/@([A-Z])/g, (_, kind) =>
      expand(forms[kind][depth > 3 && "ES".includes(kind) ? 0 : below(forms[kind].length)], depth + 1),
    );
  return expand;
}

const COMMON = `let state = 1, sum = 0;
  const next = () => (state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 16;
  function see(x) { const s = Object.is(x, -0) ? "-0" : typeof x + x; for (let i = 0; i < s.length; i++) sum = (Math.imul(sum, 31) + s.charCodeAt(i)) | 0; }`;
const program = (declarations: string, call: string) =>
  `${COMMON}\n${declarations}\nconsole.log("start");\nfor (let round = 0; round < 200; round++) { ${call} }\nconsole.log(sum, state);`;
const CONTROL = [
  "if (next() % 2) { @S @S } else { @S }",
  "for (let i = 0; i < 4; i++) { @S if (next() % 5 === 0) continue; @S }",
  "try { @S if (next() % 3 === 0) throw 1; @S } catch { @S }",
];

// prettier-ignore
export const generators: Record<string, (seed: number) => string> = {
  keys: seed => grammar(seed, {
    V: ["a", "b", "c", "fixed"],
    K: ["'x'", "k", "(next() % 2 ? 'x' : 'y')", "names[next() % 7]", "'xyzw'[next() % 4]", "('lo' + ['ng', 'w'][next() % 2])", "(next() % 3 - 1)", "('' + next() % 30)", "(next() % 3 / 2)", "[symbol, 'x', null][next() % 3]"],
    E: ["next()", "@V[@K]", "'s' + next()", "[next()]", "null", "0.5", "@V.x", "@V.long", "@V[1]", "true", "({ tag: next() })"],
    O: ["({ x: next(), y: 'y' + next() })", "({})", "new Point(@E)", "({ ...@V })", "Object.assign({ z: 1 }, @V)", "({ 1: @E, long: @E })", "Object.create(fixed)", "Object.create(null)", "clone(@V)", "({ [@K]: @E })", "JSON.parse(JSON.stringify(@V))", "({ ...{ get x() { return next(); }, y: @E } })"],
    S: ["show(@V[@K]);", "@V[@K] = @E;", "a = @O;", "b = @O;", "k = @K;", "@V[k] = @V[k];", "for (const k of Object.keys(b)) a[k] = b[k];", "delete @V[@K];", "see(@K in @V);", "see(Object.hasOwn(@V, @K));",
      "{ let last = 0; for (const k of names) { c[k] = last; last = a[k]; } }", "{ const v = a[k]; k = @K; b[k] = v; }", "{ const v = @V[k]; if (typeof v === 'string') @V[k] = v; }", "@V.y = @E;", "{ const t = @V.y; @S show(t); }",
      "Object.defineProperty(@V, @K, { value: @E, writable: true, configurable: true, enumerable: next() % 2 > 0 });", "show(Object.entries(@V));", "list[next() % 5 - 2] = @E;", "show(list[next() % 5 - 2]);", ...CONTROL],
  })(program(`const names = ["x", "y", "z", "long", "1", "w", "null"], symbol = Symbol(), fixed = { x: 1, z: "z" }, list = [];
    class Point { constructor(x) { this.x = x; if (next() % 2) this.z = 2; this.reset(); } reset() { this.y = 1; this.w = "w"; this.long = [1]; } }
    const show = x => see(JSON.stringify(x));
    function clone(from) { const to = {}; for (const k in from) { let v = from[k]; if (Array.isArray(v)) v = v.slice(); to[k] = v; } return to; }
    function f(a, b, c, k) { @S @S @S @S @S @S see(a.x + "" + b.y); show(@V.z); show(@V); }`, `f({ x: 1, y: "s" + next() }, new Point(0.5), {}, "y");`)),

  strings: seed => grammar(seed, {
    V: ["a", "o.s", "b", "outer", "cell", "p.s", "list[0]"],
    E: ["'' + next()", "@V", "@E + @E", "'é'", "'あ'", "'x'.repeat(next() % 300)", "@V.slice(1)", "@V.slice(0, 40)", "grow(o)", "(@V += @E)", "same(@V)", "`${@V}`", "[@V, @E].join()", "@V.replace(/1/g, () => b.slice(0, 2))"],
    S: ["@V += @E;", "see(@V + 'z');", "@V = @V + 'y';", "@V = @E;", "{ const t = @V; @S @S see(t); }", "p = o;", "@V += next();", "map.set(@V, 1);", "see(map.has(@V));", "both(@V, o);", "(() => { cell += b; })();", "a = a + b + 'c';", ...CONTROL],
  })(program(`let outer = ""; const same = s => s, grow = o => (o.s += "g"); function both(s, o) { o.s += "h"; see(s); }
    function f(a, b, o, p) { let cell = "c" + next(); const list = [a], map = new Map(); @S @S @S @S @S @S see(a + b + o.s + p.s + cell + list[0] + [...map.keys()]); outer = outer.slice(-600); }`, `f("a" + next(), "b" + next(), { s: "o" + next() }, { s: outer });`).replace("round < 200", "round < 30")),

  numbers: seed => grammar(seed, {
    V: ["a", "b", "c"],
    E: ["@V", "(@E + @E)", "(@E - @E)", "(@E * @E)", "(@E % @E)", "(@E | 0)", "(@E >> 3)", "(@E >>> 0)", "(@E & 7)", "list[@E & 7]", "list[@V]", "ints[@E]", "@V++", "--@V", "1", "(-@V)", "Math.min(@E, @E)", "(@E / 2)", "((@E >> 20) * (@E >> 28))", "(@E < @E ? @E : 0)", "65536"],
    S: ["@V = @E;", "see(list[@E] + (@E | 0));", "see(@E);", "list[@E & 7] += @E;", "ints[@E] += @E;", "if (@V === @V) see(1);", "if (@V) see(2);", "see(+`${@E / 7}`);", "see(parseFloat((@E / 997).toPrecision(1 + next() % 19) + '%'));", ...CONTROL],
  })(program(`const odd = [0, -0, -1, 0.5, NaN, undefined, 2 ** 31 - 1, -(2 ** 31), 2 ** 32, 2 ** 53 - 1, 1e300, 46341];
    const value = () => (next() % 5 ? next() % 9 - 2 : odd[next() % 12]);
    function f(a, b, c, list, ints) { for (let n = 0; n < 5; n++) { @S @S @S @S } see(a); see(b); see(c); see(list.join() + ints.join()); }`, `f(value(), value(), next() % 4, [value(), 1, 2, value(), , 5, 6], new Int32Array(6));`)),

  patterns(seed) {
    const expand = grammar(seed, {
      A: ["a", "b", ".", "[ab]", "[^a]", "\\\\w", "\\\\s", "[b-c1]", "あ", "😀", "B"],
      Q: ["", "*", "+", "?", "*?", "+?", "??", "{2}", "{1,2}"],
      E: ["@A@Q", "@E@E", "(@E)@Q", "(?:@E|@E)@Q", "(@E|)", "^@E", "@E$", "\\\\b", "(?=@E)", "(?!@E)", "(?<=@E)", "(?<!@E)"],
      P: ["@E@E", "@E@E@E", "(@E)@E\\\\1", "(?<n>@E)@E", "@E|@E"],
      F: ["", "g", "gm", "gu", "s", "y", "u"],
    });
    const list = Array.from({ length: 12 }, () => expand(`["@P", "@F"]`));
    return program(`const sources = [${list}], known = sources.map(([p, f]) => new RegExp(p, f));
      function f(re, s) { re.lastIndex = 0; const m = re.exec(s); see(JSON.stringify([m, m?.index, m?.groups, s.split(re)])); re.lastIndex = 0; see(s.replace(re, "<$1>")); }`,
      `const s = Array.from({ length: next() % 7 }, () => [..."aabbB1 \\nあ😀"][next() % (round % 2 ? 8 : 10)]).join("");
      sources.forEach(([p, flags], n) => { f(known[n], s); f(new RegExp(p, flags), s); });`);
  },
};
