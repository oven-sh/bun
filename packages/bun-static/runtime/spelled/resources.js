// AsyncResource, for a program that has no context to carry.
// Spelled, without the system library: ^(?![^]*(\b(AsyncLocalStorage|createHook|EventEmitterAsyncResource|eval)\b|"(node:)?domain"))[^]*\bAsyncResource\b

const PATH = "node:async_hooks.AsyncResource";
function AsyncResource(type, options) {
  const id = ($runtimeOnly(), typeof options === "number" ? options : options?.triggerAsyncId);
  if (!(this instanceof AsyncResource)) onBytes(AsyncResource, undefined);
  if (typeof type !== "string" || (id !== undefined && !isUpTo(id, 2 ** 31)))
    engine("new", AsyncResource, type, options);
  [this.type, this.$$trigger] = [type, id ?? 0];
}
function bind(f, self) {
  if (typeof f !== "function") onBytes(bind, undefined, f);
  const resource = this;
  const bound = function (...args) {
    return resource.runInAsyncScope(f, self === undefined ? this : self, ...args);
  };
  return Object.defineProperties(bound, {
    length: { __proto__: null, value: f.length },
    name: { __proto__: null, value: self === undefined ? "bound" : "bound runInAsyncScope" },
  });
}
if (__open) {
  HOST[PATH] = Object.defineProperties(AsyncResource, Object.getOwnPropertyDescriptors(HOST[PATH] ?? {}));
  provide(`${PATH}.prototype`, {
    bind,
    runInAsyncScope: (f, self, ...args) => $call(f, self, ...args),
    emitDestroy() {},
    asyncId: () => 0,
    triggerAsyncId() {
      return this.$$trigger ?? badReceiver();
    },
  });
}
