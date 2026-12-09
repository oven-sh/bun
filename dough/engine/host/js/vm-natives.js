"use strict";
// What node:vm finds in native code in Bun
const errors = require("internal/errors");
const { isAnyArrayBuffer, isModuleNamespaceObject, isPromise, isProxy } = require("internal/types");
const { ERR_INVALID_ARG_TYPE: badType, ERR_INVALID_ARG_VALUE: badValue } = errors;
const coded = (code, Base = Error) => errors.maker(code, Base, message => message);
const [linkFailure, badStatus] = [coded("ERR_VM_MODULE_LINK_FAILURE"), coded("ERR_VM_MODULE_STATUS")];
const DONT_CONTEXTIFY = Symbol("vm_dont_contextify");
const USE_MAIN_CONTEXT_DEFAULT_LOADER = Symbol("vm_use_main_context_default_loader");
const ANONYMOUS = "evalmachine.<anonymous>";
const isObject = v => (typeof v === "object" && v !== null) || typeof v === "function";
const isArray = v => Array.isArray(v) && !isProxy(v);
const NEITHER = "Argument 3 ('sourceText or syntheticExportNames') to Module.Module must be an instance of string or array";
const isImporter = v => typeof v === "function" || v === USE_MAIN_CONTEXT_DEFAULT_LOADER;
let isStrict;
const expectPermission = binding.expectLenience;

binding.whenAskedFor(() => {
  isStrict = binding.strictness() === 2;
  binding.expectWatches();
});

// -- options --

function option(options, name, type, otherwise = undefined, shown = name) {
  const v = name in options ? options[name] : undefined;
  if (v !== undefined && typeof v !== type) throw badType("options." + shown, "of type " + type, v);
  return v ?? otherwise;
}

function offset(options, name) {
  const v = option(options, name, "number", 0);
  if (v !== (v | 0)) throw errors.ERR_OUT_OF_RANGE("options." + name, Number.isSafeInteger(v) ? ">= -2147483648 and <= 2147483647" : "an integer", v);
  return v + 0;
}

function basics(options) {
  if (options === undefined) return { filename: "", isNamed: false, lines: 0, columns: 0 };
  errors.expectObject(options, "options");
  const isThere = "filename" in options;
  const filename = option(options, "filename", "string");
  return {
    filename: filename ?? (isThere ? "" : ANONYMOUS),
    isNamed: filename !== undefined,
    lines: offset(options, "lineOffset"),
    columns: offset(options, "columnOffset"),
  };
}

function timeoutIn(options) {
  const v = option(options, "timeout", "number");
  return v === undefined ? 0 : errors.expectInteger(v, "options.timeout", 1, 2 ** 63);
}

function cachedDataIn(v) {
  if (v === undefined || isAnyArrayBuffer(v) || (ArrayBuffer.isView(v) && !v.buffer.detached)) return v;
  throw badType("options.cachedData", "an instance of Buffer, TypedArray, or DataView", v);
}

/** There is nothing to be gained from code that has been kept, so it only tells what it is for. */
const TOO_LONG = 2 ** 27;

/** As far as the quotes tell */
function canBeCached(code) {
  if (code.length < TOO_LONG) return true;
  for (const quote of "'\"`")
    for (let from = code.indexOf(quote), to; from >= 0 && (to = code.indexOf(quote, from + 1)) >= 0; from = to) if (to - from > TOO_LONG) return false;
  return true;
}

function expectCached(kind, code) {
  if (!canBeCached(code)) throw kind === "module" ? new SyntaxError("Failed to create cached data") : new Error("createCachedData failed");
  return cachedDataFor(kind, code);
}

const { wyhash } = binding.hash;
const cachedDataFor = (kind, code) => Buffer.from(BigUint64Array.of(BigInt(code.length), wyhash(kind), wyhash(code)).buffer);

function isRejected(data, kind, code) {
  const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
  return !cachedDataFor(kind, code).equals(bytes);
}

const clamped = (offset, code) => Math.min(Math.max(offset, 0), Math.max(2147483646 - code.length, 0));

function refuseImport() {
  throw coded("ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING", TypeError)("A dynamic import callback was not specified.");
}

function importer(given, filename, owner) {
  if (given === undefined) return refuseImport;
  if (given === USE_MAIN_CONTEXT_DEFAULT_LOADER) {
    return (specifier, options) => binding.importFrom(require("internal/paths").resolve(filename || "."), specifier, options);
  }
  return (specifier, options) => {
    const result = given(specifier, owner(), { __proto__: null, ...options?.with }, "evaluation");
    if (result == null) throw coded("ERR_VM_MODULE_NOT_MODULE")("Provided module is not an instance of Module");
    return isPromise(result) || !isObject(result) ? result : Promise.resolve().then(() => result.namespace ?? result);
  };
}

// -- contexts --

const contexts = new WeakMap();
const withoutSandbox = new WeakSet();

function contextOptions(options, codeGeneration) {
  const found = { strings: true, wasm: true, hasQueue: false, importer: undefined };
  if (!isObject(options)) return found;
  option(options, "name", "string");
  option(options, "origin", "string");
  const { importModuleDynamically, microtaskMode } = options;
  if (isImporter(importModuleDynamically)) found.importer = importModuleDynamically;
  if (microtaskMode !== undefined && microtaskMode !== "afterEvaluate")
    throw errors.withCode("ERR_INVALID_ARG_VALUE", "The property 'options.microtaskMode' must be one of: `afterEvaluate`, `undefined`");
  found.hasQueue = microtaskMode !== undefined;
  const allowed = options[codeGeneration];
  if (allowed === undefined) return found;
  if (!isObject(allowed)) throw badType("options." + codeGeneration, "of type object", allowed);
  found.strings = option(allowed, "strings", "boolean", true, codeGeneration + ".strings");
  found.wasm = option(allowed, "wasm", "boolean", true, codeGeneration + ".wasm");
  return found;
}

function newContext(sandbox, { strings, wasm, hasQueue, importer: given }) {
  const owner = () => sandbox ?? binding.globalOf(context);
  const gc = binding.kept("exposesGc") || binding.execArgv.some(flag => /^--expose[-_]gc$/.test(flag)) ? binding.gc : undefined;
  const context = binding.newContext(sandbox, strings, wasm, hasQueue, importer(given, "", owner), gc);
  if (sandbox !== undefined) return context;
  contexts.set(owner(), context);
  withoutSandbox.add(context);
  return context;
}

const sandboxIn = (v, complain) => (v === undefined ? {} : isObject(v) ? v : v === DONT_CONTEXTIFY ? undefined : complain());

function createContext() {
  const [given, options] = arguments;
  const sandbox = sandboxIn(given, () => {
    throw badType("context", "of type object", given);
  });
  if (options !== undefined) errors.expectObject(options, "options");
  const wanted = contextOptions(options, "codeGeneration");
  if (contexts.has(sandbox)) return sandbox;
  const context = newContext(sandbox, wanted);
  if (sandbox === undefined) return binding.globalOf(context);
  contexts.set(sandbox, context);
  return sandbox;
}

function contextOf(v) {
  if (!isObject(v)) throw badType("context", "of type object", v);
  const context = contexts.get(v);
  if (context === undefined) throw coded("ERR_INVALID_ARG_TYPE", TypeError)('The "contextifiedObject" argument must be an vm.Context');
  return context;
}

const cutShort = timeout =>
  timeout > 0
    ? coded("ERR_SCRIPT_EXECUTION_TIMEOUT")(`Script execution timed out after ${timeout}ms`)
    : coded("ERR_SCRIPT_EXECUTION_INTERRUPTED")("Script execution was interrupted by `SIGINT`");

// -- scripts --

/** The last comment that has it counts. */
function sourceMapOf({ handle }) {
  return binding.directivesOf(handle).reduce((found, text) => {
    const match = /^[#@][ \t]sourceMappingURL=[ \t]*([^\s'"]*)[ \t]*(.*)$/.exec(text);
    return match === null ? found : match[2] === "" ? match[1] : undefined;
  }, undefined);
}

let stateOf;

class Script {
  #state;

  static {
    stateOf = self => {
      if (!isObject(self) || !(#state in self)) throw badValue("this", self, "must be a Script");
      return self.#state;
    };
  }

  constructor(code, options = undefined) {
    expectPermission();
    code = code === undefined ? "" : `${code}`;
    const { filename, isNamed, lines, columns } =
      typeof options === "string" ? { ...basics(), filename: options, isNamed: true } : basics(options);
    let produces = false;
    let cachedData, given;
    if (typeof options === "object") {
      option(options, "contextName", "string");
      option(options, "contextOrigin", "string");
      timeoutIn(options);
      produces = option(options, "produceCachedData", "boolean", false);
      cachedData = cachedDataIn(options.cachedData);
      given = options.importModuleDynamically;
      if (given !== undefined && !isImporter(given)) throw badType("options.importModuleDynamically", "of type function", given);
    }
    const [before, shown] = [clamped(lines, code), isNamed ? filename : ANONYMOUS];
    const imports = importer(given, filename, () => this);
    this.#state = {
      handle: binding.newScript(code, filename || "file:///", before, clamped(columns, code), imports, shown, Math.min(lines, before), imports === refuseImport),
      code,
      produces,
      hasProduced: produces && cachedData === undefined && canBeCached(code),
      isRejected: cachedData === undefined ? undefined : isRejected(cachedData, "script", code),
      cachedData: undefined,
    };
  }
}

errors.withoutNew(Script, "Class constructor @ cannot be invoked without 'new'", "");

function run({ handle }, context, options) {
  if (options === undefined) return binding.runScript(handle, context, true);
  basics(options);
  const displayErrors = option(options, "displayErrors", "boolean", true);
  const timeout = timeoutIn(options);
  const breakOnSigint = option(options, "breakOnSigint", "boolean", false);
  if (timeout === 0 && !breakOnSigint) return binding.runScript(handle, context, displayErrors);
  return binding.watched(timeout, breakOnSigint, () => binding.runScript(handle, context, displayErrors), cutShort);
}

const ofScripts = Object.getOwnPropertyDescriptors({
  createCachedData(_) {
    return expectCached("script", stateOf(this).code);
  },
  runInContext(contextifiedObject, options) {
    return run(stateOf(this), contextOf(contextifiedObject), options);
  },
  runInNewContext(contextObject, options) {
    let state;
    try {
      state = stateOf(this);
    } catch {
      throw new TypeError("this.runInContext is not a function");
    }
    const sandbox = sandboxIn(contextObject, () => {
      throw new TypeError("Context must be an object");
    });
    const wanted = contextOptions(options, "contextCodeGeneration");
    const known = contexts.get(sandbox);
    return run(state, withoutSandbox.has(known) ? known : newContext(sandbox, wanted), options);
  },
  runInThisContext(options, _) {
    return run(stateOf(this), undefined, options);
  },
  get sourceMapURL() {
    return sourceMapOf(stateOf(this));
  },
  get cachedData() {
    const state = stateOf(this);
    if (!state.produces || !canBeCached(state.code)) return;
    state.hasProduced = true;
    return (state.cachedData ??= cachedDataFor("script", state.code));
  },
  get cachedDataProduced() {
    return stateOf(this).hasProduced;
  },
  get cachedDataRejected() {
    return stateOf(this).isRejected;
  },
});
for (const d of Object.values(ofScripts)) if ("value" in Object.setPrototypeOf(d, null)) d.writable = false;
Object.defineProperties(Script.prototype, { ...ofScripts, [Symbol.toStringTag]: { __proto__: null, value: "Script", configurable: true } });

function compileFunction() {
  expectPermission();
  const [code, params = [], options] = arguments;
  errors.expectString(code, "code");
  if (!isArray(params)) throw badType("params", "an instance of Array", params);
  const names = [];
  for (let i = 0; i < params.length; i++) {
    if (typeof params[i] !== "string") throw badType("params", "of type Array<string>", params);
    names.push(params[i]);
  }
  const { lines, columns, isNamed, filename } = basics(options);
  const name = isNamed ? filename : "";
  const produces = option(options ?? { __proto__: null }, "produceCachedData", "boolean", false);
  const cachedData = cachedDataIn(options?.cachedData);
  const parsingContext = options?.parsingContext;
  const context = contexts.get(parsingContext);
  if (parsingContext !== undefined && context === undefined) throw badType("options.parsingContext", "an instance of Context", parsingContext);
  const { contextExtensions = [], importModuleDynamically: given } = options ?? { __proto__: null };
  if (!isArray(contextExtensions)) throw badType("options.contextExtensions", "an instance of Array", contextExtensions);
  const extensions = Array.from(contextExtensions);
  for (const each of extensions) if (!isObject(each)) throw badType("options.contextExtensions[0]", "of type object", each);
  const imports = importer(isImporter(given) ? given : undefined, name, () => f);
  const source = [code, name || "file:///", clamped(lines, code), clamped(columns, code), imports];
  const isCommon = imports === refuseImport && context === undefined && extensions.length === 0;
  const f = binding.compileFunction(...source, context, names, extensions, name, Math.min(lines, clamped(lines, code)), isCommon);
  const kind = `function ${extensions.length > 0} ${names}\n`;
  if (cachedData !== undefined) f.cachedDataRejected = isRejected(cachedData, kind, code);
  else if (produces && !canBeCached(code)) f.cachedDataProduced = false;
  else if (produces) Object.assign(f, { cachedData: cachedDataFor(kind, code), cachedDataProduced: true });
  return f;
}

// -- modules --

const STATUSES = ["unlinked", "linking", "linked", "evaluating", "evaluated", "errored"];
const HOST_DEFINED = 5;
const [UNLINKED, , LINKED, EVALUATING, EVALUATED, ERRORED] = STATUSES.keys();

class Module {
  #identifier;
  #context;
  #wrapper;
  #status = UNLINKED;
  #handle;
  #failure;
  #result;
  #dependencies = new Map();
  /** Undefined if it is synthetic */
  #code;
  #make;
  #requests;
  #types = [];
  #isLinkCalled = false;
  #prepareMeta;
  #meta = { __proto__: null };
  #cachedData;
  #steps;

  constructor(identifier, context, what, ...more) {
    this.#identifier = identifier;
    this.#context = contexts.get(context);
    if (typeof what === "string") this.#ofText(what, ...more);
    else if (!isArray(what)) throw errors.withCode("ERR_INVALID_ARG_TYPE", NEITHER);
    else [this.#steps, this.#wrapper, this.#handle] = [...more, binding.newSyntheticModule(identifier, what, () => {})];
  }

  #ofText(code, lines, columns, cachedData, initializeImportMeta, wrapper, given) {
    expectPermission();
    for (const [i, name, v] of [[3, "lineOffset", lines], [4, "columnOffset", columns]]) {
      if (v < 0) throw errors.withCode("ERR_INVALID_ARG_TYPE", `Argument ${i + 1} ('${name}') to Module.Module must be an instance of number`);
    }
    [this.#code, this.#prepareMeta, this.#wrapper] = [code, initializeImportMeta, wrapper];
    const source = [code, this.#identifier, clamped(lines, code), clamped(columns, code), importer(given, "", () => wrapper)];
    this.#make = () => (this.#handle = binding.newModule(...source, this.#context, this.#meta));
    if (cachedDataIn(cachedData) === undefined) return;
    this.#make();
    if (isRejected(cachedData, "module", code)) throw coded("ERR_VM_MODULE_CACHED_DATA_REJECTED")("cachedData buffer was rejected");
  }

  #graph() {
    const all = new Set([this]);
    for (const m of all) for (const other of m.#dependencies.values()) all.add(other);
    return all;
  }

  #fail(reason) {
    this.#status = ERRORED;
    this.#failure = { reason };
  }

  #catchUp() {
    if (this.#status !== EVALUATING || this.#code === undefined) return;
    const [status, reason] = binding.stateOfModule(this.#handle);
    if (status === "errored") this.#fail(reason);
    else if (status === "evaluated") this.#status = EVALUATED;
  }

  get identifier() {
    return this.#identifier;
  }

  getStatusCode() {
    this.#catchUp();
    return this.#status;
  }

  getStatus() {
    return STATUSES[this.getStatusCode()];
  }

  getNamespace() {
    if (/^(un)?link(ed|ing)$/.test(binding.stateOfModule(this.#handle)[0]) && this.#status < LINKED)
      throw badStatus("Module status must not be unlinked or linking");
    return binding.namespaceOf(this.#handle);
  }

  getError() {
    this.#catchUp();
    return this.#failure?.reason;
  }

  createModuleRecord() {
    if (this.#requests !== undefined) return this.#requests;
    const distinct = new Map();
    for (const [specifier, given, isImport] of binding.requestsOf(this.#handle ?? this.#make())) {
      const { type } = given;
      const key = JSON.stringify([specifier, type]);
      if (distinct.has(key)) continue;
      const isKnown = type === "json" || type === "webassembly";
      const first = type === undefined ? {} : isKnown ? { type } : { type: HOST_DEFINED, hostDefinedImportType: type };
      distinct.set(key, { specifier, attributes: isImport ? { ...first, ...given } : first });
      this.#types.push(type ?? "");
    }
    return (this.#requests = [...distinct.values()]);
  }

  getModuleRequests() {
    if (this.#code === undefined) return [];
    const spelled = ({ type, ...others }) => (type === undefined ? others : { type: type === HOST_DEFINED ? "unknown" : type, ...others });
    return this.createModuleRecord().map(({ specifier, attributes }) => [specifier, spelled(attributes)]);
  }

  link(specifiers, natives) {
    for (const [i, name, v] of [[1, "specifiers", specifiers], [2, "moduleNatives", natives]]) {
      if (!isArray(v)) throw new TypeError(`Argument ${i} ('${name}') to Module.Module must be an instance of Array`);
    }
    if (specifiers.length !== natives.length) throw badValue("moduleNatives", natives, 'must have the same length as "specifiers"');
    if (this.#status !== UNLINKED) throw badStatus("Module must be unlinked before linking");
    for (let i = 0; i < specifiers.length && binding.stateOfModule(this.#handle)[0] === "unlinked"; i++) {
      if (typeof specifiers[i] !== "string") throw badType("specifiers", "of type Array<string>", specifiers[i]);
      if (!isObject(natives[i]) || !(#handle in natives[i])) throw errors.ERR_INVALID_THIS("Module");
      const type = this.#types[i] ?? "";
      binding.supplyModule(this.#handle, specifiers[i], type, natives[i].#handle);
      this.#dependencies.set(specifiers[i] + "\0" + type, natives[i]);
    }
    this.#isLinkCalled = true;
  }

  instantiate() {
    if (this.#code === undefined) {
      if (this.#status >= LINKED) throw badStatus("Cannot reinstantiate a SyntheticModule");
      return void (this.#status = LINKED);
    }
    if (!this.#isLinkCalled) throw linkFailure("module is not linked");
    const graph = this.#graph();
    for (const m of graph) {
      const missing = m.#requests?.find((r, i) => !m.#dependencies.has(r.specifier + "\0" + m.#types[i]));
      if (missing !== undefined) throw linkFailure(`request for '${missing.specifier}' is not in cache`);
    }
    try {
      binding.instantiate(this.#handle, this.#context);
    } catch (e) {
      const failed = new Set(graph.values().filter(m => m.#code !== undefined && binding.stateOfModule(m.#handle)[0] === "unlinked"));
      for (const one of failed) for (const m of graph) if (m.#dependencies.values().some(other => other === one)) failed.add(m);
      for (const m of failed) binding.renewModule(m.#handle, m.#context);
      throw e;
    }
    for (const m of graph) if (m.#status === UNLINKED) m.#status = LINKED;
  }

  #run(timeout, breakOnSigint) {
    this.#status = EVALUATING;
    if (this.#code === undefined) {
      Reflect.apply(this.#steps, this.#wrapper, []);
      return binding.drainJobsOf(this.#context);
    }
    for (const m of this.#dependencies.values()) if (m.#status === LINKED) m.evaluate(timeout, breakOnSigint);
    if (this.#code.includes("meta")) this.#prepareMeta?.(this.#meta, this.#wrapper);
    return binding.evaluateModule(this.#handle, this.#context);
  }

  evaluate(timeout, breakOnSigint) {
    if (isStrict && (timeout > 0 || breakOnSigint)) {
      const why = "cannot be used with --disallow-code-generation-from-strings=strict";
      throw timeout > 0 ? badValue("options.timeout", timeout, why) : badValue("options.breakOnSigint", true, why);
    }
    this.#catchUp();
    if (this.#status < LINKED || this.#status === EVALUATING)
      throw badStatus("Module must be linked, evaluated or errored before evaluating");
    if (this.#status === EVALUATED) {
      binding.watched(timeout, breakOnSigint, () => binding.drainJobsOf(this.#context), cutShort);
      return this.#result;
    }
    if (this.#status === ERRORED) throw this.#failure.reason;
    const complain = timeout => {
      const reason = cutShort(timeout);
      binding.blameModule(this.#handle, reason);
      this.#fail(reason);
      return reason;
    };
    try {
      this.#result = binding.watched(timeout, breakOnSigint, () => this.#run(timeout, breakOnSigint), complain);
    } catch (e) {
      this.#fail(e);
      throw e;
    }
    if (this.#code === undefined) this.#status = EVALUATED;
    this.#catchUp();
    if (this.#status !== ERRORED) return this.#result;
    binding.markAsHandled(this.#result);
    throw this.#failure.reason;
  }

  createCachedData() {
    return (this.#cachedData ??= expectCached("module", this.#code));
  }

  setExport(name, value) {
    if (!binding.setExport(this.#handle, name, value)) throw new ReferenceError(`Export '${name}' is not defined in module`);
  }

  hasTopLevelAwait() {
    return binding.stateOfModule(this.#handle)[2];
  }

  hasAsyncGraph() {
    return this.#graph().values().some(m => m.hasTopLevelAwait());
  }
}

module.exports = {
  Script,
  Module,
  createContext,
  isContext() {
    if (!isObject(arguments[0])) throw badType("object", "of type object", arguments[0]);
    return contexts.has(arguments[0]);
  },
  compileFunction,
  isModuleNamespaceObject,
  kLinked: LINKED,
  kEvaluated: EVALUATED,
  kErrored: ERRORED,
  DONT_CONTEXTIFY,
  USE_MAIN_CONTEXT_DEFAULT_LOADER,
};
