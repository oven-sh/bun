"use dough";
import { isShared } from "dough";
import * as E from "../index.ts";
import { Accessor, BufferObject, BufferView, JSObject, Loose, JSPromise, P, realm, Shape, throwRange, throwType } from "../index.ts";
import type { JS, Native } from "../index.ts";
import { defineError } from "../builtins/error.ts";
import { decodeKnowing, ExceptionObject, EXTERNREF, fail, FUNCREF, funcType, GlobalObject, Invalid, isHidden, isRef, Kind, Limits, link, lasting } from "./index.ts";
import { MemoryObject, Module, MOST_ELEMENTS, MOST_PAGES, newMemory, refFromJS, refToJS, shapeOf, T, TableObject, TableType, TagObject } from "./index.ts";
import { checkBuiltins, ExportedFunction, isBuiltin, promising, protoIn, SuspendingObject, wordFromJS, wordToJS } from "./index.ts";
import type { ValType } from "./index.ts";

export class ModuleObject extends Loose {
  constructor(
    shape: Shape,
    readonly module: Module,
  ) {
    super(shape);
  }
}

class InstanceObject extends Loose {
  constructor(
    shape: Shape,
    readonly exports: JSObject,
  ) {
    super(shape);
  }
}

function copyOfBytes(v: JS): Lasting<Uint8Array> {
  if (!(v instanceof BufferObject || v instanceof BufferView)) E.throwAbout(E.About.Evaluating, "first argument must be an ArrayBufferView or an ArrayBuffer");
  if (v.block.isDetached || (v instanceof BufferView && v.isOutOfBounds())) {
    throwType("Underlying ArrayBuffer has been detached from the view or out-of-bounds");
  }
  E.byteCount(v.block.byteLength);
  if (v instanceof BufferObject) return lasting(v.block.bytes.slice(0, v.byteLength()));
  return lasting(v.block.bytes.slice(v.offset, v.tracksLength ? v.block.byteLength : v.offset + v.fixedBytes));
}

class Options {
  hasStringBuiltins = false;
  constantsFrom: string | null = null;
  sent: string | null = null;

  constructor(o: JS, of: string, place: string = "second") {
    expectObject(o, of, place);
    if (!(o instanceof JSObject)) return;
    const builtins = o.getProp("builtins");
    const names = builtins === undefined ? [] : E.iterableToList(builtins).map(name => E.toStr(name));
    this.hasStringBuiltins = names.includes("js-string");
    const from = o.getProp("importedStringConstants") ?? null;
    this.constantsFrom = from === null ? null : E.toStr(from);
  }

  decode(bytes: Lasting<Uint8Array>, isToRun: boolean): Module {
    const m = decodeKnowing(bytes, isToRun, this.sent);
    m.hasStringBuiltins = this.hasStringBuiltins;
    m.constantsFrom = this.constantsFrom;
    checkBuiltins(m);
    return m;
  }
}

function compile(bytes: Lasting<Uint8Array>, options: Options): Module {
  if (!realm.compilesWasm) fail("CompileError", "Wasm code generation disallowed by embedder");
  try {
    const module = options.decode(bytes, true);
    E.noteWasm();
    return module;
  } catch (e) {
    if (e instanceof Invalid) fail("CompileError", e.message);
    throw e;
  }
}

function expectObject(v: JS, of: string, place: string = "second"): void {
  if (v !== undefined && !(v instanceof JSObject)) E.throwAbout(E.About.Evaluating, place + " argument to WebAssembly." + of + " must be undefined or an Object");
}

function settle(promise: JSPromise, step: () => JS): void {
  const reject = (thrown: JS): void => {
    if (thrown instanceof E.ErrorObject) thrown.about = E.About.Nothing;
    promise.reject(thrown);
  };
  E.attempt(() => promise.resolve(step()), reject);
}

function explained(thrown: JS): JS {
  if (thrown instanceof E.ErrorObject && thrown.about !== E.About.Nothing) E.referToInnermost(thrown);
  return thrown;
}

function streamed(name: Atom, w: JSObject, args: E.Args): JS {
  const promise = E.newPromise();
  const begin = (): void => {
    expectObject(args.at(1), name);
    if (name === "instantiateStreaming") expectObject(args.at(2), name, "third");
    promise.resolve(streaming.run(name, [w, ...args.toArray()]));
  };
  E.attempt(begin, thrown => promise.reject(explained(thrown)));
  return promise;
}

/** `begin` runs now, and what it returns later. */
function promised(begin: () => () => JS): JSPromise {
  const promise = E.newPromise();
  E.attempt(
    () => {
      const step = begin();
      E.host.inATask(() => settle(promise, step));
    },
    thrown => promise.reject(explained(thrown)),
  );
  return promise;
}

function instantiate(source: JS, imports: JS, given: JS): JSPromise {
  return promised(() => {
    expectObject(imports, "instantiate");
    const options = new Options(given, "instantiate", "third");
    const bytes = source instanceof ModuleObject ? null : copyOfBytes(source);
    if (bytes === null) {
      const finish = link((source as ModuleObject).module, imports);
      return () => new InstanceObject(shapeOf("Instance"), finish());
    }
    return () => {
      const module = new ModuleObject(shapeOf("Module"), compile(bytes, options));
      const both = E.newObject();
      both.createOrThrow("module", module);
      both.createOrThrow("instance", new InstanceObject(shapeOf("Instance"), link(module.module, imports)()));
      return both;
    };
  });
}

// ── conversions ──

function unsigned(v: JS, is64: boolean): number {
  if (is64) {
    const big = E.toBigInt(v);
    if (big.isNegative || big.size > 1) throwType("Expect an integer argument in the range: [0, 2^64 - 1]");
    return Number(big.low64());
  }
  const n = Math.trunc(E.toNumber(v));
  if (!(n >= 0 && n <= 4294967295)) throwType("Expect an integer argument in the range: [0, 2^32 - 1]");
  return n + 0;
}

function address(n: int, is64: boolean): JS {
  return is64 ? E.bigFromInt(n) : n;
}

/** `T.Bottom` if there is none of that name. */
function typeNamed(v: JS): ValType {
  const name = E.toStr(v);
  const i = ["i32", "i64", "f32", "f64", "v128"].indexOf(name);
  return i >= 0 ? -1 - i : name === "externref" ? EXTERNREF : name === "anyfunc" || name === "funcref" ? FUNCREF : T.Bottom;
}

function defaultOf(type: ValType): JS {
  return type === EXTERNREF ? undefined : null;
}

function limitsIn(o: JSObject, what: string, most: number): Limits {
  const kind = o.getProp("address");
  const is64 = kind !== undefined && E.toStr(kind) === "i64";
  if (kind !== undefined && !is64 && E.toStr(kind) !== "i32") throwType("WebAssembly." + what + " 'address' must be a string of value 'i32' or 'i64'");
  const isMemory = what === "Memory";
  const given = o.getProp("initial");
  const minimum = o.getProp("minimum");
  if (given !== undefined && minimum !== undefined) throwType("WebAssembly." + what + " 'initial' and 'minimum' options are specified at the same time");
  const initial = unsigned(given === undefined ? minimum : given, is64);
  if (initial > most) throwRange("WebAssembly." + what + " 'initial' " + (isMemory ? "page count is too large" : "value is above the upper bound " + most));
  const limit = o.getProp("maximum");
  const maximum = limit === undefined ? -1 : unsigned(limit, is64);
  if (isMemory && maximum > (is64 ? 2 ** 48 : most)) throwRange("WebAssembly.Memory 'maximum' page count is too large");
  const noun = isMemory ? "page count" : "property";
  if (maximum >= 0 && maximum < initial) throwRange("'maximum' " + noun + " must be greater than or equal to the 'initial' " + noun);
  const isCommon = isMemory && E.toBoolean(o.getProp("shared"));
  if (isCommon && maximum < 0) throwType("'maximum' page count must be defined if 'shared' is true");
  return new Limits(initial, maximum, isCommon, is64);
}

// ── the classes ──

type Make = (args: E.Args, shape: () => Shape) => JSObject;

function operation(on: JSObject, name: Atom, arity: u8, body: Own<Native>): void {
  on.append(name, E.newNative(name, arity, body), P.All);
}

function attribute(on: JSObject, name: Atom, get: Own<Native>, set: Own<Native | null>): void {
  const setter = set === null ? undefined : E.newNative("set " + name, 1, set);
  on.append(name, new Accessor(E.newNative("get " + name, 0, get), setter), P.Configurable | P.Enumerable | P.Accessor);
}

function define(on: JSObject, name: Atom, arity: u8, members: (proto: JSObject) => void, make: Own<Make>): JSObject {
  const proto = E.newProto(realm.objectProto);
  members(proto);
  const c = E.constructor(name === "Suspending" ? "WebAssembly.Suspending" : name, arity, proto, (self, args, newTarget) => {
    if (newTarget === undefined) throwType("calling WebAssembly." + name + " constructor without new is invalid");
    return make(args, () => E.shapeFor(newTarget, r => E.rootShape(protoIn(r, name))));
  });
  realm.intrinsics.set("WebAssembly." + name + ".prototype", proto);
  if (name !== "Suspending") E.tag(proto, "WebAssembly." + name);
  on.append(name, c, P.Hidden);
  if (E.imaging.isOn && (name === "Module" || name === "Instance")) E.permitAllIn(proto, 1, []);
  return c;
}

function wrongThis(name: string): never {
  throwType("expected |this| value to be an instance of WebAssembly." + name);
}

function expectArguments(args: E.Args, count: int): void {
  if (args.length < count) throwType("Not enough arguments");
}

function descriptor(v: JS, name: string): JSObject {
  return E.objectOr("WebAssembly." + name + " expects its first argument to be an object", v);
}

function describe(module: string | null, name: string, kind: Kind): JSObject {
  const o = E.newObject();
  if (module !== null) o.createOrThrow("module", module);
  o.createOrThrow("name", name);
  o.createOrThrow("kind", ["function", "table", "memory", "global", "tag"][kind]);
  return o;
}

function defineModule(on: JSObject): void {
  const c = define(on, "Module", 1, proto => {}, (args, shape) => {
    const bytes = copyOfBytes(args.at(0));
    const options = new Options(args.at(1), "Module");
    return new ModuleObject(shape(), compile(bytes, options));
  });
  const moduleOf = (v: JS, what: string): Module =>
    v instanceof ModuleObject ? v.module : throwType("WebAssembly.Module." + what + " called with non WebAssembly.Module argument");
  operation(c, "customSections", 2, (self, args) => {
    expectArguments(args, 2);
    const m = moduleOf(args.at(0), "customSections");
    const name = E.toStr(args.at(1));
    return E.arrayOf(m.customs.filter(s => s.name === name).map(s => E.newBuffer(E.blockOf(m.bytes.slice(s.start, s.end)))));
  });
  operation(c, "imports", 1, (self, args) => {
    const m = moduleOf(args.at(0), "imports");
    return E.arrayOf(m.imports.filter(i => !isBuiltin(m, i.module, i.name)).map(i => describe(i.module, i.name, i.kind)));
  });
  operation(c, "exports", 1, (self, args) => E.arrayOf(moduleOf(args.at(0), "exports").exports.map(e => describe(null, e.name, e.kind))));
}

function defineInstance(on: JSObject): void {
  const members = (proto: JSObject): void => attribute(proto, "exports", self => (self instanceof InstanceObject ? self.exports : wrongThis("Instance")), null);
  define(on, "Instance", 1, members, (args, shape) => {
    const module = args.at(0);
    if (!(module instanceof ModuleObject)) E.throwAbout(E.About.Evaluating, "first argument to WebAssembly.Instance must be a WebAssembly.Module");
    expectObject(args.at(1), "Instance");
    const made = shape();
    return new InstanceObject(made, link(module.module, args.at(1))());
  });
}

function memoryMembers(proto: JSObject): void {
  const memory = (self: JS): MemoryObject =>
    self instanceof MemoryObject ? self : throwType("WebAssembly.Memory.prototype.buffer getter called with non WebAssembly.Memory |this| value");
  operation(proto, "grow", 1, (self, args) => {
    const m = memory(self);
    const more = unsigned(args.at(0), m.limits.is64);
    const before = m.enlarge(more);
    if (before >= 0) return address(before, m.limits.is64);
    if (m.pages() + more > MOST_PAGES) throwRange("WebAssembly.Memory.grow expects the grown size to be a valid page count");
    throwRange(m.pages() + more > m.most() ? "WebAssembly.Memory.grow would exceed the memory's declared maximum size" : "Out of memory");
  });
  attribute(proto, "buffer", self => memory(self).exposed(), null);
  operation(proto, "toFixedLengthBuffer", 0, self => memory(self).exposedAs(false));
  operation(proto, "toResizableBuffer", 0, self => {
    if (memory(self).limits.most < 0) throwType("WebAssembly.Memory.prototype.toResizableBuffer requires a memory with a maximum");
    return memory(self).exposedAs(true);
  });
}

function tableMembers(proto: JSObject): void {
  const table = (self: JS): TableObject => (self instanceof TableObject ? self : wrongThis("Table"));
  const value = (t: TableObject, args: E.Args): JS => refFromJS(t.type.elem, args.length < 2 ? defaultOf(t.type.elem) : args.at(1));
  const within = (t: TableObject, i: number, what: string): u32 =>
    i < t.size() ? (i as u32) : throwRange("WebAssembly.Table.prototype." + what + " expects an integer less than the length of the table");
  const expectVisible = (t: TableObject): void => {
    if (isHidden(t.type.elem)) throwType("Table of exnref cannot be used from JavaScript");
  };
  attribute(proto, "length", self => address(table(self).size(), table(self).is64), null);
  operation(proto, "grow", 1, (self, args) => {
    const t = table(self);
    const before = t.enlarge(unsigned(args.at(0), t.is64), value(t, args));
    return before >= 0 ? address(before, t.is64) : throwRange("WebAssembly.Table.prototype.grow could not grow the table");
  });
  operation(proto, "get", 1, (self, args) => {
    const t = table(self);
    expectVisible(t);
    return refToJS(t.at(within(t, unsigned(args.at(0), t.is64), "get")));
  });
  operation(proto, "set", 1, (self, args) => {
    const t = table(self);
    expectVisible(t);
    const i = within(t, unsigned(args.at(0), t.is64), "set");
    return void t.put(i, value(t, args));
  });
}

function makeTable(args: E.Args, shape: () => Shape): JSObject {
  const o = descriptor(args.at(0), "Table");
  const elem = typeNamed(o.getProp("element"));
  if (!isRef(elem)) throwType("WebAssembly.Table expects its 'element' field to be the string 'funcref' or 'externref'");
  const t = new TableObject(shape(), new TableType(elem, limitsIn(o, "Table", MOST_ELEMENTS)));
  const refuse = (): JS => throwType("WebAssembly.Table.prototype.constructor expects the second argument to be null or an instance of WebAssembly.Function");
  t.enlarge(t.type.limits.least, args.at(1) === undefined ? defaultOf(elem) : E.attempt(() => refFromJS(elem, args.at(1)), refuse));
  return t;
}

export function valueOfGlobal(g: GlobalObject): JS {
  if (isHidden(g.type)) throwType("Cannot get value of " + (g.type === T.V128 ? "v128" : "exnref") + " global");
  return isRef(g.type) ? refToJS(g.ref) : wordToJS(g.type, g.low);
}

function setGlobal(g: GlobalObject, v: JS): void {
  if (isHidden(g.type)) throwType("Cannot set value of " + (g.type === T.V128 ? "v128" : "exnref") + " global");
  if (isRef(g.type)) g.hold(refFromJS(g.type, v));
  else g.low = wordFromJS(g.type, v);
}

function globalMembers(proto: JSObject): void {
  const get: Native = self => valueOfGlobal(self instanceof GlobalObject ? self : wrongThis("Global"));
  operation(proto, "valueOf", 0, self => valueOfGlobal(self instanceof GlobalObject ? self : wrongThis("Global")));
  attribute(proto, "value", get, (self, args) => {
    if (!(self instanceof GlobalObject)) wrongThis("Global");
    if (!self.isMutable) throwType("WebAssembly.Global.prototype.value attempts to modify immutable global value");
    return void setGlobal(self, args.at(0));
  });
}

function makeGlobal(args: E.Args, shape: () => Shape): JSObject {
  const o = descriptor(args.at(0), "Global");
  const isMutable = E.toBoolean(o.getProp("mutable"));
  const type = typeNamed(o.getProp("value"));
  if (type === T.Bottom || type === T.V128) {
    throwType("WebAssembly.Global expects its 'value' field to be the string 'i32', 'i64', 'f32', 'f64', 'anyfunc', 'funcref', or 'externref'");
  }
  const g = new GlobalObject(shape(), type, isMutable);
  if (args.at(1) === undefined) g.ref = defaultOf(type);
  else setGlobal(g, args.at(1));
  return g;
}

function makeTag(args: E.Args, shape: () => Shape): JSObject {
  if (args.length === 0) throwType("WebAssembly.Tag constructor expects the tag type as the first argument.");
  const list = E.objectOr("WebAssembly.Tag constructor expects a tag type with the 'parameters' property.", E.getV(args.at(0), "parameters"));
  const types: ValType[] = E.iterableToList(list).map(typeNamed);
  if (types.includes(T.Bottom)) {
    throwType("WebAssembly.Tag constructor expects the 'parameters' field of the first argument to be a sequence of WebAssembly value types.");
  }
  return new TagObject(shape(), funcType(types, []), false);
}

function exceptionMembers(proto: JSObject): void {
  const exception = (self: JS): ExceptionObject =>
    self instanceof ExceptionObject ? self : self instanceof JSObject ? throwType("WebAssembly.Exception operation called on non-Exception object") : E.notAnObject(self);
  const tagOf = (v: JS, what: string): TagObject =>
    v instanceof TagObject ? v : throwType("WebAssembly.Exception." + what + "(): First argument must be a WebAssembly.Tag");
  operation(proto, "getArg", 2, (self, args) => {
    const e = exception(self);
    expectArguments(args, 2);
    const tag = tagOf(args.at(0), "getArg");
    if (tag !== e.tag) throwType("WebAssembly.Exception.getArg(): First argument does not match the exception tag");
    const index = Math.trunc(E.toNumber(args.at(1)));
    if (!(index >= 0 && index < tag.type.params.length)) throwRange("WebAssembly.Exception.getArg(): Index out of range");
    const i = (index + 0) as u32;
    const type = tag.type.params[i];
    if (isHidden(type)) throwType("WebAssembly.Exception.getArg(): argument type cannot be a V128 or exnref");
    const at = i + tag.type.params.slice(0, i).filter(t => t === T.V128).length;
    return isRef(type) ? refToJS(e.refs[at]) : wordToJS(type, e.words[at]);
  });
  operation(proto, "is", 1, (self, args) => {
    const e = exception(self);
    expectArguments(args, 1);
    return tagOf(args.at(0), "is") === e.tag;
  });
  attribute(proto, "stack", self => exception(self).stack, null);
}

function makeException(args: E.Args, shape: () => Shape): JSObject {
  const tag = args.at(0);
  if (!(tag instanceof TagObject)) throwType("WebAssembly.Exception constructor expects the first argument to be a WebAssembly.Tag");
  if (tag.isForJS) throwType("WebAssembly.Exception constructor does not accept WebAssembly.JSTag");
  const values = E.iterableToList(E.objectOr("WebAssembly.Exception constructor expects the payload argument to be an object", args.at(1)));
  const types = tag.type.params;
  if (values.length !== types.length) {
    throwType("WebAssembly.Exception constructor expects the number of paremeters in WebAssembly.Tag to match the tags parameter count.");
  }
  if (tag.type.isHidden) throwType("WebAssembly.Exception constructor doesn't support v128 or exnref types");
  const e = new ExceptionObject(shape(), tag);
  for (let i = 0; i < types.length; i++) {
    if (isRef(types[i])) e.refs[i] = refFromJS(types[i], values[i]);
    else e.words[i] = wordFromJS(types[i], values[i]);
  }
  if ((args.at(2) ?? null) === null) return e;
  const options = E.objectOr("WebAssembly.Exception expects its third argument to be an object", args.at(2));
  if (E.toBoolean(options.getProp("traceStack"))) e.stack = E.stackText(e, E.captureTrace(undefined));
  return e;
}

function isValid(bytes: Lasting<Uint8Array>, options: Options): boolean {
  try {
    options.decode(bytes, false);
    return true;
  } catch (e) {
    if (e instanceof Invalid) return false;
    throw e;
  }
}

/** Bytes that are shared are those of a module in another thread. */
export function moduleFrom(bytes: Own<Uint8Array>, hasStringBuiltins: boolean, constantsFrom: string | null, digest: string): JSObject {
  "use gate";
  const options = new Options(undefined, "");
  if (isShared(bytes)) options.sent = digest;
  options.hasStringBuiltins = hasStringBuiltins;
  options.constantsFrom = constantsFrom;
  return new ModuleObject(shapeOf("Module"), compile(lasting(bytes), options));
}

/** Null if there can be none. */
export function cloneOf(o: JSObject): JSObject | null {
  if (o instanceof ModuleObject) return new ModuleObject(shapeOf("Module"), o.module);
  if (!(o instanceof MemoryObject) || !o.limits.isShared) return null;
  const copy = new MemoryObject(shapeOf("Memory"), o.limits);
  copy.takeShareOf(o.block);
  return copy;
}

/** What the host has for responses. */
export const streaming = { run: (name: Atom, args: JS[]): JS => throwType("WebAssembly." + name + " is not supported") };

export function webAssemblyIn(r: E.Realm): JSObject {
  const known = r.intrinsics.get("WebAssembly");
  if (known !== undefined) return known;
  const before = realm;
  E.setRealm(r);
  const made = makeWebAssembly();
  E.setRealm(before);
  return made;
}

function makeWebAssembly(): JSObject {
  "use gate";
  const w = E.newProto(realm.objectProto);
  realm.intrinsics.set("WebAssembly", w);
  const error = (name: Atom): void => w.append(name, defineError("WebAssembly." + name, name), P.Hidden);
  error("CompileError");
  define(w, "Exception", 2, exceptionMembers, makeException);
  define(w, "Global", 1, globalMembers, makeGlobal);
  defineInstance(w);
  error("LinkError");
  define(w, "Memory", 1, memoryMembers, (args, shape) => newMemory(shape(), limitsIn(descriptor(args.at(0), "Memory"), "Memory", MOST_PAGES)));
  defineModule(w);
  error("RuntimeError");
  define(w, "Table", 1, tableMembers, makeTable);
  define(w, "Tag", 1, proto => {}, makeTag);
  operation(w, "compile", 1, (self, args) =>
    promised(() => {
      const bytes = copyOfBytes(args.at(0));
      const options = new Options(args.at(1), "compile");
      return () => new ModuleObject(shapeOf("Module"), compile(bytes, options));
    }),
  );
  operation(w, "instantiate", 1, (self, args) => instantiate(args.at(0), args.at(1), args.at(2)));
  operation(w, "validate", 1, (self, args) => isValid(copyOfBytes(args.at(0)), new Options(args.at(1), "validate")));
  operation(w, "compileStreaming", 1, (self, args) => streamed("compileStreaming", w, args));
  operation(w, "instantiateStreaming", 1, (self, args) => streamed("instantiateStreaming", w, args));
  const forJS = new TagObject(shapeOf("Tag"), funcType([EXTERNREF], []), true);
  attribute(w, "JSTag", () => forJS, null);
  operation(w, "promising", 0, (self, args) => {
    const f = args.at(0);
    return f instanceof ExportedFunction ? promising(f) : throwType("Argument 0 must be a WebAssembly exported function");
  });
  define(w, "Suspending", 1, proto => {}, (args, shape) => {
    if (args.length !== 1) throwType("new WebAssembly.Suspending() requires 1 argument");
    const f = args.at(0);
    return E.isCallable(f) ? new SuspendingObject(shape(), f) : throwType("Argument 0 must be a function");
  });
  error("SuspendError");
  E.tag(w, "WebAssembly");
  return w;
}
