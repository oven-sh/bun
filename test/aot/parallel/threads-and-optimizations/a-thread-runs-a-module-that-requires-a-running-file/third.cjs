const { third } = require("./steps.cjs");
console.log("in a deferred module:", new Thread(() => third[0]()).join());
const table = { text: "third" };
module.exports = { get: () => table.text };
