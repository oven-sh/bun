const { vi, mock } = require("bun:test");
exports.run = globalThis.runsOfH = (globalThis.runsOfH ?? 0) + 1;
exports.name = require("./lib.cjs").name;
vi.doMock("./lib.cjs", () => ({ name: "do" }));
