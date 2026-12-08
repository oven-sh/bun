import { test, vi } from "bun:test";
test("asks", async () => {
  const shop: any = await import("./shop.cjs");
  console.log("c", shop.run, shop.ask());
  const holder: any = await import("./holder.cjs");
  console.log("c holder", holder.run, holder.ask());
});
