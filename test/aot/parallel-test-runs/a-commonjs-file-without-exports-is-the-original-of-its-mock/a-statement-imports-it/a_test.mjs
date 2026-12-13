import { jest, test, vi } from "bun:test";
const describe = value => `${Object.prototype.toString.call(value)} ${JSON.stringify(value)}`;
test("asks for the original", async () => {
  vi.doMock("./part.cjs", async original => ({ value: describe(await original()) }));
  console.log("user", (await import("./user.mjs")).value);
  console.log("ran", globalThis.ran);
});
