import { afterAll, test, vi } from "bun:test";
import { price } from "./lib.ts";

vi.mock("./lib.ts", () => ({ price: () => "mocked", name: "mock" }));

afterAll(() => {
  Bun.plugin.clearAll();
});

test("the mock is used", () => {
  console.log("a", price());
});
