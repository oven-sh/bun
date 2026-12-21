import { test } from "bun:test";
test("the page of the second file", async () => {
  const called = await import("./page.html");
  const { page } = await import("./kept.js");
  console.log(called.default === page, typeof require("./page.html"));
});
