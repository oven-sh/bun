// A member that the system library makes late does not build on the program's replacement for another.
const crypto = require("node:crypto");
process.noDeprecation = true;
crypto.randomBytes = Object.assign(() => "replaced", { isStub: true });
console.log(crypto.pseudoRandomBytes.isStub, crypto.pseudoRandomBytes(3).length);
