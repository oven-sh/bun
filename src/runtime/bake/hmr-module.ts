// This is an implementation of a module loader with hot-reloading support.
// Note that this aims to implement the behavior of `bun build` rather than what
// the ECMAScript Module spec says. This way, development builds function like
// the production ones from `bun build`.
//
// Some build failures from the bundler surface as runtime errors here, such as
// `require` on a module with transitive top-level await, or a missing export.
// This was done to make incremental updates as isolated as possible.
import {
  __callDispose,
  __decorateElement,
  __decoratorMetadata,
  __decoratorStart,
  __EARLY_RETURN_SENTINEL,
  __legacyDecorateClassTS,
  __legacyDecorateParamTS,
  __legacyMetadataTS,
  __MEMO_CACHE_SENTINEL,
  __name,
  __privateAdd,
  __privateGet,
  __rawTemplate,
  __runInitializers,
  __using,
} from "../../runtime.bun";
// This import is different based on client vs server side.
// On the server, remapping is done automatically.
import { type SourceMapURL, derefMapping } from "#stack-trace";

/** List of loaded modules. Every `Id` gets one HMRModule, mutated across updates. */
const registry = new Map<Id, HMRModule>();
const registrySourceMapIds = new Map<string, SourceMapURL>();
/** Server */
export const serverManifest = {};
/** Server */
export const ssrManifest = {};
/** Client */
export let onServerSideReload: ((update: { clientCodeChanged: boolean }) => Promise<void>) | null = null;
const eventHandlers: Record<HMREvent | string, HotEventHandler[] | undefined> = {};
let refreshRuntime: any;
/** The expression `import(a,b)` is not supported in all browsers, most notably
 * in Mozilla Firefox in 2025. Bun lazily evaluates it, so a SyntaxError gets
 * thrown upon first usage. */
let lazyDynamicImportWithOptions: null | Function = null;

/** `import source x from "./a.wasm"` is lowered to a default import of the module "bun:source:a.wasm". */
const sourceIdPrefix = "bun:source:";
/** Keyed by the Id of a WebAssembly file, or by a URL that is not in the bundle. */
const moduleSources = new Map<Id, ModuleSource>();

/** https://webassembly.github.io/esm-integration/js-api/#parse-a-webassembly-module */
const wasmCompileOptions = { builtins: ["js-string"], importedStringConstants: "wasm:js/string-constants" };

interface ModuleSource {
  /** What the bundle held for the Id when the source was made. */
  unloaded: UnloadedModule | undefined;
  /** Hot updates wait for it. They do not wait for a source that only `import.source()` has asked for. */
  blocksUpdates?: boolean;
  /** Client. Never rejects. */
  pending?: Promise<void>;
  module?: WebAssembly.Module;
  failure?: unknown;
}

const enum State {
  Pending,
  Stale,
  Loaded,
  Error,
}
const enum ESMProps {
  imports,
  exports,
  stars,
  load,
  isAsync,
}

/** Given an Id, return the module namespace object.
 * For use in other functions in the HMR runtime.
 * Registers that module as a root. */
export async function loadExports<T>(id: Id): Promise<T> {
  const m = await loadModuleAsync(id, false, null);
  return m.esm ? m.exports : m.cjs.exports;
}

/**
 * Returns a module's export names without evaluating it, or `null` if that requires evaluation.
 * `export * from` is lowered to a spread, so it forwards `default` too.
 */
export function staticExportNames(id: Id): string[] | null {
  const names = new Set<string>();
  const queue: Id[] = [id];
  const visited = new Set<Id>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const unloaded = unloadedModuleRegistry[current];
    if (!Array.isArray(unloaded)) return null;
    for (const name of unloaded[ESMProps.exports]) names.add(name);
    queue.push(...unloaded[ESMProps.stars]);
  }
  return [...names];
}

interface HotAccept {
  modules: string[];
  cb: HotAcceptFunction;
  single: boolean;
}

interface CJSModule {
  id: Id;
  exports: unknown;
  require: (id: Id) => unknown;
}

/** Implementation details must remain in sync with the parser (src/js_parser) and bundler (src/bundler/bundle_v2.rs) */
export class HMRModule {
  /** Key in `registry` */
  id: Id;
  /** ES Modules have different semantics for `.exports` and `.cjs` */
  esm: boolean;
  state: State = State.Pending;
  /** The ESM namespace object. `null` if not yet initialized. */
  exports: any = null;
  /** For ESM, this is the converted CJS exports.
   *  For CJS, this is the `module` object. */
  cjs: CJSModule | any | null;
  /** Set by a file with the `binary` loader. Its indices are not exports. */
  declare bytes?: Uint8Array;
  /** When a module fails to load, trying to load it again
   *  should throw the same error */
  failure: unknown = null;
  /** Two purposes:
   * 1. HMRModule[] - List of parsed imports. indexOf is used to go from HMRModule -> updater function
   * 2. any[] - List of module namespace objects. Read by the ESM module's load function.
   * Unused for CJS
   */
  imports: HMRModule[] | any[] | null = null;
  /** Assignned by an ESM module's load function immediately.
   * HTML files do not emit a store to this field */
  updateImport: ((exports: any) => void)[] | null = null;
  /** When calling `import.meta.hot.dispose` */
  onDispose: HotDisposeFunction[] | null = null;
  /** When calling `import.meta.hot.accept` to self-accept */
  selfAccept: HotAcceptFunction | null = null;
  /** When calling `import.meta.hot.accept` on another module */
  depAccepts: Record<Id, HotAccept> | null = null;
  /** All modules that have imported this module */
  importers = new Set<HMRModule>();
  /** import.meta.hot.data rewrites to this */
  data: any = {};

  constructor(id: Id, isCommonJS: boolean) {
    this.id = id;
    this.esm = !isCommonJS;
    this.cjs = isCommonJS ? createCJSModule(this) : null;
  }

  // Module Ids are pre-resolved by the bundler
  requireResolve(id: Id): Id {
    return id;
  }

  require(id: Id) {
    try {
      const mod = loadModuleSync(id, true, this);
      return mod.esm ? (mod.cjs ??= toCommonJS(mod.exports)) : mod.cjs.exports;
    } catch (e: any) {
      if (e instanceof AsyncImportError) {
        e.message = `Cannot require "${id}" because "${e.asyncId}" uses top-level await, but 'require' is a synchronous operation.`;
      }
      throw e;
    }
  }

  /** Lowered from `.e_import` (import(id)) */
  dynamicImport(id: Id, opts?: ImportCallOptions): Promise<any> {
    const compiling = waitForSourcesOf(id);
    if (compiling) return compiling.then(() => this.dynamicImport(id, opts));
    const found = loadModuleAsync(id, true, this);
    if (found) {
      if ((found as HMRModule).id === id) return Promise.resolve(getEsmExports(found as HMRModule));
      return (found as Promise<HMRModule>).then(getEsmExports);
    }
    return opts
      ? (lazyDynamicImportWithOptions ??= new Function("specifier, opts", "import(specifier, opts)"))(id, opts)
      : import(id);
  }

  /** Lowered from `import.source(id)` */
  async importSource(specifier: unknown, opts?: unknown, importUnbundled?: (id: Id, opts: unknown) => unknown) {
    let id = `${specifier}`;
    // A plain import of the file gives its URL.
    for (const file of registry.keys()) {
      if (urlOfWasmFile(file) === id) id = file;
    }
    if (importUnbundled && !urlOfWasmFile(id)) return importUnbundled(id, opts);
    if (moduleSources.get(id)?.failure) moduleSources.delete(id);
    for (let pending; (pending = ensureModuleSource(id).pending);) await pending;
    return (await loadModuleAsync(sourceIdPrefix + id, false, this)).exports.default;
  }

  reactRefreshAccept() {
    if (isReactRefreshBoundary(this.exports)) {
      this.accept();
    }
  }

  get importMeta() {
    const importMeta = {
      url: `${location.origin}/${this.id}`,
      main: false,
      require: this.require.bind(this),
      // transpiler rewrites `import.meta.hot.*` to access `HMRModule.*`
      get hot() {
        throw new Error("import.meta.hot cannot be used indirectly.");
      },
    };
    Object.defineProperty(this, "importMeta", { value: importMeta });
    return importMeta;
  }

  // Bundler rewrites all import.meta.hot.* to access the corresponding methods
  // on HMRModule directly.  The following code implements that interface. Data
  // is an opaque property, which is preserved simply by the fact HMRModule is
  // not destructed.

  accept(
    arg1?: string | readonly string[] | HotAcceptFunction,
    arg2?: HotAcceptFunction | HotArrayAcceptFunction | undefined,
  ) {
    if (arg2 == undefined) {
      if (arg1 == undefined) {
        this.selfAccept = implicitAcceptFunction;
        return;
      }
      if (typeof arg1 !== "function") {
        throw new Error("import.meta.hot.accept requires a callback function");
      }
      // Self-accept function
      this.selfAccept = arg1;
    } else {
      throw new Error(
        '"import.meta.hot.accept" must be directly called with string literals for ' +
          "the specifiers. This way, the bundler can pre-process the arguments.",
      );
    }
  }

  acceptSpecifiers(specifiers: string | readonly string[], cb?: HotAcceptFunction | HotArrayAcceptFunction) {
    this.depAccepts ??= {};
    const isArray = Array.isArray(specifiers);
    const accept: HotAccept = {
      modules: isArray ? specifiers : [specifiers],
      cb: cb as HotAcceptFunction,
      single: !isArray,
    };
    if (isArray) {
      for (const specifier of specifiers) {
        this.depAccepts[specifier] = accept;
      }
    } else {
      this.depAccepts[specifiers as string] = accept;
    }
  }

  decline() {} // Vite: "This is currently a noop and is there for backward compatibility"

  dispose(cb: HotDisposeFunction) {
    (this.onDispose ??= []).push(cb);
  }

  prune(cb: HotDisposeFunction) {
    // Bun currently does not throw away detached modules yet.
    // So never calling the function technically implements this.
  }

  invalidate() {
    emitEvent("bun:invalidate", null);
    // by throwing an error right now, this will cause a page refresh
    throw new Error("TODO: implement ImportMetaHot.invalidate");
  }

  on(event: string, cb: HotEventHandler) {
    // Vite compatibility, but favor using Bun's event names.
    if (event.startsWith("vite:")) {
      event = "bun:" + event.slice(4);
    }

    (eventHandlers[event] ??= []).push(cb);
    this.dispose(() => this.off(event, cb));
  }

  off(event: string, cb: HotEventHandler) {
    const handlers = eventHandlers[event];
    if (!handlers) return;
    const index = handlers.indexOf(cb);
    if (index !== -1) {
      handlers.splice(index, 1);
    }
  }

  send(event: string, cb: HotEventHandler) {
    throw new Error("TODO: implement ImportMetaHot.send");
  }

  declare indirectHot: any;

  /** Server-only. Lowered from an `import` of a built-in module: the ESM namespace. */
  declare builtin: (id: string) => any;
  /** Server-only. Lowered from a `require()` of a built-in module: what Bun's `require()` returns. */
  declare requireBuiltin: (id: string) => any;
}
if (side === "server") {
  HMRModule.prototype.builtin = (id: string) =>
    // @ts-expect-error
    import.meta.bakeBuiltin(import.meta.resolve(id));
  HMRModule.prototype.requireBuiltin = (id: string) => import.meta.require(id);
}
// prettier-ignore
HMRModule.prototype.indirectHot = new Proxy({}, {
  get(_, prop) {
    if (typeof prop === "symbol") return undefined;
    throw new Error(`import.meta.hot.${prop} cannot be used indirectly.`);
  },
  set() {
    throw new Error(`The import.meta.hot object cannot be mutated.`);
  },
});

function createCJSModule(mod: HMRModule): CJSModule {
  return {
    id: mod.id,
    exports: {},
    require: mod.require.bind(mod),
  };
}

/** Makes the record of a module that is about to load, or gives the one it has the new format, and adds the importer. */
function prepareModule(mod: HMRModule | undefined, id: Id, isCommonJS: boolean, importer: HMRModule | null): HMRModule {
  if (!mod) {
    mod = new HMRModule(id, isCommonJS);
    registry.set(id, mod);
  } else if (mod.esm === isCommonJS) {
    mod.esm = !isCommonJS;
    mod.cjs = isCommonJS ? createCJSModule(mod) : null;
    mod.exports = null;
  }
  if (importer) {
    mod.importers.add(importer);
  }
  return mod;
}

function assertUnloadedESM(unloaded: UnloadedESM) {
  DEBUG.ASSERT(Array.isArray(unloaded[ESMProps.imports]));
  DEBUG.ASSERT(Array.isArray(unloaded[ESMProps.exports]));
  DEBUG.ASSERT(Array.isArray(unloaded[ESMProps.stars]));
  DEBUG.ASSERT(typeof unloaded[ESMProps.load] === "function");
  DEBUG.ASSERT(typeof unloaded[ESMProps.isAsync] === "boolean");
}

function finishESMExports(mod: HMRModule, exportsBefore: any) {
  if (mod.exports === exportsBefore) mod.exports = {};
  mod.cjs = null;
}

// TODO: This function is currently recursive.
export function loadModuleSync(id: Id, isUserDynamic: boolean, importer: HMRModule | null): HMRModule {
  // First, try and re-use an existing module.
  let mod = registry.get(id);
  if (mod) {
    if (mod.state === State.Error) throw mod.failure;
    if (mod.state === State.Stale) {
      mod.state = State.Pending;
      isUserDynamic = false;
    } else {
      if (importer) {
        mod.importers.add(importer);
      }
      return mod;
    }
  }
  const loadOrEsmModule = unloadedModuleRegistry[id];
  if (!loadOrEsmModule) throwNotFound(id, isUserDynamic);

  if (typeof loadOrEsmModule === "function") {
    // CommonJS
    mod = prepareModule(mod, id, true, importer);
    try {
      const cjs = mod.cjs;
      loadOrEsmModule(mod, cjs, cjs.exports);
    } catch (e) {
      mod.state = State.Stale;
      mod.cjs.exports = {};
      throw e;
    }
    mod.exports = null; // the ES view of the `module.exports` of an earlier run
    mod.state = State.Loaded;
  } else {
    // ESM
    if (IS_BUN_DEVELOPMENT) assertUnloadedESM(loadOrEsmModule);
    const { [ESMProps.imports]: deps, [ESMProps.load]: load, [ESMProps.isAsync]: isAsync } = loadOrEsmModule;
    if (isAsync) {
      throw new AsyncImportError(id);
    }
    mod = prepareModule(mod, id, false, importer);

    let depsList: HMRModule[];
    try {
      depsList = parseEsmDependencies(mod, deps, loadModuleSync).list;
    } catch (e) {
      // A dependency threw before this module's body ran, so the next load evaluates it again.
      mod.state = State.Stale;
      throw e;
    }
    const exportsBefore = mod.exports;
    mod.imports = depsList.map(getEsmExports);
    const shouldPatchImporters = !mod.selfAccept || mod.selfAccept === implicitAcceptFunction;
    try {
      load(mod);
    } catch (e) {
      mod.state = State.Error;
      mod.failure = e;
      throw e;
    }
    mod.imports = depsList;
    finishESMExports(mod, exportsBefore);
    if (shouldPatchImporters) patchImporters(mod);
    mod.state = State.Loaded;
  }

  return mod;
}

// Do not add the `async` keyword to this function, that way the list of
// `HMRModule`s can be created synchronously, even if evaluation is not.
// Returns `null` if the module is not found in dynamic mode, so that the caller
// can use the `import` keyword instead.
// TODO: This function is currently recursive.
export function loadModuleAsync<IsUserDynamic extends boolean>(
  id: Id,
  isUserDynamic: IsUserDynamic,
  importer: HMRModule | null,
): (IsUserDynamic extends true ? null : never) | Promise<HMRModule> | HMRModule {
  // First, try and re-use an existing module.
  let mod = registry.get(id)!;
  if (mod) {
    const { state } = mod;
    if (state === State.Error) throw mod.failure;
    if (state === State.Stale) {
      mod.state = State.Pending;
      isUserDynamic = false as IsUserDynamic;
    } else {
      if (importer) {
        mod.importers.add(importer);
      }
      return mod;
    }
  }
  const loadOrEsmModule = unloadedModuleRegistry[id];
  if (!loadOrEsmModule) {
    if (isUserDynamic) return null!;
    throwNotFound(id, isUserDynamic);
  }

  if (typeof loadOrEsmModule === "function") {
    // CommonJS
    mod = prepareModule(mod, id, true, importer);
    try {
      const cjs = mod.cjs;
      loadOrEsmModule(mod, cjs, cjs.exports);
    } catch (e) {
      mod.state = State.Stale;
      mod.cjs.exports = {};
      throw e;
    }
    mod.exports = null; // the ES view of the `module.exports` of an earlier run
    mod.state = State.Loaded;
    return mod;
  } else {
    // ESM
    if (IS_BUN_DEVELOPMENT) assertUnloadedESM(loadOrEsmModule);
    const { [ESMProps.imports]: deps, [ESMProps.load]: load } = loadOrEsmModule;

    mod = prepareModule(mod, id, false, importer);

    let list: (HMRModule | Promise<HMRModule>)[], isAsync: boolean;
    try {
      ({ list, isAsync } = parseEsmDependencies(mod, deps, loadModuleAsync<false>));
    } catch (e) {
      // A dependency threw before this module's body ran, so the next load evaluates it again.
      mod.state = State.Stale;
      throw e;
    }
    DEBUG.ASSERT(
      isAsync //
        ? list.some(x => x instanceof Promise)
        : list.every(x => x instanceof HMRModule),
    );

    // Running finishLoadModuleAsync synchronously when there are no promises is
    // not a performance optimization but a behavioral correctness issue.
    return isAsync
      ? Promise.all(list).then(
          list => finishLoadModuleAsync(mod, load, list),
          e => {
            mod.state = State.Stale;
            throw e;
          },
        )
      : finishLoadModuleAsync(
          mod,
          load,
          list as HMRModule[], // no promises as by assert above
        );
  }
}

function finishLoadModuleAsync(mod: HMRModule, load: UnloadedESM[3], modules: HMRModule[]) {
  try {
    const exportsBefore = mod.exports;
    mod.imports = modules.map(getEsmExports);
    const shouldPatchImporters = !mod.selfAccept || mod.selfAccept === implicitAcceptFunction;
    const p = load(mod);
    mod.imports = modules;
    if (p) {
      return p.then(
        () => {
          mod.state = State.Loaded;
          finishESMExports(mod, exportsBefore);
          if (shouldPatchImporters) patchImporters(mod);
          return mod;
        },
        e => {
          mod.state = State.Error;
          mod.failure = e;
          throw e;
        },
      );
    }
    finishESMExports(mod, exportsBefore);
    if (shouldPatchImporters) patchImporters(mod);
    mod.state = State.Loaded;
    return mod;
  } catch (e) {
    mod.state = State.Error;
    mod.failure = e;
    throw e;
  }
}

type GenericModuleLoader<R> = (id: Id, isUserDynamic: false, importer: HMRModule) => R;
// TODO: This function is currently recursive.
function parseEsmDependencies<T extends GenericModuleLoader<any>>(
  parent: HMRModule,
  deps: (string | number)[],
  enqueueModuleLoad: T,
) {
  let i = 0;
  let list: ReturnType<T>[] = [];
  let isAsync = false;
  const { length } = deps;
  while (i < length) {
    const dep = deps[i] as string;
    DEBUG.ASSERT(typeof dep === "string");
    let expectedExportKeyEnd = i + 2 + (deps[i + 1] as number);
    DEBUG.ASSERT(typeof deps[i + 1] === "number");
    const promiseOrModule = enqueueModuleLoad(dep, false, parent);
    list.push(promiseOrModule);

    const unloadedModule = unloadedModuleRegistry[dep];
    if (!unloadedModule) {
      throwNotFound(dep, false);
    }
    if (typeof unloadedModule !== "function") {
      i += 2;
      while (i < expectedExportKeyEnd) {
        const key = deps[i] as string;
        DEBUG.ASSERT(typeof key === "string");
        i++;
      }
      isAsync ||= promiseOrModule instanceof Promise;
    } else {
      DEBUG.ASSERT(!registry.get(dep)?.esm);
      i = expectedExportKeyEnd;

      if (IS_BUN_DEVELOPMENT) {
        DEBUG.ASSERT((list[list.length - 1] as any) instanceof HMRModule);
      }
    }
  }
  return { list, isAsync };
}

function getEsmExports(m: HMRModule) {
  return m.esm ? m.exports : (m.exports ??= toESM(m));
}

/** What the module of a WebAssembly file has. On the server it has one of the last two. */
interface WasmFile {
  wasmUrl?: string;
  wasmPath?: string;
  wasmBase64?: string;
}

function urlOfWasmFile(id: Id) {
  return (unloadedModuleRegistry[id] as WasmFile | undefined)?.wasmUrl;
}

/** Starts to compile the current contents of `id`, and defines the module that exports the result. */
function ensureModuleSource(id: Id): ModuleSource {
  const unloaded: UnloadedModule | undefined = unloadedModuleRegistry[id];
  const existing = moduleSources.get(id);
  if (existing && existing.unloaded === unloaded) return existing;

  const source: ModuleSource = { unloaded };
  moduleSources.set(id, source);
  const load = (mod: HMRModule): any => {
    if (!source.module) throw source.failure ?? new Error(`Cannot load the source of "${id}" while it is compiled.`);
    mod.exports = { default: source.module };
  };
  // In a production build for the browser it has a top-level await.
  unloadedModuleRegistry[sourceIdPrefix + id] = [[], ["default"], [], load, side === "client"];
  const previous = registry.get(sourceIdPrefix + id);
  if (previous?.state === State.Error) previous.state = State.Stale;

  try {
    const isInBundle = unloaded || id.endsWith(".css");
    const isUrl = side === "client" && !isInBundle && /^(\.{0,2}\/|(https?|data|blob):)/.test(id);
    const url = isUrl ? id : urlOfWasmFile(id);
    if (url === undefined) {
      throw Object.assign(new SyntaxError(`Source phase import object is not defined for module '${id}'`), {
        code: "ERR_SOURCE_PHASE_NOT_DEFINED",
      });
    }
    if (side === "server") {
      const { wasmPath, wasmBase64 } = unloaded as WasmFile;
      const bytes = wasmPath
        ? import.meta.require("node:fs").readFileSync(wasmPath)
        : Buffer.from(wasmBase64!, "base64");
      source.module = new WebAssembly.Module(bytes, wasmCompileOptions);
    } else {
      source.pending = fetchModuleSource(url)
        .then(
          module => (source.module = module),
          error => (source.failure = error),
        )
        .then(() => (source.pending = undefined));
    }
  } catch (error) {
    source.failure = error;
  }
  return source;
}

async function fetchModuleSource(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new TypeError(`Failed to fetch WebAssembly module "${url}": ${response.status}`);
  return WebAssembly.compile(await response.arrayBuffer(), wasmCompileOptions);
}

/**
 * Starts to compile what `modules` import with `import source`. Loading a module does not wait, so its caller has to.
 * The source of a file that changed is added to `modules`.
 */
export function compileModuleSources(modules: Record<Id, UnloadedModule>) {
  for (const [id, unloaded] of Object.entries(modules)) {
    if (moduleSources.has(id) && urlOfWasmFile(id)) {
      ensureModuleSource(id).blocksUpdates = true;
      modules[sourceIdPrefix + id] = unloadedModuleRegistry[sourceIdPrefix + id];
    }
    for (const dep of staticImportsOf(unloaded)) {
      if (dep.startsWith(sourceIdPrefix)) ensureModuleSource(dep.slice(sourceIdPrefix.length)).blocksUpdates = true;
    }
  }
}

function* staticImportsOf(unloaded: UnloadedModule | undefined) {
  if (!Array.isArray(unloaded)) return;
  const deps = unloaded[ESMProps.imports];
  for (let i = 0; i < deps.length; i += 2 + (deps[i + 1] as number)) yield deps[i] as Id;
}

/** Returns a promise if `root` imports, through statements alone, a source that is not compiled yet. */
export function waitForSourcesOf(root: Id): Promise<void> | undefined {
  if (![...moduleSources.values()].some(source => source.pending)) return;
  const ids = new Set([root]);
  for (const id of ids) {
    for (const dep of staticImportsOf(unloadedModuleRegistry[id])) {
      const pending = dep.startsWith(sourceIdPrefix) && moduleSources.get(dep.slice(sourceIdPrefix.length))?.pending;
      if (pending) return pending.then(() => waitForSourcesOf(root));
      ids.add(dep);
    }
  }
}

function waitForModuleSources(): Promise<void> | undefined {
  for (const { pending, blocksUpdates } of moduleSources.values()) {
    if (pending && blocksUpdates) return pending.then(waitForModuleSources);
  }
}

type HotAcceptFunction = (esmExports?: any | void) => void;
type HotArrayAcceptFunction = (esmExports: (any | void)[]) => void;
type HotDisposeFunction = (data: any) => void | Promise<void>;
type HotEventHandler = (data: any) => void;

// If updating this, make sure the `devserver.d.ts` types are
// kept in sync.
type HMREvent =
  | "bun:ready"
  | "bun:beforeUpdate"
  | "bun:afterUpdate"
  | "bun:beforeFullReload"
  | "bun:beforePrune"
  | "bun:invalidate"
  | "bun:error"
  | "bun:ws:disconnect"
  | "bun:ws:connect";

interface HotUpdate {
  toReload: Set<HMRModule>;
  toAccept: { cb: HotAccept; key: Id }[];
  toDispose: Set<HMRModule>;
  /** Updated modules with a path to a root that nothing on it accepts. */
  failures: Set<Id> | null;
}

/** `import.meta.hot.accept` names the source of a file by that file. */
function acceptedIdOf(id: Id): Id {
  return id.startsWith(sourceIdPrefix) ? id.slice(sourceIdPrefix.length) : id;
}

/** Also moves source maps to `sourceMapId`, lets modules that have `data` accept, and makes `relinked` stale. */
function findBoundaries(
  modules: Record<Id, UnloadedModule>,
  relinked: Id[],
  sourceMapId: SourceMapURL | undefined,
): HotUpdate {
  const toReload = new Set<HMRModule>();
  const toAccept: HotUpdate["toAccept"] = [];
  let failures: Set<Id> | null = null;
  const toDispose = new Set<HMRModule>();

  // Discover all HMR boundaries
  outer: for (const key of Object.keys(modules)) {
    // Unref old source maps, and track new ones
    if (side === "client" && !key.startsWith(sourceIdPrefix)) {
      DEBUG.ASSERT(sourceMapId);
      const existingSourceMapId = registrySourceMapIds.get(key);
      if (existingSourceMapId) derefMapping(existingSourceMapId);
      registrySourceMapIds.set(key, sourceMapId);
    }

    const existing = registry.get(key);
    if (!existing) continue;

    // Runs again for the next module that loads it. A pending load would end by marking the old code as loaded.
    if (existing.state !== State.Pending && relinked.includes(key)) {
      existing.state = State.Stale;
      continue;
    }

    toReload.add(existing);

    // Discover all HMR boundaries
    const visited = new Set<HMRModule>();
    const queue: HMRModule[] = [existing];
    visited.add(existing);
    while (true) {
      const mod = queue.shift();
      if (!mod) break;

      // Stop propagation if the module is self-accepting
      let hadSelfAccept = true;
      if (mod.selfAccept) {
        toReload.add(mod);
        visited.add(mod);
        hadSelfAccept = false;
        if (mod.onDispose) {
          toDispose.add(mod);
        }
      }
      // Modules that mutate data are implied to handle updates via reusing their `data` property
      else if (Object.keys(mod.data).length > 0) {
        mod.selfAccept ??= implicitAcceptFunction;
        toReload.add(mod);
        visited.add(mod);
        hadSelfAccept = false;
        if (mod.onDispose) {
          toDispose.add(mod);
        }
      }

      // All importers will be visited
      if (hadSelfAccept && mod.importers.size === 0) {
        failures ??= new Set();
        failures.add(key);
        continue outer;
      }

      for (const importer of mod.importers) {
        const cb = importer.depAccepts?.[acceptedIdOf(key)];
        if (cb) {
          toAccept.push({ cb, key });
        } else if (hadSelfAccept) {
          if (visited.has(importer)) continue;
          visited.add(importer);
          queue.push(importer);
        }
      }
    }
  }

  return { toReload, toAccept, toDispose, failures };
}

/** `module` and the importers above it, up to one that nothing imports. Importers can form a circle. */
function pathToRoot(module: HMRModule): Id[] {
  const visited = new Set([module]);
  const path = [module];
  const toVisit = [module.importers.values()];
  while (path.length > 0) {
    if (path[path.length - 1].importers.size === 0) return path.map(mod => mod.id);
    const { done, value: importer } = toVisit[toVisit.length - 1].next();
    if (done) {
      path.pop();
      toVisit.pop();
    } else if (!visited.has(importer) && !importer.selfAccept && !importer.depAccepts?.[acceptedIdOf(module.id)]) {
      visited.add(importer);
      path.push(importer);
      toVisit.push(importer.importers.values());
    }
  }
  return [module.id];
}

/** Says why an update was not accepted. In the browser it reloads the page, which then prints the message. */
function reportFailures(failures: Set<Id>) {
  let message =
    "[Bun] Hot update was not accepted because it or its importers do not call `import.meta.hot.accept`. To prevent full page reloads, call `import.meta.hot.accept` in one of the following files to handle the update:\n\n";

  // For each failed boundary, re-compute the path to the root.
  for (const boundary of failures) {
    DEBUG.ASSERT(!boundary.endsWith(".html")); // caller should have already reloaded
    const module = registry.get(boundary)!;
    DEBUG.ASSERT(module);
    DEBUG.ASSERT(module.selfAccept === null);
    if (module.importers.size === 0) {
      message += `Module "${boundary}" is a root module that does not self-accept.\n`;
      continue;
    }
    const path = pathToRoot(module);
    message += `Module "${boundary}" is not accepted by ${path[1]}${path.length > 1 ? "," : "."}\n`;
    for (let i = 2, len = path.length; i < len; i++) {
      const isLast = i === len - 1;
      message += `${isLast ? "└" : "├"} imported by "${path[i]}"${isLast ? "." : ","}\n`;
    }
  }
  message = message.trim();
  if (side === "client") {
    sessionStorage?.setItem?.(
      "bun:hmr:message",
      JSON.stringify?.({
        message,
        kind: "warn",
      }),
    );
    fullReload();
  } else {
    console.warn(message);
  }
}

/** Returns the promises that the dispose callbacks returned. */
function disposeModules(toDispose: Set<HMRModule>): Promise<void>[] {
  const disposePromises: Promise<void>[] = [];
  for (const mod of toDispose) {
    mod.state = State.Stale;
    for (const fn of mod.onDispose!) {
      try {
        const p = fn(mod.data);
        if (p && p instanceof Promise) {
          disposePromises.push(p);
        }
      } catch (e) {
        if (side === "client") throw e;
        disposePromises.push(Promise.reject(e));
      }
    }
    mod.onDispose = null;
  }
  return disposePromises;
}

/** Returns a promise for each module that still loads, or that threw. */
function reloadModules(toReload: Set<HMRModule>): Promise<HMRModule>[] {
  const promises: Promise<HMRModule>[] = [];
  // An importer may come before the source that it instantiates.
  for (const mod of toReload) {
    if (mod.id.startsWith(sourceIdPrefix)) mod.state = State.Stale;
  }
  for (const mod of toReload) {
    mod.state = State.Stale;
    const selfAccept = mod.selfAccept;
    mod.selfAccept = null;
    mod.depAccepts = null;

    let modOrPromise: HMRModule | Promise<HMRModule>;
    try {
      modOrPromise = loadModuleAsync(mod.id, false, null);
    } catch (e) {
      // The rest of the update still loads, or those modules would keep their old code.
      promises.push(Promise.reject(e));
      continue;
    }
    if (modOrPromise === mod) {
      if (selfAccept) {
        selfAccept(getEsmExports(mod));
      }
    } else {
      DEBUG.ASSERT(modOrPromise instanceof Promise);
      promises.push(
        (modOrPromise as Promise<HMRModule>).then(mod => {
          if (selfAccept) {
            selfAccept(getEsmExports(mod));
          }
          return mod;
        }),
      );
    }
  }
  return promises;
}

/**
 * Called when modules are replaced.
 * @param relinked Barrel files among `modules` with the same source, of which the bundler left out fewer re-exports.
 */
export async function replaceModules(modules: Record<Id, UnloadedModule>, relinked: Id[], sourceMapId?: SourceMapURL) {
  Object.assign(unloadedModuleRegistry, modules);

  compileModuleSources(modules);
  const compiling = waitForModuleSources();
  if (compiling) await compiling;

  emitEvent("bun:beforeUpdate", null);

  const { toReload, toAccept, toDispose, failures } = findBoundaries(modules, relinked, sourceMapId);

  // If roots were hit, print a nice message before reloading.
  if (failures) reportFailures(failures);

  const disposePromises = disposeModules(toDispose);
  if (disposePromises.length > 0) {
    if (side === "client") {
      await Promise.all(disposePromises); // the page reloads if one rejects
    } else {
      for (const result of await Promise.allSettled(disposePromises)) {
        if (result.status === "rejected") console.error(result.reason);
      }
    }
  }

  const promises = reloadModules(toReload);
  if (promises.length > 0) {
    await Promise.all(promises);
  }
  for (const mod of toReload) {
    const { selfAccept } = mod;
    if (selfAccept && selfAccept !== implicitAcceptFunction) continue;
    patchImporters(mod);
  }

  // Call all accept callbacks
  for (const { cb: cbEntry, key } of toAccept) {
    const { cb: cbFn, modules, single } = cbEntry;
    cbFn(single ? getEsmExports(registry.get(key)!) : createAcceptArray(modules, key));
  }

  if (refreshRuntime) {
    refreshRuntime.performReactRefresh();
  }

  emitEvent("bun:afterUpdate", null);
}

function patchImporters(mod: HMRModule) {
  const { importers } = mod;
  const exports = getEsmExports(mod);
  for (const importer of importers) {
    if (!importer.esm || !importer.updateImport) continue;
    const index = importer.imports!.indexOf(mod);
    if (index === -1) continue; // require or dynamic import
    importer.updateImport![index](exports);
  }
}

function createAcceptArray(modules: string[], key: Id) {
  const arr = new Array(modules.length);
  arr.fill(undefined);
  const i = modules.indexOf(acceptedIdOf(key));
  DEBUG.ASSERT(i !== -1);
  arr[i] = getEsmExports(registry.get(key)!);
  return arr;
}

export function emitEvent(event: HMREvent, data: any) {
  const handlers = eventHandlers[event];
  if (!handlers) return;
  for (const handler of handlers) {
    handler(data);
  }
}

export function onEvent(event: HMREvent, cb) {
  (eventHandlers[event] ??= [])!.push(cb);
}

function throwNotFound(id: Id, isUserDynamic: boolean) {
  if (isUserDynamic) {
    throw new Error(
      `Failed to resolve dynamic import '${id}'. With Bun's bundler, all imports must be statically known at build time so that the bundler can trace everything.`,
    );
  }
  if (IS_BUN_DEVELOPMENT) {
    console.warn("Available modules:", Object.keys(unloadedModuleRegistry));
  }
  throw new Error(
    `Failed to load bundled module '${id}'. This is not a dynamic import, and therefore is a bug in Bun's bundler.`,
  );
}

export function fullReload() {
  try {
    emitEvent("bun:beforeFullReload", null);
  } catch {}
  location.reload();
}

class AsyncImportError extends Error {
  asyncId: string;
  constructor(asyncId: string) {
    super(`Cannot load async module "${asyncId}" synchronously because it uses top-level await.`);
    this.asyncId = asyncId;
    Object.defineProperty(this, "name", { value: "Error" });
  }
}

/** See `runtime.js`'s `__toCommonJS`. This omits the cache. */
function toCommonJS(from: any) {
  if (from && Object.prototype.hasOwnProperty.call(from, "module.exports")) return from["module.exports"];
  var desc,
    entry = Object.defineProperty({}, "__esModule", { value: true });
  if ((from && typeof from === "object") || typeof from === "function")
    Object.getOwnPropertyNames(from).map(
      key =>
        !Object.prototype.hasOwnProperty.call(entry, key) &&
        Object.defineProperty(entry, key, {
          get: () => from[key],
          enumerable: !(desc = Object.getOwnPropertyDescriptor(from, key)) || desc.enumerable,
        }),
    );
  return entry;
}

function toESM({ cjs: { exports: mod }, bytes }: HMRModule) {
  const to = Object.defineProperty(Object.create(null), "default", { value: mod, enumerable: true });
  if ((mod && typeof mod === "object" && mod !== bytes) || typeof mod === "function")
    for (let key of Object.getOwnPropertyNames(mod))
      if (!Object.prototype.hasOwnProperty.call(to, key))
        Object.defineProperty(to, key, {
          get: () => mod[key],
          enumerable: true,
        });
  return to;
}

function registerSynthetic(id: Id, esmExports) {
  const module = new HMRModule(id, false);
  module.exports = esmExports;
  registry.set(id, module);
  unloadedModuleRegistry[id] = true as any;
}

export function setRefreshRuntime(runtime: HMRModule) {
  refreshRuntime = getEsmExports(runtime);

  if (typeof refreshRuntime.injectIntoGlobalHook === "function") {
    refreshRuntime.injectIntoGlobalHook(window);
  } else {
    console.warn(
      "refreshRuntime.injectIntoGlobalHook is not a function. " +
        "Something is wrong with the React Fast Refresh runtime.",
    );
  }
}

// react-refresh/runtime does not provide this function for us
// https://github.com/facebook/metro/blob/febdba2383113c88296c61e28e4ef6a7f4939fda/packages/metro/src/lib/polyfills/require.js#L748-L774
function isReactRefreshBoundary(esmExports): boolean {
  const { isLikelyComponentType } = refreshRuntime;
  if (!isLikelyComponentType) return true;
  if (isLikelyComponentType(esmExports)) {
    return true;
  }
  if (esmExports == null || typeof esmExports !== "object") {
    // Exit if we can't iterate over exports.
    return false;
  }
  let hasExports = false;
  let areAllExportsComponents = true;
  for (const key in esmExports) {
    hasExports = true;
    const desc = Object.getOwnPropertyDescriptor(esmExports, key);
    if (desc && desc.get) {
      // Don't invoke getters as they may have side effects.
      return false;
    }
    const exportValue = esmExports[key];
    if (!isLikelyComponentType(exportValue)) {
      areAllExportsComponents = false;
    }
  }
  return hasExports && areAllExportsComponents;
}

function implicitAcceptFunction() {}

declare global {
  interface Error {
    asyncId?: string;
  }
}

// bun:bake/server, bun:bake/client, and bun:wrap are
// provided by this file instead of the bundler
registerSynthetic("bun:wrap", {
  __name,
  __legacyDecorateClassTS,
  __legacyDecorateParamTS,
  __legacyMetadataTS,
  __decoratorStart,
  __decorateElement,
  __decoratorMetadata,
  __runInitializers,
  __privateAdd,
  __privateGet,
  __using,
  __callDispose,
  __rawTemplate,
  __MEMO_CACHE_SENTINEL,
  __EARLY_RETURN_SENTINEL,
});

if (side === "server") {
  registerSynthetic("bun:bake/server", {
    serverManifest,
    ssrManifest,
    actionManifest: null,
  });
}

if (side === "client") {
  const { route } = config;
  registerSynthetic("bun:bake/client", {
    onServerSideReload: cb => (onServerSideReload = cb),
    // For a router whose pages also run in the browser: the modules of the current route.
    route: route
      ? {
          page: () => (route.page ? loadExports(route.page) : Promise.resolve(null)),
          layouts: () => Promise.all(route.layouts.map(id => loadExports(id))),
        }
      : null,
  });
}
