const { vi } = require("bun:test");
vi.doMock("./words.ts", () => ({ name: "mocked" }));
console.log("helper has", require("./words.ts").name);
