// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/promise_hooks.js
const { kEmptyObject, reportUncaughtException, throwNotImplemented } = require("internal/shared");
const { isAsyncFunction } = require("node:util/types");

const setPromiseHooks = $newCppFunction("NodeAsyncHooks.cpp", "jsSetPromiseHooks", 4);

type Hook = (promise: Promise<unknown>, parent?: Promise<unknown>) => void;

const hooks: Record<"init" | "before" | "after" | "settled", Hook[]> = {
  init: [],
  before: [],
  after: [],
  settled: [],
};

function makeRunHook(list: Hook[], takesParent: boolean): Hook {
  // The engine has a faster call for a hook with no more parameters than it gets.
  return function (promise) {
    const parent = $argument(1);
    const hookSet: Hook[] = [];
    for (let i = 0; i < list.length; i++) $arrayPush(hookSet, list[i]);
    const exceptions: unknown[] = [];

    for (let i = 0; i < hookSet.length; i++) {
      const hook = hookSet[i];
      try {
        if (takesParent) hook(promise, parent);
        else hook(promise);
      } catch (err) {
        $arrayPush(exceptions, err);
      }
    }

    // Triggering exceptions is deferred to allow other hooks to complete
    for (let i = 0; i < exceptions.length; i++) reportUncaughtException(exceptions[i]);
  };
}

const initAll = makeRunHook(hooks.init, true);
const beforeAll = makeRunHook(hooks.before, false);
const afterAll = makeRunHook(hooks.after, false);
const settledAll = makeRunHook(hooks.settled, false);

function maybeFastPath(list: Hook[], runAll: Hook) {
  return list.length > 1 ? runAll : list[0];
}

function update() {
  const init = maybeFastPath(hooks.init, initAll);
  const before = maybeFastPath(hooks.before, beforeAll);
  const after = maybeFastPath(hooks.after, afterAll);
  const settled = maybeFastPath(hooks.settled, settledAll);
  setPromiseHooks(init, before, after, settled);
}

function stop(list: Hook[], hook: Hook) {
  for (let index = 0; index < list.length; index++) {
    if (list[index] !== hook) continue;
    for (let i = index + 1; i < list.length; i++) list[i - 1] = list[i];
    list.length--;
    update();
    return;
  }
}

function makeUseHook(name: keyof typeof hooks) {
  const list = hooks[name];
  return (hook: Hook) => {
    if (typeof hook !== "function" || isAsyncFunction(hook)) {
      throw $ERR_INVALID_ARG_TYPE(`${name}Hook`, "function", hook);
    }
    if (IS_COMPILED_AHEAD_OF_TIME) throwNotImplemented("node:v8 promiseHooks in a compiled executable");
    $arrayPush(list, hook);
    update();
    return () => stop(list, hook);
  };
}

const onInit = makeUseHook("init");
const onBefore = makeUseHook("before");
const onAfter = makeUseHook("after");
const onSettled = makeUseHook("settled");

function createHook({ init, before, after, settled }: Partial<Record<keyof typeof hooks, Hook>> = kEmptyObject) {
  const stops: Array<() => void> = [];

  if (init) $arrayPush(stops, onInit(init));
  if (before) $arrayPush(stops, onBefore(before));
  if (after) $arrayPush(stops, onAfter(after));
  if (settled) $arrayPush(stops, onSettled(settled));

  return () => {
    for (let i = 0; i < stops.length; i++) stops[i]();
  };
}

export default { createHook, onInit, onBefore, onAfter, onSettled };
