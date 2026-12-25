// An import() on another thread can end while a module's body runs, and hand out a module whose helpers are not set yet.
// Env: BUN_JSC_useJSThreads=1
import "./caller.mjs";
import "./helpers.mjs";
