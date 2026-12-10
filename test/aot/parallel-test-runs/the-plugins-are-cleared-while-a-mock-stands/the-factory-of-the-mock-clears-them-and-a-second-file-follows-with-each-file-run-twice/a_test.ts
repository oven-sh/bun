import { test, vi } from "bun:test";
import { price } from "./lib.ts";

vi.mock("./lib.ts", () => {
  Bun.plugin.clearAll();
  return { price: () => "mocked", name: "mock" };
});

test("the factory has cleared the plugins", () => {
  console.log("a", price());
});
