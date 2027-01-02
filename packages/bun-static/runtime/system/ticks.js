// Tells the "init" hooks of node:async_hooks about each tick, as internal/process/tick_ring does.

const { tickInitHooks, newAsyncId } = require("internal/async_hooks_tick");

$prelude.hooks.tick = (callback, args) => {
  if (!tickInitHooks.length) return;
  const [id, tick] = [newAsyncId(), { callback, args: args.length ? args : undefined, frame: $sys.context() }];
  for (const init of [...tickInitHooks])
    try {
      init(id, "TickObject", 0, tick);
    } catch (error) {
      console.error(typeof error?.stack === "string" ? error.stack : error);
      process.exit(1);
    }
};

module.exports = { tickInitHooks };
