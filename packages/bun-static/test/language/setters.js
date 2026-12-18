class Base {
  set value(x) {
    console.log("inherited");
  }
}
class Derived extends Base {}

const o = new Derived();
o.value = process.argv.length;
Object.defineProperty(Derived.prototype, "value", { value: 0, writable: true });
o.value = 1;
console.log(o.value);
