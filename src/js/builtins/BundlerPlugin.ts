// `this` is the native `$Node.BundlerPlugin` (JSBundlerPlugin.h).
type AnyFunction = (...args: any[]) => any;

interface PluginConstraints {
  filter: RegExp;
  namespace?: string;
}
interface MinifyObj {
  identifiers?: boolean;
  whitespace?: boolean;
  syntax?: boolean;
}
interface NapiModule {
  $napiDlopenHandle?: number;
}
interface OnBeforeParseOptions {
  napiModule: NapiModule;
  symbol: string;
  external?: unknown;
}
interface PluginBuilderExt {
  config: $Node.BundlerPlugin.Config;
  onStart(callback: $Node.BundlerPlugin.OnStartCallback): PluginBuilderExt;
  onEnd(callback: $Node.BundlerPlugin.OnEndCallback): PluginBuilderExt;
  onLoad(constraints: PluginConstraints, callback: $Node.BundlerPlugin.OnLoadCallback): PluginBuilderExt;
  onResolve(constraints: PluginConstraints, callback: $Node.BundlerPlugin.OnResolveCallback): PluginBuilderExt;
  onBeforeParse(constraints: PluginConstraints, options: OnBeforeParseOptions): PluginBuilderExt;
  module: AnyFunction;
  addPreload: AnyFunction;
  resolve: AnyFunction;
  onDispose(callback: () => void): PluginBuilderExt;
  // we partially support initialOptions. it's read-only and a subset of
  // all options mapped to their esbuild names
  initialOptions: object;
  // we set this to an empty object
  esbuild: object;
}

/**
 * Used by Bun.serve() to resolve and load plugins: a module name from bunfig.toml, or a plugin object
 * from the `bake.config.ts` of `bun bake`.
 */
export function loadAndResolvePluginsForServe(
  this: $Node.BundlerPlugin,
  plugins: Array<string | $Node.BundlerPlugin.Plugin>,
  bunfig_folder: string,
  runSetupFn: typeof runSetupFunction,
) {
  // Same config as created in HTMLBundle.init
  let config: $Node.BundlerPlugin.Config = {
    experimentalCss: true,
    experimentalHtml: true,
    target: "browser",
    root: bunfig_folder,
  };

  class InvalidBundlerPluginError extends TypeError {
    pluginName: string;
    constructor(pluginName: string, reason: string) {
      super(`"${pluginName}" is not a valid bundler plugin: ${reason}`);
      this.pluginName = pluginName;
    }
  }

  let bundlerPlugin = this;
  let promiseResult = (async (
    plugins: Array<string | $Node.BundlerPlugin.Plugin>,
    bunfig_folder: string,
    runSetupFn: typeof runSetupFunction,
    bundlerPlugin: $Node.BundlerPlugin,
  ) => {
    let onstart_promises_array: Promise<unknown>[] | undefined = undefined;
    for (let i = 0; i < plugins.length; i++) {
      const entry = plugins[i];
      let pluginModule: $Node.BundlerPlugin.Plugin;
      if (typeof entry === "string") {
        let pluginModuleResolved = await Bun.resolve(entry, bunfig_folder);

        let pluginModuleRaw = CAN_LOAD_CODE_AT_RUN_TIME ? await import(pluginModuleResolved) : undefined;
        if (!pluginModuleRaw || !pluginModuleRaw.default) {
          throw new TypeError(`Expected "${entry}" to be a module which default exports a bundler plugin.`);
        }
        pluginModule = pluginModuleRaw.default;
        if (!pluginModule) throw new InvalidBundlerPluginError(entry, "default export is missing");
        if (pluginModule.name === undefined) throw new InvalidBundlerPluginError(entry, "name is missing");
        if (pluginModule.setup === undefined) throw new InvalidBundlerPluginError(entry, "setup() is missing");
      } else {
        // `bun bake` checked the name and setup() of each plugin in `bake.config.ts`.
        pluginModule = entry;
      }
      onstart_promises_array = await runSetupFn.$apply(bundlerPlugin, [
        pluginModule.setup,
        config,
        onstart_promises_array,
        i === plugins.length - 1,
        false,
        runSetupFn,
      ] satisfies Parameters<typeof runSetupFunction>);
    }
    if (onstart_promises_array !== undefined) {
      await Promise.all(onstart_promises_array);
    }
    const { startMessages } = bundlerPlugin;
    if (startMessages) {
      const messages = $bindgen("bundler_plugin.bind.ts", "toBuildMessages")(startMessages) as unknown[];
      if (startMessages.errors.length > 0) throw new AggregateError(messages, "Bundle failed");
      for (const warning of messages) console.warn(warning);
    }
  })(plugins, bunfig_folder, runSetupFn, bundlerPlugin);

  return promiseResult;
}

export function runOnEndCallbacks(
  this: $Node.BundlerPlugin,
  promise: Promise<object>,
  buildResult: { success: boolean; logs: unknown[] },
  buildRejection: unknown,
  throwOnError: boolean,
): Promise<void> | void {
  const callbacks = this.$onEndCallbacks ?? [];
  const promises: PromiseLike<unknown>[] = [];
  const { logs } = buildResult;
  let hasNewErrors = false;

  function addMessages(result: $Node.BundlerPlugin.Messages | undefined) {
    if (!$isObject(result)) return;
    const givenErrors = result.errors;
    const errors =
      givenErrors &&
      ($isJSArray(givenErrors) || (USES_THREADS && !$isProxyObject(givenErrors) && $isArray(givenErrors)))
        ? result.errors!
        : [];
    const givenWarnings = result.warnings;
    const warnings =
      givenWarnings &&
      ($isJSArray(givenWarnings) || (USES_THREADS && !$isProxyObject(givenWarnings) && $isArray(givenWarnings)))
        ? result.warnings!
        : [];
    for (const message of $bindgen("bundler_plugin.bind.ts", "toBuildMessages")({ errors, warnings }) as unknown[]) {
      if (USES_THREADS) require("internal/threads").pushAtomically(logs, message);
      else $arrayPush(logs, message);
    }
    if (errors.length > 0) {
      hasNewErrors = true;
      buildResult.success = false;
    }
  }

  for (const callback of callbacks) {
    try {
      const result = callback(buildResult);

      if (result && $isPromise(result)) {
        // `await` skips a promise's own `then`, and that `then` may not return a promise.
        const settled = new Promise<$Node.BundlerPlugin.Messages | undefined>((ok, fail) => result.then(ok, fail));
        $arrayPush(promises, settled.then(addMessages));
      } else {
        addMessages(result);
      }
    } catch (e) {
      $arrayPush(promises, Promise.$reject(e));
    }
  }

  this.dispose?.(promises);

  if (promises.length > 0 || hasNewErrors) {
    // we return the promise here because the native bundler detects whether the
    // promise was handled by checking if this function did not return undefined
    return Promise.all(promises).then(
      () => {
        if (hasNewErrors && throwOnError) {
          $rejectPromise(promise, new AggregateError(logs, "Bundle failed"));
        } else if (buildRejection !== undefined) {
          $rejectPromise(promise, buildRejection);
        } else {
          $resolvePromise(promise, buildResult);
        }
      },
      e => {
        $rejectPromise(promise, e);
      },
    );
  }
}

/**
 * This function runs the given `setup` function.
 * The `setup` function may define `onLoad`, `onResolve`, `onBeforeParse`, `onStart` callbacks.
 * Those callbacks will be added to the `BundlerPlugin` via cpp functions like `.addFilter()` (see JSBundlerPlugin.cpp)
 *
 * Any `onStart()` callbacks are invoked here and their promises appended to the `promises` array parameter.
 * The `promises` parameter remains undefined if no `onStart()` callbacks are defined.
 * It is a promise if the plugin before has not finished: then `setup` runs once it has.
 */
export function runSetupFunction(
  this: $Node.BundlerPlugin,
  setup: $Node.BundlerPlugin.Setup,
  config: $Node.BundlerPlugin.Config,
  promises: Promise<Promise<unknown>[] | undefined> | Promise<unknown>[] | undefined,
  is_last: boolean,
  isBake: boolean,
  runSetupFn: AnyFunction,
): Promise<Promise<unknown>[] | undefined> | Promise<unknown>[] | undefined {
  if ($isPromise<Promise<unknown>[] | undefined>(promises)) {
    return promises.$then(promises => runSetupFn.$call(this, setup, config, promises, is_last, isBake, runSetupFn));
  }
  type OnLoadCallback = $Node.BundlerPlugin.OnLoadCallback;
  type OnResolveCallback = $Node.BundlerPlugin.OnResolveCallback;
  this.promises = promises;
  var onLoadPlugins = new Map<string, [filter: RegExp, callback: OnLoadCallback][]>();
  // In registration order. No namespace: the callback runs for an importer in any namespace.
  var onResolvePlugins: [filter: RegExp, OnResolveCallback, namespace: string | undefined][] = [];
  var onBeforeParsePlugins = new Map<
    string,
    [RegExp, napiModule: unknown, symbol: string, external?: undefined | unknown][]
  >();

  /** Checks the arguments of a hook. `namespace` is `undefined` when the hook got none. */
  function validate(
    hook: "onLoad" | "onResolve" | "onBeforeParse",
    filterObject: PluginConstraints,
    callback: (AnyFunction | object) & NapiModule,
    symbol: string | undefined,
  ): { filter: RegExp; namespace: string | undefined } {
    if (!filterObject || !$isObject(filterObject)) {
      throw new TypeError('Expected an object with "filter" RegExp');
    }

    if (hook === "onBeforeParse") {
      // TODO: how to check if it a napi module here?
      if (!callback || !$isObject(callback) || !callback.$napiDlopenHandle) {
        throw new TypeError(
          "onBeforeParse `napiModule` must be a Napi module which exports the `BUN_PLUGIN_NAME` symbol.",
        );
      }

      if (typeof symbol !== "string") {
        throw new TypeError("onBeforeParse `symbol` must be a string");
      }
    } else {
      if (!callback || !$isCallable(callback)) {
        throw new TypeError(`${hook}() expects a callback function as its second argument`);
      }
    }

    var { filter, namespace } = filterObject;

    if (!filter) {
      throw new TypeError('Expected an object with "filter" RegExp');
    }

    if (!$isRegExpObject(filter)) {
      throw new TypeError("filter must be a RegExp");
    }

    if (!namespace) {
      return { filter, namespace: undefined };
    }

    if (!(typeof namespace === "string")) {
      throw new TypeError("namespace must be a string");
    }

    if (!/^([/@a-zA-Z0-9_\\-]+)$/.test(namespace)) {
      throw new TypeError('namespace can only contain letters, digits, "/", "@", "_" and "-"');
    }

    return { filter, namespace };
  }

  function addToNamespace<Entry>(map: Map<string, Entry[]>, namespace: string, entry: Entry) {
    var entries = map.$get(namespace);

    if (!entries) {
      map.$set(namespace, [entry]);
    } else {
      $arrayPush(entries, entry);
    }
  }

  function onLoad(this: PluginBuilderExt, filterObject: PluginConstraints, callback: OnLoadCallback): PluginBuilderExt {
    const { filter, namespace = "file" } = validate("onLoad", filterObject, callback, undefined);
    addToNamespace(onLoadPlugins, namespace, [filter, callback]);
    return this;
  }

  function onResolve(
    this: PluginBuilderExt,
    filterObject: PluginConstraints,
    callback: OnResolveCallback,
  ): PluginBuilderExt {
    const { filter, namespace } = validate("onResolve", filterObject, callback, undefined);
    $arrayPush(onResolvePlugins, [filter, callback, namespace]);
    return this;
  }

  function onBeforeParse(
    this: PluginBuilderExt,
    filterObject: PluginConstraints,
    { napiModule, external, symbol }: OnBeforeParseOptions,
  ): PluginBuilderExt {
    const { filter, namespace = "file" } = validate("onBeforeParse", filterObject, napiModule, symbol);
    addToNamespace(onBeforeParsePlugins, namespace, [filter, napiModule, symbol, external]);
    return this;
  }

  const self = this;
  function collectMessages(result: $Node.BundlerPlugin.Messages, messages: Required<$Node.BundlerPlugin.Messages>) {
    const { errors, warnings } = result;
    if (USES_THREADS) {
      const push =
        messages === self.startMessages
          ? require("internal/threads").pushAtomically
          : (list: unknown[], message: unknown) => void $arrayPush(list, message);
      // $isJSArray is false for an array that has been given to Thread.restrict.
      if (!$isProxyObject(errors) && $isArray(errors)) for (const error of errors) push(messages.errors, error);
      if (!$isProxyObject(warnings) && $isArray(warnings))
        for (const warning of warnings) push(messages.warnings, warning);
      return;
    }
    if ($isJSArray(errors)) for (const error of errors) $arrayPush(messages.errors, error);
    if ($isJSArray(warnings)) for (const warning of warnings) $arrayPush(messages.warnings, warning);
  }

  function addStartMessages(result: $Node.BundlerPlugin.Messages | undefined) {
    if ($isObject(result)) collectMessages(result, (self.startMessages ??= { errors: [], warnings: [] }));
  }

  function onStart(this: PluginBuilderExt, callback: $Node.BundlerPlugin.OnStartCallback): PluginBuilderExt {
    if (isBake) {
      throw new TypeError("onStart() is not supported in Bake yet");
    }
    if (!$isCallable(callback)) {
      throw new TypeError("callback must be a function");
    }

    const ret = callback();
    if (!$isPromise(ret)) {
      addStartMessages(ret);
    } else if ($peekPromiseStatus(ret) === 1) {
      addStartMessages($peekPromiseSettledValue(ret));
    } else {
      const settled = new Promise<$Node.BundlerPlugin.Messages | undefined>((ok, fail) => ret.then(ok, fail));
      const pending = settled.then(addStartMessages);
      // Stash the deferred promise; the aggregate handler is attached later
      // (in loadAndResolvePluginsForServe via Promise.all). Mark it as
      // handled now so a rejection that lands while it's only sitting in
      // the array doesn't fire the unhandled-rejection tracker.
      $pokePromiseAsHandled(pending);
      self.promises ??= [];
      self.promises.push(pending);
    }
    return this;
  }

  function onEnd(this: PluginBuilderExt, callback: $Node.BundlerPlugin.OnEndCallback): PluginBuilderExt {
    if (!$isCallable(callback)) throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);

    if (!self.$onEndCallbacks) self.$onEndCallbacks = [];

    $arrayPush(self.$onEndCallbacks, callback);

    return this;
  }

  function onDispose(this: PluginBuilderExt, callback: () => void): PluginBuilderExt {
    if (!$isCallable(callback)) throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    const disposeEarlier = self.dispose;
    self.dispose = (running = self.promises ?? []) => {
      disposeEarlier?.(running);
      // Each one has its own call stack, so one that throws does not stop the others.
      const settled = Promise.allSettled(running);
      (USES_THREADS ? require("internal/threads").here(settled) : settled).$then(() => setTimeout(() => callback(), 0));
    };
    return this;
  }

  // Threads that settle the promises of onStart() would race to make this.
  if (USES_THREADS) this.startMessages ??= { errors: [], warnings: [] };

  // Every request calls these, and evaluating a binding makes a new function.
  const bindings = (this.bindings ??= {
    importAttributes: $bindgen("bundler_plugin.bind.ts", "importAttributes"),
    suffix: $bindgen("bundler_plugin.bind.ts", "suffix"),
    buildId: $bindgen("bundler_plugin.bind.ts", "buildId"),
    pluginDataIndex: $bindgen("bundler_plugin.bind.ts", "pluginDataIndex"),
    placePluginData: $bindgen("bundler_plugin.bind.ts", "placePluginData"),
  });
  this.loadPluginData ??= (id, isLastUse) => {
    const index = bindings.pluginDataIndex(self, id);
    if ($isUndefinedOrNull(index)) return;
    const values = self.pluginData?.$get(bindings.buildId(self, id)!);
    const value = values?.[index];
    if (values && isLastUse) values[index] = undefined;
    return value;
  };
  function pluginDataOf(buildId: number): unknown[] {
    const builds = (self.pluginData ??= new $Map());
    let values = builds.$get(buildId);
    if (!values) builds.$set(buildId, (values = []));
    return values;
  }
  this.storePluginData ??= (id, value) => {
    const buildId = bindings.buildId(self, id);
    if ($isUndefinedOrNull(buildId)) return;
    const values = USES_THREADS
      ? require("internal/threads").exclusively(() => pluginDataOf(buildId))
      : pluginDataOf(buildId);
    // The bindings wait for the file I/O of another thread's resolve(), so they must not run under the lock.
    const end = USES_THREADS
      ? require("internal/threads").exclusively(() => ($arrayPush(values, undefined), values.length - 1))
      : values.length;
    $putByValDirect(values, bindings.placePluginData(self, id, end), value);
  };
  this.pendingRequests ??= [new Map(), new Map(), new Map()];
  this.requestsByFile ??= [undefined, undefined, undefined];
  $newCppFunction("NodeAsyncHooks.cpp", "jsSetAsyncHooksEnabled", 1)(true);
  this.runRequest ??= (id, graph, file, answer) => {
    const { pendingRequests } = self;
    if (USES_THREADS) require("internal/threads").exclusively(() => addRequest(graph, id, file));
    else addRequest(graph, id, file);

    // As AsyncLocalStorage.run(), without the time that node:async_hooks takes to load and compile.
    const prev = $getInternalField($asyncContext, 0);
    const frame = $Object.$create(null);
    frame.storage = pendingRequests;
    frame.value = id;
    frame.prev = prev;
    frame.masked = prev?.masked;
    $putInternalField($asyncContext, 0, frame);
    let promise: Promise<unknown> | void;
    try {
      promise = answer();
    } catch (e) {
      promise = Promise.$reject(e);
    }
    $putInternalField($asyncContext, 0, prev);

    if (!promise || $peekPromiseStatus(promise) === 1) return;
    promise.then(undefined, e => {
      pendingRequests[graph].$delete(id);
      self.addError(id, e);
    });
  };
  this.runOnResolveCallbacks ??= async args => {
    const callbacks = self.onResolve ?? [];
    for (let i = 0, count = callbacks.length; i < count; i++) {
      const { 0: filter, 1: callback, 2: registeredNamespace } = callbacks[i];
      if (registeredNamespace !== undefined && registeredNamespace !== args.namespace) continue;
      // test() on a /g or /y filter starts at lastIndex, which the previous path's match may have advanced.
      if (filter.global || filter.sticky) filter.lastIndex = 0;
      if (!filter.test(args.path)) continue;

      let result: ReturnType<OnResolveCallback> = callback({
        path: args.path,
        importer: args.importer,
        namespace: args.namespace,
        resolveDir: args.resolveDir,
        kind: args.kind,
        with: args.with ? { ...args.with } : {},
        pluginData: args.pluginData,
      });

      while (result && $isPromise(result) && $peekPromiseStatus(result) === 1) {
        result = $peekPromiseSettledValue(result);
      }

      if (result && $isPromise(result)) {
        result = await result;
      }

      if (!result || !$isObject(result)) {
        continue;
      }

      if (result.errors || result.warnings) {
        collectMessages(result, (args.messages ??= { errors: [], warnings: [] }));
        if (args.messages.errors.length > 0) return;
      }

      let { path, namespace, external, suffix, pluginData } = result;
      if (path !== undefined && typeof path !== "string") {
        throw new TypeError("onResolve plugins 'path' field must be a string if provided");
      }

      if (namespace !== undefined && typeof namespace !== "string") {
        throw new TypeError("onResolve plugins 'namespace' field must be a string if provided");
      }

      suffix ??= "";
      if (typeof suffix !== "string" || (suffix && suffix[0] !== "?" && suffix[0] !== "#")) {
        throw new TypeError('onResolve plugin "suffix" must be a string that starts with "?" or "#"');
      }

      // A filter for package names, like /^[^.]/, also matches the entry point "index.js".
      if (external === true && !("path" in result) && args.kind !== "entry-point-build") {
        path = args.path;
      }

      if (!path) {
        const unused = namespace
          ? "namespace"
          : suffix
            ? "suffix"
            : pluginData !== undefined
              ? "pluginData"
              : undefined;
        if (unused && !args.importer.includes("node_modules")) {
          args.messages ??= { errors: [], warnings: [] };
          $arrayPush(args.messages.warnings, {
            text: `Returning "${unused}" doesn't do anything when "path" is empty`,
          });
        }
        continue;
      }

      if (typeof external !== "boolean" && !$isUndefinedOrNull(external)) {
        throw new TypeError('onResolve plugins "external" field must be boolean or unspecified');
      }

      // resolve() gives this URL for a disabled file, and a callback may pass on only the path.
      namespace ||= external ? "" : path === "data:text/javascript;disabled," ? "dataurl" : "file";
      if (!external && namespace === "file") {
        const isAbsolute = process.platform === "win32" ? require("node:path").isAbsolute(path) : path[0] === "/";
        if (!isAbsolute || (path.includes("..") && /[\\/]\.\.(?:[\\/]|$)/.test(path))) {
          throw new TypeError('onResolve plugin "path" must be absolute when the namespace is "file"');
        }
      }
      if (!external && namespace === "dataurl" && !path.startsWith("data:")) {
        throw new TypeError('onResolve plugin "path" must start with "data:" when the namespace is "dataurl"');
      }

      args.resolved = {
        path,
        namespace,
        suffix,
        external: !!external,
        sideEffects: result.sideEffects !== false,
        pluginData,
      };
      return;
    }
  };

  function isPending(id: number) {
    const { pendingRequests } = self;
    return pendingRequests[0].$has(id) || pendingRequests[1].$has(id) || pendingRequests[2].$has(id);
  }

  function indexRequest(graph: number, id: number, file: string) {
    const byFile = (self.requestsByFile[graph] ??= new $Map());
    const list = byFile.$get(file);
    if (list) $arrayPush(list, id);
    else byFile.$set(file, [id]);
    if (file) indexRequest(graph, id, "");
  }

  function addRequest(graph: number, id: number, file: string) {
    const { pendingRequests } = self;
    if (pendingRequests[graph].$size === 0) self.requestsByFile[graph] = undefined;
    else if (self.requestsByFile[graph]) indexRequest(graph, id, file);
    pendingRequests[graph].$set(id, file);
  }

  function pushNewestRequest(ids: number[], graph: number, importer: string) {
    const requests = self.pendingRequests[graph];
    if (!self.requestsByFile[graph]) requests.$forEach((file, id) => indexRequest(graph, id, file));
    const list = self.requestsByFile[graph]?.$get(importer) ?? [];
    while (list.length > 0 && !requests.$has(list[list.length - 1])) list.length--;
    const { length } = list;
    if (length > 0) $arrayPush(ids, list[length - 1]);
  }

  /** The build resolves for the target of a request, and lasts until that is answered. */
  function requestsToResolveFor(importer: string): number[] {
    const { pendingRequests } = self;
    let frame = $getInternalField($asyncContext, 0);
    while (frame && (frame.storage as object) !== pendingRequests) frame = frame.prev;
    const current = frame?.value as number;
    if (isPending(current)) return [current];

    // Called from a queue or an event listener: one request of each graph that the call can be for.
    const ids: number[] = [];
    const scan = () => {
      for (let graph = 0; graph < pendingRequests.length; graph++) pushNewestRequest(ids, graph, importer);
    };
    if (USES_THREADS) require("internal/threads").exclusively(scan);
    else scan();
    if (ids.length > 0) return ids;
    if (importer) return requestsToResolveFor("");
    throw $ERR_INVALID_STATE("resolve() can only be called while an onResolve() or onLoad() callback is running");
  }

  async function resolve(path: string, options: Partial<$Node.BundlerPlugin.OnResolveArgs> = {}) {
    const { validateObject, validateString } = require("internal/validators");
    validateString(path, "path");
    validateObject(options, "options");
    const { importer = "", namespace = "", resolveDir = "", kind, pluginData, with: attributes = {} } = options;
    validateString(importer, "options.importer");
    validateString(namespace, "options.namespace");
    validateString(resolveDir, "options.resolveDir");
    validateObject(attributes, "options.with");
    const kindId = $ImportKindIdToLabel.indexOf((kind === "entry-point" ? "entry-point-build" : kind) as never);
    if (kindId < 0)
      throw $ERR_INVALID_ARG_VALUE("options.kind", kind, 'must be a kind of import, such as "import-statement"');
    let ids = requestsToResolveFor(importer);

    const messages: Required<$Node.BundlerPlugin.Messages> = { errors: [], warnings: [] };
    let resolved: $Node.BundlerPlugin.Resolved | undefined;
    try {
      const args = {
        path,
        importer,
        namespace,
        resolveDir,
        kind: $ImportKindIdToLabel[kindId],
        with: attributes,
        pluginData,
        messages,
        resolved,
      };
      await self.runOnResolveCallbacks(args);
      resolved = args.resolved;
    } catch (error: any) {
      $arrayPush(messages.errors, { text: String(error?.message ?? error), detail: error });
    }

    if (!resolved && messages.errors.length === 0) {
      const resolveFor = $bindgen("bundler_plugin.bind.ts", "resolve");
      let result: Omit<ReturnType<typeof resolveFor>, "wasAnswered">;
      let isStale: boolean;
      // Another thread can answer a request between the check and its use.
      do {
        for (let i = 0; i < ids.length; i++) {
          if (!isPending(ids[i])) ids = requestsToResolveFor(importer);
        }
        const ofFirst = resolveFor(self, ids[0], path, resolveDir, kindId);
        result = ofFirst;
        isStale = USES_THREADS && ofFirst.wasAnswered && !isPending(ids[0]);
        for (let i = 1; i < ids.length && !isStale; i++) {
          const first = ofFirst.resolved;
          const { resolved: other, wasAnswered } = resolveFor(self, ids[i], path, resolveDir, kindId);
          isStale = USES_THREADS && wasAnswered && !isPending(ids[i]);
          if (first?.path === other?.path && first?.namespace === other?.namespace) continue;
          const error = `resolve() cannot tell which callback it was called for, and "${path}" resolves differently for their targets. In the callback, wrap the function that calls resolve() in AsyncResource.bind() from "node:async_hooks".`;
          result = { resolved: undefined, errors: [error], warnings: [] };
          break;
        }
      } while (isStale);
      collectMessages(result, messages);
      resolved = result.resolved;
    }

    const complete = (message: string | object) => ({
      id: "",
      pluginName: "",
      text: "",
      location: null,
      notes: [],
      detail: undefined,
      ...(typeof message === "string" ? { text: message } : message),
    });
    const { errors, warnings } = messages;
    for (let i = 0; i < errors.length; i++) errors[i] = complete(errors[i]);
    for (let i = 0; i < warnings.length; i++) warnings[i] = complete(warnings[i]);
    return {
      errors,
      warnings,
      path: "",
      external: false,
      sideEffects: false,
      suffix: "",
      namespace: "",
      pluginData: undefined,
      ...resolved,
    };
  }

  const processSetupResult = () => {
    var anyOnLoad = false,
      anyOnResolve = false;

    for (let [namespace, callbacks] of onLoadPlugins.entries()) {
      for (var [filter] of callbacks) {
        this.addFilter(filter, namespace, 1);
        anyOnLoad = true;
      }
    }

    for (let i = 0; i < onResolvePlugins.length; i++) {
      this.addFilter(onResolvePlugins[i][0], onResolvePlugins[i][2], 0);
      anyOnResolve = true;
    }

    for (let [namespace, callbacks] of onBeforeParsePlugins.entries()) {
      for (let [filter, addon, symbol, external] of callbacks) {
        this.onBeforeParse(filter, namespace, addon, symbol, external);
      }
    }

    if (anyOnResolve) {
      var onResolveList = this.onResolve;
      if (!onResolveList) {
        this.onResolve = onResolvePlugins;
      } else {
        for (let i = 0; i < onResolvePlugins.length; i++) {
          $arrayPush(onResolveList, onResolvePlugins[i]);
        }
      }
    }

    if (anyOnLoad) {
      var onLoadObject = this.onLoad;
      if (!onLoadObject) {
        this.onLoad = onLoadPlugins;
      } else {
        for (let [namespace, callbacks] of onLoadPlugins.entries()) {
          const existing = onLoadObject.$get(namespace) as [RegExp, AnyFunction][];

          if (!existing) {
            onLoadObject.$set(namespace, callbacks);
          } else {
            onLoadObject.$set(namespace, existing.concat(callbacks));
          }
        }
      }
    }

    if (is_last) {
      this.promises = undefined;
    }

    return this.promises;
  };

  var setupResult = setup({
    config: config,
    onDispose,
    onEnd,
    onLoad,
    onResolve,
    onBeforeParse,
    onStart,
    resolve,
    module: () => {
      throw new TypeError("module() is not supported in Bun.build() yet. Only via Bun.plugin() at runtime");
    },
    addPreload: () => {
      throw new TypeError("addPreload() is not supported in Bun.build() yet.");
    },
    // esbuild's options argument is different, we provide some interop
    initialOptions: {
      ...config,
      bundle: true,
      entryPoints: config.entrypoints ?? config.entryPoints ?? [],
      minify: typeof config.minify === "boolean" ? config.minify : false,
      minifyIdentifiers: config.minify === true || (config.minify as MinifyObj)?.identifiers,
      minifyWhitespace: config.minify === true || (config.minify as MinifyObj)?.whitespace,
      minifySyntax: config.minify === true || (config.minify as MinifyObj)?.syntax,
      outbase: config.root,
      platform: config.target === "bun" ? "node" : config.target,
    },
    esbuild: {},
  } as PluginBuilderExt);

  if (setupResult && $isPromise(setupResult)) {
    if ($peekPromiseStatus(setupResult) === 1) {
      setupResult = $peekPromiseSettledValue(setupResult);
    } else {
      return (USES_THREADS ? require("internal/threads").here(setupResult.$then(() => {})) : setupResult).$then(() => {
        let selfPromises;
        if (is_last && (selfPromises = self.promises) !== undefined && selfPromises.length > 0) {
          const awaitAll = Promise.all(selfPromises);
          return (USES_THREADS ? require("internal/threads").here(awaitAll) : awaitAll).$then(processSetupResult);
        }
        return processSetupResult();
      });
    }
  }

  let pendingPromises;
  if (is_last && (pendingPromises = this.promises) !== undefined && pendingPromises.length > 0) {
    const awaitAll = Promise.all(pendingPromises);
    return (USES_THREADS ? require("internal/threads").here(awaitAll) : awaitAll).$then(processSetupResult);
  }

  return processSetupResult();
}

export function runOnResolvePlugins(
  this: $Node.BundlerPlugin,
  specifier: string,
  inputNamespace: string,
  importer: string,
  resolveDir: string,
  internalID: number,
  kindId: number,
  graph: $Node.BundlerPlugin.Graph,
) {
  const request: $Node.BundlerPlugin.ResolveRequest = {
    path: specifier,
    importer,
    namespace: inputNamespace,
    resolveDir: resolveDir || require("node:path").dirname(importer),
    kind: $ImportKindIdToLabel[kindId],
    with: this.bindings.importAttributes(this, internalID),
    pluginData: this.pluginData && this.loadPluginData(internalID),
    messages: undefined,
    resolved: undefined,
  };

  const answer = (callbacks: Promise<void>) => {
    this.pendingRequests[graph].$delete(internalID);
    const { messages, resolved } = request;
    if (messages && (messages.errors.length > 0 || messages.warnings.length > 0)) {
      $bindgen("bundler_plugin.bind.ts", "addMessages")(this, internalID, messages);
    }
    if ($peekPromiseStatus(callbacks) !== 1) throw $peekPromiseSettledValue(callbacks);
    if (!resolved) return this.onResolveAsync(internalID, null, null, null);

    const { path, namespace, suffix, external, sideEffects, pluginData } = resolved;
    if (!external) {
      // resolve() also gives data URLs, and the polyfills of Node.js modules.
      const isLoadedByBun =
        namespace === "file" ||
        namespace === "dataurl" ||
        (namespace === "node" && path.startsWith("/bun-vfs$$/node_modules/"));
      if (!isLoadedByBun && !this.onLoad?.$has(namespace)) {
        throw new TypeError(
          `onResolve() returned the namespace "${namespace}", but no onLoad() callback handles that namespace`,
        );
      }
      if (pluginData !== undefined) {
        this.storePluginData(internalID, pluginData);
        if (USES_THREADS && !this.dataForOnLoad)
          require("internal/threads").exclusively(() => (this.dataForOnLoad ??= new $Map()));
        (this.dataForOnLoad ??= new $Map()).$set(
          `${namespace}:${path}${suffix}${JSON.stringify(request.with ?? {})}`,
          pluginData,
        );
      }
    }
    this.onResolveAsync(internalID, path, namespace, external, !sideEffects, suffix);
  };

  this.runRequest(internalID, graph, importer, () => {
    const callbacks = this.runOnResolveCallbacks(request);
    if ($peekPromiseStatus(callbacks) === 1) return answer(callbacks);
    const answerLater = () => answer(callbacks);
    return callbacks.$then(answerLater, answerLater);
  });
}

export function runOnLoadPlugins(
  this: $Node.BundlerPlugin,
  internalID: number,
  path: string,
  namespace: string,
  defaultLoaderId: number,
  graph: $Node.BundlerPlugin.Graph,
) {
  const isServerSide = graph !== 0;
  const LOADERS_MAP = $LoaderLabelToId;
  const defaultLoader = $LoaderIdToLabel[defaultLoaderId];

  const generateDefer = () => this.generateDeferPromise(internalID);
  const answer = (contents: string | ArrayBufferView | null, loaderId: number | null, resolveDir: string | null) => {
    this.pendingRequests[graph].$delete(internalID);
    this.onLoadAsync(internalID, contents, loaderId, resolveDir);
  };
  this.runRequest(internalID, graph, path, async () => {
    var results = this.onLoad!.$get(namespace);
    if (!results) {
      answer(null, null, null);
      return null;
    }

    const suffix = this.bindings.suffix(this, internalID);
    const moduleKey = `${namespace}:${path}${suffix}`;
    const attributesOfImport = this.bindings.importAttributes(this, internalID);
    const attributes = attributesOfImport ?? this.lastAttributes?.$get(moduleKey) ?? {};
    if (Object.keys(attributes).length > 0) {
      (this.lastAttributes ??= new Map()).$set(moduleKey, attributes);
    } else {
      this.lastAttributes?.$delete(moduleKey);
    }

    const dataOfImport = attributesOfImport && this.pluginData ? this.loadPluginData(internalID, true) : undefined;

    // Imports with and without such a type share this load, and any of them can come first.
    const { type } = attributes;
    const hidesType = type && $bindgen("bundler_plugin.bind.ts", "isRedundantType")(this, internalID, type);
    // Not enumerable: a callback that copies or logs its argument does not depend on the attributes.
    const withProperty = {
      __proto__: null,
      configurable: true,
      get: () => {
        $bindgen("bundler_plugin.bind.ts", "noteAttributesAreRead")(this, internalID);
        const visible = { ...attributes };
        if (hidesType) delete visible.type;
        return visible;
      },
      set(value) {
        Object.defineProperty(this, "with", { value, writable: true, enumerable: true });
      },
    };

    for (let i = 0; i < results.length; i++) {
      const { 0: filter, 1: callback } = results[i];
      if (filter.global || filter.sticky) filter.lastIndex = 0;
      if (filter.test(path)) {
        const args = {
          path,
          namespace,
          loader: defaultLoader,
          defer: generateDefer,
          side: isServerSide ? "server" : "client",
          suffix,
          pluginData:
            dataOfImport !== undefined
              ? dataOfImport
              : this.dataForOnLoad?.$get(moduleKey + JSON.stringify(attributes)),
        } as $Node.BundlerPlugin.OnLoadArgs;
        var result = callback(Object.defineProperty(args, "with", withProperty));

        while (result && $isPromise(result) && $peekPromiseStatus(result) === 1) {
          result = $peekPromiseSettledValue(result);
        }

        if (result && $isPromise(result)) {
          result = await result;
        }

        if (!result || !$isObject(result)) {
          continue;
        }

        var { contents, loader = defaultLoader, resolveDir } = result as any;
        const givenErrors = result.errors;
        const errors =
          givenErrors &&
          ($isJSArray(givenErrors) || (USES_THREADS && !$isProxyObject(givenErrors) && $isArray(givenErrors)))
            ? result.errors
            : undefined;
        const givenWarnings = result.warnings;
        const warnings =
          givenWarnings &&
          ($isJSArray(givenWarnings) || (USES_THREADS && !$isProxyObject(givenWarnings) && $isArray(givenWarnings)))
            ? result.warnings
            : undefined;
        if (errors || warnings) {
          $bindgen("bundler_plugin.bind.ts", "addMessages")(this, internalID, { errors, warnings });
          if (errors?.length) break;
          if (contents === undefined && loader !== "object") continue;
        }

        if ((loader as any) === "object") {
          if (!("exports" in result)) {
            throw new TypeError('onLoad plugin returning loader: "object" must have "exports" property');
          }
          try {
            contents = JSON.stringify(result.exports);
            loader = "json";
          } catch (e) {
            throw new TypeError("When using Bun.build, onLoad plugin must return a JSON-serializable object: " + e);
          }
        }

        if (!(typeof contents === "string") && !$isTypedArrayView(contents)) {
          throw new TypeError('onLoad plugins must return an object with "contents" as a string or Uint8Array');
        }

        if (!(typeof loader === "string")) {
          throw new TypeError('onLoad plugins must return an object with "loader" as a string');
        }

        const chosenLoader = LOADERS_MAP[loader];
        if (typeof chosenLoader !== "number") {
          throw new TypeError(`onLoad() returned the loader "${loader}", which is not supported`);
        }

        if (!$isUndefinedOrNull(resolveDir) && typeof resolveDir !== "string") {
          throw new TypeError('onLoad plugins must return an object with "resolveDir" as a string');
        }
        if (resolveDir?.includes("\0")) {
          throw new TypeError('onLoad plugins must return a "resolveDir" without null bytes');
        }

        const returnedData = result.pluginData;
        if (returnedData !== undefined) this.storePluginData(internalID, returnedData);

        answer(contents, chosenLoader, resolveDir ? require("node:path").resolve(resolveDir) : "");
        return null;
      }
    }

    answer(null, null, null);
    return null;
  });
}
