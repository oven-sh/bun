const { mock } = require("bun:test");
mock.module("./library.mjs", () => ({ kind: "preload" }));
