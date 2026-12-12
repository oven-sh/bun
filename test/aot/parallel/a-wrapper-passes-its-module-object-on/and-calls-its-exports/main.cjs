// `m.exports()` gets the module object as `this`, and changes the exports of another file from there.
const plain = require("./plain.cjs");
require("./wrapper.cjs");
console.log(plain.count, plain.read());
