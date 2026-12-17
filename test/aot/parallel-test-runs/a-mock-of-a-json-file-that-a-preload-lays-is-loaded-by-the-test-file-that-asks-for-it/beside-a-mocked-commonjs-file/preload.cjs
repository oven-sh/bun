const { mock } = require("bun:test");
mock.module("./data.json", () => ({ word: "preload", count: -9 }));
