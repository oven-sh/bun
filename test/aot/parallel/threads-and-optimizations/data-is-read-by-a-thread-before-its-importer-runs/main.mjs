// A data file has its value from the start, also for a thread that is handed its importer while earlier imports still run.
// Env: BUN_JSC_useJSThreads=1
import "./caller.mjs";
import "./reader.mjs";
