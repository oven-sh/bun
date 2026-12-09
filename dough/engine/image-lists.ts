"use dough";
"use on demand";
// Arrays of texts that each process fills for itself. See image.ts.
import { atom, EMPTY, isInt32 } from "dough";
import { isSeeded } from "./builtins/math.ts";
import { registersRead } from "./foresee-forms.ts";
import { beforeImage, callWith, Closure, countOn, divert, epochs, inOnePiece, JSArray, JSObject, Kind, Loose, NativeFunction, newArray, Op, opAt, opsOf } from "./index.ts";
import { ahead, byChance, goesBy, imaging, noteObjectToString, realm, renew, restOfTainted, Sample, standInFor, unknown, Unknown, varies } from "./index.ts";
import type { Code, JS, Key } from "./index.ts";

class List {
  constructor(
    readonly all: () => string[],
    /** How many are the same in all processes. */
    readonly same: int,
  ) {}
}

const lists = new Map<JSArray, List>();

export function unknownList(all: Own<() => string[]>, same: int): JSArray {
  const a = newArray([]), list = new List(all, same);
  a.setUnknown(true);
  lists.set(a, list);
  const fillIn = (): void => {
    a.setUnknown(false);
    a.elems.length = 0;
    for (const each of list.all()) a.elems.push(each);
    lists.delete(a);
  };
  renew(() => fillIn());
  if (ahead.now !== null) goesBy("", () => imaging.isOn || (fillIn(), true));
  return a;
}

const counted = new Set<JS>();

/** Of objects. All that can be asked is how many there are. */
export function unknownThings(fillIn: JS): JSArray {
  const a = newArray([]);
  a.setUnknown(true);
  counted.add(a);
  countOn("arrays as usual", () => !epochs.indexedProtos);
  renew(() => (a.setUnknown(false), void callWith(fillIn, undefined, [a])));
  return a;
}

export function countLater(v: JS): JS | Empty {
  return v instanceof JSArray && v.isUnknown && counted.has(v) ? unknown(4, Sample.Typed, () => v.length) : EMPTY;
}

function hasOnly(a: JSArray, list: List): boolean {
  if (a.isUnknown) return true;
  const all = list.all();
  return a.shape === realm.arrayShape && !a.sparse && a.elems.length === all.length && all.every((each, i) => each === a.elems[i]);
}

function listOf(v: JS): List | null {
  if (!(v instanceof JSArray && v.isUnknown && v.shape === realm.arrayShape) || epochs.indexedProtos || counted.has(v)) return null;
  const list = lists.get(v)!;
  if (ahead.now !== null) goesBy("a list", () => hasOnly(v, list));
  return list;
}

export function unknownElement(v: JS, i: JS): JS | Empty {
  const list = listOf(v);
  if (list === null || !isInt32(i) || i < 0) return EMPTY;
  return i < list.same ? list.all()[i] : unknown(list.all().at(i), Sample.Typed, () => list.all().at(i));
}

export abstract class UnknownNames extends Loose {
  /** What finds the names that its properties have at this moment, if they are not known. */
  abstract laterNames(): (() => string[]) | null;
  abstract laterValue(key: Key): Unknown | null;
  /** By what runs ahead of time, so that it cannot be otherwise */
  abstract isJustStored(key: Key): boolean;
}

let words: string[] = [];

export function setArguments(all: string[]): void {
  words = all.slice();
}

export function allArguments(): string[] {
  return words.slice();
}

const OF_TEXTS = "startsWith endsWith includes indexOf toLowerCase toUpperCase slice substring charAt charCodeAt trim".split(" ").map(name => atom(name));

function isOriginal(holder: JSObject, name: Atom): boolean {
  const f = holder.getOwn(name).value;
  return f instanceof NativeFunction && f.isOfLanguage && f.name === name;
}

function areTestsAsUsual(): boolean {
  const patterns = realm.regexp.shape.proto!;
  if (!isOriginal(patterns, "test") || !isOriginal(patterns, "exec") || realm.stringProto.has("test")) return false;
  const others = [realm.numberProto, realm.booleanProto, patterns];
  return OF_TEXTS.every(name => isOriginal(realm.stringProto, name) && !others.some(o => o.has(name))) && !others.slice(0, 2).some(o => o.has("test"));
}

function staysWithTexts(code: Code, pc: u32, patterns: Set<int>): boolean {
  const op = opAt(code, pc), ops = code.ops;
  if (op === Op.NewRegExp) patterns.add(ops[pc + 1]);
  const read = registersRead(code, pc);
  if (read.some((r, i) => patterns.has(r) && !(op === Op.GetProp || (op === Op.CallMethod && i === 1)))) return false;
  if (op === Op.GetProp) return ["test", ...OF_TEXTS].some(name => name === code.caches[ops[pc + 3]].key);
  if (op === Op.LoadK) return !(code.constants[ops[pc + 2]] instanceof JSObject);
  if ([Op.Mov, Op.NewRegExp, Op.GetLength, Op.CallMethod, Op.Not, Op.Tail, Op.Return, Op.ReturnUndefined].includes(op)) return true;
  return (op >= Op.LoadI && op <= Op.LoadFalse) || (op >= Op.Lt && op <= Op.StrictNe) || (op >= Op.StrictEqI && op <= Op.JNotTypeOf);
}

/** All that it does is to look at a text. */
function isPlainTest(f: JS): boolean {
  if (!(f instanceof Closure) || f.code.kind !== Kind.Normal || f.realm !== realm) return false;
  const all = opsOf(f.code), patterns = new Set<int>();
  for (const pc of all) if (opAt(f.code, pc) === Op.NewRegExp) patterns.add(f.code.ops[pc + 1]);
  return f.code.parameters === 1 && f.code.handlers.length === 0 && all.every(pc => staysWithTexts(f.code, pc, patterns)) && areTestsAsUsual();
}

/** The result, and then what `RegExp.lastMatch` and the like go by. These stay as they are, unless it `counts`. */
function outcome(f: JS, list: List, args: JS[], counts: boolean): JS[] {
  const r = realm.regexp;
  const { lastPattern, lastSubject, lastStart, input } = r;
  r.lastPattern = null;
  const result = inOnePiece(() => callWith(f, newArray(list.all().map<JS | Empty>(w => w)), args));
  const all: JS[] = [result, r.lastPattern, r.lastPattern === null ? "" : r.lastSubject, r.lastPattern === null ? 0 : r.lastStart];
  if (counts && r.lastPattern !== null) return all;
  r.lastPattern = lastPattern;
  r.lastSubject = lastSubject;
  r.lastStart = lastStart;
  r.input = input;
  return all;
}

function spread(all: JS[]): JS[] {
  return all.flatMap<JS>(v => (v instanceof JSArray ? v.elems.map<JS>(e => e as JS) : [v]));
}

function asks(name: Atom, takesTest: boolean): void {
  const f = realm.arrayProto.getProp(name);
  standInFor(f, (self, args) => {
    const list = listOf(self);
    if (list === null || args.length !== 1 || !(takesTest ? isPlainTest(args[0]) : typeof args[0] === "string")) return EMPTY;
    if (!realm.arraySpecies.areIntact()) return EMPTY;
    const first = outcome(f, list, args, true);
    const before: Gc<JS[]> = spread(first);
    countOn(name, () => {
      if ((takesTest && !areTestsAsUsual()) || !realm.arraySpecies.areIntact() || epochs.indexedProtos) return false;
      const now = spread(outcome(f, list, args, false));
      return now.length === before.length && now.every((v, i) => v === before[i]);
    });
    return first[0];
  });
}

export function standInForLanguage(): void {
  divert(true);
  for (const name of ["includes", "indexOf", "lastIndexOf"] as Atom[]) asks(name, false);
  for (const name of ["filter", "some", "every", "find", "findIndex"] as Atom[]) asks(name, true);
  standInFor(realm.arraySlice, (self, args) => {
    const list = listOf(self), from = args.at(0) ?? 0, to = args.at(1);
    if (list === null && realm.arraySpecies.areIntact()) return restOfTainted(self, args);
    if (list === null || !isInt32(from) || from < 0 || !realm.arraySpecies.areIntact()) return EMPTY;
    if (to !== undefined) return isInt32(to) && to >= 0 && to <= list.same ? newArray(list.all().slice(from, to).map<JS | Empty>(w => w)) : EMPTY;
    return unknownList(() => list.all().slice(from), Math.max(list.same - from, 0));
  });
  standInFor(realm.objectConstructor.getProp("keys"), (self, args) => {
    const o = args.at(0), names = o instanceof UnknownNames ? o.laterNames() : null;
    return names === null ? EMPTY : unknownList(names, 0);
  });
  varies((realm.global.getProp("Date") as JSObject).getProp("now"));
  const random = (realm.global.getProp("Math") as JSObject).getProp("random");
  standInFor(random, () => {
    if (ahead.now !== null) goesBy("the seed", () => !isSeeded());
    return isSeeded() ? EMPTY : byChance();
  });
  noteObjectToString();
  beforeImage(() => (setArguments([]), counted.clear()));
}
