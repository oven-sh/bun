// process.nextTick on a thread of `new Thread()`. The ring of internal/process/tick_ring is the main thread's alone.
const { spawnedThread } = require("internal/threads");
const asyncHooksTick = require("internal/async_hooks_tick");
const skipsAsyncHooks: () => boolean = $newCppFunction("InternalThreads.cpp", "jsFunctionSkipsAsyncHooks", 0);

type TickCallback = import("./tick_ring").TickCallback;

interface QueuedTick {
  /** What an `init` hook of node:async_hooks is shown. */
  shown: { callback: TickCallback; args: unknown[] | undefined; frame: import("./tick_ring").Frame };
  next: QueuedTick | undefined;
}

// JSNextTickQueue::drain() calls it again after a tick has thrown, and runs the microtasks.
function processTicksAndRejections(): void {
  const thread = spawnedThread()!;
  const { asyncContext } = thread;
  for (let tick: QueuedTick | undefined; (tick = thread.firstTick) !== undefined;) {
    if ((thread.firstTick = tick.next) === undefined) thread.lastTick = undefined;
    const { callback, args, frame } = tick.shown;
    const restore = $getInternalField(asyncContext, 0);
    $putInternalField(asyncContext, 0, frame);
    if (args === undefined) callback();
    else callback.$apply(undefined, args);
    $putInternalField(asyncContext, 0, restore);
  }
  $putInternalField(thread.tickQueue, 0, 0);
}

function runInitHooks(shown: QueuedTick["shown"]): void {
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

// node:async_hooks fills it. A compiled program without that module is spared all that console.error() needs.
const whileHooked: { run: typeof runInitHooks | undefined } = { run: undefined };

// `process._exiting` stops no tick here: an "exit" listener may join the thread.
function queueTick(callback: TickCallback, args: unknown[] | undefined): void {
  const thread = spawnedThread()!;
  const shown = { callback, args, frame: $getInternalField(thread.asyncContext, 0) };
  if (asyncHooksTick.tickInitHooks.length !== 0 && !skipsAsyncHooks()) whileHooked.run?.(shown);
  const tick: QueuedTick = { shown, next: undefined };
  const { lastTick } = thread;
  thread.lastTick = tick;
  if (lastTick !== undefined) {
    lastTick.next = tick;
    return;
  }
  thread.firstTick = tick;
  $putInternalField(thread.tickQueue, 2, processTicksAndRejections);
  $putInternalField(thread.tickQueue, 0, 1);
}

export type { QueuedTick };

export default { queueTick, runInitHooks, whileHooked };
