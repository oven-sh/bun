// Only the weak entries of symbols lead to these objects of the engine, and memory gets short during a search for unused symbols.
import vm from "node:vm";

const box = vm.runInThisContext(`(value => new (class { value = value })())${" ".repeat(process.argv.length)}`);
const [table, keys, kept] = [new WeakMap(), [], []];
let wrong = 0;
for (let n = 0; n < +process.argv[2]; n++) {
  // A chain takes the search several collections.
  let key = (keys[n % 64] = Symbol());
  for (let k = 0; k < 4; k++) table.set(key, [[new Array(300).fill((key = Symbol()))]]);
  table.set(key, box(n));
  kept.push(new Array(600).fill(n));

  const earlier = Math.max(n - 63, 0);
  key = keys[earlier % 64];
  for (let k = 0; k < 4; k++) key = table.get(key)[0][0][0];
  if (table.get(key).value !== earlier) wrong++;
}
console.log(wrong, kept.length);
