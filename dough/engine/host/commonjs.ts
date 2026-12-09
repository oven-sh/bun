"use dough";
// `module`, `require` and what node:module changes about them
import { EMPTY, fixed, stackGuard, weak } from "dough";
import * as E from "../index.ts";
import { Args, JSArray, JSObject, Loose, O, P, Prop, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { registeredSymbol } from "../builtins/symbol.ts";
import { Attribute } from "../web/dom-exception.ts";
import { asksFrom, handsTo, importsCommonJS, looksForRequired, requireReady, usesField } from "./ahead.ts";
import { isListFull, outOfMemory } from "./limits.ts";
import { builtin } from "./builtins.ts";
import { carried, isStandalone } from "./carried.ts";
import { hooks } from "./diagnostics.ts";
import { currentSpace, home, Space, testFile } from "./graphs.ts";
import { compileText, evaluateTyped, fetchFor, hasExtensionOfCode, mainPath, requireModule, rewriting } from "./loader.ts";
import { keyOfBuiltin, nameOfBuiltin, searchPaths } from "./resolve.ts";
import { admits, compiled, isBeyondHooks, isHidden, isOutside, isOutsideRunning, unitAt } from "./compiled.ts";
import { Named } from "./printable.ts";
import { Asker, deferring, helper, mocking, moreExtensions, resolveFor, tellExtensions, virtualKey } from "./resolving.ts";
import { dirname, errorWithCode, expose, join, specificType, strings, text, typeError } from "./system.ts";
import { wrongProperty } from "./validators.ts";
import { eachGlobal, former, withGlobal } from "./renewal.ts";

export class CommonModule extends Loose {
  isLoaded = false;
  wasRun = false;
  ignoresMark = false;
  mayBeModuleIfImported = false;
  /** What gives the function to call, until that has been done */
  code: (() => JS) | null = null;
  /** It takes `exports` for `this`. */
  isTranslated = true;
  paths: JS | Empty = EMPTY;
  compile: JS | Empty = EMPTY;
  /** Once somebody has seen them, they are in `childrenShown`. */
  children: CommonModule[] = [];
  childrenShown: JS = undefined;
  showsChildren = false;
  private isChild = false;
  readonly parent: Weak<CommonModule> = weak<CommonModule>(1);
  /** It outlives the parent. */
  parentFilename: string | null = null;
  otherParent: JS = undefined;

  constructor(
    public id: string,
    public filename: string | null,
    public path: string,
    readonly space: Space,
  ) {
    super(shapes().module);
  }

  get exports(): JS {
    return this.getProp("exports");
  }

  set exports(value: JS) {
    this.define("exports", E.dataDesc(value, P.All));
  }

  finish(exports: JS): void {
    this.exports = exports;
    this.isLoaded = true;
  }

  adopt(child: CommonModule): void {
    if (child.isChild && this.children.includes(child)) return;
    child.isChild = true;
    this.children.push(child);
  }

  run(filename: string | null = this.filename, path: string = this.path): void {
    const code = this.code;
    this.code = null;
    const f = code!();
    if (!E.isCallable(f)) E.throwType("Expected CommonJS module to have a function wrapper. If you weren't messing around with Bun's internals, this is a bug in Bun");
    const require = newRequire(this);
    this.define("require", E.dataDesc(require, P.All));
    this.isLoaded = this.wasRun = true;
    if (deferring.hooks === null) this.enter(f, require, filename, path);
    else deferring.hooks.run(this, filename ?? "", () => this.enter(f, require, filename, path));
  }

  private enter(f: JS, require: JS, filename: string | null, path: string): void {
    const exports = this.exports;
    const origin = unitAt(filename ?? "")?.origin;
    const values: JS[] = [exports, require, this, origin ?? filename, origin === undefined ? path : dirname(origin)];
    if (!this.isTranslated && f instanceof E.Closure && f.getProp("length") === 6) values.push(E.importMeta(f.code.source));
    if (E.imaging.isOn) underWay.add(this);
    E.callWith(f, this.isTranslated ? exports : this, values);
    underWay.delete(this);
  }

  /** Unless that has begun already */
  load(): void {
    if (this.isLoaded || this.code === null) return;
    E.attempt(
      () => this.run(),
      thrown => {
        if (!E.ending.isOn) this.space.required.delete(E.keyOfString(this.filename ?? ""));
        throw thrown;
      },
    );
  }
}

/** While an image is made */
export const underWay = new Set<CommonModule>();

function directoryOf(key: string): string {
  return key.slice(0, Math.max(key.lastIndexOf("/"), 0));
}

export function newModule(key: string, exports: JS, parent: JS): CommonModule {
  const m = new CommonModule(key, key, directoryOf(key), parent instanceof CommonModule ? parent.space : home);
  m.append("exports", exports, P.All);
  if (parent instanceof CommonModule) (m.parent[0] = parent), (m.parentFilename = parent.filename);
  else m.otherParent = parent;
  return m;
}

function lookUp(space: Space, key: Key): JS {
  if (E.ahead.now !== null) looksForRequired(key);
  return space.required.get(key);
}

/** What `import` has found to be CommonJS */
export function imported(key: string, space: Space, code: Own<() => JS>): CommonModule {
  if (E.ahead.now !== null) importsCommonJS();
  const known = lookUp(space, E.keyOfString(key));
  if (known instanceof CommonModule) return known;
  const m = new CommonModule(space === home && home.required.size === 0 ? "." : key, key, directoryOf(key), space);
  m.append("exports", E.newObject(), P.All);
  m.code = code;
  space.required.set(E.keyOfString(key), m);
  return m;
}

/** What node:module has changed */
export const changed = {
  module: null as JSObject | null,
  resolveFilename: undefined as JS,
  resolvesElsewhere: false,
  wrapper: null as string[] | null,
  runMain: undefined as JS,
};
withGlobal(() => void (changed.wrapper = null));
eachGlobal<JSObject | null>(it => former(changed.module, (changed.module = it)), () => null);
eachGlobal<JS>(it => former(changed.resolveFilename, (changed.resolveFilename = it)), () => undefined);
eachGlobal<JS>(it => former(changed.runMain, (changed.runMain = it)), () => undefined);
eachGlobal<boolean>(it => former(changed.resolvesElsewhere, (changed.resolvesElsewhere = it)), () => false);

export function evaluateImported(m: CommonModule): void {
  const trace = hooks.get("module.require");
  if (trace !== undefined && !m.isLoaded && m.code !== null) E.call2(trace, undefined, m, m.filename);
  else m.load();
}

// ── `require` ──

function invalidType(name: string, v: JS): never {
  throw typeError('The "' + name + '" argument must be of type string. Received ' + specificType(v));
}

function expectName(name: string): string {
  if (name !== "") return name;
  throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_ARG_VALUE", "The argument 'id' must be a non-empty string. Received ''");
}

function withoutNull(path: string): string {
  if (!path.includes("\0")) return path;
  throw helper("invalidValue", "path", path, "must be a string, Uint8Array, or URL without null bytes");
}

function add(paths: string[], path: string): void {
  if (isListFull(paths.length, 24)) throw outOfMemory();
  paths.push(path);
}

function pathsIn(list: JS, id: JS): string[] | null {
  if (list == null || (typeof id === "string" && isBuiltin(id))) return null;
  if (!(list instanceof JSArray)) throw helper("invalidValue", "options.paths", list);
  if (typeof id !== "string") invalidType("request", id);
  const all: string[] = [];
  for (let i = 0; i < list.length; i++) add(all, text(E.getIndex(list, i), "paths[" + i + "]"));
  return all;
}

function resolveElsewhere(id: JS, parent: JS, options: JS): JS {
  if (!E.isCallable(changed.resolveFilename)) E.throwType("Module._resolveFilename is not a function");
  return E.callWith(changed.resolveFilename, builtin("module"), [id, parent, false, options]);
}

function locate(id: JS, from: JS, asker: Asker, paths: JS, parent: JS, options: JS): JS {
  if (parent instanceof CommonModule) parent.space.expectOpen();
  const virtual = typeof id === "string" ? virtualKey(id, E.toStr(from)) : null;
  if (virtual !== null) return redirected(virtual, from, asker);
  if (changed.resolvesElsewhere && !(asker === Asker.Require && typeof id === "string" && isBeyondHooks(id, E.toStr(from), true, false))) {
    const found = resolveElsewhere(id, parent, options);
    if (asker === Asker.RequireResolve) return found;
    const path = withoutNull(E.toStr(found));
    const key = keyOfBuiltin(path);
    return key?.startsWith("node:") === true ? key : path;
  }
  const places = pathsIn(paths, id);
  if (typeof id !== "string") invalidType(asker === Asker.RequireResolve ? "request" : "id", id);
  const found = resolveFor(expectName(id), E.toStr(from), true, asker, places);
  return places === null ? redirected(found, from, asker) : found;
}

function redirected(key: string, from: JS, asker: Asker): string {
  return mocking.hooks === null || asker === Asker.RequireResolve ? key : mocking.hooks.redirect(key, E.toStr(from), false);
}

function exportsOf(known: JS, parent: JS): JS {
  if (E.imaging.isOn) handsTo(parent, known);
  if (!(known instanceof CommonModule)) return E.getV(known, "exports");
  const list = parent instanceof CommonModule && parent.showsChildren ? parent.childrenShown : undefined;
  if (parent instanceof CommonModule && !parent.showsChildren) parent.adopt(known);
  known.load();
  if (E.toBoolean(list) && E.call1(E.getV(list, "indexOf"), list, known) === -1) E.call1(E.getV(list, "push"), list, known);
  return known.exports;
}

function asRequired(namespace: JSObject): JS {
  let mark: JS = undefined;
  let exports: JS = undefined;
  if (E.ahead.now !== null) E.handsOver(namespace as E.Namespace);
  E.attempt(
    () => void ((mark = namespace.getProp("__esModule")), (exports = namespace.getProp("module.exports"))),
    () => {},
  );
  if (mark === undefined) namespace.set("__esModule", true, namespace);
  return exports ?? namespace;
}

function requireAddon(id: string, parent: JS, space: Space): JS {
  if (E.imaging.isOn) E.refuse("it loads an addon");
  const key = E.keyOfString(id);
  const known = home.required.get(key);
  const m = known ?? newModule(id, E.newObject(), space === home ? parent : undefined);
  if (m instanceof CommonModule && known === undefined) {
    const [process, file] = [builtin("process"), id.includes("?") ? id.slice(0, id.indexOf("?")) : id];
    if (isStandalone() && !carried.has(file) && !admits(file)) throw helper("notCompiled", file, true, false);
    m.isLoaded = true;
    E.call2(E.getV(process, "dlopen"), process, m, file);
    home.required.set(key, m);
  }
  space.required.set(key, m);
  return E.getV(m, "exports");
}

function hideParentOf(m: CommonModule, id: string): void {
  const parent = m.parent[0];
  if (!parent || !hasExtensionOfCode(id) || isOutsideRunning()) return;
  m.otherParent = new CommonModule(parent.filename ?? "", parent.filename, parent.path, parent.space);
  m.parent[0] = null;
}

function requireFrom(self: JS, args: Args): JS {
  stackGuard();
  const written = args.at(0);
  const options = args.at(1);
  if (E.imaging.isOn) asksFrom(self, written, options);
  const trace = hooks.size > 0 ? hooks.get("traceRequire") : undefined;
  if (trace !== undefined && args.at(2) !== trace) return E.call3(trace, undefined, self, written, options);
  const from = self instanceof CommonModule ? self.filename : self == null ? undefined : E.getV(self, "filename");
  const id = locate(written, from, Asker.Require, E.toBoolean(options) ? E.getV(options, "paths") : undefined, self, options) as string;
  if (isHidden(id) && isOutsideRunning()) throw helper("keptInside", id, true, compiled.loadsOtherCode);
  const space = self instanceof CommonModule ? self.space : home;
  const ready = space === home && options === undefined ? requireReady(id, self) : null;
  if (ready !== null) return exportsOf(ready, self);
  const isOfNode = id.startsWith("node:");
  const key = E.keyOfString(isOfNode ? E.toStr(written) : id);
  const known = isOfNode && id === written ? undefined : lookUp(space, key);
  if (E.toBoolean(known)) return exportsOf(known, self);
  if (isOfNode) return requireBuiltin(id);
  if (id === "bun:test") return E.getV(builtin("bun"), "jest"), helper("testModuleFor", from);
  if (id.endsWith(".node", id.includes("?") ? id.indexOf("?") : id.length)) return requireAddon(id, self, space);
  const m = newModule(id, E.newObject(), self);
  if (isOutside(id)) hideParentOf(m, id);
  space.required.set(key, m);
  const namespace = E.attempt<JSObject | null>(
    () => {
      const type = options instanceof JSObject ? options.getProp("type") : undefined;
      return fetchFor(m, id, typeof type === "string" ? type : "", "") ? null : requireModule(id, space);
    },
    thrown => {
      if (!E.ending.isOn) space.required.delete(key);
      throw thrown;
    },
  );
  if (namespace === null) return exportsOf(m, self);
  const exports = asRequired(namespace);
  m.setProp("exports", exports);
  return exports;
}

function requireBuiltin(id: string): JS {
  const mocked = mocking.hooks === null ? EMPTY : mocking.hooks.requireBuiltin(id);
  return mocked !== EMPTY ? mocked : builtin(nameOfBuiltin(id) ?? E.throwType("Failed to fetch builtin module"));
}

class Shapes {
  readonly module: E.Shape = E.rootShape(newModulePrototype());
  readonly original: E.NativeFunction = new E.Anonymous(realm.functionShape, "require", 2, requireFrom);
  readonly resolve: E.Shape = E.rootShape(newResolvePrototype()).special();
  readonly unboundResolve: E.NativeFunction = new E.Anonymous(this.resolve, "resolve", 1, (self, args) => {
    const options = args.at(1);
    if (E.imaging.isOn) asksFrom(self, args.at(0), options);
    const paths = options instanceof JSObject && (options.flags & O.Callable) === 0 ? options.getProp("paths") : undefined;
    return locate(args.at(0), E.getV(self, "filename"), Asker.RequireResolve, paths, self, options ?? E.newObject());
  });
  readonly require: E.Shape = E.rootShape(newRequirePrototype(this.unboundResolve)).special();
  readonly unboundRequire: E.NativeFunction = new E.Anonymous(this.require, "require", 1, (self, args) => {
    const proto = changed.module?.getProp("prototype");
    const f = proto instanceof JSObject ? proto.getProp("require") : this.original;
    return f === this.original ? requireFrom(self, args) : E.expectCallable(f).call(self, args);
  });
  readonly compile: E.NativeFunction = E.newNative("_compile", 2, (self, args) => {
    if (!(self instanceof CommonModule)) return undefined;
    const content = E.toStr(args.at(0));
    const filename = E.toStr(args.at(1));
    if (typeof args.at(1) !== "string") wrongProperty("path", "string", args.at(1));
    self.code = () => compileText(content, filename, self.space);
    self.isTranslated = false;
    return void self.run(filename, filename.includes("/") ? dirname(filename) : ".");
  });
}

function pathsOf(m: CommonModule): JS {
  return m.paths !== EMPTY ? m.paths : (m.paths = modulePaths(m.filename?.includes("/") === true ? dirname(m.filename) : "."));
}

let made: Shapes | null = null;
eachGlobal<Shapes | null>(it => former(made, (made = it)), () => null);

function shapes(): Shapes {
  if (made !== null) return made;
  made = new Shapes();
  if (E.imaging.isOn) for (const f of [made.original, made.unboundRequire, made.compile]) E.patient.add(f);
  return made;
}

const NOTHING = fixed<JS>(0, undefined);

function newRequire(m: CommonModule): JSObject {
  const s = shapes();
  const require = new E.BoundFunction(s.require, s.unboundRequire, m, NOTHING, 1, "require");
  require.materialize();
  require.append("resolve", new E.BoundFunction(s.resolve, s.unboundResolve, m, NOTHING, 1, "resolve"), P.All);
  const graph = m.space.graph;
  if (graph !== null) both(require, "main", P.Enumerable, () => (graph.main === null ? undefined : graph.space.required.get(E.keyOfString(graph.main))), null);
  return require;
}

export function requireAt(path: string, space: Space): JSObject {
  return newRequire(new CommonModule(path, path, directoryOf(path), space));
}

function both(on: JSObject, name: Atom, flags: u8, get: Own<E.Native>, set: Own<E.Native | null>): void {
  const setter = set === null ? undefined : E.newNative((name === "main" ? "get " : "set ") + name, 1, set);
  const getter = E.newNative("get " + name, 0, get);
  if (E.imaging.isOn) E.permitted.set(getter, true);
  on.append(name, new Attribute(getter, setter), flags | P.Configurable | P.Accessor);
}

function requirerOf(f: JS): CommonModule | null {
  return f instanceof E.BoundFunction && f.self instanceof CommonModule ? f.self : null;
}

export function mainModule(): JS {
  const main = mainPath();
  return typeof main === "string" && !(isOutsideRunning() && unitAt(main)?.showsObject === false) ? lookUp(testFile.space, E.keyOfString(main)) : undefined;
}

function newRequirePrototype(resolve: JSObject): JSObject {
  const proto = E.newProto(realm.functionProto);
  const replace = (name: Atom): E.Native => (self, args) => void (self instanceof JSObject && self.defineOrThrow(name, E.dataDesc(args.at(0), P.All)));
  both(proto, "cache", P.Enumerable, self => cacheOf(requirerOf(self)?.space ?? home), replace("cache"));
  both(proto, "extensions", P.Enumerable, () => extensions(), replace("extensions"));
  both(proto, "main", P.Enumerable, mainModule, mainModule);
  proto.append("resolve", resolve, P.All);
  return proto;
}

function modulePaths(directory: string): JSObject {
  return strings(searchPaths(join(directory.startsWith("/") ? "/" : process.cwd(), directory)));
}

function needsNoLookup(request: string): boolean {
  return keyOfBuiltin(request) !== null && !["vitest", "@jest/globals", "bun:test/vitest"].includes(request);
}

function lookupPaths(request: string, paths: JS, filename: JS): JS {
  if (needsNoLookup(request)) return null;
  if (!request.startsWith(".") || (request.length > 1 && request[1] !== "." && request[1] !== "/")) {
    return paths instanceof JSArray ? E.arrayOf(E.iterableToList(paths)) : E.newArray([]);
  }
  return strings([typeof filename === "string" && filename.includes("/") ? dirname(filename) : "."]);
}

function newResolvePrototype(): JSObject {
  const proto = E.newProto(realm.functionProto);
  expose(proto, "paths", 1, (self, args) => {
    const request = text(args.at(0), "request");
    const filename = requirerOf(self)?.filename ?? null;
    if (filename === null) return keyOfBuiltin(request) === null ? E.newArray([]) : null;
    return lookupPaths(request, modulePaths(dirname(filename)), filename);
  });
  proto.append(E.symToStringTag, "resolve", P.Configurable);
  return proto;
}

function newModulePrototype(): JSObject {
  const proto = E.newProto(realm.objectProto);
  const field = (name: Atom, flags: u8, get: Own<(m: CommonModule) => JS>, set: Own<(m: CommonModule, v: JS) => void>): void =>
    both(
      proto,
      name,
      flags,
      self => (self instanceof CommonModule ? (E.ahead.now === null ? get(self) : usesField(self, name, get)) : undefined),
      (self, args) => (self instanceof CommonModule ? void set(self, args.at(0)) : undefined),
    );
  const showChildren = (m: CommonModule, list: JS): JS => {
    m.children = [];
    m.showsChildren = true;
    return (m.childrenShown = list);
  };
  field("_compile", 0, m => (m.compile === EMPTY ? shapes().compile : m.compile), (m, v) => void (m.compile = v));
  field("children", 0, m => (m.showsChildren ? m.childrenShown : showChildren(m, E.arrayOf(m.children.map<JS>(c => c)))), (m, v) => void showChildren(m, v));
  field("filename", P.Enumerable, m => m.filename, (m, v) => void (m.filename = E.toStr(v)));
  field("id", P.Enumerable, m => m.id, (m, v) => void (m.id = E.toStr(v)));
  field("loaded", P.Enumerable, m => m.isLoaded, (m, v) => void (m.isLoaded = E.toBoolean(v)));
  field("parent", 0, m => (m.otherParent !== undefined ? m.otherParent : (m.parent[0] ?? (m.id === "." ? (m.otherParent = null) : undefined))), (m, v) => {
    m.parent[0] = v instanceof CommonModule ? v : null;
    m.parentFilename = v instanceof CommonModule ? v.filename : null;
    if (v instanceof CommonModule) m.otherParent = undefined;
  });
  field("path", P.Enumerable, m => m.path, (m, v) => void (m.path = E.toStr(v)));
  field("paths", P.Enumerable, pathsOf, (m, v) => void (m.paths = v));
  return proto;
}

// ── `require.cache` ──

class Cache extends Loose {
  private readonly rest: JSObject = E.newObject();

  constructor(private readonly space: Space) {
    super(E.rootShape(null).special());
    this.flags = O.Exotic | O.Extensible;
  }

  showAs(f: JS): void {
    this.rest.create(registeredSymbol("nodejs.util.inspect.custom"), f);
  }

  private evaluated(key: Key): E.Module | null {
    if (key instanceof E.JSSymbol) return null;
    const name = E.keyText(key);
    if (name.startsWith("node:") || name.startsWith("bun:")) return null;
    for (const typed of this.space.keysOf(name)) {
      const m = this.space.modules.get(typed);
      if (m !== undefined) return m.hasSucceeded() && m.madeBy === null ? m : null;
    }
    return null;
  }

  private hides(key: Key): boolean {
    return !(key instanceof E.JSSymbol) && isHidden(E.keyText(key));
  }

  has(key: Key): boolean {
    return !this.hides(key) && (this.space.required.has(key) || this.evaluated(key) !== null);
  }

  get(key: Key, receiver: JS): JS {
    if (this.hides(key)) return undefined;
    const known = this.space.required.get(key);
    if (E.toBoolean(known)) return known;
    const namespace = this.evaluated(key)?.getNamespace();
    if (namespace === undefined) return this.rest.getProp(key);
    const name = E.keyText(key);
    const m = new CommonModule(name, name, directoryOf(name), this.space);
    m.finish(namespace);
    this.space.required.set(key, m);
    return m;
  }

  set(key: Key, value: JS, receiver: JS): boolean {
    if (!this.hides(key)) this.space.required.set(key, value);
    else if (isOutsideRunning()) throw helper("boundForGood", E.keyText(key));
    return true;
  }

  getOwn(key: Key): Prop {
    return this.has(key) ? new Prop(undefined, P.Enumerable | P.Configurable) : E.missing();
  }

  define(key: Key, desc: E.Desc): boolean {
    return this.rest.define(key, desc);
  }

  delete(key: Key): boolean {
    if (this.hides(key)) return true;
    this.space.required.delete(key);
    if (key instanceof E.JSSymbol) return true;
    if (this.space.isSettled(E.keyText(key))) this.space.forget(E.keyText(key));
    rewriting.hooks?.forget(E.keyText(key));
    return true;
  }

  ownKeys(): Key[] {
    const keys = new Set<Key>(this.space.required.keys());
    for (const typed of this.space.modules.keys()) {
      const key = E.keyOfString(typed.slice(typed.indexOf(":") + 1));
      if (this.evaluated(key) !== null) keys.add(key);
    }
    return [...keys].filter(key => !this.hides(key));
  }
}

export function cacheOf(space: Space): JS {
  if (space.cache !== undefined) return space.cache;
  const cache = new Cache(space);
  cache.showAs(
    E.newNative("", 0, () => {
      const copy = E.newObject();
      for (const key of cache.ownKeys()) copy.create(key, cache.getProp(key));
      return copy;
    }),
  );
  return (space.cache = cache);
}

// ── `require.extensions` ──

export class BuiltinLoader extends E.NativeFunction {
  constructor(readonly loader: string) {
    super(realm.functionShape, "", 2, (self, args) => loadAs(loader, args.at(0), args.at(1)));
    if (E.imaging.isOn) E.patient.add(this);
  }
}

function loadAs(loader: string, m: JS, filename: JS): JS {
  if (loader === "napi") return E.call2(E.getV(builtin("process"), "dlopen"), undefined, m, filename);
  if (!(m instanceof CommonModule)) E.throwType("Module._extensions['.js'] must be called with a CommonJS module object");
  const path = withoutNull(E.toStr(filename));
  if (!fetchFor(m, path, "", loader)) m.setProp("exports", asRequired(requireModule(path, m.space)));
  return undefined;
}

function mayChangeExtensions(): boolean {
  const path = E.runningSource()?.path ?? "";
  return !path.includes("dist/build/next-config-ts/") && !path.includes("@meteorjs/babel");
}

class Extensions extends Named {
  constructor() {
    super(E.rootShape(null).special());
    this.flags = O.Exotic | O.Extensible;
  }

  nativeName(): string {
    return "CommonJSExtensions";
  }

  private note(key: Key, value: JS): void {
    if (typeof key !== "string" || !key.startsWith(".")) return;
    if (E.isCallable(value)) moreExtensions.set(key, value);
    else moreExtensions.delete(key);
    tellExtensions();
  }

  define(key: Key, desc: E.Desc): boolean {
    if (!mayChangeExtensions()) return true;
    this.note(key, desc.value);
    return super.define(key, desc);
  }

  delete(key: Key): boolean {
    if (!mayChangeExtensions()) return true;
    const isGone = super.delete(key);
    if (isGone) this.note(key, undefined);
    return isGone;
  }
}

let table: JSObject | null = null;
eachGlobal<JSObject | null>(it => former(table, (table = it)), () => null);

function extensions(): JSObject {
  if (table !== null) return table;
  const [js, ts] = [new BuiltinLoader("js"), new BuiltinLoader("ts")];
  const all = new Extensions();
  all.append(".js", js, P.All);
  all.append(".json", new BuiltinLoader("json"), P.All);
  all.append(".node", new BuiltinLoader("napi"), P.All);
  all.append(".ts", ts, P.All);
  all.append(".cts", ts, P.All);
  all.append(".mjs", js, P.All);
  all.append(".mts", ts, P.All);
  return (table = all);
}

/** For the longest extension that has been given one */
export function loaderOfExtension(path: string): JS {
  const name = path.slice(path.lastIndexOf("/") + 1);
  for (let i = name.indexOf(".", 1); i >= 0; i = name.indexOf(".", i + 1)) {
    const found = moreExtensions.get(name.slice(i));
    if (found !== undefined) return found;
  }
  return undefined;
}

// ── for node:module ──

const NOT_LISTED =
  "bun:bake bun:internal-for-testing bun:test/vitest node-fetch isomorphic-fetch @vercel/fetch utf-8-validate abort-controller".split(" ");

export function isBuiltin(name: string): boolean {
  const bare = name.startsWith("node:") && nameOfBuiltin(name) === null ? name.slice(5) : name;
  return nameOfBuiltin(bare) !== null && !NOT_LISTED.includes(bare) && !bare.startsWith("internal/");
}

function resolveFilename(self: JS, args: Args): JS {
  if (args.length === 0) E.throwType("Module._resolveFilename needs 2+ arguments (a string)");
  const [name, parent, options] = [args.at(0), args.at(1), args.at(3)];
  if (name == null) E.throwType("Module._resolveFilename expects a string");
  let from = parent instanceof CommonModule ? parent.filename : parent;
  if (parent instanceof JSObject && !(parent instanceof CommonModule)) {
    from = parent.getProp("filename");
    if (typeof from !== "string") from = parent.getProp("id");
  }
  const paths = options instanceof JSObject ? options.getProp("paths") : undefined;
  if (paths != null && !E.isArray(paths)) throw typeError("options.paths must be an array");
  const places: string[] | null = paths == null ? null : [];
  if (places !== null) for (const path of E.iterableToList(paths)) add(places, E.toStr(path));
  return resolveFor(expectName(E.toStr(name)), typeof from === "string" ? from : parent instanceof CommonModule ? E.toStr(from) : "", true, Asker.RequireResolve, places);
}

function construct(args: Args): JS {
  const id = args.at(0);
  const m = new CommonModule(typeof id === "string" ? id : ".", null, typeof id === "string" ? directoryOf(id) : "", currentSpace());
  if (args.at(1) !== undefined) m.append("parent", args.at(1), P.All);
  m.append("exports", E.newObject(), P.All);
  return m;
}

function natives(): JSObject {
  const all = E.newObject();
  const c = E.newNative("Module", 1, (self, args, newTarget) => (newTarget === undefined ? undefined : construct(args)));
  const original = E.newNative("_resolveFilename", 2, resolveFilename);
  c.flags |= O.Constructor;
  c.materialize();
  both(c, "_resolveFilename", P.Enumerable, () => (changed.resolvesElsewhere ? changed.resolveFilename : original), (self, args) => {
    changed.resolvesElsewhere = args.at(0) !== original;
    return void (changed.resolveFilename = args.at(0));
  });
  all.append("Module", c, P.All);
  all.append("require", shapes().original, P.All);
  all.append("compile", shapes().compile, P.All);
  all.append("cache", cacheOf(testFile.space), P.All);
  all.append("extensions", extensions(), P.All);
  if (E.imaging.isOn) E.permitted.set(original, false);
  if (E.imaging.isOn) E.ignored.add(all);
  expose(all, "isReady", 0, () => void (changed.module = c));
  expose(all, "isBuiltin", 1, (self, args) => typeof args.at(0) === "string" && isBuiltin(args.at(0) as string));
  expose(all, "requireAt", 1, (self, args) => requireAt(text(args.at(0), "path"), currentSpace()));
  expose(all, "_nodeModulePaths", 1, (self, args) => {
    const path = args.at(0);
    if (typeof path !== "string") throw typeError("path must be a string");
    return modulePaths(path);
  });
  expose(all, "_resolveLookupPaths", 2, (self, args) => {
    const request = E.toStr(args.at(0));
    const parent = needsNoLookup(request) ? undefined : args.at(1);
    return parent instanceof JSObject ? lookupPaths(request, parent.getProp("paths"), parent.getProp("filename")) : lookupPaths(request, undefined, undefined);
  });
  if (E.imaging.isOn) E.permitAllIn(all, 1, ["require", "_compile", "isReady", "Module"]);
  expose(all, "setWrapper", 2, (self, args) => void (changed.wrapper = args.length === 0 ? null : [E.toStr(args.at(0)), E.toStr(args.at(1))]));
  expose(all, "setRunMain", 1, (self, args) => void (changed.runMain = args.at(0)));
  return all;
}

/** Nothing has been changed about how modules are loaded. */
export function loadsAsUsual(): boolean {
  if (changed.resolvesElsewhere || changed.wrapper !== null || hooks.has("traceRequire") || hooks.has("module.require")) return false;
  const proto = changed.module?.getOwn("prototype").value;
  return moreExtensions.size === 0 && (!(proto instanceof JSObject) || E.dataNamed(proto, "require") === shapes().original);
}

export function permitLoading(): void {
  const s = shapes();
  for (const f of [s.original, s.unboundRequire, s.unboundResolve]) E.permitted.set(f, true);
  cacheOf(home);
  extensions();
}

export function exposeCommonJS(binding: JSObject): void {
  expose(binding, "commonJS", 0, () => natives());
  expose(binding, "mainModule", 0, mainModule);
  expose(binding, "resolvesElsewhere", 0, () => changed.resolvesElsewhere);
  expose(binding, "required", 1, (self, args) => home.required.get(E.keyOfString(text(args.at(0), "id"))));
  expose(binding, "namesOfModules", 0, () => {
    const imported = new Set<string>([...home.modules.keys()].map(typed => typed.slice(typed.indexOf(":") + 1)));
    return E.arrayOf([E.arrayOf([...imported].map<JS>(name => name)), E.arrayOf([...home.required.keys()].map<JS>(E.keyToValue))]);
  });
  expose(binding, "originalRequire", 0, () => shapes().original);
  expose(binding, "evaluateTyped", 2, (self, args) => evaluateTyped(text(args.at(0), "code"), text(args.at(1), "name")));
  expose(binding, "newLoadedModule", 1, (self, args) => {
    const path = text(args.at(0), "path");
    const m = new CommonModule(path, path, directoryOf(path), home);
    m.isLoaded = true;
    m.define("require", E.dataDesc(newRequire(m), P.All));
    return m;
  });
  expose(binding, "evaluateCommonJSModule", 1, (self, args) => void exportsOf(args.at(0), undefined));
}
