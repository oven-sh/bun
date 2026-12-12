const { vi, mock } = require("bun:test");
const run = (globalThis.shops = (globalThis.shops ?? 0) + 1);
if (run === 1) mock.module("./price.cjs", () => ({ price: "mocked" + run }));
exports.run = run;
exports.ask = () => require("./price.cjs").price;
