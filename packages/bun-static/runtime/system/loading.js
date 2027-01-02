// Requests for modules that the program does not have, and node:module. Many packages try for an optional one.

const ENDINGS = ["", ".tsx", ".jsx", ".mts", ".ts", ".mjs", ".js", ".cts", ".cjs", ".json", ".node"];
const PACKAGE = /^(@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*(?=$|(\/\w[\w.-]*)+$)/;

class ResolveMessage extends Error {
  #specifier;
  #referrer;
  #kind;
  constructor(specifier, referrer, kind) {
    super(
      kind === "import-statement"
        ? `Cannot find package '${PACKAGE.exec(specifier)[0]}' imported from ${referrer}`
        : `Cannot find module '${specifier}'\nRequire stack:\n- ${referrer}`,
    );
    [this.#specifier, this.#referrer, this.#kind] = [specifier, referrer, kind];
    Object.defineProperty(this, "stack", {
      __proto__: null,
      value: this.toString(),
      writable: true,
      configurable: true,
    });
    const code = kind === "import-statement" ? "ERR_MODULE_NOT_FOUND" : "MODULE_NOT_FOUND";
    for (const [key, value] of Object.entries({ code, message: this.message }))
      Object.defineProperty(this, key, {
        __proto__: null,
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
  }
  static {
    $loggedTextOf = error =>
      #kind in error &&
      `Cannot find ${error.#specifier.includes("/") ? "module" : "package"} '${error.#specifier}' from '${error.#referrer}'`;
  }
  get specifier() {
    return this.#specifier;
  }
  get referrer() {
    return this.#referrer;
  }
  get importKind() {
    return this.#kind;
  }
  get requireStack() {
    return this.#kind === "import-statement" ? undefined : [this.#referrer];
  }
  get level() {
    return "error";
  }
  get position() {
    return null;
  }
  get line() {
    return 0;
  }
  get column() {
    return 0;
  }
  toJSON() {
    const { name, position, message, level, specifier, importKind, referrer } = this;
    return { name, position, message, level, specifier, importKind, referrer };
  }
  toString() {
    return `ResolveMessage: ${this.message}`;
  }
  [Symbol.toPrimitive](hint) {
    return hint === "number" ? null : this.toString();
  }
}
for (const key of Object.getOwnPropertyNames(ResolveMessage.prototype))
  if (key !== "constructor") Object.defineProperty(ResolveMessage.prototype, key, { enumerable: true });
Object.setPrototypeOf(ResolveMessage.prototype, globalThis.ResolveMessage.prototype);
Object.defineProperty(ResolveMessage.prototype, "name", {
  value: "ResolveMessage",
  writable: true,
  configurable: true,
});

/** Whether it names a package that is in none of the places where Bun would look. Only the engine can have plugins. */
function isAbsent(specifier, referrer) {
  const name = typeof specifier === "string" && specifier.length < 200 && PACKAGE.exec(specifier)?.[0];
  if (!name || $prelude.engineLeads() || process.env.NODE_PATH || $sys.moduleIsHardcoded(specifier)) return false;
  const start = referrer.startsWith("/$bunfs/") ? $prelude.directory() : referrer;
  if (!start) return false;
  const places = ["/.node_modules", "/.node_libraries"].map(place => process.env.HOME + place);
  places.push(require("node:path").resolve(process.execPath, "../../lib/node"));
  for (const steps = start.split("/"); steps.length; steps.pop()) places.push(`${steps.join("/")}/node_modules`);
  const lacks = place => ENDINGS.every(ending => $sys.moduleIsMissing(`${place}/${name}${ending}`));
  return places.every(place => $sys.moduleIsMissing(place) || lacks(place));
}
function errorIfAbsent(specifier, kind, referrer = import.meta.path) {
  if (isAbsent(specifier, referrer)) return new ResolveMessage(specifier, referrer, kind);
}
function refuseIfAbsent(...args) {
  const error = errorIfAbsent(...args);
  if (error) throw error;
}

const BUILTINS = $data.builtinModules;
/** The "resolve" of a "require". "real" returns the engine's "require". */
function resolverFor(referrer, real) {
  function resolve(...args) {
    const [name, options] = args;
    const isOfNode =
      typeof name === "string" && !$prelude.engineLeads() && BUILTINS.includes(name.replace(/^node:/, ""));
    if (isOfNode && $sys.moduleIsHardcoded(`node:${name.replace(/^node:/, "")}`)) return name;
    if (options === undefined) refuseIfAbsent(name, "require-resolve", referrer);
    return real().resolve(...args);
  }
  resolve.paths = (...args) => real().resolve.paths(...args);
  return resolve;
}

$provide("node:module.createRequire", function createRequire(given) {
  let made;
  const real = () => (made ??= $prelude.original("node:module.createRequire")(given));
  const text = typeof given === "string" || given instanceof URL ? `${given}` : "";
  const path = /^(file:\/\/)?((\/[^\0/%?#\\.][^\0/%?#\\]*)*\/?)$/.exec(text)?.[2];
  // It may be refused.
  if (!path) real();
  return requireFor(path?.endsWith("/") ? `${path}noop.js` : path, real);
});
/** The engine's "require", which "real" returns, has other built-in modules than the program imports. */
function requireFor(referrer, real) {
  const load = (...args) =>
    (typeof args[0] === "string" && $prelude.knownModule(args[0])) ||
    (refuseIfAbsent(args[0], "require-call", referrer), real()(...args));
  load.resolve = resolverFor(referrer, real);
  const above = Object.create(Function.prototype);
  for (const key of ["cache", "extensions", "main"]) {
    const get = () => (key === "cache" ? cacheOf(real) : real()[key]);
    const set = value =>
      key === "main"
        ? void (real().main = value)
        : void Object.defineProperty(load, key, { value, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(above, key, { __proto__: null, get, set, enumerable: true, configurable: true });
  }
  Object.defineProperties(load, {
    name: { __proto__: null, value: "bound require" },
    length: { __proto__: null, value: 1 },
  });
  return Object.setPrototypeOf(load, above);
}
$provideLazily("node:module.builtinModules", () => [...BUILTINS]);
$provide("node:module.syncBuiltinESMExports", function syncBuiltinESMExports() {
  $prelude.syncExports();
  if ($prelude.engineLeads()) $inEngine("node:module.syncBuiltinESMExports")();
});
$provide("node:module.isBuiltin", function isBuiltin(name) {
  return typeof name === "string" && $sys.moduleIsBuiltin(name);
});
$provide("process.getBuiltinModule", function getBuiltinModule(name) {
  if (typeof name !== "string") return $prelude.engine("module", name);
  const isOfBun = () => $sys.moduleIsBuiltin(name) || $sys.moduleIsHardcoded(name);
  return $prelude.knownModule(name) ?? (isOfBun() ? $prelude.engine("module", name) : undefined);
});

/** The whole of import.meta, which packages test for and pass around. As in Bun, its members are not its own properties. */
function newMeta() {
  let made, load;
  const real = () => (made ??= $prelude.engine("meta"));
  const members = {
    __proto__: null,
    url: import.meta.url,
    dir: import.meta.dir,
    dirname: import.meta.dirname,
    file: import.meta.file,
    filename: import.meta.filename,
    path: import.meta.path,
    main: true,
    resolve: (...args) => real().resolve(...args),
    resolveSync: (...args) => real().resolveSync(...args),
    get env() {
      return process.env;
    },
    get require() {
      return (load ??= requireFor(import.meta.path, () => real().require));
    },
  };
  const added = Object.create(null, {
    [Symbol.toStringTag]: { __proto__: null, value: "ImportMeta", configurable: true },
  });
  const holderOf = key =>
    key in added ? added : key in members ? members : $prelude.engineLeads() ? real() : Object.prototype;
  return new Proxy(added, {
    __proto__: null,
    get: (_, key) => holderOf(key)[key],
    has: (_, key) => key in holderOf(key),
    ownKeys: () => Reflect.ownKeys(added).filter(key => key !== Symbol.toStringTag || !Object.isExtensible(added)),
  });
}

let extensions;
/** Packages add loaders to "require.extensions", which only the engine would ever call. */
function newExtensions() {
  const real = () => $prelude.engine("require").extensions;
  const traps = { __proto__: null };
  for (const name of Object.getOwnPropertyNames(Reflect)) traps[name] = (_, ...args) => Reflect[name](real(), ...args);
  traps.get = (_, key) => real()[key];
  traps.set = (_, key, load) =>
    typeof key === "string" && key[0] === "." ? ($prelude.addLoader(key, load), true) : Reflect.set(real(), key, load);
  return new Proxy({}, traps);
}

/** Stands in for "require.cache". Packages look into it, and it is empty as long as the engine has loaded nothing. */
function newCache() {
  const traps = { __proto__: null };
  for (const name of Object.getOwnPropertyNames(Reflect)) {
    const addsNothing = ["get", "has", "deleteProperty", "ownKeys", "getOwnPropertyDescriptor"].includes(name);
    traps[name] = (_, key, value) => {
      const isAbsent = addsNothing && !$prelude.engineLeads() && key !== import.meta.path;
      const empty = name === "get" ? Object.prototype : { __proto__: null };
      const holder = isAbsent ? empty : $prelude.engine("moduleCache");
      return name === "get" ? holder[key] : Reflect[name](holder, key, value);
    };
  }
  traps.getPrototypeOf = () => null;
  return new Proxy({ [Symbol.for("nodejs.util.inspect.custom")]: () => ({ ...cache }) }, traps);
}
let cache;
/** "real" returns the engine's "require". */
function cacheOf(real) {
  if (!$prelude.engineLeads() && !$prelude.namesCache()) return (cache ??= newCache());
  const found = real().cache;
  return cache && found === $prelude.engine("moduleCache") ? cache : found;
}

module.exports = {
  cache: () => cacheOf(() => $prelude.engine("require")),
  extensions: () => (extensions ??= newExtensions()),
  newMeta,
  errorIfAbsent,
  refuseIfAbsent,
  resolve: resolverFor(import.meta.path, () => $prelude.engine("require")),
};
