// The parts of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/event_target.js that are not native.
const { validateString } = require("internal/validators");

const { addNodeStyleListener, hybridDispatch, eventNames, removeAllListeners, kWeakHandler } = $cpp(
  "JSEventTargetNode.cpp",
  "createNodeEventTargetBinding",
) as {
  addNodeStyleListener(target: EventTarget, type: unknown, listener: object, once: boolean): void;
  hybridDispatch(target: EventTarget, event: Event, nodeValue: unknown): void;
  eventNames(target: EventTarget): string[];
  removeAllListeners(target: EventTarget, type: string): void;
  kWeakHandler: symbol;
};
const countListeners = $newCppFunction("JSEventTarget.cpp", "jsEventTargetGetEventListenersCount", 2);
const getMaxListeners = $newCppFunction("JSEventTargetNode.cpp", "jsFunctionEventTargetGetMaxListeners", 1);

const kIsNodeEventTarget = Symbol("kIsNodeEventTarget");
const kCreateEvent = Symbol("kCreateEvent");

type Listener = ((...args: any[]) => unknown) | { handleEvent(arg: any): unknown };

function validateThis(target: any) {
  if (!target?.[kIsNodeEventTarget]) throw $ERR_INVALID_THIS("NodeEventTarget");
}

function addListener(target: EventTarget, type: string, listener: Listener, once: boolean) {
  if ($isObject(listener)) addNodeStyleListener(target, type, listener, once);
  else target.addEventListener(type, listener);
}

class NodeEventTarget extends EventTarget {
  static defaultMaxListeners = 10;

  setMaxListeners(n: number) {
    validateThis(this);
    require("node:events").setMaxListeners(n, this);
  }

  getMaxListeners(): number {
    validateThis(this);
    return getMaxListeners(this);
  }

  eventNames() {
    validateThis(this);
    return eventNames(this);
  }

  listenerCount(type: string): number {
    validateThis(this);
    return countListeners(this, String(type)) ?? 0;
  }

  off(type: string, listener: Listener, options?: EventListenerOptions | boolean) {
    validateThis(this);
    this.removeEventListener(type, listener, options);
    return this;
  }

  removeListener(type: string, listener: Listener, options?: EventListenerOptions | boolean) {
    validateThis(this);
    this.removeEventListener(type, listener, options);
    return this;
  }

  on(type: string, listener: Listener) {
    validateThis(this);
    addListener(this, type, listener, false);
    return this;
  }

  addListener(type: string, listener: Listener) {
    validateThis(this);
    addListener(this, type, listener, false);
    return this;
  }

  emit(type: string, arg?: unknown) {
    validateThis(this);
    validateString(type, "type");
    const hadListeners = this.listenerCount(type) > 0;
    if (hadListeners) hybridDispatch(this, this[kCreateEvent](arg, type), arg);
    return hadListeners;
  }

  once(type: string, listener: Listener) {
    validateThis(this);
    addListener(this, type, listener, true);
    return this;
  }

  removeAllListeners(type?: string) {
    validateThis(this);
    if (type !== undefined) {
      removeAllListeners(this, String(type));
    } else {
      const names = eventNames(this);
      for (let i = 0; i < names.length; i++) removeAllListeners(this, names[i]);
    }
    return this;
  }

  [kCreateEvent](nodeValue: unknown, type: string): Event {
    return new CustomEvent(type, { detail: nodeValue });
  }
}

const kEnumerableProperty = { __proto__: null, enumerable: true };
Object.defineProperties(NodeEventTarget.prototype, {
  [kIsNodeEventTarget]: { __proto__: null, value: true },
  setMaxListeners: kEnumerableProperty,
  getMaxListeners: kEnumerableProperty,
  eventNames: kEnumerableProperty,
  listenerCount: kEnumerableProperty,
  off: kEnumerableProperty,
  removeListener: kEnumerableProperty,
  on: kEnumerableProperty,
  addListener: kEnumerableProperty,
  once: kEnumerableProperty,
  emit: kEnumerableProperty,
  removeAllListeners: kEnumerableProperty,
});

/** The methods of NodeEventTarget for an object that stands in for `target`. They see the listeners they added, not those of `target`. */
function defineMethodsOfStandIn(standIn: EventTarget, target: EventTarget) {
  const { SafeMap } = require("internal/primordials");
  const added: Map<string, Map<Listener, (event: any) => void>> = new SafeMap();
  const dispatchEvent = target.dispatchEvent.bind(target);
  let maxListeners = NodeEventTarget.defaultMaxListeners;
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

export default {
  Event,
  CustomEvent,
  EventTarget,
  NodeEventTarget,
  defineMethodsOfStandIn,
  eventNames,
  kCreateEvent,
  kWeakHandler,
};
