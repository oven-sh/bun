import { test } from "bun:test";
import { step } from "./tools.ts";
test("b1", async () => {
  await step("b", async () => (require("./reader.cjs")).read());
  await step("b own", async () => ((await import("rate-kit")) as any).rate());
  console.log("runs", (globalThis as any).rateRuns);
});
