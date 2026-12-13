import { test, vi } from "bun:test";
test("asks", async () => {
  const shop: any = await import("./shop.cjs");
  console.log("a", shop.run, shop.ask());
});
