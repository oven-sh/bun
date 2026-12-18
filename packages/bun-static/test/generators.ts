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
    E: ["@V", "(@E + @E)", "(@E - @E)", "(@E * @E)", "(@E % @E)", "(@E | 0)", "(@E >> 3)", "(@E >>> 0)", "(@E & 7)", "list[@E & 7]", "list[@V]", "ints[@E]", "@V++", "--@V", "1", "(-@V)", "Math.min(@E, @E)", "(@E / 2)", "Math.floor(@E / 7)", "Math.floor((@E | 0) * 4194301 / 3)", "Math.ceil((@E >>> 0) / (1 + next()))", "Math.trunc((@E & 255) * next() / 10)", "((@E | 0) / 5 | 0)", "((@E >>> 0) * 2097151 / 10 >>> 0)", "(@E ** 2)", "((@E >> 20) * (@E >> 28))", "(@E < @E ? @E : 0)", "65536"],
    S: ["@V = @E;", "see(list[@E] + (@E | 0));", "see(@E);", "list[@E & 7] += @E;", "ints[@E] += @E;", "if (@V === @V) see(1);", "if (@V) see(2);", "see(+`${@E / 7}`);", "see(parseFloat((@E / 997).toPrecision(1 + next() % 19) + '%'));", ...CONTROL],
  })(program(`const odd = [0, -0, -1, 0.5, NaN, undefined, 2 ** 31 - 1, -(2 ** 31), 2 ** 32, 2 ** 53 - 1, 1e300, 46341];
    const value = () => (next() % 5 ? next() % 9 - 2 : odd[next() % 12]);
    function f(a, b, c, list, ints) { for (let n = 0; n < 5; n++) { @S @S @S @S } see(a); see(b); see(c); see(list.join() + ints.join()); }`, `f(value(), value(), next() % 4, [value(), 1, 2, value(), , 5, 6], new Int32Array(6));`)),

  sparse: seed => grammar(seed, {
    V: ["a", "b", "shared"],
    I: ["next() % 9", "FAR[next() % 6]", "next() * 4", "'' + FAR[next() % 6]", "@V.length", "@V.length - 1", "next() % 9 - 2", "next() % 5 / 2", "@V.length + 2000", "next() << 2"],
    X: [["next()"], ["'s' + next()"], ["next() / 8"], ["next() * 2 ** 30"], ["new Box(next())"], ["next() > 30000"], ["[next()]"], ["next()", "'s' + next()", "undefined", "new Box(1)"]][seed % 8],
    E: ["@X", "@V[@I]", "@V.pop()", "@V.shift()", "@V.at(-1)", "same(@E)", "(shared.length = 2, @X)", "@V.findLast(x => x)"],
    S: ["show(@E);", "@V[@I] = @X;", "@V[@I] = @E;", "@V.push(@E);", "@V.unshift(@E, @X);", "@V.length = FAR[next() % 6];", "@V.length = next() % 5;", "delete @V[@I];", "see((@I) in @V);", "b = a;", "shared = @V;",
      "{ const t = @V[@I]; @S show(t); }", "for (let i = Math.max(0, a.length - 3), n = 0; i < a.length && n++ < 5; i++) { show(a[i]); @S a[i] = @X; }", "{ const i = @I; if (i >= 0 && i < a.length) show(a[i]), a[i] = @X; }",
      "{ let n = 0; for (const x of @V) { @S show(x); if (n++ > 2) break; } }", "{ let n = 0; b = @V.map(x => { if (n++ < 2) { @S } return x; }); }", "{ let n = 0; @V.forEach(x => { if (n++ < 2) { @S } show(x); }); }",
      "{ let n = 0; b = @V.filter(x => { if (n++ < 2) { @S } return x; }); }", "{ const [x, y] = @V; @S show(x); show(y); }", "b = @V.slice(-5);", "b = @V.concat([@E]);", "@V.reverse();", "@V.sort();", "show(@V.splice(1, 2, @E)[0]);",
      "@V.fill(@E, -3);", "@V.copyWithin(1, -2);", "see(@V.indexOf(@E));", "see(@V.includes(@X));", "see(@V.join().length);", "show(Object.values(@V).pop());", "b = Object.assign([], @V);", "b = [@V].flat();", "see([...@V].length);", ...CONTROL],
  })(program(`const FAR = [3, 1030, 2500, 140000, 140001, 200000], same = x => x, show = x => see(JSON.stringify(x)); let shared = [];
    class Box { constructor(n) { this.name = "b" + n; } }
    function f(a, b) { a[@I] = @X; @S @S @S @S @S see(a.length + " " + b.length); show(a[a.length - 1]); }`, `if (round < 40) shared = [@X], f([@X, @X], [@X]);`)),

  tails: seed => grammar(seed, {
    V: ["a", "b"],
    F: ["f", "g", "(n & 4 ? f : g)", "table[n & 1]", "methods.step", "((n, a, b) => g(n, @V, b))", "(n => (_, a, b) => f(n, b, a))(n - 1)"],
    X: [["({ n, text: 's' + n })"], ["({ n, half: n / 2 })"], ["'s' + n"], ["[n]"], ["(() => n)"], ["n / 2", "'s' + n", "null", "({ n })"]][seed % 6],
    E: ["@V", "@X", "(n % 3 ? @E : @E)", "box.held", "same(@E)", "(box.held = @E)", "({ x: @E }).x"],
    C: ["@F(n - 1, @E, @E)", "f(n - 1, @V, @E)", "@F.call(null, n - 1, @E, @E)", "@F(...[n - 1, @E, @E])", "(n % 5 ? @F(n - 1, a, b) : g(n - 1, @E))", "n && @F(n - 1, @E, b)"],
    S: ["", "if (n % 9973 === 0) show(@V);", "box.held = @E;", "if (n % 7 === 0) return @C;", "if (n % 50021 === 0) { const inner = f(9, @E, @E); show(inner); }", "if (n % 60013 === 0) try { return @C; } finally { show(@V); }",
      "if (n === 3 && next() % 2) throw @E;", "if (n % 40009 === 0) see(new Error('e' + n).message);", "if (n % 70001 === 0) return [n].map(n => @C)[0];"],
  })(program(`const same = x => x, show = x => see(typeof x === "function" ? x() : JSON.stringify(x)), box = { held: (n => @X)(1) };
    function f(n, a, b) { if (n <= 0) return @E; @S @S return @C; }
    function g(n, a, b) { if (n <= 0) return @E; @S @S return @C; }
    const table = [f, g], methods = { step(n, a, b) { return f(n, @E, @E); } };`, `const n = round; if (round < 3) try { show(f(250000, @X, @X)); } catch (x) { show(x); }`)),

  guesses: seed => grammar(seed, {
    V: ["a", "b", "c", "o.x", "list[n & 3]"],
    E: ["@V", "(@E * @E)", "(@E + @E)", "(@E - 1)", "(@E % @E)", "(@E | 0)", "(@E >>> 0)", "(@E ^ @E)", "(@E << 3)", "list[@E]", "list.length", "@V++", "(-@V)", "(+@V)", "(@E / 2)", "value()", "(@V < @E ? @E : @V)", "(@V || 1)", "(typeof a === 'number' ? a : b)", "o.y"],
    S: ["@V = @E;", "see(@E);", "@V -= @E;", "if (@V < 3) { @S }", "for (let i = a, k = 0; i < b && k < 3; i++, k++) { see(list[i]); @S }", "{ const t = @V; @S see(t * 2); }", "if (@V === 0) break;", ...CONTROL],
  })(program(`const odd = [-0, 0.5, NaN, undefined, null, true, 2 ** 31, 2 ** 32 - 1, -(2 ** 32), 2 ** 53, 1n];
    const value = () => (next() % 8 ? next() % 9 - 2 : next() % 2 ? odd[next() % 11] : next() % 2 ? "1" + next() % 9 : { valueOf: () => (o.x = "2" + next() % 9, next() % 4) });
    const o = Object.setPrototypeOf({ x: 1 }, { get y() { return value(); } });
    o.f = (a, b, c, list) => { for (let n = 0; n < 5; n++) { @S @S @S @S } see(a); see(b); see(c); };`, `o.x = value(); try { o["f" + "".slice(round)](value(), value(), value(), [value(), 1, value(), 3]); } catch { sum++; }`)),

  bigints: seed => grammar(seed, {
    E: ["big()", "(@E * @E)", "(@E / (@E || 1n))", "(@E % (@E || 1n))", "(@E + @E)", "(@E - @E)", "(@E & @E)", "(@E ^ @E)", "(@E << BigInt(next() % 400 - 200))", "(-@E)", "BigInt.asIntN(next() % 3000, @E)", "BigInt('' + @E)"],
  })(program(`function big() { let x = 0n; for (let n = next() % 3 ? next() % 4 : next() % 200; n >= 0; n--) x = x << 64n | [0n, 2n ** 64n - 1n, 1n << 63n, BigInt(next()) ** 4n][next() % 4]; return next() % 2 ? x : -x; }`, `see(@E); see(@E.toString(2 + next() % 35)); see(@E);`)),

  evaluator(seed) {
    const expand = grammar(seed, {
      V: ["a", "b", "c", "o.x", "o[k]"],
      E: ["@V", "(@E + @E)", "'s'", "next()", "[@E, @E]", "({ x: @E, [k]: @E }).x", "(@V = @E)", "(@V += @E)", "(() => @E)()", "((a, ...b) => @E)(@E, @E)", "(@E ? @E : @E)", "(@E ?? @E)", "(@E)?.[0]", "(@E).length", "typeof @V", "@V++", "o.y",
        "(function (b = a) { return [arguments.length, @E]; })(@E)", "[...[@E], , @E]", "`<${@E}>`", "new Array(@E, @E)", "(@E < @E)", "(delete o[k])", "(@E)(@E)"],
      S: ["@V = @E;", "see(@E);", "@V += @E;", "{ let c = a; @S later.push(() => c); }", "for (const x of [@E, @E]) { @S see(x); }", "for (k in { x: 1, z: 2 }) { @S }", "try { @S if (next() % 4 === 0) return @E; } finally { @S }",
        "switch (next() % 3) { case 0: @S case 1: @S break; default: @S }", "[a, b] = [@E, @E];", "({ x: a, z: b = @E } = o);", "if (next() % 9 === 0) throw @E;", ...CONTROL],
    });
    const texts = Array.from({ length: 200 }, () => expand("var c = 'c' + next(), k = 'z'; @S @S @S return [a, b, c];"));
    return program(`const texts = ${JSON.stringify(texts)};`, `const later = [], o = { x: "x" + next(), get y() { return (this.x = [next()]); } };
      try { see(new Function("a", "b", "o", "next", "see", "later", texts[round] + " ".repeat(next() % 2))("a" + next(), [round], o, next, see, later)); } catch (x) { see(x?.name); }
      for (const f of later) see(f());`);
  },

  // Each function takes and gives an i32, and has an i64 beside it.
  wasm(seed) {
    const expand = grammar(seed, {
      A: ["@E 41 0f 71", "@E 41 0f 71 41 f4 ff 03 6a", "@E", "41 04"],
      O: ["00", "01", "03", "fc ff 03", "ff ff ff ff 0f", "80 80 80 80 04"],
      L: ["28", "2c", "2d", "2e", "2f"],
      M: ["29", "31", "30", "32", "33", "34", "35"],
      B: ["6a", "6c", "6b", "6d", "6e", "6f", "70", "73", "74", "75", "76", "77", "78", "48", "49"],
      C: ["7c", "7e", "7f", "80", "81", "82", "86", "87", "88", "89", "8a"],
      W: ["20 01", "@E ac", "@E ad", "@A @M 00 @O", "20 01 @E ac @C", "@E ad 42 23 @C", "20 01 79", "20 01 7a", "20 01 c4"],
      E: ["20 00", "@E @E @B", "@A @L 00 @O", "41 7f", "41 80 80 80 80 78", "@W a7", "@W 42 20 88 a7", "23 00", "@E 22 00", "@E 67", "@E 68", "@E 69", "@E c0", "@E @E @E 1b", "@E 04 7f @E 05 @S @E 0b", "02 7f @E @E 0d 00 @S 0b", "@E 10 00"],
      S: ["@A @E 36 00 @O", "@A @E 3a 00 @O", "@A @W 37 00 @O", "@A @W 3d 00 @O", "@A @W 3e 00 @O", "@E 21 00", "@W 21 01", "@E 24 00", "@A @A @A fc 0a 00 00", "@A @E @A fc 0b 00", "02 40 02 40 @E 0e 02 00 01 00 0b @S 0b"],
    });
    const sized = (hex: string, length = hex.split(" ").length) => `${Buffer.of(length | 128, (length >> 7) | 128, length >> 14).toHex().match(/../g)!.join(" ")} ${hex}`;
    const bodies = ["00 41 04 20 00 36 00 00 20 00 24 00 41 03 0b", ...Array.from({ length: 4 }, () => expand("01 01 7e @S @S @S @E 0b"))].map(body => sized(body));
    const hex = `0061736d01000000 0106 0160017f017f 0306 050000000000 0503 010001 0606 017f0141000b 0715 05 016d0200 01610001 01620002 01630003 01640004 0a ${sized(`05 ${bodies.join(" ")}`)}`;
    return program(`const { exports } = new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array([${[...Uint8Array.fromHex(hex.replaceAll(" ", ""))]}])));`,
      `for (const f of [exports.a, exports.b, exports.c, exports.d]) try { see(f(next() % 2 ? next() % 9 - 2 : state)); } catch (error) { see(error.name); }
      see(new Uint8Array(exports.m.buffer, round % 2 ? 0 : 65516, 20).join());`);
  },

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
      if (round % 50 < 2) sources.forEach(([p, flags], n) => { if (p.split(/[*+]/).length > 2 || /\\)[*+]/.test(p)) return; const long = "-\\n".repeat(150 + next() % 99) + s + "c-\\n".repeat(next() % 20) + s; f(known[n], long); f(new RegExp(p + "|[]", flags), long); });
      sources.forEach(([p, flags], n) => { f(known[n], s); f(new RegExp(p + "|[]", flags), s); });`);
  },
};
