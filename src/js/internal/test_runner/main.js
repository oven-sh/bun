// Ported from Node.js v26.12.1 lib/internal/main/{test_runner,bench_runner}.js
const {
  debuglog,
  emitExperimentalWarning,
  kGenericUserError,
  exitWithFatalError,
  getOptionValue,
  loadPreloadModules,
  reportUncaughtException,
} = require("internal/test_runner/shims");

function runTests() {
  const { run } = require("internal/test_runner/runner");
  const options = require("internal/test_runner/utils").parseCommandLine();

  // Without isolation run() loads them, once the root test exists.
  if (options.isolation !== "none") loadPreloadModules();

  if (require("internal/util/inspector").isUsingInspector() && options.isolation === "process") {
    process.emitWarning(
      "Using the inspector with --test forces running at a concurrency of 1. " +
        "Use the inspectPort option to run with concurrency",
    );
    options.concurrency = 1;
    options.inspectPort = process.debugPort;
  }

  options.globPatterns = process.argv.slice(1);

  debuglog("test_runner")("test runner configuration:", options);
  run(options).on("test:summary", data => {
    if (!data.success) process.exitCode = kGenericUserError;
  });
}

function runBenchmarks() {
  loadPreloadModules();

  if (process.env.NODE_BENCH_CONTEXT !== "child" || typeof process.send !== "function") {
    emitExperimentalWarning("Benchmarks");
  }

  require("internal/bench_runner/cli")
    .run(process.argv.slice(1))
    .$then(({ success }) => {
      if (!success) process.exitCode = kGenericUserError;
    }, reportUncaughtException);
}

try {
  if (getOptionValue("--test")) runTests();
  else if (getOptionValue("--bench")) runBenchmarks();
} catch (error) {
  // An option was refused, or a preloaded module threw.
  if (typeof error?.code !== "string" || !error.code.startsWith("ERR_INVALID_ARG_")) throw error;
  exitWithFatalError(error, kGenericUserError);
}

export default {};
