class A {}
class B extends A {}
function F() {}
const a = new A(), f = new F();
const test = () => [a instanceof A, f instanceof F, {} instanceof A, a instanceof B].join();
let last;
for (let i = 0; i < 20000; i++) last = test();
console.log(last);
Object.defineProperty(F, Symbol.hasInstance, { value: () => false });
console.log(test());
Object.setPrototypeOf(B, { [Symbol.hasInstance]: () => true });
console.log(test());
Object.defineProperty(A, Symbol.hasInstance, { value: v => v !== a });
console.log(test());
const k = Symbol("k"), other = Symbol("k");
const o = { [k]: 1, [other]: 2 };
const get = (x, key) => x[key];
let sum = 0;
for (let i = 0; i < 20000; i++) sum += get(o, k);
console.log(sum, get(o, other), get(o, "k"), get([5], 0));
