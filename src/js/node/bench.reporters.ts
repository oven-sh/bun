// Hardcoded module "node:bench/reporters"
require("internal/shared").emitExperimentalWarning("Benchmarks");

export default {
  get json() {
    return require("internal/bench_runner/reporter/json");
  },
  spec: function spec(...args: unknown[]) {
    return new (require("internal/bench_runner/reporter/spec"))(...args);
  },
};
