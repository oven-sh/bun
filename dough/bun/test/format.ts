"use dough";
// How snapshots and diffs show values.
import { EMPTY, stackGuard, TextBuilder } from "dough";
import { DateObject } from "../../engine/builtins/date.ts";
import { stringify } from "../../engine/builtins/json.ts";
import { ProxyObject } from "../../engine/builtins/proxy.ts";
import { registeredSymbol } from "../../engine/builtins/symbol.ts";
import { JSWeakMap, JSWeakSet } from "../../engine/builtins/weak.ts";
import * as E from "../../engine/index.ts";
import { Closure, JSArray, JSObject, JSSymbol, P } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";
import { Printer, typedName } from "../../engine/host/inspect.ts";
import { bytesOf } from "../../engine/host/system.ts";
import { AsymmetricMatcher, dataOf } from "../equal/deep-equals.ts";

/** As messages show a value. */
export function show(v: JS): string {
  const p = new Printer(0, 8, false);
  p.callsGetters = true;
  p.value(v);
  return p.out.finish();
}

export function showUnquoted(v: JS): string {
  return typeof v === "string" ? v : show(v);
}

export function isClass(f: JSObject): boolean {
  return f instanceof Closure ? f.code.isClass : !(f instanceof E.BoundFunction) && E.isConstructor(f);
}

function declaredName(o: JSObject | null): string {
  if (o === null) return "";
  const tag = o.getProp(E.symToStringTag);
  if (typeof tag === "string" && tag !== "") return tag;
  if (o instanceof E.BoundFunction) return "bound " + declaredName(o.target);
  const name = o instanceof Closure ? o.name : o instanceof E.JSFunction ? dataOf(o, "name") : "";
  return typeof name === "string" ? name : "";
}

export function classNameOf(v: JS): string {
  if (!(v instanceof JSObject)) return "";
  if (v instanceof E.JSFunction) return declaredName(v);
  const name = E.classNameOf(v);
  const tag = name === "Object" ? dataOf(v, E.symToStringTag) : undefined;
  return typeof tag === "string" ? tag : v instanceof E.Namespace ? "Module" : name;
}

export function nameOfFunction(f: JS): string {
  const name = f instanceof JSObject ? (dataOf(f, "displayName") ?? dataOf(f, "name")) : undefined;
  return typeof name === "string" ? name : "";
}

/** What a matcher looks like: a text, and then perhaps a value. */
export abstract class ShownMatcher extends AsymmetricMatcher {
  abstract label(): string;
  sample(): JS | Empty {
    return EMPTY;
  }
}

function textOfKey(key: Key): string {
  return key instanceof JSSymbol ? (key.description ?? "") : String(key);
}

function byCodePoints(a: string, b: string): int {
  let i = 0;
  while (i < a.length && i < b.length && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i === a.length || i === b.length ? a.length - b.length : a.codePointAt(i)! - b.codePointAt(i)!;
}

function isWide(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 255) return true;
  return false;
}

const ELEMENTS = ["react.transitional.element", "react.element", "react.fragment"].map(registeredSymbol);

export const serializers: JSObject[] = [];

class Formatter {
  readonly out = new TextBuilder();
  private indent = 0;
  private quotes = true;
  private written = 0;
  private readonly open = new Set<JSObject>();

  constructor(
    /** It showed what is not enumerable, and called no getters. */
    private readonly isOlder: boolean,
    private readonly usesSerializers: boolean,
  ) {}

  private add(s: string): void {
    this.out.add(s);
    this.written += s.length;
  }

  private get margin(): string {
    return "  ".repeat(Math.min(this.indent, 32));
  }

  private breakAtTop(): void {
    if (this.indent === 0) this.add("\n");
  }

  value(v: JS): void {
    if (this.usesSerializers && this.serialized(v)) return;
    if (typeof v === "string") this.string(v);
    else if (v instanceof JSObject) this.object(v);
    else if (v instanceof JSSymbol) this.add((v.description ?? "") === "" ? "Symbol" : "Symbol(" + v.description! + ")");
    else if (v instanceof E.JSBigInt) this.add(v.toString(10) + "n");
    else this.add(typeof v === "number" && Object.is(v, -0) ? "-0" : E.toStr(v));
  }

  private serialized(v: JS): boolean {
    const plugin = serializers.slice().findLast(s => E.toBoolean(E.call1(s.getProp("test"), s, v)));
    if (plugin === undefined) return false;
    const margin = this.margin;
    const again = E.newNative("", 1, (self, args) => snapshotOf(args.at(0), false).trim());
    const indented = E.newNative("", 1, (self, args) => margin + "  " + E.toStr(args.at(0)).replaceAll("\n", "\n" + margin + "  "));
    const config = E.objectWith("indent", "  ");
    const serialize = plugin.getProp("serialize");
    const text = E.isCallable(serialize)
      ? E.callWith(serialize, plugin, [v, config, margin, this.indent, E.newArray([]), again])
      : E.callWith(plugin.getProp("print"), plugin, [v, again, indented, config, E.newObject()]);
    if (typeof text !== "string") E.throwType("A snapshot serializer must return a string, received " + E.typeOf(text));
    this.add(this.indent === 0 && text.includes("\n") ? "\n" + text + "\n" : text);
    return true;
  }

  private string(s: string): void {
    if (!this.quotes) return this.add(s);
    const around = s.includes("\n") || s.includes("\r") ? "\n" : "";
    this.add(around + '"' + s.replaceAll("\r\n", "\n").replaceAll("\r", "\n") + '"' + around);
  }

  private object(o: JSObject): void {
    stackGuard();
    if (o instanceof E.StringObject) return this.boxed(E.toStr(o));
    if (o instanceof E.RegExpObject) return this.add(E.toStr(o));
    if (this.written > 1000000) return this.add(o instanceof JSArray ? "[Array]" : "[Object]");
    if (o instanceof ShownMatcher) return this.matcher(o);
    const isFunction = (o.flags & E.O.Callable) !== 0;
    if (isFunction && isClass(o)) return this.add(classNameOf(o) === "" ? "[class]" : "[class " + classNameOf(o) + "]");
    if (isFunction) return this.add(declaredName(o) === "" ? "[Function]" : "[Function: " + declaredName(o) + "]");
    if (o instanceof E.ErrorObject) return this.error(o);
    if (o instanceof E.JSPromise) return this.add("Promise {}");
    if (o instanceof E.BufferView || o instanceof E.BufferObject) return this.binary(o);
    if (o instanceof JSWeakMap || o instanceof JSWeakSet) return this.add(o instanceof JSWeakMap ? "WeakMap {}" : this.margin + "WeakSet {}");
    if (o instanceof DateObject) return this.add(E.toStr(stringify(o, undefined, 0)).slice(1, -1));
    if (o instanceof ProxyObject || o instanceof E.ArgumentsObject || o instanceof E.NativeIterator || o instanceof E.GeneratorObject) {
      return this.add(E.toStr(stringify(o, undefined, this.indent) ?? ""));
    }
    if (this.open.has(o)) return this.add("[Circular]");
    const quotes = this.quotes;
    const kind = o.getOwn("$$typeof").value;
    this.open.add(o);
    this.quotes = true;
    if (o instanceof JSArray) this.array(o);
    else if (o instanceof E.Collection) this.collection(o);
    else if (kind instanceof JSSymbol && ELEMENTS.indexOf(kind) >= (this.isOlder ? 1 : 0)) this.element(o);
    else this.properties(o);
    this.quotes = quotes;
    this.open.delete(o);
  }

  private matcher(m: ShownMatcher): void {
    const sample = m.sample();
    this.add(m.label());
    if (sample !== EMPTY) this.value(sample);
  }

  private boxed(s: string): void {
    if (s === "") return this.add("String {}");
    this.breakAtTop();
    this.add("String {\n");
    for (let i = 0; i < s.length; i++) this.add(this.margin + '  "' + i + '": "' + s[i] + '",\n');
    this.add("}\n");
  }

  private error(e: JSObject): void {
    const message = E.toStr(e.getProp("message") ?? "");
    this.add("[" + classNameOf(e) + (message === "" ? "]" : ": " + message + "]"));
  }

  private array(a: JSArray): void {
    const length = a.length;
    if (length === 0) return this.add("[]");
    this.breakAtTop();
    this.add("[");
    this.indent++;
    for (let i = 0; i < length; i++) {
      this.add("\n" + this.margin);
      this.value(E.getIndex(a, i));
      this.add(",");
    }
    this.indent--;
    this.add("\n" + this.margin + "]");
    this.breakAtTop();
  }

  private collection(c: E.Collection): void {
    const isMap = c instanceof E.JSMap;
    if (!isMap) this.add(this.margin);
    if (c.size === 0) return this.add(isMap ? "Map {}" : "Set {}");
    this.add(isMap ? "\nMap {\n" : "\nSet {\n");
    this.indent++;
    E.forEachOf(E.getIterator(c), item => {
      this.add(this.margin);
      this.value(isMap ? E.getV(item, 0) : item);
      if (isMap) this.add(" => ");
      if (isMap) this.value(E.getV(item, 1));
      this.add(",\n");
    });
    this.indent--;
    this.add(this.margin + "}\n");
  }

  /** Empty if it is not shown. */
  private property(o: JSObject, key: Key): JS | Empty {
    if (this.isOlder && (o.getOwn(key).flags & P.Accessor) !== 0) return EMPTY;
    return E.attempt<JS | Empty>(
      () => E.seen(o, key),
      () => EMPTY,
    );
  }

  private properties(o: JSObject): void {
    const isHidden = (key: Key): boolean => !E.isEnumerable(o, key) && (!this.isOlder || key === "__proto__" || key === E.symToStringTag);
    const keys = (this.isOlder && o instanceof E.Namespace ? [] : o.ownKeys()).filter(key => textOfKey(key) !== "constructor" && !isHidden(key));
    keys.sort((a, b) => byCodePoints(textOfKey(a), textOfKey(b)));
    let count = 0;
    for (const key of keys) {
      const value = this.property(o, key);
      if (value === EMPTY) continue;
      if (count++ === 0) this.begin(o);
      const text = textOfKey(key);
      this.add("\n" + this.margin + (key instanceof JSSymbol ? "[Symbol(" + text + ")]" : isWide(text) ? '"' + text + '"' : E.toStr(stringify(text, undefined, 0))) + ": ");
      this.value(value);
      this.add(",");
    }
    if (count === 0) return this.add(classNameOf(o) === "Object" ? "{}" : classNameOf(o) + " {}");
    this.indent--;
    this.add("\n" + this.margin + "}");
    this.breakAtTop();
  }

  private begin(o: JSObject): void {
    const own = declaredName(o);
    const name = own !== "" && own !== "Object" ? own : declaredName(o.getProto());
    if (name !== "" && name !== "Object") this.add(name + " ");
    this.breakAtTop();
    const ofClass = classNameOf(o);
    this.add(ofClass === "" || ofClass === "Object" ? "{" : ofClass + " {");
    this.indent++;
  }

  private binary(o: JSObject): void {
    const count = o instanceof E.TypedArray ? o.length : bytesOf(o, "").length;
    const isBuffer = o instanceof E.TypedArray && o.kind === E.Elem.U8 && classNameOf(o) === "Buffer";
    if (count > 0 || isBuffer) this.breakAtTop();
    const margin = this.margin + (isBuffer ? "  " : "");
    const isShared = o instanceof E.BufferObject && o.block.isShared;
    const other = o instanceof E.BufferView ? "DataView" : isShared ? "SharedArrayBuffer" : "ArrayBuffer";
    this.add(isBuffer ? "{\n" + margin + '"data": [' : (o instanceof E.TypedArray ? typedName(o) : other) + " [");
    for (let i = 0; i < count; i++) this.add("\n" + margin + "  " + E.toStr(o instanceof E.TypedArray ? o.at(i) : bytesOf(o, "")[i]) + ",");
    this.add(count > 0 ? "\n" + margin + "]" : "]");
    if (isBuffer) this.add(",\n" + margin + '"type": "Buffer",\n' + this.margin + "}");
    if (count > 0 || isBuffer) this.breakAtTop();
  }

  private attributes(props: JSObject, count: int): void {
    let needsSpace = true;
    let i = 0;
    this.indent++;
    for (const key of E.enumerableKeys(props)) {
      i++;
      if (key === "children") continue;
      this.add((needsSpace ? " " : "") + textOfKey(key).slice(0, 128) + "=");
      needsSpace = false;
      this.value(props.getProp(key));
      if (i + 1 < count) this.add(i > 3 ? "\n" + this.margin : " ");
    }
    this.indent--;
  }

  private element(e: JSObject): void {
    const type = e.getProp("type");
    const name = type === undefined ? "unknown" : type instanceof JSSymbol ? "" : type instanceof JSObject ? declaredName(type) || "NoName" : E.toStr(type);
    const key = e.getProp("key");
    const props = e.getProp("props");
    this.add("<" + name + (key == null ? "" : " key="));
    if (key != null) this.value(key);
    if (!(props instanceof JSObject)) return this.add(" />");
    const children = props.getProp("children");
    this.attributes(props, E.enumerableKeys(props).length - (children === undefined ? 0 : 1));
    const kind = children instanceof JSObject ? children.getOwn("$$typeof").value : undefined;
    if (typeof children === "string") {
      if (children === "") return;
      this.add(children.length < 128 ? ">" + children : ">\n" + this.margin + "  " + children + "\n" + this.margin);
    } else if (children instanceof JSArray || (kind instanceof JSSymbol && ELEMENTS.includes(kind))) {
      const all = children instanceof JSArray ? E.listFrom(children) : [children];
      if (all.length === 0) return;
      this.add(">");
      this.indent++;
      this.quotes = false;
      for (const child of all) {
        this.add("\n" + this.margin);
        this.value(child);
      }
      this.indent--;
      this.add("\n" + this.margin);
    } else {
      return this.add(" />");
    }
    this.add("</" + name + ">");
  }
}

export function snapshotOf(v: JS, isOlder: boolean): string {
  const f = new Formatter(isOlder, !isOlder && serializers.length > 0);
  f.value(v);
  return f.out.finish();
}

export function forDiff(v: JS): string {
  const f = new Formatter(false, false);
  f.value(v);
  const text = f.out.finish();
  const end = text.endsWith("\n") ? text.length - 1 : text.length;
  return text.slice(text.startsWith("\n") && end > 0 ? 1 : 0, end);
}
