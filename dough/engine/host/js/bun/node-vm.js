// From Bun's src/js/node/vm by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_THIS, $ERR_MODULE_LINK_MISMATCH, $ERR_VM_MODULE_ALREADY_LINKED, $ERR_VM_MODULE_CANNOT_CREATE_CACHED_DATA, $ERR_VM_MODULE_DIFFERENT_CONTEXT, $ERR_VM_MODULE_LINK_FAILURE, $ERR_VM_MODULE_NOT_MODULE, $ERR_VM_MODULE_STATUS, $OwnPromise, $isObject, $isPromise, $natives } = require("internal/node-natives");
var {
  validateObject,
  validateString,
  validateUint32,
  validateBoolean,
  validateInt32,
  validateBuffer,
  validateFunction,
  validateArray,
  validateOneOf
} = require("internal/bun/validators"), vm = $natives.createNodeVMBinding, { freeze: ObjectFreeze, defineProperty: ObjectDefineProperty } = Object, ArrayPrototypeMap = Array.prototype.map, PromisePrototypeThen = Promise.prototype.then, PromiseResolve = $OwnPromise.resolve.bind($OwnPromise), PromiseReject = $OwnPromise.reject.bind($OwnPromise), ObjectPrototypeHasOwnProperty = Object.prototype.hasOwnProperty, { getOwnPropertyDescriptor: ObjectGetOwnPropertyDescriptor, setPrototypeOf: ObjectSetPrototypeOf, getPrototypeOf: ObjectGetPrototypeOf } = Object, SymbolToStringTag = Symbol.toStringTag, ArrayIsArray = Array.isArray, ArrayPrototypeSome = Array.prototype.some, ArrayPrototypeForEach = Array.prototype.forEach, ArrayPrototypeIndexOf = Array.prototype.indexOf, kPerContextModuleId = Symbol("kPerContextModuleId"), kNative = Symbol("kNative"), kContext = Symbol("kContext"), kLink = Symbol("kLink"), kDependencySpecifiers = Symbol("kDependencySpecifiers"), kNoError = Symbol("kNoError"), kEmptyObject = Object.freeze(Object.create(null)), {
  Script,
  Module: ModuleNative,
  createContext: createContextNative,
  isContext,
  compileFunction,
  isModuleNamespaceObject,
  kLinked,
  kEvaluated,
  kErrored,
  DONT_CONTEXTIFY,
  USE_MAIN_CONTEXT_DEFAULT_LOADER
} = vm, trackedContexts = [], trackedContextsPruneAt = 64;
function pruneTrackedContexts() {
  let alive = 0;
  for (let i = 0;i < trackedContexts.length; i++) {
    let ref = trackedContexts[i];
    if (ref.deref() !== void 0)
      trackedContexts[alive++] = ref;
  }
  return trackedContexts.length = alive, alive;
}
function createContext(contextObject, options) {
  if (typeof options === "object" && options !== null)
    validateOneOf(options.microtaskMode, "options.microtaskMode", ["afterEvaluate", void 0]);
  let alreadyContextified = $isObject(contextObject) && isContext(contextObject), context = createContextNative(contextObject, options);
  if (!alreadyContextified) {
    if (trackedContexts.length >= trackedContextsPruneAt) {
      let alive = pruneTrackedContexts();
      trackedContextsPruneAt = alive * 2 < 64 ? 64 : alive * 2;
    }
    trackedContexts.push(binding.weakly(context));
  }
  return context;
}
function runInContext(code, context, options) {
  if (validateContext(context), typeof options === "string")
    options = { filename: options };
  else
    options = { ...options };
  return new Script(code, options).runInContext(context, options);
}
function runInThisContext(code, options) {
  if (typeof options === "string")
    options = { filename: options };
  return new Script(code, options).runInThisContext(options);
}
function runInNewContext(code, context, options) {
  if (context !== void 0 && (typeof context !== "object" || context === null))
    validateContext(context);
  if (typeof options === "string")
    options = { filename: options };
  if (context !== DONT_CONTEXTIFY)
    context = createContext(context, getContextOptions(options));
  return options = { ...options }, createScript(code, options).runInNewContext(context, options);
}
function getContextOptions(options) {
  if (!options)
    return {};
  let { contextName: name, contextOrigin: origin, microtaskMode } = options;
  if (name !== void 0)
    validateString(name, "options.contextName");
  if (origin !== void 0)
    validateString(origin, "options.contextOrigin");
  let codeGeneration, contextCodeGeneration = options.contextCodeGeneration;
  if (contextCodeGeneration !== void 0) {
    validateObject(contextCodeGeneration, "options.contextCodeGeneration");
    let { strings, wasm } = contextCodeGeneration;
    if (strings !== void 0)
      validateBoolean(strings, "options.contextCodeGeneration.strings");
    if (wasm !== void 0)
      validateBoolean(wasm, "options.contextCodeGeneration.wasm");
    codeGeneration = { strings, wasm };
  }
  if (microtaskMode !== void 0)
    validateString(microtaskMode, "options.microtaskMode");
  return { name, origin, codeGeneration, microtaskMode, importModuleDynamically: options.importModuleDynamically };
}
function createScript(code, options) {
  return new Script(code, options);
}
var emittedExperimentalWarnings;
function emitExperimentalWarning(feature) {
  if (emittedExperimentalWarnings ??= /* @__PURE__ */ new Set, emittedExperimentalWarnings.has(feature))
    return;
  emittedExperimentalWarnings.add(feature), process.emitWarning(`${feature} is an experimental feature and might change at any time`, "ExperimentalWarning");
}
function measureMemory(options = kEmptyObject) {
  emitExperimentalWarning("vm.measureMemory"), validateObject(options, "options");
  let { mode = "summary", execution = "default" } = options;
  validateOneOf(mode, "options.mode", ["summary", "detailed"]), validateOneOf(execution, "options.execution", ["default", "eager"]);
  let { memoryUsage } = require("bun:jsc"), { current, peak } = memoryUsage(), upperBound = peak > current ? peak : current, measurement = () => ({ jsMemoryEstimate: current, jsMemoryRange: [current, upperBound] }), result = { total: measurement() };
  if (mode === "detailed") {
    result.current = measurement();
    let other = [], aliveCount = 0;
    for (let i = 0;i < trackedContexts.length; i++) {
      let ref = trackedContexts[i];
      if (ref.deref() !== void 0)
        trackedContexts[aliveCount++] = ref, other.push(measurement());
    }
    trackedContexts.length = aliveCount, result.other = other;
  }
  return PromiseResolve(result);
}
function validateContext(contextifiedObject) {
  if (contextifiedObject !== constants.DONT_CONTEXTIFY && !isContext(contextifiedObject)) {
    let error = Error('The "contextifiedObject" argument must be an vm.Context');
    throw error.code = "ERR_INVALID_ARG_TYPE", error.name = "TypeError", error;
  }
}
function validateModule(module, typename = "Module") {
  if (!isModule(module))
    throw $ERR_INVALID_THIS(typename);
}
var globalModuleId = 0, defaultModuleName = "vm:module";

class Module {
  constructor(options) {
    if (new.target === Module)
      throw TypeError("Module is not a constructor");
    let { context, sourceText, syntheticExportNames, syntheticEvaluationSteps } = options;
    if (context !== void 0) {
      if (validateObject(context, "context"), !isContext(context))
        throw $ERR_INVALID_ARG_TYPE("options.context", "vm.Context", context);
    }
    let { identifier } = options;
    if (identifier !== void 0)
      validateString(identifier, "options.identifier");
    else if (context === void 0)
      identifier = `${defaultModuleName}(${globalModuleId++})`;
    else if (context[kPerContextModuleId] !== void 0) {
      let curId = context[kPerContextModuleId];
      identifier = `${defaultModuleName}(${curId})`, context[kPerContextModuleId] += 1;
    } else
      identifier = `${defaultModuleName}(0)`, ObjectDefineProperty(context, kPerContextModuleId, {
        __proto__: null,
        value: 1,
        writable: !0,
        enumerable: !1,
        configurable: !0
      });
    if (sourceText !== void 0)
      this[kNative] = new ModuleNative(identifier, context, sourceText, options.lineOffset, options.columnOffset, options.cachedData, options.initializeImportMeta, this, options.importModuleDynamically ? importModuleDynamicallyWrap(options.importModuleDynamically) : void 0);
    else
      this[kNative] = new ModuleNative(identifier, context, syntheticExportNames, syntheticEvaluationSteps, this);
    this[kContext] = context;
  }
  get identifier() {
    return validateModule(this), this[kNative].identifier;
  }
  get context() {
    return validateModule(this), this[kContext];
  }
  get status() {
    return validateModule(this), this[kNative].getStatus();
  }
  get namespace() {
    if (validateModule(this), this[kNative].getStatusCode() < kLinked)
      throw $ERR_VM_MODULE_STATUS("must not be unlinked or linking");
    return this[kNative].getNamespace();
  }
  get error() {
    if (validateModule(this), this[kNative].getStatusCode() !== kErrored)
      throw $ERR_VM_MODULE_STATUS("must be errored");
    return this[kNative].getError();
  }
  async link(linker) {
    if (validateModule(this), validateFunction(linker, "linker"), this.status === "linked")
      throw $ERR_VM_MODULE_ALREADY_LINKED();
    if (this.status !== "unlinked")
      throw $ERR_VM_MODULE_STATUS("must be unlinked");
    await this[kLink](linker), this[kNative].instantiate();
  }
  evaluate(options = kEmptyObject) {
    try {
      validateModule(this), validateObject(options, "options");
      let timeout = options.timeout;
      if (timeout === void 0)
        timeout = -1;
      else
        validateUint32(timeout, "options.timeout", !0);
      let { breakOnSigint = !1 } = options;
      validateBoolean(breakOnSigint, "options.breakOnSigint");
      let status = this[kNative].getStatusCode();
      if (status !== kLinked && status !== kEvaluated && status !== kErrored)
        throw $ERR_VM_MODULE_STATUS("must be one of linked, evaluated, or errored");
      let result = this[kNative].evaluate(timeout, breakOnSigint);
      if (status === kEvaluated)
        return PromiseResolve(void 0);
      if ($isPromise(result))
        return result;
      return PromiseResolve(void 0);
    } catch (e) {
      return PromiseReject(e);
    }
  }
  [Symbol.for("nodejs.util.inspect.custom")](depth, options) {
    if (validateModule(this), typeof depth === "number" && depth < 0)
      return this;
    let constructor = getConstructorOf(this) || Module, o = { __proto__: { constructor } };
    return o.status = this.status, o.identifier = this.identifier, o.context = this.context, ObjectSetPrototypeOf(o, ObjectGetPrototypeOf(this)), ObjectDefineProperty(o, SymbolToStringTag, {
      __proto__: null,
      value: constructor.name,
      configurable: !0
    }), require("util").inspect(o, { ...options, customInspect: !1 });
  }
}

class SourceTextModule extends Module {
  #error = kNoError;
  #statusOverride;
  #moduleRequests;
  constructor(sourceText, options = kEmptyObject) {
    validateString(sourceText, "sourceText"), validateObject(options, "options");
    let {
      lineOffset = 0,
      columnOffset = 0,
      initializeImportMeta,
      importModuleDynamically,
      context,
      identifier,
      cachedData
    } = options;
    if (validateInt32(lineOffset, "options.lineOffset"), validateInt32(columnOffset, "options.columnOffset"), initializeImportMeta !== void 0)
      validateFunction(initializeImportMeta, "options.initializeImportMeta");
    if (importModuleDynamically !== void 0)
      validateFunction(importModuleDynamically, "options.importModuleDynamically");
    if (cachedData !== void 0)
      validateBuffer(cachedData, "options.cachedData");
    super({
      sourceText,
      context,
      identifier,
      lineOffset,
      columnOffset,
      cachedData,
      initializeImportMeta,
      importModuleDynamically
    });
    let requests = this[kNative].createModuleRecord();
    this.#moduleRequests = ObjectFreeze(ArrayPrototypeMap.call(requests, (request) => ObjectFreeze({
      __proto__: null,
      specifier: request.specifier,
      attributes: request.attributes,
      phase: "evaluation"
    }))), this[kDependencySpecifiers] = void 0;
  }
  async[kLink](linker) {
    if (validateModule(this, "SourceTextModule"), this[kNative].getStatusCode() >= kLinked)
      throw $ERR_VM_MODULE_ALREADY_LINKED();
    this.#statusOverride = "linking";
    let moduleRequests = this.#moduleRequests, specifiers = Array(moduleRequests.length), modulePromises = Array(moduleRequests.length);
    for (let idx = 0;idx < moduleRequests.length; idx++) {
      let { specifier, attributes } = moduleRequests[idx], linkerResult = linker(specifier, this, {
        attributes,
        assert: attributes
      }), modulePromise = PromisePrototypeThen.call(PromiseResolve(linkerResult), async (mod) => {
        if (!isModule(mod))
          throw $ERR_VM_MODULE_NOT_MODULE();
        if (mod.context !== this.context)
          throw $ERR_VM_MODULE_DIFFERENT_CONTEXT();
        if (mod.status === "errored")
          throw $ERR_VM_MODULE_LINK_FAILURE(`request for '${specifier}' resolved to an errored mod`, mod.error);
        if (mod.status === "unlinked")
          await mod[kLink](linker);
        return mod[kNative];
      });
      modulePromises[idx] = modulePromise, specifiers[idx] = specifier;
    }
    try {
      let moduleNatives = await require("internal/bun/primordials").SafePromiseAllReturnArrayLike(modulePromises);
      this[kNative].link(specifiers, moduleNatives, 0);
    } catch (e) {
      throw this.#error = e, e;
    } finally {
      this.#statusOverride = void 0;
    }
  }
  linkRequests(modules) {
    if (validateModule(this, "SourceTextModule"), this.status !== "unlinked")
      throw $ERR_VM_MODULE_STATUS("must be unlinked");
    validateArray(modules, "modules");
    let moduleRequests = this.#moduleRequests, requestCount = moduleRequests.length, moduleCount = modules.length;
    if (moduleCount !== requestCount)
      throw $ERR_MODULE_LINK_MISMATCH(`Expected ${requestCount} modules, got ${moduleCount}`);
    let specifiers = Array(moduleCount), moduleNatives = Array(moduleCount);
    for (let idx = 0;idx < moduleCount; idx++) {
      let mod = modules[idx];
      if (!isModule(mod))
        throw $ERR_VM_MODULE_NOT_MODULE();
      if (mod.context !== this.context)
        throw $ERR_VM_MODULE_DIFFERENT_CONTEXT();
      specifiers[idx] = moduleRequests[idx].specifier, moduleNatives[idx] = mod[kNative];
    }
    this[kNative].link(specifiers, moduleNatives, 0);
  }
  instantiate() {
    if (validateModule(this, "SourceTextModule"), this.status !== "unlinked")
      throw $ERR_VM_MODULE_STATUS("must be unlinked");
    this[kNative].instantiate();
  }
  get moduleRequests() {
    return validateModule(this, "SourceTextModule"), this.#moduleRequests;
  }
  hasAsyncGraph() {
    if (validateModule(this, "SourceTextModule"), this[kNative].getStatusCode() < kLinked)
      throw $ERR_VM_MODULE_STATUS("must be instantiated");
    return this[kNative].hasAsyncGraph();
  }
  hasTopLevelAwait() {
    return validateModule(this, "SourceTextModule"), this[kNative].hasTopLevelAwait();
  }
  get dependencySpecifiers() {
    return validateModule(this, "SourceTextModule"), this[kDependencySpecifiers] ??= ObjectFreeze(ArrayPrototypeMap.call(this.#moduleRequests, (request) => request.specifier)), this[kDependencySpecifiers];
  }
  get status() {
    if (validateModule(this, "SourceTextModule"), this.#error !== kNoError)
      return "errored";
    if (this.#statusOverride)
      return this.#statusOverride;
    return super.status;
  }
  get error() {
    if (validateModule(this, "SourceTextModule"), this.#error !== kNoError)
      return this.#error;
    return super.error;
  }
  createCachedData() {
    validateModule(this, "SourceTextModule");
    let { status } = this;
    if (status === "evaluating" || status === "evaluated" || status === "errored")
      throw $ERR_VM_MODULE_CANNOT_CREATE_CACHED_DATA();
    return this[kNative].createCachedData();
  }
}

class SyntheticModule extends Module {
  constructor(exportNames, evaluateCallback, options = kEmptyObject) {
    if (!ArrayIsArray(exportNames) || ArrayPrototypeSome.call(exportNames, (e) => typeof e !== "string"))
      throw $ERR_INVALID_ARG_TYPE("exportNames", "Array of unique strings", exportNames);
    else
      ArrayPrototypeForEach.call(exportNames, (name, i) => {
        if (ArrayPrototypeIndexOf.call(exportNames, name, i + 1) !== -1)
          throw $ERR_INVALID_ARG_VALUE(`exportNames.${name}`, name, "is duplicated");
      });
    validateFunction(evaluateCallback, "evaluateCallback"), validateObject(options, "options");
    let { context, identifier } = options;
    super({
      syntheticExportNames: exportNames,
      syntheticEvaluationSteps: evaluateCallback,
      context,
      identifier
    });
    this[kNative].instantiate();
  }
  link() {
    validateModule(this, "SyntheticModule");
  }
  [kLink]() {}
  setExport(name, value) {
    if (validateModule(this, "SyntheticModule"), validateString(name, "name"), this[kNative].getStatusCode() < kLinked)
      throw $ERR_VM_MODULE_STATUS("must be linked");
    this[kNative].setExport(name, value);
  }
}
var constants = {
  __proto__: null,
  USE_MAIN_CONTEXT_DEFAULT_LOADER,
  DONT_CONTEXTIFY
};
function isModule(object) {
  return typeof object === "object" && object !== null && ObjectPrototypeHasOwnProperty.call(object, kNative);
}
function importModuleDynamicallyWrap(importModuleDynamically) {
  return async (specifier, referrer, attributes, phase) => {
    let m = await importModuleDynamically.call(this, specifier, referrer, attributes, phase ?? "evaluation");
    if (isModuleNamespaceObject(m))
      return m;
    if (!isModule(m))
      throw $ERR_VM_MODULE_NOT_MODULE();
    if (m.status === "errored")
      throw m.error;
    return m.namespace;
  };
}
function getConstructorOf(obj) {
  while (obj) {
    let descriptor = ObjectGetOwnPropertyDescriptor(obj, "constructor");
    if (descriptor !== void 0) {
      let value = descriptor.value;
      if (typeof value === "function" && value.name !== "")
        return value;
    }
    obj = ObjectGetPrototypeOf(obj);
  }
}
var in_default = {
  createContext,
  runInContext,
  runInNewContext,
  runInThisContext,
  isContext,
  compileFunction,
  measureMemory,
  Script,
  Module,
  SourceTextModule,
  SyntheticModule,
  createScript,
  constants: ObjectFreeze(constants)
};
module.exports = in_default;
