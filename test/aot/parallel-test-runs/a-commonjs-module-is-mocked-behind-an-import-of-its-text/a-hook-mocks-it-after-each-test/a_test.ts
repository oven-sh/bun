import { mock, test, vi } from "bun:test";
import { step } from "./tools";
test("imports the text of a mocked package", async () => {
  await mock.module("rate-kit", async () => ({ ...(await vi.importActual<object>("rate-kit")), rate: () => "mocked" }));
  await step("text", async () => typeof ((await import("rate-kit", { with: { type: "text" } } as any)) as any).default);
});
