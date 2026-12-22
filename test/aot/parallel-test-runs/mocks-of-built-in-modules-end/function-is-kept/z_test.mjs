import { test } from "bun:test";
test("z", () => {
  console.log("R z", globalThis.kept());
});
