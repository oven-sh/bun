import { test, vi } from "bun:test";
import { step } from "./tools.ts";
vi.mock("rate-kit", () => ({ rate: () => "b6", tag: "b6" }));
test("b1", async () => {
  await step("b", async () => (require("./req.cjs")).read());
  await step("b again", async () => ((await import("rate-kit")) as any).rate());
});
