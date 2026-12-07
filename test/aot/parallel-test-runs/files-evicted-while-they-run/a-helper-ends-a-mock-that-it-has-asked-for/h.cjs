const { vi, mock } = require("bun:test");
exports.run = globalThis.runsOfH = (globalThis.runsOfH ?? 0) + 1;
exports.name = require("./lib.cjs").name;
mock.module("./lib.cjs", () => ({ name: "module" }));
vi.doUnmock("./lib.cjs");
