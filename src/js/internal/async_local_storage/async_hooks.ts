// AsyncLocalStorage under --no-async-context-frame.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/async_local_storage/async_hooks.js
const { validateObject } = require("internal/validators");
const { kEmptyObject } = require("internal/shared");
const asyncHooks = require("node:async_hooks");
const { AsyncResource, createHook, executionAsyncResource } = asyncHooks;
const { withScope } = asyncHooks.AsyncLocalStorage.prototype;

const kContext = require("internal/async_hooks").symbols.async_local_storage_context_symbol;
const storageList: AsyncLocalStorage[] = [];

function getOrCreateResourceStore(resource) {
  return (resource[kContext] ??= { __proto__: null });
}

const storageHook = createHook({
  init(_asyncId, _type, _triggerAsyncId, resource) {
    const currentResource = executionAsyncResource();
    for (let i = 0; i < storageList.length; ++i) {
      storageList[i]._propagate(resource, currentResource);
    }
  },
});

class AsyncLocalStorage {
  declare kResourceStore: symbol;
  declare enabled: boolean;
  #defaultValue = undefined;
  #name: string | undefined = undefined;

  constructor(options: { defaultValue?: any; name?: unknown } = kEmptyObject) {
    this.kResourceStore = Symbol("kResourceStore");
    this.enabled = false;
    validateObject(options, "options");
    this.#defaultValue = options.defaultValue;

    const { name } = options;
    if (name !== undefined) {
      this.#name = `${name}`;
    }

    this._enable();
  }

  get name() {
    return this.#name || "";
  }

  static bind(fn) {
    return (AsyncResource as any).bind(fn);
  }

  static snapshot() {
    return AsyncLocalStorage.bind((cb, ...args) => cb(...args));
  }

  disable() {
    if (this.enabled) {
      this.enabled = false;
      storageList.splice(storageList.indexOf(this), 1);
      if (storageList.length === 0) {
        storageHook.disable();
      }
    }
  }

  _enable() {
    if (!this.enabled) {
      this.enabled = true;
      $arrayPush(storageList, this);
      storageHook.enable();
    }
  }

  _propagate(resource, triggerResource) {
    const store = triggerResource[kContext]?.[this.kResourceStore];
    if (this.enabled) {
      getOrCreateResourceStore(resource)[this.kResourceStore] = store;
    }
  }

  enterWith(store) {
    this._enable();
    getOrCreateResourceStore(executionAsyncResource())[this.kResourceStore] = store;
  }

  run(store, callback, ...args) {
    if (Object.is(store, this.getStore())) {
      return callback.$apply(null, args);
    }

    this._enable();

    const resourceStore = getOrCreateResourceStore(executionAsyncResource());
    const oldStore = resourceStore[this.kResourceStore];
    resourceStore[this.kResourceStore] = store;

    try {
      return callback.$apply(null, args);
    } finally {
      resourceStore[this.kResourceStore] = oldStore;
    }
  }

  exit(callback, ...args) {
    if (!this.enabled) {
      return callback.$apply(null, args);
    }
    this.disable();
    try {
      return callback.$apply(null, args);
    } finally {
      this._enable();
    }
  }

  getStore() {
    if (this.enabled) {
      const resourceStore = executionAsyncResource()[kContext];
      const { kResourceStore } = this;
      if (resourceStore !== undefined && kResourceStore in resourceStore) {
        return resourceStore[kResourceStore];
      }
    }
    return this.#defaultValue;
  }

  withScope(store) {
    return withScope.$call(this, store);
  }
}

export default AsyncLocalStorage;
