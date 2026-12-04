// Two functions ask for one private name in their loops, and some classes that have the name are never constructed.
// Flags: --aot-threads=1
class A {
  #x = 1;
  static f(list) {
    let c = 0;
    for (const o of list) if (#x in o) c++;
    return c;
  }
  static g(list) {
    let c = 0;
    for (const o of list) if (#x in o) c += 2;
    return c;
  }
}
class B extends A {}
class C extends A {}
class E extends B {}
class F extends C {}
class P {
  p = 1;
}
class Q {
  q = 2;
}
const list = [new E(), new P(), new Q()];
console.log(new F(), A.f(list), A.g(list));
