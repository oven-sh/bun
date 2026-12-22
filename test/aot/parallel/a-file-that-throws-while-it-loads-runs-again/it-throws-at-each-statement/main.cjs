// Each load throws a statement later than the one before. The last one finds nothing of the others.
const steps = require("./steps.cjs");
for (let last = 0; last < 12; last++) {
  steps.failAt(last);
  try {
    require("./lib.cjs");
  } catch (error) {
    console.log(error.message);
  }
}
steps.failAt(-1);
const lib = require("./lib.cjs");
console.log(lib.loads, lib.first, lib.seen, lib.keys, lib.count(), lib.count(), lib.names(), lib.hidden, lib.late);
console.log(lib === require("./lib.cjs"), steps.taken());
