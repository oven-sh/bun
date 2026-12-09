const base = { who() { return "base"; }, get size() { return 1; } };
const make = n => ({
  __proto__: base,
  plain() { return n; },
  who() { function inner() {} inner(); return super.who() + n; },
  late() { function inner() {} const s = super.size; inner(); return s; },
  arrow() { return (() => super.who())(); },
  byEval() { return eval("super.who()"); },
  inParameter(a = super.size) { return a; },
  *each() { yield super.who(); },
  async later() { return super.who(); },
  1() { return "one"; },
  "two words"() { return 2; },
  plain2: 5,
  plain2() { return 6; },
  nested() { return { __proto__: { who: () => "other" }, who() { return super.who(); } }.who(); },
  inClass() { return new (class { [super.who()] = 1; })(); },
});
const twice = { get a() { return 1; }, a() { return 2; } };
const own = { __proto__() { return 3; } };
let sum = 0;
for (let i = 0; i < 3000; i++) {
  const o = make(i);
  sum += o.plain() + o.who().length + o.late() + o.arrow().length + o.inParameter() + o.plain2() + o[1]().length + o["two words"]();
}
const o = make(7);
console.log(sum, o.byEval(), [...o.each()][0], o.nested(), Object.keys(o.inClass())[0], Object.keys(o).join());
console.log(JSON.stringify(Object.getOwnPropertyDescriptor(o, "plain")), o.plain.name, o[1].name, "prototype" in o.plain, twice.a(), Object.keys(own)[0], own.__proto__());
class A { m() { return "A"; } static s() { return "sA"; } }
class B extends A { m() { function f() {} f(); return super.m(); } static s() { return super.s(); } #p() { return super.m(); } p() { return this.#p(); } get g() { return super.m(); } }
console.log(new B().m(), B.s(), new B().p(), new B().g);
o.later().then(v => console.log(v));
