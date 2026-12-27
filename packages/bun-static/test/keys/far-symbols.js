// Each symbol is a key of two shapes. Under the inspector, symbols soon go on the heap.
const all = [];
for (let n = 0; n < 80_000 * process.argv.length; n++) {
  const [a, b] = [{}, {}];
  for (let k = 0; k < 5; k++) {
    const key = Symbol();
    a[key] = b[key] = [k];
  }
  all[n % 50] = [a, b];
}
console.log(all.length);
