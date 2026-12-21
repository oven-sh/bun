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
  const AsyncFunction = (async () => {}).constructor;
  const lay = new AsyncFunction(Buffer.from("636f6e7374207b207669207d203d20617761697420696d706f7274282262756e3a7465737422293b2076692e646f4d6f636b2822406d6164652d75702f6e6f742d7468657265222c202829203d3e20287b20776f72643a20227374616e642d696e22207d29293b", "hex").toString());
  const end = new AsyncFunction(Buffer.from("636f6e7374207b207669207d203d20617761697420696d706f7274282262756e3a7465737422293b2076692e646f556e6d6f636b2822406d6164652d75702f6e6f742d746865726522293b", "hex").toString());
  console.log("SAID first", safe(() => asks.below()), safe(() => asks.again()));
  await lay().catch(error => console.log("STATE it threw", String(error.message).slice(0, 40)));
  console.log("SAID under", safe(() => asks.below()), safe(() => asks.again()));
  await end().catch(error => console.log("STATE it threw", String(error.message).slice(0, 40)));
  console.log("SAID behind", safe(() => asks.below()), safe(() => asks.again()));
});
