import { mock, test } from "bun:test";

test("mocked", async () => {
  mock.module("./lazy.js", () => ({ value: "mocked" }));
  console.log((await import.defer("./lazy.js")).value);
});
