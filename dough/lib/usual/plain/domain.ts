"use dough";
// After engine/host/js/bun/node-domain.js
import EventEmitter from "node:events";

const domain = {}, stack = [], whole = process;

const create = (domain.createDomain = domain.create = function () {
  const made = new EventEmitter();
  function emitError(e) {
    $$check(e);
    if (typeof e === "object") (e.domainEmitter = this), Object.defineProperty(e, "domain", { configurable: true, value: made, writable: true }), (e.domainThrown = false);
    made.emit("error", e);
  }
  const tried = (fn, on, args) => {
    try {
      return fn.apply(on, args);
    } catch (e) {
      emitError(e);
    }
  };
  made.add = function (emitter) {
    emitter.on("error", emitError);
  };
  made.remove = function (emitter) {
    emitter.removeListener("error", emitError);
  };
  made.bind = function (fn) {
    return function () {
      tried(fn, null, [...arguments]);
    };
  };
  made.intercept = function (fn) {
    return function (e) {
      e ? emitError(e) : tried(fn, null, [...arguments].slice(1));
    };
  };
  made.run = function (fn, ...args) {
    this.enter();
    try {
      return tried(fn, this, args);
    } finally {
      this.exit();
    }
  };
  made.dispose = function () {
    return this.removeAllListeners(), this;
  };
  made.enter = function () {
    stack.push(this);
    return (domain.active = whole.domain = this);
  };
  made.exit = function () {
    const at = stack.lastIndexOf(this);
    if (at >= 0) stack.splice(at), (domain.active = whole.domain = stack.at(-1) ?? null);
    return this;
  };
  return made;
});

domain._stack = stack;
domain.active = null;

export default domain;
export { create, create as createDomain, stack as _stack };
export const active = null;
