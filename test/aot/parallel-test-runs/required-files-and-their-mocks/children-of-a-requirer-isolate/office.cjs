console.log("office.cjs runs");
exports.ask = () => require("./fare.mjs").fare();
exports.askPlain = () => require("./plain.mjs").plain();
exports.children = () => module.children.length;
