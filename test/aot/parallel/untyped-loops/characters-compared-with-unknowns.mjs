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
  for (let i = 0; i < t.length && i < 9; i++) {
    s += 2;
    if (typeof u === "string") s += u.length;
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
  for (let i = 0; i < t.length; i++) {
    s += t.length;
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
  for (let i = 0; i < 6; i++) {
    s += 2;
    if (t[i & 1] === V || t[i & 1] === w) s += 3;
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
  for (let i = 0; i < t.length && i < 9; i++) {
    s++;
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
    if (t[i & 1] != V) s++;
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
  try {
    for (let i = 0; i < t.length && i < 9; i++) {
      if (V) s++;
    }
  } catch (e) {
    s += 1000;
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
  try {
    for (let i = 0; i < t.length; i++) {
      if (o.c) s++;
      if (t[i & 1] == o.c) s += 7;
      s += t.length;
    }
  } catch (e) {
    s += 1000;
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
  for (let i = 0; i < t.length; i++) {
    s += 1;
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
  for (let i = 5; i >= 0; i--) {
    o.n = i;
    if (t[i] == v) last = t[i];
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
  for (let i = 0; i < t.length; i++) {
    if (t[i] === v && i > 1) s += 5;
    if (t[i & 1] === v) s++;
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
  for (let i = 0; i < t.length && i < 9; i++) {
    if (t[i] === o.c) s++;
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
    if (t[i] === o.c) last = t[i];
  }
  return [show(s), k, z, m, show(last), show(out), show(v)].join(" ");
}
const fs = { f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11 },
  kinds = [
    () => "",
    () => new Uint8Array([97, 32, 1]),
    () => "ab 1ca",
    () => "x" + T + "9 b",
    () => "\u0660a\u0660",
    () => new Float64Array([1, NaN]),
    () => "abcabc".slice(1),
    () => new (class extends Array {})("a", "1"),
  ],
  vs = [
    () => 1n,
    () => " ",
    () => "xa".slice(1),
    () => "ab",
    () => -0,
    () => new String("a"),
    () => ("a" + T).slice(0, 1),
    () => "a",
  ];
for (const f in fs)
  for (let a = 0; a < kinds.length; a++)
    for (let z = 0; z < vs.length; z++) {
      let r;
      const o = JSON.parse('{"n":1}');
      o.c = vs[(z + 1) % vs.length]();
      V = vs[(z + a) % vs.length]();
      try {
        r = fs[f](kinds[a](), kinds[(a + z) % kinds.length](), vs[z](), o, vs[(z + 3) % vs.length]());
      } catch (e) {
        r = e.name;
      }
      console.log(f, a, z, r, T, C);
    }
