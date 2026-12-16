import { jest, test, vi } from "bun:test";
const describe = value => `${Object.prototype.toString.call(value)} ${JSON.stringify(value)}`;
test("asks for the original", async () => {
  vi.doMock("./part.cjs", { spy: true });
  console.log("imported", describe(await import("./part.cjs")));
  console.log("ran", globalThis.ran);
});
