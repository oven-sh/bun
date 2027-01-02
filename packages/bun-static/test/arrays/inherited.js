// Changes to what arrays inherit, in a program that may also replace the global `Array`.
const one = process.argv.length - 1;

const marked = [one];
marked.__defineGetter__(2, () => "got");
console.log(marked.join());

Array.prototype[1] = "above";
console.log([one, , one][1]);
delete Array.prototype[1];

let stores = 0;
for (const n of [0, 1, 2]) Object.defineProperty(Array.prototype, n, { set: () => stores++, configurable: true });
const doubled = [one, 2, 3].map(x => 2 * x);
for (const n of [0, 1, 2]) delete Array.prototype[n];
console.log(doubled.join(), stores);

Array.prototype[Symbol.isConcatSpreadable] = false;
console.log([one, 2].concat([3, 4]).length);
delete Array.prototype[Symbol.isConcatSpreadable];

class Base {
  constructor(a, b) {
    this.sum = a + b;
  }
}
const heirs = [class extends Base {}, Base];
const { values } = Array.prototype;
Array.prototype[Symbol.iterator] = function* () {};
const { sum } = new heirs[one - 1](one, 2);
Array.prototype[Symbol.iterator] = values;
console.log(sum);

const custom = Symbol.for("nodejs.util.inspect.custom");
Object.defineProperty(Array.prototype, custom, { value: () => "custom", configurable: true });
console.log(Bun.inspect([one]));
delete Array.prototype[custom];
console.log(Bun.inspect([one]));

if (one > 1) globalThis.Array = null;
