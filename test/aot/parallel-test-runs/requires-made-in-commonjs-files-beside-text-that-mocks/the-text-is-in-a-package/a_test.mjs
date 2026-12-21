import { test, mock, vi, spyOn } from "bun:test";
const safe = ask => {
  try {
    return ask();
  } catch (error) {
    return "threw " + String(error.message).slice(0, 24);
  }
};
test("x", async () => {
  if (globalThis.nobodyStoresThis) await globalThis.nobodyStoresThis().catch(() => {});
  const asks = await import("./asks.cjs");
  const { lay, end } = require("@made-up/lays-mocks");
  console.log("SAID first", safe(() => asks.below()), safe(() => asks.again()));
  await lay().catch(error => console.log("STATE it threw", String(error.message).slice(0, 40)));
  console.log("SAID under", safe(() => asks.below()), safe(() => asks.again()));
  await end().catch(error => console.log("STATE it threw", String(error.message).slice(0, 40)));
  console.log("SAID behind", safe(() => asks.below()), safe(() => asks.again()));
});
