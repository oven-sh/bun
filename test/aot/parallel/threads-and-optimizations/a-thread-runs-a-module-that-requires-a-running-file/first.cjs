const { first } = require("./steps.cjs");
new Thread(() => first.resolve()).join();
const table = { text: "first" };
module.exports = { get: () => table.text };
