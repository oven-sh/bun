// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/inspector_async_hook.js
const enum AsyncTask {
  Scheduled,
  Started,
  Finished,
  Canceled,
}
const noteAsyncTask: (task: AsyncTask, asyncId: number) => void = $newCppFunction(
  "BunDebugger.cpp",
  "jsFunction_noteInspectorAsyncTask",
  2,
);

let hook;
function enable() {
  hook ??= require("node:async_hooks").createHook({
    init(asyncId: number, type: string) {
      // The timers tell the debugger themselves.
      if (type !== "Timeout" && type !== "Immediate") noteAsyncTask(AsyncTask.Scheduled, asyncId);
    },
    before(asyncId: number) {
      noteAsyncTask(AsyncTask.Started, asyncId);
    },
    after(asyncId: number) {
      noteAsyncTask(AsyncTask.Finished, asyncId);
    },
    destroy(asyncId: number) {
      noteAsyncTask(AsyncTask.Canceled, asyncId);
    },
    trackPromises: false,
  });
  hook.enable();
}

const sessions = new Set<object>();

export default {
  setWantsAsyncStackTraces(session: object, wants: boolean) {
    const wasEnabled = sessions.size > 0;
    if (wants) sessions.$add(session);
    else sessions.$delete(session);
    if (wasEnabled === sessions.size > 0) return;
    if (wants) enable();
    else hook.disable();
  },
};
