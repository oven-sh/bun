const { star } = require("./tslib.cjs");
exports.default = "own default";
star(require("./marked.cjs"), exports);
