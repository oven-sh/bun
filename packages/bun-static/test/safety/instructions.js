// Changes to built-ins do not get into what the runtime trusts.

const ADDER = Buffer.from("AGFzbQEAAAABBwFgAn9/AX8DAgEABwcBA2FkZAAACgkBBwAgACABags=", "base64");
let round = process.argv.length;
function check() {
  const pattern = new RegExp(`(a|[b-dあ])+(?:${"k|lm|n|op|".repeat(4)})x{0,${++round}}${"😀".repeat(30)}`);
  const sum = new Function("n", `let s = ${round}; for (let i = 0; i < n; i++) s += (() => i * n)(); return s`);
  const { add } = new WebAssembly.Instance(new WebAssembly.Module(ADDER)).exports;
  console.log(`${pattern.test("abあlm" + "😀".repeat(40))} ${sum(4)} ${add(round, 300)}`);
}
const spoiled = x => (typeof x === "number" ? 1e7 : x);

const { push } = Array.prototype;
Array.prototype.push = function (...items) {
  return push.apply(this, items.map(spoiled));
};
check();
Array.prototype.push = push;

Object.defineProperty(Int32Array, Symbol.species, { value: Int8Array });
check();

const steps = Object.getPrototypeOf([].values());
const { next } = steps;
steps.next = function () {
  const { value, done } = next.call(this);
  return { value: spoiled(value), done };
};
check();
steps.next = next;

for (const key of [5, 20, 66]) Object.defineProperty(Array.prototype, key, { get: () => 1e8, set() {} });
Object.defineProperty(Object.prototype, "code", { get: () => "a", set() {} });
check();
