// default, open
// Loops whose objects are on the stack or are used again at once, so that they only allocate storage.
import { readFileSync } from "node:fs";
const [rounds, keys] = [1e6 * process.argv.length, ["a", "b", "c", "d"].map(key => key + process.argv.length)];
const source = Object.fromEntries(keys.map(key => [key, 1]));
function repeat(name, work) {
  let sum = 0;
  for (let n = 0; n < rounds; n++) sum += work(3 + (n & 3));
  if (!sum || parseInt(readFileSync("/proc/self/status", "latin1").split("VmHWM:")[1]) > 120e3) console.log(name);
}
repeat("a sparse array", n => {
  const a = [];
  return ((a[n * 100000] = 1), a.length);
});
repeat("a computed key", n => ({ [keys[n & 3]]: n })[keys[0]] ?? 1);
repeat("a symbol", n => {
  const key = Symbol(keys[0].repeat(20) + n);
  return { [key]: n }[key];
});
repeat("a copy", n => ({ ...source })[keys[n & 3]]);
repeat("a frozen object", n => Object.freeze({ n }).n);
repeat("a list", n => {
  const a = [];
  while (a.length < 10 * n) a.push(n);
  return (a.shift(), a.length);
});
repeat("a typed array", n => new Float64Array(10 * n).length);
repeat("a map", n => new Map().set(n, 1).set(-n, 2).size);
console.log("done");
