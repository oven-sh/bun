var __self = { name: "own" };
exports.early = __self.name + require("./leaf.cjs");
if (module.parent) return;
exports.late = true;
