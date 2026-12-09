"use dough";
import { INTEGERS, looksUsual, mentions, namesOwners, OWNERS, undeclared } from "./dialect.ts";
import { Called } from "./called.ts";
import { Lessons } from "./lessons.ts";
import { Guess, Made, Met, Recipe, Stage, keyOf as keyOfPlace } from "./surmise.ts";
import { canLand } from "./landing.ts";
import { check, getenv } from "dough";
import type { Sight } from "./showing.ts";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { F, K, Node, SyntaxErr, T, isOfLibrary, isOfSymbol, isReserved, isTaken } from "./ast.ts";
import { CloProto, Diag, Fn, Ins, Module, Place, SK, Scope, Sym, Var, VK, writtenAt } from "./ir.ts";
import { only } from "./prune.ts";
import { Guest, OFFERS, withModel } from "./guest.ts";
import { identityOf } from "./identity.ts";
import { splitAtBorders } from "./borders.ts";
import { declareAnew } from "./anew.ts";
import { chooseNamesFirst } from "./either.ts";
import { findFillings } from "./fillings.ts";
import { unrollOverTables } from "./unrolled.ts";
import { CATCHES, MAY_MISS, Marks, vouchForWholeChains } from "./marks.ts";
import { markAsked } from "./asking.ts";
import { markConstants, Strays } from "./strays.ts";
import { MADE_PLAINLY, MAKE_ALIKE, Opener } from "./opened.ts";
import { isStandard } from "./standard.ts";
import { Resolver } from "./resolve.ts";
import { Printed, REQUIRE, isCommonJs, isSloppy, isStrict, moveUp } from "./printed.ts";
import { casesApart, IS_OTHERWISE, isSeenBefore, rootIn, strictIn, withChangedClasses, withoutCallee, withoutDeletedNames, withObjectForThis, withoutOddities, withoutShadows, withoutThis, withoutUsing, leaveOutCode, patchesLibrary } from "./reified.ts";
import { namesOfProperties, numbered, withoutTypes, INVOKES, withoutDoubted } from "./untyped.ts";
import { Left } from "./left.ts";
import { Globals } from "./globals.ts";
import { admitToLibrary, eachKeptParameter, ownerOf, Plain } from "./plain.ts";
import { hasChangedImports, withoutImportedGlobals, withoutProbes } from "./probes.ts";
import { MAKERS, WAS_VAR, allDeclared, countOf, hoistVars, isSetAtOnce, keepApart, makersOf, markMakers, partsOf, pathOf, statement, waitInside, withoutDetours, writeOut } from "./sugar.ts";
import { Names, declaredNames } from "./names.ts";
import { ALL, AS_TEXT, EXPORTED, HAD_TEXTS, IS_ANYTHING, IS_ASIDE, IS_HELP, LINK, LOAD, Plan, SPACE, addSpace, asksForFiles, callsForFiles, fileAskedBy, giveUp, hasOldDecorators, headsIn, importInstead, isOwnFile, isRaw, isScript, linkAtTop, placeFrom, offer, putOff, textOfBridge, textOfData, wrapCommon, asTypes, withoutTypesOfNode } from "./files.ts";
import { filesNamedIn, outlinesIn, stampOf } from "./outline.ts";
import { Hints } from "./hints.ts";
import { UNBORN, accessorsOf, changedIn, comesFirst, fieldsOfSmall, fillAbstract, fixFunctions, handsOnThis, hoistClasses, hoistTypes, leftOut, nameByKeys, nameDefault, nameOfSymbol, nameSymbols, isPhantom, standsAlone, uniteSignatures, usesThis, withoutBrands, withoutLocalAliases, withoutMixins, withoutNamespaces, withoutPhantoms, withoutTables } from "./plainer.ts";
import { parseModule } from "./parser.ts";
import { Pledges } from "./pledges.ts";
import { Parsed, Shelf } from "./shelf.ts";
import { Stages } from "./stages.ts";
import { Subset } from "./subset.ts";
import { ClassInfo, EnumInfo, Field, Glance, Kinds, Rep, Slot, TK, Type, TypeEnv, Types } from "./types.ts";

export class Failure {
  constructor(readonly diag: Diag) {}

  aboutNarrowing(): boolean {
    return this.diag.code === "type" || this.diag.code === "nullish" || this.diag.code === "member";
  }
}

/** Where a type is written. */
export class Site {
  constructor(
    readonly module: Module,
    readonly env: TypeEnv,
    readonly self: ClassInfo | null,
  ) {}
}

/** To interpret it is no way out. */
const MEANT = ["An executable cannot", "Bun ", "What this ", "What the library makes", "The library lacks", "This kind of import", "It is not known which file", "It is not known what this exports", "This file cannot", "A member of 'process'", "A member of an enum", "Nothing defines"];
const DOUBTED = "%doubted ", NO_TYPES: Type[] = [];
export const AS_FUNCTION = "value ", IF_OPEN = "open ";
const HEARD = ["%patch then", "%then", "%prototypes", "%tells above", "%extends anything", "%makers return", "Proxy()", "%interprets", "%loads"];

/** It takes lowering to find a type. Who has asked begins again. */
export class Wanted {
  /** Or those of these, by their initializers */
  readonly fields: Field[] = [];
  constructor(
    readonly n: Node,
    readonly at: Site,
    readonly key: string,
  ) {}
}

const OF_LISTS = "length forEach map filter some every find includes indexOf join slice at push pop @@iterator".split(" ");

class Written {
  constructor(
    readonly shape: string,
    readonly of: ClassInfo,
    readonly names: string[],
    readonly module: Module,
    readonly pos: i32,
  ) {}
}

class Held {
  constructor(
    readonly type: Type,
    readonly n: Node,
    readonly module: Module,
  ) {}
}

/** Far less than the guard below the stack. */
const MOST_WORDS = 2048, MOST_WITH_ROOMS = 1 << 24;

class Derived {
  constructor(
    readonly decl: Node,
    readonly module: Module,
  ) {}
}

export function dirname(path: string): string {
  return path.slice(0, path.lastIndexOf("/"));
}

const BRIDGE = ".bridge.ts";

export function joinPath(dir: string, relative: string): string {
  const parts: string[] = [];
  for (const p of (relative.startsWith("/") ? relative : dir + "/" + relative).split("/")) {
    if (p === "..") parts.pop();
    else if (p !== "." && p !== "") parts.push(p);
  }
  return "/" + parts.join("/");
}

export function parametersOf(decl: Node): Node[] {
  return decl.list.filter(p => p.a!.kind !== K.This);
}

export function memberName(m: Node): string {
  const key = m.a;
  if (key === null) return m.has(F.CallSig) ? "()" : "";
  if (m.has(F.Computed)) {
    if (key.kind === K.Dot && key.a!.kind === K.Ident && key.a!.str === "Symbol") return "@@" + key.str;
    return key.kind === K.Str ? key.str : "";
  }
  if (key.kind === K.Num) return String(key.num);
  return key.str;
}

export { INTEGERS, mentions, namesOwners, undeclared };

function during(underWay: Set<string>, name: string, make: () => Type | null): Type | null {
  underWay.add(name);
  try {
    return make();
  } finally {
    underWay.delete(name);
  }
}

export function isRef(n: Node | null, name: string): boolean {
  return n !== null && n.kind === K.TRef && n.str === name && !n.has(F.Private);
}

const MOST_RECIPES = 200000;

/** A type that marks its argument and is the same as it. */
export function passesThrough(name: string): boolean {
  return name === "Own" || name === "Readonly" || name === "NoInfer" || name === "Definite" || name === "Tail" || name === "Cache" || name === "PerThread" || name === "ForAll" || name === "Writes" || name === "Reshapes" || name === "Const" || name === "Blind" || name === "Ghost" || name === "Hinted" || name === "Sheds" || name === "Lodging";
}

export const FOREIGN = "/dough-foreign.ts";
export const ADDONS = "/engine/host/napi/";

/** As nucleus/simd.h numbers them. */
export const enum Cpu {
  Avx2 = 1,
  Avx512 = 2,
  Aes = 4,
  WideAes = 8,
  Sha = 16,
  Avx3 = 32,
}

/** The bits of an element of an array in which every pattern is a value, or 0. */
export function laneOf(a: Type): int {
  const e = a.kind === TK.Typed || (a.kind === TK.Slice && !(a.lasts && a.isPart())) ? a.elem! : null;
  return e === null ? 0 : e.isWord64() ? 64 : e.kind !== TK.Int ? 0 : e.hi < 256 ? 8 : e.hi < 65536 ? 16 : 32;
}

export function isFunctionConstant(s: Node, d: Node): boolean {
  return s.op === T.Const && s.list.length === 1 && d.a!.kind === K.Ident && d.c === null && d.b !== null && d.b.kind === K.Func;
}

/** The names that the library gives to properties */
const OF_ALL = [
  "toString toLocaleString valueOf hasOwnProperty propertyIsEnumerable isPrototypeOf __defineGetter__ __defineSetter__ __lookupGetter__ __lookupSetter__ __proto__ constructor",
  "length name prototype toString apply call bind arguments caller constructor @@hasInstance @@toStringTag @@toPrimitive",
  "value writable get set enumerable configurable",
  "name message cause stack @@iterator @@asyncIterator @@dispose @@asyncDispose @@species",
  "@@isConcatSpreadable @@match @@matchAll @@replace @@search @@split @@unscopables done next return throw then toJSON raw index",
];

const LENDERS = ["Array", "string", "number", "boolean", "Map", "Set", "Date", "RegExp", "Promise"];

function isCallable(n: Node): boolean {
  return (n.kind === K.TObject || n.kind === K.Interface) && n.list.length === 1 && n.list[0].has(F.CallSig);
}

/** They do one thing, with more code than a processor keeps decoded. */
const TOOLS = ["cc/", "js/", "ast/", ..."lint sema format css js react bundler install ast resolver".split(" ").flatMap(it => ["src/" + it + "-", "src/" + it + "/"])];

const PLAIN = "/usual/plain/";
const WRITING = "write writeFile appendFile mkdir mkdtemp createWriteStream open copyFile cp rename rm rmdir unlink link symlink truncate chmod utimes".split(" ");
const OWN = ["compiler/", "engine/", "bun/", "runtime/", "tools/"];
const MARKS = [...OWNERS, ..."Alone Badged Blank Blind Cache Call Const Copy Each Exact ForAll Ghost Lodges Lodging PerThread Reshapes Sheds Staged Struct Tail Vector Writes Zero".split(" ")];

const enum Sort {
  Text = 1,
  Number = 2,
  Truth = 4,
  Object = 8,
  All = 15,
}

function sortOf(t: Type): int {
  if (t.kind === TK.Union) return t.members.reduce<int>((all, m) => all | sortOf(m), 0);
  if (t.kind === TK.Any || t.kind === TK.Shell || t.kind === TK.Never) return Sort.All;
  return t.kind === TK.Str ? Sort.Text : t.isNumber() ? Sort.Number : t.kind === TK.Bool ? Sort.Truth : t.kind === TK.Undef || t.kind === TK.Null ? 0 : t.cls?.module?.isLib === true ? Sort.All : Sort.Object;
}

function meets(a: int, b: int): boolean {
  return a === 0 || b === 0 || (a & b) !== 0;
}

/** The field that says that an instance is frozen */
export const FROZEN = "own #frozen";

/** The field for the keys of an object */
export const ORDER = "@@order";

/** The field for what has been added to an object, and its type does not know */
export const MORE = "@@more";

function keyOfNames(names: string[]): string {
  const all = names.filter(name => name !== ORDER && name !== MORE);
  all.sort();
  return all.join("\0");
}

/** What can take the bytes from a buffer, or change how many there are */
const MOVING = ["transfer()", "transferToFixedLength", "transferList", "maxByteLength()"];
const NEEDS = new Map<string, string>([
  ["crypto/keys", "node:crypto crypto Promise BigInt"],
  ["crypto/lists", "node:crypto crypto Promise"],
  ["crypto/subtle", "crypto Promise DOMException Buffer"],
  ["os/more", "env node:fs node:os"],
  ["os/interfaces", "URL Buffer"],
  ["atomics/typed", "Promise"],
  ["console/class", "performance node:util"],
  ["process/files", "env node:fs"],
  ["diagnostics_channel", "Promise Symbol"],
  ["net/addresses", "URL"],
  ["messages/typed", "Promise EventTarget structuredClone queueMicrotask"],
  ["perf_hooks/histogram", "Promise performance node:util"],
  ["perf_hooks/observer", "Promise performance freeze"],
  ["fs/glob", "node:fs async"],
  ["fs/promises/glob", "node:fs async"],
  ["dns", "node:fs Promise"],
  ["dns/promises", "node:fs Promise"],
  ["worker_threads/facts", "Symbol"],
]);
const STREAMING = "crypto/flowing stream stream/promises stream/consumers fs/streams fs/handle/streams zlib/streams zlib/brotli/streams zlib/zstd/streams process/input process/output readline readline/promises child_process http net/sockets console/class".split(" ").map(it => "node:" + it);
const BODIES = ["Headers", "Blob", "File", "FormData", "Request", "Response"];
/** lib/usual/fs-callbacks.ts */
const LATER = "chown lchown fchown fchmod fdatasync utimes lutimes futimes statfs opendir read readv write writev exists access appendFile chmod close copyFile cp fstat fsync ftruncate link lstat mkdir mkdtemp open readFile readdir readlink realpath rename rm rmdir stat symlink truncate unlink writeFile".split(" ");

/** What the module declares itself marks nothing. */
function disown(n: Node | null, names: string[]): void {
  if (n === null || names.length === 0) return;
  if (n.kind === K.TRef && names.includes(n.str)) n.flags |= F.Private;
  for (const part of [n.a, n.b, n.c, n.d, ...n.list, ...n.targs, ...n.list2]) disown(part, names);
}

function textsIn(t: Type): string {
  if (t.kind === TK.Int && t.enm?.type === t) return "enum " + t.enm!.name;
  const all = t.members.filter(m => m.kind === TK.Str && m.lit).map(m => m.str);
  return all.length < 2 || t.alias !== "" ? "" : all.sort().join("\0");
}

function rangeIn(t: Type): string {
  const int = t.member(TK.Int);
  return int === null || int.isSingleton() || int.enm !== null || int.guess !== null ? "" : int.lo + ".." + int.hi;
}

/** Of the parameters of function types */
function note(all: Map<Type, Gc<string[]>>, type: Type, keys: string[]): void {
  const known = all.get(type);
  if (known === undefined) all.set(type, keys.slice());
  else if (keys.length > 0 && !known.includes(keys[0])) known.push(...keys);
}

export class Passing {
  /** What code without types may get hold of */
  readonly leaked = new Set<Sym>();
  readonly handedOut = new Set<Type>();
  /** Types of functions, and what in the program has them */
  readonly particular: [Type, Module, Node | null][] = [];
  /** Functions of the library that take anything for a type which they have been given */
  readonly blind: [Fn, Type, string][] = [];
  readonly envs = new Map<Fn, TypeEnv>();
  /** Instances that get what has no type for a parameter that has one */
  readonly open = new Set<Fn>();
  /** Calls that make an argument what the library says, as they do where nothing has types */
  readonly excused = new Set<Ins>();
  /** Where a key may name a method */
  replaces: Diag | null = null;
  storesCode = false;
  storesAnything = false;
  offersCode = false;
  /** By the program itself */
  readonly spelled = new Set<string>();
  /** Which get anything by a key */
  readonly filled = new Set<ClassInfo>();
  /** Those that have room for nothing */
  readonly leftOut = new Set<string>();
  readonly spelledAt = new Map<Type, Gc<string[]>>();
  readonly lent = new Map<string, Gc<string[]>>();
  /** How few a function of the type has */
  readonly fewest = new Map<Type, int>();
  /** Which may get nothing */
  readonly lacking = new Map<Type, int>();
  /** Which get what is likely to be nothing */
  readonly starved = new Map<Type, int>();
  /** Which some function of the type does without */
  readonly spared = new Map<Type, int>();
  readonly resultAt = new Map<Type, Gc<string[]>>();
  /** A function of the type gives what is likely to be nothing. */
  readonly giving = new Set<Type>();
  readonly givingNull = new Set<Type>();
  readonly gettingNull = new Set<Type>();
  readonly queried = new Set<string>();
  /** What a function of the program says that a value out of `any` is */
  readonly vouched = new Set<Type>();
  /** What the program itself takes such a value for */
  readonly claimed = new Set<Type>();
  /** Optional properties that may be given `undefined`, and those that replace others in a spread */
  readonly emptied = new Set<string>();
  readonly replacing = new Set<string>();
  /** Fields whose types were found while an alias was not known */
  readonly early: Field[] = [];

  forgetAllBut(types: Set<Type>): void {
    for (const all of [this.fewest, this.lacking, this.starved, this.spared]) for (const t of [...all.keys()]) if (!types.has(t)) all.delete(t);
    for (const all of [this.spelledAt, this.resultAt]) for (const t of [...all.keys()]) if (!types.has(t)) all.delete(t);
    for (const all of [this.giving, this.givingNull, this.vouched, this.claimed]) for (const t of [...all]) if (!types.has(t)) all.delete(t);
  }

  /** `made` takes what `written` takes. */
  alike(written: Type, made: Type, at: string[]): Type {
    note(this.spelledAt, made, at);
    for (let i = 0; i < written.params.length; i++) if (this.leftOut.has(written.id + ":" + i)) this.leftOut.add(made.id + ":" + i);
    return made;
  }

  /** Where an index is taken for a read that may well miss */
  readonly prepared = new Set<Ins>();
  readonly entered = new Set<string>();
  readonly handedOn = new Set<string>();

  spare(type: Type, i: int): void {
    if (i < 30) this.spared.set(type, (this.spared.get(type) ?? 0) | (1 << i));
  }

  givesNothing(type: Type): boolean {
    return this.leftOut.has(type.id + ":result");
  }
}

function markOfTuple(types: Type[]): string {
  const one = (t: Type): string => (t.isNumber() ? "n" : t.alias + (t.cls?.sym?.name ?? t.kind));
  return "(" + types.map(t => (t.kind === TK.Union ? t.members.filter(m => m.kind !== TK.Undef) : [t]).map(one).join("|")).join() + ").";
}

/** What such a pattern matches is not worked out. */
/** A function that the type tells of has a parameter of the type `name`. */
function isTakenIn(n: Node, name: string): boolean {
  return (n.kind === K.Param && !n.has(F.ParamProp) && isRef(n.c, name)) || (n.kind !== K.Block && [n.a, n.b, n.c, ...n.list].some(part => part !== null && isTakenIn(part, name)));
}

function hasTemplate(n: Node): boolean {
  return (n.kind === K.TRef && n.has(F.Computed)) || [n.a, n.b, n.c, ...n.list, ...n.targs].some(part => part !== null && hasTemplate(part));
}

function infers(n: Node): boolean {
  return n.kind === K.TInfer || [n.a, ...n.list, ...n.targs].some(part => part !== null && infers(part));
}

const STEPS = "next(value?: any): $; return?(value?: any): $; throw?(reason?: any): $;";
const PROTOCOLS = `interface OwnIterator<T> { ${STEPS.replaceAll("$", "IteratorResult<T>")} }
interface OwnIterableIterator<T> { ${STEPS.replaceAll("$", "IteratorResult<T>")} "@@iterator": () => IterableIterator<T> }
interface OwnAsyncIterator<T> { ${STEPS.replaceAll("$", "Promise<IteratorResult<T>>")} }
interface OwnAsyncIterableIterator<T> { ${STEPS.replaceAll("$", "Promise<IteratorResult<T>>")} "@@asyncIterator": () => AsyncIterableIterator<T> }
interface OwnAsyncIterable<T> { "@@asyncIterator": () => AsyncIterator<T> }`;

const HOLED = 4;

/** What has been forgotten still counts. */
class Functions {
  left: Fn[] = [];
  private gone: int = 0;

  get length(): int {
    return this.gone + this.left.length;
  }

  push(fn: Fn): void {
    this.left.push(fn);
  }

  /** Since there were so many */
  slice(from: int): Fn[] {
    check(from >= this.gone);
    return this.left.slice(from - this.gone);
  }

  forgetAllBut(fns: Set<Fn>): void {
    const all = this.length;
    this.left = this.left.filter(fn => fns.has(fn));
    this.gone = all - this.left.length;
  }
}

export class Program implements Alone {
  readonly types: Types;
  readonly modules = new Map<string, Module>();
  readonly wasRead = new Map<string, string>();
  /** All modules, those of the library, and those with which another thread can start. */
  readonly order: Module[] = [];
  readonly first: Module[] = [];
  readonly isolates: Module[] = [];
  /** Two `Uint8Array`s can have the same elements. */
  sharesBytes = false;
  /** Typed arrays of different kinds can lie in the same bytes. */
  sharesBuffers = false;
  /** The primitives that need nothing of the thread. */
  pure: Gc<Set<string>> = new Set<string>();
  readonly prelude = new Map<string, Sym>();
  /** What modules outside of the library see of it, and what of that is only a type in JavaScript. */
  private readonly visible = new Map<string, Sym>();
  private readonly onlyTypes = new Set<string>();
  readonly classes: ClassInfo[] = [];
  readonly fns = new Functions();
  fnByKey = new Map<string, Fn>();
  readonly queue: Fn[] = [];
  /** What the nucleus calls when it goes over references. */
  readonly tracers: Fn[] = [];
  readonly forLetters: Fn[] = [];
  /** It calls all that sets constants on demand, and stands for what a gate does first. */
  allPieces: Fn | null = null;
  gates: i32 = 0;
  /** If an addition is being made: what it replaces. */
  instead: Map<Fn, Fn> | null = null;
  /** What stands for the functions that additions call by way of `G.slots`, from 1 on. */
  readonly slotted: Fn[] = [];
  /** It can load guests, or it is one. */
  isHost = false;
  stored = "";
  guest: Guest | null = null;
  /** How long what a constant of a module holds is, at least. */
  readonly promised = new Map<Var, int>();
  /** The class that says `implements Badged`. */
  badged: ClassInfo | null = null;
  /** The class that says `implements Staged`. */
  staged: ClassInfo | null = null;
  hasAlone = false;
  stages: Stages | null = null;
  readonly pledges = new Pledges();
  readonly globals: Var[] = [];
  readonly slots: Slot[] = [];
  readonly diags: Diag[] = [];
  readonly keyNames: string[] = [];
  private readonly derived: Derived[] = [];
  private subclasses = new Map<Node, Gc<Node[]>>();
  shapes = new Map<string, Type>();
  readonly root = new TypeEnv(null);
  private nodeIds = new Map<Node, i32>();
  private nextNode: i32 = 0;
  private nextClass: i32 = 0;
  nextSym: i32 = 0;
  nextVar: i32 = 0;
  restarts: i32 = 0;
  readonly attempts = new Map<string, int>();



  constructor(readonly libDir: string) {
    this.types = new Types(
      c => this.resolveClass(c),
      parts => this.tuple(parts),
    );

  }

  fail(code: string, message: string, m: Module, pos: i32): never {
    throw new Failure(new Diag(code, message, m, pos, []));
  }

  idOf(n: Node): i32 {
    let id = this.nodeIds.get(n);
    if (id === undefined) {
      id = this.nextNode++;
      this.nodeIds.set(n, id);
    }
    return id;
  }

  forgetAllBut(nodes: Set<Node>): void {
    this.nodeIds = only(this.nodeIds, n => nodes.has(n));
    this.flags = only(this.flags, n => nodes.has(n));
    this.subclasses = only(this.subclasses, n => nodes.has(n));
    this.written = [];
    this.held = [];
    this.closures = only(this.closures, (_, n) => nodes.has(n));
    this.homesOfClosures = only(this.homesOfClosures, c => this.closures.has(c));
    this.makers = only(this.makers, (_, proto) => nodes.has(proto.node));
    this.namedBy = only(this.namedBy, (_, s) => nodes.has(s.node));
  }

  forgetNode(n: Node): void {
    this.nodeIds.delete(n);
    this.flags.delete(n);
  }

  forgetTypesBut(types: Set<Type>, classes: Set<ClassInfo>, distant: Set<ClassInfo>, slots: Set<Slot>): void {
    this.classes.push(...this.classes.splice(0).filter(c => classes.has(c) || distant.has(c)));
    this.types.census.keep(c => classes.has(c) || distant.has(c));
    this.shapes = only(this.shapes, (_, t) => types.has(t));
    this.pins = only(this.pins, t => types.has(t));
    for (const list of this.outlined.values()) list.push(...list.splice(0).filter(t => types.has(t)));
    this.outlined = only(this.outlined, (_, list) => list.length > 0);
    this.pinnedFields = only(this.pinnedFields, (_, f) => classes.has(f.owner));
    this.sights.length = 0;
    this.closures = only(this.closures, c => classes.has(c));
    this.homesOfClosures = only(this.homesOfClosures, c => classes.has(c));
    this.makers = only(this.makers, c => classes.has(c));
    this.extents = only(this.extents, c => classes.has(c) || distant.has(c));
    this.namedBy = only(this.namedBy, t => types.has(t));
    this.passing.forgetAllBut(types);
  }

  keysOfPins(types: Set<Type>): i32[] {
    return [...this.pins].filter(([t]) => types.has(t)).map(([, key]) => key);
  }

  /** Such a constant needs no variable. */
  lettersOf(s: Sym): string | null {
    const call = s.isConst && s.node.kind === K.Decl ? s.node.b : null;
    if (call?.kind !== K.Call || call.a!.kind !== K.Ident || call.a!.str !== "letters" || call.list.at(0)?.kind !== K.Str) return null;
    return this.lookup(s.module, "letters")?.module.isLib === true ? call.list[0].str : null;
  }

  /** What `pinKey` would go by. */
  pinnedLike(t: Type): Type | null {
    if (t.kind === TK.Class || t.cls?.sym != null || this.pins.has(t)) return null;
    return this.pinsLike(this.types.outlineOf(t)).find(other => other.kind === t.kind && this.types.sameShape(other, t)) ?? null;
  }

  envKey(e: TypeEnv): string {
    let key = "";
    for (let at: TypeEnv | null = e; at !== null; at = at.parent) {
      for (const t of at.names.values()) key += t.id + ",";
    }
    return key;
  }

  newKey(name: string): i32 {
    check(this.keyNames.length < 2 ** 25);
    this.keyNames.push(name);
    return this.keyNames.length - 1;
  }

  /** What an addition brings for `addedText`. */
  texts: string[] = [];

  constant(type: Type, num: number, str: string): Var {
    const v = new Var(-1, VK.Const, type);
    v.num = num;
    v.str = str;
    return v;
  }

  /** The literal `digits` as a constant of a 64-bit type. */
  word(type: Type, digits: string, wraps: boolean, m: Module, pos: i32): Var {
    const isNegative = digits.startsWith("-");
    const text = digits.slice(isNegative ? 1 : 0).toLowerCase();
    const radix = text.startsWith("0x") ? 16 : text.startsWith("0o") ? 8 : text.startsWith("0b") ? 2 : 10;
    let high = 0;
    let low = 0;
    for (let i = radix === 10 ? 0 : 2; i < text.length; i++) {
      low = low * radix + (parseInt(text[i], radix) & 15);
      high = Math.min(high * radix + Math.trunc(low / 4294967296), 4294967296);
      low %= 4294967296;
    }
    const isBelowHalf = high < 2147483648 || (isNegative && high === 2147483648 && low === 0);
    const fits = wraps ? high < 4294967296 : type.kind === TK.I64 ? isBelowHalf : high < 4294967296 && (!isNegative || high + low === 0);
    if (!fits) this.fail("range", digits + " never fits " + type.toString(), m, pos);
    return this.constant(type, 0, radix !== 8 && radix !== 2 ? digits : (isNegative ? "-0x" : "0x") + high.toString(16) + low.toString(16).padStart(8, "0"));
  }

  private flags = new Map<Node, Var>();
  /** What JavaScript does not let be used before it has a value */
  readonly late = new Map<Var, string>();
  readonly vars = new Map<Var, Sym>();

  /** Says whether JavaScript has got to `decl`, which needs no code here. */
  flagOf(decl: Node, name: string): Var {
    let flag = this.flags.get(decl);
    if (flag === undefined) this.flags.set(decl, (flag = this.newGlobal(name, this.types.bool)));
    return flag;
  }

  newGlobal(name: string, type: Type): Var {
    const v = new Var(this.globals.length, VK.Global, type);
    v.name = name;
    v.index = this.newKey(name);
    this.globals.push(v);
    return v;
  }

  // ── modules ──

  loadPrelude(): void {
    const m = this.load(this.libDir + "/prelude.ts");
    this.collectExports(m, this.prelude);
    const str = this.classOf(this.prelude.get("Str")!, []);
    this.types.str.cls = str.cls;
    this.types.atom.cls = str.cls;
    const globals = this.load(this.libDir + "/globals.ts");
    this.collectExports(globals, this.visible);
    for (const s of globals.ast.list) if (s.has(F.TypeOnly)) for (const spec of s.list) this.onlyTypes.add(spec.raw);
    this.visit(m, this.first);
  }

  /** lib/usual, if a module gets it */
  usual: Module | null = null;
  takesUsual = false;
  lessons: Lessons | null = null;
  /** The ranges of numbers are guessed from reads that trap. */
  isLookedAt = false;
  /** What `bigint` is, if it has more than 64 bits */
  big: Type | null = null;
  /** The types of functions of which some stand for others, and of those that are compared */
  readonly adapted: Gc<Set<Type>> = new Set<Type>();
  readonly compared = new Map<Type, Diag>();
  readonly standing: Type[][] = [];
  /** The types of functions of which some take more arguments than the type tells, and of those that are given more */
  readonly cut: Gc<Set<Type>> = new Set<Type>();
  readonly overfed: Gc<Map<Type, Diag>> = new Map<Type, Diag>();
  /** What a function passes for that can tell how many arguments it gets, and calls that leave some out */
  readonly counted: Gc<Set<Type>> = new Set<Type>();
  readonly underfed: Gc<Map<Type, Diag>> = new Map<Type, Diag>();
  /** And calls that may spell `undefined` out there */
  readonly padded: Gc<Map<Type, Diag>> = new Map<Type, Diag>();
  readonly letOut = new Set<Type>();
  readonly standIns: Gc<Set<ClassInfo>> = new Set<ClassInfo>();
  /** The closures that get no more arguments than their type has, and what they stand in for unless they take more themselves */
  readonly cutting = new Map<ClassInfo, Type | null>();
  private readonly usuallyVisible = new Map<string, Sym>();
  /** By the name of a class of the library: those that have more methods for it */
  readonly more = new Map<string, Gc<Sym[]>>();
  readonly words = new Set<string>();
  /** The classes of what has been made `unknown`, and the functions that go through all of them, with what there has been then */
  readonly crossed: Gc<Set<ClassInfo>> = new Set<ClassInfo>();
  readonly open = new Map<Fn, int>();
  readonly lowering: Fn[] = [];
  readonly tried = new Map<string, Type | null>();
  tries: ((wanted: Wanted) => Type) | null = null;

  /** Of the initializer of a field, or of what `typeof` names */
  typeByTrial(n: Node, at: Site): Type {
    const key = this.idOf(n) + ":" + this.envKey(at.env), known = this.tried.get(key);
    if (known === null) this.fail("infer", "This needs a type", at.module, n.pos);
    if (known === undefined) throw new Wanted(n, at, key);
    return known;
  }

  /** The same, for those that only ask what a value can have been made as */
  readonly glances = new Map<Fn, Gc<Glance[]>>();

  kindsOf(t: Type): Kinds {
    const c = t.cls, census = this.types.census;
    if (t.kind === TK.Any) return census.of(t, this.crossed.size, above => this.crossed.has(above));
    if (t.kind === TK.Fn) return census.of(t, 1, it => it.isClosure && it.fnType === t);
    return t.kind === TK.Iface ? census.of(t, c!.implementers.length, above => c!.implementers.includes(above)) : census.of(t, 1, above => above === c);
  }

  hasMissed(g: Glance): boolean {
    try {
      const late = this.kindsOf(g.of).found.slice(g.seen);
      g.seen += late.length;
      return late.some(c => g.matters(c.type!));
    } catch {
      return true;
    }
  }

  /** Functions of the library that go through the closures. To lower the program's functions again makes new ones. */
  readonly openToClosures = new Map<Fn, int>();

  stateOfClosures(): int {
    const made = (all: ClassInfo[]): int => all.filter(c => c.instantiated).length;
    return [...this.members.values()].reduce<int>((n, all) => n + all.size, 0) + made([...this.cutting.keys()]) + this.cut.size + new Set<string>(this.standing.map(([from, to]) => from.id + ":" + to.id)).size;
  }

  stateOfClasses(): int {
    const closures = new Set<string>([...this.closures].filter(([c]) => c.instantiated).map(([c, decl]) => this.idOf(decl) + ":" + c.fnType!.id));
    return this.crossed.size + this.listed.size + this.enumerated.size + this.classes.filter(c => c.instantiated && !c.isClosure).length + closures.size + this.classes.reduce<int>((n, c) => n + c.implementers.length, 0);
  }

  /** What only open classes can do is asked of a closed one, of `any`, or of `any` that had better be no error either. */
  private readonly asked: (Diag | null)[] = [null, null, null];

  replacedMethod(): Diag | null {
    return this.passing.storesCode || (this.passing.offersCode && this.passing.storesAnything) ? this.passing.replaces : null;
  }

  asksTooMuch(of: int, m: Module, pos: i32): void {
    if (this.isUntyped && this.closesClasses && this.guest === null) this.asked[of] ??= new Diag("closed", "This takes classes that are open", m, pos, []);
  }

  isOwnClass(c: ClassInfo | null): boolean {
    return (c?.isMeta === true ? c!.meta : (c?.sym ?? null))?.module.isUsual === true;
  }

  reasonToOpen(): Diag | null {
    if (!this.isUntyped || this.opensClasses || this.guest !== null) return null;
    const held = [...this.crossed].filter(c => c.sym?.name === "$Held" && c.targs[0].cls?.isMeta === true).map(c => c.targs[0].cls!);
    const made = [...this.globalsOfMetas.keys()].filter(s => s.module.isUsual && held.some(c => this.metaOf(s).cls!.extendsClass(c)));
    const hasStatics = (s: Sym | null): boolean => s?.module.isUsual === true && (s!.node.list.some(m => m.has(F.Static)) || (s!.node.a !== null && hasStatics(this.superclass(s!.node.a!, s!.module))));
    const handsItselfOn = (s: Sym | null): boolean => s?.module.isUsual === true && (s!.node.list.some(m => m.has(F.Static) && m.b !== null && handsOnThis(m.b)) || (s!.node.a !== null && handsItselfOn(this.superclass(s!.node.a!, s!.module))));
    const shows = made.find(s => hasStatics(s) && (this.words.has("%hands on " + s.name) || this.words.has("%hands on constructor") || handsItselfOn(s))), isAround = made.length > 0 || this.classes.some(c => c.instantiated && this.isOwnClass(c) && [...this.crossed].some(other => c.extendsClass(other)));
    if (shows !== undefined) return new Diag("closed", "What this class has may be asked for by any name", shows.module, shows.node.pos, []);
    return this.asked[0] ?? this.asked[2] ?? this.replacedMethod() ?? (isAround ? this.asked[1] : null);
  }

  get mixesOpen(): boolean {
    return this.isMixed && this.opensClasses;
  }

  /** Some classes of the program may be as they are with types. */
  get closesClasses(): boolean {
    return !this.opensClasses || this.isMixed;
  }

  private mustNotMix(why: string, m: Module): never {
    this.needsOpening = this.needsNothingLess = true;
    this.fail("unsupported", why, m, 0);
  }

  leaks(s: Sym | null): void {
    if (s?.kind === SK.Class && s!.module.isUsual) this.passing.leaked.add(s!);
  }

  private opensFamily(of: Sym): boolean {
    let first = of;
    for (let above: Sym | null = of; above?.kind === SK.Class && above!.module.isUsual; above = above!.node.a === null ? null : this.superclass(above!.node.a!, above!.module)) first = above!;
    const all = this.shelf.mixing.opened;
    return first.node.a === null && !first.module.isLoose && all.size < all.add(first.module.path + ":" + first.node.pos).size;
  }

  opensWhatLeaks(): boolean {
    const { mixing } = this.shelf;
    if (!this.mixesOpen) return false;
    if (!mixing.opensAll && (this.asked[0] ?? this.replacedMethod()) !== null) return (mixing.opensAll = true);
    return [...this.passing.leaked].filter(s => this.opensFamily(s)).length > 0;
  }

  /** By statements that fail though they have no types */
  opensWhatIsNamed(diags: Diag[]): boolean {
    let isNew = false;
    for (const [m, pos] of this.mixesOpen ? diags.flatMap<[Module, int]>(d => this.statementOf(d)) : []) {
      const text = m.src.slice(pos, m.tops[m.tops.indexOf(pos) + 1]);
      for (const s of [...m.scope.values()].filter(it => text.includes(it.name)).map(it => this.lookup(m, it.name))) if (s?.kind === SK.Class && s!.module.isUsual && this.opensFamily(s!)) isNew = true;
    }
    if (isNew || !this.mixesOpen || this.shelf.mixing.opensAll || diags.every(d => this.isOfLoose(d))) return isNew;
    return (this.shelf.mixing.opensAll = this.order.some(m => m.isUsual && !m.isLoose && m.src.includes("class")));
  }

  opensWhatIsAt(diags: Diag[]): boolean {
    const all = this.shelf.mixing.opened, before = all.size;
    for (const d of diags) if (this.mixesOpen && !d.module.isLoose) all.add(d.module.path + ":" + d.pos);
    return all.size > before || this.opensWhatIsNamed(diags);
  }

  sharesNow(t: Type): boolean {
    const g = this.types.guesses!, name = this.outline(t);
    return !g.shared.has(name) && (g.shared.add(name), (g.hasNewBearers = true));
  }

  /** What comes from code without types need not be what is said of it. */
  mayBeUntrue(from: Type, to: Type, at: Module): boolean {
    return this.mixesOpen && from.kind === TK.Any && to.kind !== TK.Any && at.isUsual && !at.isLoose;
  }

  isDoubtedAt(m: Module, n: Node, what: string): boolean {
    return this.mixesOpen && this.shelf.mixing.doubted.has(what + n.kind + m.path + ":" + n.pos);
  }

  /** What `n` declares is to take anything. Returns whether that is news. */
  doubts(m: Module | null, n: Node | null, what: string = ""): boolean {
    const all = this.shelf.mixing.doubted;
    if (m === null || n === null || !m.isUsual || m.isLoose || all.size === all.add(what + n.kind + m.path + ":" + n.pos).size) return false;
    return (this.types.guesses!.hasNewBearers = true);
  }

  doubtsResult(f: Node | null, m: Module, of: ClassInfo | null): boolean {
    const name = of === null ? undefined : [...of.members.keys()].find(it => of.members.get(it)!.b === f);
    let isNew = this.doubts(m, f);
    for (let c = of?.base ?? null; name !== undefined && c !== null; c = c.base) isNew = this.doubts(c.module, c.members.get(name)?.b ?? null) || isNew;
    return isNew;
  }

  doubtsPlace(place: Place): boolean {
    const last = place.projs.at(-1), f = last?.field ?? null;
    if (last === undefined) return this.doubts(place.base.home, place.base.home?.scope.get(place.base.name)?.node ?? null);
    return f !== null && f.owner.sym !== null && f.decl !== null ? this.doubts(f.owner.module, f.decl) : this.opensUp(this.types.owned(last.from));
  }

  /** It counts on what it is called with. */
  isParticular(t: Type): boolean {
    return t.kind === TK.Fn && t.params.some((it, i) => (t.hasRest && i === t.params.length - 1 ? this.inside(this.types.owned(it)).elem! : it).kind !== TK.Any);
  }

  /** Functions of the program that may be called with anything under a type of functions */
  doubtsWhatIsLent(): boolean {
    const { handedOut, particular } = this.passing;
    let isNew = false, isLeft = false;
    for (const [t, m, n] of particular) if (handedOut.has(t)) (isLeft = true), (isNew = this.doubts(m, n, AS_FUNCTION) || this.distrusts(t) || isNew);
    if (isLeft && !isNew && this.diags.length === 0) this.mustNotMix("Code without types may call this with anything", this.main!);
    return isNew;
  }

  isToldOf(fn: Fn, t: Type, isLax: boolean): boolean {
    const ts = this.types, isIt = (other: Type): boolean => ts.owned(other) === ts.owned(t), partsOf = (other: Type): Type[] => (other.elem !== null ? [other.elem!] : (other.cls?.targs.slice() ?? NO_TYPES.slice()));
    for (let e = this.passing.envs.get(fn) ?? null; e !== null && e !== this.root; e = e.parent) if ([...e.names.values()].some(isIt)) return true;
    return fn.params.some(p => (isLax && fn.isOneOfMany && isIt(p.type)) || partsOf(this.inside(ts.owned(p.type))).some(isIt));
  }

  /** Where the program has the library take for a type what need not be of it */
  blindCasts(fns: Fn[]): Diag[] {
    const callers = new Map<Fn, Gc<[Fn, int][]>>(), isThere = new Set<Fn>(fns), work = this.passing.blind.filter(([fn]) => isThere.has(fn)), seen = new Set<string>(), found: Diag[] = [];
    if (work.length === 0) return found;
    const add = (fn: Fn, by: Fn, pos: int): void => {
      if (!callers.has(fn)) callers.set(fn, []);
      callers.get(fn)!.push([by, pos]);
    };
    for (const ins of this.passing.excused) callers.set(ins.fn!, []);
    for (const fn of fns.filter(it => !it.module.isLoose)) for (const b of fn.blocks) for (const ins of b.ins) if (ins.fn?.module.isLib === true && !this.passing.excused.has(ins)) add(ins.fn!, fn, ins.pos);
    for (const fn of fns) if (fn.module.isLib && fn.from !== null && !callers.has(fn) && !fn.from.module.isLoose) add(fn, fn.from, fn.fromPos);
    for (let i = 0; i < work.length; i++) {
      const [fn, t, who] = work[i];
      for (const [by, pos] of callers.get(fn)?.slice() ?? []) {
        if (seen.size === seen.add(by.order + ":" + pos + ":" + t.id).size) continue;
        if (by.module.isLib && this.isToldOf(by, t, true)) work.push([by, t, who]);
        if (!by.module.isUsual || by.name.startsWith(INVOKES)) continue;
        const d = new Diag("erased", "What has no type need not be the " + t.toString() + " that " + who + " takes it for", by.module, pos, []);
        d.fn = by;
        found.push(d);
      }
    }
    return found;
  }

  private nameOfDoubt(t: Type): string {
    if (t.kind === TK.Array || t.cls?.isTuple === true) return DOUBTED + this.outline(t);
    if (t.kind === TK.Fn) return DOUBTED + "f" + t.params.map(it => this.outline(it)).join();
    if (t.kind === TK.Typed) return DOUBTED + t.toString();
    return t.cls?.sym?.module.isLib === true && !["Symbol", "JSBigInt", "Str"].includes(t.cls!.sym!.name) ? DOUBTED + t.cls!.sym!.name : "";
  }

  /** Where the program says such a type it is to take anything. Returns whether that is news. */
  distrusts(t: Type): boolean {
    const g = this.types.guesses!, before = g.vague.size;
    for (const name of (t.kind === TK.Union ? t.members.slice() : [t]).map(m => this.nameOfDoubt(this.inside(m)))) if (name !== "") g.vague.add(name);
    g.hasNewBearers ||= g.vague.size > before;
    return g.vague.size > before;
  }

  private isDoubted(t: Type): boolean {
    return this.mixesOpen && [t, ...t.members].some(m => this.types.guesses!.vague.has(this.nameOfDoubt(this.inside(m))));
  }

  isOfLoose(d: Diag): boolean {
    let m = d.module;
    for (let f = d.fn; !m.isUsual && f !== null && f.from !== null; f = f.from) m = f.from.module;
    return m.isLoose;
  }

  /** What the modules under the library throw, and is no error, they catch. */
  crosses(t: Type, at: Module): void {
    const isBelow = (m: Module | null): boolean => this.guest === null && ["bun/", "engine/regexp-", "compiler/"].some(part => m?.path.startsWith(this.libDir.slice(0, -3) + part) === true);
    for (const m of t.kind === TK.Union ? t.members.slice() : [t]) {
      if (m.kind === TK.Class && !(isBelow(at) && isBelow(m.cls!.module) && m.cls!.base === null)) this.crossed.add(m.cls!);
      const c = m.cls?.sym?.name === "$Held" ? m.cls!.targs[0].cls : m.cls;
      if (m.kind === TK.Class && this.mixesOpen && c !== null) this.leaks(c.isMeta ? c.meta : c.sym);
    }
  }

  loadUsual(): void {
    if (![...this.modules.values()].some(m => m.isUsual)) return;
    if (this.words.has("return()") && this.words.has("yield*")) this.words.add("sends").add("tells");
    if (!this.words.has("chdir") && (this.words.has("Bun") || this.words.has("fs")) && WRITING.some(word => this.words.has(word) || this.words.has(word + "Sync"))) this.words.add("%writes");
    for (const line of readFileSync(this.libDir + "/usual/parts.txt", "utf8").trim().split("\n")) {
      if (line.startsWith(this.guest === null ? "+" : "-")) continue;
      const words = line.slice("+-".includes(line[0]) ? 1 : 0).split(" ");
      if (words.length > 1 && !words.slice(1).some(word => word.split("&").every(each => this.words.has(each)))) continue;
      const m = this.load(this.libDir + "/usual/" + words[0].replace("*", "") + ".ts"), all = new Map<string, Sym>();
      this.usual ??= m;
      this.collectExports(m, all);
      for (const [name, s] of all) {
        const cut = name.indexOf("$"), old = words[0].startsWith("*") ? this.prelude.get(name) : undefined;
        if (old !== undefined) this.supersede(old, s);
        if (cut < 0) this.usuallyVisible.set(name, s);
        if (cut >= 0 || !this.prelude.has(name)) this.prelude.set(name, s);
        const added = name.slice(0, Math.max(name.indexOf("$", 1), 0));
        if (added !== "" && !this.more.has(added)) this.more.set(added, []);
        if (added !== "") this.more.get(added)!.unshift(s);
      }
      this.visit(m, this.first);
    }
    const first = [...this.modules.values()].find(m => m.isUsual)!.path + ".protocols.ts";
    const text = (this.words.has("next()") ? PROTOCOLS : "") + (this.words.has("%makers") ? makersOf(name => this.words.has(name)) : "");
    if (text !== "" && this.guest === null && !this.isUntyped) {
      const m = (this.protocols = this.loadText(first, first, '"use dough";' + text));
      for (const s of m.ast.list) if (s.kind === K.ClassDecl) s.a!.raw = "=" + s.a!.str.slice(3);
      this.visit(m, this.first);
    }
    if (this.prelude.has("$big0")) this.big = this.classOf(this.lib(this.guest === null ? "$Big" : "BigInt"), []);
  }

  private protocols: Module | null = null;

  /** What stands for a class of JavaScript itself where that is a value */
  makerFor(name: string): Sym | null {
    return MAKERS.includes(name) ? (this.protocols?.scope.get("Own" + name) ?? null) : null;
  }

  madeBy(s: Sym): string {
    return s.module === this.protocols ? s.name.slice(3) : "";
  }

  /** A generator, or what the program has written in its place */
  private orOwn(generator: string, n: Node, item: Type, at: Site): Type {
    const made = this.classOf(this.lib(generator), [item]), s = at.module.isUsual ? this.protocols?.scope.get("Own" + n.str) : undefined;
    if (s === undefined) return made;
    return this.types.union2(made, this.placed(this.objectType(s.node, this.nameWith(n.str, [item]), s.module, this.bindTypeParams(s.node, [item], s.module, this.root))));
  }

  /** The records whose values have a type, where there are objects as JavaScript has them */
  private table: Sym | null = null;

  isRecordClass(c: ClassInfo | null): boolean {
    return c?.sym?.name === "$Record" && c!.sym!.module.isLib;
  }

  /** For all modules */
  /** The one that can be made without a check */
  private firstError: Sym | null = null;

  offers(name: string): boolean {
    return this.prelude.has(name);
  }

  private supersede(old: Sym, s: Sym): void {
    if (old.name === "Error") this.firstError ??= old;
    if (old.name === "$Record") this.table = old;
    for (const names of [old.module.scope, old.module.exports, this.prelude, this.visible]) if (names.has(old.name)) names.set(old.name, s);
    for (const m of this.modules.values()) for (const names of [m.scope, m.exports]) if (names.get(old.name) === old) names.set(old.name, s);
    for (const m of this.modules.values()) for (const names of [m.scope, m.exports]) for (const other of names.values()) if (other.target === old) other.target = s;
  }

  /** What its directives say is not checked. */
  isBelieved(m: Module): boolean {
    return m.isLib || ["engine/", "runtime/"].some(part => m.path.startsWith(this.libDir.slice(0, -3) + part));
  }

  /** What a lesson has done with it says little about what other programs do. */
  servesAll(m: Module): boolean {
    const isIn = (part: string): boolean => m.path.startsWith(this.libDir.slice(0, -3) + part);
    return this.isHost && (this.isBelieved(m) || (isIn("bun/") && !TOOLS.some(it => isIn("bun/" + it))));
  }

  /** It is no business of `by`. */
  isForGuests(name: string, m: Module, by: Fn): boolean {
    const only = name === "spotOfGuest" ? "noteSpot" : name === "noteSpot" ? "anyOffer" : "";
    return only !== "" && this.isBelieved(m) && !by.module.isLib && !(by.name === only && by.module.path === this.libDir.slice(0, -3) + "engine/guest.ts");
  }

  isPolicy(m: Module): boolean {
    return m.isPolicy;
  }

  private collectExports(m: Module, into: Map<string, Sym>): void {
    for (const [name, s] of m.exports) into.set(name, this.follow(s));
    for (const star of m.stars) this.collectExports(star, into);
  }

  load(wanted: string, asText: boolean = false): Module {
    const path = this.guest?.replacement(wanted) ?? wanted;
    const key = asText ? path + "?text" : path;
    const known = this.modules.get(key);
    if (known !== undefined) return known;
    const made = asText ? this.madeText(path) : null;
    let text = made ?? this.plain?.scriptAt(path) ?? this.shelf.parsed.get(key)?.src ?? readFileSync(path, "utf8");
    if (made === null && !path.startsWith(dirname(this.libDir) + "/lib/")) this.wasRead.set(path, text);
    if (this.guest !== null) text = this.guest.completed(path, text);
    else if (OFFERS.some(offers => path === dirname(this.libDir) + offers)) text = withModel(text, this.isHost);
    const other = asText || !this.hasFiles || path.startsWith(this.libDir + "/") ? null : Plan.textFor(path, text);
    if (other !== null) return this.loadText(key, path, other, text);
    return asText ? this.loadText(key, path, AS_TEXT, text) : this.loadText(key, path, text);
  }

  private get hasFiles(): boolean {
    return this.takesUsual && this.guest === null;
  }

  private planFor(path: string): Plan {
    this.firstPath ||= path;
    return this.plan;
  }

  private get plan(): Plan {
    return (this.shelf.plan ??= new Plan(this.firstPath, dirname(this.libDir), [this.libDir + "/", ...OWN.map(part => this.libDir.slice(0, -3) + part)]));
  }

  /** What is found in one file bears on how the others are read. `isFirst`: nothing has been read. It tells whether there is more than `known` has. */
  shareFindings(known: Set<string>, isFirst: boolean): boolean {
    if (!isFirst && (this.shelf.plan === null || !this.hasFiles)) return false;
    const before = known.size, share = (mark: string, all: Set<string>): void => {
      for (const it of isFirst ? [...known] : [...all]) {
        if (isFirst && it.startsWith(mark)) all.add(it.slice(1));
        else if (!isFirst && (mark !== "0" || it.startsWith("%") || it.endsWith("()"))) known.add(mark + it);
      }
    };
    share("0", this.words), share("1", this.computed), share("2", this.reckoning), share("3", this.changed), share("4", this.setFirst), share("5", this.spelled);
    return known.size > before;
  }

  private mustBeOpened(m: Module, pos: i32): void {
    this.words.add("%files");
    if (this.opensClasses) return;
    this.needsOpening = this.needsNothingLess = true;
    this.fail("unsupported", "This is only there for programs without types", m, pos);
  }

  /** `length`: of what has been written */
  private putInPlace(m: Module, ast: Node, length: int): void {
    const { path } = m, plan = this.plan;
    if (isScript(path)) this.words.add("%$$lackedFunction");
    for (const [pos, why, count] of this.shelf.givenUp.get(path)?.toReversed() ?? []) giveUp(ast, pos, why, count > 1, plan.isLate(path));
    if (ast.has(HAD_TEXTS)) this.words.add("%wraps").add("%lends string").add("%lends number").add("%lends boolean");
    if (isScript(path) || ast.has(HAD_TEXTS) || ast.list.some(s => s.num === IS_HELP && s.kind === K.Import)) this.mustBeOpened(m, 0);
    if (path === this.firstPath && plan.held.size > 0) this.mustBeOpened(m, 0), linkAtTop(ast, path, plan);
    if (path === this.firstPath) return;
    if (plan.twofold.has(path) && plan.required.has(path) && plan.imported.has(path)) this.fail("unsupported", "What this is depends on who is first to ask for it", m, 0);
    if (!plan.isLate(path) && plan.about(path).waits) ast.list.splice(ast.list.findLastIndex(s => s.pos < length) + 1, 0, statement("await null;", [], ast.list[0]));
    if (!(m.isLate = plan.isLate(path))) return;
    this.mustBeOpened(m, 0);
    if (plan.isCommon(path)) {
      wrapCommon(ast, path, length, plan);
      if (plan.about(path).needs.some(spec => plan.asksLate(path, spec))) this.fail("unsupported", "This file cannot wait until it is asked for", m, 0);
      return;
    }
    const more = plan.passedOn(path), count = ast.list.length;
    if (more === null || (plan.waits(path) && plan.leadsBack(path))) this.fail("unsupported", "This file cannot wait until it is asked for", m, 0);
    nameDefault(ast, path);
    if (ast.list.length > count) ast.list.splice(0, 0, ast.list.pop()!);
    putOff(ast, path, length, plan, more);
    for (const spec of plan.held.has(path) ? plan.about(path).needs.filter(each => plan.held.has(plan.find(path, each))) : []) ast.list.splice(0, 0, parseModule("import " + JSON.stringify(spec) + ";", true).list[0]);
  }

  mayWaitAtTop(m: Module): boolean {
    return m === this.main || this.shelf.plan?.fixed.has(m.path) === true;
  }

  /** Most of a package never runs. */
  givesUp(diags: Diag[], say: (d: Diag) => string, isLast: boolean): boolean {
    const seen = new Set<string>(), round = ++this.shelf.retreats, isOfProgram = (m: Module): boolean => m.isUsual && this.plan.isSpelledOut(m.path);
    let isNew = false;
    for (const d of this.opensClasses && this.hasFiles ? diags : []) {
      let m = d.module, pos = d.pos;
      for (let f = d.fn; !isOfProgram(m) && f !== null && f.from !== null; f = f.from) (m = f.from.module), (pos = f.fromPos);
      const mayTrap = isScript(m.path) && m.path !== this.firstPath, { refused, beyond } = this.plan;
      if (!isOfProgram(m) || !(mayTrap || isLast) || pos <= 0 || seen.size === seen.add(m.path + pos).size) continue;
      const isMeant = ["syntax", "module", "trusted", "policy", "const"].includes(d.code) || (d.code === "name" && !mayTrap) || MEANT.some(it => d.message.startsWith(it));
      if (isMeant && !mayTrap) return false;
      if (!refused.has(m.path)) refused.set(m.path, []);
      if (!isMeant && !beyond.has(m.path + ":" + pos) && refused.get(m.path)!.filter(it => it[0] === pos).length < 3) {
        refused.get(m.path)!.push([pos, round]);
        isNew = true;
        continue;
      }
      if (!mayTrap) continue;
      if (!this.shelf.givenUp.has(m.path)) this.shelf.givenUp.set(m.path, []);
      const all = this.shelf.givenUp.get(m.path)!, count = all.filter(it => it[0] === pos).length;
      if (count < 2) all.push([pos, say(d), count + 1]);
      isNew ||= count < 2;
    }
    return isNew;
  }

  isFunctionInBun(owner: string, name: string): boolean {
    return (this.plain ??= new Plain(this.libDir + PLAIN)).namesOf(owner + ".").includes(name);
  }

  isCommon(m: Module): boolean {
    return this.plan.isCommon(m.path);
  }

  keyOfArrival(path: string): string {
    return this.plan.fixed.has(path) ? "" : path;
  }

  private isThereBy(m: Module, spec: string, name: string): boolean {
    const path = this.plan.find(m.path, spec);
    return path !== "" && !this.plan.isLate(path) && !path.endsWith(".json") && !this.plan.hasThen(path) && (name === "*" || this.plan.keepsValue(path, name));
  }

  private findWanted(m: Module, ast: Node): void {
    for (const call of callsForFiles(ast)) {
      const asked = fileAskedBy(call)!, path = this.plan.find(m.path, asked.str), isRequired = pathOf(call.a) === REQUIRE, isData = isRequired && path.endsWith(".json") && !this.plan.isCommon(path);
      if (path === "") this.fail("module", "Cannot find module '" + asked.str + "'", m, call.pos);
      if (call.b !== null || call.str !== "" || (isRequired && this.plan.waits(path))) this.fail("unsupported", "This kind of import is not supported", m, call.pos);
      if (!isData) this.mustBeOpened(m, call.pos);
      if (!isData && !this.plan.isLate(path)) this.takeWhole(path);
      const key = path + "?required", text = isData ? readFileSync(path, "utf8") : "";
      m.wanted.set(isData ? key : asked.str, !isData ? this.locate(m, asked) : (this.modules.get(key) ?? this.loadText(key, path, textOfData(text), text)));
    }
    if (ast.list.some(s => s.kind === K.Import && isOwnFile(s.str))) headsIn(ast, m.heads);
    for (const head of this.plan.givenAsThis(m.path, ast)) this.mustBeOpened(m, head.pos), m.heads.delete(head);
  }

  /** Whether it is too late for this round */
  private takeWhole(path: string): boolean {
    this.plan.spaces.add(path);
    const isMissed = this.modules.has(path) && !this.modules.get(path)!.ast.list.some(s => s.kind === K.FuncDecl && s.a!.str === SPACE);
    this.hasLateChanges ||= isMissed;
    return isMissed;
  }

  private giveSpace(m: Module, ast: Node): void {
    const more = this.plan.passedOn(m.path);
    if (more === null) this.fail("unsupported", "It is not known what this exports", m, 0);
    const names = [...this.plan.about(m.path).exports, ...more].map(it => it[0]).sort();
    this.words.add("%files");
    addSpace(ast, m.path, names);
    for (const [i, name] of names.entries()) m.scope.set(EXPORTED + i, this.imported(m, m, name, EXPORTED + i, ast));
  }

  /** The function that gives what `import * as` names */
  spaceOf(m: Module, from: Module, pos: i32): Sym {
    if (!m.isLate && this.takeWhole(m.path)) (this.types.guesses!.hasNewBearers = true), this.fail("unsupported", "A module is taken for a value", from, pos);
    return m.scope.get(SPACE) ?? m.scope.get(LOAD)!;
  }

  /** And the one that gives what `require()` does */
  loaderOf(m: Module, from: Module, pos: i32): Sym {
    return m.scope.get(LOAD) ?? this.spaceOf(m, from, pos);
  }

  readonly links = new Map<string, string>();

  /** As JavaScript follows links. Those in the root belong to the build. */
  real(path: string): string {
    const root = dirname(this.libDir), isBuilt = (it: string): boolean => it.startsWith(root + "/") && this.guest?.isOfRoot(it) !== false;
    if (isBuilt(path) || !existsSync(path)) return path;
    const real = this.links.get(path) ?? realpathSync(path), home = realpathSync(root), there = root + real.slice(home.length);
    if (real !== path) this.links.set(path, real);
    return real.startsWith(home + "/") && isBuilt(there) ? there : real;
  }

  aboutLinks(): string[] {
    return [...this.links].map(([path, real]) => "real " + identityOf(real) + " " + path);
  }

  /** The lines of a table of `Intl` that are for English, for all languages, or for one that the program names */
  private forLanguagesNamed(table: string): string {
    const texts = [...this.modules.values()].filter(m => !m.path.startsWith(this.libDir)).map(m => m.src), isLetter = (c: string): boolean => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
    const isNamedIn = (text: string, word: string): boolean => {
      for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) if (!isLetter(text.charAt(at - 1)) && !isLetter(text.charAt(at + word.length))) return true;
      return false;
    };
    const isWanted = (tag: string): boolean => tag.startsWith("en") || texts.some(text => isNamedIn(text, tag.split("-")[0]) || isNamedIn(text, tag.split("-")[0].toUpperCase()));
    return table.split("\n").filter(line => !line.startsWith(" ") || line.slice(1, line.indexOf(" |")).split(" ").some(isWanted)).join("\n");
  }

  private madeText(path: string): string | null {
    if (path.startsWith(this.libDir + "/usual/intl-")) return this.forLanguagesNamed(readFileSync(path, "utf8"));
    if (path.endsWith("/outlines.txt")) return outlinesIn(dirname(path));
    if (path.endsWith("/stamp.txt")) return stampOf(dirname(this.libDir));
    if (path.endsWith("/kit.txt")) return filesNamedIn(path, dirname(this.libDir));
    return path.endsWith("/stored.txt") ? this.stored : null;
  }

  hints: Hints | null = null;
  left: Left | null = null;
  readonly droppable: Gc<Map<string, string>> = new Map<string, string>();
  /** Instances in which a parameter of type `unknown` has the type of what is passed */
  readonly vague = new Map<Fn, string>();
  /** What is wrong with functions that may never be called */
  readonly postponed: Diag[] = [];
  /** What the text alone shows, and other errors follow from */
  readonly subset = new Set<Diag>();

  isUntyped = false;
  /** The kinds of items of lists before the start of which something may be stored */
  sunk: i32 = 0;
  isMixed = false;
  keepsPlain = false;
  loose = new Set<string>();
  opened = new Set<string>();
  opensClasses = false;
  holdsAll = false;
  needsOpening = false;
  needsNothingLess = false;
  /** Only the modules for programs without types may have it. */
  lacksExport = false;
  private readonly keptClasses = new Map<string, Set<string>>();
  moreAtoms: string[] = [];
  private readonly atoms = new Map<string, int>();

  allAtoms(): View<Map<string, int>> {
    if (this.atoms.size > 0) return this.atoms;
    const groups = OF_ALL.map(group => group.split(" ")), names = new Set<string>([...this.moreAtoms, ...OF_ALL.join(" ").split(" ")]);
    for (const m of this.modules.values()) if (m.isUsual) namesOfProperties(m.ast, names, groups);
    numbered(names, groups, this.atoms);
    this.mostLiterals = groups.length;
    return this.atoms;
  }

  mostLiterals = 0;
  private readonly literals = new Map<string, int>();

  /** The number for objects that begin with these keys, or -1 */
  literalWith(keys: string): int {
    if (!this.literals.has(keys) && this.literals.size < this.mostLiterals) this.literals.set(keys, this.literals.size);
    return this.literals.get(keys) ?? -1;
  }

  /** 0 if it has none yet */
  /** Where all literals have it, or -1 */
  usualSlotOf(name: string): int {
    const all = Array.from({ length: 32 }, (_, i): int => i).filter(i => this.words.has("%slot " + i + " " + name));
    return all.length === 1 ? all[0] : -1;
  }

  nameOfAtom(atom: number): string {
    return [...this.allAtoms()].find(each => each[1] === atom)?.[0] ?? "";
  }

  atomOf(name: string, isNeeded: boolean): int {
    const known = this.allAtoms().get(name) ?? 0, g = this.types.guesses!;
    if (known === 0 && isNeeded && g.atoms.size < g.atoms.add(name).size) g.hasNewBearers = true;
    return known;
  }


  private plain: Plain | null = null;
  private globalValues: Globals | null = null;
  private hasOpenedGlobals = false;
  shelf = new Shelf();
  /** A module changes what another one, which came before it, takes for granted. */
  hasLateChanges = false;

  openGlobalValues(): Globals {
    return (this.globalValues ??= new Globals(this.libDir + "/usual/globals.txt", this.shelf.changedGlobals));
  }

  private openGlobals(ast: Node, m: Module, seesChanges: boolean): void {
    const before = this.shelf.changedGlobals.size;
    this.openGlobalValues().open(ast, seesChanges, s => this.isMixed && !m.isLoose && !this.loose.has(m.path + ":" + s.pos), isScript(m.path), pos => m.isLaxAt(pos));
    this.hasLateChanges ||= [...this.shelf.changedGlobals].slice(before).some(each => this.hasOpenedGlobals || each.startsWith("node:"));
    this.hasOpenedGlobals ||= seesChanges;
    if (this.shelf.changedGlobals.has("process.argv")) this.words.add("%argv");
    if (this.shelf.changedGlobals.has("Promise.resolve")) for (const word of ["%heirs", "%patch %heirs", "%patch %resolve", "%patch then", "%patch catch", "%patch finally", "species", "then()", "AggregateError"]) this.words.add(word);
  }

  holds(m: Module): boolean {
    return this.holdsAll || this.isOfNode(m) || (this.hasFiles && isScript(m.path));
  }

  isOfNode(m: Module): boolean {
    return m.path.startsWith(this.libDir + PLAIN);
  }

  /** Bun loads these with what `process.nextTick` needs. */
  private noteTicks(m: Module): void {
    for (const s of m.ast.list) {
      if (s.kind !== K.Import || s.has(F.TypeOnly) || this.isOfNode(m) || !["fs", "crypto", "stream", "stream/promises", "zlib", "net", "http"].includes(s.str.replace("node:", ""))) continue;
      if (s.list.length === 0 || s.list.some(spec => countOf(spec.raw, m.ast) > 0)) this.words.add("ticks()");
    }
  }

  private leadPlainly(m: Module): void {
    if (this.guest !== null) return;
    const g = this.types.guesses, outgrown = g?.outgrown ?? new Set<string>(), before = outgrown.size, changed = this.shelf.changedGlobals.size;
    const plain = (this.plain ??= new Plain(this.libDir + PLAIN)), beyond = plain.beyond(m.ast, m.path);
    if (beyond !== null) (this.needsOpening = this.needsNothingLess = true), this.fail("unsupported", "An executable cannot do this", m, beyond.pos);
    if (this.mixesOpen && !m.isLoose) withoutTypesOfNode(m.ast);
    if (this.isUntyped && (!this.isMixed || this.opensClasses)) outgrown.add("stream");
    const isNeeded = plain.lead(m.ast, m.path, this.isUntyped, outgrown, this.opensClasses ? this.openGlobalValues() : null);
    this.hasLateChanges ||= this.shelf.changedGlobals.size > changed;
    if (g !== null && outgrown.size > before) g.hasNewBearers = true;
    if (!isNeeded || this.opensClasses) return;
    this.needsOpening = this.needsNothingLess = true;
    this.fail("unsupported", "This is only there for programs without types", m, 0);
  }

  private readonly called = new Called(getenv("DOUGH_NAMES"));

  loadText(key: string, path: string, src: string, literal: string | null = null): Module {
    let ast: Node;
    const isOwn = path.startsWith(this.libDir + "/") ? !path.startsWith(this.libDir + PLAIN) : OWN.some(part => path.startsWith(this.libDir.slice(0, -3) + part));
    const known = this.shelf.parsed.get(key), kept = known?.src === src ? known : undefined, length = src.length;
    try {
      src = this.hints?.textOf(path, src, this.guest !== null) ?? src;
      ast = kept?.ast ?? (this.hasFiles && !isOwn && literal === null && (isScript(path) || path.endsWith(".tsx") || (src.includes("@") && !path.startsWith(this.libDir + "/") && hasOldDecorators(new Resolver(), this.firstPath || path))) ? this.planFor(path).parse(path, src, false) : parseModule(src, true));
      if (literal !== null) ast.list[0].list[0].b!.str = literal;
      if (path.endsWith(BRIDGE)) (ast.list[0].list[0].b!.a!.str = LINK), (ast.list.at(-1)!.a!.a!.str = "%$$caughtUp");
      if (path.endsWith(BRIDGE) || literal !== null) for (const s of ast.list) if (s.kind === K.TypeAlias) s.num = IS_ANYTHING;
    } catch (e) {
      if (!(e instanceof SyntaxErr)) throw e;
      this.fail("syntax", e.message, new Module(path, src, new Node(K.Program, 0)), e.pos);
    }
    const mark = (it: Node): Node => {
      if (this.takesUsual) markConstants(it);
      const unsure = this.takesUsual && !path.startsWith(this.libDir + "/") ? this.called.mark(path, it) : undefined;
      if (unsure !== undefined && this.guest === null) this.fail("unsupported", "What this class is called is not known", new Module(path, src, it), unsure.pos);
      return it;
    };
    if (kept === undefined) mark(ast);
    const shelved = kept ?? (isOwn && literal === null && this.takesUsual && this.guest === null ? new Parsed(src, ast) : null);
    if (shelved !== null) this.shelf.parsed.set(key, shelved);
    let m = new Module(path, src, ast);
    if (!path.startsWith(this.libDir + "/") && !isOwn) this.firstPath ||= path;
    if (this.left?.isUsed === true) changedIn(ast, this.changed, this.setFirst);
    if (this.left?.apply(m) === false) m = new Module(path, src, (ast = mark(parseModule(src, true))));
    const isPlain = path.startsWith(this.libDir + PLAIN);
    if (isPlain) admitToLibrary(ast), this.words.add("plain()");
    const isOfProgram = this.hasFiles && !path.startsWith(this.libDir + "/") && !isOwn && looksUsual(ast), isFile = isOfProgram && !path.endsWith(BRIDGE) && !path.endsWith(".protocols.ts") && src !== AS_TEXT;
    const isApart = isFile && (path !== this.firstPath || asksForFiles(ast, src, path, this.libDir) || this.shelf.plan?.refused.has(path) === true || getenv("DOUGH_HAND_OVER") !== undefined);
    const isWritten = isStrict(ast);
    if (this.takesUsual && !path.startsWith(this.libDir + "/") && (this.hints?.has(m) === true || (isFile && isScript(path))) && looksUsual(ast)) moveUp(ast, src);
    const said = this.words.size;
    const spelled = m, printed = (): Printed | null => ((spelled.isWrapped = this.plan.wraps(path)), this.hints?.printedFor(spelled) ?? null);
    const wasEvaluating = isApart && this.plan.interprets;
    if (isApart) this.plan.spellOut(ast, path, src, printed), this.plan.dropTypes(ast, path);
    const evaluates = isApart && this.plan.interprets && !wasEvaluating;
    if (isApart && this.plan.interprets && this.lessons !== null && !this.words.has("%interprets") && !path.includes("/node_modules/")) this.fail("unsupported", "An executable cannot do this as well as the engine", m, 0);
    if (isApart && this.plan.interprets) this.words.add("%interprets");
    if (isApart && this.plan.loads) this.words.add("%loads");
    const isLax = isApart && path !== this.firstPath ? this.plan.isCommon(path) && !isWritten : this.takesUsual && this.guest === null && !path.startsWith(this.libDir + "/") && looksUsual(ast) && isSloppy(ast);
    if (this.takesUsual && this.guest === null && !path.startsWith(this.libDir + "/") && this.hints?.has(m) === true && looksUsual(ast)) withoutDetours(ast, n => this.hints!.takenFor(m, n) === "{[key:string]:number;}");
    m.isWrapped = isApart && this.plan.wraps(path);
    if (isLax) this.words.add("%sloppy"), strictIn(ast, (m.strict = []));
    if (isLax && src.includes("arguments.callee")) withoutCallee(ast, "", ast);
    if (isLax && src.includes("delete ")) withoutDeletedNames(ast);
    const boxes = isLax && withObjectForThis(ast, rootIn(ast));
    if (boxes) this.words.add("%wraps").add("%lends string").add("%lends number").add("%lends boolean");
    if (boxes && (!this.isUntyped || (this.isMixed && !this.opensClasses))) this.subset.add(this.diags[this.diags.push(new Diag("erased", "This code is not strict", m, 0, [])) - 1]);
    if (isOfProgram && this.opensClasses) withChangedClasses(ast);
    if (isOfProgram) casesApart(ast, this.opensClasses);
    const isAgainstTypes = this.mixesOpen && !path.startsWith(this.libDir + "/") && !isOwn && looksUsual(ast) && (patchesLibrary(ast) || (!path.includes("/node_modules/") && (ast.has(HAD_TEXTS) || evaluates)));
    if (isApart) this.putInPlace(m, ast, length);
    m.isLoose = this.mixesOpen && (isPlain || m.isLate || isScript(path) || (isOfProgram && !isFile) || this.shelf.mixing.loosened.has(path));
    if (isAgainstTypes || (this.mixesOpen && isLax && !m.isLoose)) this.mustNotMix("What keeps its type would not see what this does", m);
    if (this.opensClasses && !isPlain && !isOwn && looksUsual(ast)) withoutShadows(ast, name => this.guest === null && (["globalThis", "global", "self"].includes(name) || (isScript(path) && this.openGlobalValues().isOfBun(name))));
    if (this.takesUsual && !isOwn && looksUsual(ast)) withoutImportedGlobals(ast, this.words, !isPlain), this.noteTicks(m), this.leadPlainly(m);
    if (this.opensClasses && !isOwn && !mentions(ast, undeclared(ast, INTEGERS)) && !namesOwners(ast) && !ast.list.some(s => s.kind === K.Import && s.str.split("/")[0] === "dough")) {
      const here = m;
      this.keptClasses.set(path, new Set<string>());
      const staysThere = (from: Node, name: string): boolean => {
        const there = this.real(this.fileFor(joinPath(dirname(path), from.str)));
        if (!this.keptClasses.has(there)) this.locate(here, from);
        return this.keptClasses.get(there)?.has(name) === true;
      };
      const { mixing } = this.shelf, keepsTypes = this.mixesOpen && !m.isLoose, tops = ast.list.map((s): [int, int] => [s.pos, s.end]);
      const opener = new Opener(ast, this.keptClasses.size, staysThere, new Set<string>(isPlain ? [] : [...this.words]), c => keepsTypes && !mixing.opensAll && !mixing.opened.has(path + ":" + c.pos)), free = undeclared(ast, [...MARKS, ...INTEGERS]);
      this.keptClasses.set(path, opener.run());
      for (const [from, to] of tops.filter(it => keepsTypes && opener.opened.some(pos => it[0] <= pos && pos < it[1]))) for (const s of ast.list) if (from <= s.pos && s.pos < to) this.loose.add(path + ":" + s.pos);
      if (keepsTypes) ast.list.push(...asTypes(opener.names.filter(name => !name.startsWith("!")), false), ...asTypes(opener.names.filter(name => name.startsWith("!")).map(name => name.slice(1)), true));
      for (const name of undeclared(ast, [...MARKS, ...INTEGERS])) if (!free.includes(name)) ast.list.push(parseModule("type " + name + " = any;", true).list[0]);
      for (const word of opener.words) if (!isPlain || word !== "%makers return") this.words.add(word);
      if (this.modules.has(key)) return this.modules.get(key)!;
    }
    if (this.takesUsual && this.hints?.has(m) === true && !mentions(ast, undeclared(ast, INTEGERS)) && !namesOwners(ast)) withoutTables(ast), this.guest === null ? withoutMixins(ast) : 0;
    this.hints?.apply(m, this.isUntyped, this.guest !== null, this.isMixed);
    if (m.written >= 0 && this.guest === null) fixFunctions(ast);
    if (m.written >= 0) hoistClasses(ast, c => new Names().of(c).used.slice(), d => this.hints!.askForVariable(m, d));
    m.isLib = path.startsWith(this.libDir + "/") && !isPlain;
    m.isPolicy = path.startsWith(this.libDir + "/heap");
    m.trusted = m.isLib;
    m.isOwn = isOwn;
    m.isForThreads = ast.list.slice(0, 2).some(s => s.a?.str === "use among threads");
    this.modules.set(key, m);
    const isOfGuest = this.guest?.isOfProgram(m) === true;
    m.isForeign = isOfGuest && (ast.list.at(0)?.a?.str !== "use dough" || this.left?.isWhole(path) === true);
    if (isOfGuest && !m.isForeign) this.guest!.admit(m);
    m.isUsual = this.takesUsual && !isOwn && !m.isForeign && looksUsual(ast);
    m.seesMore = m.isUsual || path.startsWith(this.libDir + "/usual/");
    if (isFile && !m.isLate && this.opensClasses && this.shelf.plan?.spaces.has(path) === true) this.giveSpace(m, ast);
    if (isApart && this.opensClasses) offer(ast, path, this.plan);
    if (m.isUsual) this.makePlain(m, ast, isPlain, isOfGuest);
    if (this.isUntyped && (isFile || (isPlain && this.hasFiles && src.includes("$$standsFor")))) this.passOn(said, path);
    if (m.isUsual) for (const s of ast.list.filter(s => s.has(F.Declare))) ast.list.splice(ast.list.indexOf(s), 1);
    const isInFunction = (n: Node | null, pos: int): boolean => n !== null && n.pos <= pos && pos < n.end && (n.kind === K.Func || [n.a, n.b, ...n.list].some(part => isInFunction(part, pos)));
    const refuse = (what: string, at: Node): void => {
      const d = new Diag("unsupported", what, m, at.pos, []);
      this.subset.add(d);
      (m.isUsual && at.kind !== K.StaticBlock && at.kind !== K.Namespace && isInFunction(m.ast, at.pos) ? this.postponed : this.diags).push(d);
    };
    const omitted = m.isUsual && !m.isLib && src.includes("__PURE__") ? leftOut(ast, src, false) : null;
    if (omitted !== null) refuse("Bun leaves this call out", omitted);
    if (!m.isLib && !m.isForeign && kept === undefined) new Subset(refuse, isOfGuest, m.isUsual, m.isUsual && this.isUntyped, at => m.isUsual && this.isErasedAt(m, at.pos)).program(ast);
    if (m.isLoose && this.shelf.mixing.leavesOut && (isPlain || path.includes("/node_modules/"))) leaveOutCode(ast);
    const used = shelved === null ? this.valuesUsed(ast, new Names()) : (shelved.used ??= this.valuesUsed(ast, this.shelf.names));
    m.remains?.used.forEach(name => void used.add(name));
    for (const s of ast.list) this.bind(m, s, false, used);
    if (isOfProgram) this.findWanted(m, ast);
    this.noteClasses(ast, m);
    return m;
  }

  private passOn(from: int, path: string): void {
    const isHeard = (word: string): boolean => HEARD.includes(word) || word.startsWith("%sets ") || (word.startsWith("%patch ") && ["Array", "string"].some(kind => isStandard(kind, word.slice(7))));
    for (const word of path === this.firstPath ? [] : [...this.words].slice(from).filter(isHeard)) this.shelf.heard.add(word), (this.hasLateChanges = true);
  }

  /** Its frame is large, and imports are loaded a thousand deep. */
  private makePlain(m: Module, ast: Node, isPlain: boolean, isOfGuest: boolean): void {
    "use noinline";
    const { path, src } = m;
    const free = undeclared(ast, MARKS);
    disown(ast, MARKS.filter(name => !free.includes(name)));
    nameDefault(ast, path);
    fillAbstract(ast);
    withoutNamespaces(ast);
    uniteSignatures(ast);
    if (!isOfGuest) withoutBrands(ast);
    withoutLocalAliases(ast, m.expected);
    if (this.guest === null) hoistTypes(ast);
    if (!isOfGuest) keepApart(ast, this.isUntyped);
    changedIn(ast, this.changed, this.setFirst);
    if (this.isUntyped && this.guest === null) withoutPhantoms(ast, name => this.changed.has(name) || this.setFirst.has(name));
    if (this.isUntyped) withoutUsing(ast);
    if (this.isUntyped && this.guest === null) this.openGlobals(ast, m, !isPlain);
    writeOut(ast, isOfGuest, (all, declared) => withoutProbes(all, declared, this.placeOf(path), from => this.opensClasses && this.openGlobalValues().changesIn(ownerOf(from))));
    if (ast.has(F.Invalid) && !isPlain && (!this.isUntyped || this.keepsPlain || (this.isMixed && !m.isLoose))) (this.needsOpening = true), this.fail("unsupported", "A tag gets 'undefined' for this escape", m, 0);
    if (this.hasFiles && !isPlain && (src.includes("require(") || src.includes("import("))) importInstead(ast, (spec, name) => this.isThereBy(m, spec, name), spec => this.keyOfArrival(this.plan.find(path, spec)));
    if (m.vars.size > 0) hoistVars(ast, m.vars);
    for (const call of m.direct.keys()) this.members.set(call.a!.str, new Set<ClassInfo>());
    if (!isPlain && (src.includes("require(") || src.includes("import(") || src.includes("getBuiltinModule("))) this.leadPlainly(m);
    if (isOfGuest) waitInside(isCommonJs(ast) ? ast : withoutThis(ast), name => this.hints?.askForDeclaration(m, name));
    const isAdded = (s: Node): boolean => s.kind === K.Var && s.pos === ast.pos && s.end === ast.end && s.list[0].a!.str.startsWith("%");
    if (this.isMixed) for (const s of ast.list) m.tops.push(s.pos, isAdded(s) ? s.pos + 1 : s.end);
    if (this.isMixed && ast.list.some(isAdded)) this.loose.add(m.path + ":" + ast.pos);
    if (this.isUntyped) withoutOddities(ast, this.opensClasses, this.holds(m), !isPlain || src.includes("$$standsFor"), this.words, s => this.isErasedAt(m, s.pos), pos => m.isLaxAt(pos));
    if (this.isMixed && !this.opensClasses && (this.words.has("%prototype taken") || this.words.has("%patch @@iterator") || (this.words.has("%prototypes") && [...this.words].some(word => word.startsWith("%patch "))))) (this.needsOpening = true), this.fail("unsupported", "What keeps its type does not look at its prototype", m, 0);
    if (this.words.has("%other ways")) this.fail("unsupported", "What the library makes is gone through in its own way", m, 0);
    if (!this.opensClasses && this.words.has("%patch @@iterator") && this.words.has("%declared @@iterator")) (this.needsOpening = true), this.fail("unsupported", "This may take the place of a method", m, 0);
    if (this.guest === null && !m.isLib && getenv("DOUGH_BORDERS") !== "0") this.isUntyped || declareAnew(m, ast), chooseNamesFirst(m, ast), findFillings(m, ast), (this.opensClasses && (!this.isMixed || m.isLoose)) || unrollOverTables(m, ast), splitAtBorders(m, ast);
    if (this.guest === null) vouchForWholeChains(ast);
    const marks = new Marks(m.asked, !isOfGuest && !this.isUntyped);
    this.lessons?.mark(m, marks);
    marks.run(ast);
    if (this.guest === null) markAsked(ast, this.passing.entered, this.passing.handedOn);
    if (getenv("DOUGH_STRAYS") !== "0") new Strays(this.computed, this.reckoning).run(ast, this.guest !== null || this.isLookedAt);
    for (const word of marks.words) if ((!isPlain && this.guest === null) || !["%code for ", "%ends ", "%drops "].some(start => word.startsWith(start))) this.words.add(word === "*" && this.guest !== null ? "sends" : word);
    for (const text of marks.spelled) this.spelled.add(text);
    const written = m.written < 0 ? m.src : m.src.slice(0, m.written);
    this.passing.storesAnything ||= !isPlain && this.guest === null && (written.includes("assign") || written.includes("Reflect"));
    for (const text of isPlain || this.guest !== null ? [] : [...marks.spelled]) if (written.includes("*^:".includes(text.slice(-1)) ? text.slice(0, -1) : text)) this.passing.spelled.add(text);
    const declared = new Set<string>();
    allDeclared(ast, declared);
    if (!isOfGuest && !this.isUntyped) markMakers(ast, declared, this.words);
    if (undeclared(ast, BODIES.filter(name => marks.words.has(name))).length > 0 || ["node:bun/files", "openAsBlob", "node:stream/consumers"].some(word => marks.words.has(word) && (word !== "node:stream/consumers" || marks.words.has("blob")))) this.words.add("bodies()");
    if ([...marks.words].some(word => word.startsWith("node:bun/"))) this.words.add("Bun");
    if (marks.words.has("moved_Bun_write") || (marks.words.has("node:bun/files") && ["writer", "delete"].some(word => marks.words.has(word)))) this.words.add("write");
    if (marks.words.has("node:bun/shell") || marks.words.has("node:bun/shell/script")) this.words.add("polls()").add("async").add("Buffer").add("env");
    if (["fetch", "serve", "websocket"].some(it => marks.words.has("node:bun/" + it))) for (const word of ["polls()", "bodies()", "async", "env", "cause", "Date", "node:fs", "node:url", "decodeURIComponent"]) this.words.add(word);
    if (this.words.has("polls()") || marks.words.has("node:io/raw") || marks.words.has("node:child_process") || marks.words.has("node:bun/subprocess") || marks.words.has("node:http") || marks.words.has("node:net/sockets") || marks.words.has("node:process/input")) this.words.add("watches()");
    if (["child_process", "io/child", "bun/spawn", "bun/subprocess"].some(it => marks.words.has("node:" + it))) this.words.add("env").add("execPath").add("performance").add("node:fs");
    if (marks.words.has("node:stream/web/zlib")) this.words.add("node:stream/web").add("node:zlib");
    if (marks.words.has("node:bun/streams") || marks.words.has("node:bun/subprocess")) this.words.add("node:stream/web");
    if (this.words.has("node:stream/web")) this.words.add("bodies()").add("async").add("Buffer").add("queueMicrotask");
    if (marks.words.has("node:http")) this.words.add("Date").add("URL").add("decodeURIComponent");
    for (const [module, needs] of NEEDS) if (marks.words.has("node:" + module)) for (const word of needs.split(" ")) this.words.add(word);
    if (STREAMING.some(word => marks.words.has(word))) for (const word of ["streams()", "node:events", "node:fs", "async", "Buffer"]) this.words.add(word);
    if (m.written >= 0 && this.guest === null && (this.words.has("streams()") || this.words.has("node:stream/web"))) eachKeptParameter(ast, p => this.hints!.askForVariable(m, p));
    if (this.words.has("streams()") && src.includes("yield") && src.includes("catch")) this.words.add("sends");
    if (marks.words.has("pathToFileURL") || [...marks.words].some(word => word.endsWith("PathLike"))) this.words.add("URL");
    if (marks.words.has("node:fs") && LATER.some(name => marks.words.has(name))) this.words.add("Promise");
    if (marks.words.has("label()") && !isPlain) this.words.add("legacy()");
    if (MOVING.some(word => this.words.has(word)) && (this.words.has("ArrayBuffer") || this.words.has("buffer"))) this.words.add("detaches()");
    if (marks.words.has("Proxy()") && !this.opensClasses) (this.needsOpening = this.needsNothingLess = true), this.fail("unsupported", "No type fits a proxy", m, 0);
    if (marks.words.has("get then") && this.opensClasses) this.words.add("'then'").add("then()");
    else if (marks.words.has("get then") && this.guest === null) (this.needsOpening = true), this.fail("unsupported", "No type fits a getter named 'then'", m, 0);
    for (const name of marks.doubtedProperties) this.doubted.add(name);
    for (const name of marks.probed) this.probed.add(name);
    for (const name of marks.queried) this.passing.queried.add(name);
    for (const keys of marks.objects) this.samples.push(keys);
    if (this.isUntyped) withoutTypes(ast, this.holds(m), this.keepsPlain, s => this.isErasedAt(m, s.pos)), this.words.add("%untyped");
    if (this.mixesOpen && !m.isLoose) withoutDoubted(ast, n => this.isDoubtedAt(m, n, ""));
    for (const n of this.isUntyped ? [...m.expected.keys()] : []) if (this.isErasedAt(m, n.pos)) m.expected.delete(n);
    if (this.isMixed) this.words.add("%mixed");
    if (this.opensClasses) this.words.add("%opened");
  }

  /** An import of which nothing is used as a value goes with the types. */
  private valuesUsed(ast: Node, names: Names): Gc<Set<string>> {
    const used: Gc<Set<string>> = new Set<string>(names.of(ast).used);
    for (const top of ast.list) {
      const s = top.kind === K.ExportDecl ? top.a! : top;
      if (s.kind === K.Enum) for (const e of s.list) if (e.a !== null) for (const name of names.of(e.a).used) used.add(name);
      if (s.kind === K.ExportNamed && !s.has(F.From | F.TypeOnly)) for (const spec of s.list) if (!spec.has(F.TypeOnly)) used.add(spec.str);
    }
    return used;
  }

  private visit(m: Module, into: Module[], seen: Set<Module> = new Set<Module>(into)): void {
    if (seen.has(m)) return;
    seen.add(m);
    for (const d of m.deps) this.visit(d, into, seen);
    into.push(m);
  }

  /** The modules that a thread evaluates, one after the other, if it starts with `entry`. */
  orderOf(entry: Module): Module[] {
    const order = this.first.slice();
    this.visit(entry, order);
    return order;
  }

  /** By global. See `Demand.noteWhoHas`. */
  usableIn = new Uint16Array(0);

  main: Module | null = null;
  readonly spelled = new Set<string>();
  private firstPath = "";

  /** Seen from the main module, which is loaded first */
  private placeOf(path: string): string {
    return placeFrom(this.firstPath, path);
  }

  /** What is looked for by name is there, whatever else the program has. */
  isEngine(m: Module | null): boolean {
    const engine = dirname(this.libDir) + "/engine/";
    return m !== null && ((m.path.startsWith(engine) && !m.path.startsWith(engine + "aot")) || m.path.startsWith(dirname(this.libDir) + "/runtime/bun/"));
  }

  classNamed(name: string): ClassInfo | null {
    return this.classes.find(c => c.name === name && (c.module?.isLib === true || this.isEngine(c.module))) ?? null;
  }

  /** Null if nothing that is added can mention it. */
  globalNamed(name: string): Var | null {
    return this.globals.find(g => g.name === name && this.isEngine(g.home)) ?? null;
  }

  /** Each of these would take a round to find. */
  private expectTheUsual(): void {
    const g = this.types.guesses, list = this.types.array(this.types.any);
    if (g !== null && this.words.has("node:child_process")) g.addsToErrors = true;
    if (g === null || !this.isUntyped || this.isMixed) return;
    g.wider.set(this.nameOfHolder(list), this.recipeOf(list, 0)!);
    g.ordered.add(keyOfNames(["done", "value"]));
    if (this.words.has("freeze")) g.shared.add(this.outline(list)), g.freezable.add(this.outline(list));
  }

  begin(entry: Module): void {
    if (hasChangedImports(this.words)) this.fail("unsupported", "A member of 'process' or 'console' is imported, and may be replaced", entry, 0);
    this.expectTheUsual();
    for (const word of [...this.words]) if (word.startsWith("%may lend ") && this.isOverridden(word.split(" ")[3])) this.words.add("%lends " + word.split(" ")[2]);
    for (const m of this.modules.values()) if (m.isUsual && !m.isLib && this.words.has("%by key")) nameByKeys(m.ast, this.words, name => this.constantCalled(m, name));
    for (const m of this.modules.values()) if (m.isUsual && this.guest === null && (this.words.has("Symbol") || this.words.has("custom"))) this.nameSymbolsIn(m);
    for (const [d, name] of this.namedSymbols) (d.b = statement('$$named(_0, "");', [d.b!], d).a), (d.b!.list[1].str = name);
    for (const m of this.modules.values()) if (m.isOrdinary) this.writeAccessors(m);
    for (const m of this.modules.values()) for (const s of m.isLib || this.types.guesses === null ? [] : [...m.scope.values()]) if (s.kind === SK.Class) for (const i of s.node.list2) this.noteImplemented(i, m);
    this.main = entry;
    for (const m of this.modules.values()) if (this.guest === null && m.isLib && m.path.startsWith(this.libDir + "/usual/node-")) this.visit(m, this.first);
    const bridges = [...this.modules.values()].filter(m => m.path.endsWith(BRIDGE));
    for (const path of bridges.length === 0 ? [] : this.plan.commonsBelow(this.firstPath).reverse()) for (const m of bridges) if (m.path === path + BRIDGE) entry.deps.splice(0, 0, m);
    for (const m of this.shelf.plan === null ? [] : [...this.modules.values()]) {
      if ((m.isLate && !this.plan.held.has(m.path)) || this.plan.first.has(m.path) || m.path.endsWith(".json")) entry.deps.splice(0, 0, m);
      else if (this.plan.last.has(m.path)) entry.deps.push(m);
    }
    this.order.push(...this.first);
    for (const m of this.isolates) this.visit(m, this.order);
    this.visit(entry, this.order);
  }

  private constantCalled(m: Module, name: string): Node | null {
    const s = m.scope.has(name) ? this.lookup(m, name) : null;
    return s?.kind === SK.Enum || (s?.kind === SK.Global && s!.isConst && s!.node.kind === K.Decl && s!.node.a!.kind === K.Ident) ? s!.node : null;
  }

  private nameSymbolsIn(m: Module): void {
    nameSymbols(m.ast, name => {
      const s = m.scope.has(name) ? this.lookup(m, name) : null;
      const given = s?.kind === SK.Global && s!.isConst && s!.node.kind === K.Decl ? nameOfSymbol(s!.node, s!.module.path) : "";
      if (given === "" || !comesFirst(s!.module.ast, s!.node) || this.importsItself(s!.module)) return "";
      if (this.isUntyped) this.namedSymbols.set(s!.node, given);
      return given;
    }, this.isUntyped && this.words.has("name"));
    this.namesBySymbols = true;
  }

  namesBySymbols = false;
  readonly namedSymbols = new Map<Node, string>();

  private importsItself(m: Module): boolean {
    const seen = new Set<Module>(), reaches = (from: Module): boolean => from.deps.some(to => to === m || (seen.size < seen.add(to).size && reaches(to)));
    return reaches(m);
  }

  aliased(m: Module, name: string): Type {
    const s = this.lookup(m, name)!;
    return this.resolve(s.node.a!, new Site(s.module, this.root, null));
  }

  include(m: Module): void {
    this.visit(m, this.order);
  }

  private noteClasses(n: Node, m: Module): void {
    for (const s of n.list) {
      const d = s.kind === K.ExportDecl || s.kind === K.ExportDefault ? s.a! : s;
      if (d.kind === K.ClassDecl && d.a!.a !== null) this.derived.push(new Derived(d.a!, m));
      if (d.kind === K.ClassDecl) for (const member of d.a!.list) if (member.has(F.Getter)) this.getters.add(memberName(member));
    }
  }

  private readonly getters = new Set<string>();

  /** Some class has a getter of that name. */
  isAccessor(name: string): boolean {
    return this.getters.has(name);
  }

  superclass(parent: Node, m: Module): Sym | null {
    const named = parent.kind === K.Ident ? this.lookup(m, parent.str) : null;
    if (named?.module.isLib === true && m.isUsual && !this.isUntyped && this.prelude.has("$" + named!.name + "Below")) return this.lib("$" + named!.name + "Below");
    if (parent.kind !== K.Dot) return named;
    const head = this.lookup(m, parent.a!.str);
    return head !== null && head.kind === SK.Module ? this.exportOf(head.from!, parent.str) : null;
  }

  /** Whether `c` is the class `s`, or what is extended in its place */
  isOrStandsFor(c: ClassInfo, s: Sym | null): boolean {
    return c.sym === s || (s?.module.isLib === true && c.module?.isLib === true && c.sym?.name === "$" + s!.name + "Below");
  }

  /** The type arguments with which `s` extends `c`, if that tells them all */
  argumentsBelow(s: Sym, c: ClassInfo): Type[] | null {
    if (s === c.sym) return c.targs.slice();
    const base = s.node.a === null ? null : this.superclass(s.node.a, s.module), above = base?.kind === SK.Class ? this.argumentsBelow(base!, c) : null;
    const at = s.node.targs.map(p => s.node.b?.targs.findIndex(t => isRef(t, p.str)) ?? -1);
    return above === null || at.some(i => i < 0 || i >= above.length) ? null : at.map(i => above[i]);
  }

  /** The one instance of `s` that extends `c`. Null if there can be several. */
  onlyBelow(s: Sym, c: ClassInfo): Type | null {
    const given = this.argumentsBelow(s, c), g = this.types.guesses, before = g?.erased.size ?? 0;
    if (given === null) return null;
    for (const [i, t] of given.entries()) if (t.kind === TK.Any) g?.erased.add(keyOfPlace(s.module.path, s.node.pos, i));
    if (g !== null && g.erased.size > before) (g.hasNewBearers = true), this.fail("type", "'" + s.name + "' has to stand for all that it can", s.module, s.node.pos);
    return this.classOf(s, given);
  }

  /** A class below `decl` has a member of that name. */
  isRedefined(decl: Node, name: string): boolean {
    for (const d of this.derived.splice(0)) {
      const base = this.superclass(d.decl.a!, d.module)?.node;
      if (base === undefined) continue;
      if (!this.subclasses.has(base)) this.subclasses.set(base, []);
      this.subclasses.get(base)!.push(d.decl);
    }
    const below = this.subclasses.get(decl);
    if (below === undefined) return false;
    const declares = (m: Node): boolean => memberName(m) === name || (m.has(F.Ctor) && m.b!.list.some(p => p.has(F.ParamProp) && p.a!.str === name));
    return below.some(c => c.list.some(m => m.kind === K.Member && declares(m)) || this.isRedefined(c, name));
  }

  /** A method of that name further down takes more than `count` arguments. */
  takesMoreBelow(decl: Node, name: string, count: int): boolean {
    const takesMore = (m: Node): boolean => m.kind === K.Member && memberName(m) === name && m.b?.kind === K.Func && (m.b!.list.filter(p => p.a!.str !== "this").length > count || m.b!.list.some(p => p.has(F.Rest)));
    return this.isRedefined(decl, name) && this.subclasses.get(decl)!.some(c => c.list.some(takesMore) || this.takesMoreBelow(c, name, count));
  }

  heirsOf(decl: Node): Node[] {
    return this.isExtended(decl) ? this.subclasses.get(decl)!.slice() : [];
  }

  isExtended(decl: Node): boolean {
    this.isRedefined(decl, "");
    return this.subclasses.has(decl);
  }

  /** By the names of the fields of an object type: the order in which they are gone through, and the orders in which they are written. */
  private readonly enumerated = new Map<string, Gc<string[]>>();
  private written: Written[] = [];

  namesOf(c: ClassInfo): string {
    return JSON.stringify(c.fields.map(f => f.name));
  }

  noteWritten(c: ClassInfo, names: Own<string[]>, m: Module, pos: i32): void {
    if (c.order.length === 0) c.order.push(...names);
    if (names.length > 1) this.written.push(new Written(this.namesOf(c), c, names, m, pos));
  }

  /** The names of the fields, in the order in which JavaScript lists them. */
  enumerate(c: ClassInfo): string[] {
    if (c.sym !== null || c.isTuple) return c.fields.map(f => f.name).filter(name => !name.startsWith("#"));
    if (c.field(ORDER) !== null) return c.fields.map(f => f.name).filter(name => name !== ORDER && name !== MORE);
    if (c.order.length === 0) c.order.push(...c.fields.map(f => f.name));
    if (!this.enumerated.has(this.namesOf(c))) this.enumerated.set(this.namesOf(c), c.order.slice());
    return this.enumerated.get(this.namesOf(c))!.slice();
  }

  private readonly listed: Gc<Set<string>> = new Set<string>();
  /** What an addition knows of guests: their names in C, their classes by the range of last stages, and their fields by number. */
  readonly countedOn: string[] = [];
  readonly declaredAt = new Map<int, ClassInfo>();
  readonly declaredFields: Field[] = [];

  /** It is only declared, so an object has it once it is set. */
  comesLater(f: Field): boolean {
    if (f.decl?.has(F.Declare) !== true || f.meant !== null) return f.meant !== null && f.decl?.has(F.Declare) === true;
    const sets = (s: Node): boolean => s.a?.kind === K.Assign && s.a!.a!.kind === K.Dot && s.a!.a!.a!.kind === K.This && s.a!.a!.str === f.name;
    return f.owner.module!.isUsual && (f.type.has(TK.Undef) || f.type.kind === TK.Any) && f.owner.decl!.list.find(m => m.has(F.Ctor) && m.b!.a !== null)?.b!.a!.list.some(sets) !== true;
  }

  /** Native code goes by which fields there are. */
  list(c: ClassInfo, isUnseen: boolean = false): void {
    if (this.isFunctionLike(c) || c.fields.some(f => f.name.startsWith("get ") || f.name.startsWith("set "))) this.fail("unsupported", "The program goes through the fields of a class, a function or an object that has accessors", c.module ?? this.main!, c.decl?.pos ?? 0);
    if (c.fields.some(f => this.comesLater(f))) this.fail("unsupported", "The program goes through the fields of a class that may lack one", c.module!, c.decl!.pos);
    if (isUnseen) return;
    c.isClosed = true;
    this.listed.add(this.namesOf(c) + this.types.isCopy(c.type!));
  }

  /** It shows whether the object has the field yet, and since when. */
  mustBeThere(f: Field): boolean {
    const isShown = (c: ClassInfo): boolean => c.isClosed || c.subs.some(isShown);
    return f.owner.sym !== null && !f.owner.isValue && !f.owner.module!.isLib && (f.isAskedFor || f.name.startsWith("#") || isShown(f.owner));
  }

  isListed(c: ClassInfo): boolean {
    return this.listed.has(this.namesOf(c) + this.types.isCopy(c.type!));
  }

  isEnumerated(c: ClassInfo): boolean {
    return this.enumerated.has(this.namesOf(c)) || this.isListed(c);
  }

  private note(into: Set<string>, c: ClassInfo, about: string = ""): void {
    const key = keyOfNames(c.fields.map(f => f.name)) + about;
    if (this.usual === null || into.has(key)) return;
    into.add(key);
    this.mustBeOne(c.type!);
    if (this.types.guesses!.frozen.delete(this.outline(c.type!))) this.types.guesses!.shared.add(this.outline(c.type!));
    this.types.guesses!.hasNewBearers = true;
  }

  needsOrder(c: ClassInfo): void {
    if (this.types.guesses !== null) this.note(this.types.guesses.ordered, c);
  }

  /** Whether that is new. "" is for any name. */
  extend(c: ClassInfo, name: string | null): boolean {
    const g = this.types.guesses!, before = g.extended.size + g.added.size;
    let root = c;
    while (root.base?.module?.isUsual === true) root = root.base!;
    if (name !== null) g.added.add(name);
    if (c.sym === null) this.note(g.extended, c);
    else this.thaw(c.type!), g.extended.add(keyOfPlace(root.module!.path, root.decl!.pos, 0));
    g.hasNewBearers ||= g.extended.size + g.added.size > before;
    return g.extended.size + g.added.size > before;
  }

  isAdded(name: string): boolean {
    return this.types.guesses!.added.has(name) || this.types.guesses!.added.has("");
  }

  private typeOfMore(): Type {
    return this.types.union2(this.classOf(this.lib("$More"), []), this.types.undef);
  }

  /** It is deleted. */
  makeOptional(c: ClassInfo, name: string): boolean {
    const g = this.types.guesses!, before = g.vacant.size;
    this.needsOrder(c);
    g.vacant.add(keyOfNames(c.fields.map(f => f.name)) + "?" + name);
    g.hasNewBearers ||= g.vacant.size > before;
    return g.vacant.size > before;
  }

  beginsWithout(c: ClassInfo, given: string[]): void {
    if (given.every(name => c.field(name) !== null)) for (const f of c.fields) if (!f.optional && !given.includes(f.name)) this.note(this.types.guesses!.vacant, c, "?" + f.name);
  }

  beginsPartial(c: ClassInfo): void {
    if (this.types.guesses !== null) this.note(this.types.guesses.partial, c);
  }

  private readonly codes = new Map<string, int>();
  closures = new Map<ClassInfo, Node>();
  makers: Gc<Map<ClassInfo, CloProto>> = new Map<ClassInfo, CloProto>();
  private readonly convicted: Gc<Set<Type>> = new Set<Type>();
  /** What is wrong, and mended in the next round */
  readonly noted: Gc<Set<string>> = new Set<string>();
  /** The lists that functions have been taken at their word to get */
  readonly sorted: Gc<Map<string, Gc<Type[]>>> = new Map<string, Gc<Type[]>>();
  readonly idle: Gc<Map<Fn, string>> = new Map<Fn, string>();
  /** The functions that are put in fields of these names */
  readonly members: Gc<Map<string, Gc<Set<ClassInfo>>>> = new Map<string, Gc<Set<ClassInfo>>>();
  homesOfClosures = new Map<ClassInfo, Module>();

  /** A unit for each */
  codesOf(names: string[]): string {
    for (const name of names) if (!this.codes.has(name)) this.codes.set(name, this.codes.size + 1);
    return names.map(name => String.fromCharCode(this.codes.get(name)!)).join("");
  }

  private checkOrders(): void {
    for (const w of this.written) {
      const order = this.enumerated.get(w.shape);
      if (order === undefined || w.of.field(ORDER) !== null || w.names.every((name, i) => i === 0 || order.indexOf(w.names[i - 1]) < order.indexOf(name))) continue;
      this.needsOrder(w.of);
      this.diags.push(new Diag("order", "The program goes through the fields of such objects. Write them in the order " + order.join(", "), w.module, w.pos, []));
    }
  }

  /** Scripts make its texts as long as they like. */
  get runsScripts(): boolean {
    return this.guest === null && this.modules.has(dirname(this.libDir) + "/engine/index.ts");
  }

  /** A part of the engine, in a program without the rest */
  private isBorrowed(m: Module): boolean {
    return this.isEngine(m) && !this.modules.has(dirname(this.libDir) + "/engine/index.ts") && [...this.modules.values()].some(it => it.isUsual);
  }

  private fileFor(path: string): string {
    if (path.endsWith(".ts")) return path;
    return [path + ".ts", path.endsWith(".js") ? path.slice(0, -3) + ".ts" : "", path + "/index.ts"].find(f => f !== "" && existsSync(f)) ?? path;
  }

  private locate(from: Module, n: Node): Module {
    const spec = n.str;
    if (this.guest?.isOfProgram(from) === true && spec !== "dough") return this.guest.locate(from, n);
    const isPath = spec.startsWith(".") || spec.startsWith("/");
    const usual = this.libDir + "/usual/node-" + spec.replace("node:", "").replaceAll("/", "-") + ".ts";
    if (from.isUsual && !isPath && existsSync(usual)) return this.load(usual);
    if (isPath && this.isBorrowed(from) && joinPath(dirname(from.path), spec) === dirname(this.libDir) + "/engine/index.ts") {
      const standIn = (part: string): string => this.libDir + "/usual/engine-" + part + ".ts";
      return this.load(standIn(from.path.includes("/engine/bigint") ? "bigint" : this.usual === null || this.modules.has(standIn("regexp")) ? "regexp" : "unicode"));
    }
    const found = isPath ? this.real(this.fileFor(joinPath(dirname(from.path), spec))) : this.libDir + "/" + spec.replaceAll(":", "-").replaceAll("/", "-") + ".ts";
    const isForeign = found === this.libDir + FOREIGN;
    const addons = dirname(this.libDir) + ADDONS, isInside = from.path.startsWith(addons), host = dirname(this.libDir) + "/engine/host/";
    if (isForeign && !isInside && from.path !== host + "ffi.ts") this.fail(isPath && !from.isLib ? "trusted" : "policy", "Only engine/host/ffi.ts and engine/host/napi/ may call foreign code", from, n.pos);
    if (found.startsWith(addons) && !isInside && found !== addons + "index.ts") this.fail("policy", "Of engine/host/napi/ only index.ts can be imported", from, n.pos);
    const isDoor = found === host + "ffi.ts" || (found === addons + "index.ts" && !isInside && from.path !== host + "ffi.ts");
    if (isDoor && from.path !== host + "builtins.ts") this.fail("policy", "Only engine/host/builtins.ts hands foreign code to scripts", from, n.pos);
    const path = (isForeign || found === addons + "index.ts") && getenv("DOUGH_NO_FOREIGN") !== undefined ? found.replace(".ts", "-none.ts") : found;
    const isOffered = isPath ? !path.startsWith(this.libDir + "/") || path.startsWith(this.libDir + PLAIN) : spec === "dough" || spec.startsWith("dough/") || spec.includes(":");
    if (!isOffered && !from.isLib) this.fail("trusted", "'" + spec + "' belongs to the library", from, n.pos);
    if (!this.modules.has(path) && !existsSync(path) && !path.startsWith(this.libDir + PLAIN)) this.fail("module", "Cannot find module '" + spec + "'", from, n.pos);
    const isOfProgram = this.hasFiles && isPath && !from.isOwn && !path.startsWith(this.libDir + "/") && looksUsual(from.ast) && this.plan.find(from.path, spec) !== "";
    if (isOfProgram && n.kind !== K.Str && !isRaw(n) && this.plan.isCommon(path)) return this.bridgeTo(path, from, n);
    if (isOfProgram && from.isLoose && !isScript(path)) (this.hasLateChanges ||= this.modules.get(path)?.isLoose === false), this.shelf.mixing.loosened.add(path);
    return this.load(path, n.a?.list.some(p => p.b!.str === "text") === true);
  }

  private bridgeTo(path: string, from: Module, n: Node): Module {
    const given = n.kind === K.ExportAll && !n.has(F.Shorthand) ? (this.plan.leftFor(from.path) ?? this.fail("unsupported", "It is not known what this exports", from, n.pos)) : n.list.map(spec => spec.str);
    const names = [...new Set<string>(given)].filter(name => name !== "*" && name !== ALL), key = path + "?" + names.join();
    for (const spec of n.list) if (spec.str === "*") spec.str = ALL;
    return this.modules.get(key) ?? this.loadText(key, path + BRIDGE, textOfBridge(path, names));
  }

  private declare(m: Module, kind: SK, name: string, node: Node, exported: boolean): Sym {
    const s = new Sym(this.nextSym++, kind, name, node, m);
    const old = m.scope.get(name);
    if (old !== undefined) {
      if (kind === SK.Alias || kind === SK.Iface) {
        old.typeTwin = s;
        return s;
      }
      if (old.kind === SK.Alias || old.kind === SK.Iface) s.typeTwin = old;
      else if ([old, s].some(it => it.kind === SK.Class) && [old, s].every(it => it.from === null && !it.node.has(F.Declare))) this.fail("name", "'" + name + "' has been declared", m, node.pos);
    }
    m.scope.set(name, s);
    if (exported) m.exports.set(name, s);
    return s;
  }

  private imported(m: Module, from: Module, name: string, local: string, node: Node): Sym {
    const s = new Sym(this.nextSym++, name === "*" || (name === "default" && from.seesMore && from.isLib && (!from.exports.has(name) || m.src.includes(local + "." + from.exports.get(name)!.name))) ? SK.Module : SK.Import, local, node, m);
    s.from = from;
    s.imported = name;
    return s;
  }

  private bindPattern(m: Module, p: Node, d: Node, isConst: boolean, exported: boolean): void {
    if (p.kind === K.Ident) {
      const s = this.declare(m, SK.Global, p.str, p, exported);
      s.isConst = isConst;
      s.pattern = d;
    } else if (p.kind === K.Prop) {
      this.bindPattern(m, p.b!, d, isConst, exported);
    } else if (p.kind === K.AssignPat || p.kind === K.Rest) {
      this.bindPattern(m, p.a!, d, isConst, exported);
    } else {
      for (const e of p.list) this.bindPattern(m, e, d, isConst, exported);
    }
  }

  private bind(m: Module, s: Node, exported: boolean, used: Set<string>): void {
    switch (s.kind) {
      case K.Import: {
        const from = this.locate(m, s);
        const stays = s.list.length === 0 || s.list.some(spec => !spec.has(F.TypeOnly) && used.has(spec.raw));
        const isPath = this.guest === null && s.a?.list.some(p => p.b!.str === "file") === true;
        if (isPath && !this.isolates.includes(from)) this.isolates.push(from);
        if (!s.has(F.TypeOnly) && stays && !isPath && s.num !== IS_ASIDE) this.dependOn(m, from, s);
        for (const spec of s.list) if (s.has(F.TypeOnly)) spec.flags |= F.TypeOnly;
        for (const spec of s.list) m.scope.set(spec.raw, this.imported(m, from, spec.str, spec.raw, spec));
        for (const spec of s.list) m.scope.get(spec.raw)!.isPath = isPath;
        break;
      }
      case K.ExportAll: {
        const from = this.locate(m, s);
        if (!s.has(F.TypeOnly)) this.dependOn(m, from, s);
        if (s.has(F.Shorthand)) m.exports.set(s.raw, this.imported(m, from, from.path.endsWith(BRIDGE) ? ALL : "*", s.raw, s));
        else m.stars.push(from);
        break;
      }
      case K.ExportNamed: {
        const from = s.has(F.From) ? this.locate(m, s) : m;
        if (from !== m && !s.has(F.TypeOnly)) this.dependOn(m, from, s);
        for (const spec of s.list) {
          const e = this.imported(m, from, spec.str, spec.raw, spec);
          e.isConst = from === m;
          m.exports.set(spec.raw, e);
        }
        break;
      }
      case K.ExportDecl:
        this.bind(m, s.a!, true, used);
        break;
      case K.ExportDefault:
        this.bind(m, s.a!, false, used);
        if (s.a!.kind === K.FuncDecl || s.a!.kind === K.ClassDecl) m.exports.set("default", m.scope.get(s.a!.a!.str)!);
        if (s.a!.kind === K.Interface) m.exports.set("default", m.scope.get(s.a!.str)!);
        break;
      case K.FuncDecl: {
        const old = m.scope.get(s.a!.str);
        if (old === undefined || old.kind !== SK.Func || old.node.has(F.Declare) || !s.a!.has(F.Declare)) this.declare(m, SK.Func, s.a!.str, s.a!, exported).isOverloaded = old?.kind === SK.Func && old.node.has(F.Declare);
        break;
      }
      case K.ClassDecl:
        s.a!.flags |= s.flags & F.Declare;
        this.declare(m, SK.Class, s.a!.str, s.a!, exported);
        break;
      case K.TypeAlias:
        this.declare(m, SK.Alias, s.str, s, exported);
        break;
      case K.Interface:
        this.declare(m, SK.Iface, s.str, s, exported);
        break;
      case K.Enum:
        this.declare(m, SK.Enum, s.str, s, exported);
        break;
      case K.Var:
        for (const d of s.list) {
          d.flags |= s.flags & F.Declare;
          if (isFunctionConstant(s, d)) this.declare(m, SK.Func, d.a!.str, d.b!, exported).isConst = true;
          else if (d.a!.kind === K.Ident) this.declare(m, SK.Global, d.a!.str, d, exported).isConst = s.op === T.Const;
          else this.bindPattern(m, d.a!, d, s.op === T.Const, exported);
          const names = new Set<string>();
          if (s.op === T.Var || s.has(WAS_VAR | IS_OTHERWISE)) declaredNames(d, names);
          for (const name of names) [m.scope.get(name)!.isEverThere, m.scope.get(name)!.wasVar] = [true, s.has(WAS_VAR) && isSeenBefore(m.ast, s, name)];
        }
        break;
      default:
        break;
    }
  }

  private dependOn(m: Module, from: Module, s: Node): void {
    if (!from.isForeign && !(m.isLate && !this.plan.held.has(m.path) && (this.plan.fixed.has(from.path) || this.plan.last.has(from.path)))) m.deps.push(from);
    if (!from.isLib) m.requests.set(JSON.stringify(s.str) + (s.a === null || s.a.kind !== K.Object ? "" : " with " + m.src.slice(s.a.pos, s.a.end)), from);
  }

  exportOf(m: Module, name: string): Sym | null {
    const s = m.exports.get(name);
    if (s !== undefined) return this.follow(s);
    for (const star of m.stars) {
      const found = this.exportOf(star, name);
      if (found !== null) return found;
    }
    return m.isForeign ? this.declare(m, SK.Open, name, new Node(K.Empty, 0), true) : null;
  }

  /** What `namespace.name` amounts to. */
  importOf(namespace: Sym, name: string): Sym {
    return this.imported(namespace.module, namespace.from!, name, name, namespace.node);
  }

  /** The import on the way from `named` to what it names that leads to a module of JavaScript. */
  edgeOf(named: Sym | null): Sym | null {
    if (named === null || named.kind !== SK.Import || this.guest === null) return null;
    const from = named.from!;
    if (from.isForeign) return named;
    const next = (named.isConst ? from.scope : from.exports).get(named.imported);
    if (next !== undefined) return this.edgeOf(next);
    const star = from.stars.find(m => this.exportOf(m, named.imported) !== null);
    return star === undefined ? null : this.edgeOf(this.imported(from, star, named.imported, named.imported, named.node));
  }

  isGlobal(s: Sym): boolean {
    return this.visible.get(s.name) === s || this.usuallyVisible.get(s.name) === s;
  }

  isForeignClass(s: Sym): boolean {
    if (this.guest === null || s.node.has(F.Declare) || s.module.isForeign) return this.guest !== null;
    const parent = s.node.a;
    const above = parent === null ? null : this.superclass(parent, s.module);
    return parent !== null && (above === null || above.kind !== SK.Class || above === this.lib("Object") || this.isForeignClass(above));
  }

  /** Of a field, a parameter that declares one, or an accessor. */
  typeOfProperty(c: ClassInfo, m: Node): Type {
    const at = new Site(c.module!, c.env, c);
    const written = m.has(F.Getter) ? m.b!.b : m.has(F.Setter) ? m.b!.list[0].c : m.c;
    const isPlain = !m.has(F.Getter | F.Setter) && m.b !== null;
    const t = written !== null ? this.resolve(written, at) : ((isPlain ? this.typeOfInitializer(m.b!, at, true) : null) ?? this.types.any);
    const loose = c.module!.isForeign && written === null && t === this.types.int ? this.types.f64 : t;
    return m.has(F.Optional) ? this.types.union2(loose, this.types.undef) : loose;
  }

  private readonly passesOn: Node = parseModule("class A extends B { constructor(...all: unknown[]) { super(...all); } }", true).list[0].a!.list[0].b!;

  /** Of a class of a guest that extends one of JavaScript. */
  constructorOf(c: ClassInfo): Node {
    this.passesOn.list[0].c!.flags |= F.Rest;
    return c.members.get("constructor")?.b ?? this.passesOn;
  }

  private foreignMembers(c: ClassInfo): void {
    const property = (prefix: string, name: string, m: Node): void => {
      c.members.set(prefix + "get " + name, m);
      if (!m.has(F.Readonly)) c.members.set(prefix + "set " + name, m);
    };
    for (const m of c.decl!.list) {
      if (m.kind !== K.Member || m.has(F.IndexSig)) continue;
      const name = (m.has(F.Static) ? "static " : "") + (m.has(F.Getter) ? "get " : m.has(F.Setter) ? "set " : "") + memberName(m);
      if (c.members.has(name)) c.overloaded.add(name);
      if (m.has(F.Getter | F.Setter | F.Method)) c.members.set(name, m);
      else property(m.has(F.Static) ? "static " : "", memberName(m), m);
      if (m.has(F.Ctor)) for (const p of m.b!.list) if (p.has(F.ParamProp)) property("", p.a!.str, p);
    }
    c.resolved = true;
  }

  follow(s: Sym): Sym {
    if (s.kind !== SK.Import) return s;
    if (s.isPath) this.fail("isolate", "'" + s.name + "' can only be given to 'isolate' or 'makePattern'", s.module, s.node.pos);
    let t = s.target;
    if (t === null) {
      if (s.isConst) {
        const local = s.from!.scope.get(s.imported);
        t = local === undefined ? null : this.follow(local);
      } else {
        t = this.exportOf(s.from!, s.imported);
      }
      if (t === null && s.from!.isLib && s.module.isUsual && this.guest === null && !this.opensClasses) this.lacksExport = this.needsOpening = this.needsNothingLess = true;
      if (t === null) this.fail("module", "No export named '" + s.imported + "'", s.module, s.node.pos);
      s.target = t;
    }
    return t;
  }

  lookup(m: Module, name: string): Sym | null {
    const s = m.scope.get(name);
    if (s !== undefined) return this.follow(s);
    if (name.startsWith("%$")) return this.prelude.get(name.slice(1)) ?? null;
    if (name === "TextDecoder" && m.isUsual && this.guest !== null) return null;
    if (name === "Error" && this.firstError !== null && this.guest === null && m.path.startsWith(this.libDir.slice(0, -3) + "bun/")) return this.firstError;
    return (m.seesMore ? this.usuallyVisible.get(name) : undefined) ?? (m.isLib || name === "$called" ? this.prelude : this.visible).get(name) ?? null;
  }

  /** JavaScript has no value of that name there. */
  isOnlyType(m: Module, name: string): boolean {
    const s = m.scope.get(name);
    return !m.isLib && (s === undefined ? this.onlyTypes.has(name) : s.from !== null && s.node.has(F.TypeOnly));
  }

  lib(name: string): Sym {
    return this.prelude.get(name) ?? this.fail("unsupported", "The library lacks '" + name + "' here", this.main!, 0);
  }

  staticType(s: Sym): Type {
    let t = s.staticType;
    if (t === null) {
      t = this.types.make(TK.Static);
      t.sym = s;
      s.staticType = t;
    }
    return t;
  }

  // ── constants ──

  enumOf(s: Sym): EnumInfo {
    const known = s.enm;
    if (known !== null) return known;
    const e = new EnumInfo(s.name);
    e.isUsual = s.module.seesMore;
    s.enm = e;
    const shadowing = this.shadowing;
    this.shadowing = null;
    try {
      return this.numbered(e, s);
    } catch (failure) {
      s.enm = null;
      throw failure;
    } finally {
      this.shadowing = shadowing;
    }
  }

  private numbered(e: EnumInfo, s: Sym): EnumInfo {
    let next: number = 0;
    let lo: number = Infinity;
    let hi: number = -Infinity;
    for (const member of s.node.list) {
      if (member.a?.kind === K.Str) {
        e.texts.set(member.str, member.a!.str);
        continue;
      }
      if (member.a !== null) {
        const v = this.evaluate(s.module, member.a, e);
        if (v === null) this.fail("enum", "The value of an enum member must be a constant integer", s.module, member.pos);
        next = v;
      }
      if (this.numberType(next).kind !== TK.Int) this.fail("enum", "The value of an enum member must be a constant integer", s.module, member.pos);
      e.values.set(member.str, next);
      lo = Math.min(lo, next);
      hi = Math.max(hi, next);
      next += 1;
    }
    const texts = [...e.texts.values()].map(text => this.types.strLit(text));
    if (lo > hi && texts.length === 0) this.fail("enum", "An enum needs a member", s.module, s.node.pos);
    if (lo > hi) return (e.type = this.types.union(texts)), e;
    const t = this.types.make(TK.Int), isOfFlags = s.module.isUsual && lo >= 0 && hi >= e.values.size;
    t.lo = isOfFlags ? 0 : lo;
    t.hi = isOfFlags ? 2 ** Math.ceil(Math.log2(hi + 1)) - 1 : hi;
    t.enm = e;
    e.type = texts.length === 0 ? t : this.types.union([t, ...texts]);
    return e;
  }

  enumMember(s: Sym, name: string): Type | null {
    const e = this.enumOf(s);
    const v = e.values.get(name);
    if (v === undefined) return e.texts.has(name) ? this.types.strLit(e.texts.get(name)!) : null;
    let t = s.instances.get(name);
    if (t === undefined) {
      t = this.types.make(TK.Int);
      t.lo = t.hi = 0 + v;
      t.enm = e;
      s.instances.set(name, t);
    }
    return t;
  }

  private shadowing: Scope | null = null;

  /** Where the names in `scope` mean something else. */
  evaluateIn(scope: Scope | null, m: Module, n: Node): number | null {
    const outer = this.shadowing;
    this.shadowing = scope;
    const v = this.evaluate(m, n, null);
    this.shadowing = outer;
    return v;
  }

  /** The value of a numeric expression of constants. */
  evaluate(m: Module, n: Node, inEnum: EnumInfo | null): number | null {
    if (this.shadowing !== null && this.shadowing.find(n.kind === K.Dot ? n.a!.str : n.kind === K.Ident ? n.str : "") !== null) return null;
    switch (n.kind) {
      case K.Num:
        return n.num;
      case K.As:
        return this.evaluate(m, n.a!, inEnum);
      case K.Ident: {
        const own = inEnum?.values.get(n.str);
        if (own !== undefined) return own;
        const s = this.lookup(m, n.str);
        if (s === null || s.kind !== SK.Global || !s.isConst || s.node.b === null || s.resolving) return null;
        s.resolving = true;
        const v = this.evaluateIn(null, s.module, s.node.b);
        s.resolving = false;
        return v;
      }
      case K.Dot: {
        if (n.a!.kind !== K.Ident) return null;
        const s = this.lookup(m, n.a!.str);
        if (s === null || s.kind !== SK.Enum) return null;
        return this.enumOf(s).values.get(n.str) ?? null;
      }
      case K.Call: {
        const s = n.a!.kind === K.Ident ? this.lookup(m, n.a!.str) : null;
        if (s === null || !s.module.isLib || s.name !== "ch" || n.list.length !== 1) return null;
        return n.list[0].kind === K.Str && n.list[0].str.length === 1 ? n.list[0].str.charCodeAt(0) : null;
      }
      case K.Unary: {
        const a = this.evaluate(m, n.a!, inEnum);
        if (a === null) return null;
        return n.op === T.Minus ? -a : n.op === T.Tilde ? ~a : n.op === T.Plus ? a : null;
      }
      case K.Binary: {
        const a = this.evaluate(m, n.a!, inEnum);
        const b = this.evaluate(m, n.b!, inEnum);
        if (a === null || b === null) return null;
        switch (n.op) {
          case T.Plus:
            return a + b;
          case T.Minus:
            return a - b;
          case T.Star:
            return a * b;
          case T.Slash:
            return a / b;
          case T.Percent:
            return a % b;
          case T.StarStar:
            return a ** b;
          case T.Shl:
            return a << b;
          case T.Shr:
            return a >> b;
          case T.UShr:
            return a >>> b;
          case T.Amp:
            return a & b;
          case T.Bar:
            return a | b;
          case T.Caret:
            return a ^ b;
          default:
            return null;
        }
      }
      default:
        return null;
    }
  }

  numberType(v: number): Type {
    return Number.isSafeInteger(v) && !Object.is(v, -0) ? this.types.just(v as int) : this.types.f64;
  }

  // ── types ──

  private primitive(name: string): Type | null {
    const ts = this.types;
    switch (name) {
      case "Disposable":
        return this.usual === null ? null : this.shape(["@@dispose"], [ts.fn([], [], 0, ts.undef)], false);
      case "AsyncDisposable":
        return this.usual === null ? null : this.shape(["@@asyncDispose"], [ts.fn([], [], 0, this.classOf(this.lib("Promise"), [ts.undef]))], false);
      case "int":
        return ts.int;
      case "number":
      case "f64":
        return ts.f64;
      case "f32":
        return ts.f32;
      case "raw64":
        return ts.raw64;
      case "raw32":
        return ts.raw32;
      case "i8":
        return ts.range(-128, 127);
      case "u8":
        return ts.u8;
      case "i16":
        return ts.range(-32768, 32767);
      case "u16":
        return ts.range(0, 65535);
      case "i32":
        return ts.i32;
      case "u32":
        return ts.u32;
      case "usize":
        return ts.len;
      case "i64":
        return ts.i64;
      case "u64":
        return ts.u64;
      case "string":
        return ts.str;
      case "Atom":
        return ts.atom;
      case "boolean":
        return ts.bool;
      case "unknown":
      case "object":
      case "any":
        return ts.any;
      case "void":
      case "undefined":
        return ts.undef;
      case "null":
        return ts.nul;
      case "never":
        return ts.never;
      case UNBORN:
      case "Empty":
        return ts.empty;
      case "WeakPairs":
        return ts.weak(ts.union([ts.any, ts.empty]));
      case "Stack":
        return ts.stack();
      case "symbol":
        return this.prelude.has("Symbol") ? this.classOf(this.lib("Symbol"), []) : ts.never;
      case "bigint":
        return this.big ?? (this.prelude.has("BigInt") ? this.classOf(this.lib("BigInt"), []) : ts.never);
      case "PropertyKey":
        return ts.union2(ts.str, ts.f64);
      case "TemplateStringsArray":
        return this.isMixed ? ts.any : this.prelude.has("$Strings") ? this.classOf(this.lib("$Strings"), []) : ts.array(ts.str);
      case "u128":
        return ts.simd(128, 128);
      default:
        return this.typedArray(name) ?? this.vector(name);
    }
  }

  private vector(name: string): Type | null {
    if (name === "$f64x2") return this.types.simd(64, 128, "f64x2");
    for (const bits of [128, 256, 512]) for (const lane of [8, 16, 32, 64]) if (name === "u" + lane + "x" + bits / lane) return this.types.simd(lane, bits);
    return null;
  }

  /** For the types that follow from a vector, an array of integers or a width. */
  private lanes(n: Node, at: Site): Type {
    const ts = this.types;
    const a = ts.owned(this.resolve(n.targs[0], at));
    const b = n.targs.length > 1 ? this.resolve(n.targs[1], at).lo : 0;
    const hidden = (t: Type): Type => (ts.holdsSecret(a) ? ts.secret(t) : t);
    if (n.str === "Lane") return hidden(a.lo === 64 ? ts.u64 : ts.range(0, 2 ** a.lo - 1));
    let lane = a.lo;
    let bits = n.str === "Half" ? a.hi / 2 : b;
    if (n.str === "As") {
      lane = b;
      bits = a.hi;
    } else if (n.str === "Lanes") {
      lane = laneOf(this.resolve(n.targs[0], at));
    } else if (a.kind === TK.Int) {
      lane = Number(n.str.slice(1));
      bits = a.lo;
    }
    const t = this.vector("u" + lane + "x" + bits / lane);
    if (t === null) this.fail("type", "There is no such vector", at.module, n.pos);
    return hidden(t);
  }

  /** The proof that the processor has vectors of so many bits, and what `has` names. */
  private cpu(s: Sym, bits: Type, has: Type): Type {
    let mask = bits.lo === 512 ? Cpu.Avx3 | Cpu.Avx2 : bits.lo === 256 ? Cpu.Avx2 : 0;
    for (const m of has.kind === TK.Union ? has.members.slice() : [has]) {
      if (m.str === "avx2") mask |= Cpu.Avx2;
      if (m.str === "avx3") mask |= Cpu.Avx3 | Cpu.Avx2;
      if (m.str === "avx512") mask |= Cpu.Avx512 | Cpu.Avx3 | Cpu.Avx2;
      if (m.str === "aes") mask |= bits.lo > 128 ? Cpu.Aes | Cpu.WideAes : Cpu.Aes;
      if (m.str === "sha") mask |= Cpu.Sha;
    }
    const names = ["avx2", "avx512", "aes", "", "sha", "avx3"].filter((name, i) => name !== "" && (mask & (1 << i)) !== 0);
    const t = this.classOf(s, [bits, this.types.union(names.map(name => this.types.strLit(name)))]);
    t.cls!.cpu = mask;
    return t;
  }

  /** Null if it is a class of the library there */
  typedIn(m: Module, name: string): Type | null {
    return m.isUsual && this.usuallyVisible.has(name) ? null : this.typedArray(name);
  }

  objectFor(typed: Type): Type | null {
    const s = this.usuallyVisible.get(typed.name);
    return s === undefined ? null : this.classOf(s, []);
  }

  typedArray(name: string): Type | null {
    const ts = this.types;
    if (!name.endsWith("Array")) return null;
    switch (name) {
      case "Uint8Array":
        return ts.typed(ts.u8, name);
      case "Int8Array":
        return ts.typed(ts.range(-128, 127), name);
      case "Uint16Array":
        return ts.typed(ts.range(0, 65535), name);
      case "Int16Array":
        return ts.typed(ts.range(-32768, 32767), name);
      case "Uint32Array":
        return ts.typed(ts.u32, name);
      case "Int32Array":
        return ts.typed(ts.i32, name);
      case "Float32Array":
        return ts.typed(ts.f32, name);
      case "Float64Array":
        return ts.typed(ts.f64, name);
      case "BigUint64Array":
        return ts.typed(ts.u64, name);
      case "BigInt64Array":
        return ts.typed(ts.i64, name);
      default:
        return null;
    }
  }

  private builtinGeneric(n: Node, at: Site): Type | null {
    const ts = this.types;
    if (n.str === "Readonly") return ts.onlyRead(this.resolve(n.targs[0], at));
    if (passesThrough(n.str)) return this.resolve(n.targs[0], at);
    switch (n.str) {
      case "Secret": {
        const t = ts.secret(this.resolve(n.targs[0], at));
        if (!ts.holdsSecret(t) && !t.isSingleton()) this.fail("secret", t.toString() + " cannot be secret", at.module, n.pos);
        return t;
      }
      case "Lasting": {
        const t = this.resolve(n.targs[0], at);
        if (t.kind === TK.Array) this.held.push(new Held(t, n, at.module));
        else if (t.kind !== TK.Typed || t.room > 0 || ts.holdsSecret(t)) this.fail("type", "Only an array that is not secret can be lasting", at.module, n.pos);
        return ts.lasting(t);
      }
      case "Pinned":
        if (this.guest !== null) this.fail("unsupported", "A guest has no Pinned", at.module, n.pos);
        return ts.pinned(this.toHold(n, at));
      case "Inline": {
        const t = this.resolve(n.targs[0], at);
        if (n.targs.length === 1) return t.isPinned() ? t.elem! : this.fail("type", "This needs a length, or a Pinned", at.module, n.pos);
        const room = this.resolve(n.targs[1], at);
        if (t.isPart()) this.held.push(new Held(t, n, at.module));
        if (t.kind === TK.Slice ? !t.lasts : t.kind !== TK.Typed || t.room > 0 || ts.holdsSecret(t)) this.fail("type", "Only a typed array that is not secret, or a Lasting, can be inline", at.module, n.pos);
        if (!room.isSingleton() || room.lo < 1 || room.lo > 4096) this.fail("type", "The length has to be a number from 1 to 4096", at.module, n.pos);
        return ts.inline(t, (room.lo + 0) as int);
      }
      case "Writable":
        return ts.writable(this.resolve(n.targs[0], at));
      case "Array":
      case "Each":
      case "ReadonlyArray":
        return this.listOf(this.resolve(n.targs[0], at), at.module.isUsual);
      case "View": {
        const t = this.resolve(n.targs[0], at);
        return t.kind === TK.Shell || (t.kind === TK.Struct && t.cls!.resolving) ? ts.ref(t) : ts.borrowed(t);
      }
      case "$Item":
        return ts.item(this.resolve(n.targs[0], at));
      case "$Elements":
        return ts.elementsOf(ts.array(this.resolve(n.targs[0], at)));
      case "Box":
        return ts.box(this.toHold(n, at));
      case "Fixed":
        return ts.fixed(this.resolve(n.targs[0], at));
      case "$StepOf":
        return ts.stepOf(this.resolve(n.targs[0], at));
      case "Window":
        return ts.window(this.resolve(n.targs[0], at));
      case "Landing": {
        const t = this.resolve(n.targs[0], at);
        if (this.guest !== null || !canLand(ts, t)) this.fail("type", "This takes up to five objects or u64 and returns u64", at.module, n.pos);
        t.lands = true;
        return t;
      }
      case "Weak": {
        const elem = ts.union([this.resolve(n.targs[0], at), ts.nul, ts.undef]);
        if (elem.kind !== TK.Union || elem.rep !== Rep.Ptr || elem.has(TK.Box) || elem.has(TK.Ref)) this.fail("type", "Only a reference can be weak", at.module, n.pos);
        return ts.weak(elem);
      }
      case "Gc":
        return this.cellOf(this.toHold(n, at), "");
      case "U8":
      case "U16":
      case "U32":
      case "U64":
      case "As":
      case "Half":
      case "Lane":
      case "Lanes":
      case "Resized":
        return this.lanes(n, at);
      case "NonNullable":
        return ts.nonNullish(this.resolve(n.targs[0], at));
      case "Int": {
        const lo = this.resolve(n.targs[0], at);
        const hi = this.resolve(n.targs[1], at);
        if (lo.kind !== TK.Int || hi.kind !== TK.Int || lo.lo > hi.hi) this.fail("type", "The bounds must be integers, in order", at.module, n.pos);
        return ts.range(lo.lo, hi.hi);
      }
      case "Exclude":
      case "Extract": {
        const of = this.resolveExactly(n.targs[1], at), all = this.resolveExactly(n.targs[0], at);
        if (all.kind === TK.Any && at.module.isUsual) return all;
        return ts.filter(all, m => (at.module.isUsual ? this.hasFieldsOf(m, of, 0) : ts.isSubtype(m, of)) === (n.str === "Extract"));
      }
      default:
        return this.usual === null && n.str !== "InstanceType" ? null : this.utility(n, at);
    }
  }

  /** What is declared to hold anything passes for all lists, and likewise for objects. */
  private listOf(item: Type, isUsual: boolean): Type {
    return isUsual && item.kind === TK.Any ? item : this.types.array(item);
  }

  private objectOf(item: Type, at: Site): Type {
    return at.module.isUsual && item.kind === TK.Any ? item : this.recordOf(item);
  }

  recordOf(item: Type): Type {
    return this.classOf(this.lib("$Record"), [item]);
  }

  private keysIn(keys: Type): string[] {
    const e = keys.enm;
    if (keys.kind === TK.Union) return keys.members.flatMap(m => this.keysIn(m));
    if (e !== null && !keys.isSingleton()) return [...e.values.values()].map(v => String(v));
    return keys.kind === TK.Never ? [] : [keys.kind === TK.Int ? String(keys.lo) : keys.str];
  }

  private areFew(keys: Type): boolean {
    return (keys.kind === TK.Union ? keys.members.slice() : [keys]).every(k => k.isSingleton() || k.enm !== null || k.kind === TK.Never);
  }

  private fieldsIn(t: Type, n: Node, at: Site): Field[] {
    const c = this.inside(t).cls;
    if (c === null) this.fail("type", t.toString() + " has no fields", at.module, n.pos);
    this.resolveClass(c);
    return (c.order.length > 0 ? c.order.map(name => c.field(name)!) : c.fields.slice()).filter(f => !isReserved(f.name));
  }

  /** Some of a few numbers are its keys. */
  private hasSomeNumbers(names: string[], optional: boolean[]): boolean {
    return this.usual !== null && this.guest === null && names.length > 1 && names.every(name => String(Number(name) >>> 0) === name) && !optional.includes(false);
  }

  /** An object type with these fields */
  private like(fields: Field[], isOptional: (f: Field) => boolean): Type {
    if (this.hasSomeNumbers(fields.map(f => f.name), fields.map(f => isOptional(f)))) return this.recordOf(this.types.filter(this.types.union(fields.map(f => f.type)), m => m.kind !== TK.Undef));
    const ts = this.types, typeOf = (f: Field): Type => (isOptional(f) ? ts.union2(f.type, ts.undef) : f.optional ? ts.filter(f.type, m => m.kind !== TK.Undef) : f.type);
    const t = this.shape(fields.map(f => f.name), fields.map(typeOf), false, fields.map(isOptional));
    if (t.cls!.order.length === 0) t.cls!.order.push(...fields.map(f => f.name));
    return t;
  }

  valueOf(t: Type, n: Node, at: Site): Type {
    const o = this.inside(t);
    if (t.kind === TK.Union) return this.types.union(t.members.map(m => this.valueOf(m, n, at)));
    if (o.kind === TK.Static) return this.types.union2(this.enumOf(o.sym!).type!, this.enumOf(o.sym!).values.size > 0 ? this.types.str : this.types.never);
    if (o.kind < TK.Str) return this.types.never;
    if (this.isError(o) || o.cls?.field(MORE) != null) return this.types.any;
    if (o.kind === TK.Any || o.kind === TK.Str || o.elem !== null) return o.elem ?? (o.kind === TK.Str ? this.types.str : o);
    return this.isRecordClass(o.cls) ? o.cls!.targs[0] : this.types.union(this.fieldsIn(o, n, at).filter(f => f.owner.module?.isLib !== true || (f.owner.sym === null && this.guest === null)).map(f => f.type));
  }

  /** What a loop finds in it */
  private eachOf(t: Type, n: Node, at: Site): Type {
    if (t.kind === TK.Union) return this.types.union(t.members.map(m => this.eachOf(m, n, at)));
    const o = this.inside(t), isPlain = o.kind <= TK.Str || o.kind === TK.Any || o.elem !== null || o.cls?.isTuple !== false || this.guest !== null;
    return isPlain ? this.valueOf(t, n, at) : this.typeByTrial(n, new Site(at.module, this.bindOne(t), at.self));
  }

  private bindOne(t: Type): TypeEnv {
    const env = new TypeEnv(this.root);
    env.names.set("%", t);
    return env;
  }

  private shared(t: Type): Type {
    return this.types.guesses === null ? t : this.placed(t);
  }

  awaited(t: Type): Type {
    if (t.kind === TK.Union) return this.types.union(t.members.map(m => this.awaited(m)));
    if (["ShellPromise", "Promised"].includes(t.cls?.sym?.name ?? "") && t.cls!.module!.isLib) return this.resolveClass(t.cls!), this.awaited(t.cls!.base!.targs[0]);
    return t.cls?.sym === this.lib("Promise") ? this.awaited(t.cls!.targs[0]) : this.isThenable(t) ? this.types.any : t;
  }

  private isThenable(t: Type): boolean {
    const c = (this.isUntyped || this.words.has("then()")) && this.guest === null ? this.inside(t).cls : null;
    if (c === null || c.module?.isLib === true) return c?.sym?.name === "$Record";
    this.resolveClass(c);
    return (c.field("then") !== null || this.declarer(c, "then") !== null) && !c.extendsClass(this.classOf(this.lib("Promise"), []).cls!) && c.base?.sym !== this.lib("Promise");
  }

  private utility(n: Node, at: Site): Type | null {
    const ts = this.types, arg = (i: int): Type => this.resolve(n.targs[i], at), each = (t: Type, make: (m: Type) => Type): Type => (t.kind === TK.Union ? ts.union(t.members.map(make)) : make(t));
    switch (n.str) {
      case "Record": {
        const keys = this.resolveExactly(n.targs[0], at), names = this.areFew(keys) ? this.keysIn(keys) : null, item = arg(1);
        if (names === null) return this.objectOf(item, at);
        const t = this.shape(names, names.map(() => item), false);
        if (t.cls!.order.length === 0) t.cls!.order.push(...names);
        return t;
      }
      case "Partial":
      case "Required":
        return each(arg(0), m => (m.kind === TK.Any || this.isRecordClass(this.inside(m).cls) ? m : this.like(this.fieldsIn(m, n, at), () => n.str === "Partial")));
      case "Pick":
      case "Omit": {
        const names = this.keysIn(this.resolveExactly(n.targs[1], at));
        return arg(0).kind === TK.Any || this.isRecordClass(this.inside(arg(0)).cls) ? arg(0) : this.like(this.fieldsIn(arg(0), n, at).filter(f => names.includes(f.name) === (n.str === "Pick")), f => f.optional);
      }
      case "ReturnType": {
        const s = n.targs[0].kind === K.TTypeof ? this.typeSym(n.targs[0], at.module) : null;
        return s?.kind === SK.Func && s!.node.b !== null && (s!.node.targs.length === 0 || s!.module.isLib) ? this.resolve(s!.node.b!, new Site(s!.module, this.root, null)) : arg(0).kind === TK.Any ? ts.any : (arg(0).ret ?? ts.never);
      }
      case "Parameters":
        return arg(0).kind === TK.Any ? ts.any : this.tuple(arg(0).params.map(t => ts.owned(t)));
      case "InstanceType": {
        const s = (n.targs[0].kind === K.TTypeof ? this.typeSym(n.targs[0], at.module) : null) ?? arg(0).sym ?? arg(0).cls?.meta ?? null;
        return s?.kind === SK.Class ? this.classOf(s!, []) : this.usual !== null ? ts.any : this.fail("type", "This is no class", at.module, n.pos);
      }
      case "Awaited":
        return this.awaited(arg(0));
      case "Uppercase":
      case "Lowercase":
      case "Capitalize":
      case "Uncapitalize":
        return ts.str;
      case "$EachAwaited": {
        const list = arg(0);
        return this.shared(list.cls?.isTuple === true ? this.tuple(list.cls!.fields.map(f => this.awaited(f.type))) : this.types.array(this.awaited(this.eachOf(list, n, at))));
      }
      case "$Shared": {
        const t = this.resolve(n.targs[0], at);
        ts.guesses?.shared.add(this.outline(t));
        return ts.guesses === null ? this.cellOf(t, "") : this.placed(t, true);
      }
      case "$ItemOf":
        return each(arg(0), m => this.typeByTrial(n, new Site(at.module, this.bindOne(m), at.self)));
      case "$Deep": {
        const flat = (t: Type, left: number): Type => each(t, m => (left >= 1 && this.inside(m).kind === TK.Array ? flat(this.inside(m).elem!, left - 1) : m));
        return flat(arg(0), arg(1).isSingleton() ? arg(1).lo : 20);
      }
      case "$Cell":
        return this.isUntyped ? this.placed(this.resolve(n.targs[0], at), true) : this.cellOf(this.toHold(n, at), "");
      case "$Placed":
        return this.shared(this.resolve(n.targs[0], at));
      case "$AsKept":
        return this.asKept(arg(0));
      case "$EachOf":
        return this.eachOf(arg(0), n, at);
      case "$ValueOf":
        return this.valueOf(arg(0), n, at);
      case "ReadonlyMap":
      case "ReadonlySet":
      case "PromiseLike":
        if (n.str === "PromiseLike" && this.words.has("then()") && this.guest === null) return ts.any;
        return this.classOf(this.lib(n.str.replace("Readonly", "").replace("Like", "")), n.targs.map(a => this.resolve(a, at)));
      case "AsyncIterableIterator":
      case "AsyncIteratorObject":
      case "AsyncIterator":
      case "AsyncIterable":
      case "AsyncGenerator":
        return this.prelude.has("AsyncGenerator") || this.guest !== null ? this.orOwn("AsyncGenerator", n, arg(0), at) : ts.any;
      case "$Given":
        return this.guest === null ? ts.union2(arg(0), this.classOf(this.lib("Promise"), [arg(0)])) : arg(0);
      case "IteratorReturnResult":
        return this.shared(this.aliasOf(this.usuallyVisible.get(n.str)!, [this.words.has("sends") && !isRef(n.targs.at(0) ?? null, "undefined") ? ts.any : ts.undef]));
      case "IteratorResult":
        return this.shared(this.aliasOf(this.usuallyVisible.get(n.str)!, [this.asKept(arg(0)), this.words.has("sends") && !isRef(n.targs.at(1) ?? null, "undefined") ? ts.any : ts.undef]));
      case "MapIterator":
      case "SetIterator":
      case "URLSearchParamsIterator":
      case "HeadersIterator":
      case "StringIterator":
      case "RegExpStringIterator":
      case "ArrayIterator":
      case "IterableIterator":
      case "IteratorObject":
      case "Generator":
      case "Iterator":
        return this.orOwn("Generator", n, arg(0), at);
      case "ArrayLike":
      case "Iterable": {
        if (this.asksJs(at.module)) return ts.any;
        if (n.str === "ArrayLike" && (!at.module.isUsual || this.guest !== null)) return ts.array(arg(0));
        if (this.isMixed && at.module.isUsual && (arg(0).kind === TK.Any || this.opened.has("iterable " + this.outline(ts.array(arg(0)))))) return ts.any;
        const list = ts.array(arg(0)), more = ts.guesses?.bearers.get("iterable " + this.outline(list)) ?? [];
        this.iterables.add(list);
        return ts.union([this.placed(list), ...more.map(r => this.placed(this.typeBy(r)))]);
      }
      default:
        return null;
    }
  }

  /** What a `Gc` or a `Box` holds is an object in JavaScript. What is in a `Gc` has one owner, so that the cell can stand for its identity. */
  private part(n: Node, at: Site): Type {
    const t = this.resolve(n, at);
    if (t.room > 0) this.fail("type", "An Inline cannot be a part of another type. Put a class around it", at.module, n.pos);
    return t;
  }

  private toHold(n: Node, at: Site): Type {
    const t = this.resolve(n.targs[0], at);
    this.held.push(new Held(t, n, at.module));
    return t;
  }

  private held: Held[] = [];

  /** What can only be told when all types are known. */
  /** The object types of which guests make values of what JavaScript gives */
  readonly taken = new Set<ClassInfo>();

  /** In a member of what is `any` to the type checker too */
  readonly storedBlindly: Gc<[string, Type][]> = [];

  checkTypes(): void {
    for (const c of this.taken) {
      if (this.isListed(c)) this.share(c.type!);
      if (c.field(ORDER) !== null || !this.isListed(c)) continue;
      this.needsOrder(c);
      this.diags.push(new Diag("order", "The order of the keys of a " + c.name + " is not known", this.usual!, 0, []));
    }
    this.checkOrders();
    const isLike = (a: Type, b: Type): boolean => (a.isNumber() ? b.isNumber() : a.kind > TK.Str ? b.kind > TK.Str : a.kind === b.kind), parts = (t: Type): Type[] => (t.kind === TK.Union ? t.members.slice() : [t]);
    for (const [name, given] of this.storedBlindly) {
      const refuses = (c: ClassInfo): boolean => c.field(name) !== null && !parts(c.field(name)!.type).some(part => part.kind === TK.Any || parts(given).some(each => isLike(each, part)));
      const c = this.classes.find(each => each.instantiated && this.isOwnClass(each) && refuses(each) && [...this.crossed].some(other => each.extendsClass(other)));
      if (c !== undefined) this.diags.push(new Diag("erased", given.toString() + " may be stored in " + c.name + "." + name, c.module!, 0, []));
    }
    for (const [t, d] of this.compared) if (this.adapted.has(t)) this.diags.push(d);
    if (this.comparesStandIns()) this.keepStandIns();
    if (this.isUntyped || [...this.crossed].some(c => c.sym?.name === "$Held" && c.targs[0].hasRest)) for (const t of this.letOut) this.counted.add(t);
    const miscounted = [...(this.types.guesses?.trims === true ? this.padded : this.underfed)].filter(([t]) => this.isCut(t, true)).map(([, d]) => d);
    if (miscounted.length > 0 && this.types.guesses?.trims === false) this.types.guesses!.trims = this.types.guesses!.hasNewBearers = true;
    this.diags.push(...miscounted);
    for (const [t, d] of this.overfed) {
      if (!this.isCut(t)) continue;
      this.diags.push(d);
      const g = this.types.guesses;
      if (g !== null && this.guest === null && !g.testsCuts && !this.isMixed) g.testsCuts = g.hasNewBearers = true;
    }
    const isObject = (t: Type): boolean => t.kind === TK.Never || (t.kind >= TK.Struct && t.kind <= TK.Typed);
    for (const h of this.held.splice(0)) {
      const ts = this.types, lasts = h.n.str === "Pinned" ? ts.canPin(h.type) : h.n.str === "Lasting" ? ts.canLast(h.type.elem!) : h.n.str === "Inline" && ts.canLast(h.type.elem!) && !ts.needsDrop(h.type.elem!);
      const fits = ["Pinned", "Lasting", "Inline"].includes(h.n.str) ? lasts : h.n.str === "Box" ? isObject(h.type) || (h.type.kind === TK.Union && h.type.members.every(isObject)) : isObject(h.type) && !this.types.isCopy(h.type);
      if (!fits && h.type.kind !== TK.Never) this.diags.push(new Diag("type", "A " + h.n.str + " cannot hold " + h.type.toString(), h.module, h.n.pos, []));
    }
    for (const c of this.classes) {
      if (!c.resolved || (this.wordsIn(c, []) <= MOST_WORDS && this.extentOf(c) <= MOST_WITH_ROOMS)) continue;
      const text = c.name + " is too large, or contains itself. Put a part of it in a Box";
      this.blame(c.type!);
      this.diags.push(new Diag("type", text, c.module ?? this.order[this.order.length - 1], c.decl?.pos ?? 0, []));
    }
  }

  private extents: Gc<Map<ClassInfo, number>> = new Map<ClassInfo, number>();

  private extentOf(c: ClassInfo): number {
    let words: number = this.extents.get(c) ?? -1;
    if (words >= 0) return words;
    this.extents.set(c, Infinity);
    words = 0;
    for (const f of c.fields) words += this.extentOfType(f.type);
    this.extents.set(c, words);
    return words;
  }

  private extentOfType(t: Type): number {
    if (t.room > 0) return t.room * this.extentOfType(t.elem!);
    if (t.kind === TK.Struct) return this.extentOf(t.cls!);
    let words: number = 2;
    if (t.kind === TK.Union) for (const m of t.members) words += this.extentOfType(m);
    return words;
  }

  private wordsIn(c: ClassInfo, around: ClassInfo[]): number {
    if (around.includes(c)) return Infinity;
    if (c.words >= 0) return c.words;
    around.push(c);
    let words: number = 0;
    for (const f of c.fields) {
      let sum: number = 0, most: number = 0;
      for (const m of f.type.kind === TK.Union ? f.type.members.slice() : [f.type]) {
        const more = m.kind === TK.Struct ? this.wordsIn(m.cls!, around) : m.room > 0 && m.elem!.kind === TK.Struct && this.wordsIn(m.elem!.cls!, around) > MOST_WORDS ? Infinity : 2;
        sum += more;
        most = Math.max(most, more);
      }
      words += sum > most && sum < Infinity && this.types.isCopy(f.type) ? most + 1 : sum;
    }
    around.pop();
    return (c.words = words);
  }

  /** The class of a cell that holds a `t`. Cells of different `owner`s are never the same. */
  cellOf(t: Type, owner: string): Type {
    const key = "cell" + t.id + owner;
    let cell = this.shapes.get(key);
    if (cell === undefined) {
      const c = this.newClass(owner === "" ? "Gc<" + t.toString() + ">" : owner);
      c.transparent = true;
      c.needsFace = this.guest !== null && owner === "";
      c.resolved = true;
      this.addField(c, "value", t);
      cell = this.typeFor(c, TK.Class);
      this.shapes.set(key, cell);
    }
    return cell;
  }

  newClass(name: string): ClassInfo {
    const c = new ClassInfo(this.nextClass++, name);
    this.classes.push(c);
    return c;
  }

  typeFor(c: ClassInfo, kind: TK): Type {
    const t = this.types.make(kind);
    t.cls = c;
    c.type = t;
    return t;
  }

  addField(c: ClassInfo, name: string, type: Type): Field {
    const f = new Field(name, type, c);
    f.index = c.fields.length;
    f.key = this.newKey(c.name + "." + name);
    c.fields.push(f);
    return f;
  }

  /** An object type that nobody has declared. */
  shape(names: string[], types: Type[], isTuple: boolean, optional: boolean[] = []): Type {
    if (names.some(isOfLibrary)) this.fail("unsupported", "The key " + names.find(isOfLibrary) + " is not supported", this.main!, 0);
    const g = isTuple ? null : this.types.guesses, mark = g === null || g.ordered.size + g.partial.size + g.vacant.size + g.extended.size === 0 ? null : keyOfNames(names);
    const lacks = (name: string, i: int): boolean => mark !== null && g!.vacant.has(mark + "." + name) && types[i].kind !== TK.Never && !this.types.isSubtype(this.types.undef, types[i]);
    if (names.some(lacks)) return this.shape(names, types.map((t, i) => (lacks(names[i], i) ? this.types.union2(t, this.types.undef) : t)), false, optional);
    const isBlank = (name: string, i: int): boolean => mark !== null && g!.vacant.has(mark + "!" + name) && types[i].kind !== TK.Never && !this.types.isSubtype(this.types.nul, types[i]);
    if (names.some(isBlank)) return this.shape(names, types.map((t, i) => (isBlank(names[i], i) ? this.types.union2(t, this.types.nul) : t)), false, optional);
    const goes = (name: string, i: int): boolean => mark !== null && g!.vacant.has(mark + "?" + name) && optional.at(i) !== true;
    if (names.some(goes)) return this.shape(names, types.map((t, i) => (goes(names[i], i) ? this.types.union2(t, this.types.undef) : t)), false, names.map((name, i) => optional.at(i) === true || goes(name, i)));
    if (mark !== null && g!.partial.has(mark) && names.some((name, i) => name !== ORDER && name !== MORE && optional.at(i) !== true)) {
      return this.shape(names, types.map((t, i) => (names[i] === ORDER || names[i] === MORE ? t : this.types.union2(t, this.types.undef))), false, names.map(() => true));
    }
    if (mark !== null && g!.ordered.has(mark) && !names.includes(ORDER)) return this.shape([...names, ORDER], [...types, this.types.str], false, names.map((_, i) => optional.at(i) === true));
    if (mark !== null && g!.extended.has(mark) && !names.includes(MORE)) return this.shape([...names, MORE], [...types, this.typeOfMore()], false, names.map((_, i) => optional.at(i) === true));
    const order: int[] = [];
    for (let i = 0; i < names.length; i++) order.push(i);
    if (!isTuple) order.sort((a, b) => (names[a] < names[b] ? -1 : 1));
    let key = isTuple ? "[" : "{";
    for (const i of order) key += names[i].length + " " + names[i] + (optional.at(i) === true && names[i] !== MORE ? "?" : ":") + types[i].id + ",";
    let t = this.shapes.get(key);
    if (t === undefined) {
      const parts = order.map(i => (isTuple ? "" : names[i] + ": ") + types[i].toString());
      const c = this.newClass(isTuple ? "[" + parts.join(", ") + "]" : "{ " + parts.join(", ") + " }");
      c.isValue = true;
      c.isTuple = isTuple;
      c.resolved = true;
      const isFrozen = this.types.guesses?.frozen.has("{" + names.slice().sort().join()) === true;
      for (const i of order) {
        const f = this.addField(c, names[i], types[i]);
        f.readonly = isTuple || isFrozen;
        f.optional = optional.at(i) === true || names[i] === ORDER || names[i] === MORE;
      }
      this.shareKeys(c);
      t = this.typeFor(c, TK.Struct);
      if (!isTuple && this.mergesShapes()) t = this.firstAlike(t);
      this.shapes.set(key, t);
    }
    return t;
  }

  /** Object types pass for each other, so fields that may be the same are the same to effects. */
  private shareKeys(c: ClassInfo): void {
    const all = c.fields.map(f => f.name).join(",") + ".";
    for (const f of c.fields) {
      if (!this.sharedKeys.has(all + f.name)) this.sharedKeys.set(all + f.name, this.newKey(c.name + "." + f.name));
      f.key = this.sharedKeys.get(all + f.name)!;
    }
  }

  private readonly sharedKeys = new Map<string, i32>();
  readonly sights: Sight[] = [];

  tuple(types: Type[]): Type {
    return this.shape(
      types.map((_, i) => String(i)),
      types,
      true,
    );
  }

  private isError(t: Type): boolean {
    return t.kind === TK.Class && t.cls!.extendsClass(this.classOf(this.lib("Error"), []).cls!);
  }

  /** A class of the library that has no use for them ignores them. */
  argumentsFor(s: Sym, n: Node, at: Site): Type[] {
    return ((s.module.isLib && s.module.seesMore) || this.isUntyped) && s.node.targs.length === 0 ? [] : n.targs.map((a, i) => (isRef(a, "never") && s.module.isUsual && this.guest === null && isTakenIn(s.node, s.node.targs.at(i)?.str ?? "") ? this.types.any : this.resolve(a, at)));
  }

  /** It is or extends a class of the library that ordinary programs extend, and that has properties in JavaScript which are not known here. */
  hasMore(c: ClassInfo, mark: string = "$hasMore"): boolean {
    for (let at: ClassInfo | null = c; at !== null; at = at.base) if (at.module?.isLib === true && at.decl!.list.some(m => m.a?.str === mark)) return true;
    return false;
  }

  bindTypeParams(decl: Node, targs: Type[], module: Module, parent: TypeEnv): TypeEnv {
    if (decl.targs.length === 0) return parent;
    const env = new TypeEnv(parent);
    for (let i = 0; i < decl.targs.length; i++) {
      const p = decl.targs[i];
      if (i < targs.length) env.names.set(p.str, targs[i]);
      else if (p.b !== null) env.names.set(p.str, this.resolve(p.b, new Site(module, env, null)));
      else this.fail("type", "Missing type argument for '" + p.str + "'", module, p.pos);
      const isBounded = module.isOrdinary && p.a?.kind === K.TRef && env.names.get(p.str) === this.types.any && this.lookup(module, p.a!.str)?.kind === SK.Class;
      if (isBounded) env.names.set(p.str, this.resolve(p.a!, new Site(module, env, null)));
    }
    return env;
  }

  private keyOf(targs: Type[]): string {
    let key = "";
    for (const t of targs) key += t.id + ",";
    return key;
  }

  private nameWith(name: string, targs: Type[]): string {
    return targs.length === 0 ? name : name + "<" + targs.map(t => t.toString()).join(", ") + ">";
  }

  private isErased(s: Sym, i: int): boolean {
    if (this.isUntyped && ((s.module.isLib && s.name === "$Record" && s !== this.table) || this.opened.has("%" + s.name))) return true;
    return s.module.isOrdinary && this.types.guesses!.erased.has(keyOfPlace(s.module.path, s.node.pos, i));
  }

  private nameOfOpen(s: Sym, targs: Type[]): string {
    return "%" + s.name + (this.mixesOpen && s.module.isLib ? "<" + targs.map(t => this.outline(t)).join() : "");
  }

  classOf(s: Sym, given: Type[]): Type {
    const isTable = this.isMixed && given.length === 1 && given[0].kind !== TK.Any && given[0].kind !== TK.Never;
    if (this.table !== null && s.name === "$Record" && s.module.isLib && (s === this.table) !== isTable) return this.classOf(isTable ? this.table : this.lib("$Record"), given);
    const isBare = given.length === 0 && s.node.targs.some((_, i) => this.isErased(s, i)) && s.node.targs.every(p => p.b !== null && !mentions(p.b, [s.name]));
    const env = (s.module.isUsual || !s.module.isLib) && (given.length > 0 || isBare) && given.length < s.node.targs.length ? this.bindTypeParams(s.node, given, s.module, this.root) : null;
    const written = env === null ? given.slice() : s.node.targs.map(p => env.get(p.str)!);
    const isOpen = this.mixesOpen && s.module.isLib && written.length > 0 && !s.name.startsWith("$") && this.opened.has(this.nameOfOpen(s, written));
    const targs = written.map((t, i) => (isOpen || this.isErased(s, i) ? this.types.any : t)), key = this.keyOf(targs);
    try {
      return this.instanceOf(s, targs, key);
    } catch (e) {
      const c = s.instances.get(key)?.cls;
      if (c != null && c.base?.subs.at(-1) === c) c.base!.subs.pop();
      s.instances.delete(key);
      throw e;
    }
  }

  private instanceOf(s: Sym, targs: Type[], key: string): Type {
    let t = s.instances.get(key);
    if (t === undefined) {
      const c = this.newClass(this.nameWith(s.name, targs));
      c.isBulky = s.module.isLib && (s.name === "Map" || s.name === "Set" || s.name === "$Record");
      if (c.name.length > 20000 || s.instances.size > 5000) this.fail("infer", "This asks for more and more instances of '" + s.name + "'", s.module, s.node.pos);
      c.decl = s.node;
      c.module = s.module;
      c.sym = s;
      for (const a of targs) c.targs.push(a);
      this.types.isInlineMisplaced ||= targs.some(a => a.room > 0);
      c.isAbstract = s.node.has(F.Abstract);
      c.isForeign = this.isForeignClass(s);
      for (const i of c.isForeign ? [] : s.node.list2.filter(it => !it.has(F.Private))) {
        if (i.str === "Value" || i.str === "Resource") c.isValue = true;
        if (i.str === "Resource") c.isResource = true;
        if (i.str === "Shared") c.isShared = true;
        if (i.str === "Staged") this.staged = c;
        if (i.str === "Badged" && this.badged !== null) this.fail("class", "One class can be Badged", s.module, s.node.pos);
        if (i.str === "Badged") this.badged = c;
        if (i.str === "Alone") this.hasAlone = c.isAlone = true;
        if (i.str === "Lodges") c.lodges = this.movesInOnce(s);
      }
      if (this.mayBeValue(s)) c.isValue = c.isGuessed = true;
      if (c.isAlone && c.isValue) this.fail("class", "A value has no instances to keep away from", s.module, s.node.pos);
      t = this.typeFor(c, c.isValue ? TK.Struct : TK.Class);
      s.instances.set(key, t);
      c.env = this.bindTypeParams(s.node, targs, s.module, s.env ?? this.root);
      c.needsFace = this.guest?.needsFace(c) === true;
      const above = c.isForeign && s.node.a !== null ? this.superclass(s.node.a, s.module) : null;
      const parent = !c.isForeign || (above?.kind === SK.Class && this.isForeignClass(above)) ? s.node.a : null;
      if (parent !== null) {
        const b = this.superclass(parent, s.module);
        if (b === null || b.kind !== SK.Class) this.fail("class", "Cannot extend what is not declared as a class", s.module, parent.pos);
        if (c.isValue) this.fail("class", "Cannot extend this", s.module, parent.pos);
        const at = new Site(s.module, c.env, c);
        const args = s.node.b === null ? [] : this.argumentsFor(b, s.node.b, at);
        c.base = this.classOf(b, args).cls;
        const isOpen = !b.module.isLib || s.module.isLib || c.isForeign || b === this.firstError || this.hasMore(c.base!) || c.base!.extendsClass(this.classOf(this.lib("Error"), []).cls!);
        if (c.base!.isValue || c.base === this.staged || !isOpen || this.isOnlyType(s.module, parent.str)) this.fail(!isOpen && s.module.isUsual && this.guest === null ? "shut" : "class", "Cannot extend this", s.module, parent.pos);
        c.base!.subs.push(c);
      }
      if (c.isForeign) this.foreignMembers(c);
      for (const member of c.isForeign ? [] : s.node.list.slice()) {
        if (member.kind !== K.Member || (member.b !== null && member.b.has(F.Declare) && !member.has(F.Abstract))) continue;
        let name = memberName(member);
        if (name === "") this.fail("unsupported", "This kind of name is not supported", s.module, member.pos);
        if (member.has(F.Getter)) name = "get " + name;
        if (member.has(F.Setter)) name = "set " + name;
        if (member.has(F.Static)) name = "static " + name;
        if ((member.flags & (F.Getter | F.Setter | F.Method | F.Static)) !== 0) c.members.set(name, member);
        else if (s.module.isOrdinary) this.promise(c, name, member);
      }
      for (const p of s.module.isOrdinary ? (c.members.get("constructor")?.b!.list.slice() ?? []) : []) if (p.has(F.ParamProp)) this.promise(c, p.a!.str, p);
    }
    return t;
  }

  private readonly changed = new Set<string>();

  /** Nothing seems to change its instances. */
  private mayBeValue(s: Sym): boolean {
    const g = this.types.guesses, fields = s.module.isUsual && s.module.isOrdinary && this.guest === null ? fieldsOfSmall(s.node) : null;
    if (fields === null || fields.some(name => this.changed.has(name)) || g!.sharesAll || g!.metas.has(s.module.path + ":" + s.name)) return false;
    return !g!.solid.has(keyOfPlace(s.module.path, s.node.pos, 0)) && !this.isExtended(s.node);
  }

  /** Whether `t` has such a class in it, which is an ordinary one from now on */
  private thaw(t: Type): boolean {
    const inner = this.types.owned(t), c = inner.cls;
    if (inner.kind === TK.Union) return inner.members.filter(m => this.thaw(m)).length > 0;
    if (c?.isGuessed !== true) return false;
    const g = this.types.guesses!, key = keyOfPlace(c!.module!.path, c!.decl!.pos, 0);
    g.hasNewBearers ||= !g.solid.has(key);
    g.solid.add(key);
    return true;
  }

  /** There is an error in `fn`. */
  doubt(fn: Fn | null): void {
    if (fn?.isCtor === true && fn!.cls?.type != null) this.thaw(fn!.cls!.type!);
  }

  /** There is nothing else to try. */
  thawAll(): boolean {
    return this.classes.filter(c => c.type !== null && this.thaw(c.type)).length > 0;
  }

  /** The instance of the class that holds what is static. */
  staticsOf(s: Sym): ClassInfo {
    return this.classOf(
      s,
      s.node.targs.map(() => this.types.never),
    ).cls!;
  }

  private objectType(n: Node, name: string, module: Module, env: TypeEnv): Type {
    if (this.guest !== null && module.isUsual && n.list.some(m => m.has(F.Ctor))) return this.types.any;
    const key = "o" + this.idOf(n) + ":" + this.envKey(env);
    let t = this.shapes.get(key);
    if (t === undefined) {
      if (isCallable(n)) return this.resolve(n.list[0].c!, new Site(module, env, null));
      if (module.isUsual && n.list.some(m => m.has(F.IndexSig))) return this.indexed(n, new Site(module, env, null));
      if (module.isUsual && this.hasSomeNumbers(n.list.map(m => memberName(m)), n.list.map(m => m.has(F.Optional) && m.c !== null))) return this.recordOf(this.types.filter(this.types.union(n.list.map(m => this.resolve(m.c!, new Site(module, env, null)))), m => m.kind !== TK.Undef));
      const c = this.newClass(name);
      c.decl = n;
      c.module = module;
      c.env = env;
      this.collectMethods(c, n, module);
      if (module.isOrdinary && c.members.size > 0 && this.isOpen(c)) c.members.clear();
      c.isIface = c.members.size > 0;
      c.isValue = !c.isIface;
      t = this.typeFor(c, c.isIface ? TK.Iface : TK.Struct);
      this.shapes.set(key, t);
    }
    if (this.isVague(t)) return t.kind === TK.Struct && this.vagueObjects.add(t.cls!), t;
    return module.isOrdinary && t.kind === TK.Struct && this.mergesShapes() ? this.settledAs(t) : t;
  }

  /** While numbers are looked at, each object type has its own. */
  private mergesShapes(): boolean {
    return this.main?.isOrdinary === true && this.types.guesses!.stage !== Stage.Look;
  }

  private readonly byFields = new Map<string, Type>();
  private readonly settled = new Map<Type, Type>();
  /** Aliases and object types that are being resolved */
  private underWay = 0;

  private firstAlike(t: Type): Type {
    const c = t.cls!, key = c.fields.map(f => f.name.length + " " + f.name + (f.optional ? "?" : ":") + (f.readonly ? "r" : "") + f.type.id).join();
    if (!this.byFields.has(key)) this.byFields.set(key, t);
    const first = this.byFields.get(key)!;
    if (first.cls!.order.length === 0) first.cls!.order.push(...c.order);
    return first;
  }

  /** Object types with the same fields are one, so that what is made of them is one too. */
  private settledAs(t: Type): Type {
    const c = t.cls!;
    if (this.settled.has(t)) return this.settled.get(t)!;
    if (c.resolving || (this.underWay > 0 && this.leadsBack(c.decl!, c.module!, c.env, new Set<Node>()))) return this.settled.set(t, t), t;
    try {
      this.resolveClass(c);
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      this.settled.set(t, t);
    }
    if (!this.settled.has(t)) this.settled.set(t, this.firstAlike(t));
    return this.settled.get(t)!;
  }

  /** To what is under way */
  private leadsBack(n: Node, m: Module, env: TypeEnv, seen: Set<Node>): boolean {
    if (n.kind === K.TTypeof || n.kind === K.TThis) return true;
    const bound = n.kind === K.TRef ? env.get(n.str) : null, s = n.kind === K.TRef && bound === null ? this.typeSym(n, m) : null, named = s?.typeTwin ?? s;
    if (bound !== null) return bound.kind > TK.Class;
    if (named !== null && !named.module.isLib && !seen.has(named.node)) {
      seen.add(named.node);
      if (named.kind === SK.Class) {
        if (this.mayBeValue(named)) return true;
      } else if (named.kind !== SK.Enum) {
        const t = this.shapes.get("o" + this.idOf(named.node) + ":" + this.envKey(this.root));
        if ([...named.instances.values()].some(each => each.kind === TK.Shell || each.cls?.resolving === true) || t?.cls!.resolving === true || (named.kind === SK.Iface && named.node.targs.length > 0)) return true;
        if (this.leadsBack(named.node, named.module, this.root, seen)) return true;
      }
    }
    return [n.a, n.b, n.c, n.d, ...n.list, ...n.targs, ...n.list2].some(part => part !== null && this.leadsBack(part, m, env, seen));
  }

  /** An object type with an index signature */
  private indexed(n: Node, at: Site): Type {
    return this.objectOf(n.list.length === 1 ? this.resolve(n.list[0].c!, at) : this.types.union(n.list.map(m => this.resolve(m.c!, at))), at);
  }

  restOf(n: Node, at: Site): Type {
    if (at.module.isUsual && this.types.guesses!.literal.has(keyOfPlace(at.module.path, n.pos, 3))) return this.placed(this.types.array(this.types.any));
    if (at.module.isUsual && this.guest === null && n.kind === K.TArray && isRef(n.a, "never")) return this.types.array(this.types.any);
    const list = this.listFor(this.resolve(n, at));
    return at.module.isUsual && this.guest === null && n.kind === K.TRef && n.targs.length > 0 && this.inside(list).elem?.kind === TK.Never ? this.types.array(this.types.any) : list;
  }

  private collectMethods(c: ClassInfo, n: Node, module: Module): void {
    for (const parent of n.list2) {
      const s = this.lookup(module, parent.str);
      if (s !== null && s.kind === SK.Iface) this.collectMethods(c, s.node, s.module);
    }
    for (const member of n.list) {
      if (member.has(F.Method) && member.a?.kind === K.Str) this.fail("unsupported", "This kind of name is not supported", module, member.pos);
      if (member.has(F.Method)) c.members.set(memberName(member), member);
    }
  }

  private aliasOf(s: Sym, targs: Type[]): Type {
    const key = this.keyOf(targs);
    const known = s.instances.get(key);
    if (known !== undefined) {
      known.shellUsed = true;
      return s.module.isUsual && targs.length > 0 && known.kind === TK.Union ? this.flattened(known) : known;
    }
    if (!s.module.isLib && (this.left?.blurred ?? this.types.guesses?.vague)?.has("#" + s.name) === true) return this.types.any;
    const env = this.bindTypeParams(s.node, targs, s.module, s.env ?? this.root);
    const written = s.kind === SK.Iface ? s.node : s.node.a!, body = isCallable(written) && !(written.list[0].has(F.Ctor) && this.guest !== null) ? written.list[0].c! : written;
    if (body.kind === K.TObject && !body.list.some(m => m.has(F.IndexSig))) {
      const t = this.objectType(body, this.nameWith(s.name, targs), s.module, env);
      s.instances.set(key, t);
      return t;
    }
    const shell = this.types.make(TK.Shell);
    shell.alias = s.name;
    if (targs.length === 0 && s.env === null) this.namedBy.set(shell, s);
    const g = s.module.isOrdinary ? this.types.guesses : null, isKept = g?.endless.has(s.name) === true || g?.shared.has("#" + s.name) === true, isTakenForWord = g?.words.has(s.name) === true;
    if (body.kind === K.TFunc || (body.kind === K.TUnion && body.list.every(each => each.kind === K.TFunc)) || isKept || isTakenForWord) shell.copyState = 1;
    s.instances.set(key, shell);
    let t: Type;
    this.underWay++;
    try {
      t = body.kind === K.Interface ? this.indexed(body, new Site(s.module, env, null)) : this.resolve(body, new Site(s.module, env, null));
    } catch (e) {
      if (e instanceof Wanted || s.module.isUsual) s.instances.delete(key);
      throw e;
    } finally {
      this.underWay--;
    }
    if (isKept && this.hasOwner(t)) g!.shared.add(this.outline(t)), (t = this.placed(t));
    const shelled = g !== null && s.module.isUsual && this.guest === null && t.kind > TK.Any && t.alias === "" ? g.shelled : null;
    if (shell.shellUsed) shelled?.add(s.name);
    if (!shell.shellUsed && shelled?.has(s.name) !== true) {
      s.instances.set(key, t);
      return t;
    }
    if (t.kind === TK.Any && g !== null && s.module.isUsual && this.guest === null) g.vague.add("#" + s.name), (g.hasNewBearers = shell.shellSeenInto = true);
    const isWord = s.module.isUsual && this.guest === null && t.kind === TK.Union && t.members.every(m => m.kind <= TK.Class && !this.isJoinedIn(m, shell));
    if (shell.shellSeenInto && isWord && g !== null && !isTakenForWord) g.words.add(s.name), (g.hasNewBearers = true);
    if ((shell.shellJoined || isTakenForWord) && !isWord) shell.shellSeenInto = true;
    if (s.module.isUsual && g !== null && !isKept && this.hasOwner(t)) shell.shellSeenInto = true;
    if (shell.shellSeenInto && g !== null && !isKept && this.hasOwner(t)) g.endless.add(s.name), (g.hasNewBearers = true);
    let inner: Type | null = t;
    while (inner !== null && inner !== shell) inner = inner.elem;
    if (inner === shell || (shell.shellSeenInto && g !== null)) s.instances.delete(key);
    const isKnot = (shell.shellSeenInto || inner === shell) && g !== null && s.module.isUsual && this.guest === null && !g.hasNewBearers;
    if (isKnot && g!.knots.size === g!.knots.add(s.name).size) g!.vague.add("#" + s.name), (g!.hasNewBearers = true);
    if (shell.shellSeenInto || inner === shell) this.fail("type", "This type needs itself in a way that is not supported", s.module, s.node.pos);
    this.types.fillShell(shell, t);
    for (const f of shell.kind === TK.Union ? this.passing.early.slice() : []) f.type = this.flattened(f.type);
    return shell;
  }

  private readonly spelledWith = new Map<string, Gc<Type[]>>();

  /** The arguments with which the alias stands for `t` */
  argumentsBehind(s: Sym, t: Type): Type[] {
    const mark = (each: Type): string => [this.types.owned(each)].map(o => (o.kind === TK.Union ? o.members.map(m => m.id).join() : String(o.id)))[0];
    const key = [...s.instances].find(([, each]) => each.kind !== TK.Shell && each.kind !== TK.Any && mark(each) === mark(t))?.[0];
    return this.spelledWith.get(s.id + ":" + key)?.slice() ?? [];
  }

  private madeOf(t: Type): Type[] {
    const c = t.cls, inner = this.inside(t).cls;
    if (t.alias !== "" || (inner?.isTuple === false && inner!.module?.isLib !== true)) return [];
    return t.kind === TK.Union ? t.members.slice() : t.kind === TK.Fn ? [...t.params, t.ret!] : t.kind === TK.Ref ? [t.elem!] : c?.isPlaced === true || c?.isTuple === true ? c!.fields.map(f => f.type) : this.partsOf(t);
  }

  private isJoinedIn(t: Type, shell: Type): boolean {
    return t.members.includes(shell) || this.madeOf(t).some(part => this.isJoinedIn(part, shell));
  }

  /** An alias that was a member of a union before it was known may have turned out to be a union itself. */
  private flattened(t: Type): Type {
    const c = t.cls, ts = this.types;
    if (t.members.some(m => m.kind === TK.Union)) return ts.union(t.members.slice());
    const parts = this.madeOf(t), now = parts.map(part => this.flattened(part));
    if (now.every((part, i) => part === parts[i])) return t;
    if (t.kind === TK.Fn) return ts.fn(now.slice(0, -1), t.own.slice(), t.required, now[now.length - 1], t.hasRest);
    if (c?.isTuple === true) return this.shape(c!.fields.map(f => f.name), now, true, c!.fields.map(f => f.optional));
    return t.kind === TK.Union ? ts.union(now) : t.kind === TK.Ref ? ts.borrowed(now[0]) : c?.isPlaced === true ? this.placed(now[0], true) : t.kind === TK.Array ? ts.array(now[0]) : this.classOf(c!.sym!, now);
  }

  typeSym(n: Node, m: Module): Sym | null {
    if (n.raw !== "" && n.pos >= m.written && m.written >= 0) return this.modules.has(n.raw) && this.isPlain(this.modules.get(n.raw)!) ? (this.modules.get(n.raw)!.scope.get(n.str) ?? null) : null;
    const dot = n.str.indexOf(".");
    const named = m.isUsual && !m.isLib && this.guest === null ? m.scope.get(n.str) : undefined;
    if (named?.kind === SK.Import && (named!.from!.isLib || named!.from!.isLoose) && named!.imported !== "*" && named!.imported !== "default" && this.exportOf(named!.from!, named!.imported) === null) return null;
    if (dot < 0) return this.lookup(m, n.str);
    if (n.str.startsWith("Bun.") && m.isUsual && this.guest === null && !m.scope.has("Bun")) return this.modules.get(this.libDir + "/usual/node-bun-files.ts")?.exports.get(n.str.slice(4)) ?? null;
    const head = this.lookup(m, n.str.slice(0, dot));
    if (head === null || head.kind !== SK.Module) return head?.module.scope.get(head!.name + n.str.slice(dot)) ?? head;
    return this.exportOf(head.from!, n.str.slice(dot + 1));
  }

  /** Hints and imports of types name what another module of the library has. */
  private classOfStreams(name: string, targs: int): Sym | null {
    for (const file of [name === "Server" ? ["", "node-bun-serve", "node-http"][Math.min(targs, 2)] : "", "streams", "node-fs-streams", "node-zlib-streams", "node-readline", "node-child_process", "node-net-sockets", "node-http", "node-bun-serve", "node-bun-subprocess", "node-crypto-keys", "node-messages-typed", "node-perf_hooks-histogram", "node-perf_hooks-observer", "node-console-class", "sockets-of-servers"]) {
      const m = this.modules.get(this.libDir + "/usual/" + file + ".ts");
      if (m?.exports.has(name) === true) return this.exportOf(m!, name);
    }
    return null;
  }

  private reference(n: Node, at: Site): Type {
    const bound = at.env.get(n.str);
    if (bound !== null) return bound;
    if (n.str === "void" && this.types.guesses?.seesVoid === true && this.asksJs(at.module)) return this.types.any;
    const found = at.module.scope.get(n.str), own = found !== undefined && at.module.isUsual && found.typeTwin === null && (found.kind === SK.Global || found.kind === SK.Func) ? undefined : found;
    if (this.mixesOpen && !at.module.isLib && (at.module.scope.has(n.str.split(".")[0]) ? at.module.scope.get(n.str.split(".")[0])!.from?.isLoose === true : this.plain?.takesOver(n.str) === true)) return this.types.any;
    const maker = own === undefined && at.module.isUsual && n.str.endsWith("Constructor") ? this.makerFor(n.str.slice(0, -11)) : null;
    if (maker !== null) return this.familyOf(maker);
    if (own === undefined && at.module.isUsual && n.str.endsWith("Array") && this.typedArray(n.str) !== null && this.typedIn(at.module, n.str) === null) return this.classOf(this.usuallyVisible.get(n.str)!, []);
    if (own === undefined || at.module.isLib || (own.kind === SK.Import && own.from!.isLib)) {
      const t = n.targs.length === 0 ? this.primitive(n.str) : this.builtinGeneric(n, at);
      if (t !== null) return n.str === "number" || n.str === "int" ? this.declaredNumber(t, at.module, n) : t;
    }
    if (n.str === "%record") return this.shared(this.recordOf(this.types.any));
    if (at.module.isUsual && n.str.startsWith("NodeJS.")) return this.guest === null && ["Timeout", "Timer", "Immediate"].includes(n.str.slice(7)) ? this.classOf(this.lib(n.str === "NodeJS.Immediate" ? "$Immediate" : "$Timeout"), []) : this.types.any;
    const isOfIntl = at.module.isUsual && this.guest === null && n.str.startsWith("Intl.");
    let s = isOfIntl ? (this.prelude.get("$$" + n.str.slice(5)) ?? null) : this.typeSym(n, at.module);
    if (isOfIntl && s === null) return this.types.any;
    if (at.module.isUsual && !at.module.isLib && this.guest === null && !this.opensClasses) s ??= this.classOfStreams(n.str.slice(n.str.lastIndexOf(".") + 1), n.targs.length);
    if (!at.module.isLib && n.pos >= at.module.written && at.module.written >= 0 && s?.name.endsWith("Options") === true && s!.module.path.endsWith("/usual/streams.ts")) return this.types.any;
    if (!at.module.isLib && s?.name === "Writable" && s!.module.isLib) return this.types.union([s!, s!.module.scope.get("Duplex")!, this.modules.get(this.libDir + "/usual/node-http.ts")?.scope.get("OutgoingMessage") ?? s!].map(it => this.classOf(it, [])));
    if (at.module.isUsual && s?.module.isLib === true && (s!.name === "Function" || s!.name === "Object")) return this.types.any;
    if (this.guest?.isVague(s, at.module) === true) return this.types.any;
    if (s === null && at.module.isUsual && at.module.written >= 0 && this.guest === null) return this.types.any;
    if (s === null) this.fail("type", "Cannot find type '" + n.str + "'", at.module, n.pos);
    if (s.typeTwin !== null) s = s.typeTwin;
    if (s.kind === SK.Alias ? s.node.num === IS_ANYTHING : isScript(s.module.path)) return this.types.any;
    const given = this.withAllTags(s, this.argumentsFor(s, n, at)), erased = s.module.isOrdinary && this.guest === null && given.length > 0 ? (this.types.guesses?.erased ?? null) : null;
    if (erased !== null && this.unfolding.length > 4 && this.unfolding.filter(d => d === (s!.kind === SK.Alias ? s!.node.a : s!.node)).length > 4) {
      const before = erased.size;
      given.forEach((_, i) => void erased.add(keyOfPlace(s!.module.path, s!.node.pos, i)));
      this.types.guesses!.hasNewBearers ||= erased.size > before;
      this.fail("infer", "This type unfolds without end", at.module, n.pos);
    }
    const targs = given.map((t, i) => (erased !== null && erased.size > 0 && erased.has(keyOfPlace(s!.module.path, s!.node.pos, i)) ? this.types.any : t));
    switch (s.kind) {
      case SK.Class:
        if (s.name === "Cpu" && s.module.isLib) return this.cpu(s, targs[0], targs.at(1) ?? this.types.never);
        return this.isExtendedByJs(s) ? this.types.any : this.classOf(s, targs);
      case SK.Alias:
        if (erased !== null) this.spelledWith.set(s.id + ":" + this.keyOf(targs), targs.slice());
        return this.aliasOf(s, targs);
      case SK.Iface:
        if (s.module.isUsual && this.guest === null && s.node.list2.length === 1 && this.isError(this.resolve(s.node.list2[0], new Site(s.module, this.bindTypeParams(s.node, targs, s.module, this.root), null)))) return this.classOf(this.lib("Error"), []);
        if (isCallable(s.node) || (s.module.isUsual && s.node.list.some(m => m.has(F.IndexSig)))) return this.aliasOf(s, targs);
        return this.objectType(s.node, this.nameWith(s.name, targs), s.module, this.bindTypeParams(s.node, targs, s.module, this.root));
      case SK.Enum: {
        const dot = n.str.lastIndexOf(".");
        const member = dot < 0 ? null : this.enumMember(s, n.str.slice(dot + 1));
        if (member === null && s.module.isUsual && this.exact === 0 && this.types.guesses?.untrue.has("enum " + s.name) === true) return this.declaredNumber(this.types.f64, at.module, n);
        return member ?? this.enumOf(s).type!;
      }
      default:
        this.fail("type", "'" + n.str + "' is not a type", at.module, n.pos);
    }
  }

  private readonly shownNumbers = new Set<Node>();

  /** In a guest, what JavaScript can hold to its word: all but what is inside of functions, and the signatures of those that are not exported. */
  noteShown(m: Module): void {
    const visit = (n: Node | null, isBody: boolean): void => {
      if (n === null || isBody) return;
      if (n.kind === K.TRef) this.shownNumbers.add(n);
      visit(n.a, n.kind === K.Func);
      for (const part of [n.b, n.c, n.d]) visit(part, false);
      for (const part of [...n.list, ...n.targs, ...n.list2]) visit(part, false);
    };
    const exported = new Set<string>(m.ast.list.filter(s => s.kind === K.ExportNamed).flatMap(s => s.list.map(each => each.str)));
    for (const s of m.ast.list) visit(s, s.kind === K.FuncDecl && !exported.has(s.a!.str));
  }

  /** What has stood in the way of one owner in this round */
  readonly blamed: Type[] = [];

  blame(t: Type, isSure: boolean = true): void {
    if (isSure && this.guest === null && (!this.isUntyped || this.isMixed)) this.convicted.add(t);
    if (this.types.guesses !== null && !this.thaw(t)) this.blamed.push(t);
  }

  /** It has to be copied. What the library declares constant is, if its fields are. */
  /** The names of properties that the program tests */
  readonly doubted = new Set<string>();
  /** The names of the getters that ordinary modules declare, in literals too */
  readonly computed: Gc<Set<string>> = new Set<string>();
  /** The names of the functions that have `GIVES_NAN`, of all after a `(`, of those that return what they compute from parameters after a `+`, a parameter after a `=`, or a read after a `?`, and of fields that have `meant` after a `.` */
  readonly reckoning: Gc<Set<string>> = new Set<string>();
  /** Types with an `undefined` that the type checker does not see */
  readonly missed = new Set<Type>();

  vacate(c: ClassInfo, name: string, unseen: Type = this.types.undef): void {
    const g = this.types.guesses!, before = g.vacant.size, mark = keyOfNames(c.fields.map(f => f.name));
    if (unseen.has(TK.Undef)) g.vacant.add(mark + "." + name);
    if (unseen.has(TK.Null)) g.vacant.add(mark + "!" + name);
    g.hasNewBearers ||= g.vacant.size > before;
  }

  blameForCopy(t: Type): void {
    const c = t.kind === TK.Struct ? t.cls! : null;
    if (t.kind === TK.Union) for (const m of t.members) this.blameForCopy(m);
    else if (c !== null && c.sym === null && c.module?.isLib === true && c.fields.every(f => f.readonly)) for (const f of c.fields) this.blameForCopy(f.type);
    else if (!this.types.isCopy(t)) this.blame(t);
  }

  blameViewsIn(t: Type): void {
    if (t.isView()) return this.blame(t);
    const g = this.types.guesses;
    if (g?.keepsCursors === false && t.cls?.module?.isLib === true && t.cls!.isValue && this.declarer(t.cls!, "$next") !== null) g!.keepsCursors = g!.hasNewBearers = true;
    const parts = t.kind === TK.Struct ? t.cls!.fields.map(f => f.type) : t.elem !== null ? [t.elem] : t.members.slice();
    for (const part of parts) if (this.types.holdsView(part)) this.blameViewsIn(part);
  }

  /** It is only copied by a guess, and refers to what can refer to it. */
  mayLeadBack(t: Type): boolean {
    const refers = (part: Type): boolean => (part.kind === TK.Struct ? part.cls!.fields.some(f => refers(f.type)) : part.kind === TK.Union ? part.members.some(refers) : part.kind === TK.Any || (part.kind === TK.Class && part !== this.big));
    return t.kind === TK.Struct && (t.cls!.isGuessed || this.types.guesses?.frozen.has(this.outline(t)) === true) && refers(t);
  }

  /** Errors after the first of a function */
  readonly besides: Diag[] = [];
  /** What has been blamed for want of a type, perhaps */
  readonly suspected = new Set<Type>();

  /** What need not wait until more is known */
  shareWhatIsSure(isAll: boolean): void {
    const sure = this.blamed.filter(t => isAll || !this.suspected.has(t) || this.convicted.has(t));
    this.blamed.length = 0;
    this.blamed.push(...sure);
    this.freeze();
    for (const t of this.blamed) for (const each of this.outlinesIn(t)) this.types.guesses!.shared.add(each);
  }

  /** A copy is not as good. */
  mustBeOne(t: Type): void {
    for (const each of this.types.guesses === null ? [] : this.outlinesIn(t)) this.types.guesses!.solid.add(each);
  }

  /** Whether there is something new to try. What is left to be shared stays blamed. */
  freeze(): boolean {
    const g = this.types.guesses!, fresh = new Set<string>();
    const objects = (t: Type): Type[] => (t.kind === TK.Union ? t.members.flatMap(objects) : this.types.owned(t) !== t ? objects(this.types.owned(t)) : [t]);
    for (const t of this.guest === null ? this.blamed.flatMap(objects) : []) {
      const c = t.kind === TK.Struct ? t.cls! : null, outline = this.outline(t);
      if (c === null || c.sym !== null || c.isTuple || fresh.has(outline)) continue;
      if (g.frozen.delete(outline)) g.solid.add(outline);
      const fits = c.resolved && !this.types.isCopy(t) && c.fields.every(f => this.types.isCopy(f.type) && !isReserved(f.name)) && this.wordsIn(c, []) <= 12;
      if (fits && !g.solid.has(outline) && !g.shared.has(outline) && !g.bearers.has(outline)) fresh.add(outline), g.frozen.add(outline);
    }
    const left = this.blamed.filter(t => this.outlinesIn(t).some(each => !fresh.has(each)));
    this.blamed.length = 0;
    this.blamed.push(...left.filter(t => fresh.size === 0 || objects(t).every(part => part.kind !== TK.Struct)));
    if (fresh.size > 0) for (const t of this.blamed) for (const each of this.outlinesIn(t)) g.shared.add(each);
    return fresh.size > 0;
  }

  mayBeLent(parameter: Node, m: Module): boolean {
    return this.types.guesses?.notLent.has(keyOfPlace(m.path, parameter.pos, 0)) === false;
  }

  /** False if that is known. */
  refuseLoans(keys: string[]): boolean {
    const g = this.types.guesses!, before = g.notLent.size;
    for (const key of keys) g.notLent.add(key);
    return g.notLent.size > before;
  }

  /** JavaScript gets hold of what a `t` is or has. */
  share(t: Type, seen: Type[] = []): void {
    const g = this.types.guesses, owned = this.types.owned(t), inner = owned.kind === TK.Box ? owned.elem! : owned;
    if (g === null || this.guest!.isInBun || seen.includes(inner)) return;
    seen.push(inner);
    if (!this.hasOwner(inner)) return inner.members.forEach(m => this.share(m, seen));
    if (!g.sharesAll && !g.shared.has(this.outline(inner))) g.hasNewBearers = true;
    g.shared.add(this.outline(inner));
    const c = inner.cls, parts = c === null ? [inner.elem!] : c.sym !== null ? c.targs.slice() : c.fields.map(f => f.type);
    for (const part of parts) {
      const number = part.member(TK.Int)?.guess?.root() ?? null;
      if (number !== null && !number.isWritten && !number.isNumber) number.isNumber = g.isBehind = true;
      this.share(part, seen);
    }
  }

  /** The same in every round, and for all types that are alike. */
  private outline(t: Type): string {
    const all = (parts: Type[]): string => parts.map(part => this.outline(part)).join();
    if (t.alias !== "") return "#" + t.alias;
    if (t.isNumber()) return "n";
    if (t.kind === TK.Union) return t.members.map(m => this.outline(m)).sort().join("|");
    if (t.kind === TK.Typed || (t.kind === TK.Slice && t.name !== "")) return t.name;
    if (t.kind === TK.Array || t.kind === TK.Slice) return "[" + this.outline(t.elem!);
    if (t.elem !== null) return this.outline(t.elem);
    const c = t.cls;
    if (c === null || t.kind === TK.Str) return t.kind === TK.Fn ? "f" : "k" + t.kind;
    if (c.transparent) return this.outline(c.fields[0].type);
    if (c.sym !== null) return c.sym.name + "<" + all(c.targs) + ">";
    if (c.isTuple) return "(" + all(c.fields.map(f => f.type)) + ")";
    return "{" + (c.decl === null ? c.fields.map(f => f.name).filter(name => name !== ORDER && name !== MORE) : this.namesIn(c.decl!, c.module!)).sort().join();
  }

  /** An interface with methods that is not only for classes: it is an object type whose fields are functions. */
  private isOpen(c: ClassInfo): boolean {
    const names = this.namesIn(c.decl!, c.module!).sort(), bearers = this.types.guesses!.bearers;
    if ((names.length > c.members.size || !this.implemented.has(c.decl!)) && !bearers.has("{" + names.join())) bearers.set("{" + names.join(), []);
    return bearers.has("{" + names.join());
  }

  /** From the next round on, as a literal is written for it */
  opens(c: ClassInfo): boolean {
    const g = this.types.guesses!, name = c.module?.isOrdinary === true && c.decl !== null ? this.outline(c.type!) : "";
    if (name === "" || g.bearers.has(name)) return false;
    g.bearers.set(name, []);
    for (const each of c.implementers) this.noteBearer(name, each.type!);
    return (g.hasNewBearers = true);
  }

  /** Types that contain themselves */
  private namedBy = new Map<Type, Sym>();

  private recipeOf(t: Type, depth: int, takesClasses: boolean = false): Recipe | null {
    const c = t.cls, made = (how: Made, parts: Type[]): Recipe | null => {
      const all = parts.map(part => this.recipeOf(part, depth + 1, takesClasses));
      return all.includes(null) ? null : new Recipe(how, all.map(r => r!));
    };
    const named = this.namedBy.get(t) ?? (t.enm?.type === t ? [...this.modules.values()].map(m => m.scope.get(t.enm!.name)).find(s => s?.kind === SK.Enum && this.enumOf(s!).type === t) : undefined);
    if (named !== undefined && named.module.scope.get(named.name) !== undefined) {
      const alias = new Recipe(Made.Alias, []);
      [alias.path, alias.name] = [named.module.path, named.name];
      return alias;
    }
    if (depth > 12 || t.alias !== "" || t.open !== null || t.isRaw || t.enm !== null) return null;
    if (c?.isPlaced === true) return this.recipeOf(c!.fields[0].type, depth + 1);
    if (t.kind === TK.Array || t.kind === TK.Ref) return made(t.kind === TK.Ref ? Made.View : Made.List, [t.elem!]);
    if (t.kind === TK.Union) return made(Made.Either, t.members);
    if (c?.isMeta === true) {
      const s = c!.meta, meta = new Recipe(Made.Meta, []);
      if (s !== null) [meta.path, meta.name] = [s.module.path, s.name];
      return takesClasses && (s === null || s.module.scope.get(s.name) === s) ? meta : null;
    }
    if (t.kind === TK.Typed && t.room === 0 && this.typedArray(t.name) === t) {
      const typed = new Recipe(Made.Typed, []);
      typed.name = t.name;
      return typed;
    }
    const isPlain = t.kind <= TK.Any, isShape = !isPlain && c !== null && c.decl === null && t.kind === TK.Struct;
    let r: Recipe | null = null;
    if (isPlain) r = new Recipe(t.guess === null ? Made.Plain : Made.Guessed, []);
    else if (t.kind === TK.Fn && t.ret !== null) r = made(Made.Function, [t.ret!, ...t.params]);
    else if (isShape) r = made(Made.Shape, c!.fields.map(f => f.type));
    else if (c !== null && c.sym !== null && (c.module!.scope.get(c.sym!.name) === c.sym || c.sym === this.table)) r = made(Made.Named, c.targs);
    else if (c !== null && c.sym === null && c.decl !== null && c.env.parent?.parent == null) r = made(Made.Written, [...c.env.names.values()]);
    if (r === null) return null;
    r.kind = isPlain ? t.kind : isShape && c!.isTuple ? 1 : 0;
    r.guess = t.guess;
    r.lo = t.kind === TK.Fn ? t.required : r.made === Made.Written ? c!.decl!.pos : t.lo;
    r.hi = t.kind === TK.Int ? t.hi : t.lit || t.hasRest ? 1 : 0;
    r.path = isPlain || isShape ? "" : (c?.module?.path ?? "");
    r.name = isPlain ? t.str : r.made === Made.Named ? c!.sym!.name : isShape ? "" : (c?.name ?? "");
    r.names = t.kind === TK.Fn ? t.own.map(own => String(own)) : isShape ? c!.fields.map(f => f.name) : r.made === Made.Written ? [...c!.env.names.keys()] : [];
    return r;
  }

  noteWhatIsMet(): void {
    const g = this.types.guesses;
    if (g === null || !this.isUntyped || this.guest !== null) return;
    g.met = [];
    for (const c of new Set<ClassInfo>([...this.crossed, ...this.kindsOf(this.types.any).found])) {
      const r = c.isPresumed && this.isMixed ? null : this.recipeOf(c.type!, 0, true);
      if (r !== null) g.met.push(new Met(r, c.name, c.instantiated, this.crossed.has(c)));
    }
  }

  metAgain(met: Met): ClassInfo | null {
    const isThere = (r: Recipe): boolean => (r.path === "" || (r.made === Made.Written ? this.modules.has(r.path) : this.modules.get(r.path)?.scope.has(r.name) === true)) && r.parts.every(isThere);
    const c = isThere(met.recipe) ? this.placed(this.typeBy(met.recipe)).cls : null;
    if (c?.name !== met.name) return null;
    if (c!.decl !== null) this.resolveClass(c!);
    return c;
  }

  private readonly typesWritten = new Map<string, Node | null>();

  private writtenAt(n: Node | null, pos: number): Node | null {
    if (n === null || (n.pos === pos && (n.kind === K.Interface || n.kind === K.TObject))) return n;
    for (const part of [...n.list, ...n.targs, ...n.list2]) {
      const found = this.writtenAt(part, pos);
      if (found !== null) return found;
    }
    return this.writtenAt(n.a, pos) ?? this.writtenAt(n.b, pos) ?? this.writtenAt(n.c, pos) ?? this.writtenAt(n.d, pos);
  }

  private typeBy(r: Recipe): Type {
    this.recipesFollowed++;
    if (this.isEntangled()) this.fail("erased", "These types stand for each other in too many ways", this.main!, 0);
    const ts = this.types, parts = r.parts.map(part => this.placed(this.typeBy(part))), m = this.modules.get(r.path);
    switch (r.made) {
      case Made.Plain:
        if (r.kind === TK.Int) return ts.range(r.lo, r.hi);
        if (r.kind === TK.Bool || r.kind === TK.Str) return r.hi === 0 ? (r.kind === TK.Str ? ts.str : ts.bool) : r.kind === TK.Str ? ts.strLit(r.name) : r.lo === 1 ? ts.yes : ts.no;
        return [ts.never, ts.undef, ts.nul, ts.f64, ts.f32, ts.i64, ts.u64, ts.any].find(t => t.kind === r.kind)!;
      case Made.Guessed:
        return ts.guesses!.stage === Stage.Plain ? (r.kind === TK.Int ? ts.int : ts.f64) : ts.guessed(r.guess!.root());
      case Made.List:
        return ts.array(parts[0]);
      case Made.View:
        return ts.borrowed(parts[0]);
      case Made.Either:
        return ts.union(parts);
      case Made.Function:
        return ts.fn(parts.slice(1), r.names.map(own => own === "true"), r.lo | 0, parts[0], r.hi === 1);
      case Made.Named:
        return this.classOf(m!.scope.get(r.name)!, parts);
      case Made.Alias: {
        const s = m!.scope.get(r.name)!, named = s.typeTwin ?? s;
        return named.kind === SK.Enum ? this.enumOf(named).type! : this.aliasOf(named, []);
      }
      case Made.Typed:
        return this.typedArray(r.name)!;
      case Made.Meta:
        return this.metaOf(m?.scope.get(r.name) ?? null);
      case Made.Shape:
        return this.shape(r.names, parts, r.kind === 1);
      case Made.Written: {
        const env = r.names.length === 0 ? this.root : new TypeEnv(this.root);
        for (const [i, name] of r.names.entries()) env.names.set(name, parts[i]);
        const place = r.path + ":" + r.lo;
        if (!this.typesWritten.has(place)) this.typesWritten.set(place, [m!.ast, ...m!.expected.values()].map(n => this.writtenAt(n, r.lo)).find(n => n !== null) ?? null);
        const written = this.typesWritten.get(place) ?? null;
        return written === null ? ts.never : this.objectType(written, r.name, m!, env);
      }
    }
  }

  private recipesFollowed: int = 0;

  isEntangled(): boolean {
    return this.recipesFollowed > MOST_RECIPES && !this.opensClasses && this.guest === null && this.main?.isUsual === true;
  }

  /** TypeScript takes a `from` for one of the object types in `to`. */
  takeForMatch(from: Type, to: Type): boolean {
    const g = this.types.guesses, has = (t: Type, kind: TK): boolean => [t, ...t.members].some(m => this.inside(m).kind === kind);
    if (g === null || g.wrapsMatches || !this.words.has("match") || ![to, ...to.members].some(t => t.cls?.sym?.name === "RegExpMatchArray") || !(has(from, TK.Any) || has(from, TK.Array))) return false;
    return (g.wrapsMatches = g.hasNewBearers = true);
  }

  bear(from: Type, to: Type): void {
    const g = this.types.guesses, inside = (t: Type): Type => (t.cls?.isPlaced === true ? t.cls!.fields[0].type : this.types.owned(t));
    if (g === null || (this.isUntyped && !this.isMixed) || [from, to].filter(t => this.thaw(t)).length > 0) return;
    if (this.isMixed && (to.kind === TK.Any || from.kind === TK.Any) && this.opensUp(to.kind === TK.Any ? from : to)) return;
    const isOpen = (t: Type): boolean => [t, ...t.members].map(inside).some(m => (this.isRecordClass(m.cls) ? m.cls!.targs : m.kind === TK.Array ? [m.elem!] : []).some(part => part.kind === TK.Any));
    if (this.isMixed && (isOpen(from) || isOpen(to))) return void [from, to].map(t => this.opensUp(t));
    if (to.kind === TK.Any || from.kind === TK.Any) return this.suspected.add(to.kind === TK.Any ? from : to), this.mustBeOne(to.kind === TK.Any ? from : to), this.blame(to.kind === TK.Any ? from : to, false);
    if (from.cls?.isMeta === true && [to, ...to.members].some(t => t.cls?.isMeta === true) && !g.mixesClasses) return void (g.mixesClasses = g.hasNewBearers = true);
    const wide = this.types.owned(to), faces = (wide.kind === TK.Union ? wide.members.slice() : [wide]).map(inside).filter(t => (t.cls?.sym === null || (t.kind === TK.Class && t.cls!.targs.length === 0)) && t.cls!.module?.isOrdinary === true && t.cls!.decl !== null);
    for (const each of from.kind === TK.Union ? from.members.slice() : [from]) {
      const given = inside(each), c = given.cls;
      let top = given.kind === TK.Class ? c : null;
      while (top?.base != null) top = top!.base;
      const table = top === null ? undefined : (wide.kind === TK.Union ? wide.members.slice() : [wide]).map(inside).find(t => t.kind === TK.Struct && this.isOrStandsFor(top!, t.cls!.sym));
      if (table !== undefined && !this.types.isSubtype(each, to)) this.noteBearer(this.outline(table), given);
      if (table !== undefined) continue;
      const records = (wide.kind === TK.Union ? wide.members.slice() : [wide]).map(inside).filter(t => t.cls?.sym?.name === "$Record"), record = records.find(t => t.cls!.targs[0].kind !== TK.Any) ?? records.at(0);
      if (record !== undefined && given.kind === TK.Struct && c!.sym === null && !c!.isTuple && !faces.some(t => this.outline(t) === this.outline(given)) && !this.types.isSubtype(each, to)) this.noteBearer(this.outline(record), given);
      if (record !== undefined && c?.sym === record.cls!.sym && c!.targs[0].kind === TK.Any && this.guest === null && !this.types.isSubtype(each, to)) this.noteBearer(this.outline(record), given);
      const isList = given.kind === TK.Array || given.kind === TK.Typed, like = isList && !this.types.isSubtype(each, to) ? faces.find(t => t.kind === TK.Struct && t.cls!.decl!.list.every(m => m.has(F.Optional) || OF_LISTS.includes(memberName(m)))) : undefined;
      if (like !== undefined && !wide.members.some(m => inside(m).kind === given.kind)) this.noteBearer(this.outline(like), given);
      const keyed = c?.sym?.name === "$Record" && record === undefined && this.guest === null ? faces.find(t => t.kind === TK.Struct && !t.cls!.isTuple && !this.isFunctionLike(t.cls)) : undefined;
      if (keyed !== undefined) this.noteBearer(this.outline(keyed), given);
      if (keyed !== undefined) continue;
      const tree = this.isRecordClass(c) || given.kind === TK.Array || given.kind === TK.Struct ? this.treeIn(wide) : "";
      if (tree !== "" && !this.types.isSubtype(each, to) && this.treeIn(this.types.union(this.partsOf(given))) !== tree && g.vague.size < g.vague.add("#" + tree).size) g.hasNewBearers = true;
      const isMethod = (m: Node): boolean => ["toString", "valueOf", "toLocaleString"].includes(memberName(m));
      if ((given.kind === TK.Str || given.kind === TK.Bool || given.isNumber()) && this.guest === null) for (const t of faces) if (t.kind === TK.Struct && t.cls!.decl!.list.every(isMethod) && this.makeVague(t, false)) g.hasNewBearers = true;
      if (c === null || given.kind === TK.Str || c.isTuple || c.isClosure || this.types.isSubtype(each, to)) continue;
      const has = (m: Node): boolean => m.has(F.Optional | F.Static | F.Ctor) || c.field(memberName(m)) !== null || c.field("get " + memberName(m)) !== null || this.declarer(c, memberName(m)) !== null || this.declarer(c, "get " + memberName(m)) !== null;
      const differs = (f: Field): boolean => f.type.isSingleton() && c.field(f.name)?.type.isSingleton() === true && c.field(f.name)!.type !== f.type;
      const mayHave = (m: Node): boolean => has(m) || (c.field(MORE) !== null && g.added.has(memberName(m)));
      const fitting = faces.filter(t => t !== given && !t.cls!.extendsClass(c) && t.cls!.decl!.list.every(mayHave) && !t.cls!.fields.some(differs)), face = fitting.find(t => this.canMeet(t, given)) ?? fitting.at(0);
      if (face === undefined) continue;
      const isLiteral = c.decl === null && given.kind === TK.Struct && face.kind === TK.Struct && c.fields.every(f => f.name === MORE || face.cls!.field(f.name) !== null);
      const holding = fitting.filter(t => t.kind === TK.Struct && c.fields.every(f => f.name === MORE || t.cls!.field(f.name) !== null)), isTagged = holding.length > 1 && holding.every(t => t.cls!.fields.some(f => f.type.isSingleton()));
      const meant = c.decl !== null || given.kind !== TK.Struct || g.meant.has(this.nameOfLiteral(c)) || !face.cls!.decl!.list.every(has) ? null : isTagged ? this.recipeOf(this.types.union(holding), 0) : isLiteral ? this.recipeOf(face, 0) : null;
      if (meant !== null) {
        g.meant.set(this.nameOfLiteral(c), meant);
        g.hasNewBearers = true;
        continue;
      }
      const outline = this.outline(face), isNew = !g.bearers.has(outline);
      if (isNew) g.bearers.set(outline, []);
      if (!this.canMeet(face, given) && g.mixed.size < g.mixed.add(outline).size) g.hasNewBearers = true;
      const known = g.bearers.get(outline)!, isOwn = isNew && given.kind === TK.Struct && this.outline(given) === outline;
      for (const t of [...face.cls!.implementers.map(i => i.type!), ...(isOwn ? [] : [given])]) {
        const r = this.recipeOf(t, 0);
        if (r === null || known.some(other => other.text() === r.text())) continue;
        known.push(r);
        g.hasNewBearers = true;
      }
      g.hasNewBearers ||= isNew;
      if (given.kind === TK.Struct) g.shared.add(this.outline(given));
    }
  }

  /** The name of the type, if it is made like that of what `JSON.parse` returns */
  private treeIn(t: Type): string {
    const holders = t.members.map(m => (m.kind === TK.Box ? m.elem! : this.inside(m))), names = holders.map(m => this.partsOf(m).at(0)?.alias ?? "");
    const list = holders.findIndex(m => m.kind === TK.Array), record = holders.findIndex(m => this.isRecordClass(m.cls));
    return this.guest === null && list >= 0 && record >= 0 && names[list] === names[record] ? names[list] : "";
  }

  private partsOf(t: Type): Type[] {
    return t.kind === TK.Array ? [t.elem!] : t.cls?.sym != null ? t.cls!.targs.slice() : [];
  }

  private nameOfHolder(t: Type): string {
    const texts = (part: Type): string => (part.alias !== "" ? "" : part.kind === TK.Fn ? "(" + part.params.map(p => this.outline(p) + texts(p)).join() + ")" : part.kind === TK.Str ? part.str : [...part.members.map(texts).sort(), ...this.partsOf(this.inside(part)).map(texts)].join());
    return this.partsOf(t).length === 0 ? "" : this.outline(t) + texts(t);
  }

  /** TypeScript takes a holder of one type for a holder of a wider one. */
  widenFor(given: Type, wanted: Type): void {
    const key = given.id + ":" + wanted.id, isFirst = this.widenedNow.size === 0;
    if (this.widenedNow.has(key)) return;
    this.widenedNow.add(key);
    try {
      this.widenParts(given, wanted);
    } finally {
      if (isFirst) this.widenedNow.clear();
    }
  }

  private readonly widenedNow: Gc<Set<string>> = new Set<string>();

  private widenParts(given: Type, wanted: Type): void {
    const g = this.types.guesses, from = this.inside(given), parts = this.partsOf(from);
    if (g === null || this.erase(given, wanted)) return;
    if (from.kind === TK.Union) for (const m of from.members) if (m.kind === TK.Array || m.kind === TK.Ref || (m.cls?.isPlaced === true && (this.inside(m).kind === TK.Array || this.isRecordClass(this.inside(m).cls))) || this.isKeyed(this.inside(m))) this.widenFor(m, wanted);
    const pair = this.usual !== null && from.cls?.isTuple === true && !g.isTimid ? [wanted, ...wanted.members].map(t => this.inside(t)).find(t => t.cls?.isTuple === true && t.cls!.fields.length === from.cls!.fields.length) : undefined;
    for (const [i, f] of (pair?.cls!.fields.slice() ?? []).entries()) if (this.missed.has(from.cls!.fields[i].type) && !f.type.has(TK.Undef) && this.types.union2(f.type, this.types.undef) === from.cls!.fields[i].type) this.makeRoom(pair!, i, this.types.undef);
    const isOfLibrary = this.usual !== null && from.kind === TK.Class && from.cls!.module?.isLib === true;
    const isKeyed = this.isKeyed(from);
    if (parts.length === 0 || (isOfLibrary && !isKeyed && !parts.some(part => this.missed.has(part)))) return;
    for (const each of wanted.kind === TK.Union ? wanted.members.slice() : [wanted]) {
      const to = this.inside(each), others = this.partsOf(to), name = this.nameOfHolder(from);
      if (to.kind !== from.kind || to.cls?.sym !== from.cls?.sym || g.wider.has(name) || others.length !== parts.length) continue;
      if (from.kind === TK.Array && parts[0].kind === TK.Fn && others[0].kind === TK.Fn && name !== this.nameOfHolder(to)) {
        const both = this.types.array(this.oneFunction([parts[0], others[0]])), recipe = this.recipeOf(both, 0);
        for (const t of [from, to]) if (recipe !== null && this.nameOfHolder(t) !== this.nameOfHolder(both)) g.wider.set(this.nameOfHolder(t), recipe), (g.hasNewBearers = true);
        continue;
      }
      if (this.usual !== null && from.kind === TK.Array && parts[0].kind === TK.Any && others[0].kind === TK.Union) {
        const found: Guess[] = [];
        if (this.guest === null && this.withOpenNumbers(to, found) !== to) this.openNumbers(found);
        else if (!g.wider.has(this.nameOfHolder(to))) g.wider.set(this.nameOfHolder(to), this.recipeOf(from, 0)!), (g.hasNewBearers = true);
        continue;
      }
      const isMissed = (part: Type, i: int): boolean => part !== others[i] && this.missed.has(part) && !others[i].has(TK.Undef) && !others[i].isNumber() && this.types.union2(others[i], this.types.undef) === part;
      if (parts.some(isMissed) && parts.every((part, i) => part === others[i] || isMissed(part, i)) && !g.wider.has(this.nameOfHolder(to)) && this.recipeOf(from, 0) !== null) {
        g.wider.set(this.nameOfHolder(to), this.recipeOf(from, 0)!);
        g.roomy.add(this.outline(from));
        g.hasNewBearers = true;
        continue;
      }
      if (isKeyed && (isOfLibrary || parts.some((part, i) => !this.types.isSubtype(part, others[i])))) this.widenBoth(from, to);
      if (isOfLibrary) continue;
      if (this.usual !== null && from.kind === TK.Array && this.types.isSubtype(others[0], parts[0]) && name !== this.nameOfHolder(to)) this.narrowed.push([from, to]);
      const fit = parts.map((part, i) => this.types.isSubtype(part, others[i])), fits = !fit.includes(false) && name !== this.nameOfHolder(to), r = fits ? this.recipeOf(to, 0) : null;
      const isPointer = (t: Type): boolean => (t.kind === TK.Union ? t.members.slice() : [t]).every(m => m.kind === TK.Class || m.kind === TK.Iface || m.isUnit()), isText = (t: Type): boolean => [t, ...t.members].every(m => m.kind === TK.Str || m.kind === TK.Union);
      if (r !== null && parts.every((part, i) => part === others[i] || (isPointer(part) && isPointer(others[i])) || (isText(part) && isText(others[i])))) g.wider.set(name, r), (g.hasNewBearers = true);
      else if (fits) this.noteBearer(this.outline(to), from);
      for (const [i, part] of parts.entries()) if (!fit[i]) this.widenFor(part, others[i]), this.bear(part, others[i]);
    }
  }

  private isKeyed(t: Type): boolean {
    return this.usual !== null && this.guest === null && !this.isUntyped && t.cls?.module?.isLib === true && ["Set", "Map", "WeakSet", "WeakMap"].includes(t.cls!.sym?.name ?? "");
  }

  private widenBoth(from: Type, to: Type): void {
    const ts = this.types, g = ts.guesses!, others = this.partsOf(to), widest = (a: Type, b: Type): Type => (a.kind === TK.Any || b.kind === TK.Any ? ts.any : ts.isSubtype(a, b) ? b : ts.isSubtype(b, a) ? a : ts.never);
    const wide = this.partsOf(from).map((part, i) => widest(part, others[i])), both = wide.some(t => t.kind === TK.Never) ? null : this.classOf(from.cls!.sym!, wide), r = both === null ? null : this.recipeOf(both, 0);
    if (r !== null && wide.some((t, i) => t.kind === TK.Any && this.partsOf(from)[i] !== others[i])) return this.noteBearer(this.outline(to), from);
    for (const t of r === null ? [] : [from, to]) if (this.nameOfHolder(t) !== this.nameOfHolder(both!) && !g.wider.has(this.nameOfHolder(t))) g.wider.set(this.nameOfHolder(t), r!), (g.hasNewBearers = true);
  }

  /** Arrays that are taken for ones with narrower elements */
  private readonly narrowed: [Type, Type][] = [];

  /** Whether there is something new to try */
  widenNarrowed(): boolean {
    const g = this.types.guesses!, before = g.wider.size;
    for (const [from, to] of this.narrowed) {
      const r = this.recipeOf(from, 0);
      if (r !== null && !g.wider.has(this.nameOfHolder(to)) && (g.wider.get(this.nameOfHolder(from)) ?? r).text() === r.text()) g.wider.set(this.nameOfHolder(to), r);
    }
    return g.wider.size > before;
  }

  private withAllTags(s: Sym, targs: Type[]): Type[] {
    const decl = s.kind === SK.Iface ? s.node : s.kind === SK.Alias ? s.node.a : null, g = this.types.guesses;
    if (decl === null || !s.module.isUsual || g!.erased.size === 0) return targs.slice();
    const isOwnBound = (bound: Node): boolean => mentions(bound, [s.name, ...s.node.targs.map(each => each.str)]);
    const widest = (bound: Node): Type => (isOwnBound(bound) ? this.types.any : this.resolve(bound, new Site(s.module, this.root, null)));
    return targs.map((t, i) => (g!.erased.has(keyOfPlace(s.module.path, decl.pos, i)) && s.node.targs[i].a !== null ? widest(s.node.targs[i].a!) : t));
  }

  /** Two instances of an object type differ in tags. */
  private eraseTags(given: Type, wanted: Type): void {
    const isTag = (t: Type): boolean => (t.kind === TK.Union ? t.members.every(isTag) : t.kind === TK.Str && t.lit), all = (t: Type): Type[] => (t.kind === TK.Union ? t.members.slice() : [t]).map(m => this.inside(m));
    for (const to of all(wanted)) {
      const c = to.kind === TK.Struct ? to.cls! : null;
      if (c === null || c.sym !== null || c.decl === null || !c.module!.isUsual || c.env.parent !== this.root) continue;
      for (const from of all(given).filter(each => each.cls?.decl === c.decl && each !== to)) {
        const a = [...from.cls!.env.names.values()], b = [...c.env.names.values()];
        if (a.every((t, i) => t === b[i] || (isTag(t) && isTag(b[i])))) a.forEach((t, i) => void (t === b[i] ? null : this.types.guesses!.erased.add(keyOfPlace(c.module!.path, c.decl!.pos, i))));
      }
    }
  }

  /** Whether that is what it takes */
  private erase(given: Type, wanted: Type): boolean {
    const g = this.types.guesses!, before = g.erased.size;
    this.eraseTags(given, wanted);
    for (const to of [wanted, ...wanted.members]) {
      const s = to.kind === TK.Class ? to.cls!.sym : null;
      if (s === null || !s.module.isOrdinary || to.cls!.targs.length === 0) continue;
      for (const from of [given, ...given.members]) {
        let c = from.kind !== TK.Class || this.types.isSubtype(from, wanted) ? null : from.cls;
        while (c !== null && c.sym !== s) c = c.base;
        for (const [i, a] of (c?.targs.slice() ?? []).entries()) {
          if (i >= Math.min(s.node.targs.length, to.cls!.targs.length)) break;
          const b = to.cls!.targs[i], isVague = [a, b].some(t => t.kind === TK.Never) || c !== from.cls;
          const isOdd = [a, b].some(t => t.kind === TK.Any) || (!this.types.isSubtype(a, b) && (this.types.isSubtype(b, a) || this.outline(a) !== this.outline(b)));
          if (a !== b && (isVague || isPhantom(s.node, s.node.targs[i].str) || (isOdd && standsAlone(s.node, s.node.targs[i].str)))) g.erased.add(keyOfPlace(s.module.path, s.node.pos, i));
        }
      }
    }
    return g.erased.size > before && (g.hasNewBearers = true);
  }

  reassign(c: ClassInfo, name: string): void {
    let root = c;
    for (let at = c.base; at !== null; at = at.base) if (at.members.has(name) && at.module!.isOrdinary) root = at;
    const g = this.types.guesses!, before = g.reassigned.size;
    g.reassigned.add(keyOfPlace(root.module!.path, root.decl!.pos, 0) + name);
    g.hasNewBearers ||= g.reassigned.size > before;
  }

  asksJs(m: Module): boolean {
    return this.guest !== null && m.isUsual;
  }

  private get takesConstructors(): boolean {
    return this.guest === null || this.takesUsual;
  }

  isCut(type: Type, isCounted: boolean = false): boolean {
    const all = isCounted ? this.counted : this.cut;
    const isBelow = (t: Type): boolean => [...all].some(other => this.types.isSubtype(other, t));
    for (let before = -1; before < all.size; ) {
      before = all.size;
      for (const [from, to] of this.standing) if (isBelow(from)) all.add(to);
    }
    return isBelow(type);
  }

  comparesStandIns(): boolean {
    return [...this.adapted].some(t => t.kind === TK.Fn && (this.compared.has(t) || this.guest?.border.isGiven(t) === true));
  }

  keepStandIns(): void {
    const g = this.types.guesses!;
    g.hasNewBearers ||= !g.keepsStandIns;
    g.keepsStandIns = true;
  }

  isTold(f: Type): boolean {
    return this.mustBeTold(f) || this.types.guesses?.offered.has(f.params.length + "," + f.hasRest) === true;
  }

  mustBeTold(f: Type): boolean {
    return this.types.guesses?.receivers.has(f.params.length + "," + f.hasRest) === true;
  }

  private readonly halves = new Map<string, int>();

  /** 1: a function of JavaScript is taken for an `f`. 2: one is called on what could be passed. */
  mayOffer(f: Type, half: int): void {
    const g = this.types.guesses, key = f.params.length + "," + f.hasRest, both = (this.halves.get(key) ?? 0) | half;
    this.halves.set(key, both);
    if (g === null || both !== 3 || this.isTold(f)) return;
    g.offered.add(key);
    g.hasNewReceivers = true;
  }

  tell(f: Type): void {
    if (this.mustBeTold(f)) return;
    this.types.guesses!.receivers.add(f.params.length + "," + f.hasRest);
    this.types.guesses!.hasNewReceivers = true;
  }

  /** What has a `never` in it cannot be made. */
  eraseNever(c: ClassInfo): void {
    const g = this.types.guesses!, before = g.erased.size;
    this.resolveClass(c);
    if (c.fields.some(f => f.type.kind === TK.Never)) for (const [i, t] of c.targs.entries()) if (t.kind === TK.Never) g.erased.add(keyOfPlace(c.module!.path, c.decl!.pos, i));
    g.hasNewBearers ||= g.erased.size > before;
  }

  private readonly iterables = new Set<Type>();

  /** The array that stands for an `Iterable` among these */
  iterableIn(t: Type): Type | null {
    return this.iterables.size === 0 ? null : ([t, ...t.members].map(m => this.inside(m)).find(m => this.iterables.has(m)) ?? null);
  }

  passForIterable(t: Type, list: Type): void {
    this.noteBearer("iterable " + this.outline(list), t);
  }

  private noteBearer(name: string, t: Type): void {
    const g = this.types.guesses!, r = this.recipeOf(t, 0);
    if (!g.bearers.has(name)) g.bearers.set(name, []);
    if (r === null || g.bearers.get(name)!.some(other => other.text() === r.text())) return;
    g.bearers.get(name)!.push(r);
    g.shared.add(this.outline(t));
    g.hasNewBearers = true;
  }

  isBorneByRecord(t: Type): boolean {
    return this.types.guesses?.bearers.get(this.outline(this.inside(t)))?.some(r => this.typeBy(r).cls?.sym?.name === "$Record") === true;
  }

  /** Of a field of a class or a variable of a module */
  keyOfLapse(place: Place): string {
    const f = place.projs.at(-1)?.field ?? null, m = f === null ? place.base.home : f.owner.module;
    if (m === null || !m.isUsual || m.isLib) return "";
    if (f !== null) return f.decl === null || f.owner.sym === null ? "" : keyOfPlace(m.path, f.decl.pos, 1);
    const s = place.isVar() && place.base.kind === VK.Global ? m.scope.get(place.base.name) : undefined;
    return s === undefined || s.pattern !== null || s.global !== place.base ? "" : keyOfPlace(m.path, s.node.pos, 1);
  }

  lapse(key: string, unseen: Type): void {
    const g = this.types.guesses!, before = g.lapses.get(key) ?? 0, now = before | (unseen.has(TK.Undef) ? 1 : 0) | (unseen.has(TK.Null) ? 2 : 0);
    if (key !== "" && now !== before) g.lapses.set(key, now), (g.hasNewBearers = true);
  }

  /** What the declaration at `pos` leaves out */
  lapsesAt(m: Module, pos: i32, what: int, declared: Type): Type {
    const found = m.isUsual ? (this.types.guesses!.lapses.get(keyOfPlace(m.path, pos, what)) ?? 0) : 0;
    return found === 0 ? this.types.never : this.types.filter(this.types.union2(this.types.undef, this.types.nul), each => (found & (each.kind === TK.Undef ? 1 : 2)) !== 0 && !declared.has(each.kind));
  }

  /** False if it cannot have any */
  makeRoom(holder: Type, i: int, unseen: Type): boolean {
    const g = this.types.guesses!, t = this.inside(holder), before = g.vacant.size + g.wider.size;
    if (t.cls?.isTuple === true && unseen.has(TK.Undef)) g.vacant.add(markOfTuple(t.cls!.fields.map(f => f.type)) + i);
    if (t.cls?.isTuple === true && unseen.has(TK.Null) && this.words.has("parse")) g.vacant.add(markOfTuple(t.cls!.fields.map(f => f.type)) + "!" + i);
    const parts = this.partsOf(t).map((part, k) => (k === i ? this.types.union2(part, unseen) : part));
    const wide = parts.length === 0 || g.wider.has(this.nameOfHolder(t)) ? null : t.kind === TK.Array ? this.types.array(parts[0]) : this.classOf(t.cls!.sym!, parts), r = wide === null ? null : this.recipeOf(wide, 0);
    if (r !== null) g.wider.set(this.nameOfHolder(t), r), g.roomy.add(this.outline(wide!));
    if (g.vacant.size + g.wider.size === before) return false;
    return (g.hasNewBearers = g.isBold = true);
  }

  private readonly fills = new Map<Node, [string, Type]>();

  /** For TypeScript `new Array(n).fill(x)` holds anything. */
  itemOfFilled(first: Type, m: Module, made: Node): Type {
    const key = keyOfPlace(m.path, made.pos, 0);
    if (first.isNullish() || this.types.guesses!.mixedLists.has(key)) return this.types.any;
    this.fills.set(made, [key, first]);
    return first;
  }

  private readonly misplaced = new Set<Type>();

  /** A `from` may be on its way into such an array: one that the statement names, or else any of them */
  fillWith(from: Type, to: Type, m: Module, pos: i32): void {
    const there = this.types.nonNullish(from), isOther = there.kind === TK.Never ? !this.types.isSubtype(from, to) : !(there.isNumber() && to.isNumber()) && !this.types.isSubtype(there, to);
    if (!isOther) return;
    this.misplaced.add(this.types.widen(to));
    if (m.isLib || this.fills.size === 0) return;
    let around = m.ast;
    for (let inner: Node | undefined = around; inner !== undefined; inner = partsOf(inner).find(part => part.pos <= pos && pos < part.end)) if (inner.kind >= K.Var && inner.kind <= K.Expr) around = inner;
    const names = (n: Node, name: string): boolean => ((n.kind === K.Ident || n.kind === K.Dot) && n.str === name) || partsOf(n).some(part => names(part, name));
    const holds = (n: Node, f: string): boolean => (n.kind === K.Decl && n.b?.kind === K.Call && n.b!.a!.str === f && names(around, n.a!.str)) || partsOf(n).some(part => holds(part, f));
    this.mixLists((made, item) => item === this.types.widen(to) && made.raw !== "" && (names(around, made.raw) || holds(m.ast, made.raw)));
  }

  private mixLists(isMeant: (made: Node, item: Type) => boolean): boolean {
    const g = this.types.guesses!, before = g.mixedLists.size;
    for (const [made, [key, item]] of this.fills) if (isMeant(made, this.types.widen(item))) g.mixedLists.add(key);
    g.hasNewBearers ||= g.mixedLists.size > before;
    return g.mixedLists.size > before;
  }

  mixListsOf(item: Type): void {
    this.mixLists((_, each) => each === this.types.widen(item));
  }

  mixAllLists(): boolean {
    return this.mixLists((_, item) => this.misplaced.has(item));
  }

  isRoomy(holder: Type): boolean {
    const all = this.types.guesses?.roomy;
    return all !== undefined && all.size > 0 && (holder.kind === TK.Array || holder.cls?.module?.isLib === true) && all.has(this.outline(holder));
  }

  /** Functions of which the result ends up in `any` */
  readonly givingAny = new Set<Node>();

  private readonly castTo = new Set<string>();
  private readonly distrusted = new Set<string>();
  /** Where literals are keys or patterns */
  private exact: int = 0;

  /** Some text is cast to these literals. */
  noteCast(to: Type, isUntrue: boolean): void {
    this.castTo.add(textsIn(to));
    if (isUntrue || (this.isMixed && this.guest === null) || this.distrusted.has(textsIn(to))) this.takeAnyText(to);
  }

  /** Likewise a number */
  noteCastOfNumber(to: Type): void {
    const g = this.types.guesses!;
    if (rangeIn(to) !== "" && !g.isTimid && this.guest === null && g.untrue.size < g.untrue.add(rangeIn(to)).size) g.hasNewBearers = g.isBold = true;
  }

  /** Likewise a boolean, to the union that `n` names */
  noteCastOfBoolean(n: Node, m: Module): void {
    const g = this.types.guesses!, s = n.kind === K.TRef ? this.typeSym(n, m) : null;
    if (s?.kind === SK.Alias && s!.node.a!.kind === K.TUnion && !g.isTimid && this.guest === null && g.untrue.size < g.untrue.add(keyOfPlace(s!.module.path, s!.node.a!.pos, -1)).size) g.hasNewBearers = g.isBold = true;
  }

  opensEnum(t: Type): boolean {
    const before = this.types.guesses!.untrue.size;
    this.takeAnyText(t);
    return this.types.guesses!.untrue.size > before;
  }

  /** The program is prepared for another text than these literals. */
  distrust(t: Type): void {
    this.distrusted.add(textsIn(t));
    if (this.castTo.has(textsIn(t))) this.takeAnyText(t);
  }

  /** Where texts and literals meet for good, all are texts. */
  widenTexts(d: Diag): void {
    const items = (t: Type, depth: int): Type[] => [t, ...(depth > 2 ? [] : [t, ...t.members].map(m => this.inside(m)).flatMap(m => (m.kind === TK.Array ? items(m.elem!, depth + 1) : [])))];
    const all = this.culpritsOf(d).flatMap(t => items(t, 0));
    if (all.some(t => t === this.types.str || t.members.includes(this.types.str))) for (const t of all) if (!t.members.includes(this.types.str)) this.takeAnyText(t);
  }

  private takeAnyText(t: Type): void {
    const g = this.types.guesses!;
    if (textsIn(t) !== "" && !g.isTimid && this.guest === null && g.untrue.size < g.untrue.add(textsIn(t)).size) g.hasNewBearers = g.isBold = true;
  }

  private resolveExactly(n: Node, at: Site): Type {
    const s = n.kind === K.TRef && n.targs.length === 0 && at.env.get(n.str) === null ? this.typeSym(n, at.module) : null;
    if ((this.types.guesses?.untrue.size ?? 0) === 0 || !at.module.isUsual) return this.resolve(n, at);
    if (s?.kind === SK.Alias && s!.node.targs.length === 0 && s!.node.a!.kind !== K.TObject) return this.resolveExactly(s!.node.a!, new Site(s!.module, s!.env ?? this.root, null));
    this.exact++;
    try {
      return n.kind === K.TUnion ? this.types.union(n.list.map(each => this.resolveExactly(each, at))) : this.resolve(n, at);
    } finally {
      this.exact--;
    }
  }

  /** It may go on after a `TypeError`. */
  catches(): boolean {
    return this.guest === null && this.words.has(CATCHES) && (this.isUntyped || !this.types.guesses!.isTimid);
  }

  countsDepth(): boolean {
    return this.isUntyped ? this.catches() : (this.types.guesses?.recurring.size ?? 0) > 0;
  }

  private readonly probed = new Set<string>();
  /** Objects in texts that look like JSON */
  private readonly samples: Gc<string[]>[] = [];
  /** What JSON is made into */
  readonly parsedInto = new Set<ClassInfo>();
  /** Unions of which the program is prepared for another tag */
  readonly openEnded: Type[] = [];

  /** They are taken for `any` if the program looks as if it gets something else. */
  doubtWhatIsParsed(): void {
    const g = this.types.guesses!, isRequired = (f: Field): boolean => !f.optional && !f.type.has(TK.Undef) && f.type.kind !== TK.Any;
    const begins = (t: Type): string => (t.kind === TK.Any ? '"-0123456789tfn[{' : t.kind === TK.Str ? '"' : t.isNumber() ? "-0123456789" : t.kind === TK.Bool ? "tf" : t.kind === TK.Null ? "n" : this.inside(t).kind === TK.Array || this.inside(t).cls?.isTuple === true ? "[" : "{");
    const takes = (t: Type, letter: string): boolean => letter === "?" || [t, ...t.members].some(m => m.kind !== TK.Union && m.kind !== TK.Undef && begins(m).includes(letter));
    const fits = (c: ClassInfo, keys: string[]): boolean => c.fields.every(f => !isRequired(f) || keys.some(k => k.slice(1) === f.name)) && keys.every(k => (c.field(k.slice(1)) === null ? c.field(ORDER) === null : takes(c.field(k.slice(1))!.type, k[0])));
    const isNear = (c: ClassInfo, keys: string[]): boolean => 2 * keys.filter(k => c.field(k.slice(1)) !== null).length >= Math.max(keys.length, 1);
    const all = [...this.parsedInto], odd = this.samples.filter(keys => !all.some(c => fits(c, keys)));
    const lies = (c: ClassInfo, keys: string[]): boolean => isNear(c, keys) && keys.some(k => c.field(k.slice(1)) !== null && !takes(c.field(k.slice(1))!.type, k[0]));
    if ((!this.isUntyped || this.keepsPlain) && [...this.passing.filled].some(c => this.samples.some(keys => lies(c, keys)))) g.isSuspect = g.liesPlainly = true;
    for (const c of g.isTimid || this.guest !== null ? [] : all) {
      const isProbed = c.fields.some(f => isRequired(f) && f.type.kind !== TK.Union && this.probed.has(f.name)), isOpen = this.openEnded.some(t => t.members.some(m => this.inside(m).cls === c));
      if ((isProbed || isOpen || odd.some(keys => isNear(c, keys))) && this.makeVague(c.type!, false)) g.hasNewBearers = g.isBold = true;
    }
  }

  throwsOthers(): boolean {
    return this.types.guesses!.throwsOthers;
  }

  noteThrown(t: Type): void {
    const g = this.types.guesses!;
    if (!g.throwsOthers && t.kind !== TK.Any && !this.types.isSubtype(t, this.classOf(this.lib("Error"), []))) g.throwsOthers = g.hasNewBearers = true;
  }

  isStream(c: ClassInfo | null): boolean {
    return c !== null && this.hasMore(c, "$isNeverShown");
  }

  /** Nothing sees in which order the fields of this stream get their values. */
  setsIdleFirst(c: ClassInfo): boolean {
    return c.module!.isUsual && this.isStream(c) && c.again.size === 0 && !c.fields.some(f => f.owner === c && f.init !== null && f.init.kind !== K.Func && usesThis(f.init));
  }

  /** `isByThrow`: it is only seen so if its constructor throws. */
  beginUnset(f: Field, isByThrow: boolean = false): void {
    const g = this.types.guesses, m = f.owner.module;
    if (g === null || m?.isUsual !== true || (f.init !== null && !(isByThrow && this.isStream(f.owner))) || f.isParameter || f.decl === null || this.thaw(f.owner.type!)) return;
    for (const how of isByThrow ? [0] : [0, 1]) if (g.unset.size < g.unset.add(keyOfPlace(m!.path, f.decl.pos, how)).size) g.hasNewBearers = true;
  }

  beginsUnset(f: Field): boolean {
    return f.decl !== null && (f.type.has(TK.Undef) || f.type.kind === TK.Any) && this.types.guesses?.unset.has(keyOfPlace(f.owner.module!.path, f.decl.pos, 0)) === true;
  }

  giveType(f: Field, found: Type): void {
    const unset = this.types.guesses?.unset, path = f.owner.module!.path;
    f.type = found;
    if (unset?.has(keyOfPlace(path, f.decl!.pos, 0)) !== true) return;
    if (found.has(TK.Undef) || found.kind === TK.Any) unset!.add(keyOfPlace(path, f.decl!.pos, 1));
    f.type = this.types.union2(found, this.types.undef);
    f.meant = this.types.filter(f.type, m => m.kind !== TK.Undef);
    f.readonly = false;
    this.reckoning.add("." + f.name);
  }

  /** To read it before traps. */
  isSetSoon(f: Field): boolean {
    return f.meant !== null && this.beginsUnset(f) && this.isStream(f.owner) && !this.types.guesses!.unset.has(keyOfPlace(f.owner.module!.path, f.decl!.pos, 1));
  }

  brandOf(c: ClassInfo): Field {
    if (c.brand === null) (c.brand = new Field("#", this.types.bool, c)).key = this.newKey(c.name + ".#");
    return c.brand!;
  }

  setsAgain(f: Field): void {
    const g = this.types.guesses;
    if (g !== null && f.owner.module?.isUsual === true && !this.thaw(f.owner.type!)) g.hasNewBearers ||= g.writable.size < g.writable.add(f.name).size;
  }

  withHoles(list: Type): Type {
    return list.elem!.kind === TK.Any ? list : this.types.array(this.types.union2(list.elem!, this.types.undef));
  }

  isSparse(list: Type): boolean {
    const all = this.types.guesses?.sparse;
    return list.kind === TK.Array && all !== undefined && all.size > 0 && all.has(this.outline(list));
  }

  hasHoles(list: Type): void {
    const g = this.types.guesses;
    for (const t of g === null ? [] : [list, this.withHoles(list)]) {
      g!.hasNewBearers ||= !g!.sparse.has(this.outline(t));
      g!.sparse.add(this.outline(t));
    }
  }

  /** Only the list that the declaration with this key names, until it gets to where one without holes is wanted */
  hasHolesAt(key: string, list: Type): void {
    const g = this.types.guesses!, before = g.lapses.get(key) ?? 0;
    if (this.noted.has(key)) return;
    if (key === "" || (before & HOLED) !== 0 || !list.elem!.isNumber()) return this.hasHoles(list);
    this.noted.add(key);
    g.lapses.set(key, before | HOLED);
    g.sparse.add(this.outline(this.withHoles(list)));
    g.holed.add(this.outline(list));
    g.hasNewBearers = true;
  }

  private asHoled(t: Type, m: Module, pos: i32): Type {
    const g = this.types.guesses;
    return g !== null && g.holed.size > 0 && ((g.lapses.get(keyOfPlace(m.path, pos, 1)) ?? 0) & HOLED) !== 0 && this.inside(t).kind === TK.Array ? this.placed(this.withHoles(this.inside(t))) : t;
  }

  /** Whether that is news */
  spreadHoles(): boolean {
    const g = this.types.guesses!, before = g.sparse.size;
    for (const each of g.holed) g.sparse.add(each);
    return g.sparse.size > before;
  }

  /** One has a list with holes where the other has one without. */
  differInHoles(a: Type, b: Type): boolean {
    const g = this.types.guesses;
    if (g === null || g.holed.size === 0 || a.isNumber() || b.isNumber() || this.types.isSubtype(a, b)) return false;
    const kinds = (whole: Type): int => {
      const all = new Set<Type>([whole]);
      let found = 0;
      for (const each of all) {
        const t = this.inside(each), inner = t.cls === null ? [] : t.cls.sym !== null ? t.cls.targs.slice() : t.cls.fields.map(f => f.type);
        if (t.kind === TK.Array) found |= g.holed.has(this.outline(t)) ? 1 : t.elem!.has(TK.Undef) && this.isSparse(t) ? 2 : 0;
        for (const part of [t.elem, t.ret, ...t.members, ...t.params, ...inner]) if (part !== null && all.size < 100) all.add(part);
      }
      return found;
    };
    const x = kinds(a), y = kinds(b);
    return ((x & 1) !== 0 && (y & 2) !== 0) || ((x & 2) !== 0 && (y & 1) !== 0);
  }

  private readonly metas = new Map<Sym | null, Type>();
  private readonly globalsOfMetas = new Map<Sym, Var>();

  /** The type of `s` and of the classes that extend it */
  metaOf(s: Sym | null): Type {
    let t = this.metas.get(s);
    if (t === undefined) {
      const c = this.newClass(s === null ? "class" : "typeof " + s.name), above = s?.node.a == null ? null : this.superclass(s!.node.a!, s!.module);
      c.isMeta = c.resolved = true;
      c.meta = s;
      c.base = s === null ? null : this.metaOf(above?.module.isOrdinary === true ? above : null).cls;
      c.base?.subs.push(c);
      this.metas.set(s, (t = this.typeFor(c, TK.Class)));
    }
    return t;
  }

  private metaMaking(t: Type): Type {
    return this.familyOf(t.kind === TK.Class && t.cls!.sym?.module.isOrdinary === true ? t.cls!.sym : null);
  }

  /** TypeScript takes classes that look alike for each other. */
  familyOf(s: Sym | null): Type {
    let c = this.metaOf(this.types.guesses!.mixesClasses ? null : s).cls!;
    while (c.base?.meta != null) c = c.base!;
    return c.type!;
  }

  globalOfMeta(s: Sym): Var {
    let g = this.globalsOfMetas.get(s);
    if (g === undefined) {
      this.globalsOfMetas.set(s, (g = this.newGlobal("class " + s.name, this.metaOf(s))));
      g.own = true;
      g.home = s.module;
    }
    return g;
  }

  /** Constants that are done without, and what is wrong with them */
  readonly leftOut = new Map<string, string>();
  /** What `unknown` is cast to */
  readonly takenBack = new Set<Type>();
  /** Likewise, for a place that holds nothing else */
  readonly putBack = new Set<Type>();

  mayPassFor(given: Type, wanted: Type, depth: int): boolean {
    const a = this.inside(given), b = this.inside(wanted), items = (t: Type): Type[] | null => (t.kind === TK.Array ? [t.elem!] : t.cls?.isTuple === true ? t.cls!.fields.map(f => f.type) : t.kind === TK.Typed || t.cls?.field("$items") != null ? [this.holdsNumbers(t) ? this.types.f64 : this.types.any] : null);
    if (depth > 6 || [a, b].some(t => t.kind === TK.Any || t.kind === TK.Never)) return true;
    if (a.kind === TK.Union || b.kind === TK.Union) return (a.kind === TK.Union ? a.members : [a]).some(x => (b.kind === TK.Union ? b.members : [b]).some(y => this.mayPassFor(x, y, depth + 1)));
    const has = items(a), wants = items(b);
    if (has !== null && wants !== null) return has.length * wants.length === 0 || has.some(x => wants.some(y => this.mayPassFor(x, y, depth + 1)));
    return has === null && wants === null && (a.kind > TK.Any ? b.kind > TK.Any : a.isNumber() ? b.isNumber() : a.kind === b.kind);
  }

  private holdsNumbers(list: Type): boolean {
    let c = list.cls;
    while (c !== null && c.sym?.name !== "$View") c = c.base;
    return this.guest === null && (c?.targs[0] ?? list.elem)?.isNumber() === true;
  }

  /** Nothing of this type is ever made `unknown`, but something that TypeScript may take for it */
  comesBackAsOther(to: Type): boolean {
    const builtIn = (t: Type): Sym | null => {
      const c = this.inside(t).cls;
      return c?.sym?.module.isLib === true && !this.isRecordClass(c!) ? c!.sym : null;
    };
    const isMissed = (t: Type): boolean => t.cls?.isPlaced === true && ![...this.crossed].some(c => this.types.isSubtype(c.type!, t) || this.types.isSubtype(t, c.type!)) && [...this.crossed].some(c => c.isPlaced && this.mayPassFor(c.type!, t, 0) && builtIn(c.type!) === builtIn(t));
    const there = this.types.nonNullish(to);
    return there.kind === TK.Union ? there.members.every(isMissed) : isMissed(there);
  }

  /** Both are plain objects, and `given` has what `wanted` says. */
  looksLike(given: Type, wanted: Type): boolean {
    const a = this.inside(given), b = this.inside(wanted);
    if (![a, b].every(t => t.kind === TK.Struct && t.cls!.sym === null && !t.cls!.isTuple)) return false;
    return b.cls!.fields.every(f => {
      const there = a.cls!.field(f.name);
      return f.name === ORDER || f.name === MORE || (there === null ? f.optional : f.type.isSingleton() ? this.types.isSubtype(f.type, there.type) : this.mayPassFor(there.type, f.type, 1));
    });
  }

  /** What is expected out of `any`, into which others have gone that may be meant */
  isAnotherMeant(): Type | null {
    const isList = (t: Type): boolean => t.kind === TK.Array || t.cls?.isTuple === true, gone = [...this.crossed].map(c => c.type!);
    const isLike = (a: Type, b: Type): boolean => (isList(b) ? isList(a) && this.mayPassFor(a, b, 0) : a.cls?.sym === b.cls!.sym && this.partsOf(a).every((part, i) => this.mayPassFor(part, this.partsOf(b)[i], 1)));
    for (const to of [...this.passing.claimed]) {
      const wanted = [to, ...to.members].map(t => this.inside(t)).filter(t => isList(t) || this.partsOf(t).length > 0), alike = gone.filter(t => wanted.some(each => isLike(this.inside(t), each)));
      if (alike.length > 0 && !alike.some(t => this.types.isSubtype(t, to))) return to;
      if (gone.some(t => !this.types.isSubtype(t, to) && [to, ...to.members].some(each => this.looksLike(t, each) && this.isDeclared(this.inside(each).cls!) && this.inside(t).cls!.fields.every(f => f.name === ORDER || this.inside(each).cls!.field(f.name) !== null)))) return to;
    }
    return null;
  }

  /** What has been made `unknown` comes back as whatever it looks like. */
  bearWhatComesBack(): void {
    for (const [key, all] of this.sorted) {
      if (!all.some(t => [...this.crossed].some(c => !this.types.isSubtype(c.type!, t) && this.mayPassFor(c.type!, t, 0)))) continue;
      this.types.guesses!.literal.add(key);
      this.types.guesses!.hasNewBearers = true;
    }
    const isOpen = (c: ClassInfo): boolean => c.isPlaced && this.isRecordClass(c.fields[0].type.cls) && c.fields[0].type.cls!.targs[0].kind === TK.Any;
    if (this.guest === null && this.main?.isUsual === true && [...this.crossed].some(isOpen)) for (const to of this.takenBack) if (this.makeVague(to, false)) this.types.guesses!.hasNewBearers = true;
    for (const to of this.takenBack) for (const c of [...this.crossed]) if (c.isPlaced || c.module?.isOrdinary === true) this.bear(c.type!, to), this.widenFor(c.type!, to);
    if (this.guest === null && !this.isUntyped) for (const to of this.takenBack) for (const c of [...this.crossed]) if (c.instantiated && c.module?.isLib === true && c.targs.length > 0 && !this.types.isSubtype(c.type!, to)) this.widenFor(c.type!, to);
    if (this.guest !== null || this.main?.isUsual !== true) return;
    const isPartOf = (c: ClassInfo, t: Type): boolean => {
      const part = this.inside(c.type!).cls, whole = this.inside(t).cls, names = part?.sym === null && !part!.isTuple ? part!.fields.map(f => f.name).filter(name => name !== ORDER && name !== MORE) : [];
      return whole?.sym === null && names.length > 0 && names.every(name => whole!.field(name) !== null) && whole!.fields.some(f => !f.optional && f.name !== ORDER && f.name !== MORE && !names.includes(f.name));
    };
    for (const to of [...this.passing.vouched]) if (to.kind !== TK.Union && [...this.crossed].some(c => c.isPlaced && isPartOf(c, to)) && this.makeVague(to, false)) this.types.guesses!.hasNewBearers = true;
    const listsIn = (all: Type[]): Type[] => all.flatMap(t => (t.kind === TK.Union ? t.members.slice() : [t])).map(t => this.inside(t)).filter(t => t.kind === TK.Array);
    const lists = listsIn([...this.crossed].map(c => c.type!)), mayBe = (list: Type, t: Type): boolean => list.elem!.kind === TK.Any || (t.cls?.isTuple === true && t.cls!.fields.every(f => f.optional || this.mayPassFor(list.elem!, f.type, 0)));
    for (const all of this.takenBack) for (const t of [all, ...all.members].map(each => this.inside(each))) if (lists.some(list => mayBe(list, t))) this.useAsList(t);
    for (const all of this.putBack) for (const c of listsIn([all]).length === 1 ? [...this.crossed] : []) if (!this.types.isSubtype(c.type!, all)) for (const from of listsIn([c.type!])) this.makeRoomFor(from, listsIn([all])[0]);
  }

  /** A list `from` may be meant where a `to` is asked for, which holds less. */
  mayBeMeant(from: Type, to: Type): boolean {
    const isText = (t: Type): boolean => sortOf(t) === Sort.Text;
    if (from.kind !== TK.Array || to.elem!.kind === TK.Any || this.nameOfHolder(to) === this.nameOfHolder(from)) return false;
    return from.elem!.kind === TK.Any || (isText(from.elem!) && isText(to.elem!) && this.types.isSubtype(to.elem!, from.elem!));
  }

  makeRoomAmong(from: Type, to: Type): void {
    const lists = (to.kind === TK.Union ? to.members.slice() : [to]).map(t => this.inside(t)).filter(t => t.kind === TK.Array);
    if (lists.length === 1) for (const m of from.kind === TK.Union ? from.members.slice() : [from]) if (!this.types.isSubtype(m, to)) this.makeRoomFor(this.inside(m), lists[0]);
  }

  private makeRoomFor(from: Type, to: Type): void {
    const g = this.types.guesses!, name = this.nameOfHolder(to);
    if (g.wider.has(name) || !this.mayBeMeant(from, to)) return;
    const found: Guess[] = [], open = from.elem!.kind === TK.Any ? this.withOpenNumbers(to, found) : to;
    if (open !== to) {
      this.openNumbers(found);
      return this.makeRoomFor(from, open);
    }
    if (to.elem!.isNumber()) return this.noteBearer(this.outline(to), from);
    const r = this.recipeOf(from, 0);
    if (r !== null) g.wider.set(name, r), (g.hasNewBearers = true);
  }

  private nameOfLiteral(c: ClassInfo): string {
    return c.fields.filter(f => f.name !== MORE).map(f => f.name + ":" + this.outline(f.type) + f.type.str).join();
  }

  meantFor(shape: Type): Type {
    const r = this.types.guesses!.meant.get(this.nameOfLiteral(shape.cls!));
    return r === undefined || this.typeBy(r).kind === TK.Never ? shape : this.typeBy(r);
  }

  /** Not even to the type checker */
  cannotPassFor(given: Type, wanted: Type): boolean {
    const a = this.inside(given), b = this.inside(wanted), isShape = (t: Type): boolean => t.kind === TK.Struct && t.cls!.sym === null && !t.cls!.isTuple;
    if (isShape(a) && isShape(b)) return a.cls!.decl !== null && b.cls!.fields.some(f => f.type.isSingleton() && a.cls!.field(f.name)?.type.isSingleton() === true && a.cls!.field(f.name)!.type !== f.type);
    if (a.kind === TK.Array) return isShape(b) && b.cls!.fields.some(f => !f.optional && !OF_LISTS.includes(f.name));
    return isShape(a) && b.kind === TK.Array;
  }

  /** It is in the union since it has been passed for another member. */
  isBorneIn(t: Type, all: Type): boolean {
    return all.members.some(face => this.outline(face) !== this.outline(t) && this.types.guesses?.bearers.has(this.outline(face)) === true);
  }

  /** Keys come and go in what is taken for `record`. From the next round on, what literals make for it is one. */
  makesRecords(all: Type, record: Type): boolean {
    const g = this.types.guesses!, r = this.recipeOf(this.inside(record), 0), known = g.bearers.get(this.outline(record));
    const made = all.members.map(m => this.inside(m)).filter(t => t.kind === TK.Struct && t.cls!.sym === null && t.cls!.decl === null && !t.cls!.isTuple && !g.meant.has(this.nameOfLiteral(t.cls!)));
    if (r === null || known === undefined || made.length === 0) return false;
    for (const t of made) {
      const at = known.findIndex(other => other.text() === this.recipeOf(t, 0)?.text());
      if (at >= 0) known.splice(at, 1);
      g.meant.set(this.nameOfLiteral(t.cls!), r);
    }
    return (g.hasNewBearers = true);
  }

  isFreezable(list: Type): boolean {
    const all = this.types.guesses?.freezable;
    return list.kind === TK.Array && all !== undefined && all.size > 0 && all.has(this.outline(list));
  }

  mayBeFrozenTuple(t: Type): boolean {
    return t.cls?.isTuple === true && this.types.guesses?.freezable.has(this.outline(t)) === true;
  }

  /** Whether that is news. It stays a tuple as long as nothing asks or writes. */
  willFreezeTuple(t: Type): boolean {
    const g = this.types.guesses!, isNew = !this.mayBeFrozenTuple(t);
    g.freezable.add(this.outline(t));
    if (this.words.has("isFrozen")) this.useAsList(t);
    return isNew && (g.hasNewBearers = true);
  }

  /** An array, or an instance of a class of the program */
  willFreeze(t: Type): void {
    const g = this.types.guesses!;
    let root = t.cls;
    while (root?.base != null) root = root!.base;
    if (root === null) this.mustBeOne(t), g.shared.add(this.outline(t));
    else this.thaw(t);
    g.freezable.add(root === null ? this.outline(t) : keyOfPlace(root.module!.path, root.decl!.pos, 0));
    g.hasNewBearers = true;
  }

  isFunctionLike(c: ClassInfo | null): boolean {
    return c !== null && (c.isMeta || c.field("()") !== null);
  }

  /** `t` is used as an array. */
  useAsList(t: Type): void {
    const g = this.types.guesses;
    if (g === null || t.cls?.isTuple !== true || g.listed.has(this.outline(t))) return;
    g.listed.add(this.outline(t));
    g.hasNewBearers = true;
  }

  private readonly facing = new Set<string>();

  private namesIn(decl: Node, m: Module): string[] {
    const above = decl.list2.map(parent => this.lookup(m, parent.str)).flatMap(s => (s?.kind === SK.Iface ? this.namesIn(s!.node, s!.module) : []));
    return [...new Set<string>([...above, ...decl.list.map(memberName)])];
  }

  private hasOwner(t: Type): boolean {
    return t.kind === TK.Array || t.kind === TK.Typed || (t.kind === TK.Struct && (t.cls!.sym === null || t.cls!.isBulky));
  }

  /** Of what `t` is, views or has among its members */
  outlinesIn(t: Type): string[] {
    if (t.kind === TK.Union) return t.members.flatMap(m => this.outlinesIn(m));
    const owned = this.types.owned(t), inner = owned.kind === TK.Box ? owned.elem! : owned;
    return inner !== t && inner.kind === TK.Union ? this.outlinesIn(inner) : this.hasOwner(inner) ? [this.outline(inner)] : [];
  }

  /** Of the object types that JavaScript gives with a `t`, and with `isAll` of `t` or its members whatever they are */
  outlinesToBlur(t: Type, isAll: boolean, seen: Type[] = []): string[] {
    if (seen.includes(t)) return [];
    seen.push(t);
    if (isAll && t.alias !== "") return [this.outline(t)];
    if (t.kind === TK.Union) return t.members.flatMap(m => this.outlinesToBlur(m, isAll, seen));
    const inner = t.kind === TK.Box ? t.elem! : this.inside(t), c = inner.cls;
    if (inner.kind === TK.Fn) return this.outlinesToBlur(inner.ret!, false, seen);
    if (inner.kind === TK.Iface || c?.sym === this.lib("Generator") || (inner.kind === TK.Struct && (isAll || (c!.sym === null ? !c!.isTuple : this.isRecordClass(c)))) || (isAll && inner.kind === TK.Array && inner.elem!.kind !== TK.Any)) return [this.outline(inner), ...this.keptIn(inner, seen)];
    return (c?.isTuple === true ? c!.fields.map(f => f.type) : c?.module?.isLib === false ? [] : this.partsOf(inner)).flatMap(part => this.outlinesToBlur(part, false, seen));
  }

  /** What would need a face to be kept there, but for arrays, which JavaScript can borrow */
  private keptIn(t: Type, seen: Type[]): string[] {
    const isShape = t.kind === TK.Struct && t.cls!.sym === null, items = (part: Type): Type[] => (part.alias !== "" ? [] : part.kind === TK.Union ? part.members.flatMap(items) : this.inside(part).kind === TK.Array ? items(this.inside(part).elem!) : [part]);
    if (isShape) this.resolveClass(t.cls!);
    return (isShape ? t.cls!.fields.map(f => f.type) : this.partsOf(t)).flatMap(items).flatMap(part => this.outlinesToBlur(part, this.inside(part).cls?.isTuple === true, seen));
  }

  /** What an error says, and the types that would do if they were JavaScript's */
  readonly culprits = new Map<string, Gc<Type[]>>();

  because(why: string, ...types: Type[]): string {
    if (this.left !== null || this.usual !== null) this.culprits.set(why, types.slice());
    return why;
  }

  blur(t: Type): void {
    const all = this.left!.blurred, before = all.size;
    for (const it of this.outlinesToBlur(t, false)) all.add(it);
    this.types.guesses!.hasNewBearers ||= all.size > before;
  }

  /** Two instances of a class have not become one by other means. */
  eraseWhatClashes(d: Diag): void {
    const g = this.types.guesses!, before = g.erased.size, all = this.culpritsOf(d).flatMap(t => [t, ...t.members]).filter(t => t.kind === TK.Class && t.cls!.sym?.module.isOrdinary === true).map(t => t.cls!);
    for (const a of all) for (const b of all.filter(other => other.sym === a.sym)) for (const [i, t] of a.targs.entries()) if (t !== b.targs.at(i)) g.erased.add(keyOfPlace(a.sym!.module.path, a.sym!.node.pos, i));
    g.hasNewBearers ||= g.erased.size > before;
  }

  /** JavaScript knows no type arguments. */
  eraseAll(t: Type): void {
    const g = this.types.guesses!, before = g.erased.size;
    for (const m of [t, ...t.members]) {
      const s = m.kind === TK.Class ? m.cls!.sym : null;
      for (let i = 0; s?.module.isUsual === true && i < m.cls!.targs.length; i++) g.erased.add(keyOfPlace(s!.module.path, s!.node.pos, i));
    }
    g.hasNewBearers ||= g.erased.size > before;
  }

  private isBlurred(t: Type): boolean {
    const all = this.left?.blurred, inner = t.kind === TK.Box ? t.elem! : this.types.owned(t);
    return all !== undefined && all.size > 0 && (this.hasOwner(inner) || inner.kind === TK.Iface || inner.cls?.sym === this.lib("Generator")) && all.has(this.outline(inner));
  }

  isVague(t: Type): boolean {
    const all = this.types.guesses?.vague;
    return all !== undefined && all.size > 0 && (this.hasOwner(t) || t.kind === TK.Iface) && all.has(this.outline(t));
  }

  private outlinesAtFault(t: Type, isAll: boolean, seen: Type[]): string[] {
    if (seen.includes(t)) return [];
    seen.push(t);
    const among = (parts: Type[]): string[] => parts.flatMap(part => this.outlinesAtFault(part, isAll, seen));
    if (isAll && t.alias !== "") return [this.outline(t)];
    if (t.kind === TK.Union) return among(t.members);
    const inner = t.kind === TK.Box ? t.elem! : this.inside(t), c = inner.cls;
    if (inner.kind === TK.Fn) return among([...inner.params, inner.ret ?? this.types.never]);
    const isRecord = this.isRecordClass(c), isObject = inner.kind === TK.Struct && c!.sym === null && !c!.isTuple && !this.isFunctionLike(c);
    if (inner.kind === TK.Iface || isObject || (isAll && (inner.kind === TK.Array || isRecord) && this.partsOf(inner)[0].kind !== TK.Any)) return [this.outline(inner)];
    return among(c?.isTuple === true ? c!.fields.map(f => f.type) : this.partsOf(inner));
  }

  /** Whether that is news */
  private makeVague(t: Type, isAll: boolean): boolean {
    const g = this.types.guesses!, before = g.vague.size;
    for (const each of this.outlinesAtFault(t, isAll, []).filter(it => !g.vague.has(it))) g.vague.add(each), g.shared.add(each), g.solid.add(each), g.frozen.delete(each), g.bearers.delete(each);
    return g.vague.size > before;
  }

  giveUpCallable(t: Type): void {
    const g = this.types.guesses!, name = this.outline(t);
    if (g.vague.has(name)) return;
    g.vague.add(name), g.shared.add(name), g.solid.add(name), g.frozen.delete(name), g.bearers.delete(name);
    g.hasNewBearers = true;
  }

  giveUpShape(t: Type): boolean {
    const g = this.types.guesses!;
    return !g.isTimid && this.makeVague(t, false) && (g.hasNewBearers = g.isBold = true);
  }

  culpritsOf(d: Diag): Type[] {
    return [...this.culprits].find(([why]) => d.message.endsWith(why))?.[1].slice() ?? [];
  }

  /** The last that can be done for a program that TypeScript has accepted: what does not fit is found out as it runs. */
  giveUpTypes(diags: Diag[]): boolean {
    const isPlain = (t: Type): boolean => (t.kind === TK.Union ? t.members.every(isPlain) : t.kind <= TK.Str), isLie = (all: Type[]): boolean => all.length === 2 && isPlain(all[1]) && ![all[0], ...all[0].members].some(isPlain);
    const g = this.types.guesses!, culprits = diags.filter(d => !isLie(this.culpritsOf(d))).flatMap(d => this.culpritsOf(d));
    if (this.guest !== null || this.usual === null || this.main?.isUsual !== true || this.main!.written < 0) return false;
    if (this.spreadHoles() || culprits.filter(t => this.makeVague(t, false)).length > 0) return true;
    const before = g.erased.size + g.listed.size;
    for (const t of culprits) this.eraseAll(t);
    for (const t of culprits.flatMap(each => [each, ...each.members])) this.useAsList(this.inside(t));
    return g.erased.size + g.listed.size > before || culprits.filter(t => this.makeVague(t, true)).length > 0;
  }

  /** What an object with these names can be made as, so that it has room for what is optional */
  roomsFor(names: string[]): Type[] {
    const all: Type[] = [];
    for (const c of this.vagueObjects) {
      this.resolveClass(c);
      const fields = c.fields.filter(f => f.name !== ORDER && f.name !== MORE), fits = names.every(name => c.field(name) !== null) && fields.every(f => f.optional || names.includes(f.name));
      if (fits && fields.some(f => f.optional)) all.push(this.shape(fields.map(f => f.name), fields.map(f => f.type), false, fields.map(f => f.optional)));
    }
    return all;
  }

  /** The types of parameters that do not take what is passed */
  readonly misfits = new Map<Diag, [Module, Node]>();

  /** `unknown` is looked at there, and found to be a `t`. */
  armFor(m: Module, pos: i32, t: Type, purpose: string = ""): string {
    const c = this.inside(t).cls, isObject = t.kind !== TK.Str && this.inside(t).elem === null && c?.isTuple === false && !this.isRecordClass(c) && (c!.sym === null || this.isOwnClass(c)) && !this.hasMore(c!, "$isNeverShown");
    const signature = (f: Type): string => (f.kind !== TK.Fn ? "" : "(" + f.params.map(p => this.outline(p)).join() + ")" + (f.ret === null ? "" : this.outline(f.ret)));
    return (t.cls === null || t.kind === TK.Str || t.cls.module?.isLib === true ? "-" : isObject ? "+*" : "+") + keyOfPlace(m.path, pos, 0) + purpose + [t, ...this.partsOf(t)].map(signature).join("") + this.outline(t);
  }

  /** What cannot be done with something that `unknown` may be traps. `sign`: see `armFor` */
  cutArms(diags: Diag[], sign: string): boolean {
    const g = this.types.guesses!, before = g.unmet.size;
    for (const d of diags) if ((d.arm || (d.fn?.arm ?? "")).startsWith(sign)) g.unmet.add(d.arm || d.fn!.arm);
    g.isSuspect ||= sign === "+" && diags.some(d => this.holdsAnything(d.arm || (d.fn?.arm ?? "")));
    return g.unmet.size > before;
  }

  /** What fails in such an arm does not fail for what is held. */
  holdsAnything(arm: string): boolean {
    return ["[k" + TK.Any, "$Record<k" + TK.Any + ">"].some(holder => arm.endsWith(holder));
  }

  private readonly vagueObjects = new Set<ClassInfo>();

  isExtendedByJs(s: Sym): boolean {
    return this.left?.blurred.has(s.module.path + ":" + s.name) === true;
  }

  /** Whether JavaScript can give an instance of a class for this object type */
  isMetByClass(c: ClassInfo): boolean {
    const needed = c.fields.filter(f => !f.optional && f.name !== ORDER).map(f => f.name);
    const has = (m: Module, decl: Node, name: string): boolean => {
      const above = decl.a === null ? null : this.superclass(decl.a, m);
      return decl.list.some(it => memberName(it) === name || (it.has(F.Ctor) && it.b!.list.some(p => p.a!.str === name))) || (above?.kind === SK.Class && has(above!.module, above!.node, name));
    };
    return needed.length > 0 && [...this.modules.values()].some(m => !m.isLib && this.left!.classesIn(m).some(decl => needed.every(name => has(m, decl, name))));
  }

  /** What has been written, wherever it is kept */
  inside(t: Type): Type {
    const cell = t.cls?.isPlaced === true ? t : t.members.find(m => m.cls?.isPlaced === true && t.members.every(o => o.kind === TK.Class));
    return cell === undefined ? this.types.owned(t) : cell.cls!.fields[0].type;
  }

  /** The library has made it, and it gets another form before it gets a name. */
  isPassing(t: Type): boolean {
    const inner = this.types.owned(t);
    return t.kind === TK.Union ? t.members.some(m => this.isPassing(m)) : this.withAnything(inner) !== inner || (inner.kind === TK.Struct && inner.cls!.sym === null);
  }

  /** The program may put something in the place of the member of that name of an object of the library. */
  isSpelled(name: string): boolean {
    return this.words.has(name) || this.spelled.has(name);
  }

  isOverridden(name: string): boolean {
    if (this.isUntyped && this.spelled.has(name) && this.words.has("%escapes") && LENDERS.some(kind => this.words.has("%escapes " + kind) && (isStandard(kind, name) || name === "toString" || name === "valueOf"))) return true;
    return this.isUntyped && (this.words.has("%patch " + name) || (this.words.has("%over " + name) && (this.words.has("%reified") || (!MAKE_ALIKE.includes(name) && this.hasWebClasses))));
  }

  /** As values */
  get hasWebClasses(): boolean {
    return MADE_PLAINLY.some(it => this.words.has("%global_" + it[0]));
  }

  private topAt(m: Module, at: int): int {
    const pos = writtenAt(m, at);
    for (let i = 0; i < m.tops.length; i += 2) if (m.tops[i] <= pos && pos < m.tops[i + 1]) return m.tops[i];
    return -1;
  }

  isErasedAt(m: Module, at: int): boolean {
    return this.isUntyped && (!this.isMixed || m.isLoose || (this.loose.size > 0 && this.loose.has(m.path + ":" + this.topAt(m, at))));
  }

  isOpenObject(names: string[]): boolean {
    return this.types.guesses!.vague.has("{" + names.slice().sort().join());
  }

  /** It has never been `unknown`. */
  staysTyped(t: Type): boolean {
    const inner = this.inside(t), c = inner.cls;
    return this.withAnything(inner) !== inner || (inner.kind === TK.Struct && c!.sym === null) || (inner.kind === TK.Class && c!.sym !== null && !c!.sym!.name.startsWith("$") && c!.targs.some(a => a.kind !== TK.Any));
  }

  /** What meets `any` has the form that it has there, wherever it is. Returns whether that is news. */
  /** What `t` is once the places of the numbers in it, which are added to `found`, hold anything */
  private withOpenNumbers(t: Type, found: Guess[], depth: int = 0): Type {
    const ts = this.types, number = [t, ...t.members].find(m => m.guess?.root().isNumber === true), inner = this.inside(t), c = inner.cls;
    if (number !== undefined) return found.push(number.guess!.root()), ts.any;
    if (depth > 2) return t;
    const parts = inner.kind === TK.Array ? [inner.elem!] : c?.isTuple === true ? c!.fields.map(f => f.type) : c?.isBulky === true ? c!.targs.slice() : [], open = parts.map(part => this.withOpenNumbers(part, found, depth + 1));
    if (open.every((part, i) => part === parts[i])) return t;
    const made = inner.kind === TK.Array ? ts.array(open[0]) : c!.isTuple ? this.tuple(open) : this.classOf(c!.sym!, open);
    return depth === 0 ? made : this.placed(made, true);
  }

  private openNumbers(found: Guess[]): boolean {
    const isNew = found.some(each => !each.opens);
    for (const each of found) each.opens = this.types.guesses!.hasOpenPlaces = true;
    this.types.guesses!.hasNewBearers ||= isNew;
    return isNew;
  }

  opensUp(t: Type): boolean {
    const g = this.types.guesses!, before = g.opened.size + g.vague.size;
    const changed = g.hasNewBearers ? [...[...g.sparse].filter(each => !g.settled.has(each)), ...[...g.wider].filter(([name]) => !g.settled.has(name)).flatMap(([name, r]) => [name, this.outline(this.inside(this.typeBy(r)))])] : [];
    if (changed.length > 0 && [t, ...t.members].map(m => this.inside(m)).some(m => this.withAnything(m) !== m && changed.includes(this.outline(m)))) return true;
    let isNew = false;
    for (const m of t.kind === TK.Union ? t.members.slice() : [t]) {
      const inner = m.kind === TK.Box ? m.elem! : this.inside(m);
      const each = "iterable " + this.outline(inner), found: Guess[] = [], open = inner.isNumber() || inner.kind === TK.Union ? inner : this.withOpenNumbers(inner, found);
      if (this.iterables.has(inner) && !this.opened.has(each)) g.opened.add(each);
      else if (open !== inner) {
        isNew = this.openNumbers(found) || isNew;
        g.spared.add(this.outline(inner));
        if (this.withAnything(open) !== open) g.opened.add(this.outline(open));
      }
      else if (this.withAnything(inner) !== inner) g.opened.add(this.outline(inner));
      else if (inner.kind === TK.Class && inner.cls!.sym !== null && !inner.cls!.sym!.name.startsWith("$") && inner.cls!.targs.some(a => a.kind !== TK.Any)) g.opened.add(this.nameOfOpen(inner.cls!.sym!, inner.cls!.targs));
      else if (inner.kind === TK.Iface || (inner.kind === TK.Struct && inner.cls!.sym === null)) this.makeVague(inner, false);
    }
    g.hasNewBearers ||= g.opened.size + g.vague.size > before;
    return isNew || g.opened.size + g.vague.size > before;
  }

  private statementOf(d: Diag): [Module, int][] {
    let m = d.module, pos: int = d.pos;
    if (pos === 0 && d.fn?.module === m) pos = d.fn!.pos;
    for (let f = d.fn; (!m.isUsual || pos === 0) && f !== null && f.from !== null; f = f.from) (m = f.from.module), (pos = f.fromPos);
    return m.isUsual && !m.isLoose && this.topAt(m, pos) >= 0 ? [[m, this.topAt(m, pos)]] : [];
  }

  isLoosened(d: Diag): boolean {
    return this.statementOf(d).some(([m, top]) => this.types.guesses!.loose.has(m.path + ":" + top));
  }

  /** It, or something that lies in it, has yet to get that form: the library has made it. */
  hasOpened(t: Type, seen: Type[] = []): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.hasOpened(m, seen));
    const inner = t.kind === TK.Box ? t.elem! : this.types.owned(t);
    if (inner.kind === TK.Union) return this.hasOpened(inner, seen);
    if (!this.hasOwner(inner) || seen.includes(inner)) return false;
    seen.push(inner);
    if (this.withAnything(inner) !== inner ? this.opened.has(this.outline(inner)) : this.isVague(inner)) return true;
    return (inner.cls?.sym === null && inner.cls!.resolved ? inner.cls!.fields.map(f => f.type) : this.partsOf(inner)).some(part => this.hasOpened(part, seen));
  }

  /** It is or has a value that can be copied, which the library has made and of which the program keeps the like in another form */
  isMisplaced(t: Type, seen: Type[] = []): boolean {
    if (t.kind === TK.Union) return t.members.some(m => this.isMisplaced(m, seen));
    const inner = this.types.owned(t), c = inner.cls;
    if (this.types.guesses === null || this.guest !== null || seen.includes(inner)) return false;
    seen.push(inner);
    if (inner.kind !== TK.Struct || c!.sym !== null) return this.partsOf(inner).some(part => this.isMisplaced(part, seen));
    return !this.isDeclared(c!) && (c!.fields.some(f => this.isMisplaced(f.type, seen)) || (this.types.isCopy(inner) && this.placed(inner) !== inner));
  }

  private readonly nestings = new Map<Type, int>();

  /** How deep what has no name goes */
  nestingOf(t: Type): int {
    const inner = this.inside(this.types.owned(t)), known = this.nestings.get(inner);
    if (known !== undefined) return known;
    this.nestings.set(inner, 0);
    const parts = inner.kind === TK.Struct && inner.cls!.sym === null && this.isDeclared(inner.cls!) ? [] : this.itemsOf(inner), most = parts.reduce<int>((n, part) => Math.max(n, this.nestingOf(part)), 0) + (inner.kind === TK.Union ? 0 : 1);
    this.nestings.set(inner, most);
    return most;
  }

  asKept(t: Type): Type {
    return this.isMisplaced(t) ? this.placed(t) : t;
  }

  private isDeclared(c: ClassInfo): boolean {
    return !c.resolved || (c.decl !== null && !c.module!.isLib) || this.isFunctionLike(c);
  }

  private hasMisplacedParts(t: Type): boolean {
    const parts = this.itemsOf(t), key = parts.length === 0 ? "" : "parts of " + t.id;
    if (key === "" || (t.kind === TK.Struct && t.cls!.sym === null && this.isDeclared(t.cls!)) || this.widening.has(key)) return false;
    return during(this.widening, key, () => parts.find(part => this.isMisplaced(part)) ?? null) !== null;
  }

  itemsOf(t: Type): Type[] {
    return t.kind === TK.Union ? t.members.slice() : t.kind !== TK.Struct || t.cls!.sym !== null ? this.partsOf(t) : t.cls!.resolved ? t.cls!.fields.map(f => f.type) : [];
  }

  private withPartsPlaced(t: Type): Type {
    const parts = this.itemsOf(t).map(part => this.asKept(part)), c = t.cls;
    if (t.kind === TK.Union) return this.types.union(parts);
    if (t.kind === TK.Array) return this.types.array(parts[0]);
    return c!.sym !== null ? this.classOf(c!.sym!, parts) : this.shape(c!.fields.map(f => f.name), parts, c!.isTuple, c!.fields.map(f => f.optional));
  }

  /** The statements that have failed go without their types, or else what they name. */
  loosen(diags: Diag[], goesFar: boolean = true): boolean {
    const g = this.types.guesses!, before = g.loose.size, found: [Module, int][] = [];
    for (const d of diags) found.push(...this.statementOf(d));
    const add = (m: Module, top: int): void => {
      if (g.loose.size < g.loose.add(m.path + ":" + top).size) this.hints?.askForPlainNamesIn(m.path, top, m.tops[m.tops.lastIndexOf(top) + 1]);
    };
    for (const [m, pos] of found) add(m, pos);
    if (g.loose.size > before || !goesFar) return g.loose.size > before;
    for (const [m, pos] of found) {
      const text = m.src.slice(pos, m.tops[m.tops.lastIndexOf(pos) + 1]);
      for (const s of m.scope.values()) if (s.module === m && s.kind !== SK.Import && text.includes(s.name) && this.topAt(m, s.node.pos) >= 0) add(m, this.topAt(m, s.node.pos));
    }
    return g.loose.size > before;
  }

  withAnything(t: Type): Type {
    if (t.kind === TK.Array || t.cls?.isTuple === true) return this.types.array(this.types.any);
    return t.cls?.isBulky === true && t.cls!.targs.some(a => a.kind !== TK.Any) ? this.classOf(t.cls!.sym!, t.cls!.targs.map(() => this.types.any)) : t;
  }

  /** As the library has made it, with parts that the program keeps in another form */
  private holdsOpened(t: Type, seen: Type[]): boolean {
    if (t.kind < TK.Struct || seen.includes(t) || this.opened.size + this.types.guesses!.vague.size === 0) return false;
    seen.push(t);
    const c = t.kind === TK.Struct ? t.cls : null, isData = c?.sym === null && c!.resolved;
    const parts = t.kind === TK.Array ? [t.elem!] : t.kind === TK.Union ? t.members.slice() : isData ? c!.fields.map(f => f.type) : c?.isBulky === true ? c!.targs.slice() : [];
    const isOpened = (it: Type): boolean => it.kind === TK.Struct && it.cls!.sym === null && (it.cls!.isTuple ? this.opened.has(this.outline(it)) : this.isVague(it));
    return parts.some(part => (t.kind !== TK.Union || seen.length > 1) && (isOpened(part) || this.holdsOpened(part, seen)));
  }

  private readonly widening: Gc<Set<string>> = new Set<string>();

  /** How a value of an ordinary module is kept */
  placed(t: Type, isMade: boolean = false): Type {
    const g = this.types.guesses!, inner = t.kind === TK.Box ? t.elem! : this.types.owned(t);
    const holds = this.isMixed && this.holdsOpened(inner, []);
    const plain = this.isUntyped && (!this.isMixed || holds || this.hasOpened(inner)) ? this.withAnything(inner) : inner;
    if (plain !== inner) return this.placed(plain, isMade);
    if (this.isMixed && (inner.cls?.field("()") != null || (holds && inner.kind === TK.Struct))) return this.types.any;
    if (this.isBlurred(t) || (!isMade && this.isVague(inner) && (inner.cls === null || inner.cls.decl !== null || this.isMixed))) return this.types.any;
    if (g.shared.size === 0 && !g.sharesAll && !this.isMixed && g.bearers.size === 0 && g.listed.size === 0 && g.wider.size === 0 && g.sparse.size === 0 && !g.isBold) return t;
    const mended = t === inner && this.hasMisplacedParts(t) ? this.withPartsPlaced(t) : t;
    if (mended !== t) return this.placed(mended, isMade);
    const fields = g.isBold && t.kind === TK.Struct && t.cls!.isTuple ? t.cls!.fields.map(f => f.type) : [], mark = markOfTuple(fields);
    const lacks = (part: Type, key: string, none: Type): boolean => g.vacant.has(key) && part.kind !== TK.Any && !part.has(none.kind);
    if (fields.some((part, i) => lacks(part, mark + i, this.types.undef) || lacks(part, mark + "!" + i, this.types.nul))) {
      const wide = fields.map((part, i) => (g.vacant.has(mark + i) ? this.types.union2(part, this.types.undef) : part)).map((part, i) => (g.vacant.has(mark + "!" + i) ? this.types.union2(part, this.types.nul) : part));
      for (const part of wide) this.missed.add(part);
      return this.placed(this.shape(t.cls!.fields.map(f => f.name), wide, true, t.cls!.fields.map(f => f.optional)));
    }
    if (this.isSparse(t) && this.withHoles(t) !== t) return this.placed(this.withHoles(t), isMade);
    const holder = g.wider.size === 0 ? "" : this.nameOfHolder(inner), wider = this.widening.has(holder) ? undefined : g.wider.get(holder);
    if (wider !== undefined) {
      const all = during(this.widening, holder, () => {
        const wide = this.typeBy(wider);
        if (g.roomy.has(this.outline(wide))) for (const part of this.partsOf(wide)) this.missed.add(part);
        return this.partsOf(wide).every(part => part.kind !== TK.Never) ? this.placed(wide, isMade || wide.elem?.kind === TK.Any) : null;
      });
      if (all !== null) return all;
    }
    if (t.kind === TK.Struct && t.cls!.isTuple && g.listed.has(this.outline(t))) return this.placed(this.types.array(this.types.itemFor(t.cls!.fields.map(f => f.type))));
    if (t.kind === TK.Union && this.exact === 0 && g.untrue.has(textsIn(t))) return this.placed(this.types.union2(t, this.types.str));
    if (t.kind === TK.Union) return t.alias === "" && t.members.some(m => this.placed(m) !== m) ? this.types.union(t.members.map(m => this.placed(m))) : t;
    const alike = t.kind === TK.Class && t.cls!.sym !== null && g.bearers.size > 0 ? this.outline(t) : "";
    if (g.bearers.has(alike) && !this.facing.has(alike)) return during(this.facing, alike, () => this.types.union([t, ...g.bearers.get(alike)!.slice().map(r => this.placed(this.typeBy(r)))]))!;
    const outline = this.hasOwner(inner) ? this.outline(inner) : "";
    if (outline === "" || !(g.sharesAll || g.shared.has(outline) || g.bearers.has(outline) || (this.isMixed && this.withAnything(inner) === inner && (inner.kind === TK.Array || inner.cls?.isBulky === true)))) return t;
    if (!this.cells.has(outline)) this.cells.set(outline, []);
    const known = this.cells.get(outline)!, first = known.includes(inner) || this.holdsGuesses(inner, new Set<Type>()) ? inner : known.slice().find(other => this.types.sameShape(other, inner));
    if (first === undefined) known.push(inner);
    const cell = this.cellOf(first ?? inner, "");
    cell.cls!.isPlaced = true;
    if (isMade || !g.bearers.has(outline) || (inner.kind === TK.Struct && inner.cls!.decl === null) || this.facing.has(outline)) return cell;
    const all = during(this.facing, outline, () => this.types.union([cell, ...g.bearers.get(outline)!.slice().map(r => this.typeBy(r)).filter(other => g.mixed.has(outline) || this.canMeet(inner, other)).map(other => this.placed(other))]))!;
    this.borne?.unshift(this.inside(cell));
    return all;
  }

  private borne: Gc<Type[]> | null = null;

  /** What `n` names itself, of all that stands where it is written */
  meantBy(n: Node, at: Site): Type[] {
    const named: Gc<Type[]> = [], outer = this.borne;
    this.borne = named;
    try {
      this.resolve(n, at);
    } finally {
      this.borne = outer;
    }
    return named.slice();
  }

  /** Its numbers are of one kind with those of another collection only if the two meet. */
  private holdsGuesses(t: Type, seen: Set<Type>): boolean {
    if (seen.has(t)) return false;
    seen.add(t);
    const parts = t.kind === TK.Array ? [t.elem!] : t.cls?.isBulky === true ? t.cls!.targs.slice() : [];
    return this.guest === null && parts.some(part => [part, ...part.members].some(m => m.guess !== null || (m.cls?.isPlaced === true && this.holdsGuesses(this.inside(m), seen))));
  }

  /** Instances of one declaration are not taken for each other if their type arguments have nothing in common. */
  private canMeet(face: Type, other: Type): boolean {
    const a = face.cls, b = other.cls;
    if (a === null || b === null || a.sym !== null) return true;
    if (b.sym?.name === "$Record") return [...this.sortsIn(a).values()].every(wanted => meets(wanted, sortOf(b.targs[0])));
    if (a.decl !== b.decl || a.decl === null) return b.sym !== null || b.isTuple || [...this.sortsIn(a)].every(([name, wanted]) => meets(wanted, this.sortsIn(b).get(name) ?? Sort.All));
    const isVague = (t: Type): boolean => t.kind === TK.Any || t.kind === TK.Never || t.kind === TK.Shell, parts = (t: Type): Type[] => (t.kind === TK.Union ? t.members.slice() : [t]);
    const isPlain = (t: Type): boolean => t.kind < TK.Any || t.kind === TK.Str, meet = (x: Type, y: Type): boolean => (isPlain(x) || isPlain(y) ? this.outline(x) === this.outline(y) : true);
    for (let e: TypeEnv | null = a.env; e !== null; e = e.parent) {
      for (const [name, wanted] of e.names) {
        const given = b.env.get(name);
        if (given !== null && !isVague(wanted) && given.kind !== TK.Never && given.kind !== TK.Shell && !parts(given).some(x => parts(wanted).some(y => meet(x, y)))) return false;
      }
    }
    return true;
  }

  private readonly sorts = new Map<ClassInfo, Gc<Map<string, int>>>();

  /** By the text, since the fields may not be resolved yet */
  private sortsIn(c: ClassInfo): Gc<Map<string, int>> {
    if (!this.sorts.has(c)) {
      const all = new Map<string, int>();
      if (c.decl === null) for (const f of c.fields) all.set(f.name, sortOf(f.type));
      else for (const m of c.decl.list) if (m.c !== null && !m.has(F.IndexSig)) all.set(memberName(m), this.sortWritten(m.c, c.module!, c.env, 0));
      this.sorts.set(c, all);
    }
    return this.sorts.get(c)!;
  }

  private sortWritten(n: Node, m: Module, env: TypeEnv, depth: int): int {
    if (n.kind === K.TUnion) return n.list.reduce<int>((all, part) => all | this.sortWritten(part, m, env, depth), 0);
    if (n.kind === K.TLit) return n.a!.kind === K.Str ? Sort.Text : n.a!.kind === K.True || n.a!.kind === K.False ? Sort.Truth : n.a!.kind === K.Null ? 0 : Sort.Number;
    if (n.kind === K.TObject || n.kind === K.TArray || n.kind === K.TTuple || n.kind === K.TFunc) return Sort.Object;
    if (n.kind !== K.TRef || depth > 4) return Sort.All;
    const bound = env.get(n.str), plain = ["string", "number", "boolean", "undefined", "null"].indexOf(n.str);
    if (bound !== null) return sortOf(bound);
    if (plain >= 0) return plain < 3 ? 1 << plain : 0;
    const found = this.typeSym(n, m), s = found?.typeTwin ?? found;
    if (s === null || s.module.isLib) return Sort.All;
    return s.kind === SK.Class || s.kind === SK.Iface ? Sort.Object : s.kind === SK.Alias && s.node.targs.length === 0 ? this.sortWritten(s.node.a!, s.module, this.root, depth + 1) : Sort.All;
  }

  /** What is alike shares a class of cells. */
  private readonly cells = new Map<string, Gc<Type[]>>();

  /** The program's own. */
  isPlain(m: Module): boolean {
    return this.types.guesses !== null && !m.isLib && !m.trusted && !m.isForeign && m.origin === null && !(m.isOwn && this.usual !== null && this.guest === null);
  }

  isGuessedIn(m: Module): boolean {
    return this.isPlain(m) && this.types.guesses!.stage !== Stage.Plain;
  }

  private declaredNumber(t: Type, m: Module, n: Node): Type {
    if (!this.isGuessedIn(m) || this.shownNumbers.has(n)) return t;
    const g = this.types.guesses!.at(keyOfPlace(m.path, n.pos, -1), t.kind === TK.F64);
    g.isWritten ||= t.kind === TK.Int;
    return this.types.guessed(g);
  }

  /** The type of a place for which none is written, and which starts with a value of type `t`. */
  loosened(t: Type, m: Module, pos: i32, what: int): Type {
    const ts = this.types, wide = m.isOrdinary ? this.placed(ts.widen(t)) : ts.widen(t), number = wide.member(TK.F64) ?? wide.member(TK.Int);
    if (number?.enm != null && m.isUsual && ts.guesses?.untrue.has(textsIn(number!)) === true) return this.loosened(ts.union2(ts.filter(wide, each => each !== number), ts.int), m, pos, what);
    if (number?.kind === TK.Int && number!.enm === null && m.isUsual && this.guest === null && ts.guesses?.stage === Stage.Plain) return ts.union2(ts.filter(wide, each => each !== number), ts.f64);
    if (number === null || !this.isGuessedIn(m) || number.isRaw || number.enm !== null || number.open !== null) return wide;
    if (number.guess !== null && wide.members.some(each => each !== number && !each.isUnit())) return wide;
    const key = keyOfPlace(m.path, pos, what);
    const g = ts.guesses!.stage === Stage.Look ? ts.guesses!.at(key, number.kind === TK.F64 || m.hasOnlyNumbers) : ts.guesses!.places.get(key)?.root();
    if (g !== undefined && !g.isNumber && what !== -3 && what !== -6) g.isWritten ||= t.member(TK.Int)?.isSingleton() === false;
    const found = g !== undefined ? ts.guessed(g) : number;
    return wide === number ? found : ts.union2(ts.filter(wide, each => each !== number), found);
  }

  /** What `loosened` has given is final. */
  isSettled(m: Module, pos: i32, what: int): boolean {
    return this.types.guesses?.stage === Stage.Use && this.types.guesses!.places.get(keyOfPlace(m.path, pos, what))?.root().isNumber === true;
  }

  /** How a parameter that is declared like this is passed. */
  paramType(p: Node, at: Site): Type {
    let t = this.resolve(p.c!, at);
    if (p.has(F.Optional)) t = this.types.union2(t, this.types.undef);
    return isRef(p.c, "Own") ? t : this.types.borrowed(t);
  }

  /** A tuple, or an array for whatever else is written for the rest of the arguments */
  private listFor(t: Type): Type {
    const ts = this.types, lists = t.members.map(m => this.inside(m)).filter(m => m.kind === TK.Array), inner = (lists.length === t.members.length ? lists.find(m => lists.every(other => ts.isSubtype(other.elem!, m.elem!))) : undefined) ?? this.inside(t);
    if (inner.kind === TK.Array || inner.cls?.isTuple === true) return inner;
    const items = (m: Type): Type[] => (m.kind === TK.Array ? [m.elem!] : m.cls?.isTuple === true ? m.cls!.fields.map(f => f.type) : [ts.any]);
    return ts.array(ts.union((t.kind === TK.Union ? t.members.slice() : [t]).flatMap(m => items(this.inside(m)))));
  }

  signature(n: Node, ret: Node | null, at: Site, isOpen: boolean = false): Type {
    const params: Type[] = [], lapsed: int[] = [], isErased = this.isUntyped && at.module.isUsual && this.isErasedAt(at.module, n.pos);
    const own: boolean[] = [];
    let required = 0, hasRest = false;
    for (const p of n.list) {
      if (p.a!.kind === K.This) continue;
      const takesAll = this.isDoubtedAt(at.module, n, AS_FUNCTION), given = p.c === null && p.b !== null && !takesAll ? this.typeOfInitializer(p.b, at, true) : null;
      if (given !== null) params.push(this.types.union2(this.types.borrowed(given), this.types.undef)), own.push(false);
      if (given !== null) continue;
      if (p.c === null && !p.has(F.Rest) && this.guest === null) this.hints?.giveUpOn(at.module, p);
      const lacks = takesAll || (p.c === null && ((this.isMixed && at.module.isUsual) || (this.guest === null && at.module.path === this.libDir + "/usual/promise-more.ts")));
      if (lacks) params.push(p.has(F.Rest) ? this.types.borrowed(this.types.array(this.types.any)) : this.types.any), own.push(false), (hasRest = p.has(F.Rest));
      if (lacks) continue;
      if (p.c === null && this.guest === null) for (const other of n.list) if (other.c === null && other.b === null) this.hints?.askForVariable(at.module, other);
      if (p.c === null) this.fail("type", "This parameter needs a type", at.module, p.pos);
      if (p.has(F.Rest) && !at.module.seesMore) this.fail("unsupported", "A function with a rest parameter can only be called by its name", at.module, p.pos);
      const rest = p.has(F.Rest) ? this.restOf(p.c, at) : null;
      hasRest = rest?.kind === TK.Array;
      for (const t of rest === null ? [] : hasRest ? [rest] : rest.cls!.fields.map(f => f.type)) {
        params.push(this.types.borrowed(t));
        own.push(false);
        if (!hasRest && !t.has(TK.Undef)) required = params.length;
      }
      if (rest !== null) continue;
      let t = at.module.isUsual && this.guest === null && n.kind !== K.Func && isRef(p.c, "never") ? this.types.any : this.paramType(p, at);
      if ((n.kind === K.TFunc && this.lapsesAt(at.module, p.pos, 2, t).kind !== TK.Never) || (!t.isNumber() && this.lapsesAt(at.module, p.pos, 4, t).kind !== TK.Never) || (isErased && t.isCell())) lapsed.push(params.length);
      if (p.b !== null || lapsed.at(-1) === params.length || (isOpen && (t.isNumber() || t.kind === TK.Str || t.kind === TK.Bool) && !t.isWord64())) t = this.types.union2(t, this.types.undef);
      const isMixture = t.kind === TK.Union && p.c?.kind === K.TUnion && at.module.isUsual && this.guest === null;
      if (lapsed.at(-1) === params.length) t = this.types.union2(t, this.lapsesAt(at.module, p.pos, 4, t));
      if (isOpen && [t, ...t.members].every(m => m.kind === TK.Union || m.kind === TK.Str || m.kind === TK.Class || m.isNullish() || (isMixture && (m.kind === TK.Bool || (m.isNumber() && !m.isWord64()))))) t = this.types.union([t, this.types.undef, this.types.nul]);
      params.push(t);
      own.push(isRef(p.c, "Own") || p.has(F.ParamProp));
      if (p.b === null && !p.has(F.Optional) && (at.module.isUsual || isRef(p.c, "$Given") ? !t.has(TK.Undef) && t.kind !== TK.Any : t.kind !== TK.Undef)) required = params.length;
    }
    const keeps = this.isUntyped && (!this.isMixed || this.types.guesses!.keepsResults) && n.kind === K.TFunc && at.module.seesMore && ret?.kind === K.TRef && ret!.str === "void";
    const result = keeps ? this.types.any : ret === null ? this.types.undef : this.resultIn(ret, at), hasRoom = !result.isNumber() && !result.isUnit() && result.kind !== TK.Any && (this.lapsesAt(at.module, n.pos, 3, result).kind !== TK.Never || ((isOpen || isErased) && result.isCell()));
    const room = this.lapsesAt(at.module, n.pos, 3, result), made = this.types.fn(params, own, required, hasRoom ? this.types.union([result, this.types.undef, room]) : result, hasRest);
    if (hasRoom && room.has(TK.Null)) this.passing.leftOut.add(made.id + ":null");
    for (const i of lapsed) this.passing.leftOut.add(made.id + ":" + i);
    if (hasRoom) this.passing.leftOut.add(made.id + ":result"), this.missed.add(made.ret!);
    if (!at.module.isUsual) return made;
    if (!hasRest && params.length === n.list.length) note(this.passing.spelledAt, made, n.list.map(p => keyOfPlace(at.module.path, p.pos, 2)));
    if (ret !== null) note(this.passing.resultAt, made, [keyOfPlace(at.module.path, n.pos, 3)]);
    return made;
  }

  readonly passing = new Passing();

  /** Who has a function that does without an argument may not have it. */
  leaveOutArguments(): void {
    for (const [type, mask] of this.types.guesses!.isTimid ? [] : [...this.passing.lacking]) {
      const keys = this.passing.spelledAt.get(type)?.slice() ?? [], count = type.params.length;
      for (const [at, key] of keys.entries()) if (((mask >> at % count) & 1) !== 0 && at % count >= (this.passing.fewest.get(type) ?? count)) this.lapse(key, this.types.undef), (this.types.guesses!.isBold = true);
    }
    for (const [type, wanted] of [...this.passing.starved]) {
      const mask = wanted & (this.passing.spared.get(type) ?? 0);
      for (const [at, key] of (this.passing.spelledAt.get(type)?.slice() ?? []).entries()) if (((mask >> at % type.params.length) & 1) !== 0) this.lapse(key.slice(0, -1) + "4", this.passing.gettingNull.has(type) ? this.types.union2(this.types.undef, this.types.nul) : this.types.undef), (this.types.guesses!.isBold = true);
    }
    const g = this.types.guesses!;
    for (const name of [...this.passing.replacing]) if (this.passing.emptied.has(name) && g.vacant.size < g.vacant.add("~" + name).size) g.hasNewBearers = g.isBold = true;
    for (const type of [...this.passing.giving]) for (const key of this.passing.resultAt.get(type)?.slice() ?? []) this.lapse(key, this.passing.givingNull.has(type) ? this.types.nul : this.types.undef), (this.types.guesses!.isBold = true);
  }

  /** That a computed type comes out empty does not keep a function from returning. */
  resultIn(n: Node, at: Site): Type {
    const t = this.resolve(n, at);
    return t.kind === TK.Never && (n.kind !== K.TRef || n.targs.length > 0) && at.module.isUsual && !at.module.isLib ? this.types.any : t;
  }

  private matches(t: Type, pattern: Node, at: Site, env: TypeEnv): boolean {
    if (pattern.kind === K.TInfer) {
      env.names.set(pattern.str, t);
      return true;
    }
    const o = this.inside(t);
    if (o.kind === TK.Union && at.module.isUsual && (pattern.kind === K.TArray || (pattern.kind === K.TRef && pattern.targs.length > 0))) {
      return o.members.slice().every(m => {
        const before = new Map<string, Type>(env.names), fits = this.matches(m, pattern, at, env);
        for (const [name, found] of before) env.names.set(name, this.types.union2(found, env.names.get(name)!));
        return fits;
      });
    }
    if (pattern.kind === K.TFunc) return o.kind === TK.Fn && this.matches(o.ret!, pattern.a!, at, env);
    if (pattern.kind === K.TArray && o.cls?.isTuple === true) return this.matches(this.types.union(o.cls!.fields.map(f => f.type)), pattern.a!, at, env);
    if (isRef(pattern, "Pinned") && infers(pattern)) return o.isPinned() && this.matches(o.elem!, pattern.targs[0], at, env);
    if (isRef(pattern, "Lasting") && infers(pattern)) return o.isPart() && o.lasts && this.matches(this.types.array(o.elem!), pattern.targs[0], at, env);
    if (isRef(pattern, "object") && at.module.isUsual) return [t, ...t.members].every(m => m.kind === TK.Union || m.kind === TK.Any || (m.kind > TK.Str && m !== this.big));
    if (pattern.kind === K.TReadonly) return this.matches(t, pattern.a!, at, env);
    if (pattern.kind === K.TObject && at.module.isUsual && pattern.list.some(m => m.c?.kind === K.TInfer || isRef(m.c, "object")) && pattern.list.every(m => !m.has(F.IndexSig | F.CallSig | F.Method | F.Computed))) {
      if (o.cls !== null) this.resolveClass(o.cls);
      return pattern.list.every(m => [o.kind === TK.Str ? null : (o.cls?.field(m.a!.str) ?? null)].every(f => (f === null ? m.has(F.Optional) && m.c!.kind !== K.TInfer : (!f.optional || m.has(F.Optional)) && this.matches(f.type, m.c!, at, env))));
    }
    if (pattern.kind === K.TTuple && at.module.isUsual && o.cls?.isTuple === true && pattern.list.every(part => part.kind !== K.TOptional)) {
      const items = o.cls!.fields.map(f => f.type), rest = pattern.list.findIndex(part => part.kind === K.TRest), more = items.length - pattern.list.length + 1;
      if (rest < 0 ? more !== 1 : more < 0) return false;
      return pattern.list.every((part, i) => (i === rest ? this.matches(this.tuple(items.slice(i, i + more)), part.a!, at, env) : this.matches(items[rest >= 0 && i > rest ? i + more - 1 : i], part, at, env)));
    }
    if (pattern.kind === K.TArray) return o.kind === TK.Array && this.matches(o.elem!, pattern.a!, at, env);
    if (pattern.kind === K.TRef && pattern.targs.length > 0) {
      const s = this.typeSym(pattern, at.module);
      for (let c = o.cls; c !== null; c = c.base) {
        if (c.sym === s) return pattern.targs.every((a, i) => this.matches(c!.targs[i], a, at, env));
      }
      return false;
    }
    return at.module.isUsual ? this.hasFieldsOf(t, this.resolve(pattern, at), 0) : this.types.isSubtype(this.types.owned(t), this.resolve(pattern, at));
  }

  /** `a extends b`, as the type checker has it */
  private hasFieldsOf(a: Type, b: Type, depth: int): boolean {
    if (this.types.isSubtype(this.types.owned(a), b)) return true;
    if (a.kind === TK.Union) return a.members.every(m => this.hasFieldsOf(m, b, depth));
    if (b.kind === TK.Union) return b.members.some(m => this.hasFieldsOf(a, m, depth));
    const from = this.inside(a), to = this.inside(b);
    if (from.cls === null || from.kind === TK.Str || to.kind !== TK.Struct || to.cls!.sym !== null || to.cls!.isTuple || depth > 3) return false;
    for (const c of [from.cls!, to.cls!]) this.resolveClass(c);
    const named = to.cls!.fields.filter(g => !isReserved(g.name));
    return named.length > 0 && named.every(g => (from.cls!.field(g.name) === null ? g.optional : this.hasFieldsOf(from.cls!.field(g.name)!.type, g.type, depth + 1)));
  }

  private mayHaveFieldsOf(a: Type, pattern: Node, at: Site): boolean {
    const from = this.inside(a), isNarrower = (g: Type, f: Type): boolean => this.types.isSubtype(this.types.owned(g), f) || this.hasFieldsOf(this.types.nonNullish(f), g, 0);
    if (a.kind === TK.Union) return a.members.some(m => this.mayHaveFieldsOf(m, pattern, at));
    if (from.kind !== TK.Struct || pattern.list.some(m => m.has(F.IndexSig | F.CallSig | F.Method | F.Computed))) return false;
    return pattern.list.every(m => m.has(F.Optional) || [from.cls!.field(m.a!.str)].every(f => f !== null && (m.c!.kind === K.TInfer || isNarrower(this.resolve(m.c!, at), f.type))));
  }

  resolve(n: Node, at: Site): Type {
    if (at.module.written >= 0 && ((n.kind === K.TRef && n.targs.length > 0) || n.kind === K.TMapped || n.kind === K.TCond || n.kind === K.TIndexed)) return this.resolveOrAsk(n, at);
    if (!at.module.isForeign) return at.module.isOrdinary ? this.placedAsWritten(n, at) : this.resolveStrictly(n, at);
    try {
      return this.types.guesses === null ? this.resolveStrictly(n, at) : this.placed(this.resolveStrictly(n, at));
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      return this.types.any;
    }
  }

  private placedAsWritten(n: Node, at: Site): Type {
    const t = this.placed(this.resolveStrictly(n, at)), isGivenUp = (m: Type): boolean => this.inside(m).kind === TK.Struct && this.inside(m).cls!.decl === null && this.isVague(this.inside(m));
    return this.isDoubted(t) || ((n.kind === K.TTypeof || n.kind === K.TIndexed) && this.guest === null && [t, ...t.members].some(isGivenUp)) ? this.types.any : t;
  }

  private resolveOrAsk(n: Node, at: Site): Type {
    try {
      return at.module.isOrdinary ? this.placedAsWritten(n, at) : this.resolveStrictly(n, at);
    } catch (e) {
      if (e instanceof Failure) this.hints!.askForType(at.module, n);
      throw e;
    }
  }

  private resolveStrictly(n: Node, at: Site): Type {
    const ts = this.types;
    switch (n.kind) {
      case K.TRef:
        return n.str === "void" && at.module.isUsual && ts.guesses?.keepsResults === true ? ts.any : this.reference(n, at);
      case K.TUnion: {
        const also = at.module.isUsual && ts.guesses!.untrue.size > 0 && ts.guesses!.untrue.has(keyOfPlace(at.module.path, n.pos, -1)) ? ts.bool : ts.never;
        const written = ts.union([...n.list.map(m => this.part(m, at)), also]), isAnyNumber = at.module.isUsual && this.exact === 0 && ts.guesses!.untrue.has(rangeIn(written));
        const all = isAnyNumber ? ts.union2(ts.filter(written, m => m.kind !== TK.Int), this.declaredNumber(ts.f64, at.module, n)) : written, functions = all.members.filter(m => m.kind === TK.Fn);
        if (at.module.isOrdinary && all.members.filter(m => m.kind === TK.Struct || m.kind === TK.Class).length > 1) this.mustBeOne(all);
        const lists = at.module.isOrdinary ? all.members.filter(m => this.inside(m).kind === TK.Array && this.inside(m).elem!.kind === TK.Fn) : [];
        if (lists.length > 1) this.widenFor(lists[0], lists[1]);
        return functions.length > 1 && at.module.isOrdinary ? ts.union([...all.members.filter(m => m.kind !== TK.Fn), this.oneFunction(functions)]) : all;
      }
      case K.TInter: {
        if (!at.module.isUsual) return this.resolve(n.list[0], at);
        const some = n.list.filter(part => (part.kind !== K.TObject || part.list.length > 0) && !isRef(part, "ThisType")), all = this.meeting(some.map(part => this.resolve(part, at)), n, at);
        return some.length < n.list.length ? ts.nonNullish(all) : all;
      }
      case K.TTypeof: {
        if (at.module.isUsual && !at.module.scope.has(n.str) && this.makerFor(n.str) !== null) return this.familyOf(this.makerFor(n.str));
        const isStrict = !at.module.isUsual && !at.module.isOrdinary && !n.str.includes("."), s = isStrict || (at.module.isOrdinary && this.takesConstructors) ? this.typeSym(n, at.module) : null;
        if (isStrict && s?.kind === SK.Class) return this.staticType(s!);
        return s?.kind === SK.Class && s!.module.isOrdinary && !n.str.includes(".") ? (this.guest === null ? this.familyOf(s) : ts.any) : this.typeByTrial(n, at);
      }
      case K.TArray:
        return this.listOf(this.part(n.a!, at), at.module.isUsual && !n.has(F.Rest));
      case K.TReadonly:
        return this.resolve(n.a!, at);
      case K.TOptional:
        return ts.union2(this.resolve(n.a!, at), ts.undef);
      case K.TTuple:
        if (n.list.some(m => m.kind === K.TRest || (m.kind === K.TOptional && at.module.isOrdinary))) return ts.array(ts.union(n.list.map(m => (m.kind === K.TRest ? this.itemOfRest(m.a!, at) : this.resolve(m.kind === K.TOptional && at.module.isOrdinary ? m.a! : m, at)))));
        return this.shape(n.list.map((_, i) => String(i)), n.list.map(m => this.resolve(m, at)), true, n.list.map(m => m.kind === K.TOptional));
      case K.TFunc:
        if (n.has(F.Ctor) && at.module.isOrdinary && this.takesConstructors) return this.guest === null ? this.metaMaking(this.resolve(n.a!, at)) : ts.any;
        if (n.targs.length > 0 && at.module.isOrdinary) return this.signature(n, n.a, new Site(at.module, this.bounds(n, at), at.self));
        return this.signature(n, n.a, at);
      case K.TObject:
        if (n.list.length === 0 && at.module.isUsual && this.guest !== null) return ts.any;
        if (at.module.isUsual && this.guest === null && n.pos >= at.module.written && at.module.written >= 0 && ["name", "message", "stack", "cause"].every((name, i) => n.list.some(m => memberName(m) === name && m.has(F.Optional) === i > 1))) return this.classOf(this.lib("Error"), []);
        return this.objectType(n, n.str || at.module.src.slice(n.pos, Math.min(n.end, n.pos + 40)), at.module, at.env);
      case K.TLit: {
        const l = n.a!;
        if (l.kind === K.Str) return ts.strLit(l.str);
        if (l.kind === K.True) return ts.yes;
        if (l.kind === K.False) return ts.no;
        if ((l.kind === K.Unary ? l.a! : l).kind === K.BigInt && at.module.isUsual && this.big !== null) return this.big;
        return this.numberType(this.evaluate(at.module, l, null) ?? NaN);
      }
      case K.TPred:
        return n.has(F.Asserts) ? ts.undef : ts.bool;
      case K.TThis:
        return at.self!.type!;
      case K.TKeyof: {
        const of = this.inside(this.resolve(n.a!, at));
        if (of.sym?.kind === SK.Enum) return ts.union(of.sym!.node.list.map(m => ts.strLit(m.str)));
        if (of.kind === TK.Any || of.cls?.isBulky === true) return ts.str;
        return ts.union(this.fieldsIn(of, n, at).map(f => ts.strLit(f.name)));
      }
      case K.TIndexed: {
        const whole = this.resolve(n.a!, at), k = this.resolveExactly(n.b!, at);
        const part = (t: Type): Type => {
          const o = this.inside(t), isOpen = o.cls?.sym?.name === "$Record" && n.a!.kind === K.TRef && at.env.get(n.a!.str) !== null && k.lit;
          if (isOpen) this.missed.add(ts.union2(o.cls!.targs[0], ts.undef));
          if (isOpen) return ts.union2(o.cls!.targs[0], ts.undef);
          if (o.elem !== null || o.kind === TK.Any || o.kind === TK.Static || o.cls?.isBulky === true) return o.elem ?? this.valueOf(o, n, at);
          const isWanted = (f: Field): boolean => (o.cls!.isTuple ? !k.isSingleton() || String(k.lo) === f.name : ts.isSubtype(ts.strLit(f.name), k));
          const found = this.fieldsIn(o, n, at).filter(isWanted);
          return found.length === 0 && at.module.isUsual && [k, ...k.members].some(m => m.lit && m.kind === TK.Str) ? ts.any : ts.union(found.map(f => f.type));
        };
        return whole.kind === TK.Union ? ts.union(whole.members.map(part)) : part(whole);
      }
      case K.TCond: {
        const t = this.resolveExactly(n.a!, at);
        if (t.kind === TK.Any && at.module.isUsual && (this.types.guesses!.vague.size > 0 || (n.a!.kind === K.TRef && at.env.get(n.a!.str) !== null && !at.module.isLib))) return t;
        if (at.module.isUsual && hasTemplate(n.b!)) return ts.any;
        if (at.module.isUsual && this.guest === null && (n.b!.kind === K.TReadonly ? n.b!.a! : n.b!).kind === K.TTuple && [t, ...t.members].some(m => this.inside(m).kind === TK.Array)) return ts.any;
        const each = t.kind === TK.Union && n.a!.kind === K.TRef && at.env.get(n.a!.str) !== null ? t.members.slice() : [t];
        const isGiven = (part: Node): boolean => (part.kind === K.TIndexed ? isGiven(part.a!) : part.kind === K.TRef && at.env.get(part.str) !== null);
        const decide = (m: Type): Type => {
          const env = new TypeEnv(at.env);
          if (each.length > 1) env.names.set(n.a!.str, m);
          const fits = this.matches(m, n.b!, at, env);
          if (!fits && at.module.isUsual && this.guest === null && !m.lit && (m.kind === TK.Str || m === ts.f64) && isGiven(n.a!) && [n.b!, ...n.b!.list].some(part => part.kind === K.TLit)) return ts.any;
          if (!fits && at.module.isUsual && this.guest === null && n.b!.kind === K.TObject && isGiven(n.a!) && this.mayHaveFieldsOf(m, n.b!, at)) return ts.any;
          return this.resolve(fits ? n.c! : n.d!, new Site(at.module, env, at.self));
        };
        const mayBeGuessed = n.a!.kind === K.TIndexed && t.kind === TK.Union && t.has(TK.Undef) && at.module.isUsual && ts.guesses!.partial.size + ts.guesses!.vacant.size > 0;
        return ts.union([...each.map(decide), ...(mayBeGuessed ? [decide(ts.filter(t, m => m.kind !== TK.Undef))] : [])]);
      }
      case K.TMapped: {
        if (n.has(F.Computed) && at.module.isUsual) return ts.any;
        const over = at.module.isUsual && n.a!.kind === K.TKeyof && n.a!.a!.kind === K.TRef ? at.env.get(n.a!.a!.str) : null, lists = over === null ? [] : over.kind === TK.Union ? over.members.slice() : [over];
        if (lists.length > 0 && lists.every(m => this.inside(m).kind === TK.Array || this.inside(m).cls?.isTuple === true)) return ts.union(lists.map(m => this.placed(this.mappedList(n, m, at))));
        const keys = this.resolveExactly(n.a!, at);
        const each = keys.kind === TK.Union ? keys.members.slice() : keys.kind === TK.Never ? [] : [keys];
        if (at.module.isUsual && !this.areFew(keys)) {
          const env = new TypeEnv(at.env);
          env.names.set(n.str, keys);
          return this.recordOf(this.resolve(n.b!, new Site(at.module, env, at.self)));
        }
        const model = n.a!.kind === K.TKeyof ? this.inside(this.resolve(n.a!.a!, at)).cls : null;
        const optional = each.map(k => at.module.isUsual && (n.has(F.Optional) || model?.field(k.str)?.optional === true));
        if (each.some(k => isTaken(k.str))) this.fail("unsupported", "This key is not supported", at.module, n.pos);
        const types = each.map((k, i) => {
          const env = new TypeEnv(at.env);
          env.names.set(n.str, k);
          const t = this.resolve(n.b!, new Site(at.module, env, at.self));
          return n.has(F.Optional) || optional[i] ? ts.union2(t, ts.undef) : t;
        });
        return this.shape(
          each.map(k => k.str),
          types,
          false,
          optional,
        );
      }
      default:
        this.fail("type", "This kind of type is not supported", at.module, n.pos);
    }
  }

  private mappedList(n: Node, list: Type, at: Site): Type {
    const ts = this.types, item = (over: Type, key: Type): Type => {
      const env = new TypeEnv(at.env);
      env.names.set(n.a!.a!.str, over).set(n.str, key);
      return this.resolve(n.b!, new Site(at.module, env, at.self));
    };
    const c = this.inside(list).cls;
    if (c !== null) return this.tuple(c.fields.map((_, i) => item(list, this.numberType(i))));
    const elem = this.inside(list).elem!, each = elem.kind === TK.Union ? elem.members.slice() : elem.kind === TK.Never ? [] : [elem];
    return ts.array(ts.union(each.map(m => item(ts.array(m), ts.f64))));
  }

  /** A function value has one instance: its type parameters stand for all that they can. */
  bounds(n: Node, at: Site): TypeEnv {
    const env = new TypeEnv(at.env);
    for (const p of n.targs) env.names.set(p.str, this.types.any);
    for (const p of n.targs) if (p.a !== null && !(p.a.str === "Copy" && this.lookup(at.module, "Copy") === null)) env.names.set(p.str, this.resolve(p.a!, new Site(at.module, env, at.self)));
    return env;
  }

  /** What takes the arguments of each of them */
  private oneFunction(all: Type[]): Type {
    const ts = this.types, plain = (f: Type): int => f.params.length - (f.hasRest ? 1 : 0), item = (f: Type): Type => this.shapeOfRest(f).elem!;
    const hasRest = all.some(f => f.hasRest), count = all.map(plain).reduce<int>((a, b) => (hasRest ? Math.min(a, b) : Math.max(a, b)), plain(all[0])), params: Type[] = [];
    const merged = (parts: Type[]): Type => {
      const u = ts.union(parts), functions = u.members.filter(m => m.kind === TK.Fn);
      return functions.length > 1 ? ts.union([...u.members.filter(m => m.kind !== TK.Fn), this.oneFunction(functions)]) : u;
    };
    for (let i = 0; i < count; i++) params.push(merged(all.map(f => (i < f.params.length ? f.params[i] : ts.undef))));
    if (hasRest) params.push(ts.borrowed(ts.array(merged(all.flatMap(f => [...f.params.slice(count, plain(f)).map(t => ts.owned(t)), ...(f.hasRest ? [item(f)] : [])])))));
    const results = all.map(f => f.ret!), required = all.reduce<int>((least, f) => Math.min(least, f.required), count);
    return ts.fn(params, params.map((_, i) => all.some(f => f.own.at(i) === true)), required, merged(results), hasRest);
  }

  private itemOfRest(n: Node, at: Site): Type {
    const item = (t: Type): Type => {
      const all = this.inside(t);
      if (all.kind === TK.Union) return this.types.union(all.members.map(item));
      if (all.kind === TK.Any || all.kind === TK.Never) return all;
      return all.elem ?? (all.cls?.isTuple === true ? this.types.union(all.cls!.fields.map(f => f.type)) : this.fail("type", "This is no array", at.module, n.pos));
    };
    return item(this.resolve(n, at));
  }

  /** `A & B` */
  private meeting(parts: Type[], n: Node, at: Site): Type {
    const ts = this.types, first = parts.at(0) ?? ts.any, isObject = (t: Type): boolean => t.kind !== TK.Union && this.inside(t).kind === TK.Struct;
    if (parts.length < 2) return first;
    const either = parts.findIndex(t => t.kind === TK.Union && t.members.every(m => isObject(m) || m.isUnit()));
    if (either >= 0) return ts.union(parts[either].members.filter(isObject).map(m => this.meeting(parts.map((t, i) => (i === either ? m : t)), n, at)));
    if (this.inside(first).kind !== TK.Struct) return first;
    if (parts.some(t => t.kind === TK.Any)) return ts.any;
    const branded = parts.find(t => this.inside(t).kind <= TK.Str || this.inside(t).kind === TK.Array || this.inside(t).cls?.isTuple === true);
    if (branded !== undefined) return branded;
    if (parts.some(t => this.isRecordClass(this.inside(t).cls))) return this.placed(this.recordOf(ts.union(parts.flatMap(t => (this.isRecordClass(this.inside(t).cls) ? [this.inside(t).cls!.targs[0]] : this.fieldsIn(t, n, at).map(f => ts.nonNullish(f.type)))))));
    const fields = parts.flatMap(t => [...this.fieldsIn(t, n, at), ...this.inside(t).cls!.fields.filter(f => isOfSymbol(f.name))]), isTag = (f: Field): boolean => f.type.isSingleton() && !f.type.isUnit();
    if (fields.some(f => isTag(f) && fields.some(g => g.name === f.name && isTag(g) && g.type !== f.type))) return ts.never;
    const grows = (t: Type): boolean => this.inside(t).cls!.field(MORE) !== null && fields.every(f => f.optional || this.inside(t).cls!.field(f.name) !== null || ts.guesses!.added.has(f.name));
    return ts.union([this.placed(this.like(fields.filter((f, i) => fields.findLastIndex(g => g.name === f.name) === i), f => f.optional)), ...parts.filter(grows).map(t => this.placed(this.inside(t)))]);
  }

  private shapeOfRest(f: Type): Type {
    return this.inside(f.params[f.params.length - 1]);
  }

  private objectFields(c: ClassInfo, n: Node, at: Site, into: Field[]): void {
    for (const parent of n.list2) {
      const p = this.resolveStrictly(parent, at).cls;
      if (p === null || p.sym !== null || p.isPlaced) this.hints?.askForInterface(at.module, n);
      if (p === null) this.fail("type", "Cannot extend this", at.module, parent.pos);
      this.resolveClass(p);
      if (p.isIface && !c.isIface) this.objectFields(c, p.decl!, new Site(p.module!, p.env, p), into);
      for (const f of p.fields.filter(it => it.name !== ORDER && it.name !== MORE)) {
        const copy = new Field(f.name, f.type, c);
        copy.readonly = f.readonly;
        copy.optional = f.optional;
        into.push(copy);
      }
    }
    for (const member of n.list) {
      if (member.has(F.Method) && c.isIface) continue;
      if (member.has(F.IndexSig)) this.fail("type", "Use a Map in place of an index signature", at.module, member.pos);
      if (isOfLibrary(memberName(member)) || ((member.a?.kind === K.Str ? isTaken(member.a!.str) : isReserved(memberName(member))) && !member.a!.str.startsWith("@@") && (member.pos < at.module.written || at.module.written < 0))) this.fail("unsupported", "This key is not supported", at.module, member.pos);
      let t = this.resolve(member.c!, at);
      const before = member.has(F.Method) && at.module.isOrdinary ? n.list.slice(0, n.list.indexOf(member)).some(m => memberName(m) === memberName(member)) : false;
      if (before) t = this.oneFunction([into.find(o => o.name === memberName(member))!.type.member(TK.Fn)!, t]);
      if (member.has(F.Optional)) t = this.types.union2(t, this.types.undef);
      const f = new Field(memberName(member), t, c);
      f.readonly = member.has(F.Readonly) && this.types.guesses?.writable.has(f.name) !== true && !(at.module.isUsual && !at.module.isLib && this.guest === null);
      f.optional = member.has(F.Optional);
      const old = into.findIndex(o => o.name === f.name);
      if (old >= 0) into[old] = f;
      else into.push(f);
    }
  }

  /** A hint leaves out what TypeScript does not expect, and the program does. */
  declaredBy(d: Node, at: Site): Type | null {
    if (d.c === null) return null;
    const t = this.asHoled(this.resolve(d.c, at), at.module, d.pos), isTold = at.module.isUsual && at.module.written >= 0 && d.c.pos >= at.module.written, value = d.b?.kind === K.As ? d.b!.a : d.b;
    return isTold && (value?.kind === K.OptChain || ((value?.kind === K.Dot || value?.kind === K.Index) && value!.has(MAY_MISS))) ? this.types.union2(t, this.types.undef) : t;
  }

  /** The type of a field or global that has only an initializer. Null if it takes lowering to find out. */
  typeOfInitializer(n: Node, at: Site, expected: boolean): Type | null {
    const ts = this.types;
    switch (n.kind) {
      case K.Str:
      case K.Template:
        return ts.str;
      case K.True:
      case K.False:
        return ts.bool;
      case K.As:
        return n.b === null ? null : this.resolve(n.b, at);
      case K.New: {
        if (n.a!.kind !== K.Ident) return null;
        const typed = this.typedIn(at.module, n.a!.str);
        if (typed !== null) return at.module.isOrdinary ? this.placed(typed) : typed;
        const s = this.lookup(at.module, n.a!.str);
        if (s === null || s.kind !== SK.Class || s.node.targs.length !== n.targs.length) return null;
        const targs = n.targs.map(a => this.resolve(a, at));
        const made = s.name === "Array" && s.module.isLib ? ts.array(targs[0]) : this.classOf(s, targs);
        return at.module.isOrdinary ? this.placed(made) : made;
      }
      case K.Dot: {
        if (n.a!.kind === K.This) return at.self?.field(n.str)?.type ?? null;
        const s = n.a!.kind === K.Ident ? this.lookup(at.module, n.a!.str) : null;
        return s !== null && s.kind === SK.Enum ? this.enumOf(s).type : null;
      }
      case K.Call:
        return this.declaredResult(n.a!, at);
      default: {
        const v = this.evaluate(at.module, n, null);
        return v === null || !expected ? null : this.loosened(this.numberType(v), at.module, n.pos, -2);
      }
    }
  }

  private declaredResult(callee: Node, at: Site): Type | null {
    if (callee.kind === K.Ident) {
      const s = this.lookup(at.module, callee.str);
      if (s === null && this.guest !== null && at.module.isUsual && callee.str.startsWith("set")) return this.types.any;
      if (s === null || s.kind !== SK.Func || s.node.b === null || mentions(s.node.b, s.node.targs.map(t => t.str))) return null;
      return this.resolve(s.node.b, new Site(s.module, s.env ?? this.root, null));
    }
    const receiver = callee.kind === K.Dot ? this.typeOfInitializer(callee.a!, at, false) : null;
    const owner = receiver === null || receiver.kind !== TK.Class ? null : this.declarer(receiver.cls!, callee.str);
    const method = owner?.members.get(callee.str)?.b ?? null;
    if (owner === null || method === null || method.b === null || method.targs.length > 0) return null;
    return this.resolve(method.b, new Site(owner.module!, owner.env, owner));
  }

  private readonly unfolding: (Node | null)[] = [];

  resolveClass(c: ClassInfo): void {
    if (c.resolved || c.resolving) return;
    c.resolving = true;
    this.underWay++;
    this.unfolding.push(c.decl);
    const facing = this.guest === null ? [...this.facing] : [];
    for (const name of facing) this.facing.delete(name);
    try {
      this.resolveFields(c);
    } catch (e) {
      if (e instanceof Wanted && e.fields.at(0)?.owner === c) throw e;
      c.resolving = c.resolved = false;
      c.fields.length = 0;
      throw e;
    } finally {
      for (const name of facing) this.facing.add(name);
      this.unfolding.pop();
      this.underWay--;
    }
    if (c.sym === null && c.isValue && c.module!.isOrdinary && this.mergesShapes() && !this.isVague(c.type!)) this.firstAlike(c.type!);
  }

  private resolveFields(c: ClassInfo): void {
    const decl = c.decl!;
    const at = new Site(c.module!, c.env, c), open = new Wanted(decl, at, "");
    if (decl.kind !== K.Class) {
      const fields: Field[] = [];
      this.objectFields(c, decl, at, fields);
      if (at.module.isOrdinary && this.types.guesses!.frozen.has(this.outline(c.type!))) for (const f of fields) f.readonly = true;
      c.order.length = 0;
      for (const f of fields) c.order.push(f.name);
      const g = this.types.guesses, mark = g === null || c.isIface || (!at.module.seesMore && fields.every(f => f.readonly)) || g.ordered.size + g.partial.size + g.vacant.size + g.extended.size === 0 ? null : keyOfNames(c.order);
      for (const f of fields) if (mark !== null && g!.vacant.has(mark + "." + f.name) && f.type.kind !== TK.Never && !f.type.has(TK.Undef)) (f.meant = f.type.isNumber() ? f.type : null), (f.type = this.types.union2(f.type, this.types.undef)), this.reckoning.add("." + f.name);
      for (const f of fields.filter(it => mark !== null && (g!.partial.has(mark) || g!.vacant.has(mark + "?" + it.name)))) (f.meant = f.type.isNumber() ? f.type : null), this.reckoning.add("." + f.name), (f.optional = true), (f.type = this.types.union2(f.type, this.types.undef));
      for (const f of fields) if (mark !== null && g!.vacant.has(mark + "!" + f.name) && f.type.kind !== TK.Never && !this.types.isSubtype(this.types.nul, f.type)) (f.meant ??= f.type), (f.type = this.types.union2(f.type, this.types.nul)), this.reckoning.add("." + f.name);
      if (mark !== null && g!.ordered.has(mark)) fields.push(new Field(ORDER, this.types.str, c)), (fields[fields.length - 1].optional = true);
      if (mark !== null && g!.extended.has(mark)) fields.push(new Field(MORE, this.typeOfMore(), c)), (fields[fields.length - 1].optional = true);
      fields.sort((a, b) => (a.name < b.name ? -1 : 1));
      for (const f of fields) {
        f.index = c.fields.length;
        c.fields.push(f);
        if (this.underWay > 1 && at.module.isUsual) this.passing.early.push(f);
      }
      this.shareKeys(c);
    } else {
      const base = c.base;
      if (base !== null) {
        this.resolveClass(base);
        for (const f of base.fields) c.fields.push(f);
        for (const f of base.ghosts) c.ghosts.push(f);
        c.tail = base.tail;
        c.tailParam = base.tailParam;
        c.tailLeast = base.tailLeast;
        c.tailLength = base.tailLength;
      }
      if (this.types.guesses?.extended.has(keyOfPlace(at.module.path, decl.pos, 0)) === true) this.addField(c, MORE, this.typeOfMore()).optional = true;
      const ctor = c.members.get("constructor");
      if (ctor !== undefined) {
        if (c.tail !== null) this.fail("class", "A class that inherits a Tail cannot have a constructor", at.module, ctor.pos);
        for (const p of ctor.b!.list) {
          if (!p.has(F.ParamProp) || (at.module.isOrdinary && c.field(p.a!.str) !== null)) continue;
          let t = p.c !== null ? this.resolve(p.c, at) : p.b === null ? null : this.typeOfInitializer(p.b, at, true);
          if (t === null) this.hints?.askForVariable(at.module, p), this.fail("type", "This parameter needs a type", at.module, p.pos);
          if (p.has(F.Optional)) t = this.types.union2(t, this.types.undef);
          const lapses = this.lapsesAt(at.module, p.pos, 1, t), f = this.classField(c, p.a!.str, this.types.union2(t, lapses), p);
          f.isParameter = true;
          if (lapses.kind !== TK.Never) (f.meant = t), this.reckoning.add("." + f.name);
        }
      }
      const isLate = (m: Node): boolean => at.module.isOrdinary && m.kind === K.Member && m.has(F.Declare) && !m.has(F.Static) && c.field(memberName(m)) === null && this.declarer(c, "get " + memberName(m)) === null && (!at.module.isUsual || this.changed.has(memberName(m)) || this.setFirst.has(memberName(m)));
      for (const member of [...decl.list.filter(m => !isLate(m)), ...decl.list.filter(isLate)]) {
        if (member.kind === K.Member && (isRef(member.c, "Ghost") || isRef(member.c, "Hinted"))) this.ghost(c, member, this.resolve(member.c!, at));
        if (member.kind !== K.Member || isRef(member.c, "Hinted") || (member.flags & (F.Getter | F.Setter | F.Method | F.Static)) !== 0 || (member.has(F.Declare) && !isLate(member))) continue;
        if (member.has(F.Abstract) && c.promised.has(memberName(member))) continue;
        const inherited = at.module.isOrdinary && member.b !== null && !memberName(member).startsWith("#") ? c.field(memberName(member)) : null;
        if (inherited !== null) c.again.set(inherited, member.b!);
        if (inherited !== null || this.isEmptiedBy(member, c)) continue;
        let t = member.c !== null ? this.asHoled(this.resolve(member.c, at), at.module, member.pos) : member.b === null ? null : this.typeOfInitializer(member.b, at, true);
        const isOpen = t === null && member.b !== null && at.module.isUsual;
        if (isOpen) t = this.types.never;
        if (t === null) this.fail("type", "This field needs a type", at.module, member.pos);
        if (at.module.isUsual && (member.b?.kind === K.New || member.b?.kind === K.Call) && this.isStream(c.base)) this.types.guesses!.unset.add(keyOfPlace(at.module.path, member.pos, 0));
        const isUnset = at.module.isUsual && !isOpen && this.types.guesses!.unset.has(keyOfPlace(at.module.path, member.pos, 0));
        if (isUnset && (member.has(F.Optional) || t.has(TK.Undef) || t.kind === TK.Any)) this.types.guesses!.unset.add(keyOfPlace(at.module.path, member.pos, 1));
        if (member.has(F.Optional) || isUnset) t = this.types.union2(t, this.types.undef);
        const lapses = isOpen ? this.types.never : this.lapsesAt(at.module, member.pos, 1, t);
        const f = this.classField(c, memberName(member), this.types.union2(t, lapses), member);
        f.readonly &&= !isUnset;
        if (isUnset || lapses.kind !== TK.Never) (f.meant = isUnset ? this.types.filter(t, m => m.kind !== TK.Undef) : t), this.reckoning.add("." + f.name);
        f.init = member.b;
        if (isOpen) open.fields.push(f), (f.isUntold = true);
        if (isRef(member.c, "Tail")) this.makeTail(c, f, ctor, member);
      }
    }
    for (const [name, m] of at.module.isOrdinary && decl.kind === K.Class ? c.members : new Map<string, Node>()) {
      if (!this.types.guesses!.reassigned.has(keyOfPlace(at.module.path, decl.pos, 0) + name)) continue;
      if (m.has(F.Optional)) this.fail("unsupported", "An optional method cannot be assigned to", at.module, m.pos);
      if (m.b!.b === null || m.b!.targs.length > 0) this.hints?.askForResult(at.module, m.b!), this.fail("infer", "A method that is assigned to needs a return type", at.module, m.pos);
      this.addField(c, "own " + name, this.types.union2(this.signature(m.b!, m.b!.b, at), this.types.undef)).optional = true;
    }
    if (decl.kind === K.Class && c.base === null && this.types.guesses?.freezable.has(keyOfPlace(at.module.path, decl.pos, 0)) === true) this.addField(c, FROZEN, this.types.union2(this.types.yes, this.types.undef)).optional = true;
    if (c === this.staged && c.tail !== null) this.fail("class", "No field can follow a Tail, and stages add fields", at.module, decl.pos);
    if (c === this.staged) this.addField(c, "$final", this.types.range(0, 65535)).readonly = true;
    if (decl.kind === K.Class) this.checkOverrides(c);
    c.resolving = false;
    c.resolved = true;
    if (c.isGuessed && (c.fields.some(f => !this.types.isCopy(f.type)) || this.wordsIn(c, []) > 16) && this.thaw(c.type!)) this.fail("class", c.name + " cannot be copied", at.module, decl.pos);
    if (!c.isValue) {
      for (const f of c.fields) {
        if (f.owner === c && this.types.holdsView(f.type)) {
          this.blame(f.type);
          this.fail(
            "view-in-heap",
            "Field '" + f.name + "' holds a view, and an instance of class " + c.name + " can outlive what it views",
            at.module,
            decl.pos,
          );
        }
      }
    }
    if (open.fields.length > 0) throw open;
  }

  /** What replaces an inherited member is of the same kind. */
  /** The interfaces that a class says it implements */
  private readonly implemented = new Set<Node>();

  private noteImplemented(n: Node, m: Module): void {
    if (m.scope.get(n.str)?.from?.isLib === true) return;
    const s = this.typeSym(n, m), decl = (s?.typeTwin ?? s)?.node, body = decl?.kind === K.TypeAlias ? decl!.a! : decl;
    if (body === undefined || this.implemented.has(body)) return;
    this.implemented.add(body);
    for (const parent of body.list2) this.noteImplemented(parent, s!.module);
  }

  private readonly accessors = new Map<Node, Gc<Node[]>>();

  /** An abstract field takes no room: where it is depends on the class that declares it for good. */
  private writeAccessors(m: Module): void {
    const isField = (n: Node): boolean => n.kind === K.Member && !n.has(F.Getter | F.Setter | F.Method | F.Static | F.Computed | F.Declare);
    for (const s of m.scope.values()) {
      if (s.kind !== SK.Class) continue;
      const fields = [...s.node.list.filter(isField), ...(s.node.list.find(n => n.has(F.Ctor))?.b?.list.filter(p => p.has(F.ParamProp)) ?? [])];
      for (const f of fields) {
        let promised: Node | null = f.has(F.Abstract) ? f : null;
        for (let at: Sym | null = s, depth = 0; promised === null && at !== null && at.kind === SK.Class && depth < 50; at = at.node.a === null ? null : this.superclass(at.node.a, at.module), depth++) {
          promised = at.node.list.find(n => isField(n) && n.has(F.Abstract) && n.a!.str === f.a!.str) ?? null;
        }
        if (promised?.c != null) this.accessors.set(f, accessorsOf(f.a!.str, promised!.c!, f === promised, f).slice(0, promised!.has(F.Readonly) ? 1 : 2));
      }
    }
  }

  private promise(c: ClassInfo, name: string, field: Node): void {
    const made = this.accessors.get(field);
    if (made === undefined || (!field.has(F.Abstract) && this.declarer(c.base!, "get " + name)?.members.get("get " + name)!.has(F.Abstract) !== true)) return;
    for (const accessor of made) c.members.set((accessor.has(F.Getter) ? "get " : "set ") + name, accessor);
    c.promised.add(name);
  }

  private checkOverrides(c: ClassInfo): void {
    const has = (at: ClassInfo | null, name: string): boolean => at !== null && this.declarer(at, name) !== null;
    const refuse = (name: string, why: string): never => this.fail("class", "'" + name + "' " + why, c.module!, c.decl!.pos);
    for (const f of [...c.fields, ...c.ghosts]) {
      if (f.owner.promised.has(f.name) && this.declarer(c, "get " + f.name) === f.owner) continue;
      if (has(c, f.name) || has(c, "get " + f.name) || has(c, "set " + f.name)) refuse(f.name, "is a field as well as a method or an accessor");
    }
    for (const name of c.members.keys()) {
      const isAccessor = name.startsWith("get ") || name.startsWith("set ");
      const other = (name.startsWith("get ") ? "set " : "get ") + name.slice(4);
      if (isAccessor && has(c.base, other) && !c.members.has(other) && !this.declarer(c, other)!.members.get(other)!.has(F.Abstract)) refuse(name.slice(4), "needs its getter and its setter again");
      if (isAccessor ? has(c, name.slice(4)) : has(c, "get " + name) || has(c, "set " + name)) refuse(name, "is a method as well as an accessor");
    }
    for (let at = c.isAbstract ? null : c.base; at !== null; at = at.base) {
      for (const name of at.members.keys()) if (this.declarer(c, name)!.members.get(name)!.has(F.Abstract) && this.declarer(c, name)!.members.get(name)!.b!.a === null) refuse(name, "is abstract");
    }
  }

  private ghost(c: ClassInfo, member: Node, t: Type): void {
    const isHint = isRef(member.c, "Hinted"), isNought = t.kind === TK.Bool ? member.b?.kind === K.False : t.kind === TK.Int && t.lo <= 0 && t.hi >= 0 && member.b?.kind === K.Num && member.b.num === 0;
    if (isHint && (!isNought || member.has(F.Static) || this.guest !== null)) this.fail("class", "What is Hinted is '= 0' or '= false', and not of a guest", c.module!, member.pos);
    if ((!isHint && !member.has(F.Declare)) || !member.has(F.Readonly) || c.isValue) this.fail("class", "A Ghost is a field of a class with 'declare readonly'", c.module!, member.pos);
    if (t.isSingleton() || c.field(memberName(member)) !== null) this.fail("class", "A Ghost needs a name of its own, and more than one value", c.module!, member.pos);
    const f = new Field(memberName(member), t, c);
    f.index = -1;
    f.key = this.newKey(c.name + "." + f.name);
    f.readonly = f.isGhost = true;
    f.isHint = isHint;
    c.ghosts.push(f);
  }

  private readonly setFirst = new Set<string>();

  /** A field that is declared again without a value loses the one that it has. */
  private isEmptiedBy(member: Node, c: ClassInfo): boolean {
    const f = c.module!.isUsual && this.guest === null && !memberName(member).startsWith("#") ? c.field(memberName(member)) : null;
    if (f?.owner.module?.isLib === true) return isSetAtOnce(c.decl!, f!.name);
    if (f === null || f.decl === null || f.owner === c) return false;
    if (!f.type.has(TK.Undef) && f.type.kind !== TK.Any) {
      this.lapse(keyOfPlace(f.owner.module!.path, f.decl.pos, 1), this.types.undef);
      this.fail("class", "A field cannot be declared again", c.module!, member.pos);
    }
    const nothing = new Node(K.Ident, member.pos);
    nothing.str = "undefined";
    c.again.set(f, nothing);
    return true;
  }

  /** Else the room would show what the list has. */
  private movesInOnce(s: Sym): boolean {
    const [room, maker] = [s.node.list.at(0), s.node.list.at(1)], steps = maker?.b?.a?.list.map(it => it.a).filter(it => it?.kind !== K.Str) ?? [];
    const isRoom = (n: Node | null | undefined): boolean => n?.kind === K.Dot && n.a!.kind === K.This && n.str === room!.a!.str;
    const isFilled = steps.length === 3 && steps[1]?.kind === K.Assign && isRoom(steps[1]!.a) && steps[1]!.b!.kind === K.Array && steps[1]!.b!.list.every(it => it.kind === K.Ident);
    const isRight = s.node.list.length === 2 && room!.op === T.Private && isFilled && steps[2]?.kind === K.Call && steps[2]!.a!.str === "lodge" && isRoom(steps[2]!.list.at(1));
    if (!isRight) this.fail("class", "What Lodges has a private field, and a constructor that calls super, fills the field and calls lodge", s.module, s.node.pos);
    return true;
  }

  private classField(c: ClassInfo, name: string, t: Type, n: Node): Field {
    if (c.tail !== null) this.fail("class", "No field can follow a Tail", c.module!, n.pos);
    if (c.field(name) !== null) this.fail("class", "A field cannot be declared again", c.module!, n.pos);
    const f = this.addField(c, name, t);
    const isMoved = c.module!.isLib && this.guest === null && ((name === "$items" || name === "$bytes") && this.words.has("detaches()") || (this.usual !== null && c.name === "SystemError"));
    f.readonly = c.isGuessed || (n.has(F.Readonly) && !isMoved && !(c.module!.isOrdinary && (this.isRedefined(c.decl!, name) || this.types.guesses?.writable.has(name) === true || (this.asksJs(c.module!) && this.changed.has(name)))));
    f.optional = n.has(F.Optional);
    f.decl = n;
    const [written, where] = this.asWritten(n.c, c.module!);
    f.isPinned = isRef(written, "Inline") && (written!.targs.length === 1 || isRef(this.asWritten(written!.targs[0], where)[0], "Lasting"));
    if (f.isPinned && (!f.readonly || f.optional || this.guest !== null)) this.fail("class", "This has to be a readonly field that is always there, and not of a guest", c.module!, n.pos);
    if (f.isPinned) this.pinnedFields.set(f.key, f);
    return f;
  }

  /** What the alias `n` stands for. */
  private asWritten(n: Node | null, m: Module): [Node | null, Module] {
    const found = n?.kind === K.TRef ? this.typeSym(n!, m) : null, s = found?.typeTwin ?? found;
    return s?.kind === SK.Alias ? this.asWritten(s!.node.a, s!.module) : [n, m];
  }

  pinnedFields = new Map<i32, Field>();
  private pins = new Map<Type, i32>();
  private readonly pinKeys = new Set<i32>();

  private outlined = new Map<string, Gc<Type[]>>();

  private pinsLike(outline: string | null): Type[] {
    return outline === null ? [...this.pins.keys()] : [...(this.outlined.get(outline) ?? []), ...(this.outlined.get("") ?? [])];
  }

  /** What effects call all places in which a `t` stays. */
  pinKey(t: Type): i32 {
    let key = this.pins.get(t);
    if (key !== undefined) return key;
    const outline = this.types.outlineOf(t);
    for (const other of this.pinsLike(outline)) if (this.types.sameShape(other, t)) key = this.pins.get(other);
    key ??= this.newKey(this.types.lent(t).toString());
    this.pins.set(t, key);
    if (!this.outlined.has(outline ?? "")) this.outlined.set(outline ?? "", []);
    this.outlined.get(outline ?? "")!.push(t);
    this.pinKeys.add(key);
    return key;
  }

  isPinKey(key: i32): boolean {
    return this.pinKeys.has(key);
  }

  /** The key of what `step` leads to from all that `key` stands for, if that has a key of its own. */
  pinnedIn(key: i32, step: i32): Field | null {
    return this.pinKeys.has(key) ? (this.pinnedFields.get(step) ?? null) : null;
  }

  /** The constructor says `this.f = fixed(n, v)`, where `n` is one of its parameters. */
  private makeTail(c: ClassInfo, f: Field, ctor: Node | undefined, member: Node): void {
    const least = member.c!.targs.at(1);
    c.tailLeast = least?.kind === K.TLit && least!.a!.kind === K.Num ? least!.a!.num | 0 : 0;
    if (least !== undefined && (c.tailLeast < 1 || c.tailLeast > 16)) this.fail("type", "The least length of a Tail is a number from 1 to 16", c.module!, member.pos);
    f.isTail = true;
    c.tail = f;
    for (const s of ctor?.b!.a!.list.slice() ?? []) {
      const e = s.a;
      if (s.kind !== K.Expr || e!.kind !== K.Assign || e!.op !== T.Assign || e!.a!.kind !== K.Dot || e!.a!.a!.kind !== K.This || e!.a!.str !== f.name) continue;
      const call = e!.b!;
      if (call.kind !== K.Call || call.a!.kind !== K.Ident || call.list.length !== 2 || call.list[0].kind !== K.Ident) continue;
      if (this.lookup(c.module!, call.a!.str) !== this.lib("fixed")) continue;
      c.tailParam = ctor!.b!.list.findIndex(p => p.a!.str === call.list[0].str && p.b === null && !p.has(F.Optional | F.Rest));
      c.tailSetter = e;
    }
    if (c.tailParam >= 0) c.tailLength = this.fieldSetFrom(c, ctor!.b!, ctor!.b!.list[c.tailParam].a!.str);
    if (c.tailParam < 0 || f.type.kind !== TK.Fixed || f.type.name !== "" || !f.readonly || f.init !== null || c.isValue) {
      this.fail("class", "A Tail is a readonly Fixed that the constructor sets to fixed(parameter, value)", c.module!, member.pos);
    }
  }

  /** The constructor starts with `super(..., name, ...)`, which puts it in a readonly field. */
  private fieldSetFrom(c: ClassInfo, ctor: Node, name: string): Field | null {
    const call = ctor.a!.list[0].a;
    const inherited = c.base?.members.get("constructor");
    if (call === null || call.kind !== K.Call || call.a!.kind !== K.Super || inherited === undefined) return null;
    const i = call.list.findIndex(e => e.kind === K.Ident && e.str === name);
    const p = i < 0 ? undefined : inherited.b!.list.at(i);
    if (p === undefined || !p.has(F.Readonly) || call.list.some(e => e.kind !== K.Ident) || inherited.b!.a!.list.length > 0) return null;
    const f = c.field(p.a!.str)!;
    return f.type.kind === TK.Int ? f : null;
  }

  /** The class that declares `name`, looking from `c` upwards. */
  declarer(c: ClassInfo, name: string): ClassInfo | null {
    for (let at: ClassInfo | null = c; at !== null; at = at.base) if (at.members.has(name)) return at;
    return null;
  }
}
