"use strict";
// What the Rust of Bun has C++ do for it
const types = require("internal/types");
const errors = () => require("internal/errors");
const natives = () => require("internal/node-natives");
const none = (exports.none = binding.none);
const define = (to, key, value) => Object.defineProperty(to, key, { __proto__: null, value, writable: true, enumerable: true, configurable: true });

// -- values --

const COMMON =
  "IPv4 IPv6 127.0.0.1 :: ipv4 ipv6 default error include buffer arraybuffer uint8array unknown h2 http/1.1 utf-8 abandoned acknowledged lost base64 write compress decompress keepalive maxRedirects protocol proxy s3 session timeout tls unix verbose".split(
    " ",
  );
exports.Bun__CommonStringsForRust__toJS = which => COMMON[which];
exports.Bun__CommonStringsForRust__getProperty = (v, which) => v[COMMON[which]];
exports.keysToIterate = (v, isOwn, skipsIndices) => {
  const keys = isOwn ? Object.keys(v) : [];
  if (!isOwn) for (const key in v) keys.push(key);
  return skipsIndices ? keys.filter(key => `${key >>> 0}` !== key) : keys;
};
exports.JSArray__constructEmptyArray = length => new Array(length);
exports.JSC__JSValue__upsertBunStringArray = function (to, key, v) {
  if (!(key in to)) define(to, key, v);
  else if (Array.isArray(to[key])) to[key].push(v);
  else define(to, key, [to[key], v]);
};
exports.Bun__Process__getEnvObjectIfCreated = () => process.env;
exports.variable = binding.proxy;
exports.Bun__parseDate = text => Date.parse(text);
exports.lookUp = () => {};
exports.serialize = (...given) => new Uint8Array(require("internal/messages").serialize(...given));
exports.deserialize = bytes => require("bun:jsc").deserialize(bytes);
exports.offsetOfLocalTime = ms => -60 * new Date(ms).getTimezoneOffset();
exports.asBytes = (v, takesBlobs) => {
  if (typeof v === "string" && v.length > 2 ** 31 - 16) throw new RangeError("Out of memory");
  if (typeof v === "string" || types.isStringObject(v)) return Buffer.from(`${v}`);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (types.isAnyArrayBuffer(v)) return new Uint8Array(v);
  if (!takesBlobs || !natives().$inheritsBlob(v)) return;
  if (binding.net().isElsewhere(v))
    throw exports.Bun__createErrorWithCode("ERR_INVALID_ARG_TYPE", "File blob cannot be used here");
  return binding.net().contents(v);
};

// -- errors --

exports.JSC__JSValue__isTerminationException = () => false;
exports.JSC__VM__terminationException = () => none;
exports.BunString__toErrorInstance = (message, kind) => new [Error, TypeError, SyntaxError, RangeError][kind](message);
exports.JSGlobalObject__createOutOfMemoryError = () => new RangeError("Out of memory");
exports.JSC__JSGlobalObject__createAggregateErrorWithArray = (all, message, cause) => new AggregateError(all, message, { cause });
exports.Bun__createErrorWithCode = (code, message) => errors().withCode(code, message);
exports.Bun__ErrorCode__determineSpecificType = v => errors().describe(v);
exports.Bun__ErrorCode__inspectForErrorMessage = v => errors().shown(v, true);
exports.messageOf = v => (types.isNativeError(v) ? `${v.message}` : `${v}`);
exports.buildMessage = (...given) => errors().buildMessage(...given);
exports.resolveMessage = (...given) => errors().resolveMessage(...given);

const nameOfSignal = number => Object.entries(require("os").constants.signals).find(([, it]) => it === number)?.[0];
exports.stopCronJobs = () => binding.stopCronJobs();
exports.hasSignalListeners = number => process.listenerCount(nameOfSignal(number)) > 0;
exports.emitSignal = number => process.emit(nameOfSignal(number), nameOfSignal(number), number);

// -- promises --

exports.JSC__JSPromise__pipeFrom = (to, from) => natives().$resolvePromise(to, from);
exports.Bun__attachAsyncStackFromPromise = () => {};

// -- the bundler --

const RESOLVE = 0;
const LOAD = 1;
const rust = binding.translated;
const builtins = () => require("internal/bun/bundler-plugin");

const stateless = filter => new RegExp(filter.source, filter.flags.replace(/[gy]/g, ""));

function checkFilter(filter) {
  if (!types.isRegExp(filter)) throw exports.Bun__createErrorWithCode("ERR_INVALID_ARG_TYPE", "Expected filter (1st argument) to be a RegExp");
}

class BundlerPlugin {
  onLoad;
  onResolve;
  onEndCallbacks;
  promises;
  #filters = [new Map(), new Map()];
  #native = new Map();
  #held = new Map();
  #deferred = [];
  #lastId = 0;
  #isOver = false;
  #isFrozen = false;

  static #own = { __proto__: null };
  static {
    for (const name of ["addFilter", "addError", "onLoadAsync", "onResolveAsync", "onBeforeParse", "generateDeferPromise"]) {
      const run = this.prototype[name];
      const value = function (...given) {
        if (typeof this === "object" && this !== null && #isOver in this) return run.call(this, ...given);
        throw exports.Bun__createErrorWithCode("ERR_INVALID_THIS", "Expected this to be instanceof BundlerPlugin");
      };
      this.#own[name] = { __proto__: null, value: Object.defineProperty(value, "name", { __proto__: null, value: name }), enumerable: true };
      delete this.prototype[name];
    }
  }

  constructor() {
    Object.defineProperties(this, BundlerPlugin.#own);
  }

  addFilter(filter, namespace, isOnLoad) {
    if (this.#isOver) return;
    checkFilter(filter);
    const all = this.#filters[isOnLoad ? LOAD : RESOLVE], name = `${namespace}`;
    if (this.#isFrozen) throw exports.Bun__createErrorWithCode("ERR_INVALID_STATE", "addFilter() called after the build started");
    all.set(name, [...(all.get(name) ?? []), stateless(filter)]);
  }

  #take(id, kind) {
    const request = this.#held.get(id);
    if (request === undefined || (kind !== undefined && request.kind !== kind)) return;
    this.#held.delete(id);
    return request;
  }

  addError(id, error) {
    const request = this.#take(id);
    if (request) rust().addError(request.context, this, error, request.kind);
  }

  onLoadAsync(id, source, loader) {
    const request = this.#take(id, LOAD);
    if (request) rust().onLoadAsync(request.context, source, loader);
  }

  onResolveAsync(id, path, namespace, isExternal) {
    const request = this.#take(id, RESOLVE);
    if (request) rust().onResolveAsync(request.context, path, namespace, isExternal);
  }

  onBeforeParse(filter, namespace, addon, symbol, external) {
    if (this.#isOver) return;
    checkFilter(filter);
    const plugin = binding.foreign().pluginIn(addon, symbol, external);
    if (this.#isFrozen) throw exports.Bun__createErrorWithCode("ERR_INVALID_STATE", "onBeforeParse() called after the build started");
    this.#native.set(namespace, [...(this.#native.get(namespace) ?? []), [stateless(filter), plugin]]);
  }

  generateDeferPromise(id) {
    const request = this.#held.get(id);
    if (request?.kind === LOAD) return rust().onDefer(request.context);
    throw exports.Bun__createErrorWithCode("ERR_INVALID_STATE", ".defer() called after the onLoad callback settled");
  }

  static beforeParse(it, namespace, path, ...more) {
    const [space, file] = [namespace, path].map(bytes => new TextDecoder().decode(bytes));
    const all = it.#native.get(space)?.map(([filter, plugin]) => filter.test(file) && plugin);
    return all && binding.foreign().beforeParse(all, namespace, path, ...more);
  }

  static dispatch(it, kind, context, run) {
    if (it.#isOver) return rust().answerCancelled(kind, context);
    it.#held.set(++it.#lastId, { kind, context });
    const id = it.#lastId;
    try {
      run(id);
    } catch (e) {
      it.addError(id, binding.newThrown(e));
    }
  }

  static defer(it) {
    return it.#deferred[it.#deferred.push(natives().$newPromise()) - 1];
  }

  static drain(it, isRejected) {
    for (const promise of it.#deferred.splice(0)) natives()[isRejected ? "$rejectPromise" : "$resolvePromise"](promise, undefined);
  }

  static freeze(it) {
    if (it.#isOver) return;
    it.#isFrozen = true;
    const all = [it.#native.size > 0];
    const bits = flags => [..."dgimsuvy"].reduce((sum, flag, i) => sum + (flags.includes(flag) << i), 0);
    for (const kind of [RESOLVE, LOAD])
      for (const [namespace, filters] of it.#filters[kind])
        for (const { source, flags } of filters) all.push(kind === LOAD, namespace || "file", source, bits(flags));
    return all;
  }

  static end(it) {
    if (it.#isFrozen) rust().forgetFilters(it);
    it.#isOver = true;
    for (const id of [...it.#held.keys()]) (({ kind, context }) => rust().answerCancelled(kind, context))(it.#take(id));
  }
}

exports.JSBundlerPlugin__create = () => new BundlerPlugin();
exports.JSBundlerPlugin__appendDeferPromise = BundlerPlugin.defer;
exports.JSBundlerPlugin__drainDeferred = BundlerPlugin.drain;
exports.JSBundlerPlugin__freezeFilters = BundlerPlugin.freeze;
exports.JSBundlerPlugin__tombstone = BundlerPlugin.end;
exports.beforeParse = BundlerPlugin.beforeParse;
exports.JSBundlerPlugin__matchOnLoad = (it, namespace, path, context, loader, isServer) =>
  BundlerPlugin.dispatch(it, LOAD, context, id => builtins().runOnLoadPlugins.call(it, id, path, namespace, loader, isServer));
exports.JSBundlerPlugin__matchOnResolve = (it, namespace, path, importer, context, kind) =>
  BundlerPlugin.dispatch(it, RESOLVE, context, id => builtins().runOnResolvePlugins.call(it, path, namespace, importer, id, kind));
exports.JSBundlerPlugin__runSetupFunction = (it, ...given) => builtins().runSetupFunction.call(it, ...given, builtins().runSetupFunction);
exports.JSBundlerPlugin__loadAndResolvePluginsForServe = (it, ...given) =>
  builtins().loadAndResolvePluginsForServe.call(it, ...given, builtins().runSetupFunction);
exports.JSBundlerPlugin__runOnEndCallbacks = (it, ...given) => builtins().runOnEndCallbacks.call(it, ...given);
exports.Bun__setupLazyMetafile = (built, json) => {
  const get = () => define(built, "metafile", JSON.parse(json)).metafile;
  Object.defineProperty(built, "metafile", { __proto__: null, get, enumerable: true, configurable: true });
};

const artifacts = new WeakMap();
let ofArtifacts;
function prototypeOfArtifacts() {
  const prototype = { [Symbol.toStringTag]: "BuildArtifact" };
  for (const name of "arrayBuffer hash json kind loader path size slice sourcemap stream text type".split(" ")) {
    const get = function () {
      return artifacts.get(this)[name];
    };
    const ofBlobs = name !== "type" && Object.getOwnPropertyDescriptor(Blob.prototype, name);
    Object.defineProperty(prototype, name, { __proto__: null, ...(ofBlobs || { get, enumerable: true }) });
  }
  return prototype;
}
exports.buildArtifact = (bytes, path, type, loader, kind, hash) => {
  const made = Object.setPrototypeOf(bytes ? new Blob([bytes], { type }) : binding.net().file(path, { type }), (ofArtifacts ??= prototypeOfArtifacts()));
  artifacts.set(made, { path, type, loader, kind, hash, sourcemap: null });
  binding.net().describeBuilt(made, artifacts.get(made));
  return made;
};
exports.setSourceMap = (artifact, map) => void (artifacts.get(artifact).sourcemap = map);
// -- macros --

const macros = new Set();
exports.runsMacro = () => macros.has(binding.runningPath());
const loads = new Map();
exports.loadMacro = (path, name, register) => loads.getOrInsertComputed(path + "\0" + name, () => loadMacro(path, name, register));
async function loadMacro(path, name, register) {
  let all;
  macros.add(path);
  try {
    all = path === "bun" ? Bun : await import(path);
  } catch (error) {
    console.error("Error importing macro");
    throw error;
  }
  if (!(name in all)) throw new Error(`Macro '${name}' not found in '${path}'`);
  if (typeof all[name] !== "function") throw new Error("Macro must be a function");
  register(all[name]);
}
exports.callMacro = (...given) => require("internal/macro-thread").call(...given);
exports.answerForMacro = (id, answer) => require("internal/macro-thread").answer(id, answer);
exports.report = binding.reportTaken;
exports.isBuildMessage = v => errors().isBuildMessage(v);
exports.isResolveMessage = v => errors().isResolveMessage(v);
exports.blobOfBody = v => (v instanceof Response || v instanceof Request ? v.blob() : none);
exports.needBlobs = () => void binding.net();
exports.JSGlobalObject__throwStackOverflow = () => {
  throw new RangeError("Maximum call stack size exceeded.");
};
exports.temporalOf = (text, kind) => Temporal[["Instant", "PlainDateTime", "PlainDate", "PlainTime"][kind - 1]].from(text);
exports.Bun__ProxyObject__getInternalField = (v, which) => natives().$getProxyInternalField(v, which);
exports.JSC__JSGlobalObject__throwTerminationException = () => {};
exports.exposesInternals = () =>
  binding.execArgv.includes("--expose-internals") ||
  ["BUN_GARBAGE_COLLECTOR_LEVEL", "BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING"].every(name => binding.variableAtFirst(name) !== undefined);

// -- what `*.bind.ts` declares --

const bindings = () => require("internal/bindings");
exports.JSC__JSValue__unwrapBoxedPrimitive = v =>
  types.isNumberObject(v)
    ? +v
    : types.isStringObject(v)
      ? `${v}`
      : types.isBooleanObject(v)
        ? Boolean.prototype.valueOf.call(v)
        : types.isBigIntObject(v)
          ? BigInt.prototype.valueOf.call(v)
          : v;
exports.JSC__JSValue__toInt64 = v => v;
exports.aggregateError = (errors, message) => new AggregateError(errors, message, { cause: undefined });
exports.jsonOf = JSON.stringify;
exports.localTimeOf = (year, month, day, hour, minute, second, ms) => {
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  return date.setHours(hour, minute, second, ms);
};
exports.legacyCertificate = der => new (require("crypto").X509Certificate)(der).toLegacyObject();
exports.JSC__JSValue__canBeFreedWhilePinned = v => binding.option(ArrayBuffer.isView(v) ? v.buffer : v, "resizable") === true;
const TAGS = "h1 h2 h3 h4 h5 h6 p blockquote ul ol li pre hr html table thead tbody tr th td div em strong a img code del math u br".split(
  " ",
);
exports.BunMarkdownTagStrings__getTagString = index => TAGS[index];
exports.BunMarkdownMeta__createListItem = (index, depth, ordered, start, checked) => ({ index, depth, ordered, start, checked });
exports.BunMarkdownMeta__createList = (ordered, start, depth) => ({ ordered, start, depth });
exports.BunMarkdownMeta__createCell = align => ({ align });
exports.BunMarkdownMeta__createLink = (href, title) => ({ href, title });
exports.totalmem = () => require("os").totalmem();
exports.isBigIntWithin = (v, min, max) => typeof v === "bigint" && v >= min && v <= max;
exports.JSC__JSValue__toUInt64NoTruncate = v => (typeof v === "number" && v >= 2 ** 64 ? -1 : v);
exports.partsOfDate = (time, isLocal) => {
  const date = new Date(time);
  const [year, month, ...rest] = ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Day"].map(part =>
    date[(isLocal ? "get" : "getUTC") + part](),
  );
  return [year, month + 1, ...rest];
};
exports.viewOver = (kind, bytes) => new (kind === "Int32Array" ? Int32Array : Float32Array)(bytes.slice().buffer);
exports.statement = (string, types, keys, values) => {
  const columns = [];
  for (let at = 0; at < values.length; at += keys.length) columns.push(Object.fromEntries(keys.map((key, i) => [key, values[at + i]])));
  return { string, types, columns };
};
exports.blobOfURL = id => require("buffer").resolveObjectURL("blob:" + id);
exports.hasBlobURL = id => exports.blobOfURL(id) !== undefined;
exports.Bun__hasPlugins = () => false;
exports.Bun__onResolveNamespaces = () => 0;
exports.Bun__runOnResolvePlugins = (namespace, path, source, sourceNamespace, resolveDir, mode) => undefined;
exports.Bun__hasOnLoad = (namespace, path) => false;
exports.Bun__resolveVirtualModule = (specifier, importer) => none;
exports.Bun__isKeyOfLoadedModule = key => false;
let programOfPlugins, plugins, lintHost;
const forPlugins = { ask: undefined };
exports.startLint = (text, strictness) => {
  binding.deferRequires();
  programOfPlugins = require("vm").runInThisContext(`(function (native, require, load) {"use strict";${text}\n})`, { filename: "bun-lint-plugins.js" });
  binding.beAsStrict(strictness);
  process.on("unhandledRejection", binding.printThrown);
};
exports.lint = async (kind, ask) => {
  forPlugins.ask = ask;
  lintHost ??= binding.newLintHost(forPlugins);
  try {
    plugins ??= programOfPlugins(lintHost, require("module").createRequire(binding.cwd() + "/"), specifier => import(specifier));
    return await plugins(kind);
  } finally {
    forPlugins.ask = undefined;
    lintHost.endFile();
  }
};
exports.endLint = () => void process.emit("exit", process.exitCode ?? 0);
exports.sqlError = (kind, message) => {
  const name = kind === 1 ? "MySQLError" : "PostgresError";
  const { prototype } = require("internal/bun/sql/errors")[name];
  return define(Object.setPrototypeOf(binding.withoutPlace(new Error(message)), prototype), "name", name);
};
exports.isoStringOf = v => (types.isDate(v) && !Number.isNaN(Date.prototype.getTime.call(v)) ? Date.prototype.toISOString.call(v) : none);
exports.JSC__JSString__singleLatin1Character = String.fromCharCode;
exports.JSC__JSMap__create = () => new Map();
exports.JSC__JSMap__get = (map, key) => map.get(key);
exports.JSC__JSMap__set = (map, key, value) => void map.set(key, value);
exports.JSC__JSMap__remove = (map, key) => map.delete(key);
exports.JSC__JSMap__clear = map => map.clear();
exports.JSC__JSMap__size = map => map.size;
exports.Bun__isIDStart = c => /\p{ID_Start}/u.test(String.fromCodePoint(c));
exports.Bun__isIDContinue = c => /\p{ID_Continue}/u.test(String.fromCodePoint(c));
const element = (version, type, props) => ({
  $$typeof: Symbol.for(version === 0 ? "react.element" : "react.transitional.element"),
  type,
  key: null,
  ref: null,
  props,
});
exports.JSReactElement__create = element;
exports.JSReactElement__createFragment = (version, children) => element(version, Symbol.for("react.fragment"), { children });

const fixed = (to, all) =>
  Object.entries(all).reduce((it, [key, value]) => Object.defineProperty(it, key, { __proto__: null, value, writable: true, enumerable: true }), to);
const systemError = Kind => (message, code, path, dest, fd, syscall, hostname, errno) =>
  fixed(
    new Kind(message),
    Object.fromEntries(
      Object.entries({ code, path, dest, fd, syscall, hostname, errno }).filter(([key, v]) => v !== "" && (key !== "fd" || v >= 0)),
    ),
  );
exports.systemError = systemError(Error);
exports.systemTypeError = systemError(TypeError);
exports.systemErrorWithInfo = (message, code, path, dest, fd, syscall, hostname, errno) => {
  const hidden = value => ({ __proto__: null, value, writable: true, configurable: true });
  const error = Object.defineProperties(new Error(`A system error occurred: ${syscall} returned ${code} (${message})`), {
    name: hidden("SystemError"),
    code: hidden("ERR_SYSTEM_ERROR"),
  });
  return fixed(error, { info: fixed({}, { code, syscall, message, errno }), syscall, errno });
};

exports.converted = (name, v) => bindings().converted(name, v);
exports.Bun__Bindgen__enumerationValueToJS = index => bindings().enumerationValue(index);

// -- the inspector --

for (const name of ["tellOfTest", "awaitDebugger", "numberOfPages"]) {
  exports[name] = (...given) => require("internal/inspector")[name](...given);
}

// -- bun repl --

exports.exposeModules = () => require("internal/flags").exposeModules();
exports.defineRequire = directory => {
  const module = binding.newLoadedModule(directory + "/[repl]");
  const all = { require: module.require, module, __filename: module.filename, __dirname: directory };
  for (const key of Object.keys(all)) define(globalThis, key, all[key]);
};
exports.evaluateTyped = (code, name) => {
  try {
    return [binding.evaluateTyped(code, name), undefined];
  } catch (e) {
    define(globalThis, "_error", e);
    return [undefined, e];
  }
};
exports.namesToComplete = (target, prefix) => {
  try {
    const names = new Set();
    for (let o = Object(target ?? globalThis), depth = 0; o !== null && depth <= 40000; o = Object.getPrototypeOf(o), depth++) {
      for (const name of binding.namedKeys(o, true)) names.add(name);
    }
    return [...names].filter(name => typeof name === "string" && name.startsWith(prefix));
  } catch {}
};
exports.memberToComplete = (base, name) => {
  try {
    return base?.[name];
  } catch {}
};

Object.setPrototypeOf(exports, new Proxy({}, { __proto__: null, get: (_, name) => (exports[name] = require("internal/native-test")[name]) }));

// -- pages --

exports.BakeLoadModuleByKey = key => require("internal/app-build").load(key);
exports.BakeGetModuleNamespace = key => require("internal/app-build").namespaces.get(key);
exports.BakeGetDefaultExportFromModule = key => exports.BakeGetModuleNamespace(key).default;
exports.BakeRenderRoutesForProdStatic = (...given) => require("internal/bun/bake-routes").renderRoutesForProdStatic(...given);
exports.JSC__VM__getAPILock = exports.JSC__VM__releaseAPILock = () => {};
exports.serveModulesOfApp = (resolve, load) => require("internal/app-build").serve(resolve, load);

for (const name of [
  ..."setPages holdForPages arePagesInspected nextConnectionToPages tellOfPages listenersToPages publishToPages askSocketOfPage startServerOfPages patchServerOfPages".split(" "),
  ..."fieldOfPage answerPage watchPage takeTimeForPage countPage readPage passOnPage renderPage upgradePage".split(" "),
]) {
  exports[name] = (...given) => require("internal/html-routes")[name](...given);
}
