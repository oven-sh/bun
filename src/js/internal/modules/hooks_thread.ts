// The thread that module.register() hooks run on, and the side of it that the registering thread sees.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/hooks.js
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/worker.js
const { isAnyArrayBuffer, isArrayBufferView } = require("node:util/types");
const { validateObject, validateString } = require("internal/validators");
const { MessageChannel, SHARE_ENV, receiveMessageOnPort } = require("node:worker_threads");
const {
  defaultLoad,
  defaultResolve,
  getCWDURL,
  getImportConditions,
  isDefaultLoadContext,
  throwIfInvalidParentURL,
  throwUnknownModuleFormat,
} = require("internal/modules/defaults");

const { add: AtomicsAdd, load: AtomicsLoad, notify: AtomicsNotify, wait: AtomicsWait } = Atomics;

let hasWarnedAboutImportAssertions = false;
function emitImportAssertionWarning() {
  if (hasWarnedAboutImportAssertions) return;
  hasWarnedAboutImportAssertions = true;
  process.emitWarning("Use `importAttributes` instead of `importAssertions`", "ExperimentalWarning");
}

function defineImportAssertionAlias(context) {
  return Object.defineProperty(context, "importAssertions", {
    __proto__: null,
    configurable: true,
    get() {
      emitImportAssertionWarning();
      return this.importAttributes;
    },
    set(value) {
      emitImportAssertionWarning();
      Reflect.set(this, "importAttributes", value);
    },
  });
}

interface KeyedHook {
  fn: Function;
  url: string;
  next?: KeyedHook;
}

function validateOutput(hookErrIdentifier: string, output) {
  if (typeof output !== "object" || output === null) {
    throw $ERR_INVALID_RETURN_VALUE("an object", hookErrIdentifier, output);
  }
}

function nextHookFactory({ fn: hook, url: hookFilePath, next }: KeyedHook, meta, validateArgs) {
  const { hookName } = meta;
  const nextHookName = `next${hookName[0].toUpperCase()}${hookName.slice(1)}`;
  const nextNextHook = next
    ? nextHookFactory(next, meta, validateArgs)
    : function chainAdvancedTooFar() {
        throw $ERR_INTERNAL_ASSERTION(`ESM custom loader '${hookName}' advanced beyond the end of the chain.`);
      };

  return Object.defineProperty(
    async (arg0: string | undefined = undefined, context?) => {
      meta.hookErrIdentifier = `${hookFilePath} '${hookName}'`;
      validateArgs(`${meta.hookErrIdentifier} hook's ${nextHookName}()`, arg0, context);
      const outputErrIdentifier = `${hookFilePath} '${hookName}' hook's ${nextHookName}()`;

      if (!next) meta.chainFinished = true;
      if (context) Object.assign(meta.context, context);

      const output = await hook(arg0, meta.context, nextNextHook);
      validateOutput(outputErrIdentifier, output);
      if (output.shortCircuit === true) meta.shortCircuited = true;
      return output;
    },
    "name",
    { __proto__: null, value: nextHookName },
  );
}

async function runChain(chain: KeyedHook, hookName: string, arg0: string, context, validateArgs) {
  const meta = { chainFinished: false, context, hookErrIdentifier: "", hookName, shortCircuited: false };
  const output = await nextHookFactory(chain, meta, validateArgs)(arg0, defineImportAssertionAlias(context));
  const { hookErrIdentifier } = meta;
  validateOutput(hookErrIdentifier, output);
  if (output.shortCircuit !== true && !meta.chainFinished && !meta.shortCircuited) {
    throw $ERR_LOADER_CHAIN_INCOMPLETE(
      `"${hookErrIdentifier}" did not call the next hook in its chain and did not explicitly signal a short circuit. If this is intentional, include \`shortCircuit: true\` in the hook's return.`,
    );
  }
  return { output, hookErrIdentifier };
}

let hasWarnedAboutGlobalPreload = false;

// The resolver of the calling thread knows more: `--tsconfig-override`, and how to install a package.
const notFoundRequests = new WeakMap<object, [specifier: string, parentURL: unknown]>();
function shouldRetryOnCallerThread({ method, args }, error) {
  const notFound = method === "resolve" ? notFoundRequests.get(error) : undefined;
  return notFound !== undefined && notFound[0] === args[0] && notFound[1] === args[1];
}

function createInThreadHooks() {
  const defaultResults = new WeakMap<object, { url: string; format: unknown; source: unknown }>();
  let resolveChain: KeyedHook = {
    fn(specifier, context) {
      try {
        return defaultResolve(specifier, context);
      } catch (error: any) {
        if (error?.code === "ERR_MODULE_NOT_FOUND" && context.conditions === getImportConditions()) {
          notFoundRequests.set(error, [specifier, context.parentURL]);
        }
        throw error;
      }
    },
    url: "node:internal/modules/esm/resolve",
  };
  let loadChain: KeyedHook = {
    fn(url, context) {
      const isUntouched = isDefaultLoadContext(url, context);
      const result = defaultLoad(url, context, true);
      if (isUntouched) defaultResults.set(context, { url, format: result.format, source: result.source });
      return result;
    },
    url: "node:internal/modules/esm/load",
  };

  const hooks = {
    __proto__: null,

    async register(specifier: string, parentURL: string, data?) {
      const { globalPreload, initialize, resolve, load } = await importModule(specifier, parentURL, {
        __proto__: null,
      });
      if (!initialize && globalPreload && !hasWarnedAboutGlobalPreload) {
        hasWarnedAboutGlobalPreload = true;
        process.emitWarning("`globalPreload` has been removed; use `initialize` instead.", "UnsupportedWarning");
      }
      if (resolve) resolveChain = { fn: resolve, url: specifier, next: resolveChain };
      if (load) loadChain = { fn: load, url: specifier, next: loadChain };
      await initialize?.(data);
    },

    async resolve(originalSpecifier: string, parentURL, importAttributes = { __proto__: null }) {
      throwIfInvalidParentURL(parentURL);
      const { output, hookErrIdentifier } = await runChain(
        resolveChain,
        "resolve",
        originalSpecifier,
        { conditions: getImportConditions(), importAttributes, parentURL },
        (hookErrIdentifier, specifier, context) => {
          validateString(specifier, `${hookErrIdentifier} specifier`);
          if (context) validateObject(context, `${hookErrIdentifier} context`);
        },
      );

      const { format, url } = output;
      if (typeof url !== "string" || !URL.canParse(url)) {
        throw $ERR_INVALID_RETURN_PROPERTY_VALUE("a URL string", hookErrIdentifier, "url", url);
      }

      let resolvedImportAttributes;
      if (!("importAttributes" in output) && "importAssertions" in output) {
        emitImportAssertionWarning();
        resolvedImportAttributes = output.importAssertions;
      } else {
        resolvedImportAttributes = output.importAttributes;
      }
      if (resolvedImportAttributes != null && typeof resolvedImportAttributes !== "object") {
        throw $ERR_INVALID_RETURN_PROPERTY_VALUE(
          "an object",
          hookErrIdentifier,
          "importAttributes",
          resolvedImportAttributes,
        );
      }
      if (format != null && typeof format !== "string") {
        throw $ERR_INVALID_RETURN_PROPERTY_VALUE("a string", hookErrIdentifier, "format", format);
      }
      return { __proto__: null, format, importAttributes: resolvedImportAttributes, url };
    },

    async load(url: string, context: any = {}) {
      const { output, hookErrIdentifier } = await runChain(
        loadChain,
        "load",
        url,
        context,
        (hookErrIdentifier, nextUrl, context) => {
          if (typeof nextUrl !== "string") {
            throw $ERR_INVALID_ARG_TYPE(`${hookErrIdentifier} url`, ["a URL string"], nextUrl);
          }
          if (!URL.canParse(nextUrl)) {
            throw $ERR_INVALID_ARG_VALUE(`${hookErrIdentifier} url`, nextUrl, "should be a URL string");
          }
          if (context) validateObject(context, `${hookErrIdentifier} context`);
        },
      );

      const { format, source, responseURL = url } = output;
      if (typeof responseURL !== "string" || URL.parse(responseURL)?.href !== responseURL) {
        throw $ERR_INVALID_RETURN_PROPERTY_VALUE(
          "undefined or a fully resolved URL string",
          hookErrIdentifier,
          "responseURL",
          responseURL,
        );
      }
      if (format == null) throwUnknownModuleFormat(url, format);
      if (typeof format !== "string") {
        throw $ERR_INVALID_RETURN_PROPERTY_VALUE("a string", hookErrIdentifier, "format", format);
      }
      if (source != null && typeof source !== "string" && !isAnyArrayBuffer(source) && !isArrayBufferView(source)) {
        throw $ERR_INVALID_RETURN_PROPERTY_VALUE(
          "a string, an ArrayBuffer, or a TypedArray",
          hookErrIdentifier,
          "source",
          source,
        );
      }

      const untouched = defaultResults.get(context);
      const isDefault =
        untouched !== undefined && untouched.url === url && untouched.format === format && untouched.source === source;
      return { __proto__: null, format, responseURL, source, isDefault };
    },
  };

  const importModule = require("internal/modules/hooks").becomeHooksThread(hooks);
  return hooks;
}

const errorConstructors = {
  __proto__: null,
  AggregateError,
  Error,
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
};

function serializeError(error, seen = new Set()) {
  const { inspect } = require("node:util");
  if (typeof error === "symbol") return { symbol: error.description };
  if (error instanceof Error || error instanceof ResolveMessage || error instanceof BuildMessage) {
    if (seen.has(error)) return { value: undefined };
    seen.add(error);
    let constructor: string | undefined;
    const properties = { __proto__: null };
    for (let object = error; object !== null; object = Object.getPrototypeOf(object)) {
      if (Object.hasOwn(object, "constructor")) {
        const name = object.constructor?.name;
        if (name in errorConstructors) constructor ??= name;
      }
      for (const key of Object.getOwnPropertyNames(object)) {
        if (key in properties || key === "__proto__") continue;
        try {
          const value = key === "cause" ? serializeError((error as Error).cause, seen) : structuredClone(error[key]);
          properties[key] = { value, enumerable: Object.prototype.propertyIsEnumerable.$call(object, key) };
        } catch {}
      }
    }
    if (error instanceof BuildMessage) {
      constructor = "SyntaxError";
      delete (properties as { name?: unknown }).name;
    }
    return { constructor: constructor ?? "Error", properties };
  }
  try {
    if (error != null && inspect.custom in error) return { inspected: inspect(error) };
  } catch {}
  try {
    return { value: structuredClone(error) };
  } catch {
    return { value: inspect(error) };
  }
}

function deserializeError(serialized) {
  if (Object.hasOwn(serialized, "symbol")) return Symbol.for(serialized.symbol);
  if (Object.hasOwn(serialized, "inspected")) {
    return { __proto__: null, [Symbol.for("nodejs.util.inspect.custom")]: () => serialized.inspected };
  }
  if (Object.hasOwn(serialized, "value")) return serialized.value;
  const { constructor, properties } = serialized;
  const error = constructor === "AggregateError" ? new AggregateError([]) : new errorConstructors[constructor]();
  for (const key of Object.keys(properties)) {
    const { value, enumerable } = properties[key];
    Object.defineProperty(error, key, {
      __proto__: null,
      value: key === "cause" ? deserializeError(value) : value,
      enumerable,
      configurable: true,
      writable: true,
    });
  }
  return error;
}

function wrapMessage(status: string, body?) {
  if (
    status === "success" ||
    body === null ||
    (typeof body !== "object" && typeof body !== "function" && typeof body !== "symbol")
  ) {
    return { status, body };
  }
  try {
    return { status, body: { serialized: serializeError(body) } };
  } catch {
    return { status, body: {} };
  }
}

const kUnsettledTopLevelAwaitExitCode = 13;

interface ThreadData {
  lock: Int32Array;
  port: MessagePort;
  loaders: string[];
}

// Runs on the new thread ahead of its preloads. What it returns runs after them.
function setUpThread({ lock, port, loaders }: ThreadData) {
  const hooks = createInThreadHooks();

  function wakeUp() {
    AtomicsAdd(lock, 0, 1);
    AtomicsNotify(lock, 0);
  }
  function respond(status: string, body?) {
    try {
      port.postMessage(wrapMessage(status, body));
    } catch (exception) {
      port.postMessage(wrapMessage("error", exception));
    }
    wakeUp();
  }

  let isReady = false;
  let unsettledRequest: object | undefined;
  const { exit } = process;
  process.exit = function (this: unknown, code) {
    respond("exit", code ?? process.exitCode);
    return exit.$apply(this, arguments);
  } as typeof process.exit;
  process.on("uncaughtExceptionMonitor", error => {
    // The thread that waits for a response exits without having seen the `error` event.
    if (isReady && unsettledRequest === undefined) return;
    if (process.listenerCount("uncaughtException") > 0 || process.hasUncaughtExceptionCaptureCallback()) return;
    require("node:fs").writeSync(2, require("internal/util/inspect").inspect(error) + "\n");
  });
  process.prependListener("exit", code => respond("exit", isReady ? code : code || kUnsettledTopLevelAwaitExitCode));

  async function handleMessage(request) {
    // Without a listener nothing keeps the thread alive but the hooks, so `beforeExit` tells that they never settle.
    port.off("message", handleMessage);
    unsettledRequest = request;

    let status = "success";
    let response;
    try {
      if (request.method === "endCoverage") require("internal/v8/coverage").endCoverage();
      else response = await hooks[request.method].$apply(hooks, request.args);
    } catch (exception) {
      if (!shouldRetryOnCallerThread(request, exception)) {
        status = "error";
        response = exception;
      }
    }

    if (unsettledRequest !== request) return;
    unsettledRequest = undefined;
    port.on("message", handleMessage);
    respond(status, response);
  }

  function onBeforeExit() {
    if (unsettledRequest === undefined) return;
    unsettledRequest = undefined;
    port.on("message", handleMessage);
    respond("never-settle");
  }

  return async function start() {
    let status = "success";
    let error;
    try {
      const parentURL = getCWDURL();
      for (const loader of loaders) await hooks.register(loader, parentURL);
    } catch (exception) {
      status = "error";
      error = exception;
    }
    isReady = true;
    process.on("beforeExit", onBeforeExit);
    port.on("message", handleMessage);
    respond(status, error);
  };
}

function start(loaders: string[]) {
  const { getOptionValue, startedAsNode, withoutMainThreadPreloads } = require("internal/options");
  let preloads = withoutMainThreadPreloads(getOptionValue("--require"));
  if (loaders.length > 0) {
    const requireFromCWD = require("node:module").createRequire(getCWDURL());
    for (let i = 0; i < preloads.length; i++) {
      try {
        requireFromCWD(preloads[i]);
      } catch (error: any) {
        // `bun` imports it, if nothing of it has run.
        if (startedAsNode() || error?.code !== "ERR_REQUIRE_ASYNC_MODULE") throw error;
        if (!error.message.includes(`"${requireFromCWD.resolve(preloads[i])}"`)) throw error;
        preloads = preloads.slice(0, i);
      }
    }
  }
  const lock = new Int32Array(new SharedArrayBuffer(4));
  const { port1: port, port2 } = new MessageChannel();
  const WebWorker = $bindgen("Worker.bind.ts", "nodeWorkerConstructor") as any;
  const token = {} as { $isModuleHooksThread: boolean };
  $putByIdDirectPrivate(token, "isModuleHooksThread", true);
  const worker = new WebWorker(
    "data:text/javascript,",
    {
      env: SHARE_ENV,
      preload: preloads,
      ref: false,
      transferList: [port2],
      workerData: { lock, port: port2, loaders },
    },
    token,
  );
  worker.addEventListener("error", ({ error, message }) => {
    throw error ?? new Error(message);
  });
  let hasExited = false;
  worker.addEventListener("close", ({ code }) => {
    hasExited = true;
    process.exit(code);
  });

  let lastNotification = 0;
  function waitForResponse(method: string, args: unknown[]) {
    let response;
    while ((response = receiveMessageOnPort(port)) === undefined) {
      AtomicsWait(lock, 0, lastNotification);
      lastNotification = AtomicsLoad(lock, 0);
    }

    const { status, body } = response.message;
    switch (status) {
      case "success":
        return body;
      case "exit":
        hasExited = true;
        return process.exit(body);
      case "never-settle": {
        const error: any = $ERR_ASYNC_LOADER_REQUEST_NEVER_SETTLED("Async loader request never settled");
        error.details = { method, args };
        throw error;
      }
    }
    if (body == null || typeof body !== "object") throw body;
    if (body.serialized == null) throw $ERR_WORKER_UNSERIALIZABLE_ERROR("Serializing an uncaught exception failed");
    throw deserializeError(body.serialized);
  }

  function request(method: string, args: unknown[], transferList?: object[]) {
    port.postMessage({ method, args }, transferList);
    return waitForResponse(method, args);
  }

  waitForResponse("initialize", []);
  // No script runs in the thread when the process ends.
  if (process.env.NODE_V8_COVERAGE) {
    require("internal/v8/coverage").onBeforeCoverageEnd(() => hasExited || request("endCoverage", []));
  }
  return {
    register: (specifier, parentURL, data, transferList) =>
      request("register", [specifier, parentURL, data], transferList),
    resolve: (specifier, parentURL, importAttributes) => request("resolve", [specifier, parentURL, importAttributes]),
    load: (url, context) => request("load", [url, { ...context }]),
  };
}

export default { setUpThread, start };
