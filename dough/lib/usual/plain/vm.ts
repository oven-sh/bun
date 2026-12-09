"use dough";
// After engine/host/js/vm-natives.js and bun/node-vm.js
import { exports as errors } from "./host-errors.ts";
import { functionWith, runWithin, scriptFrom } from "./interpreter.ts";
import { newRealm } from "./vm-realms.ts";

const { ERR_INVALID_ARG_TYPE: badType, ERR_INVALID_ARG_VALUE: badValue } = errors;
const isObject = it => (typeof it === "object" && it !== null) || typeof it === "function";
const DONT_CONTEXTIFY = Symbol("vm_dont_contextify"), realms = new WeakMap();

export const constants = Object.freeze({ __proto__: null, USE_MAIN_CONTEXT_DEFAULT_LOADER: Symbol("vm_use_main_context_default_loader"), DONT_CONTEXTIFY });

function option(options, name, type, otherwise = undefined, shown = name) {
  const it = options[name];
  if (it !== undefined && typeof it !== type) throw badType("options." + shown, "of type " + type, it);
  return it ?? otherwise;
}

function expectBasics(options) {
  if (options === undefined) return;
  if (typeof options !== "object" || options === null) throw badType("options", "of type object", options);
  option(options, "filename", "string");
  for (const name of ["lineOffset", "columnOffset"]) {
    const it = option(options, name, "number", 0);
    if (it !== (it | 0)) throw errors.ERR_OUT_OF_RANGE("options." + name, Number.isSafeInteger(it) ? ">= -2147483648 and <= 2147483647" : "an integer", it);
  }
  $$check(options.cachedData === undefined && !options.produceCachedData);
}

function timeoutIn(options) {
  const it = option(options, "timeout", "number");
  if (it !== undefined && !(Number.isInteger(it) && it >= 1)) throw errors.ERR_OUT_OF_RANGE("options.timeout", Number.isInteger(it) ? `>= 1 && <= ${2 ** 63}` : "an integer", it);
  return it ?? 0;
}

function realmFor(sandbox, options, codeGeneration) {
  let takesTexts = true;
  if (isObject(options)) {
    option(options, "name", "string");
    option(options, "origin", "string");
    $$check(options.microtaskMode === undefined);
    const allowed = options[codeGeneration];
    if (allowed !== undefined && !isObject(allowed)) throw badType("options." + codeGeneration, "of type object", allowed);
    if (allowed !== undefined) (takesTexts = option(allowed, "strings", "boolean", true, codeGeneration + ".strings")), option(allowed, "wasm", "boolean", true, codeGeneration + ".wasm");
  }
  $$check(sandbox !== DONT_CONTEXTIFY);
  let made;
  return () => (made ??= newRealm(sandbox, takesTexts));
}

function expectContext(it) {
  if (!isContext(it)) throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", 'The "contextifiedObject" argument must be an vm.Context');
}

export function createContext(given = {}, options) {
  if (!isObject(given) && given !== DONT_CONTEXTIFY) throw badType("context", "of type object", given);
  if (options !== undefined && (typeof options !== "object" || options === null)) throw badType("options", "of type object", options);
  const make = realmFor(given, options, "codeGeneration");
  if (!realms.has(given)) realms.set(given, make);
  return given;
}

export function runInContext(code, context, options) {
  expectContext(context);
  options = typeof options === "string" ? { filename: options } : { ...options };
  return new Script(code, options).runInContext(context, options);
}

export function runInNewContext(code, context, options) {
  if (context !== undefined && (typeof context !== "object" || context === null) && context !== DONT_CONTEXTIFY) expectContext(context);
  options = typeof options === "string" ? { filename: options } : { ...options };
  if (options.contextCodeGeneration !== undefined && !isObject(options.contextCodeGeneration)) throw badType("options.contextCodeGeneration", "of type object", options.contextCodeGeneration);
  context = createContext(context, { codeGeneration: options.contextCodeGeneration, microtaskMode: options.microtaskMode });
  return new Script(code, options).runInNewContext(context, options);
}

export function runInThisContext(code, options) {
  if (typeof options === "string") options = { filename: options };
  return new Script(code, options).runInThisContext(options);
}

export function isContext(object) {
  if (!isObject(object)) throw badType("object", "of type object", object);
  return realms.has(object);
}

export function compileFunction(code, params = [], options) {
  if (typeof code !== "string") throw badType("code", "of type string", code);
  if (!Array.isArray(params)) throw badType("params", "an instance of Array", params);
  if (params.some(it => typeof it !== "string")) throw badType("params", "of type Array<string>", params);
  expectBasics(options);
  const { parsingContext, contextExtensions = [] } = options ?? {};
  if (parsingContext !== undefined && !realms.has(parsingContext)) throw badType("options.parsingContext", "an instance of Context", parsingContext);
  if (!Array.isArray(contextExtensions)) throw badType("options.contextExtensions", "an instance of Array", contextExtensions);
  for (const it of contextExtensions) if (!isObject(it)) throw badType("options.contextExtensions[0]", "of type object", it);
  return functionWith(params, code, contextExtensions, realms.get(parsingContext)?.() ?? null);
}

export class Script {
  #code;
  #run;

  constructor(code, options = undefined) {
    this.#code = code === undefined ? "" : `${code}`;
    if (typeof options !== "string") expectBasics(options);
    if (typeof options === "object") timeoutIn(options);
    this.#run = scriptFrom(this.#code);
  }

  #runIn(realm, options) {
    expectBasics(options);
    const ms = options === undefined ? 0 : (option(options, "displayErrors", "boolean"), option(options, "breakOnSigint", "boolean"), timeoutIn(options));
    return ms === 0 ? this.#run(realm) : runWithin(ms, () => this.#run(realm), () => $$coded("Error", "ERR_SCRIPT_EXECUTION_TIMEOUT", `Script execution timed out after ${ms}ms`));
  }

  static #expect(it) {
    if (!isObject(it) || !(#run in it)) throw badValue("this", it, "must be a Script");
    return it;
  }

  createCachedData(unused) {
    $$lacking();
  }

  runInContext(context, options) {
    Script.#expect(this);
    if (!isObject(context)) throw badType("context", "of type object", context);
    expectContext(context);
    return this.#runIn(realms.get(context)(), options);
  }

  runInNewContext(context, options) {
    if (!isObject(this) || !(#run in this)) throw new TypeError("this.runInContext is not a function");
    if (context !== undefined && !isObject(context) && context !== DONT_CONTEXTIFY) throw new TypeError("Context must be an object");
    return this.#runIn(realmFor(context ?? {}, options, "contextCodeGeneration")(), options);
  }

  runInThisContext(options, unused) {
    return Script.#expect(this).#runIn(null, options);
  }

  get sourceMapURL() {
    const code = Script.#expect(this).#code;
    if (!code.includes("sourceMappingURL=")) return undefined;
    const [, found] = /^[^'"`]*\/\/[#@][ \t]sourceMappingURL=([^\s'"]+)\s*$/.exec(code) ?? [];
    return found ?? $$lacking();
  }

  get cachedData() {
    return undefined;
  }

  get cachedDataProduced() {
    return false;
  }

  get cachedDataRejected() {
    return undefined;
  }
}

Object.defineProperty(Script.prototype, Symbol.toStringTag, { value: "Script", configurable: true });

export function createScript(code, options) {
  return new Script(code, options);
}
