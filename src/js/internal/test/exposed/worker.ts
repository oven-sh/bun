// "internal/worker" under --expose-internals.
export default {
  /** Native code does this when a Worker starts. */
  assignEnvironmentData(data?: Map<unknown, unknown>) {
    data?.forEach((value, key) => require("node:worker_threads").setEnvironmentData(key, value));
  },
};
