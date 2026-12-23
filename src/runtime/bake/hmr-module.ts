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
  /** On the stack of a load: the loader is in the imports of an ES module, or a CommonJS module runs. */
  Pending,
  Stale,
  Loaded,
  Error,
  /** An ES module waits for an import that has a top-level await. */
  Waiting,
  /** The body of an ES module started, and did not complete. */
  Evaluating,
}
const enum ESMProps {
  imports,
  exports,
  stars,
  load,
  isAsync,
}

/**
 * The getters that `defineStarExports` made. To read one only reads a binding of another module.
 * The value is that module, or `null` if the getter does more than read it.
 */
const starGetters = new WeakMap<() => any, HMRModule | null>();
/** What a re-export reads: a value, or the getter of an export that can change without a hot update. */
interface Binding {
  get: (() => any) | undefined;
  value: any;
}
/** Client. For each getter of `reexportGetter`, a function that finds its binding. */
const bindingFinders = new WeakMap<() => any, () => Binding | null>();
/** Grows when a module gets other exports. A `Binding` that was found before that is out of date. */
let epoch = 0;
/** The CommonJS modules that did not complete when `link` bound the imports of a module to them. */
const unboundCommonJS = new Set<HMRModule>();
/** The records that `link` made, until the loader starts the module. A hot update does not run them. */
const linkOnly = new Set<HMRModule>();
/** The modules outside the bundle that an `export *` loaded, for example "node:path". */
const starBuiltins = new Map<Id, any>();

/** The modules that the runtime loads for itself: the page, a route, the server entry point of a framework. */
const roots = new Set<Id>();
/**
 * For a module, the importers that named an export that it, or a module behind its `export *`, does not have.
 * They did not load it, so they are not in its `importers`.
 */
const linkFailures = new Map<Id, Set<HMRModule>>();
/** The errors of `missingExportError`. */
const linkErrors = new WeakSet<object>();
/**
 * For a module, the importers that had an import statement for it and have other code now. They stay in its
 * `importers`. One leaves this map where the loader adds it to `importers` again.
 */
const staleImporters = new Map<HMRModule, Set<HMRModule>>();
/** The loader asks this for each import. To read the size of a map costs more there. */
let hasStaleImporters = false;
/**
 * The modules whose body was in a top-level await when an import of `broken`, which is the module or one below it,
 * lost an export. An evaluation that starts later links for itself.
 */
const unlinkedInAwait = new Map<HMRModule, { error: SyntaxError; broken: HMRModule }>();
let hasUnlinkedInAwait = false;
/**
 * Grows when a hot update takes export names from a module, or runs a module that does not link.
 * A load that waited for an import checks its link again.
 */
let linkEpoch = 0;

/** Loads a module that nothing in the bundle imports. */
export function loadRoot(id: Id): HMRModule | Promise<HMRModule> {
  roots.add(id);
  return loadModuleAsync(id, false, null);
}

/** Given an Id, return the module namespace object.
 * For use in other functions in the HMR runtime.
 * Registers that module as a root. */
export async function loadExports<T>(id: Id): Promise<T> {
  const m = await loadRoot(id);
  return m.esm ? m.exports : m.cjs.exports;
}

/** What `staticExportSet` found. A hot update that gives a module other names empties it. */
const staticExports = new Map<Id, Set<string> | null>();
/** `findMissingExport` searches a list of own exports up to this length as it is. */
const smallExportList = 16;

/**
 * The export names of a module with those that its `export *` add, from what the bundle says of each module.
 * `null` if one of them is not an ES module in the bundle: its names exist once it ran. A source that the bundle
 * leaves out has the id "" and no module: with `skipsLeftOut` its names are not in the result.
 * `export * from` forwards `default` too: see `defineStarExports`.
 */
function collectStaticExports(id: Id, skipsLeftOut: boolean): Set<string> | null {
  const names = new Set<string>();
  const stack: Id[] = [id];
  const visited = new Set<Id>(stack);
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === "" && skipsLeftOut) continue;
    const unloaded = unloadedModuleRegistry[current];
    if (!Array.isArray(unloaded)) return null;
    for (const name of unloaded[ESMProps.exports]) names.add(name);
    for (const star of unloaded[ESMProps.stars]) {
      if (!visited.has(star)) {
        visited.add(star);
        stack.push(star);
      }
    }
  }
  return names;
}

/** For the link: every name that the module can export, or `null`. */
function staticExportSet(id: Id): Set<string> | null {
  let names = staticExports.get(id);
  if (names === undefined) staticExports.set(id, (names = collectStaticExports(id, false)));
  return names;
}

/** Returns a module's export names without evaluating it, or `null` if that requires evaluation. */
export function staticExportNames(id: Id): string[] | null {
  const names = collectStaticExports(id, true);
  return names && [...names];
}

/**
 * `deps[from]` to `deps[to]` are the names that a module imports from the ES module `dep`. Returns one that `dep`
 * cannot export: a name that is in no list of the bundle.
 */
function findMissingExport(
  unloaded: UnloadedESM,
  dep: Id,
  deps: (string | number)[],
  from: number,
  to: number,
): string | undefined {
  const own = unloaded[ESMProps.exports];
  let names = own.length > smallExportList ? staticExportSet(dep) : undefined;
  for (; from < to; from++) {
    const name = deps[from] as string;
    DEBUG.ASSERT(typeof name === "string");
    if (names === undefined) {
      if (own.includes(name)) continue;
      if (unloaded[ESMProps.stars].length === 0) return name;
      names = staticExportSet(dep);
    }
    if (names === null) return;
    if (!names.has(name)) return name;
  }
}

/** `bun build` reports this when it links the bundle. The dev server builds each file alone, so the loader does. */
function missingExportError(importer: Id, dep: Id, name: string) {
  const error = new SyntaxError(`No matching export in "${dep}" for import "${name}" (imported by "${importer}")`);
  linkErrors.add(error);
  return error;
}

/** Whether the code that `importer` has now can import `mod`. `mod.importers` also has the modules whose earlier code did. */
function importsNow(importer: HMRModule, mod: HMRModule): boolean {
  if (hasStaleImporters && staleImporters.get(mod)?.has(importer)) return false;
  // The update that runs now can have code for `importer` without the import statement.
  const unloaded = unloadedModuleRegistry[importer.id];
  if (unloaded === importer.instantiated) return true;
  // `require()` and `import()` are not in the list of a module.
  if (!importer.esm || !(importer.imports as HMRModule[] | null)?.includes(mod)) return true;
  for (const id of staticImportsOf(unloaded)) {
    if (id === mod.id) return true;
  }
  return false;
}

/**
 * A hot update of `dep`, or of a module behind its `export *`, has to reach `importer`: code can catch the error
 * and go on, and `importer` did not load `dep`.
 */
function noteLinkFailure(importer: HMRModule, dep: Id) {
  const searched = new Set([dep]);
  for (const id of searched) {
    let importers = linkFailures.get(id);
    if (!importers) linkFailures.set(id, (importers = new Set()));
    importers.add(importer);
    const unloaded = unloadedModuleRegistry[id];
    if (Array.isArray(unloaded)) for (const star of unloaded[ESMProps.stars]) searched.add(star);
  }
}

/**
 * The importers of `noteLinkFailure` for `id` that did not load since then and that link now. They leave
 * `linkFailures`. One that still names a missing export waits for the module that lacks it: to walk up from it
 * would reload the page for nothing.
 */
function takeLinkFailures(id: Id): HMRModule[] | undefined {
  const importers = linkFailures.get(id);
  if (!importers) return;
  const taken: HMRModule[] = [];
  for (const importer of [...importers]) {
    const unlinked = importer.state === State.Stale ? findUnlinkedImport(importer) : undefined;
    if (unlinked === undefined) taken.push(importer);
    else noteLinkFailure(importer, unlinked);
  }
  for (const [key, others] of linkFailures) {
    for (const importer of taken) others.delete(importer);
    if (others.size === 0) linkFailures.delete(key);
  }
  return taken.filter(importer => importer.state === State.Stale);
}

/** The first ES module that the code of `mod` imports a name from that it cannot export. */
function findUnlinkedImport(mod: HMRModule): Id | undefined {
  const unloaded = unloadedModuleRegistry[mod.id];
  if (!Array.isArray(unloaded)) return;
  const deps = unloaded[ESMProps.imports];
  for (let i = 0; i < deps.length;) {
    const dep = deps[i] as Id;
    const namesEnd = i + 2 + (deps[i + 1] as number);
    const unloadedDep = unloadedModuleRegistry[dep];
    if (Array.isArray(unloadedDep) && findMissingExport(unloadedDep, dep, deps, i + 2, namesEnd) !== undefined) {
      return dep;
    }
    i = namesEnd;
  }
}

/**
 * `failed` did not link, and links now. The modules above it got the error of its load: one caught it and went on
 * without the module, one threw an error of its own. They run again at the next load. On the server nothing
 * else makes them: an update runs only the modules that accept it.
 */
function rerunAbove(failed: HMRModule, toDispose: Set<HMRModule>) {
  const above = new Set(failed.importers);
  for (const mod of above) {
    if (mod.state !== State.Loaded && mod.state !== State.Error) continue;
    mod.state = State.Stale;
    if (mod.onDispose) toDispose.add(mod);
    for (const importer of mod.importers) {
      if (importsNow(importer, mod)) above.add(importer);
    }
  }
}

/** A hot update runs a module that accepts it, also one that no page or route imports now. Its imports need no export then. */
function isLinkErrorOfOrphan(mod: HMRModule, error: unknown): boolean {
  return typeof error === "object" && error !== null && linkErrors.has(error) && !isReachable(mod);
}

/** Whether a module of `roots` reaches `mod`. A file that no page or route imports now stays in the registry. */
function isReachable(mod: HMRModule): boolean {
  const above = new Set([mod]);
  for (const it of above) {
    if (roots.has(it.id)) return true;
    for (const importer of it.importers) {
      if (importsNow(importer, it)) above.add(importer);
    }
  }
  return false;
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
  /** The ESM namespace object that importers read. `null` if not yet initialized. */
  exports: any = null;
  /** The namespace object of the evaluation that runs. It becomes `exports` at the latest when the body completes. */
  namespace: any = null;
  /** The body of an ES module whose load function ran. `null` once the body starts. */
  execute: (() => Promise<void> | void) | null = null;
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
   * 2. any[] - List of module namespace objects. Read by the ESM module's load function. Empty if `link` calls it.
   * Unused for CJS
   */
  imports: HMRModule[] | any[] | null = null;
  /** Assigned by the load function of an ES module: for each import, a function that binds its namespace object. */
  updateImport: ((exports: any) => void)[] | null = null;
  /** Assigned by the load function. For each export of an import: name, import index, imported name or `null` (namespace). */
  reexports: (string | number | null)[] | null = null;
  /** What `namespace` was made from. During a hot update, `unloadedModuleRegistry` is ahead of it. */
  instantiated: UnloadedESM | null = null;
  /** The namespace object or `module.exports` of the last run that completed. */
  lastExports: any = null;
  /** Between `link` and the body: the namespace object that each import is bound to. */
  bound: any[] | null = null;
  /** Counts the loads of this record. A load that waited for an import checks it before it runs the body. */
  generation = 0;
  /** The promise of the load that `generation` counts, if that load did not complete at once. */
  loading: Promise<HMRModule> | null = null;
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
      return mod.esm ? requireESM(mod) : mod.cjs.exports;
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
    let found: ReturnType<typeof loadModuleAsync<true>>;
    try {
      found = loadModuleAsync(id, true, this);
    } catch (e) {
      // The module, or one that it imports, does not link or threw. `import()` gives a promise for that too.
      return Promise.reject(e);
    }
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
    if (isReactRefreshBoundary(this.namespace)) {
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
    mod.exports = mod.namespace = mod.execute = null;
    // A CommonJS module has no import statements.
    if (mod.instantiated !== null) markStaleImporters(mod, mod.instantiated, null);
    mod.instantiated = null;
    epoch++;
  }
  if (importer) {
    mod.importers.add(importer);
    if (hasStaleImporters) staleImporters.get(mod)?.delete(importer);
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

/** The loader found a module that loads or loaded. A `Pending` one is on the stack of this load: an import cycle. */
function reuse(mod: HMRModule, importer: HMRModule | null) {
  if (importer) {
    mod.importers.add(importer);
    if (hasStaleImporters) staleImporters.get(mod)?.delete(importer);
  }
  if (mod.state === State.Pending && mod.execute === null && mod.esm) link(mod);
  return mod;
}

// TODO: This function is currently recursive.
export function loadModuleSync(id: Id, isUserDynamic: boolean, importer: HMRModule | null): HMRModule {
  // First, try and re-use an existing module.
  let mod = registry.get(id);
  if (mod) {
    const { state } = mod;
    if (state === State.Error) throw mod.failure;
    if (state === State.Stale) {
      mod.state = State.Pending;
      mod.generation++;
      mod.loading = null;
      linkOnly.delete(mod);
      isUserDynamic = false;
    } else {
      return reuse(mod, importer);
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
    finishCommonJS(mod);
  } else {
    // ESM
    if (IS_BUN_DEVELOPMENT) assertUnloadedESM(loadOrEsmModule);
    if (loadOrEsmModule[ESMProps.isAsync]) {
      if (mod) abandon(mod);
      throw new AsyncImportError(id);
    }
    mod = prepareModule(mod, id, false, importer);

    let depsList: HMRModule[];
    try {
      depsList = parseEsmDependencies(mod, loadOrEsmModule[ESMProps.imports], loadModuleSync).list;
    } catch (e) {
      abandon(mod);
      throw e;
    }
    evaluate(mod, loadOrEsmModule, depsList);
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
      mod.generation++;
      mod.loading = null;
      linkOnly.delete(mod);
      isUserDynamic = false as IsUserDynamic;
    } else {
      return reuse(mod, importer);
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
    finishCommonJS(mod);
    return mod;
  } else {
    // ESM
    if (IS_BUN_DEVELOPMENT) assertUnloadedESM(loadOrEsmModule);

    mod = prepareModule(mod, id, false, importer);

    let list: (HMRModule | Promise<HMRModule>)[], isAsync: boolean;
    try {
      ({ list, isAsync } = parseEsmDependencies(mod, loadOrEsmModule[ESMProps.imports], loadModuleAsync<false>));
    } catch (e) {
      abandon(mod);
      throw e;
    }
    DEBUG.ASSERT(
      isAsync //
        ? list.some(x => x instanceof Promise)
        : list.every(x => x instanceof HMRModule),
    );

    // Running evaluate synchronously when there are no promises is
    // not a performance optimization but a behavioral correctness issue.
    let result: HMRModule | Promise<HMRModule>;
    if (!isAsync) {
      result = evaluate(
        mod,
        loadOrEsmModule,
        list as HMRModule[], // no promises as by assert above
      );
    } else {
      mod.state = State.Waiting;
      // A hot update can load the module again while this load waits. Then this load gives the result of that one.
      const { generation } = mod;
      const superseded = () => mod.loading ?? loadModuleAsync(id, false, null);
      const linked = linkEpoch;
      result = Promise.all(list).then(
        list => {
          if (mod.generation !== generation) return superseded();
          // Only when an import lost an export that this module names, or `unlinkAbove` made a module below it
          // stale: to instantiate the module again leaves the partners of an import cycle with the first instance.
          if (
            linkEpoch === linked ||
            (findUnlinkedImport(mod) === undefined && !list.some(dep => dep.state === State.Stale))
          ) {
            return evaluate(mod, loadOrEsmModule, list);
          }
          abandon(mod);
          return loadModuleAsync(id, false, null);
        },
        e => {
          if (mod.generation !== generation) return superseded();
          abandon(mod);
          throw e;
        },
      );
    }
    if (result !== mod) mod.loading = result as Promise<HMRModule>;
    return result;
  }
}

function finishCommonJS(mod: HMRModule) {
  mod.exports = null; // the ES view of the `module.exports` of an earlier run
  mod.state = State.Loaded;
  if (unboundCommonJS.size > 0 && unboundCommonJS.delete(mod)) bindLinkedImporters(mod);
  updateStarImporters(mod);
}

/** Calls the load function, which declares the module and gives back its body. `values` are the namespace objects of `imports`. */
function instantiate(mod: HMRModule, unloaded: UnloadedESM, imports: HMRModule[], values: any[]) {
  // An instantiation that did not complete. A partner of an import cycle that ran can hold its namespace object.
  const dropped = mod.namespace !== null && mod.exports === null;
  mod.namespace = mod.updateImport = null;
  mod.imports = values;
  const execute = unloaded[ESMProps.load](mod);
  mod.imports = imports;
  const previous = mod.instantiated;
  if (previous !== null && previous !== unloaded) markStaleImporters(mod, previous, unloaded);
  mod.instantiated = unloaded;
  const namespace = (mod.namespace ??= {});
  const { reexports } = mod;
  if (reexports !== null) {
    mod.reexports = null;
    defineReexports(namespace, reexports, imports);
  }
  if (mod.exports === null) {
    mod.exports = namespace;
    if (dropped) patchImporters(mod);
  }
  mod.execute = execute || noBody;
}

/** A hot update gave `mod` other code. See `staleImporters`. The loader has loaded the imports of `unloaded`. */
function markStaleImporters(mod: HMRModule, previous: UnloadedESM, unloaded: UnloadedESM | null) {
  const kept = new Set(staticImportsOf(unloaded ?? undefined));
  for (const id of staticImportsOf(previous)) {
    const dep = kept.has(id) ? undefined : registry.get(id);
    if (!dep) continue;
    let stale = staleImporters.get(dep);
    if (!stale) staleImporters.set(dep, (stale = new Set()));
    stale.add(mod);
    hasStaleImporters = true;
  }
}

/** Defines the exports of an ES module that are bindings of an import. See `HMRModule.reexports`. */
function defineReexports(namespace: any, reexports: (string | number | null)[], imports: HMRModule[]) {
  for (let i = 0; i < reexports.length; i += 3) {
    const from = imports[reexports[i + 1] as number];
    const name = reexports[i + 2] as string | null;
    Object.defineProperty(namespace, reexports[i] as string, {
      get: reexportGetter(from, name),
      enumerable: true,
      configurable: true,
    });
  }
}

/**
 * All re-exports share the inline cache for `exports[name]` below, which makes that read slow.
 * So in the browser the getter keeps the binding that it found, also through other re-exports.
 */
function reexportGetter(from: HMRModule, name: string | null) {
  if (name === null) {
    // A top-level await of `from` sets `exports` to `null`. Like the variable of an `import * as ns`, this keeps the
    // namespace object then, unless the wait was there first.
    const { state } = from;
    const keeps = from.exports !== null || state === State.Pending || state === State.Stale;
    return keeps ? () => getEsmExports(from) ?? from.namespace : () => getEsmExports(from);
  }
  let binding: Binding;
  let foundAt = -1;
  const find = () => {
    if (foundAt !== epoch) {
      if (from.state !== State.Loaded) return null;
      const exports = getEsmExports(from);
      const get = Object.getOwnPropertyDescriptor(exports, name)?.get;
      binding = (get && bindingFinders.get(get)?.()) ?? { get, value: get ? undefined : exports[name] };
      foundAt = epoch;
    }
    return binding;
  };
  const get = () => {
    if (side === "client" && (foundAt === epoch || find())) {
      return binding.get ? binding.get() : binding.value;
    }
    return getEsmExports(from)?.[name];
  };
  if (side === "client") bindingFinders.set(get, find);
  return get;
}

/** For an import cycle: instantiates each ES module that `root` reaches and that did not run, then binds their imports. */
function link(root: HMRModule) {
  const linked: HMRModule[] = [];
  const entered = new Set<HMRModule>([root]);
  const views = new Map<HMRModule, any>();
  const frame = (mod: HMRModule) => {
    const unloaded = unloadedModuleRegistry[mod.id] as UnloadedESM;
    return { mod, unloaded, deps: unloaded[ESMProps.imports], imports: [] as HMRModule[], i: 0 };
  };
  // Depth first in import order, as the loader goes. A module is instantiated after its imports and reads `hmr.imports`.
  const stack = [frame(root)];
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    const { mod, deps, imports } = top;
    if (top.i < deps.length) {
      const id = deps[top.i] as Id;
      top.i += 2 + (deps[top.i + 1] as number);
      const unloadedDep = unloadedModuleRegistry[id];
      if (!unloadedDep) throwNotFound(id, false);
      let dep = registry.get(id);
      if (!dep) {
        dep = prepareModule(dep, id, typeof unloadedDep === "function", mod);
        dep.state = State.Stale; // the loader evaluates it when it gets there
        linkOnly.add(dep);
      } else if (dep.state === State.Stale) {
        dep = prepareModule(dep, id, typeof unloadedDep === "function", mod);
      } else {
        dep.importers.add(mod);
        if (hasStaleImporters) staleImporters.get(dep)?.delete(mod);
      }
      imports.push(dep);
      if (
        dep.esm &&
        dep.execute === null &&
        !entered.has(dep) &&
        (dep.state === State.Stale || dep.state === State.Pending)
      ) {
        entered.add(dep);
        stack.push(frame(dep));
      }
      continue;
    }
    stack.pop();
    const values = imports.map(dep => linkedValue(dep, views));
    instantiate(mod, top.unloaded, imports, values);
    mod.bound = values;
    linked.push(mod);
  }
  for (const mod of linked) {
    const unloaded = unloadedModuleRegistry[mod.id] as UnloadedESM;
    if (unloaded[ESMProps.stars].length > 0) loadStarExports(mod, unloaded);
    const { updateImport } = mod;
    if (!updateImport) continue;
    const bound = mod.bound!;
    const imports = mod.imports as HMRModule[];
    for (let i = 0; i < imports.length; i++) {
      // An import that closes a circle had no namespace object when this module was instantiated.
      const { exports } = imports[i];
      if (bound[i] == null && exports !== null && imports[i].esm) updateImport[i]((bound[i] = exports));
    }
  }
}

/** What `link` binds an import to before the loader gets to it. */
function linkedValue(dep: HMRModule, views: Map<HMRModule, any>) {
  // `null` for a module that threw, that waits in a top-level await, or that closes a circle.
  if (dep.esm) return dep.exports;
  if (dep.state === State.Loaded) {
    if (!views.has(dep)) views.set(dep, peekEsmExports(dep));
    return views.get(dep);
  }
  // It did not run, or it runs now and its `module.exports` can still change.
  unboundCommonJS.add(dep);
  return dep.state === State.Pending ? toESM(dep) : undefined;
}

/** Binds a CommonJS module that completed to the importers that `link` instantiated before that. */
function bindLinkedImporters(mod: HMRModule) {
  const exports = peekEsmExports(mod);
  for (const importer of mod.importers) {
    const { bound, updateImport } = importer;
    if (bound === null || !updateImport) continue;
    const imports = importer.imports as HMRModule[];
    for (let index = imports.indexOf(mod); index !== -1; index = imports.indexOf(mod, index + 1)) {
      updateImport[index]((bound[index] = exports));
    }
  }
}

/** Runs the body of an ES module whose dependencies loaded. */
function evaluate(mod: HMRModule, unloaded: UnloadedESM, deps: HMRModule[]): HMRModule | Promise<HMRModule> {
  let namespace: any;
  try {
    if (hasUnlinkedInAwait) unlinkedInAwait.delete(mod);
    const { bound } = mod;
    if (bound === null) {
      instantiate(mod, unloaded, deps, deps.map(getEsmExports));
    } else {
      // `link` called the load function. The loader can have made another record or namespace object for an import since.
      mod.bound = null;
      mod.imports = deps;
      const { updateImport } = mod;
      if (updateImport) {
        for (let i = 0; i < deps.length; i++) {
          const value = getEsmExports(deps[i]);
          if (value !== bound[i]) updateImport[i](value);
        }
      }
    }
    namespace = mod.namespace;
    // If `link` got here first, this adds the names of the CommonJS modules, which exist only now.
    if (unloaded[ESMProps.stars].length > 0) loadStarExports(mod, unloaded);
    const shouldPatchImporters = !mod.selfAccept || mod.selfAccept === implicitAcceptFunction;
    const execute = mod.execute!;
    mod.execute = null;
    mod.state = State.Evaluating;
    const promise = execute();
    if (promise) {
      // A module that imports this one while it waits in a top-level await is not in a cycle with it: it reads `null`, as before.
      if (mod.exports === namespace) mod.exports = null;
      // A load that started later can stop before it instantiates the module: an import of the new code does not
      // link, or threw. Then `mod.namespace` is still of this evaluation, and its code is not what the bundle has.
      const { generation } = mod;
      const superseded = () => (mod.state === State.Stale ? loadModuleAsync(mod.id, false, null) : replacement(mod));
      return promise.then(
        () => {
          if (mod.generation !== generation) return superseded();
          // An entry of `unlinkedInAwait` is of the evaluation that `mod.namespace` is of.
          const unlinked = hasUnlinkedInAwait && mod.namespace === namespace ? unlinkedInAwait.get(mod) : undefined;
          if (!unlinked) return finishEvaluation(mod, namespace, shouldPatchImporters);
          unlinkedInAwait.delete(mod);
          // The next load runs the module again, and links it. Before that, what the body asked to dispose of.
          const disposing = mod.onDispose ? disposeAndSettle(new Set([mod])) : undefined;
          mod.state = State.Stale;
          const next = () => {
            // Another load of the module started while the callbacks ran.
            if (mod.state !== State.Stale) return replacement(mod);
            if (findUnlinkedImport(unlinked.broken) !== undefined) throw unlinked.error;
            // A later update gave the export back. The body ran with the exports from before that.
            return loadModuleAsync(mod.id, false, null);
          };
          return disposing ? disposing.then(next) : next();
        },
        e => {
          if (mod.generation !== generation) return superseded();
          if (mod.namespace !== namespace) return replacement(mod);
          if (hasUnlinkedInAwait) unlinkedInAwait.delete(mod);
          return failEvaluation(mod, namespace, e);
        },
      );
    }
    return finishEvaluation(mod, namespace, shouldPatchImporters);
  } catch (e) {
    failEvaluation(mod, namespace ?? mod.namespace, e);
  }
}

/** `namespace` is of the evaluation that completed. A hot update can have started another one for the module since. */
function finishEvaluation(
  mod: HMRModule,
  namespace: any,
  shouldPatchImporters: boolean,
): HMRModule | Promise<HMRModule> {
  if (mod.namespace !== namespace) return replacement(mod);
  mod.exports = namespace;
  mod.cjs = null;
  mod.state = State.Loaded;
  updateStarImporters(mod);
  if (shouldPatchImporters) patchImporters(mod);
  return mod;
}

/** What an evaluation gives its importers when a hot update started another one for the module meanwhile. */
function replacement(mod: HMRModule): HMRModule | Promise<HMRModule> {
  if (mod.state === State.Error) throw mod.failure;
  return mod.loading ?? mod;
}

/** The load function or the body threw. The next load throws the same error, unless it is a link error. */
function failEvaluation(mod: HMRModule, namespace: any, e: unknown): never {
  if (mod.namespace === namespace) {
    // The body got the link error of a module from `import()` or `require()`. It is not an error of this module:
    // as after `abandon`, the next load runs it again, and that module links then or throws again.
    if (typeof e === "object" && e !== null && linkErrors.has(e)) {
      mod.state = State.Stale;
      // The body runs again from the top. First what it asked to dispose of before it got the error.
      if (mod.onDispose) disposeAndSettle(new Set([mod]));
    } else {
      mod.state = State.Error;
      mod.failure = e;
    }
    mod.execute = mod.bound = null;
    // Importers read the namespace of the evaluation before this one, if there is one.
    if (mod.exports === namespace) {
      mod.exports = mod.cjs = null;
      epoch++;
    }
  }
  throw e;
}

/** A dependency threw before the body ran, so the next load evaluates the module again. */
function abandon(mod: HMRModule) {
  mod.state = State.Stale;
  if (mod.execute !== null) unlink(mod);
}

/** Drops what `link` made for `root`, and for the modules below it that the loader did not get to. */
function unlink(root: HMRModule) {
  const queue = [root];
  let mod: HMRModule | undefined;
  while ((mod = queue.pop())) {
    mod.execute = mod.bound = null;
    if (mod.exports === mod.namespace) mod.exports = mod.cjs = null;
    const imports = mod.imports as HMRModule[];
    for (const dep of imports) {
      if (dep.state === State.Stale && dep.execute !== null) queue.push(dep);
    }
    if (mod !== root && linkOnly.delete(mod)) {
      registry.delete(mod.id);
      for (const dep of imports) dep.importers.delete(mod);
    }
  }
}

function noBody() {}

/** The names of a CommonJS module exist once it ran, so `evaluate` calls this again after `link`. */
function loadStarExports(mod: HMRModule, unloaded: UnloadedESM) {
  if (side === "server") {
    for (const star of unloaded[ESMProps.stars]) {
      // "" is an `export *` of a module that the bundle leaves out.
      if (star && !unloadedModuleRegistry[star]) starBuiltins.set(star, mod.builtin(star));
    }
  }
  defineStarExports(mod);
}

/** A module that waits for a top-level await of an import is not instantiated yet. */
function definitionOf(mod: HMRModule | undefined) {
  const definition = mod?.esm && (mod.instantiated ?? unloadedModuleRegistry[mod.id]);
  return Array.isArray(definition) ? definition : null;
}

/** The modules that `mod` reaches through `export *`. For a name that two have, the later one wins. */
function starSources(mod: HMRModule): Id[] {
  const sources = new Set<Id>();
  const stack = [...mod.instantiated![ESMProps.stars]];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === mod.id || sources.has(id)) continue;
    sources.add(id);
    const definition = definitionOf(registry.get(id));
    if (definition) stack.push(...definition[ESMProps.stars]);
  }
  return [...sources].reverse();
}

/** Implements `export * from`, for all names or for `only`. A getter reads the module that declares the name, never another barrel. */
function defineStarExports(mod: HMRModule, only?: string[]) {
  const wanted = only && new Set(only);
  const getters = new Map<string, () => any>();
  const add = (name: string, get: () => any, source: HMRModule | null) => {
    const earlier = getters.get(name);
    if (earlier) get = unlessCircular(get, earlier);
    starGetters.set(get, earlier ? null : source);
    getters.set(name, get);
  };
  const namesOf = (exports: any) =>
    only?.filter(name => Object.prototype.propertyIsEnumerable.call(exports, name)) ?? Object.keys(exports);
  for (const id of starSources(mod)) {
    const source = registry.get(id);
    const definition = definitionOf(source);
    if (!source) {
      const builtin = starBuiltins.get(id);
      if (builtin) for (const name of namesOf(builtin)) add(name, () => builtin[name], null);
    } else if (definition) {
      for (const name of definition[ESMProps.exports]) {
        if (!wanted || wanted.has(name)) add(name, reexportGetter(source, name), source);
      }
    } else if (!source.esm || source.exports) {
      for (const name of namesOf(peekEsmExports(source))) {
        // The `name` and `length` of a function do not hide an export.
        const desc = getters.has(name) && Object.getOwnPropertyDescriptor(source.cjs?.exports ?? {}, name);
        if (!desc || desc.enumerable) add(name, reexportGetter(source, name), source);
      }
    }
  }

  const { namespace } = mod;
  // Own exports win (the body adds some later).
  for (const name of mod.instantiated![ESMProps.exports]) getters.delete(name);
  for (const name of only ?? Object.keys(namespace)) {
    const desc = Object.getOwnPropertyDescriptor(namespace, name);
    if (!desc) continue;
    const source = starGetters.get(desc.get!);
    // A getter that reads the same binding stays: to redefine it makes each read of the namespace object slow.
    if (source === undefined || (source && source === starGetters.get(getters.get(name)!))) getters.delete(name);
    else if (!getters.has(name)) Reflect.deleteProperty(namespace, name);
  }
  for (const [name, get] of getters) {
    Reflect.defineProperty(namespace, name, { get, enumerable: true, configurable: true });
  }
  if (mod.cjs && mod.exports === namespace) forwardNames(mod.cjs, namespace, getters.keys());
}

/** Of two star imports with one name, the later one can be a re-export of that name from this module. */
function unlessCircular(get: () => any, fallback: () => any) {
  let isReading = false;
  return () => {
    if (isReading) return fallback();
    isReading = true;
    try {
      return get();
    } finally {
      isReading = false;
    }
  };
}

/** `mod` completed, in a hot update or a cycle. The modules that already ran their `export *` of it get the names it has now. */
function updateStarImporters(mod: HMRModule) {
  const previous = mod.lastExports;
  mod.lastExports = mod.esm ? mod.exports : mod.cjs.exports;
  const barrels = findStarImporters(mod);
  epoch++;
  if (!barrels) return;
  const only = previous
    ? [...new Set(["default", ...Object.getOwnPropertyNames(previous), ...Object.keys(peekEsmExports(mod))])]
    : undefined;
  for (const barrel of barrels) {
    defineStarExports(barrel, only);
    findStarImporters(barrel, barrels);
  }
}

function findStarImporters(mod: HMRModule, found?: Set<HMRModule>) {
  for (const importer of mod.importers) {
    if (!importer.esm || (importer.state !== State.Loaded && importer.state !== State.Evaluating)) continue;
    if (importer.instantiated?.[ESMProps.stars].includes(mod.id)) (found ??= new Set()).add(importer);
  }
  return found;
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
    const namesEnd = i + 2 + (deps[i + 1] as number);
    DEBUG.ASSERT(typeof deps[i + 1] === "number");
    const unloaded = unloadedModuleRegistry[dep];
    if (!unloaded) throwNotFound(dep, false);
    // As a linker does, before the import runs. The names of a CommonJS module exist once it ran.
    if (Array.isArray(unloaded)) {
      const missing = findMissingExport(unloaded, dep, deps, i + 2, namesEnd);
      if (missing !== undefined) {
        noteLinkFailure(parent, dep);
        throw missingExportError(parent.id, dep, missing);
      }
    }
    i = namesEnd;

    const promiseOrModule = enqueueModuleLoad(dep, false, parent);
    list.push(promiseOrModule);
    isAsync ||= promiseOrModule instanceof Promise;
  }
  return { list, isAsync };
}

function getEsmExports(m: HMRModule) {
  return m.esm ? m.exports : (m.exports ??= toESM(m));
}

/** Does not fix the names of a CommonJS module: until its first importer runs, other modules can add to them. */
function peekEsmExports(m: HMRModule) {
  return m.esm ? m.exports : (m.exports ?? toESM(m));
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
  const load = (mod: HMRModule) => () => {
    if (!source.module) throw source.failure ?? new Error(`Cannot load the source of "${id}" while it is compiled.`);
    mod.namespace.default = source.module;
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
  toAccept: { cb: HotAccept; key: Id; importer: HMRModule }[];
  toDispose: Set<HMRModule>;
  /** Updated modules with a path to a root that nothing on it accepts. */
  failures: Set<Id> | null;
}

/** `import.meta.hot.accept` names the source of a file by that file. */
function acceptedIdOf(id: Id): Id {
  return id.startsWith(sourceIdPrefix) ? id.slice(sourceIdPrefix.length) : id;
}

/** Also moves the source map of each updated module to `sourceMapId`, and lets modules that have `data` accept. */
function findBoundaries(modules: Record<Id, UnloadedModule>, sourceMapId: SourceMapURL | undefined): HotUpdate {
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
    const queue: HMRModule[] = [];
    if (existing) {
      if (linkOnly.has(existing)) {
        // It did not run. The loader instantiates the new code when it gets there.
        if (existing.execute !== null) unlink(existing);
      } else {
        toReload.add(existing);
        queue.push(existing);
      }
    }
    // After the modules that loaded `key`: the walk ends at a root that does not accept.
    const unlinked = linkFailures.size > 0 ? takeLinkFailures(key) : undefined;
    if (unlinked) for (const importer of unlinked) rerunAbove(importer, toDispose);
    let boundary = key;

    // Discover all HMR boundaries
    const visited = new Set<HMRModule>(queue);
    while (true) {
      let mod = queue.shift();
      if (!mod) {
        mod = unlinked?.pop();
        if (!mod) break;
        if (visited.has(mod)) continue;
        visited.add(mod);
        boundary = mod.id;
      }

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
        failures.add(boundary);
        continue outer;
      }

      for (const importer of mod.importers) {
        const cb = importer.depAccepts?.[acceptedIdOf(key)];
        if (cb) {
          toAccept.push({ cb, key, importer });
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
    // `link` instantiated it from the code that this update replaces.
    if (mod.execute !== null) unlink(mod);
    const { selfAccept, depAccepts } = mod;
    mod.selfAccept = null;
    mod.depAccepts = null;
    // It did not run, so it accepts the next update as it did this one.
    const keepOrphan = () => {
      mod.selfAccept = selfAccept;
      mod.depAccepts = depAccepts;
    };

    let modOrPromise: HMRModule | Promise<HMRModule>;
    try {
      modOrPromise = loadModuleAsync(mod.id, false, null);
    } catch (e) {
      if (isLinkErrorOfOrphan(mod, e)) {
        keepOrphan();
        continue;
      }
      unlinkAboveFailed(mod, e);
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
        (modOrPromise as Promise<HMRModule>).then(
          mod => {
            if (selfAccept) {
              selfAccept(getEsmExports(mod));
            }
            return mod;
          },
          e => {
            if (isLinkErrorOfOrphan(mod, e)) {
              keepOrphan();
              return mod;
            }
            unlinkAboveFailed(mod, e);
            throw e;
          },
        ),
      );
    }
  }
  return promises;
}

function sameNames(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Called before `modules` replace what the registry has. Returns the loaded modules whose importers can now name an
 * export that is gone: an ES module with fewer export names, with other `export *` sources, or that was CommonJS.
 */
function findNarrowedModules(modules: Record<Id, UnloadedModule>): Set<HMRModule> | undefined {
  let narrowed: Set<HMRModule> | undefined;
  for (const id of Object.keys(modules)) {
    const before: UnloadedModule | undefined = unloadedModuleRegistry[id];
    const after = modules[id];
    const wasEsm = Array.isArray(before);
    const isEsm = Array.isArray(after);
    if (!wasEsm && !isEsm) continue;
    // A module that the bundle did not have has no importers.
    let isNarrowed = isEsm && before !== undefined;
    if (wasEsm && isEsm) {
      const sameStars = sameNames(before[ESMProps.stars], after[ESMProps.stars]);
      if (sameStars && sameNames(before[ESMProps.exports], after[ESMProps.exports])) continue;
      const names = new Set(after[ESMProps.exports]);
      isNarrowed = !sameStars || before[ESMProps.exports].some(name => !names.has(name));
    }
    staticExports.clear();
    if (!isNarrowed) continue;
    linkEpoch++;
    const mod = registry.get(id);
    if (mod && mod.importers.size > 0) (narrowed ??= new Set()).add(mod);
  }
  return narrowed;
}

/**
 * A hot update runs the modules of `toReload` and only binds their other importers to the new exports. An importer that
 * names an export that is gone keeps the exports it has, and the next load runs it and the modules above it again:
 * that load throws. Returns the error for the first one that the runtime can reach.
 */
function unlinkBrokenImporters(
  narrowed: Set<HMRModule>,
  toReload: Set<HMRModule>,
  toDispose: Set<HMRModule>,
): SyntaxError | undefined {
  let error: SyntaxError | undefined;
  // An `export *` forwards the names. The set grows while the loop runs.
  for (const source of narrowed) {
    findStarImporters(source, narrowed);
    const unloaded = unloadedModuleRegistry[source.id];
    if (!Array.isArray(unloaded)) continue;
    for (const importer of source.importers) {
      const deps = importer.instantiated?.[ESMProps.imports];
      const { state } = importer;
      // The loader links the modules that it runs.
      if (!deps || (state !== State.Loaded && state !== State.Evaluating) || toReload.has(importer)) continue;
      for (let i = 0; i < deps.length;) {
        const namesEnd = i + 2 + (deps[i + 1] as number);
        const missing =
          deps[i] === source.id ? findMissingExport(unloaded, source.id, deps, i + 2, namesEnd) : undefined;
        if (missing !== undefined) {
          const linkError = missingExportError(importer.id, source.id, missing);
          importer.updateImport = null;
          if (unlinkAbove(importer, linkError, toDispose)) error ??= linkError;
          break;
        }
        i = namesEnd;
      }
    }
  }
  return error;
}

/**
 * Makes `broken` and the modules above it run again at the next load. One that waits in a top-level await throws
 * `linkError` when its body completes. Returns whether a module of `roots` is above: a file that no page or route
 * imports now stays in the registry.
 */
function unlinkAbove(broken: HMRModule, linkError: SyntaxError, toDispose: Set<HMRModule>): boolean {
  let isReachable = false;
  const above = new Set([broken]);
  for (const mod of above) {
    isReachable ||= roots.has(mod.id);
    const { state } = mod;
    if (state === State.Loaded) mod.state = State.Stale;
    else if (state === State.Evaluating) {
      unlinkedInAwait.set(mod, { error: linkError, broken });
      hasUnlinkedInAwait = true;
    }
    // A load that waits for an import checks its link when the import has loaded: see `linkEpoch`.
    if ((state === State.Loaded || state === State.Evaluating) && mod.onDispose) toDispose.add(mod);
    for (const importer of mod.importers) {
      if (importsNow(importer, mod)) above.add(importer);
    }
  }
  return isReachable;
}

/**
 * A module that the update ran does not link, so it has the exports of its earlier code. The modules above it run
 * again at the next load, which throws `error` until the link holds.
 */
function unlinkAboveFailed(mod: HMRModule, error: unknown) {
  if (typeof error !== "object" || error === null || !linkErrors.has(error)) return;
  const toDispose = new Set<HMRModule>();
  unlinkAbove(mod, error as SyntaxError, toDispose);
  // A load above `mod` that waits for another import sees that `mod` is stale.
  linkEpoch++;
  if (toDispose.size > 0) disposeAndSettle(toDispose);
}

/** Runs the dispose callbacks outside the dispose step of a hot update. The promise does not reject. */
function disposeAndSettle(toDispose: Set<HMRModule>): Promise<void> {
  let promises: Promise<void>[];
  try {
    promises = disposeModules(toDispose);
  } catch (e) {
    promises = [Promise.reject(e)];
  }
  return Promise.allSettled(promises).then(results => {
    for (const result of results) {
      if (result.status === "rejected") console.error(result.reason);
    }
  });
}

/** Called when modules are replaced. */
export async function replaceModules(modules: Record<Id, UnloadedModule>, sourceMapId?: SourceMapURL) {
  const narrowed = findNarrowedModules(modules);
  Object.assign(unloadedModuleRegistry, modules);

  compileModuleSources(modules);
  const compiling = waitForModuleSources();
  if (compiling) await compiling;

  emitEvent("bun:beforeUpdate", null);

  const { toReload, toAccept, toDispose, failures } = findBoundaries(modules, sourceMapId);

  // If roots were hit, print a nice message before reloading.
  if (failures) reportFailures(failures);

  const linkError = narrowed && unlinkBrokenImporters(narrowed, toReload, toDispose);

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
  for (const { cb: cbEntry, key, importer } of toAccept) {
    // `unlinkBrokenImporters` left it with the exports that have the name. The next load runs it again.
    if (linkError && importer.state === State.Stale) continue;
    const { cb: cbFn, modules, single } = cbEntry;
    cbFn(single ? getEsmExports(registry.get(key)!) : createAcceptArray(modules, key));
  }

  if (refreshRuntime) {
    refreshRuntime.performReactRefresh();
  }

  emitEvent("bun:afterUpdate", null);

  // The rest of the update is in place. The server goes on with it, and the page loads again.
  if (linkError) throw linkError;
}

function patchImporters(mod: HMRModule) {
  const { importers } = mod;
  const exports = getEsmExports(mod);
  for (const importer of importers) {
    const { bound, updateImport } = importer;
    if (!importer.esm || !updateImport) continue;
    const imports = importer.imports!;
    // No entry: require or dynamic import. Two: one of the import statements has a `type` attribute.
    for (let index = imports.indexOf(mod); index !== -1; index = imports.indexOf(mod, index + 1)) {
      if (bound !== null) {
        if (bound[index] === exports) continue;
        bound[index] = exports;
      }
      updateImport[index](exports);
    }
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

/** See `runtime.js`'s `__toCommonJS`. */
function requireESM(mod: HMRModule) {
  const from = mod.exports ?? {};
  if (Object.prototype.hasOwnProperty.call(from, "module.exports")) {
    const value = from["module.exports"];
    // In an import cycle the key is there before the body gives it a value.
    if (value !== undefined || mod.state === State.Loaded) return value;
  }
  if (!mod.cjs) {
    mod.cjs = Object.defineProperty({}, "__esModule", { value: true });
    forwardNames(mod.cjs, from, Object.getOwnPropertyNames(from));
  }
  return mod.cjs;
}

function forwardNames(to: any, from: any, names: Iterable<string>) {
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(to, name)) continue;
    const enumerable = Object.prototype.propertyIsEnumerable.call(from, name);
    Reflect.defineProperty(to, name, { get: () => from[name], enumerable });
  }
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
  module.state = State.Loaded;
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
    if (desc && desc.get && !starGetters.has(desc.get)) {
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
