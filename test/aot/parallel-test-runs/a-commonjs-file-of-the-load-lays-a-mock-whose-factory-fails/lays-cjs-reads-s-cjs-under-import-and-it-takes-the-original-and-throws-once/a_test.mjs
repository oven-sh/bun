import { test } from "bun:test";
const spinEventLoop = async (count = 20) => { while (count-- > 0) await new Promise(done => setImmediate(done)); };
test("t", async () => {
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
  await spinEventLoop();
  console.log("again");
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
  await spinEventLoop();
  console.log("last");
  await import("./root.mjs").then(() => console.log("loaded"), error => console.log(error.code ?? error.message));
});
