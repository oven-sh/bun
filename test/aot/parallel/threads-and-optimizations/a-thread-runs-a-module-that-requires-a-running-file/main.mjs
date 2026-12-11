// No file is on a cycle and no require() is in a function, yet each of the CommonJS files is required by a thread that it has started.
// Env: BUN_JSC_useJSThreads=1
import "./awaits.mjs";
import "./imports-what-awaits.mjs";
import "./defers.mjs";
import "./requires.mjs";
