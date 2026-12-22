import { test } from "bun:test";
import { step } from "./tools.ts";
import * as held from "rate-kit";
test("a1", async () => {
  await step("a", async () => ((await import("./req.cjs")) as any).read());
  await step("text", async () =>
    String(((await import("rate-kit", { with: { type: "text" } } as any)) as any).default).length > 5
      ? "text"
      : "short",
  );
  await step("held", async () => (held as any).rate());
});
