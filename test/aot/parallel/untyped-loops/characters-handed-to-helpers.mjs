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
  switch (c) {
    case "a":
      return true;
    case "b":
      return 2;
    default:
      return false;
  }
}
function h1(c) {
  return c !== "a";
}
const h2 = c => c === " " || c === "\t";
function h3(c) {
  T++;
  return c === "a";
}
const h4 = c => "a" == c;
function f0(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  try {
    let i = 0;
    for (const c of t) {
      if (c === v) s++;
      C++;
      if (h0(t[i + 1], t[i + 1])) s++;
      i++;
      if (i > 9) break;
    }
  } catch (e) {
    s += 1000;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f1(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  for (let i = 0; i < t.length && i < 9; i++) {
    if (!h1(t[t.length - 1 - i], t[i + 1])) continue;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f2(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  let i = 0;
  for (const c of t) {
    s += t.length;
    o.n += h0(u[i], t[i + 1]) ? 1 : 2;
    if (h4(c)) m.set(c, i);
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f3(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  let i = -1;
  while (++i < t.length && i < 9) {
    const r75732 = h4(t[i]);
    s += 1;
    while (k < 4 && h4(t[i], i)) k++;
    if (h2(u[i], i)) w += t[i];
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f4(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  for (let i = 0; i < 6; i++) {
    if (h0(t[i & 1])) w += t[i];
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f5(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  for (let i = 0; i < t.length && i < 9; i++) {
    C++;
    if (h2(t[i], u[i])) s++;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f6(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  let i = 0;
  for (const c of t) {
    if (h3(t[i + 1], t[i + 1])) w += c;
    x[i] = h1(u[i], t[i + 1]);
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f7(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  for (let i = 0; i < t.length && i < 9; i++) {
    if (h0(t[i])) out.push(t[i]);
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f8(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  let i = -1;
  while (++i < t.length && i < 9) {
    C++;
    if (h3(t[i + 1], t[i + 1])) s++;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f9(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  let i = -1;
  while (++i < t.length && i < 9) {
    x[i] = h4(u[i], u[i]);
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f10(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  let i = -1;
  while (++i < t.length && i < 9) {
    s += h3(t[i & 1]) ? 1 : 0;
    if (h1(t[i], t[i + 1]) && h2(t[i & 1], u[i])) s += 10;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
function f11(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0;
  const out = [],
    x = [],
    m = new Map();
  for (let i = 0; i < t.length && i < 9; i++) {
    x[i] = h4(t[i], t[i + 1]);
    if (h4(u[i])) s++;
    if (h0(t[i & 1])) s += 2;
    else s--;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n)].join(" ");
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11 },
  kinds = [
    () => new String("a1 "),
    () => ({ length: 2, 0: "a", 1: " " }),
    () => ["a", " ", "1"],
    () => "a\u{1F600} b",
    () => ({ length: 2 }),
    () => new Set(["a"]),
    () => JSON.parse('"a1 b"'),
    () => [],
    () => [Symbol("a")],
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
