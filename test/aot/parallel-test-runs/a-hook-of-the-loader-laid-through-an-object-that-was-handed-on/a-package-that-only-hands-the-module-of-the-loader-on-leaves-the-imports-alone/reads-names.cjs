function given() {
  const held = require("module");
  return held;
}
exports.names = () => given().builtinModules.includes("fs");
exports.near = () => require("./near.cjs");
