// Hardcoded module "node:bench"
// Ported from Node.js v26.12.1 lib/bench.js
const { emitExperimentalWarning } = require("internal/test_runner/shims");
const { after, afterEach, before, beforeEach, bench, suite } = require("internal/bench_runner/harness");
const { createRunner, run, runFile } = require("internal/bench_runner/runner");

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
