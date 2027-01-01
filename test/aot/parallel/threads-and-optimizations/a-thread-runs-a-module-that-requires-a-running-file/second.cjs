const { second } = require("./steps.cjs");
new Thread(() => second.resolve()).join();
const table = { text: "second" };
module.exports = { get: () => table.text };
