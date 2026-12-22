import { jest, test, vi } from "bun:test";
jest.mock("rate-kit");
test("b1", async () => {
  console.log("b1", ((await import("./app.ts")) as any).read());
});
test("b3", async () => {
  console.log(
    "text",
    String(((await import("rate-kit", { with: { type: "text" } } as any)) as any).default).length > 5,
  );
  vi.doMock("rate-kit", () => ({ rate: () => "b", tag: "b" }));
});
