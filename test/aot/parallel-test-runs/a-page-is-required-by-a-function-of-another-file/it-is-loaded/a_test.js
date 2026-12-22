import { test } from "bun:test";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
test("the page", () => {
  console.log(JSON.stringify(require("./loader.cjs").get("./page.html")));
});
