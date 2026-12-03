require("bun:test").vi.doMock("./w.mjs", () => (console.log("factory"), { default: { v: "mock" } }));
exports.v = console.log("lays");
