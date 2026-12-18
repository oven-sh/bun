globalThis.built = (globalThis.built ?? 0) + 1;
const well = require("./well.cjs");
exports.built = globalThis.built;
exports.pour = () => well.water;
