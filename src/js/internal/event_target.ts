// The parts of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/event_target.js that are not native.
const { validateString } = require("internal/validators");

const NodeEventTarget = $bindgen("EventTarget.bind.ts", "NodeEventTarget");
const eventNames = $bindgen("EventTarget.bind.ts", "eventNames") as (target: EventTarget) => string[];
const kWeakHandler = $bindgen("EventTarget.bind.ts", "weakHandlerSymbol")() as symbol;
const { addEventListener, removeEventListener } = EventTarget.prototype;

type Listener = ((...args: any[]) => unknown) | { handleEvent(arg: any): unknown };

/** The methods of NodeEventTarget for an object that stands in for `target`. They see the listeners they added, not those of `target`. */
function defineNodeEventTargetMethods(standIn: EventTarget, target: EventTarget) {
  const { SafeMap } = require("internal/primordials");
  const added: Map<string, Map<Listener, (event: any) => void>> = new SafeMap();
  const dispatchEvent = target.dispatchEvent.bind(target);
  let maxListeners: number = NodeEventTarget.defaultMaxListeners;
  const isError = (type: string) => type === "error" || type === "messageerror";

  function add(type: string, listener: Listener, once: boolean) {
    if (!$isObject(listener)) return standIn;
    type = `${type}`;
    let listeners = added.get(type);
    if (listeners === undefined) added.set(type, (listeners = new SafeMap()));
    if (listeners!.has(listener)) return standIn;
    const field = isError(type) ? "error" : type === "message" ? "data" : "detail";
    function wrapper(event: any) {
      if (once) off(type, listener);
      if (typeof listener === "function") listener.$call(standIn, event[field]);
      else listener.handleEvent(event[field]);
    }
    listeners!.set(listener, wrapper);
    standIn.addEventListener(type, wrapper);
    return standIn;
  }
  function on(type: string, listener: Listener) {
    return add(type, listener, false);
  }
  function off(type: string, listener: Listener) {
    type = `${type}`;
    const listeners = added.get(type);
    standIn.removeEventListener(type, listeners?.get(listener) ?? listener);
    if (listeners?.delete(listener) && listeners.size === 0) added.delete(type);
    return standIn;
  }
  const methods = {
    __proto__: null,
    on,
    addListener: on,
    off,
    removeListener: off,
    once(type: string, listener: Listener) {
      return add(type, listener, true);
    },
    emit(type: string, arg?: unknown) {
      validateString(type, "type");
      const hadListeners = added.has(type);
      if (isError(type)) dispatchEvent(new ErrorEvent(type, { error: arg }));
      else if (type === "message") dispatchEvent(new MessageEvent(type, { data: arg }));
      else dispatchEvent(new CustomEvent(type, { detail: arg }));
      return hadListeners;
    },
    listenerCount(type: string) {
      return added.get(`${type}`)?.size ?? 0;
    },
    eventNames() {
      return [...added.keys()];
    },
    removeAllListeners(only?: string) {
      for (const type of only === undefined ? added.keys() : [`${only}`]) {
        for (const listener of added.get(type)?.keys() ?? []) off(type, listener);
      }
      return standIn;
    },
    setMaxListeners(n: number) {
      maxListeners = n;
      return standIn;
    },
    getMaxListeners() {
      return maxListeners;
    },
  };
  for (const name in methods) {
    Object.defineProperty(standIn, name, { __proto__: null, value: methods[name], writable: true, configurable: true });
  }
}

/** The getter and the setter of an `on<type>` attribute: https://html.spec.whatwg.org/multipage/webappapis.html#event-handler-idl-attributes */
function eventHandlerAccessors(target: EventTarget, type: string) {
  let handler: any = null;
  function listener(event: unknown) {
    if ($isCallable(handler)) handler.$call(target, event);
  }
  return {
    get: () => handler,
    set(value: unknown) {
      handler = $isObject(value) ? value : null;
      (handler === null ? removeEventListener : addEventListener).$call(target, type, listener);
    },
  };
}

export default {
  Event,
  CustomEvent,
  EventTarget,
  NodeEventTarget,
  defineNodeEventTargetMethods,
  eventHandlerAccessors,
  eventNames,
  kWeakHandler,
};
