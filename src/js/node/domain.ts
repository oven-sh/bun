// Import Events
let EventEmitter: typeof import("./events").default | undefined;

const AsyncContextFrame = require("internal/async_context_frame");

const setDomainErrorHandler = $newCppFunction("BunProcess.cpp", "jsFunctionSetDomainErrorHandler", 1);

const { defineProperty: ObjectDefineProperty, is: ObjectIs } = Object;
const { get: weakMapGet, set: weakMapSet } = WeakMap.prototype;
const arrayFilter = Array.prototype.filter;

type AnyFunction = (...args: any[]) => unknown;

declare global {
  namespace $Node {
    interface Domain extends EventEmitter {
      add(emitter: EventEmitter): void;
      remove(emitter: EventEmitter): void;
      bind(fn: AnyFunction): AnyFunction;
      intercept(fn: AnyFunction): AnyFunction;
      run(fn: AnyFunction, ...args: unknown[]): unknown;
      dispose(): this;
      enter(): this;
      exit(): this;
    }
  }
}

interface DomainError extends Error {
  domainBound?: unknown;
  domainEmitter?: unknown;
  domainThrown?: boolean;
}

interface DomainModule {
  createDomain(): $Node.Domain;
  create(): $Node.Domain;
  _stack: $Node.Domain[];
  active: $Node.Domain | null;
}

const createStack = () => new (require("internal/async_scope_stack").AsyncScopeStack)<$Node.Domain>();
let stack: ReturnType<typeof createStack>;
type Scope = ReturnType<typeof stack.top>;

// Node leaves a domain entered when its function throws, and looks at the stack if nobody catches. Here the domain is left
// and the stack is noted: the async context of the throw is often gone by then.
interface Thrown {
  domains: $Node.Domain[];
  unwoundTo: Scope;
}
const thrownObjects = new WeakMap<object, Thrown | undefined>();
let thrownPrimitive: unknown;
let thrownPrimitiveIn: Thrown | undefined;
let callsInProgress = 0;

// The Bun.ModuleGraph a domain was made in.
const graphs = new WeakMap<$Node.Domain, object>();
const memberListeners = new WeakMap<$Node.EventEmitter, AnyFunction | undefined>();

function domainsOf(error: unknown): $Node.Domain[] {
  const thrown: Thrown | undefined = $isObject(error)
    ? weakMapGet.$call(thrownObjects, error)
    : ObjectIs(error, thrownPrimitive)
      ? thrownPrimitiveIn
      : undefined;
  const top = stack.top();
  return thrown !== undefined && (top === undefined || top === thrown.unwoundTo) ? thrown.domains : stack.values();
}

function setThrown(error: unknown, thrown: Thrown | undefined) {
  if ($isObject(error)) {
    weakMapSet.$call(thrownObjects, error, thrown);
  } else {
    thrownPrimitive = error;
    thrownPrimitiveIn = thrown;
  }
}

function callIn(d: $Node.Domain, fn: AnyFunction, thisArg: unknown, args: ArrayLike<unknown>) {
  d.enter();
  const scope = stack.top();
  let result: unknown;
  callsInProgress++;
  try {
    result = fn.$apply(thisArg, args);
  } catch (error) {
    const domains = domainsOf(error);
    if (scope?.value === d && stack.includes(scope)) stack.popThrough(scope);
    setThrown(error, { domains, unwoundTo: stack.top() });
    throw error;
  } finally {
    callsInProgress--;
  }
  d.exit();
  return result;
}

function setDomainOf(object: object, d: $Node.Domain) {
  ObjectDefineProperty(object, "domain", {
    __proto__: null,
    configurable: true,
    enumerable: false,
    value: d,
    writable: true,
  });
}

// A domain's 'error' listeners run outside of it, or what they throw would come back to them.
function popInnermost(domains: $Node.Domain[]): $Node.Domain {
  let length = domains.length;
  const innermost = domains[length - 1];
  while (length > 0 && domains[length - 1] === innermost) length--;
  domains.length = length;
  return innermost;
}

function emitErrorIn(domains: $Node.Domain[], d: $Node.Domain, error: unknown) {
  let outermost: Scope;
  for (let i = 0; i < domains.length; i++) {
    const scope = stack.push(domains[i]);
    outermost ??= scope;
  }
  try {
    d.emit("error", error);
  } finally {
    if (outermost !== undefined && stack.includes(outermost)) stack.popThrough(outermost);
  }
}

// `process.domain` takes any value.
function listens(d: $Node.Domain): boolean {
  return $isCallable(d.listenerCount) && d.listenerCount("error") > 0;
}

function someListens(domains: $Node.Domain[]): boolean {
  for (let i = 0; i < domains.length; i++) if (listens(domains[i])) return true;
  return false;
}

// https://github.com/nodejs/node/blob/v26.3.0/lib/domain.js#L213
// `graph`: its onError comes after the domains that it made, and before those around it.
function handleError(error: unknown, isRejection: boolean, graph: object | undefined): boolean {
  let domains = domainsOf(error);
  if (graph !== undefined) {
    domains = arrayFilter.$call(domains, d => weakMapGet.$call(graphs, d) === graph);
    if (!someListens(domains)) return false;
  }
  setThrown(error, undefined);

  // reportError() and dispatchEvent() report with their caller still on the stack.
  if (!isRejection && callsInProgress === 0 && graph === undefined) stack.unshare();
  stack.hide();
  if (!someListens(domains)) return false;
  for (;;) {
    const d = popInnermost(domains);
    if (!listens(d)) continue;
    if (isRejection) {
      d.emit("error", error);
      return true;
    }
    if ($isObject(error)) {
      setDomainOf(error, d);
      (error as DomainError).domainThrown = true;
    }
    try {
      emitErrorIn(domains, d, error);
      return true;
    } catch (thrownByListener) {
      setThrown(thrownByListener, undefined);
      stack.hide();
      if (!someListens(domains)) throw thrownByListener;
      error = thrownByListener;
    }
  }
}

// Export Domain
var domain = {} as DomainModule;
domain.createDomain = domain.create = function () {
  if (!EventEmitter) {
    EventEmitter = require("node:events");
    install();
  }
  var d = new EventEmitter!() as $Node.Domain;
  const graph = AsyncContextFrame.currentGraph();
  if (graph !== undefined) weakMapSet.$call(graphs, d, graph);

  function onMemberError(this: $Node.EventEmitter, e?: unknown) {
    if (this.listenerCount("error") > 1) return;
    e ||= $ERR_UNHANDLED_ERROR();
    if (typeof e === "object") {
      (e as DomainError).domainEmitter = this;
      setDomainOf(e!, d);
      (e as DomainError).domainThrown = false;
    }
    const domains = stack.values();
    popInnermost(domains);
    stack.runHidden(() => emitErrorIn(domains, d, e));
  }

  d.add = function (emitter: $Node.EventEmitter) {
    const previous = weakMapGet.$call(memberListeners, emitter);
    if (previous !== undefined) emitter.removeListener("error", previous);
    emitter.on("error", onMemberError);
    weakMapSet.$call(memberListeners, emitter, onMemberError);
  };
  d.remove = function (emitter: $Node.EventEmitter) {
    if (weakMapGet.$call(memberListeners, emitter) === onMemberError) {
      weakMapSet.$call(memberListeners, emitter, undefined);
    }
    emitter.removeListener("error", onMemberError);
  };
  d.bind = function (fn: AnyFunction) {
    function runBound(this: unknown) {
      return callIn(d, fn, this, arguments);
    }
    setDomainOf(runBound, d);
    return runBound;
  };
  d.intercept = function (fn: AnyFunction) {
    return function runIntercepted(this: unknown, err?: unknown, ...args: unknown[]) {
      if (!(err instanceof Error)) return callIn(d, fn, this, args);
      (err as DomainError).domainBound = fn;
      (err as DomainError).domainThrown = false;
      setDomainOf(err, d);
      d.emit("error", err);
    };
  };
  d.run = function (this: $Node.Domain, fn: AnyFunction, ...args: unknown[]) {
    return callIn(this, fn, this, args);
  };
  d.dispose = function (this: $Node.Domain) {
    this.removeAllListeners();
    return this;
  };
  d.enter = function (this: $Node.Domain) {
    stack.push(this);
    return this;
  };
  d.exit = function (this: $Node.Domain) {
    const scope = stack.find(this);
    if (scope !== undefined) stack.popThrough(scope);
    return this;
  };
  return d;
};

domain._stack = [];
domain.active = null;

// Not at load: a compiled program that never creates a domain leaves all of this out.
function install() {
  stack = createStack();
  setDomainErrorHandler(handleError);
  const active = {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get: () => stack.active(),
    set: (value: $Node.Domain | null | undefined) => stack.assign(value),
  };
  ObjectDefineProperty(process, "domain", active);
  ObjectDefineProperty(domain, "active", active);
  ObjectDefineProperty(domain, "_stack", {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get: () => stack.values(),
    set() {},
  });
}

export default domain;
