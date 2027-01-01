import { mock, test, vi } from "bun:test";
import { step } from "./tools.ts";
import * as held from "rate-kit";
test("a1", async () => {
  vi.doMock("rate-kit", () => ({ rate: () => "b6", tag: "b6" }));
  await step("a", async () => (require("./req.mjs")).read());
  await step("a again", async () => (require("./req.mjs")).read());
  await step("a own", async () => ((await import("rate-kit")) as any).rate());
  vi.doUnmock("rate-kit");
  await step("a later", async () => (require("./req.mjs")).read());
});
