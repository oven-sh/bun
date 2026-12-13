const { afterEach, mock } = require("bun:test");
mock.module("pkg", () => ({ name: "preload", run: -1 }));
afterEach(() => {
  console.log("hook", globalThis.runs, require("pkg").name);
});
