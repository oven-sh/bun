import { test, vi } from "bun:test";
import { step } from "./tools.ts";
test("a1", async () => {
  vi.doMock("rate-kit", { spy: true } as any);
  await step("a", async () => (require("./reader.cjs")).read());
  await step("a again", async () => (require("./reader.cjs")).read());
  await step("a own", async () => ((await import("rate-kit")) as any).rate());
  console.log("runs", (globalThis as any).rateRuns);
});
