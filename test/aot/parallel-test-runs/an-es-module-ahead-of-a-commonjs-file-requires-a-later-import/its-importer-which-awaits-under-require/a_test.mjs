import { test } from "bun:test";
test("t", async () => {
  try { require("./root.mjs"); console.log("loaded"); } catch (error) { console.log(error.code ?? error.message); }
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
