// "internal/timers" under --expose-internals.
const AsyncContextFrame = require("internal/async_context_frame");
const asyncContextOfTimer = $newCppFunction("InternalForTesting.cpp", "jsFunction_asyncContextOfTimer", 1);

const async_context_frame = Symbol("kAsyncContextFrame");

function getFrame(this: object) {
  const frame = asyncContextOfTimer(this);
  return frame && { get: storage => AsyncContextFrame.run(frame, storage.getStore, storage) };
}

for (const { prototype } of [$bindgen("Timer.bind.ts", "Timeout"), $bindgen("Timer.bind.ts", "Immediate")]) {
  Object.defineProperty(prototype, async_context_frame, { __proto__: null, get: getFrame });
}

export default {
  ...require("internal/timers"),
  async_context_frame,
  /** What node:net and node:http2 write in its place. */
  setUnrefTimeout: (callback: () => void, after: number) => setTimeout(callback, after).unref(),
};
