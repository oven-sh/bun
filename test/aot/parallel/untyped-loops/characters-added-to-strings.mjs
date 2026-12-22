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
  switch (c) {
    case "a":
      return true;
    case "b":
      return 2;
    default:
      return false;
  }
}
function h2(c, d) {
  return c === "a" && d !== " ";
}
function h3(c) {
  return c.toUpperCase() === "A";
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
  let i = -1;
  while (++i < t.length && i < 9) {
    s += h4(t[i], u[i]) ? 1 : 0;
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
  try {
    for (let i = 0; i < t.length && i < 9; i++) {
      if (h0(t[i + 1], t[i + 1])) out.push(t[i]);
      s += t[i].length;
      Z.add(t[i]);
    }
  } catch (e) {
    s += 1000;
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
    C++;
    if (h2(t[i], i)) s++;
    if (t[i] === v) s++;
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
  for (let i = 5; i >= 0; i--) {
    if (t[i] === v) s++;
    if (t[i] === v) s++;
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
  try {
    for (let i = 0; i < t.length && i < 9; i++) {
      if (Z.has(t[i])) s += 5;
    }
  } catch (e) {
    s += 1000;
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
  let i = -1;
  while (++i < t.length && i < 9) {
    m.set(t[i], s);
    if (t[i] === v) s++;
    while (k < 4 && h0(t[i], t[i + 1])) k++;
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
  let i = 0;
  for (const c of t) {
    if (h2(c, t[i + 1])) out.push(c);
    w = c + w;
    x[i] = h2(t[i & 1]);
    i++;
    if (i > 9) break;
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
  let i = -1;
  while (++i < t.length && i < 9) {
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
  try {
    for (let i = 0; i < 6; i++) {
      cnt[t[i]] = (cnt[t[i]] || 0) + 1;
      if ("a1".includes(t[i])) s++;
    }
  } catch (e) {
    s += 1000;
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
  try {
    for (let i = 0; i < t.length && i < 9; i++) {
      w += t[i & 1];
      C++;
      if (h1(t[t.length - 1 - i], u[i])) s++;
      w += t[i & 1];
    }
  } catch (e) {
    s += 1000;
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
  for (let i = 5; i >= 0; i--) {
    if (t[i] === v) s++;
    w += t[i];
    s += h0(t[i], t[i + 1]) ? 1 : 0;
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
  let i = 0;
  for (const c of t) {
    while (k < 4 && h3(t[i + 1], u[i])) k++;
    if (/a/.test(c)) s++;
    if (h1(c, u[i])) w += c;
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size].join(" ");
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11 },
  kinds = [
    () => ["a", " ", "1"],
    () => new Proxy(["a", " "], {}),
    () => ({ length: 2, 0: "a", 1: " " }),
    () => null,
    () => new Float64Array(2),
    () => ["a", , "b"],
    () => new Set(["a"]),
    () => [1, 2, " "],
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
