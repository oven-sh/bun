// A thread is handed a module whose imports still run. A file that throws when the thread requires it must be able to run again.
// Env: BUN_JSC_useJSThreads=1
import "./package/early.mjs";
