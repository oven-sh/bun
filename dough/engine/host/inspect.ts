"use dough";
// From the Formatter of jsc/ConsoleObject.rs
import { ch, EMPTY, isInt32, Narrow, stackGuard, TextBuilder, unitsOf, validUtf8 } from "dough";
import { pretty, RESET } from "../../bun/text/colors.ts";
import { DataViewObject } from "../builtins/data-view.ts";
import { DateObject } from "../builtins/date.ts";
import { Stack } from "../builtins/disposal.ts";
import { stringify } from "../builtins/json.ts";
import { ProxyObject } from "../builtins/proxy.ts";
import { registeredSymbol } from "../builtins/symbol.ts";
import { JSWeakMap, JSWeakSet } from "../builtins/weak.ts";
import * as E from "../index.ts";
import { Accessor, ErrorObject, JSArray, JSObject, JSSymbol, O, P, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { DOMExceptionObject } from "../web/dom-exception.ts";
import { builtin, isBuffer } from "./builtins.ts";
import { printErrorLike } from "./inspect-errors.ts";
import { isElement, printElement, printEvent } from "./inspect-more.ts";
import { classOf, dataOf, eachNamedProperty, eachProperty, eachPropertyInOrder, isClass, nameOf, objectName } from "./inspect-names.ts";
import { ownFormat, propertyOf, textOfKey } from "./inspect-names.ts";
import { Json, Printable, symPrintAs, Thrown } from "./printable.ts";
import { bytesOf } from "./system.ts";
import { EventObject } from "./web/events.ts";

export { webPrototypes } from "./inspect-names.ts";
export { Printable, symPrintAs };

const WIDTH = 80;
export const TYPED = "Int8 Uint8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float16 Float32 Float64 BigInt64 BigUint64".split(" ");
const TYPED_NAMES = TYPED.map(name => name + "Array");
const symInspect = registeredSymbol("nodejs.util.inspect.custom");
export const DIM = "\x1b[0m\x1b[2m";
export const RED = "\x1b[0m\x1b[31m";
export const GREEN = "\x1b[0m\x1b[32m";
export const YELLOW = "\x1b[0m\x1b[33m";
export const BLUE = "\x1b[0m\x1b[34m";
export const CYAN = "\x1b[0m\x1b[36m";

export function typedName(a: E.TypedArray): string {
  return TYPED_NAMES[a.kind];
}

function addQuoted(out: TextBuilder, s: string): void {
  out.addCode(34);
  let done = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 32 && c !== 34 && c !== 92 && c !== 0xfeff && (c & 0xfffe) !== 0x2028) continue;
    out.addPart(s, done, i);
    done = i + 1;
    const simple = '"\\\b\f\n\r\t'.indexOf(s[i]);
    out.add(simple >= 0 ? "\\" + '"\\bfnrt'[simple] : "\\u" + c.toString(16).toUpperCase().padStart(4, "0"));
  }
  out.addPart(s, done, s.length);
  out.addCode(34);
}

export function quoted(s: string): string {
  const out = new TextBuilder();
  addQuoted(out, s);
  return out.finish();
}

const isWide = (s: string): boolean => !(unitsOf(s) instanceof Narrow);

function isPlainName(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (((c | 32) < 97 || (c | 32) > 122) && c !== ch("$") && c !== ch("_") && (i === 0 || (c ^ 48) >= 10)) return false;
  }
  return s.length > 0;
}

export const enum Tag {
  String,
  Undefined,
  Number,
  Null,
  Boolean,
  BigInt,
  Symbol,
  /** Those before are shown in a few words. These can lead to themselves. */
  Array,
  Object,
  Function,
  Class,
  Map,
  Set,
  Event,
  JSX,
  /** It looks after that itself. */
  Error,
  TypedArray,
  Iterator,
  Custom,
  Global,
  Private,
  Promise,
  JSON,
  Accessor,
  Proxy,
  Revoked,
}

export const enum Level {
  Normal,
  Warn,
  Full,
}

export const isStringLike = (v: JS): boolean => typeof v === "string" || v instanceof E.StringObject;

function isShownAsJson(o: JSObject): boolean {
  if (o instanceof E.NativeIterator) return o instanceof E.GeneratorObject || o.steps === E.Steps.String;
  return o instanceof DateObject || o instanceof E.AsyncGenerator || o instanceof E.GeneratorOfGuest || o instanceof Stack;
}

/** Bun gives up where its stack ends, and the text grows by the square of the depth. In millionths, a little less than what each takes there */
function shareOfStack(tag: Tag, isOrdered: boolean): int {
  return tag === Tag.Object ? (isOrdered ? 113 : 337) : tag === Tag.Array ? 70 : tag === Tag.Map ? 155 : tag === Tag.Set ? 145 : 0;
}

/** The properties of one object, as they are gone through */
class Listing {
  constructor(
    readonly of: JSObject,
    public count: int,
    public breaks: boolean,
  ) {}
}

/** As `console.log` of Bun shows values. */
export class Printer {
  readonly out = new TextBuilder();
  /** How long the line is taken to be. */
  column = 0;
  depth = 0;
  /** What `deepest` is outside of the properties of an error, or -1 */
  deepestOutside: number = -1;
  hasColors = false;
  quotesStrings = true;
  quotesKeys = false;
  isOrdered = false;
  callsGetters = false;
  /** Snapshots and diffs do not go into what a request or a response has. */
  isForTests = false;
  skipsCustom = false;
  showsBytesAsText = false;
  hadErrors = false;
  level = Level.Full;
  /** It is asked first about objects, arrays and proxies. */
  special: ((o: JSObject) => string | null) | null = null;
  readonly open = new Set<JSObject>();
  private method: JS = undefined;
  private stackTaken = 0;

  constructor(
    public indent: int,
    public deepest: number,
    public oneLine: boolean,
  ) {}

  /** What counts towards the length of the line. */
  add(s: string): void {
    this.out.add(s);
    this.column += s.length;
  }

  tint(sequence: string): void {
    if (this.hasColors) this.out.add(sequence);
  }

  tinted(sequence: string, s: string): void {
    if (!this.hasColors) return this.out.add(s);
    this.out.add(sequence);
    this.out.add(s);
    this.out.add(RESET);
  }

  /** With `<red>` and the like, so not for what scripts supply */
  pretty(format: string): void {
    this.out.add(pretty(format, this.hasColors));
  }

  writeIndent(): void {
    for (let i = 0; i < this.indent; i++) this.out.add("  ");
  }

  newLine(): void {
    this.out.addCode(10);
    this.writeIndent();
  }

  /** `format` is like that of `pretty`. */
  line(format: string): void {
    this.newLine();
    this.pretty(format);
  }

  comma(): void {
    this.tinted(DIM, ",");
    this.column++;
  }

  indented(body: () => void): void {
    this.indent++;
    body();
    this.indent--;
  }

  resetLine(): void {
    this.column = this.indent * 2;
  }

  private isFull(): boolean {
    if (this.column <= WIDTH) return false;
    this.resetLine();
    return true;
  }

  tagOf(v: JS, hidesGlobal: boolean, skipsCustom: boolean): Tag {
    if (typeof v === "string") return Tag.String;
    if (typeof v === "number") return Tag.Number;
    if (v instanceof JSObject) return this.tagOfObject(v, hidesGlobal, skipsCustom);
    if (v == null) return v === null ? Tag.Null : Tag.Undefined;
    if (typeof v === "boolean") return Tag.Boolean;
    return v instanceof JSSymbol ? Tag.Symbol : v instanceof Accessor ? Tag.Accessor : Tag.BigInt;
  }

  private tagOfObject(o: JSObject, hidesGlobal: boolean, skipsCustom: boolean): Tag {
    if (o instanceof ProxyObject) return o.handler === null ? Tag.Revoked : Tag.Proxy;
    if (o instanceof Printable) return Tag.Private;
    this.method = ownFormat(o);
    if (this.method !== undefined) return Tag.Private;
    if (!skipsCustom) {
      this.method = propertyOf(o, symInspect);
      if (E.isCallable(this.method)) return Tag.Custom;
    }
    if ((o.flags & O.Callable) !== 0) return isClass(o) ? Tag.Class : Tag.Function;
    if (o === realm.global || o instanceof E.OtherGlobal) return hidesGlobal ? Tag.Global : Tag.Object;
    if (isElement(o)) return Tag.JSX;
    if (E.isOrdinary(o)) return Tag.Object;
    if (o instanceof JSArray || o instanceof E.ArgumentsObject) return Tag.Array;
    if (o instanceof ErrorObject) return o instanceof DOMExceptionObject ? Tag.Object : Tag.Error;
    if (o instanceof E.StringObject || o instanceof E.RegExpObject) return Tag.String;
    if (o instanceof E.PrimitiveObject) return typeof o.value === "number" ? Tag.Number : typeof o.value === "boolean" ? Tag.Boolean : Tag.Object;
    if (o instanceof E.JSMap || o instanceof JSWeakMap) return Tag.Map;
    if (o instanceof E.JSSet || o instanceof JSWeakSet) return Tag.Set;
    if (o instanceof E.CollectionIterator) return Tag.Iterator;
    if (o instanceof E.JSPromise) return Tag.Promise;
    if (o instanceof E.BufferView || o instanceof E.BufferObject) return Tag.TypedArray;
    if (o instanceof EventObject) return Tag.Event;
    return isShownAsJson(o) ? Tag.JSON : Tag.Object;
  }

  /** What has been asked for */
  value(v: JS): void {
    this.as(this.tagOf(v, false, false), v);
  }

  /** What is in something else */
  part(v: JS): void {
    this.as(this.tagOf(v, true, this.skipsCustom), v);
  }

  /** `tag` has just been found. */
  as(tag: Tag, v: JS): void {
    if (v instanceof JSObject) return this.object(tag, v);
    if (typeof v === "string") return this.string(v, v);
    if (v instanceof JSSymbol) {
      const description = v.description ?? "";
      this.column += description === "" ? 6 : description.length + 8;
      return this.tinted(BLUE, "Symbol(" + description + ")");
    }
    if (v instanceof Accessor) {
      const text = v.getter === undefined ? (v.setter === undefined ? "" : "[Setter]") : v.setter === undefined ? "[Getter]" : "[Getter/Setter]";
      return this.tinted("\x1b[36m", text);
    }
    if (isInt32(v) && !this.hasColors) {
      const before = this.out.length;
      this.out.addInt(v);
      this.column += this.out.length - before;
      return;
    }
    const text = typeof v === "number" && Object.is(v, -0) ? "-0" : E.toStr(v);
    this.column += text.length;
    this.tinted(v === undefined ? DIM : YELLOW, v instanceof E.JSBigInt ? text + "n" : text);
  }

  private object(tag: Tag, o: JSObject): void {
    stackGuard();
    if (o instanceof Thrown) return this.out.add("[native code: Exception]");
    const isMarked = tag >= Tag.Array && tag < Tag.Error;
    if (isMarked && this.open.has(o)) return this.tinted(CYAN, "[Circular]");
    const text = tag === Tag.Object || tag === Tag.Array || tag === Tag.Proxy ? (this.special?.(o) ?? null) : null;
    if (text !== null) return this.out.add(text);
    const taken = this.stackTaken;
    if ((this.stackTaken += shareOfStack(tag, this.isOrdered)) > 1000000) E.throwRange("Maximum call stack size exceeded.");
    if (isMarked) this.open.add(o);
    switch (tag) {
      case Tag.Object:
        this.properties(o);
        break;
      case Tag.Array:
        this.array(o);
        break;
      case Tag.String:
        this.string(E.toStr(o), o);
        break;
      case Tag.Number:
      case Tag.Boolean:
        this.boxed(o, tag === Tag.Number ? "Number" : "Boolean");
        break;
      case Tag.Function:
        this.function(o);
        break;
      case Tag.Class:
        this.class(o);
        break;
      case Tag.Map:
      case Tag.Set:
        this.collection(o, tag === Tag.Map);
        break;
      case Tag.Event:
        printEvent(this, o);
        break;
      case Tag.JSX:
        printElement(this, o);
        break;
      case Tag.Error:
        printErrorLike(this, o, false);
        break;
      case Tag.TypedArray:
        this.binary(o);
        break;
      case Tag.Iterator:
        this.iterator(o as E.CollectionIterator);
        break;
      case Tag.Custom:
        this.custom(o, this.method);
        break;
      case Tag.Global:
        this.column += 15;
        this.tinted("\x1b[36m", "[Global Object]");
        break;
      case Tag.Private:
        if (o instanceof Printable) o.print(this);
        else this.record(o, E.callWith(this.method, o, [this.hasColors, this.oneLine, this.quotesStrings, this.indent, this.depth, this.deepest]));
        break;
      case Tag.Promise:
        if (!this.oneLine && this.isFull()) this.newLine();
        this.out.add("Promise { ");
        this.tinted(CYAN, ["<pending>", "<resolved>", "<rejected>"][(o as E.JSPromise).state]);
        this.out.add(" }");
        break;
      case Tag.Proxy: {
        let target: JS = o;
        while (target instanceof ProxyObject && target.handler !== null) target = target.target;
        this.value(target);
        break;
      }
      case Tag.Revoked:
        this.column += 15;
        this.tinted(CYAN, "<Revoked Proxy>");
        break;
      default:
        this.json(o, o instanceof DateObject);
    }
    if (isMarked) this.open.delete(o);
    this.stackTaken = taken;
  }

  /** Whatever its tag is */
  plain(o: JSObject): void {
    this.object(Tag.Object, o);
  }

  private jsonText(s: string, v: JS): void {
    if (isWide(s)) this.json(v, false);
    else addQuoted(this.out, s);
  }

  /** `s` is what `v` says as a string. */
  string(s: string, v: JS): void {
    this.column += s.length;
    if (v instanceof E.RegExpObject) return this.tinted(RED, s);
    if (this.quotesStrings && s === "") return this.out.add('""');
    const isBoxed = !this.quotesStrings && v instanceof E.StringObject;
    if (!this.quotesStrings && !isBoxed) return this.out.add(s);
    this.tint(GREEN);
    if (isBoxed) this.out.add("[String: ");
    this.jsonText(s, v);
    if (isBoxed) this.out.add("]");
    this.tint(RESET);
  }

  private boxed(o: JSObject, kind: string): void {
    const name = classOf(o);
    const text = "[" + (name === kind ? kind : kind + " (" + name + ")") + ": " + E.toStr(o) + "]";
    this.column += name !== kind && kind === "Number" ? text.length - 2 : text.length;
    this.tinted(YELLOW, text);
  }

  private function(f: JSObject): void {
    const name = nameOf(f);
    const kind = nameOf(f.getProto());
    this.tinted("\x1b[36m", "[" + (kind || "Function") + (name === "" || name === kind ? "]" : ": " + name + "]"));
  }

  private class(c: JSObject): void {
    const name = nameOf(c);
    const proto = c.getProto();
    const above = E.isCallable(proto) && isClass(proto) ? nameOf(proto) : "";
    this.column += name.length + above.length;
    this.tinted("\x1b[36m", "[class " + (name || "(anonymous)") + (above === "" ? "]" : " extends " + above + "]"));
  }

  private json(v: JS, isDate: boolean): void {
    const made = stringify(v, undefined, this.indent);
    const text = typeof made === "string" ? made : "";
    this.column += text.length;
    if (!isDate) return this.out.add(text);
    const short = text.slice(0, 36);
    this.tinted("\x1b[0m\x1b[35m", short === "null" ? "Invalid Date" : short.length > 2 ? short.slice(1, -1) : short);
  }

  private record(o: JSObject, shown: JS): void {
    if (typeof shown === "string") return this.out.add(shown);
    const toJSON = shown === undefined ? undefined : o.getProp("toJSON");
    const isHeaders = shown === Json.AfterName;
    if (toJSON === undefined && (isHeaders || shown === undefined)) return this.plain(o);
    if (toJSON === undefined) return this.out.add(shown === Json.AsObject ? "undefined" : "{}");
    if (isHeaders) this.column += 8;
    if (isHeaders) this.pretty("<r>Headers ");
    const result = E.call0(toJSON, o);
    const before = this.quotesKeys;
    this.quotesKeys = true;
    if (shown !== Json.AsItIs && result instanceof JSObject) this.as(Tag.Object, result);
    else this.value(result);
    this.quotesKeys = before;
  }

  private custom(o: JSObject, method: JS): void {
    const left = Math.max(this.deepest - this.depth, 0);
    const options = E.objectWith("stylize", E.getV(builtin("internal/web"), this.hasColors ? "stylizeWithColor" : "stylizeWithNoColor"));
    options.append("depth", this.deepest, P.All);
    options.append("colors", this.hasColors, P.All);
    const result = E.call3(method, o, left, options, E.getV(builtin("internal/bun/util/inspect"), "inspect"));
    if (isStringLike(result)) this.out.add(E.toStr(result));
    else this.as(this.tagOf(result, false, result === o), result);
  }

  private binary(o: JSObject): void {
    const out = this.out;
    const text = this.showsBytesAsText && o instanceof E.Uint8Elements ? validUtf8(o.bytes()) : null;
    if (text !== null) return this.tinted(GREEN, quoted(text));
    const count = o instanceof E.TypedArray ? o.length : bytesOf(o, "").length;
    if (o instanceof E.TypedArray) out.add(isBuffer(o) ? "Buffer" : typedName(o));
    else out.add(o instanceof DataViewObject ? "DataView" : o instanceof E.BufferObject && o.block.isShared ? "SharedArrayBuffer" : "ArrayBuffer");
    out.add("(" + count + (count === 0 ? ") []" : ") [ "));
    if (count === 0) return;
    let suffix = "";
    for (let i = 0; i < count && i < 513; i++) {
      const v = o instanceof E.TypedArray ? o.at(i) : bytesOf(o, "")[i];
      if (v instanceof E.JSBigInt) suffix = "n";
      if (i > 0) {
        this.comma();
        this.add(" ");
      }
      this.tinted(YELLOW, E.toStr(v) + suffix);
    }
    if (count > 513) this.tinted(DIM, suffix + ", ... " + (count - 513) + " more");
    out.add(" ]");
  }

  tooDeep(name: string): void {
    this.column += name.length + 6;
    this.tinted(CYAN, "[" + name + " ...]");
  }

  /** True if it has begun a line. */
  private separate(): boolean {
    this.comma();
    const breaks = !this.oneLine && (this.isOrdered || this.isFull());
    if (breaks) this.newLine();
    else this.add(" ");
    return breaks;
  }

  private holes(count: int): void {
    const text = count === 1 ? "empty item" : count + " x empty items";
    this.column += text.length;
    this.tinted(DIM, text);
  }

  private element(tag: Tag, v: JS): void {
    this.as(tag, v);
    if (this.hasColors && isStringLike(v)) this.out.add(RESET);
  }

  private array(a: JSObject): void {
    const length = E.lengthOf(a);
    if (length === 0) return this.add("[]");
    if (this.depth > this.deepest) return this.tooDeep("Array");
    const quoted = this.quotesStrings;
    this.quotesStrings = true;
    this.indent++;
    this.depth++;
    this.column += 2;
    const first = direct(a, 0);
    const tag = first === EMPTY ? Tag.Undefined : this.tagOf(first, true, this.skipsCustom);
    let isTall = length > 10 || tag >= Tag.Array || this.isFull();
    if (!this.oneLine && (this.isOrdered || isTall)) {
      this.resetLine();
      this.add("[");
      this.newLine();
    } else {
      this.add("[ ");
    }
    if (first !== EMPTY) this.element(tag, first);
    let holesFrom = first === EMPTY ? 0 : -1;
    let shown = 1;
    let i = 1;
    for (; i < length; i++) {
      let v = direct(a, i);
      if (v === EMPTY) {
        if (holesFrom < 0) holesFrom = i;
        const next = nextPresent(a, i + 1, length);
        if (next >= length) break;
        i = next;
        v = direct(a, i);
      }
      if (shown++ >= 100) {
        this.comma();
        if (this.oneLine) {
          this.add(" ");
        } else {
          this.column = 0;
          this.newLine();
        }
        this.column += 16;
        this.tinted(DIM, "... " + (length - i) + " more items");
        break;
      }
      if (holesFrom >= 0) {
        if (holesFrom > 0 && this.separate()) isTall = true;
        this.holes(i - holesFrom);
        holesFrom = -1;
      }
      if (this.separate()) isTall = true;
      const present = E.orUndefined(v);
      this.element(this.tagOf(present, true, this.skipsCustom), present);
    }
    if (holesFrom >= 0) {
      if (holesFrom > 0 && this.separate()) isTall = true;
      this.holes(length - holesFrom);
    }
    if (a instanceof JSArray) {
      const listing = new Listing(a, i, !this.oneLine && this.isFull());
      eachNamedProperty(a, (key, v) => this.property(listing, key, v));
    }
    this.quotesStrings = quoted;
    this.indent--;
    this.depth--;
    if (this.oneLine || !(this.isOrdered || isTall || this.isFull())) return this.add(" ]");
    this.newLine();
    this.resetLine();
    this.add("]");
  }

  private collection(c: JSObject, isMap: boolean): void {
    const size = c.getProp("size");
    const length = size === undefined ? 0 : E.toInt32(size);
    const name = (c instanceof E.Collection ? "" : "Weak") + (isMap ? "Map" : "Set");
    if (length === 0) return this.out.add(name + " {}");
    if (this.depth > this.deepest) return this.tooDeep(name);
    this.out.add(name + "(" + length + (this.oneLine ? ") { " : ") {\n"));
    const count = this.entries(() => E.getIterator(c), isMap, false);
    if (!this.oneLine) this.writeIndent();
    else if (count > 0) this.out.add(" ");
    this.out.add("}");
  }

  private iterator(it: E.CollectionIterator): void {
    const isOfMap = it.steps === E.Steps.Map;
    const name = isOfMap ? "MapIterator" : "SetIterator";
    if (this.depth > this.deepest) return this.tooDeep(name);
    this.out.add(name + " { ");
    const count = this.entries(() => E.getIterator(it), false, true);
    if (count > 0 && (isOfMap || !this.oneLine)) this.out.add(this.oneLine ? " " : "\n");
    if (!this.oneLine) this.writeIndent();
    this.out.add("}");
  }

  /** How many there were */
  private entries(all: () => E.Iter, arePairs: boolean, beginLines: boolean): int {
    const quoted = this.quotesStrings;
    this.quotesStrings = true;
    this.indent++;
    this.depth++;
    let count = 0;
    E.forEachOf(all(), v => {
      if (this.oneLine && count > 0) {
        this.comma();
        this.out.add(" ");
      }
      if (!this.oneLine && beginLines) this.out.add("\n");
      if (!this.oneLine) this.writeIndent();
      const second = arePairs ? E.getV(v, 1) : undefined;
      this.part(arePairs ? E.getV(v, 0) : v);
      if (arePairs) this.out.add(": ");
      if (arePairs) this.part(second);
      count++;
      if (this.oneLine) return;
      this.comma();
      if (!beginLines) this.out.add("\n");
    });
    this.quotesStrings = quoted;
    this.indent--;
    this.depth--;
    return count;
  }

  private key(key: Key): void {
    const out = this.out;
    const text = textOfKey(key);
    if (key instanceof JSSymbol) {
      this.column += text.length + 12;
      this.pretty("<r><d>[<r><blue>Symbol(");
      out.add(text);
      return this.pretty(")<r><d>]:<r> ");
    }
    if (!this.quotesKeys && isPlainName(text)) {
      this.column += text.length + 1;
      this.tint(RESET);
      out.add(text);
      return out.add(this.hasColors ? "\x1b[2m:\x1b[0m " : ": ");
    }
    this.column += text.length + 2;
    this.tint(GREEN);
    if (isWide(text)) out.add('"' + text + '"');
    else addQuoted(out, text);
    out.add(this.hasColors ? "\x1b[0m\x1b[2m:\x1b[0m " : ": ");
  }

  private begin(listing: Listing): void {
    const name = (listing.of.flags & O.Callable) !== 0 ? "" : objectName(listing.of);
    if (name !== "") this.out.add(name + " ");
    listing.breaks ||= !this.oneLine;
    this.column = this.indent * 2 + 1;
    this.indent++;
    this.depth++;
    this.out.add(this.oneLine ? "{ " : "{");
    if (!this.oneLine) this.newLine();
  }

  private property(listing: Listing, key: Key, v: JS): void {
    if (key instanceof JSSymbol && key.description === "constructor") return;
    const tag = this.tagOf(v, true, this.skipsCustom);
    const method = this.method;
    if (listing.count++ === 0) {
      this.begin(listing);
    } else {
      this.comma();
      if (!this.oneLine && (listing.breaks || this.isFull())) {
        this.newLine();
        this.resetLine();
      } else {
        this.add(" ");
      }
    }
    this.key(key);
    if (this.hasColors && isStringLike(v)) this.out.add(GREEN);
    this.method = method;
    this.element(tag, v);
  }

  private properties(o: JSObject): void {
    const listing = new Listing(o, 0, !this.oneLine && this.isFull());
    if (this.depth > this.deepest) return this.tinted(CYAN, "[" + (nameOf(o) || "Object") + " ...]");
    const quoted = this.quotesStrings;
    this.quotesStrings = true;
    if (this.isOrdered) eachPropertyInOrder(o, (key, v) => this.property(listing, key, v));
    else eachProperty(o, this.callsGetters, (key, v) => this.property(listing, key, v));
    this.quotesStrings = quoted;
    if (listing.count === 0) {
      if ((o.flags & O.Callable) !== 0) return isClass(o) ? this.class(o) : this.function(o);
      const name = objectName(o);
      return this.out.add(name === "" ? "{}" : name + " {}");
    }
    this.depth--;
    if (!listing.breaks) return this.add(" }");
    this.indent--;
    this.comma();
    this.newLine();
    this.add("}");
  }
}

function direct(a: JSObject, i: int): JS | Empty {
  if (a instanceof JSArray && i < a.elems.length && a.isSimple()) return a.elems[i];
  const { value, flags } = a.getOwn(E.keyOfInt(i));
  return (flags & P.Accessor) !== 0 && value !== EMPTY ? E.callGetter(value, a) : value;
}

function nextPresent(a: JSObject, from: int, length: int): int {
  if (length - from < 4096) {
    let i = from;
    while (i < length && direct(a, i) === EMPTY) i++;
    return i;
  }
  for (const key of a.ownKeys()) if (E.indexOfKey(key) >= from) return E.indexOfKey(key);
  return length;
}
