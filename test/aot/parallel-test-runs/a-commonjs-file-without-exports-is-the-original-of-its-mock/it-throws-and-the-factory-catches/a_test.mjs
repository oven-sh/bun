import { jest, test, vi } from "bun:test";
const describe = value => `${Object.prototype.toString.call(value)} ${JSON.stringify(value)}`;
test("asks for the original", async () => {
  vi.doMock("./part.cjs", async original => {
    try {
      return { value: describe(await original()) };
    } catch (error) {
      return { value: error.message };
    }
  });
  try {
    console.log("imported", (await import("./part.cjs")).value);
  } catch (error) {
    console.log("threw", error.message);
  }
  console.log("ran", globalThis.ran);
});
