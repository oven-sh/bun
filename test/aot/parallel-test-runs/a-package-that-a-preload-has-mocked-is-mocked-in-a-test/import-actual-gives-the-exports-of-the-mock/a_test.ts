import { mock, test, vi } from "bun:test";
import { step } from "./tools.ts";
import * as held from "rate-kit";
test("a1", async () => {
  vi.doMock("rate-kit", async () => ({ ...(await vi.importActual<any>("rate-kit")), rate: () => "b6" }));
  await step("a", async () => ((await import("./req.mjs")) as any).read());
  await step("a again", async () => ((await import("./req.mjs")) as any).read());
  await step("a own", async () => ((await import("rate-kit")) as any).rate());
});
