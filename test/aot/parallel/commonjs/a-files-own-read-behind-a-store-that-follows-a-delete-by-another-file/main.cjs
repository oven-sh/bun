// Another file deletes `exports` on the module object and stores it anew: an ordinary property now. The file reads its own `module.exports`, and nobody has required it since.
const lib = require("./lib.cjs");
const child = module.children[0];
delete child.exports;
child.exports = { a: "stored" };
console.log(lib.read());
