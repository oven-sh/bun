let T = process.argv.length,
  C = 0;
const L = [];
function ARGS() {
  return arguments;
}
function* GEN() {
  try {
    yield "a";
    yield "1";
    yield " ";
    yield "b";
  } finally {
    T++;
  }
}
function OWN(v) {
  v[Symbol.iterator] = function* () {
    yield "z";
    yield "a";
  };
  return v;
}
function CLOSES() {
  let n = 0;
  return {
    [Symbol.iterator]() {
      return {
        next() {
          n++;
          return { done: n > 5, value: "a1 bc"[n] };
        },
        return() {
          T += 100;
          return {};
        },
      };
    },
  };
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
  return c.charCodeAt(0) === 97;
}
function h1(c) {
  L.push(c);
  return c < "b";
}
function h2(c) {
  return c === "a" ? 1 : c === "b" ? 2.5 : c === " " ? "s" : 0;
}
function h3(c, d) {
  return c === "a" && d !== " ";
}
const h4 = c => "a" == c;
function f0(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    w += t[i & 1];
    if (h1(c)) s++;
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f1(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    w += c + ",";
    if (cnt[c]) s += 2;
    s += TB[c] || 0;
    i++;
    if (i > 2) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f2(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    if (/a/.test(c)) s++;
    if (h1(t.charAt(i), t[i + 1]) && h1(c, u[i])) s += 10;
    if ("a1".includes(c)) s++;
    i++;
    if (i > 30) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f3(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    s += "ab1".indexOf(c);
    s += c.length;
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f4(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    if (h1(c, u[i])) w += c;
    if (c === v) s++;
    if (h1(t[i + 1], u[i])) s += 3;
    i++;
    if (i > 30) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f5(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  for (let i = 0; i < t.length && i < 9; i++) {
    if (h3(t[i + 1])) m.set(t[i], i);
    s += TB[t[i]] || 0;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f6(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    w += c;
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f7(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    if (w.includes(c)) s++;
    if (cnt[c]) s += 2;
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f8(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    cnt[c] = i;
    i++;
    if (i > 30) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f9(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    while (k < 4 && h0(t[i & 1])) k++;
    i++;
    if (i > 30) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f10(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    x[i] = h3(t[t.length - 1 - i]);
    i++;
    if (i > 9) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
function f11(t, u, v, o) {
  let s = 0,
    w = "",
    k = 0,
    last;
  const out = [],
    x = [],
    m = new Map(),
    cnt = {},
    Z = new Set(["a", 1]),
    TB = { a: 1, b: 2.5, " ": "q" };
  let i = 0;
  for (const c of t) {
    cnt[c] = i;
    i++;
    if (i > 2) break;
  }
  return [show(s), w, k, show(out), show(x), m.size, show(o.n), Object.keys(cnt).join(), Z.size, show(last)].join(" ");
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11 },
  kinds = [
    () => JSON.parse('["a","1"," "]'),
    () => (T + "rope").repeat(3),
    () => (a, b) => a,
    () => CLOSES(),
    () => "\u0660a",
    () => JSON.parse('"a1 b"'),
    () => "a\u{1F600} b",
    () => OWN(new String("ab")),
    () => ARGS("a", 1, " "),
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
