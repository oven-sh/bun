// Names that are computed, from texts that come from anywhere
const show = f => { try { return JSON.stringify(f()) ?? "undefined"; } catch (e) { return e.name + ": " + e.message; } };
const many = (n, f) => { let last; for (let i = 0; i < n; i++) last = f(i); return last; };
let made = 0;
const fresh = (args, body) => new Function(args, body + " // " + made++);
const anew = s => ["<", s.slice(0, 1), s.slice(1), ">", ""].join("").slice(1, -1), inParts = s => (s + "-".repeat(40)).slice(0, s.length), rope = s => s.slice(0, 20) + s.slice(20);

const names = ["a", "ab", "abc", "abcd", "abcdefg", "abcdefgh", "abcdefghi", "abcdefghijklmno", "abcdefghijklmnop", "abcdefghijklmnopq", "x".repeat(31), "x".repeat(32), "x".repeat(33), "y".repeat(200), "é", "éa", "世", "世界a",
  "a\0", "a\0\0", "\0", "", "0", "1", "01", "-1", "4294967295", "length", "toString", "__proto__", "constructor", "abcdefgH", "Abcdefgh", "abcdefghijklmnoP", "abcdXfgh", "abcdefghXjklmnop", "abcdefghijklmnopQ"];
const wide = s => ("世" + s).slice(1);
const holders = [l => Object.fromEntries(l.map((k, i) => [k, i])), l => Object.assign(Object.create(null), Object.fromEntries(l.map((k, i) => [k, i]))), l => Object.create(Object.fromEntries(l.map((k, i) => [k, i]))),
  l => { const o = Object.fromEntries(l.map((k, i) => [k, i])); o.gone = 1; delete o[l[0]]; return o; }, l => Object.freeze(Object.fromEntries(l.map((k, i) => [k, i]))),
  l => Object.defineProperties({}, Object.fromEntries(l.map((k, i) => [k, { get: () => "g" + i, set() {}, enumerable: true }]))), l => Object.fromEntries([...l, ...Array.from({ length: 150 }, (_, i) => "w" + i)].map((k, i) => [k, i]))];
const bodies = ["return o[l[i]]", "return l[i] in o", "return Object.hasOwn(o, l[i])", "return o.hasOwnProperty(l[i])", "o[l[i]] = i; return o[l[i]]", "'use strict'; return o[l[i]] = (o[l[i]] | 0) + 1", "return Reflect.get(o, l[i])",
  "const { [l[i]]: v } = o; return v", "return Object.keys({ [l[i]]: 1, z: 2 })", "const r = {}; r[l[i]] = 1; return Reflect.ownKeys(r)", "return o[l[i].slice(0)]", "return o[(l[i] + '|').slice(0, -1)]", "return o['' + l[i]]",
  "let s = 0; for (const k of l) if (k in o) s++; return s", "const k = l[i]; if (i & 1) return o[k]; return [o[k]]"];
for (const [h, holder] of holders.entries()) {
  for (const body of bodies) {
    const by = fresh("o, l, i", body), has = names.filter((_, i) => i % 3 !== 1), o = holder(has.slice(0, 7)), some = Array.from({ length: 16 }, (_, i) => anew(names[i % 9]));
    many(2500, i => show(() => by(o, i % 50 === 0 ? some.map(anew) : some, i & 15)));
    console.log(h, [anew, inParts, rope, wide, s => s].map(way => { const it = holder(has), l = names.map(way); return [0, 1, 2].map(() => l.map((_, i) => show(() => by(it, l, i)).slice(0, 24)).join()).join(";") + (l.join() === names.join()); })
      .filter((line, i, all) => i === 0 || line !== all[0]).join("|"));
  }
}

// What holds the text stays as it is
const t = { k0: 0, k1: 1, k2: 2, k3: 3, k4: 4 }, key = i => "k" + (i & 3);
const after = ["return t[o.a]", "const k = o.a; o.a = 5; return t[k]", "const k = o.a; delete o.a; o.b = 6; return t[k]", "const k = o.a; o.c = 1, o.d = 2, o.e = 3, o.f = 4, o.g = 5, o.h = 6; return t[k]", "const k = o.a; p.a = 7; return t[k]",
  "const k = o.a; f(o); return t[k]", "const k = l[0]; l[0] = 8; return t[k]", "const k = l[0]; l.length = 0; return t[k]", "const k = l[0]; l.unshift(9); return t[k]", "const k = l[0]; m[0] = 10; return t[k]", "const k = l[0]; l.pop(); return t[k]",
  "const k = l[0]; l.reverse(); return t[k]", "const k = l[0]; f(l); return t[k]", "t[o.a] = (o.a = 11, 1); return 0", "t[l[0]] = (l[0] = 12, 1); return 0", "t[l[0]] = l.shift().length; return 0", "return t[o.a] + t[o.a] + t[l[0]]",
  "let s = 0; for (let n = 0; n < 5; n++) { s += t[o.a]; if (n === 3) o.a = 'k4'; } return s", "let s = 0; const k = o.a; for (let n = 0; n < 5; n++) { s += t[k]; o.a = n; } return s",
  "let s = 0; for (const k of l) { l[0] = 13; s += t[k]; } return s", "let s = 0; for (const k of l) { s += t[k]; l.length = 1; } return s", "const k = o.a; Object.freeze(o); return t[k]", "const k = o.a; [o.a, o.z] = [o.z, o.a]; return t[k]",
  "const k = l.pop(); return t[k]", "const k = l[0]; l.fill(14); return t[k]", "const k = l[0]; l.sort(); return t[k]", "const k = o.a; Object.assign(o, { a: 15 }); return t[k]", "const k = o.a; o['a' + ''.slice(i)] = 16; return t[k]"];
for (const body of after) {
  const by = fresh("t, o, p, l, m, f, i", body), one = i => { const o = { a: key(i), z: 0 }, l = [key(i), key(i + 1)]; return [by({ ...t }, o, o, l, l, it => (Array.isArray(it) ? (it[0] = 17) : (it.a = 18)), i), o, l]; };
  console.log(show(() => many(6000, one)), show(() => one(1)));
}
for (const make of [i => Object.freeze({ a: key(i) }), i => Object.defineProperty({}, "a", { value: key(i), enumerable: true }), i => Object.create({ a: key(i) }), i => ({ get a() { return key(i); } }), i => new (class { a = key(i); })(),
  i => Object.assign(Object.create(null), { a: key(i) }), i => Object.assign([], { a: key(i) }), i => Object.assign(() => {}, { a: key(i) }), i => /(?<a>k\d)/.exec("-" + key(i)).groups, i => JSON.parse(`{"a":"${key(i)}"}`)]) {
  const by = fresh("t, o", "return t[o.a]"), kept = Array.from({ length: 8 }, (_, i) => make(i));
  console.log(many(6000, i => by(t, i & 8 ? make(i) : kept[i & 7])), kept.map(o => o.a + Object.isFrozen(o) + show(() => Object.getOwnPropertyDescriptor(o, "a"))).join());
}
for (const make of [i => Object.freeze([key(i)]), i => /k\d/.exec("-" + key(i)), i => (key(i) + ",x").split(","), i => (function () { return arguments; })(key(i)), i => Object.seal([key(i)]), i => (s => s)`k1`, i => new (class extends Array {})(key(i), 1),
  i => Object.defineProperty([0], 0, { value: key(i), writable: false }), i => Object.keys({ [key(i)]: 1 }), i => [...new Set([key(i)])], i => ["k2"]]) {
  const by = fresh("t, l", "return t[l[0]]"), kept = Array.from({ length: 8 }, (_, i) => make(i));
  console.log(many(6000, i => by(t, i & 8 ? make(i) : kept[i & 7])), kept.map(l => l[0] + l.length + Object.isFrozen(l) + show(() => Object.getOwnPropertyDescriptor(l, 0))).join());
}

// Many names in few places
const crowd = Array.from({ length: 5000 }, (_, i) => "n" + i.toString(36)), tables = Array.from({ length: 100 }, (_, k) => Object.fromEntries(crowd.slice(50 * k, 50 * k + 50).map((n, i) => [n, 50 * k + i])));
const look = fresh("o, l, i", "return o[l[i]]");
for (let round = 0; round < 4; round++) { const l = crowd.map(anew); let sum = 0, none = 0; for (let n = 0; n < 3; n++) for (let i = 0; i < 5000; i++) (sum += look(tables[(i / 50) | 0], l, i)), (none += look(tables[(i + 50) / 50 % 100 | 0], l, i) === undefined); console.log(sum, none); }

// Compared
for (const n of [3, 9, names.length]) {
  const cases = names.slice(0, n), chosen = fresh("x", `switch (x) { ${cases.map((c, i) => `case ${JSON.stringify(c)}: return ${i};`).join(" ")} default: return -1; }`), same = fresh("x, y", "return x === y"), loosely = fresh("x, y", "return x != y");
  const each = cases.map(c => fresh("x", `return x === ${JSON.stringify(c)}`)), map = new Map(cases.map((c, i) => [c, i])), set = new Set(cases.map(anew)), get = fresh("m, x", "return m.get(x)"), has = fresh("m, x", "return m.has(x)"), put = fresh("m, x", "return m.set(x, 1).size");
  many(5000, i => { const x = anew(names[i % n]); chosen(x), same(x, anew(names[(i >> 1) % n])), loosely(x, names[(i >> 1) % n]), each[i % n](x), each[(i + 1) % n](x), get(map, x), has(set, x), put(new Map(), x); });
  console.log([anew, inParts, rope, wide, s => s].map(way => names.map(way).map((x, i) => [chosen(x), each.map(f => +f(x)).join(""), names.map(y => +same(x, anew(y)) + 2 * loosely(x, wide(y))).join(""), get(map, x), has(set, x), put(new Map(map), x)].join()).join(";"))
    .filter((line, i, all) => i === 0 || line !== all[0]).join("|"));
  console.log([5, null, undefined, {}, ["a"], new String("a"), Symbol.iterator, 0n].map(x => show(() => [chosen(x), same(x, "a"), loosely(x, "a"), each[0](x), get(map, x), has(set, x)])).join("|"));
  for (const c of cases.slice(0, 3)) map.delete(anew(c)), set.delete(c);
  console.log(names.map(anew).map(x => [get(map, x), has(set, x)].join()).join(";"));
}
