// Whether a value that the build cannot type counts as true. Twelve values are alive at once, so that each lies in another register or on the stack. Each function is held against its own text evaluated at run time.
// 424242 and the numbers behind it: what a build with stubs broken on purpose changes, and nothing else: the red control of this program.
const launder = new Function("x", "return x");
const sink = new Function(
  "...list",
  "return list.map(x => Object.is(x, -0) ? '-0' : typeof x === 'symbol' ? 'symbol' : typeof x === 'bigint' ? x + 'n' : typeof x === 'function' ? 'function' : Array.isArray(x) ? '[' + x + ']' : String(x)).join('|')",
);
const kinds = launder([
  424242,
  424243,
  424244,
  424245,
  424246,
  424247,
  424248,
  424249,
  424250,
  424251,
  424252,
  0,
  -0,
  NaN,
  1,
  -1,
  0.5,
  2 ** 31,
  -(2 ** 31),
  2 ** 53,
  Infinity,
  5e-324,
  "",
  "x",
  "0",
  "a".repeat(3) + launder("b"),
  launder("") + launder(""),
  null,
  undefined,
  true,
  false,
  {},
  [],
  [0],
  0n,
  1n,
  -1n,
  Symbol(),
  function () {},
  new Boolean(false),
  new String(""),
  new Number(0),
  Object.create(null),
  new Proxy({}, {}),
  /x/,
  new Date(0),
]);
let cases = 0,
  wrongCases = 0;
function check(name, use, text, rounds) {
  const evaluated = new Function("sink", "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", text);
  let wrong = 0,
    first = "";
  for (let round = 0; round < (rounds ?? 400); round++) {
    const list = launder(Array.from({ length: 12 }, (_, k) => kinds[(round + k * 5) % kinds.length]));
    let got, want;
    try {
      got = String(use(sink, ...list));
    } catch (error) {
      got = "threw " + error;
    }
    try {
      want = String(evaluated(sink, ...list));
    } catch (error) {
      want = "threw " + error;
    }
    if (got !== want && !wrong++) first = "round " + round + ": " + got + " <> " + want;
  }
  cases++;
  if (wrong) {
    wrongCases++;
    console.log(name, "wrong", wrong, first);
  }
}
check(
  "not",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(!a, !b, !c, !d, !e, !f, !g, !h, !i, !j, !k, !l, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "return sink(!a, !b, !c, !d, !e, !f, !g, !h, !i, !j, !k, !l, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "not-backwards",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(!l, !k, !j, !i, !h, !g, !f, !e, !d, !c, !b, !a, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "return sink(!l, !k, !j, !i, !h, !g, !f, !e, !d, !c, !b, !a, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "not-not",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(!!a, !!b, !!c, !!d, !!e, !!f, !!g, !!h, !!i, !!j, !!k, !!l, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "return sink(!!a, !!b, !!c, !!d, !!e, !!f, !!g, !!h, !!i, !!j, !!k, !!l, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "choice",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(
      a ? 1 : 0,
      b ? 1 : 0,
      c ? 1 : 0,
      d ? 1 : 0,
      e ? 1 : 0,
      f ? 1 : 0,
      g ? 1 : 0,
      h ? 1 : 0,
      i ? 1 : 0,
      j ? 1 : 0,
      k ? 1 : 0,
      l ? 1 : 0,
      a,
      b,
      c,
      d,
      e,
      f,
      g,
      h,
      i,
      j,
      k,
      l,
    );
  },
  "return sink(a ? 1 : 0, b ? 1 : 0, c ? 1 : 0, d ? 1 : 0, e ? 1 : 0, f ? 1 : 0, g ? 1 : 0, h ? 1 : 0, i ? 1 : 0, j ? 1 : 0, k ? 1 : 0, l ? 1 : 0, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "ifs",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    let n = 0;
    if (a) n |= 1;
    if (b) n |= 2;
    if (c) n |= 4;
    if (d) n |= 8;
    if (e) n |= 16;
    if (f) n |= 32;
    if (g) n |= 64;
    if (h) n |= 128;
    if (i) n |= 256;
    if (j) n |= 512;
    if (k) n |= 1024;
    if (l) n |= 2048;
    return sink(n, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "let n = 0; if (a) n |= 1; if (b) n |= 2; if (c) n |= 4; if (d) n |= 8; if (e) n |= 16; if (f) n |= 32; if (g) n |= 64; if (h) n |= 128; if (i) n |= 256; if (j) n |= 512; if (k) n |= 1024; if (l) n |= 2048; return sink(n, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "ifs-not",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    let n = 0;
    if (!a) n |= 1;
    if (!b) n |= 2;
    if (!c) n |= 4;
    if (!d) n |= 8;
    if (!e) n |= 16;
    if (!f) n |= 32;
    if (!g) n |= 64;
    if (!h) n |= 128;
    if (!i) n |= 256;
    if (!j) n |= 512;
    if (!k) n |= 1024;
    if (!l) n |= 2048;
    return sink(n, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "let n = 0; if (!a) n |= 1; if (!b) n |= 2; if (!c) n |= 4; if (!d) n |= 8; if (!e) n |= 16; if (!f) n |= 32; if (!g) n |= 64; if (!h) n |= 128; if (!i) n |= 256; if (!j) n |= 512; if (!k) n |= 1024; if (!l) n |= 2048; return sink(n, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "and",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(
      a && 0,
      b && 1,
      c && 2,
      d && 3,
      e && 4,
      f && 5,
      g && 6,
      h && 7,
      i && 8,
      j && 9,
      k && 10,
      l && 11,
      a,
      b,
      c,
      d,
      e,
      f,
      g,
      h,
      i,
      j,
      k,
      l,
    );
  },
  "return sink(a && 0, b && 1, c && 2, d && 3, e && 4, f && 5, g && 6, h && 7, i && 8, j && 9, k && 10, l && 11, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "or",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(
      a || 0,
      b || 1,
      c || 2,
      d || 3,
      e || 4,
      f || 5,
      g || 6,
      h || 7,
      i || 8,
      j || 9,
      k || 10,
      l || 11,
      a,
      b,
      c,
      d,
      e,
      f,
      g,
      h,
      i,
      j,
      k,
      l,
    );
  },
  "return sink(a || 0, b || 1, c || 2, d || 3, e || 4, f || 5, g || 6, h || 7, i || 8, j || 9, k || 10, l || 11, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "chain-of-and",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(a && b && c && d && e && f && g && h && i && j && k && l, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "return sink(a && b && c && d && e && f && g && h && i && j && k && l, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "chain-of-or",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(a || b || c || d || e || f || g || h || i || j || k || l, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "return sink(a || b || c || d || e || f || g || h || i || j || k || l, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "boolean-called",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(
      Boolean(a),
      Boolean(b),
      Boolean(c),
      Boolean(d),
      Boolean(e),
      Boolean(f),
      Boolean(g),
      Boolean(h),
      Boolean(i),
      Boolean(j),
      Boolean(k),
      Boolean(l),
      a,
      b,
      c,
      d,
      e,
      f,
      g,
      h,
      i,
      j,
      k,
      l,
    );
  },
  "return sink(Boolean(a), Boolean(b), Boolean(c), Boolean(d), Boolean(e), Boolean(f), Boolean(g), Boolean(h), Boolean(i), Boolean(j), Boolean(k), Boolean(l), a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "loops",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    let n = 0;
    for (let t = a; t; t = 0) n += 1;
    for (let t = b; t; t = 0) n += 2;
    for (let t = c; t; t = 0) n += 3;
    for (let t = d; t; t = 0) n += 4;
    for (let t = e; t; t = 0) n += 5;
    for (let t = f; t; t = 0) n += 6;
    for (let t = g; t; t = 0) n += 7;
    for (let t = h; t; t = 0) n += 8;
    for (let t = i; t; t = 0) n += 9;
    for (let t = j; t; t = 0) n += 10;
    for (let t = k; t; t = 0) n += 11;
    for (let t = l; t; t = 0) n += 12;
    return sink(n, a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "let n = 0; for (let t = a; t; t = 0) n += 1; for (let t = b; t; t = 0) n += 2; for (let t = c; t; t = 0) n += 3; for (let t = d; t; t = 0) n += 4; for (let t = e; t; t = 0) n += 5; for (let t = f; t; t = 0) n += 6; for (let t = g; t; t = 0) n += 7; for (let t = h; t; t = 0) n += 8; for (let t = i; t; t = 0) n += 9; for (let t = j; t; t = 0) n += 10; for (let t = k; t; t = 0) n += 11; for (let t = l; t; t = 0) n += 12; return sink(n, a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "alive-in-a-catch",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    try {
      return sink(!a, !b, !c, !d, !e, !f, !g, !h, !i, !j, !k, !l);
    } catch (error) {
      return sink(error, a, b, c, d, e, f, g, h, i, j, k, l);
    }
  },
  "try { return sink(!a, !b, !c, !d, !e, !f, !g, !h, !i, !j, !k, !l); } catch (error) { return sink(error, a, b, c, d, e, f, g, h, i, j, k, l); }",
);
check(
  "and-assigned",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    a &&= 0;
    b &&= 1;
    c &&= 2;
    d &&= 3;
    e &&= 4;
    f &&= 5;
    g &&= 6;
    h &&= 7;
    i &&= 8;
    j &&= 9;
    k &&= 10;
    l &&= 11;
    return sink(a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "a &&= 0; b &&= 1; c &&= 2; d &&= 3; e &&= 4; f &&= 5; g &&= 6; h &&= 7; i &&= 8; j &&= 9; k &&= 10; l &&= 11; return sink(a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "or-assigned",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    a ||= 0;
    b ||= 1;
    c ||= 2;
    d ||= 3;
    e ||= 4;
    f ||= 5;
    g ||= 6;
    h ||= 7;
    i ||= 8;
    j ||= 9;
    k ||= 10;
    l ||= 11;
    return sink(a, b, c, d, e, f, g, h, i, j, k, l);
  },
  "a ||= 0; b ||= 1; c ||= 2; d ||= 3; e ||= 4; f ||= 5; g ||= 6; h ||= 7; i ||= 8; j ||= 9; k ||= 10; l ||= 11; return sink(a, b, c, d, e, f, g, h, i, j, k, l);",
);
check(
  "filter",
  function (sink, a, b, c, d, e, f, g, h, i, j, k, l) {
    return sink(
      ...[a, b, c, d, e, f, g, h, i, j, k, l].filter(x => x),
      ...[a, b, c, d, e, f, g, h, i, j, k, l].map(x => !x),
    );
  },
  "return sink(...[a, b, c, d, e, f, g, h, i, j, k, l].filter(x => x), ...[a, b, c, d, e, f, g, h, i, j, k, l].map(x => !x));",
);
console.log(cases, "cases,", wrongCases, "wrong");
