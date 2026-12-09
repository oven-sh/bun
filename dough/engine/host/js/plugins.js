"use strict";
// `Bun.plugin`
const [STATEMENT, IMPORT_RESOLVE, REQUIRE, REQUIRE_RESOLVE] = [0, 2, 3, 4];
const [PENDING, FULFILLED] = [0, 1];
const LOADERS = "js jsx ts tsx json jsonc json5 toml yaml md xml c text css".split(" ");
const NO_CONTENTS = "file wasm napi base64 dataurl sh sqlite sqlite_embedded html".split(" ");
const { exec } = RegExp.prototype;
const { then } = Promise.prototype;
const { isPromise, isRegExp, isAnyArrayBuffer } = require("internal/types");

/** By namespace, which is "" for files */
const resolvers = new Map();
const loaders = new Map();
const modules = new Map();
let isResolving = false;

const isObject = v => Object(v) === v;
const namespaceOf = key => key.slice(0, Math.max(key.indexOf(":"), 0));
const pathOf = key => key.slice(key.indexOf(":") > 0 ? key.indexOf(":") + 1 : 0);
const hasExtensionOrNamespace = key => /\.[a-zA-Z\u0080-￿][^.]*$/s.test(key) || (!key.startsWith("/") && key.includes(":"));
const matching = (hooks, namespace, path) => (hooks.get(namespace) ?? []).filter(h => exec.call(h.filter, path)).map(h => h.callback);

function expectForeseen() {
  if (binding.foreseesPlugins()) return;
  const message =
    "Cannot use Bun.plugin: no file that was compiled names it, so the program's imports were linked as if no plugin could answer for them. " +
    'Write Bun.plugin(...) or import { plugin } from "bun" in a file that the build compiles.';
  throw binding.coded(new Error(message), "ERR_CODE_NOT_COMPILED");
}

function adder(hooks, name) {
  return {
    [name](options, callback = undefined) {
      expectForeseen();
      if (arguments.length < 2) throw new Error(`${name}() requires at least 2 arguments`);
      if (options == null) throw new TypeError(`${options} is not an object`);
      const { filter } = options;
      if (!isRegExp(filter)) throw new Error(`${name}() expects first argument to be an object with a filter RegExp`);
      let { namespace } = options;
      if (typeof namespace !== "string") namespace = "file";
      if (!/^[\w@/-]+$/.test(namespace)) throw new Error("namespace can only contain letters, numbers, dashes, or underscores");
      if (typeof callback !== "function") throw new Error(`${name}() expects second argument to be a function`);
      if (namespace === "file") namespace = "";
      if (!hooks.has(namespace)) hooks.set(namespace, []);
      hooks.get(namespace).push({ filter: new RegExp(filter.source, filter.flags.replace(/[gy]/g, "")), callback });
      return this;
    },
  }[name];
}

const methods = {
  onLoad: adder(loaders, "onLoad"),
  onResolve: adder(resolvers, "onResolve"),
  module(name, callback = undefined) {
    expectForeseen();
    if (arguments.length < 2) throw new Error("module() needs 2 arguments: a module ID and a function to call");
    if (typeof name !== "string") throw new Error("module() expects first argument to be a string for the module ID");
    if (typeof callback !== "function") throw new Error("module() expects second argument to be a function");
    if (name === "") throw new Error("virtual module cannot be blank");
    if (require("module").isBuiltin(name)) throw new Error(`module() cannot be used to override builtin module "${name}"`);
    if (name.startsWith(".")) throw new Error('virtual module cannot start with "."');
    if (name.includes("\0")) throw new Error("virtual module cannot contain a null byte");
    modules.set(name, callback);
    binding.forgetImportersToo(name);
    return this;
  },
};

// -- resolving --


function hasOnLoad(key) {
  return hasExtensionOrNamespace(key) && matching(loaders, namespaceOf(key) === "file" ? "" : namespaceOf(key), pathOf(key)).length > 0;
}

function askResolvers(namespace, path, about) {
  for (const callback of matching(resolvers, namespace, path)) {
    let result = callback({ path, ...about });
    if (isPromise(result)) {
      const [state, value] = binding.promiseDetails(result);
      if (state === PENDING)
        throw new TypeError("An onResolve() callback of a runtime plugin must answer synchronously: its promise was still pending");
      if (state !== FULFILLED) throw (then.call(result, undefined, () => {}), value);
      result = value;
    }
    if (result == null) continue;
    if (!isObject(result)) throw new TypeError("An onResolve() callback must return an object, or undefined to pass the import on");
    return result;
  }
}

function withoutNull(name, text, value) {
  if (!text.includes("\0")) return text;
  const message = `The property '${name}' must be a string without null bytes. Received ${require("internal/bun/util/inspect").inspect(value)}`;
  throw binding.coded(new TypeError(message), "ERR_INVALID_ARG_VALUE");
}

function keyIn(answer) {
  const { path } = answer;
  if (path == null) return;
  if (typeof path !== "string") throw new Error('Expected "path" to be a string in onResolve plugin');
  if (path === "") throw new Error('Expected "path" to be a non-empty string in onResolve plugin');
  const { namespace = "file" } = answer;
  if (typeof namespace !== "string") throw new Error('Expected "namespace" to be a string');
  if (namespace !== "" && namespace !== "file") return withoutNull("path", `${withoutNull("namespace", namespace, namespace)}:${path}`, path);
  try {
    if (path.startsWith("file://")) return require("internal/whatwg-url").fileURLToPath(path);
  } catch {}
  return withoutNull("path", path, path);
}

function runOnResolve(name, from, isFile, asker) {
  if (resolvers.size === 0) return;
  const namespace = namespaceOf(name) === "file" ? "" : namespaceOf(name);
  const asksNamespace = namespace !== "" && resolvers.size > +resolvers.has("");
  const asksFiles =
    resolvers.has("") &&
    name !== "" &&
    ((namespace === "" && hasExtensionOrNamespace(name)) || !(isResolving || binding.keyOfBuiltin(name) !== undefined)) &&
    !(namespace.length > 1 && hasOnLoad(name));
  if (!asksNamespace && !asksFiles) return;
  const importer = from.split("?")[0];
  const isLoaded = key => binding.isModuleKnown(key) || binding.required(key) !== undefined;
  const isKey = importer.startsWith("/") && namespaceOf(importer.slice(1)) !== "" && (isLoaded(from.slice(1)) || isLoaded(importer.slice(1)));
  const key = isKey ? importer.slice(1) : importer;
  const theirs = (!key.startsWith("/") && namespaceOf(key)) || "file";
  const directory = theirs !== "file" ? "" : isFile && importer.includes("/") ? require("internal/paths").dirname(importer) : importer;
  const kind =
    asker === REQUIRE ? "require-call" : asker === REQUIRE_RESOLVE ? "require-resolve" : asker === STATEMENT ? "import-statement" : "dynamic-import";
  const about = { importer, namespace: theirs, resolveDir: directory || undefined, kind };
  const was = isResolving;
  isResolving = true;
  try {
    let answer = asksNamespace ? askResolvers(namespace, pathOf(name), about) : undefined;
    if (answer === undefined && asksFiles) answer = askResolvers("", namespace === "" ? pathOf(name) : name, about);
    return answer && keyIn(answer);
  } finally {
    isResolving = was;
  }
}

/** What is not a string is to be thrown. */
function resolve(name, from, isFile, asker, sameIsNoAnswer = false) {
  const answer = runOnResolve(name, from, isFile, asker);
  if (answer === undefined || (sameIsNoAnswer && answer === name)) return;
  const virtual = binding.virtualKey(answer, from);
  if (virtual !== undefined) return virtual;
  const isBare = !/^(\.\.?(\/|$)|\/)/.test(answer) && hasExtensionOrNamespace(answer) && namespaceOf(answer) === "";
  if (isBare && answer !== name) runOnResolve(answer, from, isFile, asker);
  const found = binding.resolvePlainly(answer, from, isFile, asker);
  if (typeof found === "string") return found;
  const stands = (asker === IMPORT_RESOLVE || asker === REQUIRE_RESOLVE) && answer.startsWith("/");
  return stands || hasOnLoad(answer) ? answer : found;
}

function resolveForMeta(name, from) {
  if (isResolving || !resolvers.has("")) return;
  const plain = s => (s.startsWith("file://") ? require("internal/whatwg-url").fileURLToPath(s) : s);
  const found = resolve(plain(name), plain(from), true, IMPORT_RESOLVE, true);
  if (isObject(found)) throw found;
  return found;
}

// -- loading --

function textOf(contents) {
  if (typeof contents === "string") return contents;
  if (ArrayBuffer.isView(contents)) return Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength).toString();
  if (isAnyArrayBuffer(contents)) return Buffer.from(contents).toString();
  throw new Error('Expected "contents" to be a string, an ArrayBufferView or an ArrayBuffer');
}

function understood(result, type) {
  if (!isObject(result)) throw new Error("Expected module mock to return an object");
  const given = result.loader;
  const loader = given == null ? undefined : `${given}`;
  if (loader === "object") {
    const { exports } = result;
    if (!isObject(exports)) throw new TypeError('"object" loader must return an "exports" object');
    return { __proto__: null, exports };
  }
  if (loader === undefined ? NO_CONTENTS.includes(type) : !LOADERS.includes(loader))
    throw new Error(
      'Expected loader to be one of "js", "jsx", "object", "ts", "tsx", "json", "jsonc", "json5", "toml", "yaml", "xml", "text", "md", or "css"',
    );
  return { __proto__: null, contents: textOf(result.contents), loader };
}

/** `use(value)`, as soon as there is one */
function whenThere(result, use) {
  if (!isPromise(result)) return use(result);
  const [state, value] = binding.promiseDetails(result);
  return state === FULFILLED ? use(value) : then.call(result, late => binding.react(use, late));
}

function askLoaders(callbacks, path, type) {
  if (callbacks.length === 0) return;
  return whenThere(callbacks.shift()({ path }), answer => {
    if (answer == null) return askLoaders(callbacks, path, type);
    if (!isObject(answer)) throw new TypeError("An onLoad() callback must return an object, or undefined to pass the file on");
    return understood(answer, type);
  });
}

function load(key, type) {
  if (modules.has(key)) {
    const result = modules.get(key)();
    const isLate = isPromise(result) && binding.promiseDetails(result)[0] !== FULFILLED;
    return whenThere(result, value => {
      if (!isLate && !isObject(value)) throw new TypeError("The function of a virtual module must return an object");
      return understood(value, type);
    });
  }
  key = key.replace(/([?&]actual)*(&spy)?$/, "");
  if (!hasExtensionOrNamespace(key)) return;
  return askLoaders(matching(loaders, namespaceOf(key) === "file" ? "" : namespaceOf(key), pathOf(key)), pathOf(key), type);
}

const hooks = { isVirtual: name => modules.has(name), forgetVirtual: name => modules.delete(name), forgetAll, hasOnLoad, resolve, resolveForMeta, load };

function plugin(options) {
  if (arguments.length === 0) throw new TypeError("plugin needs at least one argument (an object)");
  if (!isObject(options)) throw new TypeError("plugin needs an object as first argument");
  const { setup } = options;
  if (typeof setup !== "function") throw new TypeError("plugin needs a setup() function");
  if ("target" in options && !["node", "bun", "browser"].includes(`${options.target}`))
    throw new TypeError("plugin target must be one of 'node', 'bun' or 'browser'");
  binding.usePlugins(hooks);
  const builder = { target: "bun" };
  for (const name of Object.keys(methods)) Object.defineProperty(builder, name, { __proto__: null, value: methods[name], writable: true, enumerable: true });
  const result = setup(builder);
  return isPromise(result) ? result : undefined;
}

function forgetAll() {
  for (const all of [modules, resolvers, loaders]) all.clear();
}

plugin.clearAll = function clearAll(_) {
  binding.forgetMocks();
  forgetAll();
};
module.exports = binding.dress(plugin, "clearAll", "c");
