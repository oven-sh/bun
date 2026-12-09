// `instanceof` among what is no object, while the class, its heirs and its objects change.
const forms = {
  jump: "if (v instanceof C) return 'y' + v.a + v.b; return 'n';",
  not: "if (!(v instanceof C)) return 'n'; return 'y' + v.b + v.a;",
  loop: "let n = 0; while (v instanceof C && n < 3) { n++; v = v.b; } return 'l' + n + typeof v;",
  until: "let n = 0; do { n++; v = v === null || v === undefined ? 0 : v.b; } while (v instanceof C && n < 3); return 'u' + n;",
  asked: "const is = x => x instanceof C; return is(v) ? 'y' + v.a : is(v) + '';",
  value: "const r = v instanceof C; return r + '' + (r ? v.a : '');",
  write: "if (v instanceof C) { v.a = v.a; return 'w' + v.a; } return 'n';",
  both: "return v instanceof C || v instanceof D ? 'y' + v.a : 'n';",
};
const changes = {
  none: () => [],
  grown: (C) => [Object.assign(new C(7, 8), { c: 9 })],
  shrunk: (C) => { const o = new C(7, 8); delete o.a; return [o]; },
  bare: (C) => [Object.create(C.prototype)],
  heir: (C) => { class E extends C {} return [new E(5, 6)]; },
  below: (C) => [Object.create(new C(3, 4))],
  moved: (C, D, all) => (Object.setPrototypeOf(all[1], D.prototype), []),
  adopted: (C) => [Object.setPrototypeOf({ a: 1, b: 2 }, C.prototype)],
  above: (C, D) => (Object.setPrototypeOf(D.prototype, C.prototype), []),
  replaced: (C) => (C.prototype = {}, [new C(1, 1)]),
  noProto: (C) => (C.prototype = 3, []),
  hasInstance: (C) => (Object.defineProperty(C, Symbol.hasInstance, { value: v => typeof v === "number" }), []),
  inherited: (C) => (Object.setPrototypeOf(C, { [Symbol.hasInstance]: v => v === null }), []),
  proxy: (C) => [new Proxy(new C(2, 2), {}), new Proxy({}, { getPrototypeOf: () => C.prototype })],
  array: (C) => [Object.setPrototypeOf([1, 2], C.prototype)],
  closure: (C) => [Object.setPrototypeOf(() => 1, C.prototype)],
  frozen: (C, D, all) => (Object.freeze(all[1]), []),
  getter: (C, D, all) => (Object.defineProperty(all[1], "a", { get: () => "g", set() {} }), []),
  many: (C) => { const o = new C(1, 2); for (let i = 0; i < 40; i++) o["k" + i] = i; return [o]; },
};
for (const [form, body] of Object.entries(forms)) {
  const line = [];
  for (const [name, change] of Object.entries(changes)) {
    const [C, D] = new Function("function C(a, b) { this.a = a; this.b = b; } function D(a) { this.a = a; } return [C, D]; // " + form + name)();
    const ask = new Function("C", "D", "return function ask(v) { " + body + " } // " + name)(C, D);
    const all = [1, new C(1, new C(2, null)), "s", new C("x", 2.5), null, new D(4), undefined, new C(0, new D(1)), 2.5, Symbol.iterator, true];
    const round = () => all.map(v => { try { return ask(v); } catch (e) { return e.name; } }).join();
    let before = "";
    for (let i = 0; i < 60; i++) before = round();
    all.push(...change(C, D, all));
    const after = round();
    let last = after;
    for (let i = 0; i < 60; i++) last = round();
    line.push(name + " " + (before === after ? "same" : after) + (last === after ? "" : " THEN " + last));
  }
  console.log(form + ": " + line.join("; "));
}
