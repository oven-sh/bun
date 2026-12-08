// Hardcoded module "node:bench"
// Ported from Node.js v26.12.1 lib/bench.js
const { emitExperimentalWarning, kEmptyObject } = require("internal/shared");
const harness = require("internal/bench_runner/harness");
const { after, afterEach, before, beforeEach, bench, createRunner, runBenchmarks, suite } = harness;

function run(options = kEmptyObject) {
  return runBenchmarks(options);
}

function runFile(path: unknown, options = kEmptyObject) {
  return require("internal/bench_runner/cli").runFile(path, options);
}

if (process.env.NODE_BENCH_CONTEXT !== "child" || typeof process.send !== "function") {
  emitExperimentalWarning("Benchmarks");
}

export default Object.assign(bench, {
  after,
  afterEach,
  before,
  beforeEach,
  bench,
  createRunner,
  describe: suite,
  run,
  runFile,
  suite,
});
