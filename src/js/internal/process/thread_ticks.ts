// process.nextTick on a thread of `new Thread()`. The ring of internal/process/tick_ring is the main thread's alone.
const { tickQueueOfSpawnedThread, ofThread } = require("internal/threads");
const asyncHooksTick = require("internal/async_hooks_tick");

type TickCallback = import("./tick_ring").TickCallback;

interface QueuedTick {
  /** What an `init` hook of node:async_hooks is shown. */
  shown: { callback: TickCallback; args: unknown[] | undefined; frame: import("./tick_ring").Frame };
  next: QueuedTick | undefined;
}

function newTicks(): { first: QueuedTick | undefined; last: QueuedTick | undefined } {
  $putInternalField(tickQueueOfSpawnedThread(), 2, processTicksAndRejections);
  return { first: undefined, last: undefined };
}

// JSNextTickQueue::drain() calls it again after a tick has thrown, and runs the microtasks.
function processTicksAndRejections(): void {
  const ticks = ofThread(newTicks);
  const context = $asyncContext;
  for (let tick: QueuedTick | undefined; (tick = ticks.first) !== undefined;) {
    if ((ticks.first = tick.next) === undefined) ticks.last = undefined;
    const { callback, args, frame } = tick.shown;
    const restore = $getInternalField(context, 0);
    $putInternalField(context, 0, frame);
    if (args === undefined) callback();
    else callback.$apply(undefined, args);
    $putInternalField(context, 0, restore);
  }
  $putInternalField(tickQueueOfSpawnedThread(), 0, 0);
}

function runInitHooks(shown: QueuedTick["shown"]): void {
  const asyncId = asyncHooksTick.newAsyncId();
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

// `process._exiting` stops no tick here: an "exit" listener may join the thread.
function queueTick(callback: TickCallback, args: unknown[] | undefined): void {
  const shown = { callback, args, frame: $getInternalField($asyncContext, 0) };
  if (asyncHooksTick.tickInitHooks.length !== 0) runInitHooks(shown);
  const tick: QueuedTick = { shown, next: undefined };
  const ticks = ofThread(newTicks);
  if (ticks.last === undefined) ticks.first = tick;
  else ticks.last.next = tick;
  ticks.last = tick;
  $putInternalField(tickQueueOfSpawnedThread(), 0, 1);
}

export default { queueTick };
