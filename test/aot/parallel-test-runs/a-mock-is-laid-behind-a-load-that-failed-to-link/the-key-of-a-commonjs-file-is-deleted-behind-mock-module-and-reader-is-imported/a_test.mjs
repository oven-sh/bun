import { mock, test } from "bun:test";
test("t", async () => {
  try { console.log((await import("./late.mjs")).v); } catch (error) { console.log(error.name); }
  mock.module("./w.cjs", () => (console.log("factory"), { four: "4" }));
  delete require.cache[require.resolve("./w.cjs")];
  try { console.log((await import("./reader.mjs")).v); } catch (error) { console.log(error.name); }
});
