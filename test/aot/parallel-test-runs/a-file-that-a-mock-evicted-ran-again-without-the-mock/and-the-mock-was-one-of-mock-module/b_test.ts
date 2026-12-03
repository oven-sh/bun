import { test, vi } from "bun:test";
vi.resetModules();
test("asks", async () => {
  const shop: any = await import("./shop.cjs");
  console.log("b", shop.run, shop.ask());
});
