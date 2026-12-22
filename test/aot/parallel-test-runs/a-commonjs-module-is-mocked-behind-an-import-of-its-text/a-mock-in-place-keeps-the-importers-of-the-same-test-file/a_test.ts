import { mock, test, vi } from "bun:test";
import { step } from "./tools.ts";
import * as held from "./rate.cjs";
test("a1", async () => {
  await step("a", async () => ((await import("./req.cjs")) as any).read());
  await step("text", async () =>
    String(((await import("./rate.cjs", { with: { type: "text" } } as any)) as any).default).length > 5
      ? "text"
      : "short",
  );
  mock.module("./rate.cjs", () => ({ rate: () => "b6", tag: "b6" }));
  await step("a again", async () => ((await import("./req.cjs")) as any).read());
  await step("a own", async () => ((await import("./rate.cjs")) as any).rate());
});
