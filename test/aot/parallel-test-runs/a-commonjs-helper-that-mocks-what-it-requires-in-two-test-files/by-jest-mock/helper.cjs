const { jest } = require("bun:test");
jest.mock("./words.ts", () => ({ name: "mocked" }));
console.log("helper has", require("./words.ts").name);
