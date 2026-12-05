// Ported from Node.js v26.12.1 lib/internal/bench_runner/runner.js
const { kEmptyObject } = require("internal/test_runner/shims");
const { createRunner, runBenchmarks } = require("internal/bench_runner/harness");

function run(options = kEmptyObject) {
  return runBenchmarks(options);
}

function runFile(path, options = kEmptyObject) {
  return require("internal/bench_runner/cli").runFile(path, options);
}

export default {
  createRunner,
  run,
  runFile,
};
