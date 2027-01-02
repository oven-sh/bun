let conversions = 0;
const key = { toString: () => (conversions++, "k") },
  counts = new Proxy({ k: process.argv.length && 1 }, {});
counts[key]++;
counts[key] += 2;
counts[key] &&= 7;
console.log(conversions, counts.k);
console.log(
  Object.freeze({
    store() {
      super.x = 1;
      return this.x;
    },
  }).store(),
);
