// "internal/timers" under --expose-internals.
export default {
  ...require("internal/timers"),
  /** What node:net and node:http2 write in its place. */
  setUnrefTimeout: (callback: () => void, after: number) => setTimeout(callback, after).unref(),
};
