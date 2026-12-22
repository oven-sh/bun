const { vi, mock } = require("bun:test");
const run = (globalThis.shops = (globalThis.shops ?? 0) + 1);
if (run % 2 === 1) vi.doMock("./price.cjs", () => ({ price: "mocked" + run }));
exports.run = run;
exports.ask = () => require("./price.cjs").price;
