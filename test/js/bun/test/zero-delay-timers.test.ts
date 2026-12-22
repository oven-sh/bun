import { expect, test } from "bun:test";

// `bun test` runs a setTimeout() without a delay ahead of time if the event loop would only wait for it. The order is still
// Node's: the timers that are already set come ahead of one that a callback starts.
test.each([
  ["Bun.sleep(0)", (run: () => void) => void Bun.sleep(0).then(run)],
  ["AbortSignal.timeout(0)", (run: () => void) => AbortSignal.timeout(0).addEventListener("abort", run)],
  ["setTimeout(0)", (run: () => void) => void setTimeout(run, 0)],
])("%s in the callback of a timer comes after the timers that were set before", async (_name, start) => {
  for (let i = 0; i < 20; i++) {
    const order: string[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(() => {
      order.push("first");
      start(() => {
        order.push("started by the first");
        resolve();
      });
    }, 0);
    setTimeout(() => order.push("second"), 0);
    setTimeout(() => order.push("third"), 0);
    await promise;
    expect(order).toEqual(["first", "second", "third", "started by the first"]);
  }
});
