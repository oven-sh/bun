"use dough";
import { flat, isInt32, stackGuard, TextBuilder } from "dough";
import * as E from "../index.ts";
import { JSBigInt, JSObject, Loose, JSSymbol, method, P, isOrdinary, throwType, toStr } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { parseAndRevive } from "./json-parse.ts";
import { parseJSON } from "./json-quick.ts";
import { isQuick, isQuickShape, isSimpleGap, MOST_INDENT, plainArrays, Run } from "./json-run.ts";

class RawJSON extends Loose {}

function unboxed(v: JSObject): JS {
  if (v instanceof E.StringObject) return toStr(v);
  if (!(v instanceof E.PrimitiveObject) || v.value instanceof JSSymbol) return v;
  return typeof v.value === "number" ? E.toNumber(v) : v.value;
}

const DEEPEST = 40000;

class Writer {
  readonly out = new TextBuilder();
  private readonly open: JSObject[] = [];
  /** The same, once there have been many. */
  private many: Gc<Set<JSObject>> | null = null;
  /** A line break and enough gaps. */
  private indents = "\n";
  private readonly isPlain: boolean;

  constructor(
    private readonly replacer: JSObject | null,
    private readonly allowed: Key[] | null,
    private readonly gap: string,
  ) {
    this.isPlain = replacer === null && this.allowed === null && isSimpleGap(gap);
  }

  private hasNoToJSON(v: JSObject): boolean {
    return isOrdinary(v) ? isQuickShape(v.shape) : v.shape === plainArrays();
  }

  private replaced(holder: JS, key: Key, value: JS): JS {
    "use noinline";
    let v = value;
    if (v instanceof JSObject ? !this.hasNoToJSON(v) : v instanceof JSBigInt) {
      const toJSON = E.getV(v, "toJSON");
      if (E.isCallable(toJSON)) v = E.call1(toJSON, v, E.keyToValue(key));
    }
    if (this.replacer !== null) v = E.call2(this.replacer, holder, E.keyToValue(key), v);
    return v instanceof JSSymbol || E.isCallable(v) ? undefined : v;
  }

  /** What is written for a property. Undefined if nothing is. */
  prepared(holder: JS, key: Key, v: JS): JS {
    "use inline";
    const isFinal = this.replacer === null && (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null);
    return isFinal ? v : this.replaced(holder, key, v);
  }

  private noteOpen(o: JSObject): void {
    const many = this.many;
    if (many !== null ? many.has(o) : this.open.includes(o)) throwType("JSON.stringify cannot serialize cyclic structures.");
    if (this.open.push(o) > DEEPEST) E.throwRange("Maximum call stack size exceeded.");
    if (many !== null) many.add(o);
    else if (this.open.length > 200) this.many = new Set(this.open);
    if (this.indents.length <= this.open.length * this.gap.length) this.indents = flat("\n" + this.gap.repeat(this.open.length * 2));
  }

  private keepOpen(count: int): void {
    while (this.open.length > count) {
      const o = this.open.pop()!;
      this.many?.delete(o);
    }
  }

  private enter(o: JSObject, bracket: u16): void {
    stackGuard();
    this.noteOpen(o);
    this.out.addCode(bracket);
  }

  private leave(bracket: u16, isEmpty: boolean): void {
    this.keepOpen(this.open.length - 1);
    if (!isEmpty) this.separate(true);
    this.out.addCode(bracket);
  }

  /** Nothing can have shown that a cycle was not noticed before. */
  private catchUp(outer: int, run: Run): void {
    let same = 0;
    while (same < run.depth && outer + same < this.open.length && this.open[outer + same] === run.objectAt(same)) same++;
    this.keepOpen(outer + same);
    for (let i = same; i < run.depth; i++) this.noteOpen(run.objectAt(i));
  }

  private unusualValue(run: Run): void {
    const o = run.objectAt(run.depth - 1);
    const shape = run.shape();
    const i = run.take();
    const key = shape === null ? (i as E.Index) : run.keyAt(i);
    const v = this.prepared(o, key, shape === null ? E.getIndex(o, i) : o.shape === shape && !shape.isDict ? o.slot(i) : E.seen(o, key));
    if (v === undefined && shape !== null) return;
    this.out.addCode(run.isBegun ? 44 : shape === null ? 91 : 123);
    run.isBegun = true;
    this.separate(true);
    if (shape !== null) this.name(key);
    this.write(v);
  }

  private quickly(o: JSObject): void {
    stackGuard();
    const outer = this.open.length;
    if (outer >= DEEPEST) this.noteOpen(o);
    const run = new Run(o, outer & 255, this.gap, DEEPEST - outer);
    while (run.goOn(this.out)) {
      this.catchUp(outer, run);
      if (run.isStuck) this.unusualValue(run);
    }
    this.keepOpen(outer);
  }

  private separate(isFirst: boolean): void {
    "use inline";
    if (!isFirst) this.out.addCode(44);
    if (this.gap.length > 0) this.out.addPart(this.indents, 0, 1 + this.open.length * this.gap.length);
  }

  private name(key: Key): void {
    this.out.addQuoted(E.keyToValue(key) as string);
    this.out.addCode(58);
    if (this.gap.length > 0) this.out.addCode(32);
  }

  /** Whether anything is written. */
  private member(o: JSObject, key: Key, value: JS, isFirst: boolean): boolean {
    const v = this.prepared(o, key, value);
    if (v === undefined) return false;
    this.separate(isFirst);
    this.name(key);
    this.write(v);
    return true;
  }

  private members(o: JSObject, keys: Key[]): void {
    let isFirst = true;
    for (const key of keys) if (this.member(o, key, E.seen(o, key), isFirst)) isFirst = false;
    this.leave(125, isFirst);
  }

  /** An object gets another shape when it loses or changes a property. */
  private membersBySlot(o: JSObject): void {
    const shape = o.shape;
    const keys = shape.table.keys.slice(0, shape.count);
    const flags = shape.table.flags.slice(0, shape.count);
    let isFirst = true;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (typeof key !== "string" || (flags[i] & P.Enumerable) === 0) continue;
      if (this.member(o, key, o.shape === shape && (flags[i] & P.Accessor) === 0 ? o.slot(i) : E.seen(o, key), isFirst)) isFirst = false;
    }
    this.leave(125, isFirst);
  }

  private array(a: JSObject): void {
    this.enter(a, 91);
    const n = E.lengthOf(a);
    if (n > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
    for (let i = 0; i < n; i++) {
      this.separate(i === 0);
      this.write(this.prepared(a, i as E.Index, E.getIndex(a, i)));
    }
    this.leave(93, n === 0);
  }

  private object(o: JSObject): void {
    "use noinline";
    const allowed = this.allowed;
    if (this.isPlain && isQuick(o) && (this.open.length + 1) * this.gap.length <= MOST_INDENT) return this.quickly(o);
    if (E.isArray(o)) return this.array(o);
    if (o instanceof RawJSON) return this.out.add(o.slot(0) as string);
    const v = unboxed(o);
    if (v !== o) return this.write(v);
    this.enter(o, 123);
    if (allowed !== null) this.members(o, allowed);
    else if (isOrdinary(o) && !o.shape.hasIndices) this.membersBySlot(o);
    else this.members(o, E.enumerableKeys(o));
  }

  write(v: JS): void {
    if (typeof v === "string") this.out.addQuoted(v);
    else if (isInt32(v)) this.out.addInt(v);
    else if (v instanceof JSObject) this.object(v);
    else if (typeof v === "number" && isFinite(v)) this.out.addNumber(v);
    else if (v instanceof JSBigInt) throwType("JSON.stringify cannot serialize BigInt.");
    else this.out.add(v === true ? "true" : v === false ? "false" : "null");
  }
}

function allowedKeys(list: JSObject): Key[] {
  const keys = new Set<Key>();
  const n = E.lengthOf(list);
  for (let i = 0; i < n; i++) {
    const v = E.getIndex(list, i);
    const isBoxed = v instanceof E.StringObject || (v instanceof E.PrimitiveObject && typeof v.value === "number");
    if (typeof v === "string" || typeof v === "number" || isBoxed) keys.add(E.keyOfString(toStr(v)));
  }
  return [...keys];
}

function gapOf(space: JS): string {
  const v = space instanceof JSObject ? unboxed(space) : space;
  if (typeof v === "number") return " ".repeat(Math.min(Math.max(E.toInteger(v), 0), 10) as int);
  return typeof v === "string" ? v.slice(0, 10) : "";
}

export function stringify(value: JS, replacer: JS, space: JS): JS {
  const f = E.isCallable(replacer) ? replacer : null;
  const allowed = f === null && E.isArray(replacer) ? allowedKeys(replacer as JSObject) : null;
  const writer = new Writer(f, allowed, gapOf(space));
  const v = writer.prepared(f === null ? undefined : E.objectWith("", value), "", value);
  if (v === undefined) return undefined;
  writer.write(v);
  return writer.out.finish();
}

function parseRaw(text: string): void {
  E.attempt(
    () => void parseJSON(text),
    thrown => {
      if (E.getV(thrown, "message") === "JSON Parse error: Unable to parse JSON string") E.throwSyntax("JSON Parse error: Unexpected content at end of JSON literal");
      throw thrown;
    },
  );
}

function rawJSON(v: JS): JSObject {
  const text = toStr(v);
  if (text === "") E.throwSyntax("JSON.rawJSON cannot accept empty string");
  const first = text[0], last = text[text.length - 1];
  if ("\t\n\r ".includes(first)) E.throwSyntax("JSON.rawJSON cannot accept string starting with '" + first + "'");
  if ("\t\n\r ".includes(last)) E.throwSyntax("JSON.rawJSON cannot accept string ending with '" + last + "'");
  if ("{[".includes(first)) E.throwSyntax("JSON Parse error: Could not parse value expression");
  parseRaw(text);
  const raw = new RawJSON(E.rootShape(null));
  raw.append("rawJSON", text, P.Enumerable);
  raw.preventExtensions();
  return raw;
}

export function installJSON(): void {
  const json = E.namespace("JSON");
  method(json, "isRawJSON", 1, (self, args) => args.at(0) instanceof RawJSON);
  method(json, "parse", 2, (self, args) => {
    const text = toStr(args.at(0));
    const reviver = args.at(1);
    return E.isCallable(reviver) ? parseAndRevive(text, reviver) : parseJSON(text);
  });
  method(json, "rawJSON", 1, (self, args) => rawJSON(args.at(0)));
  E.realm.stringify = method(json, "stringify", 3, (self, args) => stringify(args.at(0), args.at(1), args.at(2)));
  E.tag(json, "JSON");
}
