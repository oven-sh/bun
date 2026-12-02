import { test, vi } from "bun:test";
import { price } from "./lib.ts";

vi.mock("./lib.ts", () => ({ price: () => "mocked in b", name: "mock" }));

test("the next file mocks the module", () => {
  console.log("b", price());
});
