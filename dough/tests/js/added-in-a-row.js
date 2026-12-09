// Members that are added one after the other
const fresh = (args, body) => new Function(args, body), upTo = (n, f) => Array.from({ length: n }, (_, k) => f(k));
const show = f => { try { return JSON.stringify(f(), (k, v) => (v === undefined ? "undefined" : typeof v === "function" ? "f" : v instanceof Map ? "map" : v)); } catch (e) { return e.name + JSON.stringify(e.seen); } };
const filler = upTo(16, k => `if (a === -${k + 50}) out.n += a * ${k};`).join(" ");
const values = ["a", "b", "0", "null", "undefined", "true", "a + 1", "a * 0.5", "[]", "{}", "[a, b]", "() => a", "new Map()", "'s'", "this.p0", "b.x", "look(this)", "Object.keys(this).length", "JSON.stringify(this).length", "b.thrower(this)", "a || 1", "({ ...this })", "'p1' in this", "typeof this.p9", "late(this)"];
const look = o => { let s = ""; for (const k in o) s += k; return s; }, sum = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
let seed = 7;
const next = n => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) >> 8) % n;
for (const count of [2, 3, 5, 8, 9, 13, 17, 30, 33, 45, 70]) {
  const lines = [];
  for (let turn = 0; turn < 8; turn++) {
    const picks = upTo(count, k => values[turn < 2 ? next(6) : next(k % 4 === 3 ? values.length : 14)]), sets = picks.map((v, k) => `this.p${k} = ${v};`).join(" "), out = { n: 0 };
    let how = 0;
    const late = o => (how === 1 ? Object.preventExtensions(o) : how === 2 ? (o.extra = 1) : how === 3 ? delete o.p0 : how === 4 ? Object.defineProperty(o, "p" + (count - 1), { value: "fixed" }) : 0, how);
    const good = { x: 1, thrower: () => 2 }, bad = { x: 1, thrower(o) { throw Object.assign(new Error(), { seen: Object.keys(o) }); } };
    const ways = [`return class { constructor(a, b) { ${filler} ${sets} } }`, `return function (a, b) { ${filler} ${sets} }`, `return class extends class { constructor(a) { this.base = a; } } { constructor(a, b) { super(a); ${filler} ${sets} } }`, `function init(a, b) { ${filler} ${sets} } return function (a, b) { init.call(this, a, b); this.last = 1; }`,
      `function Node() {} function make(a) { ${filler} return new Node(); } return function (a, b) { const self = make(a); ${sets.replace(/this/g, "self")} return self; }`, `return class { ${picks.map((v, k) => `p${k} = ${v.replace(/\ba\b/g, "out.n").replace(/\bb\b/g, "out.b")};`).join(" ")} }`];
    for (const way of ways) {
      const C = fresh("out, look, late", way)(out, look, late), make = (a, b) => ((out.b = b), new C(a, b));
      how = 0;
      for (let i = 0; i < 400; i++) out.it = make(i, good);
      let text = "";
      for (how = 0; how < 5; how++) for (const [a, b] of [[1, good], [0.5, good], ["s", good], [2 ** 31 - 1, good], [1, bad], [1, null], [1, { thrower: good.thrower, x: 2 }]]) text += show(() => make(a, b));
      how = 0;
      if (C.toString().startsWith("function")) for (const self of [{}, Object.create(C.prototype), Object.freeze({}), Object.assign(Object.create(C.prototype), { p1: 0 }), [], Object.create({ set p1(v) { this.got = Object.keys(this); } })]) text += show(() => (C.call(self, 1, good), self));
      Object.defineProperty(C.prototype, "p1", { set(v) { this.viaSetter = Object.keys(this).length; }, configurable: true });
      text += show(() => make(1, good));
      lines.push(sum(text));
    }
  }
  console.log(count, lines.join());
}

// With other ways in between
const between = ["if (k & 1) continue;", "if (k & 1) break;", "if (k & 1) return l;", "if (k & 1) throw o;", "if (k & 1) o.c = 1;", "if (k & 1) o.c = 1; else o.c = 2;", "if (k & 1) o.c = 1; else o.d = 2;", "o.c = k & 1 ? 1 : 's';", "o.c = (k & 1) || 5;", "for (let j = 0; j < (k & 3); j++) n += j;", "for (let j = 0; j < 3; j++) { if (k & 1) continue outer; n++; }",
  "try { if (k & 1) throw 1; o.c = 1; } catch { n++; }", "try { if (k & 1) continue; } finally { n++; }", "switch (k & 3) { case 0: continue; case 1: o.c = 1; break; case 2: n++; default: o.c = 2; }", "if (skip(k)) continue;", "n += other.a === undefined ? 1 : 2;", "n += 'a' in other ? 1 : 2;", "other.z = k;", "if (((v) => { if (v & 1) return true; n++; return false; })(k)) continue;"];
for (const text of between) {
  for (const first of ["o.a = k;", "if (k & 2) o.a = k; else o.a = 0;", "o.a = k; o.a2 = 1;"]) {
    const f = fresh("l, from, skip, alias", `let n = 0; outer: for (let at = 0; at < l.length; at++) { const o = l[at], k = from + at, other = alias ? o : l[0]; ${first} ${text} o.b = n; o.e = k; } return l;`), Node = fresh("", "return function Node() {}")();
    const run = (from, alias, make) => { const l = [make(), make(), make(), make()]; try { f(l, from, k => k & 1, alias); } catch {} return l; };
    for (let i = 0; i < 1500; i++) run(i, i & 8, () => new Node());
    console.log(sum(show(() => [0, 1, 2, 3].map(from => [run(from, 0, () => new Node()), run(from, 1, () => new Node()), run(from, 1, () => ({})), run(from, 0, () => Object.create(Node.prototype))]))));
  }
}
