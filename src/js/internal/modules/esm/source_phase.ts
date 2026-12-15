const { getFormat, getSource, isWasm, keyToURL, packageTypeOf } = require("internal/modules/defaults");

function getWasmSource(url: URL) {
  if (getFormat(url, {}, true) === "wasm") return getSource(url);
  if (url.protocol !== "file:" || require("node:path").extname(url.pathname) !== "") return;
  const source = getSource(url);
  if (isWasm(source)) return source;
}

// https://webassembly.github.io/esm-integration/js-api/index.html#parse-a-webassembly-module
function compile(url: URL, source: Uint8Array) {
  const { href } = url;
  if (typeof WebAssembly === "undefined") {
    throw $ERR_WEBASSEMBLY_NOT_SUPPORTED(
      "WebAssembly is not supported in this environment, but is required for WebAssembly module imports",
    );
  }
  let compiled: WebAssembly.Module;
  try {
    compiled = new (WebAssembly.Module as any)(source, {
      builtins: ["js-string"],
      importedStringConstants: "wasm:js/string-constants",
    });
  } catch (error: any) {
    error.message = `${url.protocol === "file:" ? Bun.fileURLToPath(url) : href}: ${error.message}`;
    throw error;
  }

  const isReserved = (name: string) => name.startsWith("wasm:") || name.startsWith("wasm-js:");
  for (const { module, name } of WebAssembly.Module.imports(compiled)) {
    if (module.startsWith("wasm-js:")) throw new WebAssembly.LinkError(`Invalid Wasm import "${module}" in ${href}`);
    if (isReserved(name)) throw new WebAssembly.LinkError(`Invalid Wasm import name "${name}" in ${href}`);
  }
  for (const { name } of WebAssembly.Module.exports(compiled)) {
    if (isReserved(name)) throw new WebAssembly.LinkError(`Invalid Wasm export name "${name}" in ${href}`);
  }
  return compiled;
}

function loadModuleSourceObject(key: string, canHaveSource: boolean) {
  const wrapped = canHaveSource && compiledModules.$get(key);
  if (wrapped) return wrapped;
  const href = keyToURL(key);
  const url = new URL(href);
  const source = canHaveSource ? getWasmSource(url) : undefined;
  if (source === undefined) {
    throw $ERR_SOURCE_PHASE_NOT_DEFINED(`Source phase import object is not defined for module '${href}'`);
  }
  return compile(url, source);
}

const compiledModules = new Map<string, WebAssembly.Module>();
const exportsOfInstances = new (require("internal/primordials").SafeWeakMap)() as WeakMap<
  object,
  Record<string, unknown>
>;

/** A module that instantiates the one at `key`, if that is WebAssembly. */
function wrapWasmModule(key: string, source?: Uint8Array) {
  const url = new URL(keyToURL(key));
  if (source === undefined) {
    if (key === Bun.main && require("node:path").extname(key) === "" && packageTypeOf(key) !== "module") return;
    source = getWasmSource(url);
    if (source === undefined) return;
  }
  const compiled = compile(url, source);
  compiledModules.$set(key, compiled);
  const imports = [...new Set(WebAssembly.Module.imports(compiled).map(({ module }) => JSON.stringify(module)))];
  const exports = WebAssembly.Module.exports(compiled).map(({ name }) => JSON.stringify(name));
  return {
    source: `${imports.map((specifier, i) => `import * as i${i} from ${specifier};`).join("")}
${exports.map((name, i) => `let e${i}; export { e${i} as ${name} };`).join("")}
[${exports.map((_, i) => `e${i}`)}] = import.meta.instantiate({ __proto__: null, ${imports.map((specifier, i) => `[${specifier}]: i${i}`)} });`,
    loader: 2,
    moduleType: 2,
  };
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/translators.js#L610
function initializeImportMeta(key: string, meta: any, namespace: object) {
  const compiled = compiledModules.$get(key);
  if (compiled === undefined) return;
  compiledModules.$delete(key);
  meta.instantiate = (imports: Record<string, any>) => {
    require("internal/shared").emitExperimentalWarning("Importing WebAssembly module instances");
    for (const { module, name, kind } of WebAssembly.Module.imports(compiled)) {
      if (kind !== "global") continue;
      const exports = exportsOfInstances.get(imports[module]);
      if (exports === undefined) continue;
      imports[module] = { __proto__: null, ...imports[module], [name]: exports[name] };
      exportsOfInstances.set(imports[module], exports);
    }
    const { exports } = new WebAssembly.Instance(compiled, imports);
    exportsOfInstances.set(namespace, exports);
    return WebAssembly.Module.exports(compiled).map(({ name, kind }) => {
      if (kind !== "global") return exports[name];
      try {
        return (exports[name] as WebAssembly.Global).value;
      } catch {
        // v128
      }
    });
  };
}

export default { initializeImportMeta, loadModuleSourceObject, wrapWasmModule };
