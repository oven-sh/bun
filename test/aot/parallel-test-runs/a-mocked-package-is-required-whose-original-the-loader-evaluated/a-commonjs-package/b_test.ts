import { test } from "bun:test";
import { step } from "./tools";
test("imports it", async () => {
  await import("./app").then((app: any) => app.read()).catch(() => {});
});
test("requires it", async () => {
  await step("required", async () => ((await import("./required.cjs")) as any).read());
  await step("imported", async () => ((await import("./app")) as any).read());
});
