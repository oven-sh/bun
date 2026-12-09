"use dough";
// The native functions of `path.posix` and `path.win32`.
import * as path from "../../bun/path/strings.ts";
import * as E from "../index.ts";
import { Args, JSObject, P } from "../index.ts";
import type { JS } from "../index.ts";
import { standInForPaths } from "./image.ts";
import { expose, optionOf, system, typeError } from "./system.ts";

function refuse(name: string, expected: string, v: JS): never {
  throw typeError('The "' + name + '" property must be of type ' + expected + ", got " + (E.isArray(v) ? "array" : E.typeOf(v)));
}

function unwrapped(v: JS): JS {
  "use noinline";
  return v instanceof E.StringObject ? E.toStr(v) : v;
}

/** All `String` objects are converted before anything is refused. */
function converted(v: JS): JS {
  "use inline";
  return typeof v === "string" || v === undefined ? v : unwrapped(v);
}

function checked(v: JS, name: string): string {
  "use inline";
  return typeof v === "string" ? v : refuse(name, "string", v);
}

function unusual(v: JS): string {
  "use noinline";
  return checked(unwrapped(v), "path");
}

function pathOf(v: JS): string {
  "use inline";
  return typeof v === "string" ? v : unusual(v);
}

function pathAt(v: JS, i: int): string {
  "use inline";
  return typeof v === "string" ? v : refuse("paths[" + i + "]", "string", v);
}

function allOf(args: Args): JS[] {
  return args.toArray().map<JS>(v => converted(v));
}

function areStrings(args: Args): boolean {
  for (let i = 0; i < args.length; i++) if (typeof args.at(i) !== "string") return false;
  return true;
}

function partsOf(v: JS): path.Parsed {
  if (!(v instanceof JSObject) || E.isArray(v)) refuse("pathObject", "object", v);
  const member = (name: Atom): string => {
    const value = optionOf(v, name);
    return value == null ? "" : E.toStr(value);
  };
  const root = member("root");
  const dir = member("dir");
  const base = member("base");
  const name = member("name");
  return new path.Parsed(root, dir, base, member("ext"), name);
}

function parsed<W extends Exact<boolean>>(isWindows: W, text: string, shape: E.Shape): JSObject {
  return path.parse<JSObject, W>(isWindows, text, (root, dir, base, ext, name) => {
    const made = new E.PlainObject(shape, 5);
    made.slots[0] = root;
    made.slots[1] = dir;
    made.slots[2] = base;
    made.slots[3] = ext;
    made.slots[4] = name;
    return made;
  });
}

function resolve<W extends Exact<boolean>>(isWindows: W, args: Args): string {
  "use inline";
  return args.length <= 3 ? resolveFew(isWindows, args.length, args.at(0), args.at(1), args.at(2)) : resolveAll(isWindows, args);
}

function resolveFew<W extends Exact<boolean>>(isWindows: W, count: int, a: JS, b: JS, c: JS): string {
  "use noinline";
  const [x, y, z] = [converted(a), converted(b), converted(c)];
  return system(() => path.resolve(isWindows, count, i => pathAt(i === 0 ? x : i === 1 ? y : z, i)));
}

function resolveAll<W extends Exact<boolean>>(isWindows: W, args: Args): string {
  "use noinline";
  if (areStrings(args)) return system(() => path.resolve(isWindows, args.length, i => pathAt(args.at(i), i)));
  const all = allOf(args);
  return system(() => path.resolve(isWindows, all.length, i => pathAt(all[i], i)));
}

function join<W extends Exact<boolean>>(isWindows: W, args: Args): string {
  "use inline";
  return args.length <= 3 ? joinFew(isWindows, args.length, args.at(0), args.at(1), args.at(2)) : joinAll(isWindows, args);
}

function joinFew<W extends Exact<boolean>>(isWindows: W, count: int, a: JS, b: JS, c: JS): string {
  "use noinline";
  const [first, second, third] = [converted(a), converted(b), converted(c)];
  const x = count > 0 ? pathAt(first, 0) : "";
  const y = count > 1 ? pathAt(second, 1) : "";
  const z = count > 2 ? pathAt(third, 2) : "";
  return path.join(isWindows, count, i => (i === 0 ? x : i === 1 ? y : z));
}

function joinAll<W extends Exact<boolean>>(isWindows: W, args: Args): string {
  "use noinline";
  if (areStrings(args)) return path.join(isWindows, args.length, i => pathAt(args.at(i), i));
  const all = allOf(args).map<string>((v, i) => pathAt(v, i));
  return path.join(isWindows, all.length, i => all[i]);
}

function relative<W extends Exact<boolean>>(isWindows: W, a: JS, b: JS): string {
  "use noinline";
  const [x, y] = [converted(a), converted(b)];
  const [from, to] = [checked(x, "from"), checked(y, "to")];
  return system(() => path.relative(isWindows, from, to));
}

function basename<W extends Exact<boolean>>(isWindows: W, v: JS, suffix: JS): string {
  "use inline";
  return suffix === undefined ? path.basename(isWindows, pathOf(v)) : basenameWithout(isWindows, v, suffix);
}

function basenameWithout(isWindows: boolean, a: JS, b: JS): string {
  "use noinline";
  const [text, suffix] = [converted(a), converted(b)];
  const end = checked(suffix, "ext");
  return path.basenameWithout(isWindows, checked(text, "path"), end);
}

function toNamespacedPath(v: JS): JS {
  const text = converted(v);
  return typeof text === "string" ? path.toNamespacedPathWindows(text) : text;
}

function define(on: JSObject, name: Atom, body: Own<E.Native>): void {
  const f = E.newNative(name, 1, body);
  if (E.imaging.isOn) E.permitted.set(f, false);
  if (E.imaging.isOn) E.pure.add(f);
  f.define("name", new E.Desc(E.Has.Value, 0, "bound " + name, undefined, undefined));
  on.append(name, f, P.All);
}

function newPosix(parts: E.Shape): JSObject {
  const o = E.newObject();
  define(o, "resolve", (self, args) => resolve(false, args));
  define(o, "normalize", (self, args) => path.normalize(false, pathOf(args.at(0))));
  define(o, "isAbsolute", (self, args) => {
    "use open";
    return path.isAbsolute(false, pathOf(args.at(0)));
  });
  define(o, "join", (self, args) => join(false, args));
  define(o, "relative", (self, args) => relative(false, args.at(0), args.at(1)));
  define(o, "toNamespacedPath", (self, args) => args.at(0));
  define(o, "dirname", (self, args) => path.dirname(false, pathOf(args.at(0))));
  define(o, "basename", (self, args) => basename(false, args.at(0), args.at(1)));
  define(o, "extname", (self, args) => path.extname(false, pathOf(args.at(0))));
  define(o, "format", (self, args) => path.format(false, partsOf(args.at(0))));
  define(o, "parse", (self, args) => parsed(false, pathOf(args.at(0)), parts));
  if (E.imaging.isOn) standInForPaths(o);
  return o;
}

function newWindows(parts: E.Shape): JSObject {
  const o = E.newObject();
  define(o, "resolve", (self, args) => resolve(true, args));
  define(o, "normalize", (self, args) => path.normalize(true, pathOf(args.at(0))));
  define(o, "isAbsolute", (self, args) => {
    "use open";
    return path.isAbsolute(true, pathOf(args.at(0)));
  });
  define(o, "join", (self, args) => join(true, args));
  define(o, "relative", (self, args) => relative(true, args.at(0), args.at(1)));
  define(o, "toNamespacedPath", (self, args) => toNamespacedPath(args.at(0)));
  define(o, "dirname", (self, args) => path.dirname(true, pathOf(args.at(0))));
  define(o, "basename", (self, args) => basename(true, args.at(0), args.at(1)));
  define(o, "extname", (self, args) => path.extname(true, pathOf(args.at(0))));
  define(o, "format", (self, args) => path.format(true, partsOf(args.at(0))));
  define(o, "parse", (self, args) => parsed(true, pathOf(args.at(0)), parts));
  return o;
}

export function exposePaths(binding: JSObject): void {
  expose(binding, "newPaths", 1, (self, args) => {
    const parts = E.realm.objectShape.with("root", P.All).with("dir", P.All).with("base", P.All).with("ext", P.All).with("name", P.All);
    return args.at(0) === true ? newWindows(parts) : newPosix(parts);
  });
}
