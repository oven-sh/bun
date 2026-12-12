// The `init` hooks of process.nextTick in a program with threads.
const asyncHooksTick = require("internal/async_hooks_tick");

function runInitHooks(shown: object): void {
  ("has no frames");
  const asyncId = asyncHooksTick.newAsyncId();
  // In one step, since another thread may disable a hook.
  const hooks = asyncHooksTick.tickInitHooks.slice();
  for (let i = 0; i < hooks.length; i++) {
    try {
      hooks[i](asyncId, "TickObject", 0, shown);
    } catch (err: any) {
      try {
        console.error(typeof err?.stack === "string" ? err.stack : err);
      } catch {}
      process.exit(1);
    }
  }
}

export default { runInitHooks };
