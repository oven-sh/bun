// The start of the module that registry.rs writes. No export of a copy passes through these classes: the analysis of the
// program would take it for any export of any copy.
const local = new $ThreadLocal();

// The analysis loses sight of what a ThreadLocal holds, but not of its private fields.
class Holder {
  #loads = createRegistry();
  static loads(holder) {
    return holder.#loads;
  }
}

function loadsOfThread() {
  return Holder.loads((local.value ??= new Holder()));
}

export function never() {
  return false;
}

// What the JSX of a factory imports in place of the shared package. Nothing reads them.
export let jsx, jsxs, jsxDEV, Fragment, createElement;

// A package may patch a built-in module while it loads, so the copies of an installed file take turns.
function runBody(installedFile, run) {
  if (installedFile === undefined) run();
  else $withModuleClaim(run, installedFile);
}

class CommonJS {
  constructor(file, run) {
    let hasBegun = false;
    this.step = () => {
      if (hasBegun) return;
      hasBegun = true;
      let hasEnded = false;
      try {
        runBody(file, run);
        hasEnded = true;
      } finally {
        hasBegun = hasEnded;
      }
    };
  }
  collect() {}
  link() {}
  evaluate() {
    $withModuleClaim(this.step, this);
  }
}

class Module {
  body = undefined;
  hasBegun = false;
  hasEnded = false;
  pending = undefined;
  failure = undefined;

  // `instantiate` returns a generator that yields once its functions exist. `cycle` is one object for a cycle of imports.
  constructor(file, instantiate, requests, cycle, awaits, importShared, addStarNames) {
    this.requests = requests;
    this.cycle = cycle;
    this.importShared = importShared;
    this.linkStep = () => {
      if (this.body !== undefined) return;
      const body = instantiate();
      body.next();
      this.body = body;
    };
    const run = () => {
      addStarNames?.();
      let result;
      runBody(file, () => void (result = this.body.next()));
      return awaits ? result : undefined;
    };
    this.step = () => {
      if (this.hasBegun) return;
      this.hasBegun = true;
      if (cycle !== undefined) cycle.root ??= this;
      try {
        const awaited = [];
        for (const request of requests()) {
          const pending = request.evaluate(cycle);
          if (pending !== undefined) awaited.push(pending);
        }
        const pending = awaited.length === 0 ? run() : Promise.all(awaited).then(run);
        this.pending = pending;
        this.hasEnded = pending === undefined;
        pending?.then(
          () => void (this.pending = undefined),
          error => void (this.failure = { error }),
        );
      } catch (error) {
        this.failure = { error };
      }
    };
  }
  collect(unlinked) {
    if (this.body === undefined) unlinked.add(this);
  }
  link() {
    for (const module of findUnlinked(this)) $withModuleClaim(module.linkStep, module.linkStep);
  }
  // Returns a promise if it has not ended.
  evaluate(cycleOfImporter) {
    if (this.body === undefined) this.link();
    $withModuleClaim(this.step, this);
    const { failure, pending } = this.cycle === cycleOfImporter ? this : (this.cycle?.root ?? this);
    if (failure !== undefined) throw failure.error;
    return pending;
  }
}

function findUnlinked(root) {
  const unlinked = new Set();
  root.collect(unlinked);
  for (const module of unlinked) for (const request of module.requests()) request.collect(unlinked);
  return unlinked;
}

async function importModule(module) {
  await undefined;
  for (const { importShared } of findUnlinked(module)) if (importShared !== undefined) await importShared();
  module.link();
  // The `yield` of an async generator takes a turn.
  await undefined;
  await module.evaluate();
}

function requireModule(module, path) {
  if (module.evaluate() === undefined) return;
  throw new TypeError(`require() async module "${path}" is unsupported. use "await import()" instead.`);
}

function missingExport(name, path) {
  throw new SyntaxError(`Export named '${name}' not found in module '${path}'.`);
}

function finishNamespace(namespace) {
  Object.defineProperty(namespace, Symbol.toStringTag, { value: "Module" });
  Object.seal(namespace);
}

function addNames(namespace, source) {
  for (const name of Object.keys(source)) {
    if (name === "default" || Object.hasOwn(namespace, name)) continue;
    Object.defineProperty(namespace, name, { get: () => source[name], enumerable: true });
  }
}

function namespaceOfExports(exports, defaultExport, hasMarker) {
  const namespace = { __proto__: null };
  const names = Object(exports) === exports ? Object.getOwnPropertyNames(exports) : [];
  for (const name of [...names, "default"].sort()) {
    if (name === "default") {
      namespace.default = defaultExport;
    } else if (name !== "constructor" && !(hasMarker && name === "__esModule")) {
      const { enumerable, get } = Object.getOwnPropertyDescriptor(exports, name);
      if (!enumerable && get !== undefined) continue;
      try {
        namespace[name] = exports[name];
      } catch {
        namespace[name] = undefined;
      }
    }
  }
  finishNamespace(namespace);
  return Object.freeze(namespace);
}
