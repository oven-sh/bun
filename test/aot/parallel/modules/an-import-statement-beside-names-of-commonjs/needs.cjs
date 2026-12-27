const guarded = require("./guarded.js");
exports.needed = Object.keys(guarded);
console.log(typeof module, typeof exports);
