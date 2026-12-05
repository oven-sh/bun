// Hardcoded module "cls-hooked"
// Port of cls-hooked 4.2.2 and emitter-listener 1.1.2 (BSD-2-Clause, Copyright (c) 2013-2016 Forrest L Norvell).
// The package follows callbacks with async_hooks.createHook().
const { AsyncScopeStack } = require("internal/async_scope_stack");

const CONTEXTS_SYMBOL = "cls@contexts";
const ERROR_SYMBOL = "error@context";
const BEFORE_SYMBOL = "wrap@before";
const kStack = Symbol("kStack");
const kEntered = Symbol("kEntered");

type Context = Record<PropertyKey, any>;
type AnyFunction = (...args: any[]) => any;

function ok(value: unknown, message: string) {
  if (!value) require("node:assert").ok.$call(undefined, value, message);
}

function noteContextOf(exception: any, context: Context) {
  if ($isObject(exception)) Reflect.set(exception, ERROR_SYMBOL, context);
}

function callIn(namespace: Namespace, context: Context, fn: AnyFunction, thisArg: unknown, args: ArrayLike<unknown>) {
  namespace.enter(context);
  try {
    return fn.$apply(thisArg, args);
  } catch (exception) {
    noteContextOf(exception, context);
    throw exception;
  } finally {
    namespace.exit(context);
  }
}

class Namespace {
  name: string;
  id = -1;
  [kStack] = new AsyncScopeStack<Context>();
  // enter() and exit() can be called from callbacks that have nothing to do with each other.
  [kEntered] = new WeakSet<Context>();

  constructor(name: string) {
    this.name = name;
  }

  get active(): Context | null {
    return this[kStack].active();
  }

  set active(context: Context | null) {
    this[kStack].assign(context);
  }

  set(key: PropertyKey, value: unknown) {
    const { active } = this;
    if (!active) throw new Error("No context available. ns.run() or ns.bind() must be called first.");
    active[key] = value;
    return value;
  }

  get(key: PropertyKey) {
    return this.active?.[key];
  }

  createContext(): Context {
    const context = Object.create(this.active || Object.prototype);
    context._ns_name = this.name;
    context.id = -1;
    return context;
  }

  run(fn: AnyFunction) {
    const context = this.createContext();
    callIn(this, context, fn, undefined, [context]);
    return context;
  }

  runAndReturn(fn: AnyFunction) {
    let value;
    this.run(function (context) {
      value = fn(context);
    });
    return value;
  }

  runPromise(fn: AnyFunction) {
    const context = this.createContext();
    const promise = callIn(this, context, fn, undefined, [context]);
    if (!promise || !promise.then || !promise.catch) throw new Error("fn must return a promise.");
    return promise.catch(error => {
      noteContextOf(error, context);
      throw error;
    });
  }

  bind(fn: AnyFunction, context?: Context | null): AnyFunction {
    const bound = context || this.active || this.createContext();
    const self = this;
    return function clsBind(this: unknown) {
      return callIn(self, bound, fn, this, arguments);
    };
  }

  enter(context: Context) {
    ok(context, "context must be provided for entering");
    if ($isObject(context)) this[kEntered].add(context);
    this[kStack].push(context);
  }

  exit(context: Context) {
    ok(context, "context must be provided for exiting");
    const scope = this[kStack].find(context);
    if (scope !== undefined) this[kStack].remove(scope);
    else ok(this[kEntered].has(context), "context not currently entered; can't exit.");
  }

  bindEmitter(emitter: any) {
    ok(emitter.on && emitter.addListener && emitter.emit, "can only bind real EEs");
    const namespace = this;
    const key = "context@" + this.name;
    wrapEmitter(emitter, function attach(listener) {
      if (listener) (listener[CONTEXTS_SYMBOL] ||= Object.create(null))[key] = { namespace, context: namespace.active };
    });
  }

  fromException(exception: any) {
    return exception[ERROR_SYMBOL];
  }
}

function bindListener(listener) {
  const contexts = listener?.[CONTEXTS_SYMBOL];
  if (contexts) {
    for (const name of Object.keys(contexts))
      listener = contexts[name].namespace.bind(listener, contexts[name].context);
  }
  return listener;
}

function bindListeners(listeners) {
  return $isJSArray(listeners) ? listeners.map(bindListener) : bindListener(listeners);
}

function define(object, name: string, value: unknown) {
  const enumerable = !!object[name] && Object.prototype.propertyIsEnumerable.$call(object, name);
  Object.defineProperty(object, name, { __proto__: null, configurable: true, enumerable, writable: true, value });
}

// The marks are those of shimmer, which other packages wrap the same emitters with.
function wrap(object, name: string, wrapper: (original: AnyFunction) => AnyFunction) {
  const original = object[name];
  const wrapped = wrapper(original);
  define(wrapped, "__original", original);
  define(wrapped, "__unwrap", () => {
    if (object[name] === wrapped) define(object, name, original);
  });
  define(wrapped, "__wrapped", true);
  define(object, name, wrapped);
}

function listenersOf(emitter, event): AnyFunction[] {
  const listeners = emitter._events?.[event];
  return $isJSArray(listeners) ? (listeners as AnyFunction[]) : listeners ? [listeners] : [];
}

function adding(on: AnyFunction) {
  return function added(this: any, event, listener) {
    const existing = listenersOf(this, event).slice();
    try {
      const returned = on.$call(this, event, listener);
      for (const added of listenersOf(this, event)) {
        if (existing.includes(added)) continue;
        const before = this[BEFORE_SYMBOL];
        if ($isCallable(before)) before(added);
        else if ($isJSArray(before)) for (const attach of before as AnyFunction[]) attach(added);
      }
      return returned;
    } finally {
      if (!this.on.__wrapped) wrap(this, "on", adding);
      if (!this.addListener.__wrapped) wrap(this, "addListener", adding);
    }
  };
}

function emitting(emit: AnyFunction) {
  return function emitted(this: any, event) {
    let unbound = this._events?.[event];
    if (!unbound) return emit.$apply(this, arguments);

    wrap(
      this,
      "removeListener",
      removeListener =>
        function removed(this: any) {
          this._events[event] = unbound;
          try {
            return removeListener.$apply(this, arguments);
          } finally {
            unbound = this._events[event];
            this._events[event] = bindListeners(unbound);
          }
        },
    );
    try {
      this._events[event] = bindListeners(unbound);
      return emit.$apply(this, arguments);
    } finally {
      this.removeListener.__unwrap?.();
      this._events[event] = unbound;
    }
  };
}

function wrapEmitter(emitter, attach: AnyFunction) {
  if (!emitter.removeListener) throw new Error("can only wrap real EEs");

  const before = emitter[BEFORE_SYMBOL];
  if (!before) define(emitter, BEFORE_SYMBOL, attach);
  else if ($isCallable(before)) define(emitter, BEFORE_SYMBOL, [before, attach]);
  else if ($isJSArray(before)) before.push(attach);

  if (emitter.__wrapped) return;
  wrap(emitter, "addListener", adding);
  wrap(emitter, "on", adding);
  wrap(emitter, "emit", emitting);
  define(emitter, "__unwrap", () => {
    emitter.addListener.__unwrap?.();
    emitter.on.__unwrap?.();
    emitter.emit.__unwrap?.();
    delete emitter[BEFORE_SYMBOL];
    delete emitter.__wrapped;
  });
  define(emitter, "__wrapped", true);
}

function getNamespace(name: string) {
  return process.namespaces[name];
}

function createNamespace(name: string) {
  ok(name, "namespace must be given a name.");
  return (process.namespaces[name] = new Namespace(name));
}

function destroyNamespace(name: string) {
  const namespace = getNamespace(name);
  ok(namespace, `can't delete nonexistent namespace! "${name}"`);
  ok(namespace.id, "don't assign to process.namespaces directly!");
  process.namespaces[name] = null;
}

function reset() {
  process.namespaces = Object.create(null);
}

process.namespaces ??= {};

export default { getNamespace, createNamespace, destroyNamespace, reset, ERROR_SYMBOL };
