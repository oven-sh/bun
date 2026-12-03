require("bun:test").vi.doMock("./w.cjs", () => (console.log("factory"), { default: { v: "mock" } }));
exports.v = console.log("lays");
