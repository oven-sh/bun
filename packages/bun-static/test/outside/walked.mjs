const bytes = new Uint8Array(+process.argv[2]).fill(2, 0, 3).fill(3, -3);
const self = {};
for (const name of ["forEach", "some", "find", "findIndex", "findLast", "findLastIndex", "reduce", "reduceRight"])
  for (const rest of [[], [self]]) {
    const seen = [];
    try {
      bytes[name](
        function (...args) {
          if (seen.push([this === self, args.pop() === bytes, args]) > 3) throw seen;
        },
        ...rest,
      );
    } catch (thrown) {
      console.log(name, JSON.stringify(thrown));
    }
  }
// Each call from the engine would leave garbage there.
const before = process.memoryUsage.rss();
console.log(
  bytes.every((_, n) => n < 2e7),
  process.memoryUsage.rss() - before < 1e8,
);
