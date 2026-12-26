// For bun:jsc, bun:internal-for-testing and packages that are not installed.
// A test that calls into those fails under plain Bun too, and is left out.

const collect = () => Bun.gc(true);
const known = {
  deserialize: (...args) => require("bun:jsc").deserialize(...args),
  edenGC: collect,
  fullGC: collect,
  gcAndSweep: collect,
  noFTL() {},
  noInline() {},
  serialize: (...args) => require("bun:jsc").serialize(...args),
  setSocketOptions() {},
};
const unknown = new Proxy(function () {}, {
  get: (_, key) => (Object.hasOwn(known, key) ? known[key] : unknown),
  apply() {
    if (require("./start.cjs").hasBegun) process.exit(96);
  },
});
module.exports = unknown;
