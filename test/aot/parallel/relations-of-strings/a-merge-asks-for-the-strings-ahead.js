// A merge prefetches the strings that it is about to compare. What lies ahead may be anything.
// Flags: --compile-exec-argv=--useJSThreads
// STATISTIC: ArraysPrefetchedByLoops >= 2
function mergeSort(from, to, low, high) {
  if (high - low < 2) return;
  const middle = (low + high) >> 1;
  mergeSort(to, from, low, middle);
  mergeSort(to, from, middle, high);
  for (let i = low, j = middle, k = low; k < high; k++) to[k] = j === high || (i < middle && from[i] <= from[j]) ? from[i++] : from[j++];
}
function merge(left, right) {
  const merged = [];
  for (let i = 0, j = 0; i < left.length && j < right.length; ) merged.push(left[i] < right[j] ? left[i++] : right[j++]);
  return merged;
}
const hashOf = list => Bun.hash(list.join());
const digits = Array.from({ length: 6000 }, (_, i) => (i * 7919) % 10007).join("");
const wide = [digits, "€"].join("");
const strings = () => Array.from({ length: 20000 }, (_, i) => [digits.slice(i, i + 9), wide.slice(i, i + 5), String(i), digits.slice(i, i + 20) + digits.slice(0, 600)][i % 4]);

const sorted = strings();
mergeSort(sorted.slice(), sorted, 0, sorted.length);
console.log(hashOf(sorted));

const mixed = strings().map((text, i) => (i % 7 ? text : [1.5, null, 3n, [i]][i % 4]));
for (let i = 5; i < mixed.length; i += 11) delete mixed[i];
const shrinks = sorted.slice();
shrinks[17000] = { toString: () => ((shrinks.length = 17040), "") };
const sparse = sorted.slice();
sparse[1e6] = "9";
const numbers = Array.from(sorted, (_, i) => i + 0.5);
for (const other of [mixed, shrinks, sparse, numbers, Float64Array.from(numbers), digits, { ...sorted, length: 20000 }]) console.log(hashOf(merge(other, sorted)));
