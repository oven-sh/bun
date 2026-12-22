let T = process.argv.length,
  C = 0,
  V = "a";
function ARGS() {
  return arguments;
}
const OBJ = {
  toString() {
    T++;
    return "a";
  },
};
const g = x => {
  C += typeof x === "string" ? x.length : 1;
};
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
function f0(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  try {
    for (let i = 5; i >= 0; i--) {
      if (v === t[i]) s += 7;
      s += 1;
      if (t[i] == o.c) s += 7;
    }
  } catch (e) {
    s += 1000;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f1(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  try {
    for (let i = 5; i >= 0; i--) {
      z += o.c;
      while (k < 3 && t[t.length - 1 - i] == v) k++;
      s += w === t[i + 1] ? 1 : 0;
    }
  } catch (e) {
    s += 1000;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f2(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  for (let i = 0; i < t.length && i < 9; i++) {
    s += v == t[i & 1] ? 1 : 0;
    if (t[i + 1] !== v) s++;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f3(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  let i = -1;
  while (++i < t.length && i < 9) {
    if (i === 3) o.c = w;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f4(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  for (let i = 0; i < t.length; i++) {
    if (t[k] == o.c) last = t[k];
    s += 2;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f5(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  for (let i = 0; i < t.length; i++) {
    o.n = i;
    out.push(u === "a" ? 1 : 2);
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f6(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  for (let i = 0; i < 6; i++) {
    s++;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f7(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  let i = -1;
  while (++i < t.length && i < 9) {
    if (t[i & 1] !== o.c || t[i & 1] === w) s += 3;
    g(V);
    out.push(o.c === "a" ? 1 : 2);
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f8(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  try {
    for (let i = 0; i < t.length; i++) {
      g(V);
    }
  } catch (e) {
    s += 1000;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f9(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  for (let i = 0; i < t.length && i < 9; i++) {
    C++;
    if (typeof o.c === "string") s += o.c.length;
    if (t[i] !== v) s++;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f10(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  for (let i = 0; i < t.length; i++) {
    o.n = i;
    if (u) s++;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
function f11(t, u, v, o, w) {
  let s = 0,
    k = 0,
    z = "",
    m = "",
    last;
  const out = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === o.c) s += 7;
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11 },
  kinds = [
    () => ["ab", "", null, "a"],
    () => new String("a1 "),
    () => ({ length: 2 }),
    () => "ab 1ca",
    () => "\u0660a\u0660",
    () => (a, b) => a,
    () => [0, -0, "0"],
    () => [],
  ],
  vs = [
    () => "\u{1F600}",
    () => "",
    () => ["a"],
    () => true,
    () => OBJ,
    () => "x".repeat(T > 0 ? 1 : 2),
    () => " ",
    () => 1,
  ];
for (const f in fs)
  for (let a = 0; a < kinds.length; a++)
    for (let z = 0; z < vs.length; z++) {
      let r;
      const o = JSON.parse('{"n":1}');
      o.c = vs[(z + 1) % vs.length]();
      V = vs[(z + a) % vs.length]();
      try {
        const h = kinds[a](),
          v = z & 1 ? h : vs[z]();
        if (z === 5) o.c = h;
        if (z === 6) V = h;
        r = fs[f](h, z === 4 ? h : kinds[(a + z) % kinds.length](), v, o, z === 3 ? h : vs[(z + 3) % vs.length]());
      } catch (e) {
        r = e.name;
      }
      console.log(f, a, z, r, T, C);
    }
