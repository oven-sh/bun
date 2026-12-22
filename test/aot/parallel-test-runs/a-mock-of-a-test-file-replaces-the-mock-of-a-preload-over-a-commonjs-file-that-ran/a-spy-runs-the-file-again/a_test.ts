import { jest, mock, test, vi } from "bun:test";
import { step } from "./tools.ts";
import * as held from "./rate.cjs";
test("a1", async () => {
  await step("a", async () => ((await import("./req.cjs")) as any).read());
  vi.doMock("./rate.cjs", { spy: true } as any);
  await step("a again", async () => ((await import("./req.cjs")) as any).read());
  await step("a own", async () => ((await import("./rate.cjs")) as any).rate());
});
