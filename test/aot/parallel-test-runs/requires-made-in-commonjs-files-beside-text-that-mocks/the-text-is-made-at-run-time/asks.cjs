const Module = require("node:module");
const ask = Module.createRequire(__filename);
exports.again = () => ask("./part.cjs").read();
exports.below = () => ask("./part.cjs").below();
