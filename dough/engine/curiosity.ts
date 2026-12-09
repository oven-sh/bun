"use dough";
// What a program does with input that has been marked tells what it would rather have had.
import { EMPTY, latin1 } from "dough";
import { seekInAny } from "./builtins/regexp-exec.ts";
import {
  Code,
  Collection,
  JSArray,
  JSObject,
  keyOfString,
  NativeFunction,
  Op,
  realm,
  RegExpObject,
  symToStringTag,
  TypedArray,
} from "./index.ts";
import type { JS } from "./index.ts";

/** A number follows. An object has such a text in the property `MARKED`. */
export const MARK = "probe-";
export const MARKED: Atom = "probe";

const ASKED_OF_ALL = [
  "then",
  "toJSON",
  "toPostgres",
  "toBSON",
  "_bsontype",
  "pipe",
  "on",
  "inspect",
  "nodeType",
  "$$typeof",
  "_isBuffer",
  "__esModule",
];

const USUAL = [
  "alice@example.com",
  "2024-01-15T10:30:00Z",
  "2024-01-15",
  "https://example.com/a",
  "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  "Secret123!x",
  "7",
];

export const enum Wish {
  Member,
  Value,
  Type,
}

export class Finding {
  constructor(
    readonly mark: int,
    readonly wish: Wish,
    readonly text: string,
  ) {}
}

/** `asked` has the marks for what is missing in `Headers` and the like. */
export const curiosity = { isOn: false, reached: 0, findings: [] as Finding[], asked: new Map<string, string>(), inPath: -1 };
/** In instructions */
export const pace = { steps: 0, turnEnds: Infinity as number, interruptions: 0 };

/** Input that has been made up may keep the program from ever returning. */
export function isTakingTooLong(): boolean {
  if (++pace.steps < pace.turnEnds) return false;
  pace.turnEnds = pace.steps + 100000;
  pace.interruptions++;
  return true;
}

/** -1 if there is none. One that is a part of a path may have something before it. */
function markIn(v: JS): int {
  const at = typeof v === "string" && v.length < 200 ? v.indexOf(MARK) : -1,
    mark = at < 0 ? -1 : parseInt((v as string).slice(at + MARK.length)) | 0;
  return at > 0 && mark !== curiosity.inPath ? -1 : mark;
}

function find(mark: int, wish: Wish, text: JS): void {
  if (mark >= 0 && typeof text === "string" && !text.includes(MARK) && curiosity.findings.length < 1000)
    curiosity.findings.push(new Finding(mark, wish, text));
}

function compared(a: JS, b: JS): void {
  find(markIn(a), Wish.Value, b);
  find(markIn(b), Wish.Value, a);
  if (typeof a === "number" || typeof b === "number") find(Math.max(markIn(a), markIn(b)), Wish.Type, "number");
}

function lookedUp(mark: int, among: JS): void {
  if (mark < 0) return;
  if (among instanceof Collection) for (const { key } of among.entries) find(mark, Wish.Value, key === EMPTY ? undefined : key);
  else if (among instanceof JSArray) for (const v of among.elems.slice(0, 16)) find(mark, Wish.Value, v === EMPTY ? undefined : v);
  else if (among instanceof JSObject)
    for (const key of among.shape.names().slice(0, 16)) find(mark, Wish.Value, typeof key === "string" ? key : undefined);
}

/** That of the object as a whole, if it is one */
function markOn(o: JS): int {
  const slot = o instanceof JSObject ? o.shape.find(MARKED) : -1;
  return markIn(slot < 0 ? o : (o as JSObject).slot(slot));
}

function read(o: JS, key: JS): void {
  lookedUp(markIn(key), o);
  const mark = markOn(o),
    isText = typeof o === "string";
  if (mark >= 0 && !isText && (key === 0 || key === "length")) find(mark, Wish.Type, "array");
  if (mark < 0 || typeof key !== "string" || key === "length" || ASKED_OF_ALL.includes(key)) return;
  const has = (holder: JSObject): boolean => holder.shape.find(keyOfString(key)) >= 0;
  if (o instanceof JSObject ? has(o) || has(realm.objectProto) : has(realm.stringProto)) return;
  if (isText && has(realm.arrayProto)) find(mark, Wish.Type, "array");
  else if (isText && ["getTime", "toISOString", "getFullYear", "toLocaleDateString"].includes(key)) find(mark, Wish.Type, "date");
  else if (isText && key === "toFixed") find(mark, Wish.Type, "number");
  else find(mark, Wish.Member, key);
}

/** Only one that is about all of the text says what that should be. */
function matched(text: JS, against: JS): void {
  if (markIn(text) < 0 || !(against instanceof RegExpObject)) return;
  const pattern = against.pattern,
    fits = (each: JS): boolean => typeof each === "string" && seekInAny(pattern, each, 0) >= 0;
  if (!pattern.source.startsWith("^") || !pattern.source.endsWith("$") || fits(text)) return;
  find(markIn(text), Wish.Value, [...USUAL, pattern.example(false), pattern.example(true)].find(fits));
}

function asText(v: JS): JS {
  return v instanceof TypedArray && v.length < 200 && v.block.byteLength > 0 ? latin1(v.bytes()) : v;
}

function markOnHolder(o: JS): int {
  const proto = o instanceof JSObject ? o.shape.proto : null,
    slot = proto?.shape.find(symToStringTag) ?? -1,
    tag = slot < 0 ? undefined : proto!.slot(slot);
  return typeof tag === "string" ? markIn(curiosity.asked.get(tag)) : -1;
}

function called(name: string, f: JS, self: JS, first: JS, second: JS): void {
  find(markIn(f), Wish.Type, "function");
  if (name === "get" || name === "has" || name === "getAll") find(markOnHolder(self), Wish.Member, first);
  if (f === undefined && realm.arrayProto.shape.find(keyOfString(name)) >= 0) find(markOn(self), Wish.Type, "array");
  if (["get", "has", "includes", "indexOf", "hasOwnProperty"].includes(name) && typeof self !== "string") lookedUp(markIn(first), self);
  if (name === "hasOwn") lookedUp(markIn(second), first);
  if (["startsWith", "endsWith", "includes"].includes(name)) find(markIn(self), Wish.Value, first);
  if (["Number", "parseInt", "parseFloat", "isNaN", "isFinite", "isInteger"].includes(name)) find(markIn(first), Wish.Type, "number");
  if (name === "isArray") find(markIn(first), Wish.Type, "array");
  if (name === "parse" && f instanceof NativeFunction)
    find(markIn(first), Wish.Type, self === realm.global.getProp("JSON") ? "encoded" : "date");
  if (name === "test" || name === "exec") matched(first, self);
  if (name === "match") matched(self, first);
  if (name === "equals") compared(asText(first), asText(self));
  else if (first instanceof TypedArray || ["qual", "ompare"].some(part => name.includes(part))) compared(asText(first), asText(second));
}

/** `key` is that of the property, if it reads one by name. */
export function beCurious(code: Code, pc: u32, op: Op, R: Window<JS>, key: JS): void {
  const at = (k: int): JS => R.get(code.ops[pc + k]);
  const argument = (k: int, i: int): JS => (i < code.ops[pc + k + 1] ? R.get((code.ops[pc + k] + i) & 0xffff) : undefined);
  const isGeneral = code.source.isInternal || code.source.path.includes("/node_modules/");
  if (op >= Op.Lt && op <= Op.StrictNe) compared(at(2), at(3));
  else if (op >= Op.JLt && op <= Op.JStrictNe) compared(at(1), at(2));
  else if (op === Op.JStrictEqK || op === Op.JStrictNeK) compared(at(1), code.constants[code.ops[pc + 2]]);
  else if (op === Op.GetProp || op === Op.GetKeyed) read(at(2), key);
  else if (op === Op.GetElem) read(at(2), at(3));
  else if (op === Op.In) read(at(3), at(2));
  else if (op === Op.Call) called(code.at.calleeNames.get(pc) ?? "", at(2), undefined, argument(3, 0), argument(3, 1));
  else if (op === Op.CallMethod || op === Op.CallTwin)
    called(code.at.calleeNames.get(pc) ?? "", at(2), at(3), argument(4, 0), argument(4, 1));
  else if (isGeneral) return;
  else if (op >= Op.JLtI && op <= Op.JStrictNeI) compared(at(1), 0);
  else if (op === Op.JTypeOf || op === Op.JNotTypeOf) find(markIn(at(1)), Wish.Type, code.constants[code.ops[pc + 2]]);
  else if (op === Op.ToNumber || op === Op.MulI || op === Op.SubI) compared(at(2), 0);
  else if (op >= Op.Sub && op <= Op.Mod) find(Math.max(markIn(at(2)), markIn(at(3))), Wish.Type, "number");
  else if (op === Op.GetIter || op === Op.PatternIter || op === Op.ArraySpread) find(markOn(at(2)), Wish.Type, "array");
  else if (op === Op.GetLength) read(at(2), "length");
  else if (op === Op.New && at(2) === realm.global.getProp("Date")) find(markIn(argument(3, 0)), Wish.Type, "date");
}
