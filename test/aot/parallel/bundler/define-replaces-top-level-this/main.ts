// Flags: --define=this=globalThis --define=OWN=this.own
// Reference: bun build --compile
// Only the `this` of a file is replaced, and a value names the `this` of its place.
import umd from "./umd.cjs";
declare const OWN: number;
class Owner {
  own = 1;
  read() {
    return [OWN, this.own];
  }
}
console.log(typeof this, (() => (this as any).fromUmd)(), JSON.stringify(umd), new Owner().read());
