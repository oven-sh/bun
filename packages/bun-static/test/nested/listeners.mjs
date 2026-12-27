// The library asks a collection which of these targets only the signal has. Only their listeners lead to the objects of the engine.
import vm from "node:vm";

const box = vm.runInThisContext(`(value => new (class { value = value })())${" ".repeat(process.argv.length)}`);
const [controller, kept] = [new AbortController(), []];
let sum = 0;
for (let n = 0; n < +process.argv[2]; n++) {
  const [target, held] = [new EventTarget(), n % 50 || box(n)];
  target.addEventListener("add", () => (sum += held.value), { signal: controller.signal });
  if (n % 100 === 0) kept.push(target);
}
for (const target of kept) target.dispatchEvent(new Event("add"));
controller.abort();
for (const target of kept) target.dispatchEvent(new Event("add"));
console.log(sum);
