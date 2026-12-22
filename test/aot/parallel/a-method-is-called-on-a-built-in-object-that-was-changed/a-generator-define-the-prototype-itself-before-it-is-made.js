// Under: --aot-testing=CheckProofsAtRunTime --aot-check=Validate: a belief about what a call on a built-in object enters shows first as a false proof about what the call gives
let calls = 0;
function anyOf(a, b) {
  return process.argv.length > 90 ? a : b;
}
const own = function () {
  calls++;
  return "own";
};
function* steps() {
  for (;;) yield 3;
}
Object.defineProperty(steps, "prototype", { value: { next: own } });
const made = steps();
function sum() {
  let s = 0;
  for (let i = 0; i < 8; i++) s = s + typeof made.next();
  return s;
}
let last;
for (let t = 0; t < 100; t++) last = sum();
console.log(last, typeof last, calls);
