// A type that is written around a function does not keep it from its name.
interface Shape {}
const a = class {} as any, b = <any>function () {}, c = (() => {})!, d = class implements Shape {};
const o = { p: (() => {}) as any, ["q"]: (() => {}) as any };
class K {
  f = (() => {}) as any;
  static s = class {} as any;
}
const given = (e = (() => {}) as any, { f = (() => {})! } = {} as any) => [e.name, f.name];
console.log(a.name, b.name, c.name, d.name, o.p.name, o.q.name, new K().f.name, K.s.name, given().join());
try {
  (d as any)();
} catch (e: any) {
  console.log(e.message);
}
export default (() => {}) as any;
import itself, { Merged } from "./names-behind-types.ts";
console.log(itself.name);

// What is imported may be a type.
const Merged = 1;
console.log(Merged);
console.log((eval as any)("typeof Merged"));

class Overloaded {
  #m(): number;
  #m(a?: any) {
    return a ?? 1;
  }
  static #s(): number;
  static #s() {
    return 2;
  }
  sum = this.#m() + Overloaded.#s();
}
console.log(new Overloaded().sum);
const holder = { v: 4, get() { return this.v; } } as { v?: number; get?(): number };
console.log((holder?.get!)(), delete holder?.v!, holder.v);
