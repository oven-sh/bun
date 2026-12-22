let T = process.argv.length,
  C = 0;
const L = [];
function ARGS() {
  return arguments;
}
const show = v => {
  try {
    return Object.is(v, -0)
      ? "-0"
      : Array.isArray(v)
        ? "[" + v.map(show).join() + "]"
        : typeof v === "object" && v !== null
          ? "o"
          : typeof v + ":" + String(v);
  } catch (e) {
    return "E";
  }
};
function h0(c) {
  if (c === "1") throw new RangeError("one");
  return c > "a";
}
function h1(c) {
  return c.charCodeAt(0) === 97;
}
function h2(c) {
  return c + "" === "a";
}
function h3(c, d) {
  return c === "a" && d !== " ";
}
const h4 = c => c >= "0" && c <= "9";
function f0(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 5; i >= 0; i--) {
    w = t[i] + w;
    if (Z.has(t[i])) s += 5;
    if (TB[t[i]]) s += TB[t[i]];
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f1(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    m.set(c, s);
    if (h4(u[i], i)) out.push(c);
    C++;
    if (h2(t[i + 1])) s++;
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f2(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 0; i < t.length && i < 9; i++) {
    if (h0(t[t.length - 1 - i])) out.push(t[i]);
    if (h0(t[i], i)) s += 3;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f3(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 0; i < t.length && i < 9; i++) {
    if (h0(t[i])) s++;
    if (h2(t[i & 1], i)) s++;
    o.n += h0(t[i & 1]) ? 1 : 2;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f4(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 5; i >= 0; i--) {
    w += t[i & 1];
    if (Z.has(t[i])) s += 5;
    if (h0(t[i], i)) m.set(t[i], i);
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f5(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 0; i < t.length && i < 9; i++) {
    w += t[i & 1];
    if (TB[t[i]]) s += TB[t[i]];
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f6(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 0; i < 6; i++) {
    s += t.length;
    cnt[t[i]] = (cnt[t[i]] || 0) + 1;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f7(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 0; i < t.length && i < 9; i++) {
    if (t[i] === v) s++;
    Z.add(t[i]);
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f8(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    s += t.length;
    s += t.length;
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f9(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 0; i < 6; i++) {
    o.n += h4(u[i], i) ? 1 : 2;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f10(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = -1;
  while (++i < t.length && i < 9) {
    if (h1(t[i]) && h0(t[i + 1], u[i])) s += 10;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
function f11(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = -1;
  while (++i < t.length && i < 9) {
    if (h0(t[t.length - 1 - i]) && h2(t[i + 1], i)) s += 10;
    if (Z.has(t[i])) s += 5;
    if (h4(t[i], t[i + 1])) s += 2;
    else s--;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11 },
  kinds = [
    () => [["a"], " "],
    () => [1, 2, " "],
    () => [1n, "a"],
    () => "ab 1c",
    () => new Set(["a"]),
    () => ["a", , "b"],
    () => ({ length: 2, 0: "a", 1: " " }),
    () => JSON.parse('"a1 b"'),
    () => new Uint8Array([97, 32, 49]),
  ],
  vs = ["a", 1, " ", undefined, "b"];
for (const f in fs)
  for (let a = 0; a < kinds.length; a++)
    for (let z = 0; z < 3; z++) {
      let r;
      L.length = 0;
      try {
        r = fs[f](kinds[a](), kinds[(a + z) % kinds.length](), vs[(a + z) % 5], JSON.parse('{"n":1}'));
      } catch (e) {
        r = e.name;
      }
      console.log(f, a, z, r, T, C, show(L.slice(0, 12)));
    }
