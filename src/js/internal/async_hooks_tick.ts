// What process.nextTick and the modules that own a resource need of async_hooks before anybody asks for it.
//
// internal/async_hooks pushes its function into `tickInitHooks` when it starts to track resources, so nextTick pays an array-length check until then.
// The array identity must stay stable: the nextTick closure captures it once at setup.
const tickInitHooks: Array<(asyncId: number, type: string, triggerAsyncId: number, resource: object) => void> = [];

const running: { prepareTick: ((tock: any) => any) | undefined; lastAsyncId: number } = {
  prepareTick: undefined,
  lastAsyncId: 1,
};

export default {
  tickInitHooks,
  running,
  newAsyncId() {
    return ++running.lastAsyncId;
  },
  symbols: {
    owner_symbol: Symbol("owner_symbol"),
    async_id_symbol: Symbol("async_id_symbol"),
    trigger_async_id_symbol: Symbol("trigger_async_id_symbol"),
  },
};
