// A bounded wait that is sized for the interpreter is over before the other threads arrive if the JIT compiles it.
exports.spinFactor =
  process.execArgv.includes("--useJSThreads") && process.env.BUN_JSC_useJSThreadsJIT !== "0" ? 20 : 1;
