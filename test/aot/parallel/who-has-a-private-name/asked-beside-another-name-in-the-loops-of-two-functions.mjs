// One function asks for two private names in its loop, another for one of them. Each name has its own holders.
// Flags: --aot-threads=1
class A {
  #x = 1;
  static B = class extends A {
    #y = 1;
    static f(list) {
      let c = "";
      for (const o of list) {
        c += #y in o ? "y" : "-";
        c += #x in o ? "x" : "-";
      }
      return c;
    }
    static g(list) {
      let c = "";
      for (const o of list) c += #x in o ? "x" : "-";
      return c;
    }
  };
}
class B1 extends A.B {}
class B2 extends A.B {}
class E extends B1 {}
class F extends B2 {}
class C extends A {}
class G extends C {}
class P {
  p = 1;
}
class Q {
  q = 2;
}
const list = [new G(), new E(), new P(), new Q()];
console.log(new F(), A.B.f(list), A.B.g(list));
