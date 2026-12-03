require("bun:test").vi.doMock("./w.toml", () => (console.log("factory"), { default: { v: "mock" } }));
exports.v = console.log("lays");
