// Hardcoded module "node:domain"
// Port of node v26.3.0 lib/domain.js. Async propagation rides on
// AsyncLocalStorage instead of node's createHook init/before/after hooks.
const EventEmitter = require("node:events");
const { AsyncLocalStorage } = require("node:async_hooks");
const { domainHooks } = require("internal/shared");

const ObjectDefineProperty = Object.defineProperty;
const ArrayPrototypeLastIndexOf = Array.prototype.lastIndexOf;
const ArrayPrototypeIndexOf = Array.prototype.indexOf;
const ArrayPrototypeSlice = Array.prototype.slice;
const ArrayPrototypeSplice: (this: unknown[], start: number, deleteCount?: number) => unknown[] =
  Array.prototype.splice;
const ArrayPrototypePush = Array.prototype.push;
const AsyncLocalStoragePrototypeGetStore = AsyncLocalStorage.prototype.getStore;
const AsyncLocalStoragePrototypeEnterWith = AsyncLocalStorage.prototype.enterWith;
const ProcessNextTick = process.nextTick;

const setDomainErrorHandler = $newCppFunction("BunProcess.cpp", "jsFunctionSetDomainErrorHandler", 3);

type AnyFunction = (...args: any[]) => unknown;

declare global {
  namespace $Node {
    interface Domain extends EventEmitter {
      members: unknown[];
      domain?: Domain | null;
      _errorHandler(er: unknown): boolean;
      enter(): void;
      exit(): void;
      add(ee: object): void;
      remove(ee: object): void;
      run(fn: AnyFunction, ...args: unknown[]): unknown;
      intercept(cb: AnyFunction): AnyFunction;
      bind(cb: AnyFunction): AnyFunction;
    }
  }
}

interface DomainError extends Error {
  domainBound?: unknown;
  domainThrown?: boolean;
}

const exports: any = {};

// Each ALS box snapshots {d: activeDomain, token, tick, depth}; the stack stays global.
const als = new AsyncLocalStorage();

let stack: any[] = [];

let globalActive: any = null;

// A stale box.token means node's before() hook would have fired for the callback.
let currentToken = 0;
let currentTick = 0;

// Tick-boundary stand-in for the after() hook:
// https://github.com/nodejs/node/blob/v26.3.0/lib/domain.js#L106
let isTokenInvalidationQueued = false;

function invalidateToken() {
  isTokenInvalidationQueued = false;
  ++currentToken;
  ++currentTick;
}

function invalidateTokenAfterTick() {
  if (isTokenInvalidationQueued) return;
  isTokenInvalidationQueued = true;
  ProcessNextTick.$call(process, invalidateToken);
}

function setActive(d: any) {
  globalActive = d;
  AsyncLocalStoragePrototypeEnterWith.$call(als, { d, token: ++currentToken, tick: currentTick, depth: stack.length });
  invalidateTokenAfterTick();
}

function isCurrentExecution(box: any): boolean {
  if (box === undefined) return false;
  if (box.token === currentToken) return true;
  // A call in another async context has returned, and the stack is as it was before it.
  const { depth } = box;
  return box.tick === currentTick && depth > 0 && depth === stack.length && stack[depth - 1] === box.d;
}

function hasRestoredDomain(box: any): boolean {
  return box !== undefined && !isCurrentExecution(box) && box.d != null && typeof box.d._errorHandler === "function";
}

// Lazy equivalent of node's after() hook: exits the domain restored from the async context.
let restoredDomain: any = null;
let restoredDomainIndex = -1;

function exitRestoredDomain() {
  if (restoredDomain === null) return;
  if (restoredDomainIndex < stack.length && stack[restoredDomainIndex] === restoredDomain) {
    stack.length = restoredDomainIndex;
    globalActive = stack.length === 0 ? undefined : stack[stack.length - 1];
    ++currentToken;
  }
  restoredDomain = null;
  restoredDomainIndex = -1;
}

function getActiveDomain(): any {
  const box = AsyncLocalStoragePrototypeGetStore.$call(als);
  if (isCurrentExecution(box)) return globalActive;
  exitRestoredDomain();
  if (hasRestoredDomain(box)) return box.d;
  return globalActive;
}

function getDomainStack(): any[] {
  const box = AsyncLocalStoragePrototypeGetStore.$call(als);
  if (isCurrentExecution(box)) return stack;
  exitRestoredDomain();
  if (hasRestoredDomain(box)) {
    const s = ArrayPrototypeSlice.$call(stack);
    ArrayPrototypePush.$call(s, box.d);
    return s;
  }
  return stack;
}

// Equivalent of node's before() hook: pushes the domain restored from the async context onto the global stack.
function enterRestoredDomain() {
  const box = AsyncLocalStoragePrototypeGetStore.$call(als);
  if (isCurrentExecution(box)) return;
  exitRestoredDomain();
  if (hasRestoredDomain(box)) {
    restoredDomain = box.d;
    restoredDomainIndex = stack.length;
    ArrayPrototypePush.$call(stack, box.d);
    setActive(box.d);
  }
}

function defineDomain(object: object, value: Domain | null) {
  const descriptor = { __proto__: null, configurable: true, enumerable: false, value, writable: true };
  ObjectDefineProperty(object, "domain", descriptor);
}

const activeDescriptor = {
  __proto__: null,
  configurable: true,
  enumerable: true,
  get: function () {
    return getActiveDomain();
  },
  set: function (arg: any) {
    enterRestoredDomain();
    setActive(arg);
  },
} as PropertyDescriptor;
ObjectDefineProperty(process, "domain", activeDescriptor);

ObjectDefineProperty(exports, "_stack", {
  __proto__: null,
  configurable: true,
  enumerable: true,
  get: function () {
    return getDomainStack();
  },
  set: function (arg: any) {
    stack = arg;
  },
} as PropertyDescriptor);

// The active domain is always the one that we're currently in.
ObjectDefineProperty(exports, "active", activeDescriptor);

// node installs its capture callback only while a domain on the stack has an
// 'error' listener: https://github.com/nodejs/node/blob/v26.3.0/lib/domain.js#L158
function stackHasErrorListener(s: any[]): boolean {
  for (let i = 0; i < s.length; i++) {
    const d = s[i];
    if (
      d != null &&
      typeof d._errorHandler === "function" &&
      typeof d.listenerCount === "function" &&
      d.listenerCount("error") > 0
    ) {
      return true;
    }
  }
  return false;
}

// isEntryPointError: the entry module itself threw, so a domain restored for an async callback does not apply.
function domainWouldHandleError(isEntryPointError: boolean): boolean {
  if (!isEntryPointError) return stackHasErrorListener(getDomainStack());
  exitRestoredDomain();
  return stackHasErrorListener(stack);
}

function domainUncaughtExceptionClear() {
  restoredDomain = null;
  restoredDomainIndex = -1;
  stack.length = 0;
  setActive(null);
}

function dispatchFatalError(er: any, isEntryPointError: boolean) {
  if (isEntryPointError) exitRestoredDomain();
  else enterRestoredDomain();
  if (stackHasErrorListener(stack)) {
    // node's callback is process.domain._errorHandler(er); fall back to the
    // stack top where node would throw on a nulled process.domain.
    let active = globalActive;
    if (active === null || active === undefined) {
      active = stack[stack.length - 1];
      setActive(active);
    }
    if (typeof active._errorHandler === "function") {
      active._errorHandler(er);
      return true;
    }
  }
  domainUncaughtExceptionClear();
  return false;
}

// Called in the async context that the promise was rejected in.
function emitUnhandledRejection(reason: unknown): boolean | undefined {
  const domain = (AsyncLocalStoragePrototypeGetStore.$call(als) as any)?.d;
  return domain ? !!domain.emit("error", reason) : undefined;
}

class Domain extends EventEmitter {
  declare members: any[];
  declare domain?: Domain | null;

  constructor() {
    super();
    this.members = [];
  }

  _errorHandler(er: any) {
    let caught = false;

    if ((typeof er === "object" && er !== null) || typeof er === "function") {
      defineDomain(er, this);
      er.domainThrown = true;
    }
    while (getActiveDomain() === this && ArrayPrototypeLastIndexOf.$call(stack, this) !== -1) {
      this.exit();
    }

    if (stack.length === 0) {
      if (this.listenerCount("error") > 0) {
        caught = this.emit("error", er);
      }
    } else {
      try {
        caught = this.emit("error", er);
      } catch (er2) {
        const remaining = stack.length;
        if (remaining) {
          setActive(stack[remaining - 1]);
          caught = getActiveDomain()._errorHandler(er2);
        } else {
          throw er2;
        }
      }
    }

    domainUncaughtExceptionClear();

    return caught;
  }

  enter() {
    enterRestoredDomain();
    ArrayPrototypePush.$call(stack, this);
    setActive(this);
  }

  exit() {
    enterRestoredDomain();
    const index = ArrayPrototypeLastIndexOf.$call(stack, this);
    if (index === -1) return;
    ArrayPrototypeSplice.$call(stack, index);

    setActive(stack.length === 0 ? undefined : stack[stack.length - 1]);
  }

  add(ee: any) {
    const eeDomain = ee.domain;
    if (eeDomain === this) return;
    if (eeDomain) eeDomain.remove(ee);

    const thisDomain = this.domain;
    if (thisDomain && ee instanceof Domain) {
      for (let d: Domain | null | undefined = thisDomain; d; d = d.domain) {
        if (ee === d) return;
      }
    }

    defineDomain(ee, this);
    ArrayPrototypePush.$call(this.members, ee);
  }

  remove(ee: any) {
    ee.domain = null;
    const index = ArrayPrototypeIndexOf.$call(this.members, ee);
    if (index !== -1) ArrayPrototypeSplice.$call(this.members, index, 1);
  }

  run(fn: any) {
    this.enter();
    const ret = fn.$apply(this, ArrayPrototypeSlice.$call(arguments, 1));
    this.exit();

    return ret;
  }

  intercept(cb: any) {
    const self = this;

    function runIntercepted(this: any) {
      return intercepted(this, self, cb, arguments);
    }

    return runIntercepted;
  }

  bind(cb: any) {
    const self = this;

    function runBound(this: any) {
      return bound(this, self, cb, arguments);
    }

    defineDomain(runBound, this);

    return runBound;
  }
}
(Domain.prototype as any).members = undefined;

function intercepted(_this: any, self: any, cb: any, fnargs: IArguments) {
  if (fnargs[0] && fnargs[0] instanceof Error) {
    const er: DomainError = fnargs[0];
    er.domainBound = cb;
    er.domainThrown = false;
    defineDomain(er, self);
    self.emit("error", er);
    return;
  }

  self.enter();
  const ret = cb.$apply(_this, ArrayPrototypeSlice.$call(fnargs, 1));
  self.exit();

  return ret;
}

function bound(_this: any, self: any, cb: any, fnargs: IArguments) {
  self.enter();
  const ret = cb.$apply(_this, fnargs);
  self.exit();

  return ret;
}

exports.Domain = Domain;

exports.create = exports.createDomain = function createDomain() {
  return new Domain();
};

// Override EventEmitter methods to make it domain-aware.
EventEmitter.usingDomains = true;

const eventEmit = EventEmitter.prototype.emit;
EventEmitter.prototype.emit = function emit(this: any, ...args: any[]) {
  return emitInDomain(eventEmit, this, args);
};

function emitInDomain(emit: Function, emitter: any, args: ArrayLike<any>) {
  const domain = emitter.domain;

  const type = args[0];
  const shouldEmitError = type === "error" && emitter.listenerCount(type) > 0;

  if (shouldEmitError || domain === null || domain === undefined || emitter === process) {
    return (emit as $AnyCallable).$apply(emitter, args);
  }

  if (type === "error") {
    const er = args.length > 1 && args[1] ? args[1] : $ERR_UNHANDLED_ERROR();

    enterRestoredDomain();

    if (typeof er === "object") {
      er.domainEmitter = emitter;
      defineDomain(er, domain);
      er.domainThrown = false;
    }

    const origDomainsStack = ArrayPrototypeSlice.$call(stack);
    const origActiveDomain = getActiveDomain();
    let idx = stack.length - 1;
    while (idx > -1 && origActiveDomain === stack[idx]) {
      --idx;
    }

    if (idx < 0) {
      stack.length = 0;
    } else {
      ArrayPrototypeSplice.$call(stack, idx + 1);
    }

    setActive(stack.length > 0 ? stack[stack.length - 1] : null);

    domain.emit("error", er);

    stack = origDomainsStack;
    setActive(origActiveDomain);

    return false;
  }

  domain.enter();
  const ret = (emit as $AnyCallable).$apply(emitter, args);
  domain.exit();

  return ret;
}

// What node's replaced EventEmitter.init does first: https://github.com/nodejs/node/blob/v26.3.0/lib/domain.js#L446
domainHooks.bindEmitter = function bindEmitter(emitter: any) {
  defineDomain(emitter, null);
  const active = getActiveDomain();
  if (active && typeof active._errorHandler === "function" && !(emitter instanceof Domain)) {
    emitter.domain = active;
  }
};
domainHooks.emit = emitInDomain;
domainHooks.active = getActiveDomain;

let didWarnOfMakeCallback = false;
domainHooks.makeCallback = function topLevelDomainCallback(target: any, method, ...args) {
  const domain = target.domain;
  if (domain && getActiveDomain() && !didWarnOfMakeCallback) {
    didWarnOfMakeCallback = true;
    process.emitWarning(
      "Using a domain property in MakeCallback is deprecated. Use the " +
        "async_context variant of MakeCallback or the AsyncResource class " +
        "instead. " +
        `(Triggered by calling ${method?.name || "<anonymous>"} on ${target?.constructor?.name}.)`,
      "DeprecationWarning",
      "DEP0097",
    );
  }

  if (domain) domain.enter();
  const ret = (method as AnyFunction).$apply(target, args);
  if (domain) domain.exit();
  return ret;
};
setDomainErrorHandler(dispatchFatalError, domainWouldHandleError, emitUnhandledRejection);

export default exports;
