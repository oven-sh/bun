import { test, vi } from "bun:test";
import { step } from "./tools";
test("imports the text of a mocked package", async () => {
  vi.doMock("kit", async () => ({ ...(await vi.importActual<object>("kit")), next: () => "first" }));
  await import("kit", { with: { type: "text" } } as any).catch(() => {});
  await step("text", () => "imported");
});
