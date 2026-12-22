// A function of the file stores `module.exports` long behind its body, and then another file deletes `exports` on its module object: the delete is the later of the two, so require() answers nothing. The object itself says so already.
const lib = require("./lib.cjs");
const child = module.children[0];
require("./lib.cjs");
lib.set({ name: "second" });
delete child.exports;
const last = require("./lib.cjs");
console.log(
  last === undefined ? "none" : last.name,
  child.exports === undefined ? "none" : child.exports.name,
  "exports" in child,
);
