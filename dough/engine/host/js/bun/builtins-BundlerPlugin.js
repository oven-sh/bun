// From Bun's src/js/builtins/BundlerPlugin by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ImportKindIdToLabel, $LoaderIdToLabel, $LoaderLabelToId, $arrayPush, $isCallable, $isObject, $isPromise, $isRegExpObject, $isTypedArrayView, $isUndefinedOrNull, $peekPromiseSettledValue, $peekPromiseStatus, $pokePromiseAsHandled, $private, $rejectPromise, $resolvePromise, $thenOf } = require("internal/node-natives");
function loadAndResolvePluginsForServe(plugins, bunfig_folder, runSetupFn) {
  let config = {
    experimentalCss: !0,
    experimentalHtml: !0,
    target: "browser",
    root: bunfig_folder
  };

  class InvalidBundlerPluginError extends TypeError {
    pluginName;
    constructor(pluginName, reason) {
      super(`"${pluginName}" is not a valid bundler plugin: ${reason}`);
      this.pluginName = pluginName;
    }
  }
  let promiseResult = (async (plugins, bunfig_folder, runSetupFn, bundlerPlugin) => {
    let onstart_promises_array = void 0;
    for (let i = 0;i < plugins.length; i++) {
      let entry = plugins[i], pluginModule;
      if (typeof entry === "string") {
        let pluginModuleRaw = await import(await Bun.resolve(entry, bunfig_folder));
        if (!pluginModuleRaw || !pluginModuleRaw.default)
          throw TypeError(`Expected "${entry}" to be a module which default exports a bundler plugin.`);
        if (pluginModule = pluginModuleRaw.default, !pluginModule)
          throw new InvalidBundlerPluginError(entry, "default export is missing");
        if (pluginModule.name === void 0)
          throw new InvalidBundlerPluginError(entry, "name is missing");
        if (pluginModule.setup === void 0)
          throw new InvalidBundlerPluginError(entry, "setup() is missing");
      } else
        pluginModule = entry;
      onstart_promises_array = await runSetupFn.apply(bundlerPlugin, [
        pluginModule.setup,
        config,
        onstart_promises_array,
        i === plugins.length - 1,
        !1,
        runSetupFn
      ]);
    }
    if (onstart_promises_array !== void 0)
      await Promise.all(onstart_promises_array);
  })(plugins, bunfig_folder, runSetupFn, this);
  return promiseResult;
}
function runOnEndCallbacks(promise, buildResult, buildRejection) {
  let callbacks = this.$onEndCallbacks;
  if (!callbacks)
    return;
  let promises = [];
  for (let callback of callbacks)
    try {
      let result = callback(buildResult);
      if (result && $isPromise(result))
        $arrayPush(promises, result);
    } catch (e) {
      $arrayPush(promises, Promise.reject(e));
    }
  if (promises.length > 0)
    return Promise.all(promises).then(() => {
      if (buildRejection !== void 0)
        $rejectPromise(promise, buildRejection);
      else
        $resolvePromise(promise, buildResult);
    }, (e) => {
      $rejectPromise(promise, e);
    });
}
function runSetupFunction(setup, config, promises, is_last, isBake, runSetupFn) {
  if ($isPromise(promises))
    return $thenOf(promises, (promises) => runSetupFn.call(this, setup, config, promises, is_last, isBake, runSetupFn));
  this.promises = promises;
  var onLoadPlugins = /* @__PURE__ */ new Map, onResolvePlugins = /* @__PURE__ */ new Map, onBeforeParsePlugins = /* @__PURE__ */ new Map;
  function validate(filterObject, callback, map, symbol, external) {
    if (!filterObject || !$isObject(filterObject))
      throw TypeError('Expected an object with "filter" RegExp');
    let isOnBeforeParse = !1;
    if (map === onBeforeParsePlugins) {
      if (isOnBeforeParse = !0, !callback || !$isObject(callback) || !callback[$private.napiDlopenHandle])
        throw TypeError("onBeforeParse `napiModule` must be a Napi module which exports the `BUN_PLUGIN_NAME` symbol.");
      if (typeof symbol !== "string")
        throw TypeError("onBeforeParse `symbol` must be a string");
    } else if (!callback || !$isCallable(callback))
      throw TypeError(`${map === onLoadPlugins ? "onLoad" : "onResolve"}() expects a callback function as its second argument`);
    var { filter, namespace = "file" } = filterObject;
    if (!filter)
      throw TypeError('Expected an object with "filter" RegExp');
    if (!$isRegExpObject(filter))
      throw TypeError("filter must be a RegExp");
    if (namespace && typeof namespace !== "string")
      throw TypeError("namespace must be a string");
    if ((namespace?.length ?? 0) === 0)
      namespace = "file";
    if (!/^([/@a-zA-Z0-9_\\-]+)$/.test(namespace))
      throw TypeError('namespace can only contain letters, digits, "/", "@", "_" and "-"');
    var callbacks = map.get(namespace);
    if (!callbacks)
      map.set(namespace, [isOnBeforeParse ? [filter, callback, symbol, external] : [filter, callback]]);
    else
      $arrayPush(callbacks, isOnBeforeParse ? [filter, callback, symbol, external] : [filter, callback]);
  }
  function onLoad(filterObject, callback) {
    return validate(filterObject, callback, onLoadPlugins, void 0, void 0), this;
  }
  function onResolve(filterObject, callback) {
    return validate(filterObject, callback, onResolvePlugins, void 0, void 0), this;
  }
  function onBeforeParse(filterObject, { napiModule, external, symbol }) {
    return validate(filterObject, napiModule, onBeforeParsePlugins, symbol, external), this;
  }
  let self = this;
  function onStart(callback) {
    if (isBake)
      throw TypeError("onStart() is not supported in Bake yet");
    if (!$isCallable(callback))
      throw TypeError("callback must be a function");
    let ret = callback();
    if ($isPromise(ret)) {
      if ($peekPromiseStatus(ret) != 1)
        $pokePromiseAsHandled(ret), self.promises ??= [], self.promises.push(ret);
    }
    return this;
  }
  function onEnd(callback) {
    if (!$isCallable(callback))
      throw $ERR_INVALID_ARG_TYPE("callback", "function", callback);
    if (!self.$onEndCallbacks)
      self.$onEndCallbacks = [];
    return $arrayPush(self.$onEndCallbacks, callback), this;
  }
  let processSetupResult = () => {
    var anyOnLoad = !1, anyOnResolve = !1;
    for (let [namespace, callbacks] of onLoadPlugins.entries())
      for (var [filter] of callbacks)
        this.addFilter(filter, namespace, 1), anyOnLoad = !0;
    for (let [namespace, callbacks] of onResolvePlugins.entries())
      for (var [filter] of callbacks)
        this.addFilter(filter, namespace, 0), anyOnResolve = !0;
    for (let [namespace, callbacks] of onBeforeParsePlugins.entries())
      for (let [filter, addon, symbol, external] of callbacks)
        this.onBeforeParse(filter, namespace, addon, symbol, external);
    if (anyOnResolve) {
      var onResolveObject = this.onResolve;
      if (!onResolveObject)
        this.onResolve = onResolvePlugins;
      else
        for (let [namespace, callbacks] of onResolvePlugins.entries()) {
          var existing = onResolveObject.get(namespace);
          if (!existing)
            onResolveObject.set(namespace, callbacks);
          else
            onResolveObject.set(namespace, existing.concat(callbacks));
        }
    }
    if (anyOnLoad) {
      var onLoadObject = this.onLoad;
      if (!onLoadObject)
        this.onLoad = onLoadPlugins;
      else
        for (let [namespace, callbacks] of onLoadPlugins.entries()) {
          var existing = onLoadObject.get(namespace);
          if (!existing)
            onLoadObject.set(namespace, callbacks);
          else
            onLoadObject.set(namespace, existing.concat(callbacks));
        }
    }
    if (is_last)
      this.promises = void 0;
    return this.promises;
  };
  var setupResult = setup({
    config,
    onDispose: () => {
      throw TypeError("On-dispose callbacks is not implemented yet. See https://github.com/oven-sh/bun/issues/2771");
    },
    onEnd,
    onLoad,
    onResolve,
    onBeforeParse,
    onStart,
    resolve: () => {
      throw TypeError("build.resolve() is not implemented yet. See https://github.com/oven-sh/bun/issues/2771");
    },
    module: () => {
      throw TypeError("module() is not supported in Bun.build() yet. Only via Bun.plugin() at runtime");
    },
    addPreload: () => {
      throw TypeError("addPreload() is not supported in Bun.build() yet.");
    },
    initialOptions: {
      ...config,
      bundle: !0,
      entryPoints: config.entrypoints ?? config.entryPoints ?? [],
      minify: typeof config.minify === "boolean" ? config.minify : !1,
      minifyIdentifiers: config.minify === !0 || config.minify?.identifiers,
      minifyWhitespace: config.minify === !0 || config.minify?.whitespace,
      minifySyntax: config.minify === !0 || config.minify?.syntax,
      outbase: config.root,
      platform: config.target === "bun" ? "node" : config.target
    },
    esbuild: {}
  });
  if (setupResult && $isPromise(setupResult))
    if ($peekPromiseStatus(setupResult) === 1)
      setupResult = $peekPromiseSettledValue(setupResult);
    else
      return $thenOf(setupResult, () => {
        let selfPromises;
        if (is_last && (selfPromises = self.promises) !== void 0 && selfPromises.length > 0) {
          let awaitAll = Promise.all(selfPromises);
          return $thenOf(awaitAll, processSetupResult);
        }
        return processSetupResult();
      });
  let pendingPromises;
  if (is_last && (pendingPromises = this.promises) !== void 0 && pendingPromises.length > 0) {
    let awaitAll = Promise.all(pendingPromises);
    return $thenOf(awaitAll, processSetupResult);
  }
  return processSetupResult();
}
function runOnResolvePlugins(specifier, inputNamespace, importer, internalID, kindId) {
  let kind = $ImportKindIdToLabel[kindId];
  var promiseResult = (async (inputPath, inputNamespace, importer, kind) => {
    var { onResolve, onLoad } = this, results = onResolve.get(inputNamespace);
    if (!results)
      return this.onResolveAsync(internalID, null, null, null), null;
    for (let [filter, callback] of results) {
      if (filter.global || filter.sticky)
        filter.lastIndex = 0;
      if (filter.test(inputPath)) {
        var result = callback({
          path: inputPath,
          importer,
          namespace: inputNamespace,
          resolveDir: inputNamespace === "file" ? require("path").dirname(importer) : void 0,
          kind
        });
        while (result && $isPromise(result) && $peekPromiseStatus(result) === 1)
          result = $peekPromiseSettledValue(result);
        if (result && $isPromise(result))
          result = await result;
        if (!result || !$isObject(result))
          continue;
        var { path, namespace: userNamespace = inputNamespace, external } = result;
        if (path !== void 0 && typeof path !== "string")
          throw TypeError("onResolve plugins 'path' field must be a string if provided");
        if (result.namespace !== void 0 && typeof result.namespace !== "string")
          throw TypeError("onResolve plugins 'namespace' field must be a string if provided");
        if (!path)
          continue;
        if (!userNamespace)
          userNamespace = inputNamespace;
        if (typeof external !== "boolean" && !$isUndefinedOrNull(external))
          throw TypeError('onResolve plugins "external" field must be boolean or unspecified');
        if (!external) {
          if (userNamespace === "file") {
            if (path[0] !== "/" || path.includes(".."))
              throw TypeError('onResolve plugin "path" must be absolute when the namespace is "file"');
          }
          if (userNamespace === "dataurl") {
            if (!path.startsWith("data:"))
              throw TypeError('onResolve plugin "path" must start with "data:" when the namespace is "dataurl"');
          }
          if (userNamespace && userNamespace !== "file" && (!onLoad || !onLoad.has(userNamespace)))
            throw TypeError(`onResolve() returned the namespace "${userNamespace}", but no onLoad() callback handles that namespace`);
        }
        return this.onResolveAsync(internalID, path, userNamespace, external), null;
      }
    }
    return this.onResolveAsync(internalID, null, null, null), null;
  })(specifier, inputNamespace, importer, kind);
  while (promiseResult && $isPromise(promiseResult) && $peekPromiseStatus(promiseResult) === 1)
    promiseResult = $peekPromiseSettledValue(promiseResult);
  if (promiseResult && $isPromise(promiseResult))
    promiseResult.then(() => {}, (e) => {
      this.addError(internalID, e);
    });
}
function runOnLoadPlugins(internalID, path, namespace, defaultLoaderId, isServerSide) {
  let LOADERS_MAP = $LoaderLabelToId, loaderName = $LoaderIdToLabel[defaultLoaderId];
  var promiseResult = (async (internalID, path, namespace, isServerSide, defaultLoader, generateDefer) => {
    var results = this.onLoad.get(namespace);
    if (!results)
      return this.onLoadAsync(internalID, null, null), null;
    for (let [filter, callback] of results) {
      if (filter.global || filter.sticky)
        filter.lastIndex = 0;
      if (filter.test(path)) {
        var result = callback({
          path,
          namespace,
          loader: defaultLoader,
          defer: generateDefer,
          side: isServerSide ? "server" : "client"
        });
        while (result && $isPromise(result) && $peekPromiseStatus(result) === 1)
          result = $peekPromiseSettledValue(result);
        if (result && $isPromise(result))
          result = await result;
        if (!result || !$isObject(result))
          continue;
        var { contents, loader = defaultLoader } = result;
        if (loader === "object") {
          if (!("exports" in result))
            throw TypeError('onLoad plugin returning loader: "object" must have "exports" property');
          try {
            contents = JSON.stringify(result.exports), loader = "json";
          } catch (e) {
            throw TypeError("When using Bun.build, onLoad plugin must return a JSON-serializable object: " + e);
          }
        }
        if (typeof contents !== "string" && !$isTypedArrayView(contents))
          throw TypeError('onLoad plugins must return an object with "contents" as a string or Uint8Array');
        if (typeof loader !== "string")
          throw TypeError('onLoad plugins must return an object with "loader" as a string');
        let chosenLoader = LOADERS_MAP[loader];
        if (chosenLoader === void 0)
          throw TypeError(`onLoad() returned the loader "${loader}", which is not supported`);
        return this.onLoadAsync(internalID, contents, chosenLoader), null;
      }
    }
    return this.onLoadAsync(internalID, null, null), null;
  })(internalID, path, namespace, isServerSide, loaderName, () => this.generateDeferPromise(internalID));
  while (promiseResult && $isPromise(promiseResult) && $peekPromiseStatus(promiseResult) === 1)
    promiseResult = $peekPromiseSettledValue(promiseResult);
  if (promiseResult && $isPromise(promiseResult))
    promiseResult.then(() => {}, (e) => {
      this.addError(internalID, e);
    });
}
module.exports = {
  loadAndResolvePluginsForServe,
  runOnEndCallbacks,
  runOnLoadPlugins,
  runOnResolvePlugins,
  runSetupFunction
};
