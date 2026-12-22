import { test, vi } from "bun:test";
vi.mock("./up.mjs", async () => ({ ...(await import("./up.mjs")), extra: 1 }));
test("t", async () => {
  const d = await import("./up.mjs");
  console.log("| " + d.get() + " " + typeof new d.Bus().on + " " + d.extra + " " + d.upper);
});
