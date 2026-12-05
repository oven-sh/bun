// Most of this test was copied from
// https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/test/parallel/test-aborted-util.js#L1-L60
// and then translated to bun:test using Claude.
import { expect, test } from "bun:test";
import { getEventListeners } from "events";
import { aborted } from "util";

test("aborted works when provided a resource that was already aborted", async () => {
  const ac = new AbortController();
  const abortedPromise = aborted(ac.signal, {});
  ac.abort();

  expect(ac.signal.aborted).toBe(true);
  expect(getEventListeners(ac.signal, "abort").length).toBe(0);
  await expect(abortedPromise).resolves.toBeUndefined();
});

test("aborted resolves even when another listener stopped propagation", async () => {
  const ac = new AbortController();
  ac.signal.addEventListener("abort", e => e.stopImmediatePropagation());
  const abortedPromise = aborted(ac.signal, {});
  ac.abort();

  // aborted() resolves from a `once: true` listener, synchronously inside abort(),
  // so by now it has been consumed and only the listener that stopped propagation is left.
  expect(getEventListeners(ac.signal, "abort")).toHaveLength(1);
  await expect(abortedPromise).resolves.toBeUndefined();
});

test("aborted works when provided a resource that was not already aborted", async () => {
  const ac = new AbortController();
  var strong = {};
  globalThis.strong = strong;
  const abortedPromise = aborted(ac.signal, strong);
  expect(getEventListeners(ac.signal, "abort").length).toBe(1);
  const sleepy = Bun.sleep(10).then(() => {
    ac.abort();
  });
  await 42;
  expect(ac.signal.aborted).toBe(false);
  expect(Bun.peek.status(abortedPromise)).toBe("pending");
  await sleepy;
  await abortedPromise;
  expect(ac.signal.aborted).toBe(true);
  expect(getEventListeners(ac.signal, "abort").length).toBe(0);
  delete globalThis.strong;
  await expect(abortedPromise).resolves.toBeUndefined();
});

test("aborted with gc cleanup", async () => {
  const ac = new AbortController();
  let finalized = false;
  // make a FinalizationRegistry to tell us when the second argument to aborted()
  // has been garbage collected
  const registry = new FinalizationRegistry(() => {
    finalized = true;
  });
  const abortedPromise = (() => {
    const gcMe = {};
    registry.register(gcMe, undefined);
    const abortedPromise = aborted(ac.signal, gcMe);
    return abortedPromise;
    // gcMe is now out of scope and eligible to be collected
  })();
  abortedPromise.then(() => {
    throw new Error("this promise should never resolve");
  });

  // wait for the object to be GC'd by ticking the event loop and forcing garbage collection
  while (!finalized) {
    await new Promise(resolve => setImmediate(resolve));
    Bun.gc(true);
  }
  ac.abort();

  expect(ac.signal.aborted).toBe(true);
  expect(getEventListeners(ac.signal, "abort").length).toBe(0);
});

test("fails with error if not provided abort signal", async () => {
  const invalidSignals = [{}, null, undefined, Symbol(), [], 1, 0, 1n, true, false, "a", () => {}];

  for (const sig of invalidSignals) {
    await expect(() => aborted(sig as any, {})).toThrow();
  }
});

test("fails if not provided a resource", async () => {
  const ac = new AbortController();
  const invalidResources = [null, undefined, 0, 1, 0n, 1n, Symbol(), "", "a"];

  for (const resource of invalidResources) {
    await expect(() => aborted(ac.signal, resource)).toThrow();
  }
});

test("aborted resolves every waiter on the same signal with undefined", async () => {
  const ac = new AbortController();
  // A listener is gone once its resource is collected.
  const resources = [{}, {}];
  const first = aborted(ac.signal, resources[0]);
  const second = aborted(ac.signal, resources[1]);
  expect([first, second]).toEqual([expect.any(Promise), expect.any(Promise)]);
  expect(getEventListeners(ac.signal, "abort")).toHaveLength(2);
  ac.abort();
  // A second abort() is a no-op; the already-settled promises must not be touched.
  ac.abort();
  expect(await Promise.all([first, second])).toEqual([undefined, undefined]);
  expect(getEventListeners(ac.signal, "abort")).toHaveLength(0);
  expect(resources).toHaveLength(2);
});

test("aborted does not hand its internal settle function to a patched Function.prototype.bind", () => {
  const originalBind = Function.prototype.bind;
  const receivers: Function[] = [];
  Function.prototype.bind = function (this: Function, ...args: any[]) {
    receivers.push(this);
    return originalBind.apply(this, args as [any, ...any[]]);
  };
  try {
    aborted(new AbortController().signal, {});
  } finally {
    Function.prototype.bind = originalBind;
  }
  expect(receivers).toEqual([]);
});

test("aborted resolves for signals that only it observes", async () => {
  const resource = {};
  const ac = new AbortController();
  const waiters = Array.from({ length: 20 }, (_, i) =>
    aborted(i & 1 ? AbortSignal.timeout(20) : AbortSignal.any([ac.signal]), resource),
  );
  await new Promise(resolve => setImmediate(resolve));
  Bun.gc(true);
  ac.abort();
  expect(await Promise.all(waiters)).toHaveLength(20);
  expect(resource).toEqual({});
});
