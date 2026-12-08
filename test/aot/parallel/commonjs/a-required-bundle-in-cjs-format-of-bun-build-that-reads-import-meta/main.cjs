// A required bundle in the commonjs format of bun build whose function has the parameter for import.meta runs as the bundle without it does.
const six = require("./six.cjs");
const five = require("./five.cjs");
console.log(JSON.stringify(six), JSON.stringify(five));
console.log(six.read(), five.read());
