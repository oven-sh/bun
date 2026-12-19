// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/locks.js
const { builtinChannel, kEmptyObject } = require("internal/shared");
const { validateAbortSignal, validateFunction } = require("internal/validators");
const { converters, createEnumConverter, createDictionaryConverter } = require("internal/webidl");

const enqueue = $newCppFunction("WebLocks.cpp", "jsFunctionWebLocksEnqueue", 5);
const takeDecision = $newCppFunction("WebLocks.cpp", "jsFunctionWebLocksTakeDecision", 0);
const release = $newCppFunction("WebLocks.cpp", "jsFunctionWebLocksRelease", 2);
const query = $newCppFunction("WebLocks.cpp", "jsFunctionWebLocksQuery", 0);
const threadId = $newCppFunction("WebLocks.cpp", "jsFunctionWebLocksThreadId", 0);

const PromisePrototypeThen = Promise.prototype.then;
const kEnumerableProperty = { __proto__: null, enumerable: true } as PropertyDescriptor;

type LockInfo = { name: string; mode: string };
type LockRequest = LockInfo & {
  callback: (lock: LockInfo | null) => unknown;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

// Same values in WebLocks.cpp.
const kGranted = 0;
const kStolen = 2;

const requests = new Map<number, LockRequest>();

function settleWith(request: LockRequest, lock: LockInfo | null, settled: (settle: () => void) => void) {
  let result;
  try {
    result = request.callback(lock);
  } catch (error) {
    settled(() => request.reject(error));
    return;
  }
  if ($isPromise(result)) {
    PromisePrototypeThen.$call(
      result,
      value => {
        settled(() => request.resolve(value));
        processQueue();
      },
      error => {
        settled(() => request.reject(error));
        processQueue();
      },
    );
  } else {
    settled(() => request.resolve(result));
  }
}

function processQueue() {
  let decision: number;
  while ((decision = takeDecision()) !== 0) {
    const kind = decision % 4;
    const id = (decision - kind) / 4;
    const request = requests.$get(id)!;
    if (kind === kGranted) {
      settleWith(request, request, settle => {
        if (!release(request.name, id)) return;
        requests.$delete(id);
        settle();
      });
      continue;
    }
    requests.$delete(id);
    if (kind === kStolen) request.reject(new Error(locks.LOCK_STOLEN_ERROR));
    else settleWith(request, null, settle => settle());
  }
}

function toLockInfos(fields: unknown[]) {
  const infos: object[] = [];
  for (let i = 0; i < fields.length; i += 3) {
    $arrayPush(infos, { name: fields[i], mode: fields[i + 1] ? "shared" : "exclusive", clientId: fields[i + 2] });
  }
  return infos;
}

const locks = {
  LOCK_MODE_SHARED: "shared",
  LOCK_MODE_EXCLUSIVE: "exclusive",
  LOCK_STOLEN_ERROR: "LOCK_STOLEN",
  request(name: string, clientId: string, mode: string, steal: boolean, ifAvailable: boolean, callback) {
    const { promise, resolve, reject } = Promise.withResolvers<unknown>();
    $pokePromiseAsHandled(promise);
    requests.$set(enqueue(name, clientId, mode === "shared", steal, ifAvailable), {
      name,
      mode,
      callback,
      resolve,
      reject,
    });
    processQueue();
    return promise;
  },
  query() {
    const { 0: held, 1: pending } = query();
    return { held: toLockInfos(held), pending: toLockInfos(pending) };
  },
};

const lockRequestStartChannel = builtinChannel("locks.request.start");
const lockRequestGrantChannel = builtinChannel("locks.request.grant");
const lockRequestMissChannel = builtinChannel("locks.request.miss");
const lockRequestEndChannel = builtinChannel("locks.request.end");

const kName = Symbol("kName");
const kMode = Symbol("kMode");
const kConstructLock = Symbol("kConstructLock");
const kConstructLockManager = Symbol("kConstructLockManager");

const convertLockOptions = createDictionaryConverter([
  { key: "ifAvailable", converter: converters.boolean, defaultValue: false },
  { key: "mode", converter: createEnumConverter("LockMode", ["shared", "exclusive"]), defaultValue: "exclusive" },
  { key: "signal", converter: converters.object },
  { key: "steal", converter: converters.boolean, defaultValue: false },
]);

// https://w3c.github.io/web-locks/#api-lock
class Lock {
  constructor(symbol: unknown = undefined, name, mode) {
    if (symbol !== kConstructLock) {
      throw $ERR_ILLEGAL_CONSTRUCTOR();
    }
    this[kName] = name;
    this[kMode] = mode;
  }

  get name() {
    if (this instanceof Lock) {
      return this[kName];
    }
    throw $ERR_INVALID_THIS("Lock");
  }

  get mode() {
    if (this instanceof Lock) {
      return this[kMode];
    }
    throw $ERR_INVALID_THIS("Lock");
  }
}

Object.defineProperties(Lock.prototype, {
  name: kEnumerableProperty,
  mode: kEnumerableProperty,
  [Symbol.toStringTag]: {
    __proto__: null,
    value: "Lock",
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

function createLock(internalLock) {
  return internalLock === null ? null : new Lock(kConstructLock, internalLock.name, internalLock.mode);
}

function convertLockError(error) {
  if (error?.message === locks.LOCK_STOLEN_ERROR) {
    return new DOMException("The operation was aborted", "AbortError");
  }
  return error;
}

function publishLockRequestStart(name, mode) {
  if (lockRequestStartChannel.hasSubscribers) {
    lockRequestStartChannel.publish({ name, mode });
  }
}

function publishLockRequestGrant(name, mode) {
  if (lockRequestGrantChannel.hasSubscribers) {
    lockRequestGrantChannel.publish({ name, mode });
  }
}

function publishLockRequestMiss(name, mode, ifAvailable) {
  if (ifAvailable && lockRequestMissChannel.hasSubscribers) {
    lockRequestMissChannel.publish({ name, mode });
  }
}

function publishLockRequestEnd(name, mode, ifAvailable, steal, error) {
  if (lockRequestEndChannel.hasSubscribers) {
    lockRequestEndChannel.publish({ name, mode, ifAvailable, steal, error });
  }
}

// https://w3c.github.io/web-locks/#api-lock-manager
class LockManager {
  constructor(symbol: unknown = undefined) {
    if (symbol !== kConstructLockManager) {
      throw $ERR_ILLEGAL_CONSTRUCTOR();
    }
  }

  // https://w3c.github.io/web-locks/#api-lock-manager-request
  async request(name, options, callback: any = undefined) {
    if (callback === undefined) {
      callback = options;
      options = undefined;
    }

    name = converters.DOMString(name);
    validateFunction(callback, "callback");

    if (options === undefined || typeof options === "function") {
      options = kEmptyObject;
    }

    options = convertLockOptions(options);

    const { mode, ifAvailable, steal, signal } = options;

    validateAbortSignal(signal, "options.signal");

    if (signal) {
      signal.throwIfAborted();
    }

    if (name[0] === "-") {
      throw new DOMException("Lock name may not start with hyphen", "NotSupportedError");
    }

    if (ifAvailable === true && steal === true) {
      throw new DOMException("ifAvailable and steal are mutually exclusive", "NotSupportedError");
    }

    if (mode !== locks.LOCK_MODE_EXCLUSIVE && steal === true) {
      throw new DOMException(`mode: "${locks.LOCK_MODE_SHARED}" and steal are mutually exclusive`, "NotSupportedError");
    }

    if (signal && (steal === true || ifAvailable === true)) {
      throw new DOMException("signal cannot be used with steal or ifAvailable", "NotSupportedError");
    }

    const clientId = `node-${process.pid}-${threadId()}`;
    publishLockRequestStart(name, mode);

    if (signal) {
      return new Promise((resolve, reject) => {
        let lockGranted = false;

        const abortListener = () => {
          if (!lockGranted) {
            reject(signal.reason || new DOMException("The operation was aborted", "AbortError"));
          }
        };

        signal.addEventListener("abort", abortListener, { once: true });

        const wrappedCallback = lock => {
          return PromisePrototypeThen.$call(Promise.$resolve(), () => {
            if (signal.aborted) {
              return undefined;
            }
            lockGranted = true;
            publishLockRequestGrant(name, mode);

            return callback(createLock(lock));
          });
        };

        try {
          const released = locks.request(name, clientId, mode, steal, ifAvailable, wrappedCallback);

          PromisePrototypeThen.$call(
            released,
            result => {
              signal.removeEventListener("abort", abortListener);
              publishLockRequestEnd(name, mode, ifAvailable, steal, undefined);
              resolve(result);
            },
            error => {
              signal.removeEventListener("abort", abortListener);
              const convertedError = convertLockError(error);
              publishLockRequestEnd(name, mode, ifAvailable, steal, convertedError);
              reject(convertedError);
            },
          );
        } catch (error) {
          signal.removeEventListener("abort", abortListener);
          const convertedError = convertLockError(error);
          publishLockRequestEnd(name, mode, ifAvailable, steal, convertedError);
          reject(convertedError);
        }
      });
    }

    // When ifAvailable: true and lock is not available, C++ passes null to indicate no lock granted
    const wrapCallback = internalLock => {
      if (internalLock === null) {
        publishLockRequestMiss(name, mode, ifAvailable);
      } else {
        publishLockRequestGrant(name, mode);
      }
      const lock = createLock(internalLock);
      return callback(lock);
    };

    try {
      const result = await locks.request(name, clientId, mode, steal, ifAvailable, wrapCallback);
      publishLockRequestEnd(name, mode, ifAvailable, steal, undefined);

      return result;
    } catch (error) {
      const convertedError = convertLockError(error);
      publishLockRequestEnd(name, mode, ifAvailable, steal, convertedError);
      throw convertedError;
    }
  }

  // https://w3c.github.io/web-locks/#api-lock-manager-query
  async query() {
    if (this instanceof LockManager) {
      return locks.query();
    }
    throw $ERR_INVALID_THIS("LockManager");
  }
}

Object.defineProperties(LockManager.prototype, {
  request: kEnumerableProperty,
  query: kEnumerableProperty,
  [Symbol.toStringTag]: {
    __proto__: null,
    value: "LockManager",
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

export default {
  Lock,
  LockManager,
  processQueue,
  locks: new LockManager(kConstructLockManager),
};
