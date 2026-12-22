import { mock, test, vi } from "bun:test";
import { step } from "./tools.ts";
import * as held from "rate-kit";
test("a1", async () => {
  await step("text", async () =>
    String(((await import("rate-kit", { with: { type: "text" } } as any)) as any).default).length > 5
      ? "text"
      : "short",
  );
  vi.doMock("rate-kit", () => ({ rate: () => "b6", tag: "b6" }));
  await step("a", async () => ((await import("./req.mjs")) as any).read());
  await step("a again", async () => ((await import("./req.mjs")) as any).read());
  await step("a own", async () => ((await import("rate-kit")) as any).rate());
  vi.doUnmock("rate-kit");
  await step("a later", async () => ((await import("./req.mjs")) as any).read());
});
