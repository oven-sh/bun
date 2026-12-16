// --experimental-web-worker. The Worker object, postMessage() and the events of the global scope are native.
// https://html.spec.whatwg.org/multipage/workers.html
const { converters, createDictionaryConverter, createEnumConverter } = require("internal/webidl");

const resolveWorkerURL = $bindgen("node_util_binding.bind.ts", "resolveWorkerURL");
const scriptFromURL = $bindgen("node_util_binding.bind.ts", "scriptFromURL");
const workerWithoutScript = $bindgen("Worker.bind.ts", "workerWithoutScript");
const { addEventListener, removeEventListener, dispatchEvent } = EventTarget.prototype;

interface Script {
  kind: "web";
  filename: string;
  url: string;
  /** Of a data: or blob: URL. */
  source: string | undefined;
  type: "classic" | "module";
  name: string;
}

/** The URL of the script of this thread, if it is a web worker. */
let workerScriptURL: string | undefined;

/** https://html.spec.whatwg.org/multipage/workers.html#dom-worker */
function construct(newTarget: Function, scriptURL: unknown, init: any) {
  const named = (what: string) => ({ context: `Failed to construct 'Worker': ${what}` });
  function option(key: string, convert: import("internal/webidl").Converter) {
    const value = init?.[key];
    return value === undefined ? value : convert(value, named(`${key} in Argument 2`));
  }
  const text = converters.DOMString(scriptURL, named("Argument 1"));
  createDictionaryConverter([])(init, named("Argument 2"));
  option("credentials", createEnumConverter("RequestCredentials", ["same-origin", "omit", "include"]));
  const name = option("name", converters.DOMString) ?? "";
  const type = option("type", createEnumConverter("WorkerType", ["classic", "module"])) ?? "classic";
  const url = resolveWorkerURL(text, workerScriptURL);
  const isFile = url[0] === "f";
  if (isFile) return start(newTarget, url, undefined, type, name);
  const source = scriptFromURL(url, true);
  if (source !== undefined) return start(newTarget, url, source, type, name);
  const { prototype } = newTarget;
  const worker = workerWithoutScript(url);
  return $isObject(prototype) ? Object.setPrototypeOf(worker, prototype) : worker;
}

/** As in Node.js, a Worker of node:worker_threads owns the thread. */
function start(newTarget: Function, url: string, source: string | undefined, type: Script["type"], name: string) {
  const filename = source === undefined ? require("node:url").fileURLToPath(url) : url;
  const script: Script = { kind: "web", filename, url, source, type, name };
  const options = { __proto__: null, name, script, newTarget, worker: undefined as unknown as Worker };
  $putByIdDirectPrivate(options as any, "webWorkerURL", url);
  const thread = new (require("node:worker_threads").Worker)(filename, options);
  const { worker } = options;
  thread.on("error", error => {
    dispatchEvent.$call(
      worker,
      new ErrorEvent("error", { message: `${error?.message ?? error}`, error, cancelable: true }),
    );
  });
  return worker;
}

function installGlobalScope({ url, type, name, source }: Script) {
  const { evaluateScript } = require("internal/worker/bootstrap");
  workerScriptURL = url;
  const scope: any = globalThis;
  const { postMessage } = scope;
  const threadNavigator: any = require("internal/options").startedAsNode()
    ? require("internal/navigator").createNavigator(navigator as any)
    : navigator;
  const locationURL = new URL(url);

  function defineInterface(interfaceName: string, parent?: Function) {
    const constructor = class {
      constructor() {
        throw $ERR_ILLEGAL_CONSTRUCTOR();
      }
    };
    Object.defineProperty(constructor, "name", { __proto__: null, value: interfaceName });
    if (parent) {
      Object.setPrototypeOf(constructor, parent);
      Object.setPrototypeOf(constructor.prototype, parent.prototype);
    }
    Object.defineProperty(constructor.prototype, Symbol.toStringTag, {
      __proto__: null,
      configurable: true,
      value: interfaceName,
    });
    Object.defineProperty(scope, interfaceName, {
      __proto__: null,
      configurable: true,
      writable: true,
      value: constructor,
    });
    return constructor;
  }

  /** Each of these interfaces has one instance. */
  function defineAttribute(constructor: Function, instance: object, key: string, get, set?) {
    function check(receiver: unknown) {
      if ((receiver ?? scope) !== instance) throw $ERR_INVALID_THIS(constructor.name);
    }
    const accessors = Object.getOwnPropertyDescriptor(
      {
        get [key]() {
          check(this);
          return get();
        },
        set [key](value) {
          check(this);
          set(value);
        },
      },
      key,
    )!;
    if (!set) accessors.set = undefined;
    Object.defineProperty(constructor.prototype, key, accessors);
  }

  function defineReplaceable(constructor: Function, key: string, original: unknown) {
    defineAttribute(
      constructor,
      scope,
      key,
      () => original,
      value =>
        Object.defineProperty(scope, key, {
          __proto__: null,
          configurable: true,
          enumerable: true,
          writable: true,
          value,
        }),
    );
  }

  function defineEventHandler(constructor: Function, eventType: string) {
    let handler: any = null;
    function listener(event: unknown) {
      if ($isCallable(handler)) handler.$call(scope, event);
    }
    defineAttribute(
      constructor,
      scope,
      `on${eventType}`,
      () => handler,
      value => {
        handler = $isObject(value) ? value : null;
        (handler === null ? removeEventListener : addEventListener).$call(scope, eventType, listener);
      },
    );
  }

  function defineOperations(constructor: Function, operations: object) {
    const descriptors = Object.getOwnPropertyDescriptors(operations);
    Object.defineProperties(constructor.prototype, descriptors);
    Object.defineProperties(scope, descriptors);
  }

  const WorkerLocation = defineInterface("WorkerLocation");
  const location = Object.create(WorkerLocation.prototype);
  for (const key of ["href", "origin", "protocol", "host", "hostname", "port", "pathname", "search", "hash"]) {
    const value = locationURL[key];
    defineAttribute(WorkerLocation, location, key, () => value);
  }
  WorkerLocation.prototype.toString = {
    toString() {
      if (this !== location) throw $ERR_INVALID_THIS("WorkerLocation");
      return url;
    },
  }.toString;

  const WorkerNavigator = defineInterface("WorkerNavigator");
  const workerNavigator = Object.create(WorkerNavigator.prototype);
  for (const key in threadNavigator) {
    defineAttribute(WorkerNavigator, workerNavigator, key, () => threadNavigator[key]);
  }
  const specConstants = { appCodeName: "Mozilla", appName: "Netscape", product: "Gecko", onLine: true };
  for (const [key, value] of Object.entries({ appVersion: process.version.slice(1), ...specConstants })) {
    defineAttribute(WorkerNavigator, workerNavigator, key, () => value);
  }

  function readFile(href: string) {
    try {
      return require("node:fs").readFileSync(new URL(href), "utf8");
    } catch {}
  }

  const WorkerGlobalScope = defineInterface("WorkerGlobalScope", EventTarget);
  defineAttribute(WorkerGlobalScope, scope, "self", () => scope);
  defineAttribute(WorkerGlobalScope, scope, "location", () => location);
  defineAttribute(WorkerGlobalScope, scope, "navigator", () => workerNavigator);
  defineAttribute(WorkerGlobalScope, scope, "crypto", () => crypto);
  defineReplaceable(WorkerGlobalScope, "performance", performance);
  for (const eventType of ["languagechange", "offline", "online", "rejectionhandled", "unhandledrejection"]) {
    defineEventHandler(WorkerGlobalScope, eventType);
  }
  defineOperations(WorkerGlobalScope, {
    importScripts(...urls: unknown[]) {
      const strings = urls.map(it => `${it}`.toWellFormed());
      if (type === "module") throw $ERR_INVALID_STATE_TypeError("importScripts() cannot be used in a module worker");
      // A script can revoke the blob: URL of a later one.
      const records = strings.map(string => {
        const href = URL.parse(string, url)?.href;
        if (href === undefined) throw new DOMException(`Failed to parse URL: ${string}`, "SyntaxError");
        return { href, text: href.startsWith("file:") ? undefined : scriptFromURL(href, false) };
      });
      for (const { href, text = href.startsWith("file:") ? readFile(href) : undefined } of records) {
        if (text === undefined) throw new DOMException(`Failed to load script: ${href}`, "NetworkError");
        evaluateScript(text, href);
      }
    },
  });

  const DedicatedWorkerGlobalScope = defineInterface("DedicatedWorkerGlobalScope", WorkerGlobalScope);
  defineReplaceable(DedicatedWorkerGlobalScope, "name", name);
  defineEventHandler(DedicatedWorkerGlobalScope, "messageerror");
  defineOperations(DedicatedWorkerGlobalScope, {
    postMessage(message: unknown, transferOrOptions: unknown = undefined) {
      if (arguments.length === 0) throw $ERR_MISSING_ARGS("message");
      postMessage(message, transferOrOptions);
    },
    close() {
      process.exit();
    },
  });

  for (const key of ["self", "navigator", "Navigator", "crypto", "performance"]) delete scope[key];
  // [Exposed=Window]
  for (const key of ["alert", "confirm", "prompt"]) delete scope[key];
  delete scope.Performance.prototype.timing;
  Object.setPrototypeOf(scope, Object.create(DedicatedWorkerGlobalScope.prototype));
  if (type === "classic" && source === undefined) {
    const value = require("node:module").createRequire(locationURL);
    Object.defineProperty(scope, "require", { __proto__: null, configurable: true, writable: true, value });
  }
  process.argv.length = 1;
  // The thread lives until close() or terminate().
  addEventListener.$call(scope, "message", () => {});
}

export default { construct, installGlobalScope };
