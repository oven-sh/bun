"use dough";
// After engine/host/js/bun/node-async_hooks.js
import { AsyncLocalStorage as Storage, AsyncResource as Context } from "typed:async_hooks";
import { exports as errors } from "./host-errors.ts";

function expect(it, name, type) {
  if (typeof it !== type || it === null || Array.isArray(it)) throw errors.ERR_INVALID_ARG_TYPE(name, "of type " + type, it);
}

class RunScope {
  #storage;
  #before;
  #isDisposed = false;

  constructor(storage, store) {
    this.#storage = storage;
    this.#before = storage.getStore();
    storage.enterWith(store);
  }

  dispose() {
    if (this.#isDisposed) return;
    this.#isDisposed = true;
    this.#storage.enterWith(this.#before);
  }

  [Symbol.dispose]() {
    this.dispose();
  }
}

export class AsyncLocalStorage {
  #it;
  #name;

  constructor(options) {
    if (options !== undefined) expect(options, "options", "object");
    this.#it = new Storage({ defaultValue: options?.defaultValue });
    this.#name = options?.name === undefined ? "" : `${options.name}`;
  }

  static bind(fn, ...args) {
    expect(fn, "fn", "function");
    return this.snapshot().bind(null, fn, ...args);
  }

  static snapshot() {
    const context = new Context("");
    return (fn, ...args) => context.runInAsyncScope(() => fn.apply(undefined, args));
  }

  enterWith(store) {
    this.#it.enterWith(store);
  }

  exit(cb, ...args) {
    return this.run(undefined, cb, ...args);
  }

  run(store_value, callback, ...args) {
    return this.#it.run(store_value, () => callback.apply(undefined, args));
  }

  disable() {
    this.#it.disable();
  }

  get name() {
    return this.#name;
  }

  getStore() {
    return this.#it.getStore();
  }

  withScope(store) {
    return new RunScope(this, store);
  }

  _enable() {}

  _propagate(_resource, _triggerResource, _type) {}
}

export class AsyncResource {
  type;
  #context;
  #trigger;

  constructor(type, opts) {
    expect(type, "type", "string");
    this.#trigger = typeof opts === "number" ? opts : opts?.triggerAsyncId === undefined ? 0 : opts.triggerAsyncId;
    $$check(Number.isSafeInteger(this.#trigger) && this.#trigger >= -1);
    this.type = type;
    this.#context = new Context(type);
  }

  emitBefore() {
    return true;
  }

  emitAfter() {
    return true;
  }

  asyncId() {
    return 0;
  }

  triggerAsyncId() {
    return this.#trigger;
  }

  emitDestroy() {}

  runInAsyncScope(fn, thisArg, ...args) {
    return this.#context.runInAsyncScope(() => fn.apply(thisArg, args));
  }

  bind(fn, thisArg) {
    expect(fn, "fn", "function");
    const resource = this;
    const bound = function (...args) {
      return resource.runInAsyncScope(fn, this, ...args);
    };
    return Object.defineProperty(thisArg === undefined ? bound : this.runInAsyncScope.bind(this, fn, thisArg), "length", { value: fn.length, configurable: true });
  }

  static bind(fn, type, thisArg) {
    return new AsyncResource(type || fn.name || "bound-anonymous-fn").bind(fn, thisArg);
  }
}
