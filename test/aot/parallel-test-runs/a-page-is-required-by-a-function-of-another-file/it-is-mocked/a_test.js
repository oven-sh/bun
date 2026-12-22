import { mock, test } from "bun:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
test("the mock of the page", async () => {
  await mock.module("./page.html", () => ({ default: "mock" }));
  console.log(JSON.stringify(require("./loader.cjs").get("./page.html")));
});
