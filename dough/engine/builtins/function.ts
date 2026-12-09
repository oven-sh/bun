"use dough";
import { fixed, flat, guessCode, isGeneral, isInt32, isSpecialized, weak } from "dough";
import * as E from "../index.ts";
import { Closure, method, P, realm } from "../index.ts";
import type { JS, JSObject } from "../index.ts";

function bind(self: JS, args: E.Args): JS {
  "use open";
  return self instanceof Closure && E.isAsMade(self) ? E.boundTo(self, args.at(0), boundIn(args)) : bindAny(self, args);
}

function boundIn(args: E.Args): Fixed<JS> {
  "use inline";
  if (args.length <= 1) return E.NOTHING_BOUND;
  const bound = fixed<JS>(args.length - 1, args.at(1));
  for (let i = 2; i < args.length; i++) bound[i - 1] = args.at(i);
  return bound;
}

function bindAny(self: JS, args: E.Args): JS {
  "use noinline";
  if (self instanceof E.NativeFunction && E.isAsInstalled(self)) return E.boundTo(self, args.at(0), boundIn(args));
  const target = E.callableOr("|this| is not a function inside Function.prototype.bind", self);
  const proto = target.getProto();
  const bound = boundIn(args);
  const untouched = target instanceof Closure && (target.flags & E.O.Lazy) !== 0 ? target : null;
  const isUsual = target instanceof E.JSFunction && untouched === null && E.beginsAsFunctions(target);
  const length = untouched !== null ? untouched.code.arity : isUsual ? target.slot(0) : target.hasOwn("length") ? target.getProp("length") : undefined;
  const arity = isInt32(length) ? Math.max(length - bound.length, 0) : typeof length === "number" ? Math.max(E.toInteger(length) - bound.length, 0) : 0;
  const name = untouched !== null ? untouched.nameShown : isUsual ? target.slot(1) : target.getProp("name");
  if (typeof name === "string" && name.length + 6 > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  const shape = proto === realm.functionProto ? realm.functionShape : E.rootShape(proto);
  return new E.BoundFunction(shape.special(), target, args.at(0), bound, arity, typeof name === "string" ? name : "");
}

function refuse(): never {
  E.throwType("'arguments', 'callee', and 'caller' cannot be accessed in this context.");
}

const SAY_SO = "[Symbol.species] __proto__ userAgent platform hardwareConcurrency JSTag exports";
const ALL_SAY_SO = "ArrayBuffer SharedArrayBuffer TypedArray Map Set RegExp DisposableStack AsyncDisposableStack WebAssembly.Global";

/** Few accessors say that they get or set. */
const asked = weak<E.NativeFunction>(32), answers = fixed<string>(32, "");

function withoutSource(f: JSObject, name: string): string {
  const shown = E.conventions.goesByBun ? nameInText(f, name) : "&+`'*".includes(name.slice(-1)) ? "" : name;
  const text = flat("function " + shown + "() { [native code] }");
  if (f instanceof E.NativeFunction && f.isOfLanguage && !name.includes(" ")) [asked[f.serial & 31], answers[f.serial & 31]] = [f, text];
  return text;
}

function nameInText(f: JSObject, name: string): string {
  if ((!name.startsWith("get ") && !name.startsWith("set ")) || (f instanceof E.Builtin && E.isConstructor(f))) return name;
  const key = name.slice(4);
  if (!(f instanceof E.NativeFunction)) return (SAY_SO + " offset parent").split(" ").includes(key) ? name : key;
  if (SAY_SO.split(" ").includes(key)) return name;
  const intrinsics = f.ownRealm().intrinsics;
  for (const of of (key === "byteLength" ? "DataView " + ALL_SAY_SO : ALL_SAY_SO).split(" ")) {
    const found = intrinsics.get(of + ".prototype")?.getOwn(key === "[Symbol.toStringTag]" ? E.symToStringTag : E.keyOfString(key)).value;
    if (found instanceof E.Accessor && (found.getter === f || found.setter === f)) return name;
  }
  return key;
}

export function installFunction(): void {
  const proto = realm.functionProto;
  proto.getOwn("length");
  const c = E.constructor("Function", 1, proto, (self, args, newTarget) =>
    E.createFunction("function", E.Kind.Normal, args, newTarget ?? realm.intrinsic("Function")),
  );
  E.global("Function", c);
  realm.apply = method(proto, "apply", 2, (self, args) => {
    if (!E.isCallable(self) && E.conventions.goesByBun && args.at(1) != null) E.listFrom(args.at(1));
    const f = E.callee(self, E.About.Applied);
    return args.at(1) == null ? E.call0(f, args.at(0)) : E.apply(f, args.at(0), args.at(1));
  });
  method(proto, "bind", 1, (self, args) => bind(self, args));
  realm.call = method(proto, "call", 1, (self, args) => {
    if (isGeneral() && args.length === 2 && self === E.usual[E.HAS_OWN_PROPERTY]) return E.hasOwnProperty(args.at(0), args.at(1));
    if (isSpecialized() && self instanceof Closure) {
      guessCode(self, self.code);
      return self.code.call(self, args.at(0), args.from(1), undefined, null);
    }
    if (isGeneral()) E.noteUnusual();
    if (isSpecialized() && self instanceof E.NativeFunction && self.realm === realm) return self.body(args.at(0), args.from(1), undefined);
    return E.callOther(E.callee(self, E.About.Called), args.at(0), args.from(1), true);
  });
  method(proto, "toString", 0, self => {
    const isConverted = E.converting.aFunction;
    E.converting.aFunction = false;
    if (self instanceof E.NativeFunction && asked[self.serial & 31] === self) return answers[self.serial & 31];
    if (self instanceof Closure && self.code.source.showsText) return E.shownText(self.code, E.host.functionText(self.code, isConverted));
    const f = E.callableOr("Type error", self);
    const name = E.isUnnamed(f) ? "" : f instanceof E.Builtin ? f.ownName() : f instanceof Closure ? f.nameShown : f.hidesProto() ? "ProxyObject" : "";
    const isOfGuest = f instanceof E.NativeFunction && f.serial >= E.OF_GUEST;
    if (isOfGuest && (isConverted || !E.isHostRunning())) E.decline("The text of a function of a Dough module is not kept", null, name);
    if (isOfGuest && (f.flags & E.O.Constructor) !== 0 && !(f instanceof E.OfOld)) return "class " + name + " {}";
    const kind = isOfGuest ? f.getProp(E.symToStringTag) : undefined;
    if (typeof kind === "string") return (kind.startsWith("Async") ? "async " : "") + (!kind.includes("Generator") ? "function " : f instanceof E.OfOld ? "function* " : "*") + name + "() { [native code] }";
    return withoutSource(f, name);
  });
  const hasInstance = E.newNative("[Symbol.hasInstance]", 1, (self, args) => E.ordinaryHasInstance(self, args.at(0)));
  proto.append(E.symHasInstance, hasInstance, 0);
  realm.hasInstance = hasInstance;
  const thrower = E.newNative("", 0, refuse);
  E.freeze(thrower, true);
  realm.refusal = new E.Accessor(thrower, thrower);
  for (const name of ["caller", "arguments"]) {
    const rule = new E.LegacyAccessor(thrower, thrower, name === "caller");
    const get = E.newNative("get " + name, 0, self => (rule.appliesTo(self) ? rule.valueFor(self) : refuse()));
    const set = E.newNative("set " + name, 1, self => (rule.appliesTo(self) ? undefined : refuse()));
    proto.append(name, E.conventions.goesByBun ? new E.LegacyAccessor(get, set, name === "caller") : rule, P.Configurable | P.Accessor);
  }
}
