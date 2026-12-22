// A loop inside a loop sums products of elements and counts in a variable of the module, which a setter adds to as well.
// Flags: --aot-harden=proof-checks
let count = 0;
function products(first, second, size, kind) {
  let total = 0,
    start = BigInt(count);
  const out = [];
  for (let j = 0; j < size; j++) {
    let sum = 0,
      k = 0;
    for (;;) {
      sum += first[k] * second[k * size + j];
      if (k >= size - 1) break;
      if (kind > 3) count++;
      k++;
    }
  }
  return [total, out];
}
const held = JSON.parse("[]");
held[2] = products;
const counted = JSON.parse("[]");
if (counted[1])
  Object.defineProperty(counted[1], JSON.parse("3"), {
    get() {
      return;
    },
    set(value) {
      count += 7;
    },
  });
console.log(JSON.stringify(held[JSON.parse("2")]([1, 2], [3, 4, 5, 6], 2, 4)), count);
