// parts
const sets = [new Set(), new Set([-1, -2])];
for (let n = 0; n < 2 ** 25 * process.argv.length; n++) sets[0].add(n);
try {
  console.log(sets[0].union(sets[1]).size);
} catch (error) {
  console.log(error instanceof RangeError ? "done" : error);
}
