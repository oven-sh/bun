import { test, vi } from "bun:test";
import { price } from "./lib.ts";

vi.mock("./lib.ts", () => ({ price: () => "mocked", name: "mock" }));

const read = async () => ((await import("./lib.ts")) as any).price();

test("the plugins are cleared, the mock is used again", async () => {
  console.log("before", price());
  Bun.plugin.clearAll();
  console.log("after", price(), await read());
  vi.mock("./lib.ts", () => ({ price: () => "mocked again", name: "mock" }));
  console.log("again", await read());
});
