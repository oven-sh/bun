const { mock } = require("bun:test");
mock.module("../../words.ts", () => ({ name: "mocked" }));
console.log("helper has", require("../../words.ts").name);
