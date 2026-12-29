// What lies above each class is also read or stored under a key that nobody knows, so its methods are called behind guards.
class A {
  m(...rest) {
    return [this === undefined, ...rest];
  }
  static s(...rest) {
    return [this === undefined, ...rest];
  }
}
class B extends A {
  read(key) {
    return super[key]("read")[0];
  }
  tagged(key) {
    return super[key]`x`[0];
  }
  asComma() {
    return (0, super.m)(1, 2);
  }
  asConst() {
    const f = super.m;
    return f(3);
  }
  asArrow() {
    return (() => (0, super.m)(4))();
  }
  async asAwaited() {
    await null;
    return (0, super.m)(5);
  }
  *asYielded() {
    yield (0, super.m)(6);
  }
  asOptional() {
    return (0, super.m)?.(7);
  }
  asSpread() {
    return (0, super.m)(...[8, 9]);
  }
  asTemplate() {
    return (0, super.m)`x${10}`.length;
  }
  inLoop() {
    let sum = 0;
    for (let i = 0; i < 100; i++) sum += (0, super.m)(i)[1];
    return sum;
  }
  asMethod() {
    return super.m(11);
  }
  static asComma() {
    return (0, super.s)(12);
  }
  static read(key) {
    return super[key](13);
  }
}
function Old() {}
Old.prototype.m = function () {
  return this === globalThis || this === undefined;
};
class OfOld extends Old {
  read(key) {
    return super[key]();
  }
  asComma() {
    return typeof (0, super.m)();
  }
}

const b = new B();
async function all() {
  console.log(b.read("m"), b.tagged("m"), B.read("s"));
  console.log(b.asComma(), b.asConst(), b.asArrow(), await b.asAwaited(), b.asYielded().next().value);
  console.log(b.asOptional(), b.asSpread(), b.asTemplate(), b.inLoop(), b.asMethod(), B.asComma());
  console.log(new OfOld().read("m"), new OfOld().asComma());
}
await all();
A.prototype.m = function (...rest) {
  return [this === undefined, "another", ...rest];
};
console.log(b.asComma(), b.asConst(), b.asArrow(), b.asMethod());
Object.setPrototypeOf(B.prototype, { m: () => ["yet", "another"] });
console.log(b.asComma(), b.asConst(), b.asArrow(), b.asMethod());
