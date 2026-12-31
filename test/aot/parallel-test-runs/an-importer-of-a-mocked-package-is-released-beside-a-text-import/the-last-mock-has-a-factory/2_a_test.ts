import { test } from "bun:test";
test("a1", async () => {
  console.log("a1", ((await import("./app.ts")) as any).read());
});
