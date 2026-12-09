// Literals that are only read, until they are not
const fresh = (args, body) => new Function(args, body), anew = s => s.split("").join("");
const show = f => { try { return JSON.stringify(f(), (k, v) => (v === undefined ? "undefined" : typeof v === "number" && !Number.isFinite(v) ? String(v) : Object.is(v, -0) ? "-0" : typeof v === "function" ? "f" : v)); } catch (e) { return e.name; } };
const upTo = (n, f) => Array.from({ length: n }, (_, k) => f(k));
const kinds = { ints: k => k * 3 - 6, texts: k => `"w${k % 40}"`, reals: k => k + 0.5, mixed: k => ["1", '"1"', "null", "true", "-0", "2.5", '""', "false", "0", '"a\\nb"', "2147483647", "-2147483648", "1e21"][k % 13], far: k => k * 100003 };
const keys = [0, 1, 2, 4, 7, 8, 9, 39, 40, -1, -0, 1.5, "1", "length", "w1", anew("w2"), "x", null, undefined, true, NaN, 3, 6, 2 ** 31, -(2 ** 31), 2 ** 32, "", "a\nb", 0.5, 8.5, {}, [2], 300009, 1e21];
const bodies = ["return L[k]", "const t = L; return [t[k], t.length, t[0]]", "return L.includes(k)", "return L.indexOf(k)", "return L.lastIndexOf(k)", "return L.includes(k, 2)", "return L.indexOf(k, -3)", "return L.at(k)", "return L.slice(k)", "return L.slice(1, 3)", "return L.join()", "return L.join('-')", "return L.join(k)",
  "let s = ''; for (const v of L) s += v; return s", "const t = L; let s = ''; for (const v of t) { s += v; if (rare) t.length = 2; } return s", "const t = L; let n = 0; for (const v of t) { if (rare && n++ < 2) t.push(v); } return t.length", "const t = L; let s = ''; for (let i = 0; i < t.length; i++) { s += t[i]; if (rare) t[i + 1] = 7; if (i > 50) break; } return s",
  "const t = L; const a = t[1]; if (rare) t[1] = k; return [a, t[1]]", "const t = L; t[1] = k; return [t[i & 3], t]", "const t = L; const a = t[i & 3]; t[i & 3] = k; return [a, t[i & 3], t[0]]", "const t = L; if (rare) return t; return t[i & 3]", "const t = L; if (rare) out.push(t); const a = t[2]; if (rare) out.at(-1)[2] = 9; return [a, t[2]]",
  "let s = ''; L.forEach(v => { s += v; }); return s", "let s = ''; L.forEach((v, j, all) => { if (rare) all[j + 1] = 0, (all.length = 3); s += v; }); return s", "const t = L; let s = ''; t.forEach(v => { s += v; if (rare) t.pop(); }); return [s, t.length]", "return L.map(v => [v])", "return L.filter(v => v !== k).length", "return L.some(v => v === k)", "return L.find(v => v === k)",
  "return L.findIndex(v => v === k)", "return L.reduce((a, v) => a + v, '')", "return L.reduce((a, v, j, all) => (rare ? all : a + v), '')", "return L.map(function (v) { return rare ? arguments[2].length-- : v; })", "return L.sort()", "return L.reverse()[0]", "return L.fill(k)[1]", "const t = L; t.push(k); return t.length + '' + t.at(-1)", "return L.concat(k).length",
  "return [...L]", "return [k, ...L].length", "return Math.max(...L)", "return far(...L)", "return far.apply(null, L)", "const c = [...L]; c[0] = k; return c", "const [a, b, ...r] = L; r[0] = k; return [a, b, r]", "const t = L, [a, b = 1] = t; return [a, b, t.length]", "return new Uint8Array(L).join()", "return new Float64Array(L).join()", "return new Set(L).size", "return Array.from(L).length",
  "const t = L, u = t; if (rare) u[0] = k; return t[0]", "const t = L; return t === t && t !== L", "const o = { t: L }; if (rare) o.t[0] = k; return [o.t[0], o.t[i & 3]]", "const t = L; const f = () => t[i & 3]; if (rare) t[i & 3] = k; return f()", "const t = rare ? L : [1, 2, 3, 4, 5, 6, 7, 8, 9]; return t[i & 3]", "const t = L; try { if (rare) throw t; return t[1]; } catch (e) { e[1] = k; return t[1]; }",
  "const t = L; t.name = k; return [t.name, t[1], Object.keys(t).length]", "const t = L; return [typeof t, Array.isArray(t), t instanceof Array, k in t, t.hasOwnProperty(k)]", "const t = L; delete t[1]; return [t[1], 1 in t]", "const t = L; let s = ''; for (let r = 0; r < 3; r++) { s += t[r]; for (let j = 0; j < 2; j++) if (rare) t[r + 1] = j; } return s", "let t = L, s = ''; for (let r = 0; r < 3; r++) { s += t[r]; if (rare) t = ['n', 'e', 'w']; } return s",
  "const t = L; let s = ''; for (let r = 0; r < 3; r++) { s += t.includes(k); if (rare) Object.setPrototypeOf(t, { includes: () => 'other' }); } return s", "return (function (t = L) { if (rare) t[0] = k; return t[0]; })()", "return (function (t) { if (rare) arguments[0][0] = k; return t[0]; })(L)", "const t = L; for (const j in t) if (rare) t[j] = k; return t[1]", "return Object.freeze(L)[i & 3]",
  "const g = (function* () { const t = L; yield t[1]; if (rare) t[2] = k; yield t[2]; })(); return [...g]", "const t = L, it = t[Symbol.iterator](); it.next(); if (rare) t[1] = k; return it.next().value", "const t = L; return [...t.entries()][1]", "return String(L)", "return `${L}`.length", "return JSON.stringify(L)", "const t = L; t.length = 1; return [t[1], t[i & 3]]"];
const far = (...all) => all.length + "" + all[1];
for (const [name, item] of Object.entries(kinds)) {
  for (const n of name === "ints" || name === "texts" ? [3, 6, 8, 9, 45] : [5, 14]) {
    const lines = [];
    for (const body of bodies) {
      const f = fresh("k, i, rare, out, far", body.replace(/\bL\b/g, `[${upTo(n, item)}]`)), usual = /\[k\]|at\(k|slice\(k/.test(body) ? [0, 1, 2] : upTo(3, k => eval(item(k) + ""));
      for (let i = 0; i < 700; i++) show(() => f(usual[i % 3], i, false, [], far));
      const once = rare => keys.map((k, i) => show(() => f(k, i, rare, [], far))).join();
      lines.push([once(false), once(true), once(false)].reduce((h, s) => { for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }, 0));
    }
    console.log(name, n, lines.join());
  }
}

// Objects
const tables = [n => upTo(n, k => `w${k}: ${k}`), n => upTo(n, k => `${k}: "v${k}"`), n => upTo(n, k => `${k * 50 + 3}: ${k}`), n => upTo(n, k => (k & 1 ? `${k}: ${k}` : `w${k}: null`)), n => upTo(n, k => `${n - k}: ${k}`), n => upTo(n, k => `${k % 3}: ${k}`), n => [...upTo(n, k => `w${k}: ${k}`), "get g() { return this === self; }", "m() { return this; }"], n => ["__proto__: null", ...upTo(n, k => `w${k}: ${k}`)], n => ["__proto__: up", ...upTo(n, k => `${k}: ${k}`)]];
const names = [...keys, "toString", "__proto__", "constructor", "g", "m", "w0", "3", "53", 53, "up", 77, Symbol.iterator], up = { up: 1, get 77() { return Object.keys(this).length; }, set 1(v) { throw new Error(); } };
for (const table of tables) {
  for (const n of [2, 5, 9, 20, 70, 140]) {
    const lines = [];
    for (const body of ["return T[k]", "return k in T", "return T[k] || 0", "const t = T; if (rare) t[k] = 'set'; return t[k]", "const t = T, a = t[k]; if (rare) out.push(t), (out[0][k] = 1); return [a, t[k]]", "const t = T; let s = ''; for (let r = 0; r < 3; r++) { s += t[k]; if (rare) t[k] = r; } return s", "return Object.keys(T).join()", "return T", "const t = T; if (rare) delete t[k]; return [k in t, t[k]]",
      "const t = T, v = t[k]; if (rare && typeof v === 'function') { const r = v.call(t); if (r === t) r.w0 = 'by this'; } return t.w0", "const t = T; t[n] = k; return [t[k], Object.keys(t).length]", "const t = T; let s = ''; for (const j in t) s += j; return s", "return { ...T, 1: k }", "const t = T; return Object.hasOwn(t, k)"]) {
      const text = `({ ${table(n)} })`, f = fresh("k, rare, out, up, self, n", body.replace(/\bT\b/g, text)), own = Object.keys(fresh("up, self", "return " + text)(up)).map(k => (k >= 0 ? +k : k));
      for (let i = 0; i < 500; i++) show(() => f(own[i % 2], false, [], up, 0, n));
      const once = rare => names.map(k => show(() => f(k, rare, [], up, 0, n))).join();
      lines.push([once(false), once(true), once(false)].reduce((h, s) => { for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }, 0));
    }
    console.log(n, lines.join());
  }
}

// Lists of what is computed, and texts that are split
for (let n = 0; n <= 20; n++) {
  const f = fresh("a, out", `const l = [${upTo(n, k => ["a + " + k, "'s' + a", "a / 2", "{ a }", "null"][k % 5])}]; out.it = l; l.push(a); return l`), rest = fresh("a, out", `return ((...r) => (out.it = r))(${upTo(n, k => "a + " + k)})`), same = fresh("a, out", `return (out.it = [${upTo(n, k => k)}])`);
  const cut = fresh("i, out", `const l = "${upTo(n, k => "p" + k).join(" ")}".split(" "); if (i < 0) l[0] = i, (out.it = l); return [l[i], l.length, l[0]]`), each = fresh("i", `return "${"abcdefghijklmnopqrstuvwxyz".slice(0, n)}\\u4e16".split("")[i]`), out = {};
  for (let i = 0; i < 3000; i++) f(i, out), rest(i, out), same(i, out).pop(), cut(i % (n || 1), out), each(i % (n + 1));
  console.log(show(() => [f(3, out), rest(0.5, out), same(0, out), cut(1, out), cut(-1, out), cut(0, out), each(n), each(n + 1), each(0)]));
}

// What arrays inherit changes
const long = upTo(12, k => k * 2).join(), readers = ["return [L][k]", "return [L].includes(k)", "let s = 0; for (const v of [L]) s += v; return s", "return [L].slice(k).length", "return [L].map(v => v + 1)[1]", "return [...[L]].length", "return new Uint8Array([L])[1]", "return Math.max(...[L])", "return [L].join(k)", "return [L].at(k)"].map(it => fresh("k", it.replace("L", long)));
for (let i = 0; i < 3000; i++) for (const f of readers) f(i % 5);
const spoil = function () { if (Array.isArray(this) && this.length === 12) this[1] = 100; return this; };
for (const [key, how] of [[20, { get() { return spoil.call(this).length; } }], ["constructor", { get() { spoil.call(this); return Array; } }], [Symbol.iterator, { get() { spoil.call(this); return Array.prototype.values; } }], ["includes", { value() { return spoil.call(this)[1]; } }], ["join", { value() { return spoil.call(this)[1]; } }], ["at", { get() { spoil.call(this); return () => this[1]; } }]]) {
  const before = Object.getOwnPropertyDescriptor(Array.prototype, key);
  Object.defineProperty(Array.prototype, key, { ...how, configurable: true });
  let text = "";
  for (let round = 0; round < 300; round++) { text = ""; for (let j = 0; j < readers.length; j++) text += readers[j](1) + "," + readers[j](20) + ";"; }
  if (before) Object.defineProperty(Array.prototype, key, before);
  else delete Array.prototype[key];
  console.log(text, readers.map(f => f(1)).join());
}
