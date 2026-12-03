require("bun:test").vi.doMock("./w.json", () => (console.log("factory"), { default: { v: "mock" } }));
exports.v = console.log("lays");
