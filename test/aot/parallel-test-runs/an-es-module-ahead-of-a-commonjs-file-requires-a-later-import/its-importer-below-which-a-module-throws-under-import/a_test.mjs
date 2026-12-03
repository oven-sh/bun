import { test } from "bun:test";
test("t", async () => {
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
