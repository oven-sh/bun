import { mock, test } from "bun:test";
test("t", async () => {
  try { console.log((await import("./late.mjs")).v); } catch (error) { console.log(error.name); }
  mock.module("./w.json", () => (console.log("factory"), { four: "4" }));
  delete require.cache[require.resolve("./w.json")];
  try { console.log((await import("./reader.mjs")).v); } catch (error) { console.log(error.name); }
});
