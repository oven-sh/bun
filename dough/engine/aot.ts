"use dough";
import { Pledges } from "../compiler/pledges.ts";
// usage: aot <root> <host.ts> <out.c> [--embed] [--profile=file]... file[|strict]...
// Compiles the host, and with it a copy of the interpreter for each function of the files.
import { check, collectGarbage, environment, flat, getenv, isPreserved, Launch, preserve, sys, together } from "dough";
import { Lines, serveFrom, serveLines } from "../bun/net/lines.ts";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { K, Node } from "../compiler/ast.ts";
import { dump } from "../compiler/dump.ts";
import { Facts } from "../compiler/facts.ts";
import { Ask, Effect, WHOLE_OR_MISSING } from "../compiler/flow.ts";
import { Inliner } from "../compiler/inline.ts";
import { Fn, Op, Var } from "../compiler/ir.ts";
import { detached, memoryAtHand, prepareToBeCopied, sleep, yieldMemory } from "dough";
import { Staff, standBack } from "../bun/net/lines.ts";
import { comeBack, respect, respectedClaim } from "../bun/net/processors.ts";
import { admission, sweep } from "./aot-admission.ts";
import { processors } from "../compiler/verdict.ts";
import { checksEarly } from "../compiler/ahead.ts";
import { mayGetStuck } from "../compiler/jam.ts";
import { Late } from "../compiler/late.ts";
import { stampOf } from "../compiler/outline.ts";
import { cut, Piece } from "../compiler/pieces.ts";
import { build, Job, Order, Product, Workers } from "../compiler/pipeline.ts";
import { echoes } from "../compiler/echo.ts";
import { effort } from "../compiler/versions.ts";
import { trust } from "../compiler/memory.ts";
import { Program } from "../compiler/program.ts";
import { Reach } from "../compiler/reach.ts";
import { doubts, EXTRA, Form, TINY } from "../compiler/specialize.ts";
import { withMark } from "../compiler/residual.ts";
import { MARKED, Stages } from "../compiler/stages.ts";
import { makeAccessors, makeFiller, makeTable } from "../compiler/tables.ts";
import { isAwkward, Subject, Template, Thing } from "../compiler/template.ts";
import { ClassInfo, OF_GUEST, TK, Type } from "../compiler/types.ts";
import { Mistakes } from "../compiler/mutate.ts";
import { Copies } from "../compiler/verify-copy.ts";
import { keepsOut, Vocabulary } from "../compiler/vocabulary.ts";
import { Specializer, tighten, typeOfKinds } from "../compiler/versions.ts";
import { othersWritten, positionAt, registersRead, terrainOf, writesFirst } from "./foresee-forms.ts";
import { areMany, FITTED, Fitting, kindsOf, NamePlan, ORDINARY, Site, strangers, upTo } from "./aot-fitting.ts";
import { Chained, Customs } from "./aot-customs.ts";
import { Kinds } from "./aot-kinds.ts";
import { Numbers } from "./aot-numbers.ts";
import { Access, Family, Layout, Layouts } from "./aot-layouts.ts";
import { knowPatterns, literalOf, patternMarked, promisedOf, openMatchers, specializePatterns, worthIt } from "./aot-regexp.ts";
import { awaitProcessor, load, setNiceness, warden } from "./aot-load.ts";
import { alertTranslator, endOf, Past, putTranslatorInImage, startTranslator, tells, Tools, Tuning } from "./aot-batches.ts";
import { finder, placeIn } from "./aot-finder.ts";
import { Session } from "./aot-session.ts";
import { compileModules, wordsOfModules, Workshop } from "./aot-wasm.ts";
import * as E from "./index.ts";
import { learnPrimitives, Visitors } from "./aot-guests.ts";
import { Kept } from "./aot-kept.ts";
import { compileBuiltin, installHost, storage } from "./host/builtins.ts";
import { seekGlobalsOfTests } from "./host/test-globals.ts";
import { compilers } from "./host/translated.ts";
import stamp from "./host/js/stamp.txt" with { type: "text" };
import { namesOfSources } from "./host/sources.ts";
import { supplyStubs } from "./host/guests.ts";
import { writeBooks } from "./aot-books.ts";
import { sealCompiler, unpackCompiler } from "./aot-carried.ts";
import { unitAt, useTable } from "./host/compiled.ts";
import { compileWithoutRunning, forgetChangedFiles, formerTexts, ownTexts, sourcesRead, supplyFormerTexts, supplyPrint } from "./host/loader.ts";
import { installShell, resolvePath } from "./shell.ts";

const OF_TEXTS = "charCodeAt charAt codePointAt substring substr split startsWith endsWith replace toLowerCase toUpperCase trim match indexOf slice".split(" ");
let allIsBrisk = false;
const TEXT_METHODS = "length charCodeAt charAt codePointAt indexOf lastIndexOf slice substring substr split startsWith endsWith includes replace "
  .concat("replaceAll toString toFixed toLowerCase toUpperCase trim trimStart trimEnd concat match localeCompare padStart padEnd repeat at valueOf")
  .split(" ");

class Offer {
  /** Of what inherits from it, or 0. */
  ancestry = 0;

  constructor(
    readonly kind: E.Settled,
    readonly value: number,
    /** What a profile calls the block of which it is the whole. */
    readonly block: string = "",
  ) {}
}

const blocks = new Map<string, string>();

function sameBlock(name: string): string {
  const other = blocks.get(name);
  return other === undefined ? name : sameBlock(other);
}

class BriefThing extends Thing {
  constructor(private readonly kinds: number) {
    super();
    this.isAtHome = true;
  }

  field(name: string): number {
    return name === "kinds" ? this.kinds : NaN;
  }

  closure(name: string): ClassInfo | null {
    return null;
  }

  part(name: string): Thing | null {
    return null;
  }
}

const briefs = new Map<number, Thing>();

function briefOf(kinds: number): Thing {
  if (!briefs.has(kinds)) briefs.set(kinds, new BriefThing(kinds));
  return briefs.get(kinds)!;
}

class Known {
  place = 0;
  constructor(
    /** The same for all that come to the same value. */
    readonly name: string,
    readonly kind: E.Settled,
    readonly value: number,
    readonly bits: u32,
  ) {}
}

class Asked {
  constructor(
    readonly name: string,
    readonly from: E.From,
    readonly parent: int,
    readonly index: int,
    readonly key: string,
    readonly known: Known,
    readonly bit: u32,
  ) {}
}

const enum Last {
  Generation,
  Function,
  Call,
  Layout,
  Copy,
  Places,
}

/** The numbers that earlier additions have used up. */
let after: int[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

/** By kind, and then by name. */
const places = new Map<string, Gc<Map<string, int>>>();

function placeFor(table: string, name: string): int {
  if (!places.has(table)) places.set(table, new Map<string, int>());
  const all = places.get(table)!;
  if (!all.has(name)) all.set(name, all.size + 1);
  return all.get(name)! + (TABLES.includes(table) ? after[Last.Places + TABLES.indexOf(table)] : 0);
}

const TABLES = ["knownScopes", "knownClosures", "knownNatives", "knownObjects", "knownSymbols", "knownTexts", "knownInts", "knownDoubles", "knownShapes", "knownStages", "knownValues", "knownBlocks", "knownCaches", "paths", "chains"];
function hasRoomIn(table: string): boolean {
  return (places.get(table)?.size ?? 0) + after[Last.Places + TABLES.indexOf(table)] < E.roomInTable(TABLES.indexOf(table)) - 1;
}

export const relied = new Map<Fn, string>();
export const watched = new Set<E.Variable>();
/** The program is running, and gets copies a few at a time. */
let session: Session | null = null;
/** It has begun to serve. Until then it does over what has been planned for the addition that the program has loaded. */
let isLive = false;
const inherited = new Set<int>();
/** A session can go on from this addition. */
let isOpenEnded = false;
/** What it has found out the hard way: promises that were broken, needs that were not met. And what copies assign to without a word. */
export const gone = new Set<int>();
export const refused = new Set<string>();
export const unwatched = new Set<E.Variable>();

function isGone(bits: u32): boolean {
  let found = false;
  if (gone.size > 0) pledges.each(bits | 0, promise => void (found ||= gone.has(promise)));
  return found;
}

export function isCrowded(): boolean {
  return TABLES.some(table => (places.get(table)?.size ?? 0) > (table === "knownNatives" ? E.DOORS : E.ROOM_IN_TABLES) - 4096) || scopes.size > E.ROOM_IN_TABLES - 4096;
}

/** As it is now, if copies may know of it. */
function usable(g: Guest | null | undefined): Guest | null {
  const now = byId.get(g?.id ?? 0);
  return now?.isPlanned === true ? now : null;
}
const scopes = new Map<E.StaticScope, int>();
/** How many there have been, up to two, and the promise that it stays one. */
export const made = new Map<E.ScopeInfo, int>();
const once = new Map<E.ScopeInfo, u32>();

export function bitFor(name: string): u32 {
  return (E.FIRST_PROMISE + placeFor("promises", name)) >>> 0;
}

let pledges = new Pledges();
let haste: number = 1;

function isSetOnce(v: E.Variable): boolean {
  return v.writes === 1 && ((!v.scope.allCaptured && !E.watching.isLazy) || v.kind === E.BindingKind.Const);
}

/** Of a need: without what tells the imports of a variable apart. */
function inGeneral(name: string): string {
  return name.startsWith("s") ? name.split("@").slice(0, 2).join("@") : name;
}

function lastingOf(v: E.Variable | undefined): E.Lasting {
  return v === undefined || v.isElusive || !isSetOnce(v) ? E.Lasting.No : v.getsOwnFunction ? E.Lasting.OwnFunction : E.Lasting.Value;
}

function staysAlone(info: E.ScopeInfo): u32 {
  if (!once.has(info)) once.set(info, bitFor("once " + once.size));
  return once.get(info)!;
}

function unite(a: u32, b: u32): u32 {
  return pledges.unite(a | 0, b | 0) >>> 0;
}

export const LARGE = Number(getenv("DOUGH_LARGE") ?? 600) | 0;
const WORTH = Number(getenv("DOUGH_WORTH") ?? 4000000);
export const fitting = new Fitting();
let fits = false;
let journal = "";

/** A cache that belongs to no instruction. */
class Extra {
  constructor(
    readonly pc: int,
    /** What it is used like. */
    readonly op: E.Op,
    readonly key: string,
  ) {}
}

class ListedCase {
  constructor(
    readonly layout: Layout,
    readonly count: int,
    readonly first: int,
  ) {}
}

const MOST_LISTED = 24;
/** For a loop over what a caller may know the length of. */
const FEW_ROUNDS = 12;
const MOST_ROUNDS = 130;
const SHORT_NATIVES = "imul floor ceil round trunc abs min max sqrt fround clz32 charCodeAt push getInt32 getUint32 setInt32 setUint32 getUint8 setUint8".split(" ");
const BY_NAME = 1 << 30;
const CHEAP: [E.Op, E.Op][] = [
  [E.Op.Mov, E.Op.SetScoped],
  [E.Op.GetGlobal, E.Op.SetGlobal],
  [E.Op.Add, E.Op.Mod],
  [E.Op.Shl, E.Op.Not],
  [E.Op.TypeOf, E.Op.InstanceOf],
  [E.Op.StrictEqI, E.Op.SetProp],
  [E.Op.GetElem, E.Op.GetElem],
  [E.Op.Return, E.Op.ReturnUndefined],
];
/** It is never -0. */
const enum Sum {
  No,
  OrText,
  Yes,
}

const OF_DOUBLES = "sin cos tan asin acos atan atan2 sinh cosh tanh sqrt cbrt hypot exp log log2 log10 fround".split(" ");
const planned = new Map<string, int>();
const plansByName: NamePlan[] = [];

function startsWithDigit(text: string): boolean {
  return text !== "" && text.charCodeAt(0) >= 48 && text.charCodeAt(0) <= 57;
}

function upToCount(count: int): int[] {
  const all: int[] = [];
  for (let i = 0; i < count; i++) all.push(i);
  return all;
}

export class Guest extends Subject {
  id = 0;
  isPlanned: boolean = !isLive;
  /** How many times as often something has to run to be worth trouble in its copies. */
  haste: number = 1;
  isLenient = false;
  patience: number = Number(getenv("DOUGH_PATIENT") ?? Infinity);
  /** Of the profile. */
  edition = 0;
  /** The promise that it does not get other needs before these have been met. */
  needsAreMet: u32 = 0;
  kinds: int[] = [];
  /** The origins of the classes that the last kinds stand for. */
  readonly classes: number[] = [];
  /** By position. Null stands for the others. */
  readonly called = new Map<int, Gc<(Guest | null)[]>>();
  counts: int[] = [];
  /** What all instructions came to while it was counted, and its share of that. */
  whole: number = 0;
  share: number = 0;
  hadCopy = false;
  /** The counts are guesses. */
  isForeseen = false;
  /** In the run that had the most. */
  calls = 0;
  isTooLarge = false;
  isPutOff = false;
  /** For the elements that an array is going to get. */
  readonly rooms = new Map<int, int>();
  given: int[] = [];
  /** A bit for each number of arguments. */
  counted: i32 = 0;
  readonly met = new Map<int, int>();
  readonly inMaps = new Set<int>();
  readonly lengths = new Map<int, int>();
  /** By position. */
  readonly accesses = new Map<int, Gc<Access[]>>();
  /** By cache. */
  readonly plans = new Map<int, Gc<int[]>>();
  readonly open = new Set<int>();
  /** The caches that have seen functions with another `call` or `apply`. */
  readonly otherCalls = new Set<int>();
  readonly meets = new Map<int, int>();
  readonly facets = new Map<int, int>();
  /** The promise that `only` depends on, or 0. */
  private onlyIf: u32 = 0;
  /** Where its closure is found, if it has but one. */
  only = 0;
  /** By position: what the profiles agree on, and what is made of it. */
  readonly offered = new Map<int, Offer>();
  readonly known = new Map<int, Known>();
  readonly singles = new Map<int, int>();
  readonly needs: string[] = [];

  constructor(readonly code: E.Code) {
    super();
  }

  name(): string {
    return "js " + this.code.name;
  }

  bailsWith(): int {
    return E.Op.Bail;
  }

  size(): int {
    return this.code.ops.length;
  }

  private usesThis: boolean | null = null;
  private executed = -1;

  weight(): int {
    const { starts, ops } = this.code;
    if (!this.isProfiled() || WORTH === 0) return ops.length;
    if (this.executed < 0) this.executed = starts.reduce<int>((sum, pc, i) => sum + (this.kinds[pc] === 0 ? 0 : (starts.at(i + 1) ?? ops.length) - pc), 0);
    return this.executed;
  }

  unit(i: int): int {
    return this.code.ops[i];
  }

  registers(): int {
    return this.code.registers + 3;
  }

  field(name: string): number {
    const c = this.code;
    switch (name) {
      case "pending":
        return 0;
      case "id":
        return this.id;
      case "isProgram":
        return Number(c.isProgram);
      case "canStop":
        return Number(c.isResumable);
      case "isSingle":
        return Number(c.isSingle);
      case "neverYields":
        return Number(c.neverYields);
      case "keySign":
        return c.keySign;
      case "isPlain":
        return Number(c.isPlain);
      case "firstStage":
        return this.field("lastStage") === 0 ? 0 : this.ownFamily()!.inOrder[0].stage;
      case "lastStage":
        return this.ownFamily()?.final?.stage ?? 0;
      case "isWanted":
        return this.ownFamily()?.final?.wanted ?? 0;
      case "usesThis":
        return Number((this.usesThis ??= c.starts.some(pc => this.op(pc) === E.Op.This || this.op(pc) === E.Op.StrictThis)));
      case "placeOfThis": {
        const at = c.starts.find(pc => this.op(pc) === E.Op.This || this.op(pc) === E.Op.StrictThis);
        return at !== undefined && this.unit(at + 1) < c.locals ? this.unit(at + 1) : this.registers();
      }
      case "usesNewTarget":
        return Number(c.starts.some(pc => c.ops[pc] === E.Op.NewTarget));
      case "only":
        return this.only;
      case "isSampled":
        return Number((isLive || isOpenEnded) && this.isProfiled() && this.code.kind === E.Kind.Normal);
      case "handsAside":
        return Number(!c.needsArguments && this.registers() <= E.MOST_HANDED);
      case "onlyIf":
        return this.onlyIf;
      case "needsAreMet":
        return this.needsAreMet;
      case "opensIf":
        return unite(this.onlyIf, this.needsAreMet === 0 ? 0 : this.needsAreMet + 1);
      case "opensOnceReady":
        return unite(this.onlyIf, this.needsAreMet);
      case "hasFields":
        return Number(c.hasFields);
      case "kind":
        return c.kind;
      case "needsElement":
        return Number(c.needsElement);
      case "takesBound":
        return Number(!this.isProfiled() || this.lengths.size > 0);
      case "takesNatives":
        return Number(c.takesNatives && (!this.isProfiled() || this.calledNatives.size > 0));
      case "isReady":
        return Number(this.needs.length === 0);
      case "isDerived":
        return Number(c.isDerived);
      case "isConstructor":
        return Number(c.isConstructor);
      case "isBase":
        return Number(c.isBase);
      case "registers":
        return c.registers;
      case "parameters":
        return c.parameters;
      case "locals":
        return c.locals;
      case "constantCount":
        return this.loadedConstants();
      case "cacheCount":
        return c.cacheCount;
      case "passed":
        return this.passed();
      case "needsArguments":
        return Number(c.needsArguments);
      case "isStrict":
        return Number(c.isStrict);
      default:
        return NaN;
    }
  }

  /** That of its instances, if they all get the same class. */
  private ownFamily(): Family | null {
    const mark = " " + E.nameOfCode(this.code) + " ";
    const all = (this.givenLayouts.get(0)?.slice() ?? []).filter(l => l !== null && l.parent === null && (l.family.ancestry + " ").startsWith(mark));
    return all.length === 1 && all[0]!.isFitted && all[0]!.family.final !== null ? all[0]!.family : null;
  }

  private loadedConstants(): int {
    let count = this.code.constants.length;
    while (count > 0 && this.constant(count - 1) !== undefined) count--;
    return count;
  }

  private scopeAt(pc: int, holes: boolean): int {
    const info = this.code.at.scopes.get(pc)!;
    if (info.names.length > 8) return 0;
    return holes ? info.names.reduce<int>((bits, _, i) => (info.initial[i] === E.TDZ ? bits | (1 << i) : bits), 0) : info.names.length + 1;
  }

  inner(i: int): Subject | null {
    const g = usable(byCode.get(this.code.functions[i]));
    return g?.hasRun() === true ? g : null;
  }

  element(field: string, i: int): number {
    if (field === "handlers") return this.code.handlers[i];
    if (field === "reentered") return Number(isOpenEnded || this.reentries().includes(i));
    if (field === "looksUp") return Number(isLive && (this.lookouts ??= this.findLookouts()).has(i));
    if (field === "twinOf") return this.code.twinOf[i];
    if (field === "reckons") return this.numbers().at(i);
    if (field === "callsNative") return Number(this.callsNative(i));
    if (field === "varies") return Number(this.varies(i));
    if (field === "assigned") return this.globalAt(i) === 0 ? 0 : (terrainOf(this.code).loop[i] < 0 ? 1 : 2) + (lexical.has(this.globalAt(i)) ? 4 : 0);
    if (field === "listers") return this.op(i) === E.Op.GetElem && this.met.get(i) === E.Met.Name ? this.listerFor(i) + 1 : 0;
    if (field === "literals") return this.literalAt(i);
    if (field === "picks") return Number(this.picks(i));
    if (field === "typed") return this.met.has(i) ? 0 : kinds!.expectedAt(this.code, i);
    if (field === "chains") return this.chains.get(i)?.place ?? 0;
    if (field === "links") return this.chains.get(i)!.leads.length - 1;
    if (field === "compared") return this.chains.get(i)!.compared;
    if (field === "nearest") return this.chains.get(i)!.nearest;
    if (field === "leads") return this.chains.get(i >> 8)!.leads[i & 255];
    if (field === "paths") return this.paths.get(i) ?? 0;
    if (field === "delegates" && this.op(i) === E.Op.GetProp && this.tableOf(this.cacheAt(i)).listsGetters) return 1;
    if (field === "delegates") return Number(this.accesses.get(i)?.some(a => a.way === E.Way.Getter || a.way === E.Way.Setter) === true);
    if (field === "likely" || field === "possibly") return this.usualAt(i, field === "likely" ? 0 : 1);
    if (field === "likelySerial" || field === "possiblySerial") return E.usual[this.usualAt(i, field === "likelySerial" ? 0 : 1)].serial;
    if (field === "bits" && this.code.at.changes.has(i)) return Number(this.code.at.changes.get(i)!.scope.func === null || watched.has(this.code.at.changes.get(i)!));
    if (field === "met" && this.met.get(i) === E.Met.Name && this.op(i) === E.Op.GetElem && this.numbers().keyAt(i) === E.Met.Enumerated) return E.Met.Name | E.Met.Enumerated;
    if (field === "met" && this.met.get(i) === E.Met.Name && this.inMaps.has(i)) return E.Met.Name | E.Met.InMap;
    if (field === "met") return (broken & E.INDEXED_PROTOS) !== 0 ? E.Met.Other : (this.met.get(i) ?? (this.isProfiled() ? E.Met.Other : this.numbers().keyAt(i)));
    if (field === "metIfCut") return this.element("met", i) | (this.missesWholes(i) ? E.Met.Whole : 0);
    if (field === "metInside") return this.element("met", i) - (this.mayEnd.has(i) && this.element("met", i) === (E.Met.Element | E.Met.End) ? E.Met.End : 0);
    if (field === "lengths") return 0 + ((this.lengths.get(i) ?? 0) % E.VARIES);
    if (field === "sizes" || field === "holes") return this.scopeAt(i, field === "holes");
    if (field === "listing") return this.listings.has(i) ? E.listingAt(this.code, this.op(i) as E.Op, i) : 0;
    if (field === "listings") return this.listings.get(i)?.length ?? 0;
    if (field === "listed") return this.listed(i);
    if (field === "originals") return E.originalFor(E.listingAt(this.code, this.op(i) as E.Op, i)).serial;
    if (field === "omitted") return this.constantIn(i >> 5, this.code.ops[(i >> 5) + 3] + (i & 31));
    if (field === "lasting") return lastingOf(this.code.at.reads.get(i));
    if (field === "singles") return this.singles.get(i) ?? 0;
    if (field === "guards") return this.guards.get(i) ?? 0;
    if (field === "tallies") return Number((isLive && this.op(i) === E.Op.PushScope) || (made.get(this.code.at.changes.get(i)?.scope.info ?? this.code.at.scopes.get(i)!) ?? 0) < 2);
    if (field === "places" && this.singles.has(i - 1)) return this.code.at.uses.get(i - 1)!.v.scope.info!.names.length;
    const known = this.known.get(i);
    if (field === "settled") return known?.kind ?? 0;
    if (field === "places") return known!.place;
    if (field === "values") return known!.value;
    if (field === "bits") return known?.bits ?? 0;
    if (field === "rooms" && (this.op(i) === E.Op.NewArray || this.op(i) === E.Op.Inner)) return this.rooms.get(i) ?? 0;
    if (field === "rooms" && this.op(i) === E.Op.NewObject) return roomAt(this.siteAt(i), this.unit(i + 2));
    if (field === "makers") return this.makers.get(i)!;
    if (field === "births") return this.birthAt(i);
    if (field === "wanted") return this.birthAt(i) > E.Born.Fits ? this.siteAt(i)!.final!.wanted : 0;
    if (field === "holds") return this.holdsAt(i);
    if (field === "firsts" && this.op(i) === E.Op.NewObject && !this.literals.has(i)) return 0;
    if (field === "firsts") return this.birthAt(i) > E.Born.Fits ? this.siteAt(i)!.final!.family.inOrder[0].stage : 0;
    const seen = this.accesses.get(i);
    const root = seen?.length === 1 ? seen[0].layout : null;
    if (field === "renews") return Number(root?.family.isSeveral === true);
    const range = ["lows", "usuals", "highs", "meetsOthers"].includes(field) ? fitting.instancesOf(root) : null;
    const isOutside = (l: Layout | null): boolean => l?.isFitted === true && (range === null || l.stage < range.low || l.stage > range.high);
    if (field === "meetsOthers") return Number(known!.place < E.ASKED_PLACES && this.givenLayouts.get(-1 - E.ASKED + i)?.some(isOutside) === true);
    if (field === "usuals") return fitting.firstMet(range!, this.givenLayouts.get(-1 - E.ASKED + i)?.slice() ?? []);
    if (field === "lows" || field === "highs") return (field === "lows" ? range?.low : range?.high) ?? 0;
    return field === "roots" ? (root?.id ?? 0) : field === "rooms" ? (root === null ? 0 : Math.max(roomFor(root), this.rooms.get(i) ?? 0)) : NaN;
  }

  fingerprint = "";
  readonly sites = new Map<int, Site>();
  /** The layouts of `this` and of the parameters. */
  readonly givenLayouts = new Map<int, Gc<(Layout | null)[]>>();
  /** See `placeOfSubject`. */
  readonly subjects = new Map<int, Gc<(Layout | null)[]>>();
  readonly looseSubjects = new Set<int>();
  readonly meetsOlder = new Map<int, number>();
  private readonly fitted = new Map<int, Gc<int[]>>();
  private readonly steps = new Map<int, Gc<int[]>>();
  private readonly guessed = new Set<int>();
  /** By cache, for reading. */
  private readonly receivers = new Map<int, int>();

  /** Up to four are tried one after the other. So are more of them if no table can tell what they do, and then they count as four. */
  private casesAt(cache: int): number {
    const isForTable = (plan: Gc<int[]> | undefined): boolean => plan?.every((way, i) => i % E.Plan.Size !== E.Plan.Way || way === E.Way.Own || way === E.Way.Method) !== false;
    const storesInFields = (this.steps.get(cache)?.length ?? 0) > 1;
    const count = ((this.plans.get(cache)?.length ?? 0) + (this.fitted.get(cache)?.length ?? 0)) / E.Plan.Size;
    return count > 16 || (isForTable(this.plans.get(cache)) && isForTable(this.fitted.get(cache)) && !storesInFields) ? count : Math.min(count, 4);
  }

  private siteAt(pc: int): Site | undefined {
    return this.sites.get(pc) ?? (pc < 0 ? undefined : this.sites.get(E.allOf(this.op(pc) as E.Op)));
  }

  /** By position: whether arrays that are made here are to be of doubles, and where those were made that are used here. */
  readonly packs = new Map<int, boolean>();
  readonly origins = new Map<int, Gc<Set<string>>>();

  private holdsAt(pc: int): int {
    const names = this.origins.get(pc);
    return names === undefined ? E.Holds.Values : [...names].reduce<int>((all, name) => all | (isPackedAt(name) ? E.Holds.Doubles : E.Holds.Values), 0);
  }

  birthAt(pc: int): int {
    if ((fits || journal !== "") && this.packs.get(pc) === true) return E.Born.Doubles;
    const site = this.siteAt(pc);
    return site?.isFitted !== true ? E.Born.Somewhere : E.Born.Fits + (site.final?.stage ?? 0);
  }

  tellFitted(): void {
    const told = (kinds: int, layouts: (Layout | null)[]): int => ((kinds & ORDINARY) === 0 ? kinds : (kinds & ~(ORDINARY | FITTED)) | kindsOf(layouts));
    this.kinds = this.kinds.map(k => told(k, []));
    for (const [pc, k] of this.elements) this.elements.set(pc, told(k, []));
    this.given = this.given.map((k, i) => told(k, this.givenLayouts.get(i)?.slice() ?? []));
    for (const [pc, seen] of this.accesses) {
      const at = pc + (E.isRead(this.op(pc) as E.Op) ? 2 : 1);
      if (pc < EXTRA && !this.makes(pc) && this.op(pc) !== E.Op.GetSuperProp) this.kinds[at] = told(this.kinds[at], this.meetsOlder.has(pc) ? [] : seen.map(a => a.layout));
    }
    for (const [pc, seen] of this.subjects) {
      const at = pc + E.placeOfSubject(this.op(pc) as E.Op);
      const fitted = seen.length === 0 ? this.kinds[at] & ~FITTED : told(this.kinds[at], seen.slice());
      this.kinds[at] = fitted | (this.looseSubjects.has(pc) ? ORDINARY : 0);
    }
  }

  private isForDoubles(register: int): boolean {
    const readers = this.code.starts.filter(pc => this.wasExecuted(pc) && registersRead(this.code, pc).includes(register));
    return readers.length > 0 && readers.every(pc => this.makesDouble(pc, register));
  }

  typeGiven(p: Program, i: int): Type {
    const range = this.given[i] === FITTED && p.stages !== null ? fitting.rangeOf(p.stages, this.givenLayouts.get(i)?.slice() ?? []) : null;
    if (range === null) return typeOfKinds(p.types, this.kindsOfValues(), isFinal && this.given[i] === 1 && this.isForDoubles(i - 1) ? 3 : this.given[i] & ~FORMS);
    const room = p.stages!.roomIn(range).type!;
    return p.stages!.bitsOf(range.low, range.high) === 0 ? room : withMark(room, MARKED + range.low, MARKED + range.high);
  }

  plannedBirths(): string {
    return [...this.sites.keys(), ...this.packs.keys()].filter(pc => journal !== "" || this.birthAt(pc) >= E.Born.Doubles).map(pc => pc + "," + this.birthAt(pc)).concat(this.plannedScopes()).join();
  }

  private plannedScopes(): string[] {
    const all = [...this.code.at.scopes].filter(([pc, info]) => this.op(pc) === E.Op.PushScope && (made.get(info) === 2 || once.has(info)));
    return all.map(([pc, info]) => E.SCOPES - pc + "," + (once.get(info) ?? -1));
  }

  planFor(name: string | null, writes: boolean): int {
    const key = name === null ? "" : (writes ? "=" : " ") + name;
    if (!planned.has(key)) planned.set(key, BY_NAME + plansByName.push(name === null || E.namesSymbol(name) ? new NamePlan([], [0], false) : fitting.planFor(name, writes)) - 1);
    return planned.get(key)!;
  }

  private looks: Gc<Map<int, E.Look>> | null = null;

  cached(cache: int, field: string, i: int): number {
    if (cache >= BY_NAME) {
      const plan = plansByName[cache - BY_NAME];
      if (i >= 0) return field === "fitted" ? plan.cases[i] : plan.steps[i];
      return field === "fits" ? plan.cases.length / E.Plan.Size : field === "ways" ? 0 : field === "isOpen" ? Number(!plan.isComplete) : NaN;
    }
    if (field === "fits") return (this.fitted.get(cache)?.length ?? 0) / E.Plan.Size;
    if (field === "fitted" && i >= 0) return this.fitted.get(cache)![i];
    if (field === "steps" && i >= 0) return this.steps.get(cache)![i];
    if (field === "isGuessed") return Number(this.guessed.has(cache));
    if (field === "cases") return this.guessed.has(cache) ? 1 : this.casesAt(cache);
    if (field === "ways") return (this.plans.get(cache)?.length ?? 0) / E.Plan.Size;
    const key = cache >= EXTRA ? E.keyOfString(this.keyAt(cache)) : this.code.caches[cache].key;
    const calls = (broken & E.FUNCTIONS) !== 0 || this.otherCalls.has(cache) ? 0 : key === "call" ? 1 : key === "apply" ? 2 : 0;
    if (field === "calls") return calls;
    if (field === "serial") return (calls === 1 ? E.realm.call! : E.realm.apply!).serial;
    if (field === "first") return this.tableOf(cache).first + 1 + layouts.first;
    if (field === "hasSlots") return Number(this.tableOf(cache).hasSlots);
    if (field === "hasListed") return Number(this.tableOf(cache).hasListed);
    if (field === "listsGetters") return Number(this.tableOf(cache).listsGetters);
    if (field === "isSingle") return Number(this.singleNames.has(key));
    if (field === "isLength") return Number(key === "length");
    if (field === "look") return (this.looks ??= customs!.looksIn(this.code)).get(cache) ?? E.Look.Own;
    if (field === "mark") return (this.symbols.get(cache) ?? "") === "" ? 0 : E.markOf(this.symbols.get(cache)!);
    if (field === "isOpen") return Number(this.open.has(cache));
    if (field === "strays") return Number(this.straying.has(cache));
    if (field === "meetsTexts" || field === "meetsNumbers") return Number(((this.receivers.get(cache) ?? 0) & (field === "meetsTexts" ? 4 : 3)) !== 0);
    if (field === "meetsProxies") return (this.meets.get(cache) ?? 0) & E.Meets.Proxies;
    if (field === "facet") return this.facets.get(cache) ?? 0;
    if (field === "finder") return this.finders.get(cache) ?? 0;
    if (field === "meetsAccessors") return ((this.meets.get(cache) ?? 0) & E.Meets.Accessors) >> 1;
    if (field === "isOfTexts") return Number(typeof key === "string" && OF_TEXTS.includes(key));
    return field === "plan" && i >= 0 ? this.plans.get(cache)![i] : NaN;
  }

  numbered(id: int): Subject | null {
    const g = usable(byId.get(id));
    return g?.hasRun() === true ? g : null;
  }

  placeOfPromise(promise: int): int {
    return E.MOST_COPIES - 1 - promise;
  }

  placeOfNative(serial: u32): int {
    return E.placeOfNative(serial);
  }

  position(pc: int, around: number, hasFrame: boolean, native: u32): number {
    const key = [this.id, pc, hasFrame ? 0 : this.only, around, native].join();
    if (positions.length + calls.size * shares >= E.CALLS_EACH) throw new Error("There are too many calls");
    if (!calls.has(key)) calls.set(key, E.IN_COPY + after[Last.Call] + positions.length + calls.size * shares + share);
    return calls.get(key)!;
  }

  wasBroken(bits: int): boolean {
    return (broken & bits & -E.ITERATION) !== 0 || isGone(bits >>> 0);
  }

  nameOfClass(number: int): string {
    return E.NUMBERED_CLASSES[number];
  }

  meetsParts(pc: int): boolean {
    return ((this.met.get(pc) ?? 0) & (E.Met.Quick | E.Met.Part)) !== E.Met.Quick;
  }

  readonly shortest = new Map<int, number>();
  /** Where `met` has the end of the array, though nobody has seen that. */
  readonly mayEnd = new Set<int>();
  readonly elements = new Map<int, int>();

  isLookedAt(pc: int): boolean {
    if (this.op(pc) === E.Op.GetLength) return this.accesses.has(pc);
    return E.isRead(this.op(pc)) || E.isWrite(this.op(pc)) || E.makerOf(this.op(pc)) !== 0 || this.op(pc) === E.Op.NewObject || this.op(pc) === E.Op.GetSuperProp;
  }

  readonly skipped = new Set<int>();

  comesBackAfter(pc: int): boolean {
    return this.isProfiled() && pc >= 0 && this.op(pc) === E.Op.Jump && this.counts[pc] >= 16 && !this.skipped.has(pc);
  }

  fallsFrom(pc: int): boolean {
    return this.isProfiled() && pc >= 0 && this.op(pc) !== E.Op.Jump;
  }

  wasLeftAt(pc: int): boolean {
    return this.skipped.has(pc);
  }

  isLoop(pc: int): boolean {
    return this.op(pc) === E.Op.Loop;
  }

  leastLength(pc: int): number {
    return this.shortest.get(pc) ?? 0;
  }

  findsTrue(pc: int, to: int, register: int): boolean {
    if (pc < 0 || !this.isIn(pc, E.Op.JTrue, E.Op.JFalse) || this.unit(pc + 1) !== register) return false;
    return (to === this.unit(pc + 2) + 65536 * this.unit(pc + 3)) === (this.op(pc) === E.Op.JTrue) && (to === pc + 4) === (this.op(pc) === E.Op.JFalse);
  }

  usual(pc: int): int {
    return (pc >= 0 && this.op(pc) === E.Op.IterNext ? this.seen(pc, -1) : (this.elements.get(pc) ?? 0)) & ~(E.FRACTION | FORMS);
  }

  private missesWholes(pc: int): boolean {
    const met = this.element("met", pc) as u16;
    return this.op(pc) === E.Op.GetElem && this.seen(pc, -1) === WHOLE_OR_MISSING && E.metOnly(met, E.Met.Element | E.Met.Hole | E.Met.End) && !E.metOnly(met, 0);
  }

  isOnlyCompared(pc: int): boolean {
    const result = this.unit(pc + 1), next = this.code.starts.find(at => at > pc && this.op(at) !== E.Op.LoadK) ?? pc;
    const first = this.isIn(next, E.Op.StrictEq, E.Op.StrictNe) ? next + 2 : this.isIn(next, E.Op.JStrictEq, E.Op.JStrictNe) ? next + 1 : -1;
    return this.isProfiled() && first >= 0 && result >= this.code.locals && (this.unit(first) === result || this.unit(first + 1) === result);
  }

  readerAt(pc: int): int {
    return pc >= 0 && this.op(pc) === E.Op.Inner ? (this.code.starts.find(next => next > pc && this.op(next) === E.Op.GetElem) ?? pc) : pc;
  }

  sawFractions(pc: int, register: int): boolean {
    return ((register < 0 ? (this.elements.get(pc) ?? -1) : this.noted(pc, register)) & E.FRACTION) !== 0;
  }

  /** Null where it has turned out not to */
  readonly leadsBack = new Map<int, Guest | null>();

  leadsBackTo(pc: int): Subject | null {
    return this.leadsBack.get(pc) ?? null;
  }

  madeFractions(pc: int): boolean {
    return (this.noted(pc, -1) & E.FRACTION) !== 0;
  }

  addsNext(pc: int, register: int): int {
    const next = terrainOf(this.code).after[pc], [x, y] = [this.unit(next + 2), this.unit(next + 3)];
    return x !== y && this.isIn(next, E.Op.Add, E.Op.Sub) && (y === register || (x === register && this.op(next) === E.Op.Add)) ? next : -1;
  }

  private numberedKinds(): int {
    return this.kindsOfValues().reduce<int>((all, t, i) => all | (E.NUMBERED_CLASSES.includes(t.cls?.name ?? "?") ? 1 << i : 0), 0);
  }

  private isWorthCopies(): boolean {
    return this.isProfiled() && this.size() <= 2000 && (this.share >= 0.005 || isThorough);
  }

  dependsOn(): int {
    for (const pc of this.isWorthCopies() ? [...this.elements.keys()] : []) {
      const r = this.code.ops[pc + (this.op(pc) === E.Op.SetElem || E.isWrite(this.op(pc)) ? 1 : 2)];
      const kinds = r < this.code.parameters && this.counts[pc] > 4 * this.counts[0] ? this.given[r + 1] : 0;
      const butTwo = kinds & (kinds - 1) & ((kinds & (kinds - 1)) - 1);
      if ((kinds & ~this.numberedKinds()) === 0 && (kinds & (kinds - 1)) !== 0 && (butTwo & (butTwo - 1)) === 0) return r;
    }
    return -1;
  }

  wasGiven(parameter: int): int {
    return this.given.at(parameter + 1) ?? 0;
  }

  wavers(): Map<int, int> {
    const found = new Map<int, int>();
    for (const [pc, seen] of this.accesses) {
      if (pc >= EXTRA || this.op(pc) !== E.Op.GetProp || this.counts[pc] <= 4 * this.counts[0] || !this.isWorthCopies()) continue;
      const ordinary = seen.map(a => a.layout).filter(l => l?.path.startsWith("!") !== true);
      const kinds = (this.kinds[pc + 2] & ~(ORDINARY | FITTED)) | (ordinary.length === 0 ? 0 : kindsOf(ordinary)), butOne = kinds & (kinds - 1);
      if ((kinds & ~(this.numberedKinds() | ORDINARY | FITTED)) === 0 && butOne !== 0 && (butOne & (butOne - 1)) === 0) found.set(pc, kinds);
    }
    return found;
  }

  isUneventful(pc: int): boolean {
    const isPrepared = this.elements.has(pc) || this.op(pc) === E.Op.GetLength || (this.holdsAt(pc) & E.Holds.Doubles) === 0;
    return this.isProfiled() && (this.kinds[pc] & E.EVENTFUL) === 0 && isPrepared;
  }

  effectOf(pc: int): Effect {
    const op = this.op(pc);
    if (!this.isUneventful(pc) || this.handlerFor(pc) >= 0 || this.known.get(pc)?.kind === E.Settled.Getter) return Effect.Heavy;
    if (op === E.Op.SetScoped0 || op === E.Op.SetScoped || op === E.Op.SetProp || op === E.Op.SetElem || op === E.Op.Changes) return Effect.Some;
    const isPure = op <= E.Op.GetScoped || (op >= E.Op.Add && op <= E.Op.GetLength && op !== E.Op.ToStr && op !== E.Op.ToText);
    return isPure || [E.Op.GetGlobal, E.Op.GetImport, E.Op.GetElem, E.Op.GetKeyed, E.Op.GetPrivate, E.Op.Return, E.Op.ReturnUndefined].includes(op) ? Effect.None : Effect.Heavy;
  }

  lengthAt(pc: int): int {
    const { starts, ops } = this.code;
    return (starts.find(next => next > pc) ?? ops.length) - pc;
  }

  times(pc: int): number {
    return this.counts[this.extras.get(pc)?.pc ?? pc];
  }

  peels(pc: int, size: int, stops: boolean): boolean {
    return this.isProfiled() && size <= 150 && ((stops && this.code.kind === E.Kind.Generator) || this.isForeseen || this.counts[pc] * (size <= 16 ? 20000 : 2000) >= this.whole * haste);
  }

  rounds(body: int[], before: int[]): int {
    const counted = this.counts[body[0]] / before.reduce<number>((sum, pc) => sum + (pc < 0 ? Infinity : this.counts[pc]), 0);
    const fixed = (Number.isInteger(counted) && !this.isForeseen) || before.length !== 1 || !terrainOf(this.code).ends.has(before[0] + 3) ? -1 : terrainOf(this.code).roundsOf(before[0] + 3);
    const each = fixed < 0 ? counted : fixed + 1;
    const isHot = isThorough || this.isForeseen || this.counts[body[0]] * body.length * 50 >= this.whole * haste;
    const counts = (pc: int): boolean => [E.Op.GetLength, E.Op.ArgumentCount, E.Op.RestLength].includes(this.op(pc));
    const most = Number.isInteger(each) && (fixed >= 0 || !this.isForeseen) ? each : each < FEW_ROUNDS && body.length <= FEW_ROUNDS && body.some(counts) ? FEW_ROUNDS : 0;
    if (most > MOST_ROUNDS) return 1;
    if (most > FEW_ROUNDS && body.some(pc => this.calledNatives.has(pc) && !SHORT_NATIVES.includes(this.builtin(pc)))) return 1;
    return isHot && most >= 2 && most * body.length <= (isLive ? 1500 : 12000) && body.every(pc => this.called.get(pc)?.every(g => g !== null && g.size() <= 24) !== false) ? (most + 1) | 0 : 1;
  }

  isTrueOfNative(id: int, field: string): boolean {
    return field === "isApply" && id === E.realm.apply!.serial;
  }

  keyAt(pc: int): string {
    if (pc >= EXTRA) return this.extras.get(pc)!.key;
    return this.symbols.get(this.cacheAt(pc)) ?? E.textOfKey(this.code.caches[this.cacheAt(pc)].key);
  }

  couldFind(pc: int, l: Layout, way: E.Way, what: int): boolean {
    const op = this.code.ops[pc] as E.Op, key = this.keyAt(pc), kind = op === E.Op.AddPrivate ? this.code.ops[pc + 5] : -1;
    const isPrivate = op === E.Op.PrivateIn || (op >= E.Op.GetPrivate && op <= E.Op.AddPrivate);
    const isText = !E.isKeyed(op) && !isPrivate && typeof this.code.caches[this.cacheAt(pc)].key === "string";
    return E.namesSymbol(key) !== isText && l.allows(E.withName(op), key, way, what, kind < 0 ? E.flagsAddedAt(this.code, pc) : kind === 0 ? E.P.Writable : kind === 3 ? 0 : -1);
  }

  /** By cache: the tag of the key, or nothing if it has not always been the same */
  readonly symbols = new Map<int, string>();

  cacheAt(pc: int): int {
    if (pc >= EXTRA) return pc;
    return this.code.ops[pc + (E.isRead(this.op(pc) as E.Op) ? 3 : 2)];
  }

  makes(pc: int): boolean {
    return E.makerOf(this.op(pc) as E.Op) !== 0 || this.op(pc) === E.Op.NewObject;
  }

  private readonly needed = new Map<string, int>();

  private need(name: string, from: E.From, parent: int, index: int, key: string, known: Known, bit: u32): void {
    if (this.needed.has(name)) return;
    this.needed.set(name, this.needed.size);
    this.asked.push(new Asked(name, from, parent, index, key, known, bit));
    this.needs.push([String(from), String(parent), String(index), key, String(known.kind), String(known.value), String(known.place), String(bit)].join("\0"));
  }

  private readonly asked: Asked[] = [];
  /** What was offered there has been changed since. */
  readonly vacant = new Set<int>();

  nameOfNeed(i: int): string {
    const a = i < 0 ? undefined : this.asked.at(i);
    return a === undefined || (a.known.kind === E.Settled.Closure && byId.get(a.known.value as int)?.code.source.isOld === true) ? "" : inGeneral(a.name);
  }

  /** What has been seen takes the place of what has been guessed. */
  dropGuesses(kinds: int[], given: int[]): void {
    const starts = this.code.starts;
    for (let i = 0; i < starts.length; i++) {
      const pc = starts[i];
      this.counts[pc] = Math.min(this.counts[pc], 1);
      if ((kinds[pc] & E.EXECUTED) === 0) continue;
      this.kinds.fill(0, pc, starts.at(i + 1) ?? pc + 1);
      for (const each of [this.met, this.lengths, this.elements, this.shortest]) each.delete(pc);
      this.called.delete(pc);
      this.calledNatives.delete(pc);
      this.accesses.delete(pc);
      this.subjects.delete(pc);
      this.looseSubjects.delete(pc);
      this.skipped.delete(pc);
      this.givenLayouts.delete(-1 - E.ASKED + pc);
    }
    this.whole = this.calls = 0;
    this.isForeseen = false;
    for (let i = 0; i < given.length; i++) if (given[i] !== 0) this.given[i] = 0;
    for (let i = 0; i < given.length; i++) if (given[i] !== 0) this.givenLayouts.delete(i);
  }

  /** What news do not tell. */
  passOnTo(next: Guest): void {
    for (const [pc, packs] of this.packs) next.packs.set(pc, packs);
    for (const [pc, room] of this.rooms) next.rooms.set(pc, room);
    for (const [pc, names] of this.origins) next.origins.set(pc, new Set<string>(names));
  }

  isOutdated(): boolean {
    return this.asked.some(a => isGone(a.bit) || refused.has(inGeneral(a.name)));
  }

  /** The functions that its copies may want to know about. */
  acquaintances(): int[] {
    const all = [...this.called.values()].flatMap(list => list.map(g => g?.id ?? 0));
    for (const seen of this.accesses.values()) for (const a of seen) if (a.way === E.Way.Method || a.way === E.Way.Getter || a.way === E.Way.Setter) all.push(a.what);
    for (const o of this.offered.values()) if (o.kind >= E.Settled.Forwarded) all.push(o.value | 0);
    return all;
  }

  dealsWith(some: Set<Layout | null>): boolean {
    if (some.size === 0) return false;
    const lists = [...this.givenLayouts.values(), ...this.subjects.values()];
    return [...this.accesses.values()].some(seen => seen.some(a => some.has(a.layout) || some.has(a.next))) || lists.some(list => list.some(l => some.has(l)));
  }

  /** Apart from the types of the arguments. */
  convention(): string {
    return [this.only, this.onlyIf, this.passed()].join();
  }

  private findGetter(pc: int, holder: Known, key: string, getter: Guest | undefined, forwards: boolean): void {
    if (getter?.isProfiled() !== true || !getter.isPlanned || getter.isHuge() || !getter.code.isPlain) return;
    getter.findKnown();
    const result = forwards && getter.asked.every(a => a.from !== E.From.Supplied) ? getter.known.get(E.forwarded(getter.code)) : undefined;
    const bit = bitFor(holder.name + "." + key);
    if (isGone(bit) || refused.has("getter " + holder.name + "." + key) || getter.isOutdated()) return;
    const found = new Known("getter " + holder.name + "." + key, E.Settled.Closure, getter.id, 0);
    found.place = placeFor("knownClosures", found.name);
    this.need(found.name, E.From.Getter, this.needed.get(holder.name)!, 0, key, found, bit);
    if (result === undefined || result.kind === E.Settled.Getter) {
      const known = new Known("", E.Settled.Getter, getter.id, unite(holder.bits, bit));
      known.place = found.place;
      return void this.known.set(pc, known);
    }
    const here = (i: int): int => this.needed.get(getter.asked[i].name)!;
    for (const a of getter.asked) {
      if (a.from === E.From.Scope) this.need(a.parent < 0 ? a.name + " of " + getter.id : a.name, E.From.ScopeOf, a.parent, this.needed.get(found.name)!, a.key, a.known, a.bit);
      if (a.from === E.From.ScopeOf) this.need(a.name, a.from, a.parent, here(a.index), a.key, a.known, a.bit);
      if (a.from === E.From.Variable) this.need(a.name, a.from, a.parent, a.index, a.key, a.known, a.bit);
      if (a.from === E.From.Property || a.from === E.From.Getter) this.need(a.name, a.from, here(a.parent), a.index, a.key, a.known, a.bit);
    }
    const known = new Known(result.name, result.kind, result.value, unite(unite(holder.bits, bit), result.bits));
    known.place = result.place;
    this.known.set(pc, known);
  }

  private settle(pc: int, name: string, given: Offer, bits: u32): Known {
    const isNumber = given.kind === E.Settled.Literal || (isLive && (given.kind === E.Settled.Int || given.kind === E.Settled.Double));
    const offer = isNumber ? new Offer(isNaN(given.value) ? E.Settled.Double : E.Settled.Literal, given.value) : given;
    const isRegExp = offer.kind === E.Settled.RegExp;
    const value = offer.block === "" ? offer.value : offer.value + 32 * placeFor("knownBlocks", sameBlock(offer.block));
    const known = new Known(name, offer.kind, value, isRegExp ? (bits | E.ORIGINALS) >>> 0 : bits);
    const isObject = isRegExp || offer.kind === E.Settled.Brief;
    if (offer.kind < E.Settled.Literal || isObject) known.place = placeFor(TABLES[isObject ? E.Settled.Object : offer.kind], name);
    this.known.set(pc, known);
    return known;
  }

  private readonly singleNames = new Set<E.Key>();

  private readonly guards = new Map<int, u32>();

  private findVariable(pc: int, use: E.Use): void {
    const info = use.v.scope.info!;
    if (!use.v.scope.isSingle && made.get(info) !== 1) return;
    if (!scopes.has(use.v.scope)) scopes.set(use.v.scope, after[Last.Places] + scopes.size + 1);
    const scope = scopes.get(use.v.scope)!;
    const guard = use.v.scope.isSingle ? 0 : staysAlone(info);
    const way = use.hops < 0 ? ["s" + scope, use.v.index, use.hops].join("@") : "s" + scope;
    if (isGone(guard) || refused.has(inGeneral(way)) || (use.hops < 0 && this.code.imports[-1 - use.hops].from!.isOld)) return;
    if (use.v.scope.place !== "" && guard === 0) this.singleNames.add(E.keyOfString("\x01" + use.v.name + use.v.scope.place));
    const offer = this.offered.get(pc);
    const name = "v" + scope + "." + use.v.index;
    const isFixed = isSetOnce(use.v);
    const canBePromised = isFixed || (!unwatched.has(use.v) && !isGone(bitFor(name)));
    const isSettled = offer !== undefined && offer.kind !== E.Settled.No && E.canBeWatched(use.v) && canBePromised && !refused.has(name) && !(offer.kind === E.Settled.Unit && mayBeOption(use.v.name));
    if (use.hops < 0 && !isSettled) return;
    const where = new Known("", E.Settled.No, 0, 0);
    where.place = scope;
    this.need(way, E.From.Scope, use.hops, 0, use.hops < 0 ? E.originOfImport(this.code, use.hops) : "", where, guard);
    this.singles.set(pc, scope);
    this.guards.set(pc, guard);
    if (offer === undefined || !isSettled) return;
    const isLiteral = use.v.writes === 1 && (use.v.isLiteral ? offer.kind === E.Settled.Int || offer.kind === E.Settled.Double : offer.kind === E.Settled.Int && namesConstant(use.v.name));
    const bit = isFixed ? 0 : bitFor(name);
    if (bit !== 0) watched.add(use.v);
    this.need(name, E.From.Variable, scope, use.v.index, "", this.settle(pc, name, isLiteral ? new Offer(E.Settled.Literal, offer.value) : offer, unite(bit, guard)), bit);
  }

  /** The next number is for the promise that they are not replaced before they have been met. */
  numberNeeds(name: string): void {
    this.needsAreMet = bitFor("needs " + name);
    bitFor("needs stay " + name);
  }

  private hasLooked = false;

  findKnown(): void {
    if (this.hasLooked) return;
    this.hasLooked = true;
    const c = this.code;
    if ((broken & E.ADDED) !== 0) for (const pc of c.starts) if (this.op(pc) === E.Op.GetAdded) c.at.labels.add(pc + c.ops[pc + 4]);
    const around = c.around;
    const seemsSingle = around !== null && made.get(around) === 1 && !this.needsBoth() && !isGone(staysAlone(around));
    if ((c.isSingle || seemsSingle) && this.takesValues()) {
      if (!c.isSingle) this.onlyIf = staysAlone(around!);
      const itself = new Known("", E.Settled.Closure, 0, 0);
      itself.place = this.only = placeFor("knownClosures", "code " + this.id);
      this.need("itself", E.From.Itself, 0, 0, "", itself, this.onlyIf);
    }
    for (const [at, extra] of this.extras) {
      const cache = new Known("", E.Settled.No, 0, 0);
      cache.place = at - EXTRA;
      this.need("cache " + at, E.From.Cache, 0, 0, extra.key, cache, 0);
    }
    for (let i = 0; i < c.starts.length; i++) {
      const pc = c.starts[i];
      const use = c.at.uses.get(pc);
      const offer = this.offered.get(pc);
      if (!this.wasExecuted(pc)) continue;
      if (use !== undefined) this.findVariable(pc, use);
      if (this.op(pc) === E.Op.NewObject) this.needFitted(pc);
      if (this.op(pc) === E.Op.InitFields) this.findFields(pc);
      if (this.op(pc) === E.Op.New || (E.makerOf(this.op(pc) as E.Op) !== 0 && (broken & E.INSTANCES) === 0)) this.findRoot(pc, i);
      if (use !== undefined || offer === undefined || offer.kind === E.Settled.No) continue;
      if (this.op(pc) === E.Op.GetSuperProp && this.needed.has("itself")) {
        const bit = bitFor("above " + this.id + "." + this.keyAt(pc));
        if (isGone(bit) || refused.has("above " + this.id + "." + this.keyAt(pc))) continue;
        const known = this.settle(pc, "above " + this.id + "." + this.keyAt(pc), offer, bit);
        this.need(known.name, E.From.Super, this.needed.get("itself")!, 0, this.keyAt(pc), known, bit);
      }
      if (this.op(pc) === E.Op.GetKeyed) this.findBySymbol(pc, i, offer);
      if (this.op(pc) === E.Op.GetImport) this.findSupplied(pc, offer);
      if (this.op(pc) === E.Op.GetSuperProp || this.op(pc) === E.Op.GetKeyed || this.op(pc) === E.Op.GetImport) continue;
      const isGlobal = this.op(pc) === E.Op.GetGlobal;
      const holder = isGlobal ? new Known("global", E.Settled.Object, 0, 0) : this.known.get(E.sourceOf(c, i, c.ops[pc + 2]));
      if (holder === undefined || holder.kind === E.Settled.Getter) continue;
      const key = this.keyAt(pc);
      if (offer.kind >= E.Settled.Forwarded) this.findGetter(pc, holder, key, byId.get(offer.value as int), offer.kind === E.Settled.Forwarded);
      if (offer.kind >= E.Settled.Forwarded || this.readsField(pc)) continue;
      if (offer.kind >= E.Settled.Text && offer.kind <= E.Settled.Unit && !isGlobal && offer.ancestry === 0 && mayBeOption(key)) continue;
      const bit = bitFor(holder.name + "." + key);
      if (isGone(bit) || refused.has(holder.name + "." + key)) continue;
      const isMember = offer.kind === E.Settled.Int && !isGlobal && namesConstant(key);
      const known = this.settle(pc, holder.name + "." + key, isMember ? new Offer(E.Settled.Literal, offer.value) : offer, unite(holder.bits, bit));
      this.need(known.name, isGlobal ? E.From.Global : E.From.Property, isGlobal ? 0 : this.needed.get(holder.name)!, isGlobal ? 0 : offer.ancestry, key, known, bit);
      for (const a of this.accesses.get(pc)?.slice() ?? []) a.layout?.promised.add(key);
    }
  }

  /** Nobody can watch it. */
  private readsField(pc: int): boolean {
    return this.accesses.get(pc)?.some(a => a.layout?.isFitted === true) === true;
  }

  /** Several modules import the same, so it is one promise for all. */
  private findSupplied(pc: int, offer: Offer): void {
    const i = this.code.ops[pc + 2], name = "import " + E.digestOf(this.code.source) + " " + i, bit = bitFor("supplied");
    if (offer.kind !== E.Settled.Unit && !isGone(bit) && !refused.has(name)) this.need(name, E.From.Supplied, 0, i, "", this.settle(pc, name, offer, bit), bit);
  }

  private findBySymbol(pc: int, i: int, offer: Offer): void {
    const holder = this.known.get(E.sourceBeforeKey(this.code, i));
    const key = this.known.get(E.sourceOf(this.code, i, this.code.ops[pc + 4]));
    if (holder === undefined || holder.kind === E.Settled.Getter || key?.kind !== E.Settled.Symbol || this.readsField(pc)) return;
    const name = holder.name + "[" + key.name + "]";
    const known = this.settle(pc, name, offer, unite(unite(holder.bits, key.bits), bitFor(name)));
    this.need(name, E.From.Keyed, this.needed.get(holder.name)!, this.needed.get(key.name)!, "", known, bitFor(name));
    for (const a of this.accesses.get(pc)?.slice() ?? []) a.layout?.promised.add(this.keyAt(pc));
  }

  private readonly literals = new Set<int>();

  private readonly extras = new Map<int, Extra>();
  private readonly listings = new Map<int, Gc<ListedCase[]>>();

  private listed(i: int): number {
    const at = (i / E.Listed.Size) | 0;
    const { layout, count, first } = this.listings.get((at / E.MOST_LISTINGS) | 0)![at % E.MOST_LISTINGS];
    return [layout.isFitted ? layout.stage : 0, layout.mayBeLoose() ? layout.id : 0, count, first][i % E.Listed.Size];
  }

  /** The last instruction before `pc` that seems to write the register, or -1. */
  private writerOf(pc: int, register: int): int {
    const { starts, ops } = this.code;
    for (let i = starts.indexOf(pc) - 1; i >= 0; i--) if (ops[starts[i] + 1] === register) return starts[i];
    return -1;
  }

  /** The place of the constant that seems to be in the register, or -1. */
  private constantIn(pc: int, register: int): int {
    const at = this.writerOf(pc, register);
    if (at >= 0 && this.op(at) === E.Op.Mov) return this.constantIn(at, this.code.ops[at + 2]);
    return at >= 0 && this.op(at) === E.Op.LoadK && typeof this.code.constants[this.code.ops[at + 2]] === "string" ? this.code.ops[at + 2] : -1;
  }

  private extra(pc: int, op: E.Op, key: string, accesses: Access[]): int {
    const place = placeFor("knownCaches", [this.id, this.edition, this.extras.size].join());
    this.extras.set(EXTRA + place, new Extra(pc, op, key));
    if (accesses.length > 0) this.accesses.set(EXTRA + place, accesses.slice());
    return place;
  }

  private listFor(pc: int, listing: E.Listing, source: Layout, targets: Layout[], names: string[]): ListedCase {
    if (listing >= E.Listing.HasOwn) return new ListedCase(source, source.keys.includes(names[0]) ? 1 : 0, this.extra(pc, E.Op.GetProp, names[0], []));
    const op = listing === E.Listing.Assign ? E.Op.SetProp : E.Op.InitProp;
    let first = 0;
    let count = 0;
    let now = targets.slice();
    for (let i = 0; i < source.keys.length; i++) {
      const key = source.keys[i];
      if ((upTo(source, i + 1).flags & E.P.Enumerable) === 0 || names.includes(key)) continue;
      const place = this.extra(pc, E.Op.GetProp, key, [new Access(source, E.Way.Own, i, null)]);
      if (count++ === 0) first = place;
      const writes = now.map(l => (l.keys.includes(key) ? new Access(l, E.Way.Own, l.keys.indexOf(key), null) : new Access(l, E.Way.Add, E.P.All, l.grow(key, E.P.All))));
      for (const a of writes) if (a.way === E.Way.Add && op === E.Op.SetProp) a.layout!.family.use(key, a.way, a.what);
      this.extra(pc, op, key, writes);
      now = writes.map(a => a.next ?? a.layout!);
    }
    return new ListedCase(source, count, first);
  }

  /** By position: where objects have their own. By cache: the place of the one that finds them. */
  private readonly accessors = new Map<int, Gc<Access[]>>();
  private readonly finders = new Map<int, int>();

  noteAccessor(pc: int, l: Layout, slot: int): void {
    if (l.slotOf(this.keyAt(pc)) !== slot || (l.flagsAt(slot) & E.P.Accessor) === 0) return;
    if (!this.accessors.has(pc)) this.accessors.set(pc, []);
    if (!this.accessors.get(pc)!.some(a => a.layout === l)) this.accessors.get(pc)!.push(new Access(l, E.Way.Own, slot, null));
  }

  findListings(): void {
    for (const [pc, seen] of this.accessors) {
      if (seen.length <= 4 && this.isHot(pc, 1) && !this.finders.has(this.cacheAt(pc))) this.finders.set(this.cacheAt(pc), this.extra(pc, E.Op.GetProp, this.keyAt(pc), seen));
    }
    const { ops, constants } = this.code;
    const flagsOf = (l: Layout): int[] => l.keys.map((_, i) => upTo(l, i + 1).flags);
    const isPlain = (l: Layout): boolean => l.keys.length <= MOST_LISTED && l.keys.every(key => !E.namesSymbol(key) && !startsWithDigit(key)) && flagsOf(l).every(flags => (flags & E.P.Accessor) === 0);
    for (const pc of this.code.starts) {
      const listing = this.wasExecuted(pc) ? E.listingAt(this.code, ops[pc] as E.Op, pc) : E.Listing.No;
      if (listing === E.Listing.No || !this.givenLayouts.has(-1 - E.ASKED + pc)) continue;
      const fills = listing <= E.Listing.Assign;
      const sources = new Set<Layout | null>(this.givenLayouts.get(-1 - E.ASKED + pc)!.slice());
      const targets = new Set<Layout | null>(this.givenLayouts.get(-E.ASKED + pc)?.slice() ?? [null]);
      const named = listing === E.Listing.Spread ? upToCount(ops[pc + 4]).map(i => ops[pc + 3] + i) : listing >= E.Listing.HasOwn ? [E.otherIn(ops, pc, listing)] : [];
      const names = named.map(r => this.constantIn(pc, r));
      const known = [...sources].filter(l => l !== null && (listing >= E.Listing.HasOwn || isPlain(l)));
      const canFill = targets.size <= E.MOST_LISTINGS && [...targets].every(l => l !== null && flagsOf(l).every(flags => flags === E.P.All));
      const isWorthIt = this.isHot(pc, 1) && known.length > 0 && sources.size <= E.MOST_LISTINGS && (canFill || !fills) && names.length < 32 && !names.includes(-1);
      const texts = isWorthIt ? names.map(k => constants[k] as string) : [];
      if (isWorthIt && !texts.some(text => startsWithDigit(text))) this.listings.set(pc, known.map(l => this.listFor(pc, listing, l!, fills ? [...targets].map(each => each!) : [], texts)));
      const made = fills && this.listings.get(pc)?.length !== sources.size ? this.sites.get(this.writerOf(pc, E.otherIn(ops, pc, listing))) : undefined;
      if (made !== undefined) made.hasLeft = true;
    }
  }

  private findFields(pc: int): void {
    const called = this.called.get(pc);
    const fields = called?.length === 1 ? called[0] : null;
    if (fields === null || refused.has("fields " + this.id) || !this.needed.has("itself") || !E.holdsCallee(this.code, this.code.ops[pc + 1])) return;
    const known = this.settle(pc, "fields " + this.id, new Offer(E.Settled.Closure, fields.id), 0);
    this.need(known.name, E.From.Fields, 0, 0, "", known, 0);
  }

  private needFitted(pc: int): void {
    const final = this.siteAt(pc)?.final;
    if (final == null) return;
    this.literals.add(pc);
    this.need("{" + final.stage, E.From.Literal, 0, 0, "", new Known("", E.Settled.No, final.stage, 0), 0);
  }

  private readonly makers = new Map<int, int>();

  private findRoot(pc: int, i: int): void {
    const asks = this.op(pc) !== E.Op.New;
    let at = i - 1;
    while (at >= 0 && this.code.ops[this.code.starts[at] + 1] !== this.code.ops[pc + E.makerOf(this.op(pc) as E.Op)]) at--;
    if (at > 0 && this.op(this.code.starts[at]) === E.Op.CheckTDZ) at--;
    const f = at < 0 ? undefined : this.known.get(this.code.starts[at]);
    if (f === undefined || f.kind !== E.Settled.Closure || byId.get(f.value as int)?.code.isConstructor !== true || this.accesses.get(pc)?.length !== 1) return;
    const bit = bitFor(f.name + ".prototype");
    if (isGone(bit) || refused.has((asks ? "ask 0" : "new 0") + f.name)) return;
    const root = new Known(f.name + ".prototype", E.Settled.Object, 0, unite(f.bits, (bit | (asks ? E.INSTANCES : 0)) >>> 0));
    root.place = placeFor("knownShapes", root.name);
    this.known.set(pc, root);
    this.makers.set(pc, f.place);
    const final = asks ? (fitting.instancesOf(this.accesses.get(pc)![0].layout)?.low ?? 0) : (this.siteAt(pc)?.final?.stage ?? 0);
    const family = this.accesses.get(pc)![0].layout?.family ?? null;
    const ancestry = family === null ? 0 : E.numberOfDigest(E.digest(family.ancestry));
    const wanted = new Known(root.name, root.kind, final, root.bits);
    wanted.place = root.place;
    this.need((asks ? "ask " : "new ") + final + f.name, E.From.Root, this.needed.get(f.name)!, ancestry, "prototype", wanted, (bit | (asks ? E.INSTANCES : 0)) >>> 0);
  }

  makePlans(stages: Stages | null): void {
    for (const [pc, seen] of this.accesses) {
      if (this.makes(pc)) continue;
      this.plans.set(this.cacheAt(pc), layouts.plan(this.keyAt(pc), seen.slice(), E.isWrite(this.op(pc) as E.Op), this.op(pc) === E.Op.GetSuperProp || this.meetsOlder.has(pc)));
      if (pc < EXTRA) this.receivers.set(this.cacheAt(pc), this.kinds[pc + 2]);
      const steps: Gc<int[]> = [0];
      this.fitted.delete(this.cacheAt(pc));
      this.steps.set(this.cacheAt(pc), steps);
      if (stages !== null && this.op(pc) !== E.Op.GetSuperProp) this.fitted.set(this.cacheAt(pc), fitting.cases(stages, this.keyAt(pc), seen.filter(a => layouts.isKnown(this.keyAt(pc), a)), E.withName(this.op(pc) as E.Op), steps));
      if (this.fitted.has(this.cacheAt(pc))) this.among.set(this.cacheAt(pc), fitting.gather(stages!, this.fitted.get(this.cacheAt(pc))!, steps));
      this.declared.get(pc)?.forEach(final => this.planForDeclared(final, pc));
      this.thinOut(this.cacheAt(pc), seen);
      if (seen.some(a => !layouts.isKnown(this.keyAt(pc), a) || (a.way === E.Way.Add && a.layout!.promised.size > 0))) this.open.add(this.cacheAt(pc));
      const meetsMany = areMany(seen.map(a => a.layout));
      if (meetsMany && !E.isRead(this.op(pc) as E.Op)) this.open.add(this.cacheAt(pc));
      if (isFinal && (meetsMany || this.meetsOlder.has(pc) || seen.some(a => a.layout?.isImprovised() === true))) this.straying.add(this.cacheAt(pc));
    }
  }

  /** The caches whose plan has nothing for loose objects, as it would be too long to be followed at all. */
  private readonly thinned = new Set<int>();

  private thinOut(cache: int, seen: Access[]): void {
    const ways = this.plans.get(cache)!, uses = (fits: boolean): number => seen.reduce<number>((sum, a) => sum + (a.layout?.isFitted === fits ? a.layout.uses : 0), 0);
    this.thinned.delete(cache);
    if (this.casesAt(cache) <= 4 || (this.fitted.get(cache)?.length ?? 0) === 0 || uses(true) < uses(false)) return;
    this.plans.set(cache, []);
    if (this.casesAt(cache) > 4) return void this.plans.set(cache, ways);
    this.thinned.add(cache);
    this.open.add(cache);
  }

  private readonly among = new Map<int, string>();
  private readonly straying = new Set<int>();

  /** By position: the last stages of the instances of classes of Dough modules. */
  readonly declared = new Map<int, Gc<Set<int>>>();

  private planForDeclared(final: int, pc: int): void {
    const op = this.op(pc) as E.Op, cache = this.cacheAt(pc), plan: int[] = this.fitted.get(cache)?.slice() ?? [];
    const one = op === E.Op.GetProp || op === E.Op.GetLength || op === E.Op.SetProp ? visitors!.caseFor(final, this.keyAt(pc), op === E.Op.SetProp) : [];
    if (one.length === 0) this.open.add(cache);
    else if (!plan.some((low, i) => i % E.Plan.Size === E.Plan.Low && low <= final && final <= plan[i + 1])) this.fitted.set(cache, [...plan, ...one]);
  }

  /** Where nothing has been seen: what fitted objects have by that name. */
  guessPlans(): void {
    for (const pc of this.code.starts) {
      const op = this.op(pc);
      if ((op !== E.Op.GetProp && op !== E.Op.SetProp) || (this.isProfiled() && this.kinds[pc] !== 0) || this.keyAt(pc) === "") continue;
      const plan = plansByName[this.planFor(this.keyAt(pc), op === E.Op.SetProp) - BY_NAME];
      if (plan.cases.length === 0) continue;
      this.fitted.set(this.cacheAt(pc), plan.cases.slice());
      this.steps.set(this.cacheAt(pc), plan.steps.slice());
      this.guessed.add(this.cacheAt(pc));
    }
  }

  findCrowds(): void {
    for (const [pc, seen] of this.accesses) {
      const op = E.withName(this.op(pc) as E.Op);
      if ((op !== E.Op.GetProp && op !== E.Op.SetProp) || this.keyAt(pc) === "" || (seen.length < E.MOST_SHAPES && this.casesAt(this.cacheAt(pc)) <= 4 && !this.thinned.has(this.cacheAt(pc)))) continue;
      this.crowded.set(this.cacheAt(pc), op !== E.Op.GetProp);
      layouts.list(this.keyAt(pc), op !== E.Op.GetProp);
    }
  }

  /** The caches that have seen many shapes, and whether they are for stores. */
  private readonly crowded = new Map<int, boolean>();

  private tableOf(cache: int): Table {
    const stores = this.crowded.get(cache);
    if (stores === undefined) return NO_TABLE;
    const key = this.symbols.get(cache) ?? E.textOfKey(this.code.caches[cache].key);
    if (!tables.has(stores + key)) tables.set(stores + key, new Table(layouts.table(key, stores), !stores && layouts.isOnlyGot(key)));
    return tables.get(stores + key)!;
  }

  cachedText(cache: int, field: string): string {
    if (field === "among") return this.guessed.has(cache) ? "" : (this.among.get(cache) ?? "");
    return field === "spelling" ? (this.extras.get(cache)?.key ?? "") : this.tableOf(cache).text;
  }

  constant(i: int): number | string | null | undefined {
    const k = this.code.constants[i];
    return typeof k === "number" || typeof k === "string" || k === null ? k : undefined;
  }

  thing(i: int): Thing | null {
    const k = this.code.constants[i];
    return k instanceof E.Pattern ? literalOf(k) : null;
  }

  thingAt(pc: int): Thing | null {
    const known = this.known.get(pc);
    if (known?.kind === E.Settled.Brief) return briefOf(known.value);
    const pattern = known?.kind === E.Settled.RegExp ? patternMarked(known.value) : undefined;
    return pattern === undefined ? null : promisedOf(pattern);
  }

  handlerFor(pc: int): int {
    return E.handlerFor(this.code, pc);
  }

  private op(pc: int): int {
    return pc >= EXTRA ? this.extras.get(pc)!.op : this.code.ops[pc];
  }

  private isIn(pc: int, first: E.Op, last: E.Op): boolean {
    return this.op(pc) >= first && this.op(pc) <= last;
  }

  private truncates(pc: int): boolean {
    return this.isIn(pc, E.Op.Shl, E.Op.Xor) || this.isIn(pc, E.Op.ShlI, E.Op.OrI) || this.op(pc) === E.Op.BitNot;
  }

  private readonly before = new Map<int, int>();

  /** Of what is in the register before the instruction. */
  /** What has put something in the register, if there is no other way here. */
  private lastToWrite(pc: int, register: int): int {
    const starts = this.code.starts;
    if (this.before.size === 0) for (let i = 1; i < starts.length; i++) this.before.set(starts[i], starts[i - 1]);
    for (let at = pc, left = 24; left > 0 && at > 0 && !this.code.at.labels.has(at); left--) {
      at = this.before.get(at)!;
      if (othersWritten(this.code, at).includes(register)) return -1;
      if (writesFirst(this.op(at)) && this.unit(at + 1) === register) return at;
    }
    return -1;
  }

  private isComputed(pc: int, register: int): boolean {
    const at = this.lastToWrite(pc, register);
    return at >= 0 && (this.isIn(at, E.Op.Sub, E.Op.Xor) || this.isIn(at, E.Op.SubI, E.Op.BitNot) || this.op(at) === E.Op.LoadI);
  }

  private readonly sums = new Map<int, Sum>();

  /** A variable that starts with a literal, and is only added to or taken from. */
  private sumIn(r: int): Sum {
    const { starts, handlers, locals, constants } = this.code;
    if (r < this.field("parameters") || r >= locals) return Sum.No;
    if (this.sums.has(r)) return this.sums.get(r)!;
    const isOwn = (at: int, k: int): boolean => {
      const from = this.lastToWrite(at, this.unit(at + k));
      return this.unit(at + k) === r || (from >= 0 && this.op(from) === E.Op.Mov && this.unit(from + 2) === r);
    };
    const keeps = (at: int): boolean => {
      if (this.truncates(at) || this.isIn(at, E.Op.LoadI, E.Op.LoadTDZ) || this.isIn(at, E.Op.Inc, E.Op.Dec)) return true;
      if (this.op(at) === E.Op.LoadK) return typeof constants[this.unit(at + 2)] === "number" && constants[this.unit(at + 2)] !== 0;
      return ((this.isIn(at, E.Op.Add, E.Op.Sub) || this.isIn(at, E.Op.AddI, E.Op.SubI)) && isOwn(at, 2)) || (this.op(at) === E.Op.Add && isOwn(at, 3));
    };
    const writers = starts.filter(at => writesFirst(this.op(at)) && this.unit(at + 1) === r);
    const isPlain = writers.every(at => keeps(at)) && !starts.some(at => othersWritten(this.code, at).includes(r)) && !handlers.some((unit, i) => i % 4 === 3 && (unit & 0xffff) === r);
    const mayBeText = writers.some(at => this.op(at) === E.Op.Add && !this.isComputed(at, this.unit(at + (isOwn(at, 2) ? 3 : 2))));
    const isTakenFrom = writers.some(at => this.op(at) === E.Op.Sub || this.op(at) === E.Op.SubI);
    this.sums.set(r, !isPlain || (mayBeText && isTakenFrom) ? Sum.No : mayBeText ? Sum.OrText : Sum.Yes);
    return this.sums.get(r)!;
  }

  /** `least` says whether "-0" will do. */
  private isNeverMinusZero(pc: int, register: int, least: Sum, depth: int = 0): boolean {
    if (this.sumIn(register) >= least) return true;
    const at = depth < 4 ? this.lastToWrite(pc, register) : -1;
    if (at < 0) return false;
    if (this.op(at) === E.Op.Mov) return this.isNeverMinusZero(at, this.unit(at + 2), least, depth + 1);
    if (this.op(at) !== E.Op.Add) return this.truncates(at) || this.op(at) === E.Op.LoadI;
    return [2, 3].some(k => this.isNeverMinusZero(at, this.unit(at + k), least, depth + 1) && (least === Sum.OrText || this.isComputed(at, this.unit(at + 5 - k)) || this.isNeverMinusZero(at, this.unit(at + 5 - k), least, depth + 1)));
  }

  /** It has just been left over from a division by the other, which only neglects the sign if that is above zero. */
  private isRestOf(pc: int, register: int, by: int): boolean {
    const from = pc - 4;
    return this.code.starts.includes(from >>> 0) && !this.code.at.labels.has(pc >>> 0) && this.op(from) === E.Op.Mod && this.unit(from + 1) === register && this.unit(from + 3) === by;
  }

  private ignoresSign(pc: int, register: int): boolean {
    const [x, y] = [this.code.ops[pc + 2], this.code.ops[pc + 3]];
    if (this.op(pc) === E.Op.Add) return x !== y && (this.isRestOf(pc, register, register === x ? y : x) || this.isNeverMinusZero(pc, register === x ? y : x, Sum.OrText));
    if (this.op(pc) === E.Op.Sub) return register !== x && this.isNeverMinusZero(pc, x, Sum.Yes);
    return this.op(pc) !== E.Op.SubI || y !== 0;
  }

  asks(pc: int, register: int, ofResult: int): int {
    const passesOn = this.moves(pc) || this.isIn(pc, E.Op.ToNumber, E.Op.ToNumeric);
    const itself = passesOn ? ofResult & Ask.Itself : this.truncates(pc) || this.op(pc) === E.Op.JAnd || this.op(pc) === E.Op.JNotAnd ? 0 : Ask.Itself;
    const integer = passesOn ? ofResult & Ask.Integer : this.makesDouble(pc, register) ? 0 : Ask.Integer;
    return (this.asksOfValue(pc, register, ofResult) & ~(Ask.Integer | Ask.Itself)) | integer | itself;
  }

  /** It has been computed from integers. */
  private isLong(pc: int, register: int, depth: int): boolean {
    const { starts, at } = this.code;
    let i = starts.indexOf(pc >>> 0);
    while (i > 0 && !at.labels.has(starts[i]) && this.unit(starts[i - 1] + 1) !== register) i--;
    if (i <= 0 || at.labels.has(starts[i]) || depth > 3) return false;
    const from = starts[i - 1], isWhole = (k: int): boolean => this.kinds[from + k] === 1 || this.isLong(from, this.unit(from + k), depth + 1);
    return this.isIn(from, E.Op.Add, E.Op.Mul) ? isWhole(2) && isWhole(3) : this.isIn(from, E.Op.AddI, E.Op.MulI) && isWhole(2);
  }

  private makesDouble(pc: int, register: int): boolean {
    if (!this.isProfiled()) return false;
    const op = this.op(pc), result = this.noted(pc, -1);
    const isFraction = (kinds: int): boolean => (kinds & E.FRACTION) !== 0 && (kinds & ~(E.FRACTION | 3)) === 0;
    if (this.isIn(pc, E.Op.Add, E.Op.Mul)) return isFraction(result) && [2, 3].some(k => isFraction(this.kinds[pc + k]) && !this.isLong(pc, this.unit(pc + k), 0));
    if (op === E.Op.Div) return isFraction(result) && !(this.truncates(pc + 4) && this.unit(pc + 6) === this.unit(pc + 1)) && this.builtin(pc + 4) !== "floor";
    if (this.isIn(pc, E.Op.Lt, E.Op.Ge)) return isFraction(this.kinds[pc + 2] | this.kinds[pc + 3]);
    if (this.isIn(pc, E.Op.JLt, E.Op.JNGe)) return isFraction(this.kinds[pc + 1] | this.kinds[pc + 2]);
    if (op === E.Op.SetElem) return register === this.unit(pc + 3) && register !== this.unit(pc + 2) && this.holdsAt(pc) === E.Holds.Doubles;
    if (op === E.Op.SetProp) return register !== this.unit(pc + 1) && this.takesDoubles(pc);
    return op === E.Op.CallMethod && register >= this.unit(pc + 4) && OF_DOUBLES.includes(this.builtin(pc));
  }

  private asksOfValue(pc: int, register: int, ofResult: int): int {
    const op = this.op(pc);
    const value = Ask.Low | Ask.High;
    if (this.truncates(pc) || op === E.Op.JAnd || op === E.Op.JNotAnd) return Ask.Low;
    if (this.isIn(pc, E.Op.Add, E.Op.Sub) || this.isIn(pc, E.Op.AddI, E.Op.SubI) || this.isIn(pc, E.Op.Inc, E.Op.Dec)) {
      const sign = (ofResult & Ask.Sign) !== 0 && !this.ignoresSign(pc, register) ? Ask.Sign : 0;
      return (ofResult & (value | Ask.Whole)) | sign | ((ofResult & (Ask.Sum | Ask.Narrow)) !== 0 ? Ask.Sum : 0);
    }
    if (op === E.Op.Mov || this.isIn(pc, E.Op.ToNumber, E.Op.ToNumeric) || op === E.Op.ToKey) return ofResult;
    if (this.isIn(pc, E.Op.Lt, E.Op.StrictNe) || this.isIn(pc, E.Op.StrictEqI, E.Op.StrictNeI) || this.isIn(pc, E.Op.JLt, E.Op.JStrictNeI)) return value;
    if (op === E.Op.Div && (ofResult & Ask.High) === 0) return value;
    if (op === E.Op.Div && register !== this.unit(pc + 3)) return value | (ofResult & Ask.Sign);
    if (op === E.Op.Div || (op === E.Op.SetProp && register !== this.unit(pc + 1) && this.takesDoubles(pc))) return value | Ask.Sign;
    const staysDouble = (this.noted(pc, -1) & E.FRACTION) !== 0 || (ofResult & (Ask.Whole | Ask.High)) === Ask.High;
    if (op === E.Op.Mul || op === E.Op.MulI) return Ask.All & ~(staysDouble ? Ask.Whole : 0) & ~(Ask.Sign & ~ofResult);
    if (this.isIn(pc, E.Op.JTrue, E.Op.JFalse) || op === E.Op.Not) return Ask.All & ~Ask.Sign;
    const isLarge = op === E.Op.Mod && (this.seen(pc, register) & 2) !== 0;
    if (isLarge && (!this.sawFractions(pc, register) || (register !== this.unit(pc + 3) && this.seen(pc, -1) === 1))) return value | Ask.Whole | (ofResult & Ask.Sign);
    if ((op !== E.Op.GetElem && op !== E.Op.SetElem) || register === this.code.ops[pc + (op === E.Op.GetElem ? 2 : 1)]) return Ask.All;
    const met = (this.met.get(pc) ?? 0) as u16;
    if (op === E.Op.SetElem && register === this.code.ops[pc + 3]) return E.metOnly(met, 0) || this.holdsAt(pc) === E.Holds.Doubles ? value | Ask.Sign : Ask.All;
    return E.metOnly(met, op === E.Op.GetElem ? E.Met.Element | E.Met.Frozen : E.Met.Element | E.Met.Hole) ? value | Ask.Whole : Ask.All & ~Ask.Sign;
  }

  private takesDoubles(pc: int): boolean {
    const key = this.keyAt(pc);
    const holds = (l: Layout | null): int => (l?.isFitted === true && l!.keys.includes(key) ? upTo(l!, l!.keys.indexOf(key) + 1).kinds : 0);
    return this.accesses.get(pc)?.every(a => (holds(a.next ?? a.layout) | 1) === 3) === true;
  }

  walks(loop: int): int {
    const steps = this.isIn(loop + 1, E.Op.IterNext, E.Op.IterNextPair);
    return steps && this.seen(loop + 1, this.unit(loop + 3)) === 1 << E.KINDS.indexOf("ArrayIter") ? this.unit(loop + 3) : -1;
  }

  increases(pc: int): boolean {
    const adds = this.op(pc) === E.Op.Add || (this.op(pc) === E.Op.AddI && this.unit(pc + 3) < 32768);
    return this.op(pc) === E.Op.Inc || (adds && this.unit(pc + 1) === this.unit(pc + 2));
  }

  limits(pc: int): int {
    return this.isIn(pc, E.Op.JLt, E.Op.JNGe) || this.isIn(pc, E.Op.JLtI, E.Op.JNGeI) ? this.unit(pc + 1) : -1;
  }

  appendsTo(pc: int): int {
    if (this.op(pc) !== E.Op.Add || (this.seen(pc, -1) & ~FORMS) !== 1 << E.KINDS.indexOf("string") || !this.isHot(pc, 1)) return -1;
    const isPart = this.op(pc + 4) !== E.Op.Add && this.unit(pc + 1) !== this.unit(pc + 2) && this.unit(pc + 2) < this.code.locals;
    return this.unit(pc + 1) === this.unit(pc + 2) || (isPart && this.comesBack(pc)) ? this.unit(pc + 2) : -1;
  }

  /** `s = s + a + b` */
  private comesBack(pc: int): boolean {
    let sum = this.unit(pc + 1);
    for (const next of this.code.starts.filter(at => at > pc && at < pc + 64)) {
      if (this.op(next) === E.Op.Add && this.unit(next + 2) === sum) sum = this.unit(next + 1);
      if (sum === this.unit(pc + 2)) return true;
    }
    return false;
  }

  computes(pc: int): boolean {
    return this.moves(pc) || this.isIn(pc, E.Op.Add, E.Op.BitNot) || this.isIn(pc, E.Op.ToNumber, E.Op.ToNumeric);
  }

  moves(pc: int): boolean {
    return this.op(pc) === E.Op.Mov;
  }

  putsAway(pc: int, register: int): boolean {
    const op = this.op(pc);
    if (op === E.Op.SetElem) return this.unit(pc + 1) !== register && this.unit(pc + 2) !== register;
    return op === E.Op.Return || (op === E.Op.ArrayPush && this.unit(pc + 1) !== register);
  }

  ambiguity(pc: int): int {
    if (this.isProfiled()) return 0;
    const op = this.op(pc);
    if (op === E.Op.Add) return 1;
    return (op >= E.Op.Eq && op <= E.Op.StrictNe) || (op >= E.Op.JEq && op <= E.Op.JStrictNe) ? 2 : 0;
  }

  wantsObject(pc: int): boolean {
    const op = this.op(pc);
    if (op === E.Op.SetProp) return true;
    const key = op === E.Op.GetProp ? this.code.caches[this.code.ops[pc + 3]].key : "";
    return typeof key === "string" && key !== "" && !TEXT_METHODS.includes(key);
  }

  callees(pc: int, name: string = ""): Subject[] {
    const found: Subject[] = [];
    if (name !== "") {
      for (const g of byName.get(name)?.slice() ?? []) if (g.hasRun()) found.push(g);
    } else if (!this.isProfiled() || this.kinds[pc] === 0) {
      const named = byName.get(this.builtin(pc));
      if (named !== undefined && named.length <= 2) for (const g of named) found.push(g);
    } else {
      const all = this.called.get(pc)?.map(usable) ?? [];
      if (all.length > (this.isHot(pc, 1) ? E.MOST_CALLEES : 3) || all.includes(null)) return found;
      for (const g of all.sort((a, b) => b!.calls - a!.calls)) if (g!.hasRun()) found.push(g!);
    }
    return found;
  }

  callsAt(): int[] {
    return [...this.called.keys()];
  }

  builtin(pc: int): string {
    return this.code.at.calleeNames.get(pc) ?? "";
  }

  private readonly calledNatives = new Map<int, Gc<Set<int>>>();

  noteNative(pc: int, origin: int): void {
    if (!this.calledNatives.has(pc)) this.calledNatives.set(pc, new Set<int>());
    this.calledNatives.get(pc)!.add(origin);
  }

  natives(pc: int): string[] | null {
    const seen = this.calledNatives.get(pc);
    return seen === undefined || seen.has(E.MANY) ? null : [...seen].map(origin => "-" + origin);
  }

  /** Of those that it gives to Dough modules. */
  shareOfCallbacks(): number {
    const doors = [...this.calledNatives].filter(([, seen]) => [...seen].some(origin => origin >= OF_GUEST && origin !== E.MANY));
    const helpers = doors.flatMap(([, seen]) => [...seen].flatMap(origin => visitors!.helpers.get(origin)?.slice() ?? [])).flatMap(title => byName.get(title)?.slice() ?? []);
    return Math.max(0, ...helpers.map(g => g.share), ...doors.flatMap(([pc]) => (this.called.get(pc)?.slice() ?? []).map(g => g?.share ?? 0)));
  }

  shareOf(pc: int, callee: Subject, share: number): number {
    return this.isProfiled() ? Math.min((this.counts[pc] * share) / Math.max(this.callsOf(callee as Guest), 1), 1) : 1;
  }

  inlines(pc: int, callee: Subject, isInLoop: boolean, share: number): boolean {
    const code = (callee as Guest).code;
    if ((code.isResumable && !this.isProfiled()) || code.notesArguments) return false;
    if (!this.isProfiled()) return code.ops.length <= (isInLoop ? 100 : 40);
    if (callee.weight() <= TINY || (code.kind === E.Kind.Generator && callee.weight() <= LARGE)) return true;
    if (WORTH === 0) return code.ops.length <= 200 && this.counts[pc] * 5000 >= this.whole;
    return callee.weight() <= LARGE && callee.weight() * this.whole * haste <= WORTH * Math.min(this.counts[pc] * share, this.callsOf(callee as Guest));
  }

  weightWithCallees(latest: (id: int) => Guest, depth: int, hurry: number): number {
    let sum = this.weight();
    haste = hurry;
    for (const [pc, list] of depth === 0 ? new Map<int, Gc<(Guest | null)[]>>() : this.called) {
      for (const g of list) if (g !== null && sum < this.weight() + 4000 && this.inlines(pc, latest(g.id), false, 1)) sum += latest(g.id).weightWithCallees(latest, depth - 1, hurry);
    }
    return Math.min(sum, this.weight() + 4000);
  }

  /** In the time in which this one was counted. */
  private callsOf(callee: Guest): number {
    return callee.isProfiled() ? (callee.counts[0] * this.whole) / callee.whole : 0;
  }

  constructs(pc: int): boolean {
    return this.op(pc) === E.Op.New;
  }

  onlyComputes(depth: int): boolean {
    return depth < 4 && this.isProfiled() && this.code.starts.every(pc => {
      if (this.op(pc) === E.Op.Call) return this.callees(pc).length === 1 && this.callees(pc)[0].onlyComputes(depth + 1);
      if (this.isIn(pc, E.Op.Add, E.Op.BitNot)) return (this.noted(pc, -1) & ~(E.FRACTION | 3)) === 0;
      return this.isIn(pc, E.Op.Mov, E.Op.LoadI) || this.isIn(pc, E.Op.GetScoped0, E.Op.GetScoped) || this.isIn(pc, E.Op.Return, E.Op.ReturnUndefined);
    });
  }

  globalAt(pc: int): int {
    if (!this.isIn(pc, E.Op.GetGlobal, E.Op.SetGlobal)) return 0;
    return assigned.get(this.code.caches[this.unit(pc + (this.op(pc) === E.Op.GetGlobal ? 2 : 1))].key) ?? 0;
  }

  callsInLoop(): boolean {
    return this.isForeseen && this.callsAt().some(pc => pc < EXTRA && terrainOf(this.code).loop[pc] >= 0);
  }

  isHot(pc: int, share: number): boolean {
    if (this.isForeseen && pc < EXTRA && terrainOf(this.code).loop[pc] >= 0) return true;
    return this.isProfiled() && !isThorough ? this.counts[pc] * share * 20000 >= this.whole * haste : this.code.ops.length <= 600;
  }

  isProfiled(): boolean {
    return this.kinds.length > 0;
  }

  isHuge(): boolean {
    return this.code.ops.length > HUGE && (!this.isProfiled() || this.code.ops.length * this.registers() > 4e8);
  }

  needsCutting(): boolean {
    return this.hasRun() && !this.isHuge() && this.weight() > HUGE;
  }

  goesRound(pc: int): boolean {
    return this.counts[pc] >= Math.max(isThorough ? 20 : (least * this.whole) / 8, 20, isThorough || this.isForeseen ? 0 : 20 * this.counts[0]);
  }

  hasRun(): boolean {
    return this.isProfiled() && this.wasExecuted(0);
  }

  onlyTests(pc: int): boolean {
    const op = this.op(pc);
    return (op === E.Op.Not || this.isIn(pc, E.Op.StrictEq, E.Op.StrictNe) || this.isIn(pc, E.Op.StrictEqI, E.Op.JNeNull) || this.isIn(pc, E.Op.JStrictEq, E.Op.JStrictNe) || this.isIn(pc, E.Op.JStrictEqI, E.Op.JNotTypeOf));
  }

  isCall(pc: int): boolean {
    const op = this.op(pc);
    return op === E.Op.Call || op === E.Op.CallMethod || op === E.Op.New;
  }

  /** The place in `usual` of what it may call, or 0. */
  private usualAt(pc: int, choice: int): int {
    if (this.isProfiled() && this.kinds[pc] !== 0 && !this.isForeseen && this.called.has(pc) && !this.calledNatives.has(pc)) return 0;
    const places: int[] = [];
    for (let i = 1; i < E.usual.length; i++) if (E.usual[i].name === this.builtin(pc) && E.usual[i].name !== "") places.push(i);
    return places.at(choice) ?? 0;
  }

  /** Unless it is mostly over after a few comparisons. */
  private picks(pc: int): boolean {
    if (!this.isProfiled() || this.isForeseen || !this.wasExecuted(pc)) return true;
    let compared = 0;
    for (let i = 0; i < this.unit(pc + 3); i++) compared += this.counts[pc + 4 + i * 5];
    return compared > this.counts[pc] * 6;
  }

  private literalAt(pc: int): number {
    const v = this.code.at.reads.get(pc);
    return v?.writes === 1 && this.noted(pc, -1) !== 0 && (this.noted(pc, -1) & ~(E.FRACTION | 3)) === 0 ? v.literal : Infinity;
  }

  private listerFor(pc: int): int {
    const key = this.unit(pc + 3);
    const around = this.code.starts.filter(at => at < pc && this.op(at) === E.Op.ForInNext && this.unit(at + 3) + this.unit(at + 4) * 65536 > pc);
    const at = around.findLast(at => key === this.unit(at + 1) || (this.op(at + 5) === E.Op.Mov ? key === this.unit(at + 6) : key >= this.code.locals));
    return at === undefined ? -1 : this.unit(at + 2);
  }

  private callsNative(pc: int): boolean {
    const seen = this.isProfiled() && this.kinds[pc] !== 0 && (this.calledNatives.has(pc) || this.called.has(pc));
    return seen ? !this.called.has(pc) : customs!.isBuiltIn(E.keyOfString(this.builtin(pc)));
  }

  /** It goes by the class of an object, or they look alike. */
  private varies(pc: int): boolean {
    if (this.calledNatives.get(pc)?.has(E.MANY) !== true) return false;
    const sizes = this.called.get(pc)?.map(g => g?.size() ?? 0) ?? [];
    return sizes.length > 0 && (this.op(pc) !== E.Op.Call || 2 * new Set<int>(sizes).size <= sizes.length);
  }

  isBrisk(pc: int, isInLoop: boolean): boolean {
    if (allIsBrisk || this.isOutOfTheWay(pc)) return allIsBrisk;
    if (this.isProfiled() && this.wasExecuted(pc) && !this.isForeseen) return this.isHot(pc, 1);
    return isInLoop || (!this.code.runsOnce && (this.fn === null || this.isForeseen || this.code.starts.some(at => this.op(at) === E.Op.Loop)));
  }

  holderAt(pc: int, isInLoop: boolean): int {
    const op = this.op(pc);
    if ((op !== E.Op.GetProp && op !== E.Op.SetProp && op !== E.Op.InitProp) || !this.isBrisk(pc, isInLoop)) return -1;
    const cache = this.cacheAt(pc);
    if (this.paths.has(pc) || ["cases", "isLength", "isOfTexts"].some(field => this.cached(cache, field, -1) !== 0) || this.cachedText(cache, "table") !== "") return -1;
    return this.code.ops[pc + (op === E.Op.GetProp ? 2 : 1)];
  }

  private readonly paths = new Map<int, int>();

  private readonly chains = new Map<int, Chained>();

  findPaths(): void {
    if (this.code.runsOnce) return;
    for (const [pc, chain] of customs!.chainsIn(this.code)) {
      if (!this.needsCutting() && hasRoomIn("chains")) this.chains.set(pc, chain.at(placeFor("chains", this.id + ":" + pc)));
    }
    for (const pc of this.code.starts) {
      const name = this.accesses.has(pc) ? "" : customs!.steadyPathAt(this.code, pc);
      if (name !== "" && hasRoomIn("paths")) this.paths.set(pc, placeFor("paths", name));
    }
  }

  private guessedNumbers: Numbers | null = null;

  private numbers(): Numbers {
    return (this.guessedNumbers ??= new Numbers(this.code, terrainOf(this.code)));
  }

  holdsDoubles(register: int): boolean {
    return this.numbers().holdsDoubles(register);
  }

  heldIn(head: int, register: int): int {
    const loop = terrainOf(this.code).loop[head];
    return loop < 0 ? 0 : this.numbers().heldIn(loop, register);
  }

  private onTheWay: Gc<Set<int>> | null = null;

  /** It leads to a `throw`, or it takes one to get there. */
  /** A store to a place that is computed, which takes little of the time. */
  isBesideLoops(pc: int): boolean {
    const terrain = terrainOf(this.code);
    return terrain.loop[pc] < 0 && !terrain.isSpelt(pc, this.unit(pc + 2)) && this.code.starts.some(at => terrain.loop[at] >= 0);
  }

  isOutOfTheWay(pc: int): boolean {
    if (this.onTheWay !== null) return !this.onTheWay.has(pc);
    const terrain = terrainOf(this.code);
    const reached = new Set<int>([0]);
    for (const at of reached) for (const next of terrain.successors(at)) if (terrain.isDoomed[next] === 0) reached.add(next);
    return !(this.onTheWay = reached).has(pc);
  }

  isCheap(pc: int): boolean {
    const op = this.op(pc) as E.Op;
    if (this.handlerFor(pc) >= 0) return false;
    if (op === E.Op.Call || (op === E.Op.CallMethod && !this.listings.has(pc))) return true;
    if (this.wasExecuted(pc) && op !== E.Op.SetGlobal && this.effectOf(pc) === Effect.Heavy) return false;
    return CHEAP.some(([first, last]) => op >= first && op <= last);
  }

  wasExecuted(pc: int): boolean {
    return this.kinds[pc] !== 0 && !this.isTooLarge;
  }

  reentries(): int[] {
    const found: int[] = [];
    for (const pc of this.code.starts) if (this.op(pc) === E.Op.Loop && this.isProfiled() && !this.isPutOff && this.goesRound(pc)) found.push(pc);
    return found;
  }

  private lookouts: Set<int> | null = null;

  /** As far out as a round is short */
  private findLookouts(): Set<int> {
    const terrain = terrainOf(this.code), found = new Set<int>();
    for (const inner of this.reentries()) {
      let at = inner;
      for (let up = terrain.ends.has(at) ? terrain.around(at) : -1; up >= 0 && this.op(up) === E.Op.Loop && this.counts[inner] < 1e5 * this.counts[up]; up = terrain.around(at)) at = up;
      found.add(at);
    }
    return found;
  }

  /** One that does not wait for anything. */
  isModule(): boolean {
    return this.code.isResumable && this.code.isProgram;
  }

  takesValues(): boolean {
    const canWait = this.isProfiled() && !this.isModule() && !this.code.needsArguments;
    return (!this.code.isResumable || canWait) && !this.code.notesArguments && this.passed() <= E.MOST_VALUES && (this.code.isPlain || this.code.isConstructor) && !this.needsCutting();
  }

  private passed(): int {
    if (!this.code.needsArguments) return this.code.parameters;
    if (this.needsBoth()) return this.code.parameters;
    return this.counted !== 0 && (this.counted & (this.counted - 1)) === 0 ? 31 - Math.clz32(this.counted) : 32;
  }

  /** It counts its arguments, and has been given as many as it names, but not always. */
  needsBoth(): boolean {
    return this.code.needsArguments && this.code.parameters < 30 && ((this.counted >> this.code.parameters) & 1) !== 0 && this.counted !== 1 << this.code.parameters;
  }

  bitFor(origin: number, isText: boolean): int {
    while (this.classes.length < E.MORE_KINDS) this.classes.push(0);
    for (let i = isText ? 0 : E.FORMS; i < (isText ? E.FORMS : E.MORE_KINDS); i++) {
      this.classes[i] ||= origin;
      if (this.classes[i] === origin) return 1 << (E.KINDS.length + i);
    }
    return 1 << E.KINDS.indexOf("unknown");
  }

  /** What has been narrow may be wide. The classes of flat texts come first. */
  expectTexts(origins: number[]): void {
    if (!this.isProfiled()) return;
    const [narrow, wide, ...ropes] = origins.map<int>(origin => this.bitFor(origin, true));
    const rope = ropes[0] | ropes[1];
    const more = (kinds: int): int => ((kinds & (narrow | ropes[0])) === 0 ? kinds : kinds | narrow | wide | ((kinds & rope) !== 0 ? rope : 0));
    this.kinds = this.kinds.map(more);
    this.given = this.given.map(more);
    for (const [pc, kinds] of this.elements) this.elements.set(pc, more(kinds));
  }

  kindsOfValues(): Type[] {
    return usual.concat(this.classes.map(origin => byOrigin.get(origin) ?? usual[E.KINDS.indexOf("unknown")]));
  }

  firstExactKind(): int {
    return E.KINDS.length;
  }

  forms(): int {
    return FORMS;
  }

  seen(pc: int, register: int): int {
    return this.noted(pc, register) & ~E.FRACTION;
  }

  private noted(pc: int, register: int): int {
    if (!this.isProfiled() || pc < 0) return 0;
    if (register < 0) return this.kinds[pc] & ~(E.EXECUTED | E.EVENTFUL);
    if ((this.op(pc) === E.Op.CallSpread || this.op(pc) === E.Op.CallApply) && register >= this.code.ops[pc + 5]) return this.kinds[pc + 5];
    let all = 0;
    for (let k = pc + 1; k < pc + 6 && (this.kinds[k] & E.EXECUTED) === 0; k++) if (this.code.ops[k] === register) all |= this.kinds[k];
    return all;
  }
}

const MORE = ((1 << E.MORE_KINDS) - 1) << E.KINDS.length;
const FORMS = ((1 << E.FORMS) - 1) << E.KINDS.length;
const ROOM_FOR_CALLEES = new Map<int, int>([[E.Op.InitFields, 3], [E.Op.GetIter, 2], [E.Op.IterNext, 5], [E.Op.StepInner, 5], [E.Op.SetSuper, 5]]);
for (const op of [E.Op.Call, E.Op.CallMethod, E.Op.New, E.Op.CallForward, E.Op.ForwardRest, E.Op.CallTwin, E.Op.SuperCall, E.Op.CallSpread, E.Op.CallApply]) ROOM_FOR_CALLEES.set(op, E.MOST_CALLEES);
const usual: Type[] = [];
const byOrigin = new Map<number, Type>();
const byName = new Map<string, Gc<Guest[]>>();
export const calls = new Map<string, number>();
/** Among how many processes the work is divided, and which one this is. */
const positions: string[] = [];
/** Nothing will be added later, whatever the program meets. */
let isFinal = false;
let shares = 1;
let share = 0;
/** The functions that have executed the fewest instructions, so much of all between them, are left to the interpreter. */
const UNITS_FOR_A_MATCH = 30;
const NEGLIGIBLE = Number(getenv("DOUGH_NEGLIGIBLE") ?? 0.0002);
let least: number = 0;
/** A copy that has more hands over at once. */
const MOST_VARIABLES = 30000;
/** Beyond that it is cut after all. */
const MOST_IN_ONE = Number(getenv("DOUGH_MOST_IN_ONE") ?? 2 * MOST_VARIABLES);
/** A function of which more has run is cut in pieces. */
const HUGE = 15 * E.PIECE;
/** For tests: also what is not worth it is compiled. */
let isThorough = false;
let broken = 0;
export const byCode = new Map<E.Code, Guest>();
class Table {
  first = 0;
  hasSlots = false;
  hasListed = false;
  /** Without the zeros at both ends. */
  readonly text: string;

  constructor(
    all: string,
    readonly listsGetters: boolean,
  ) {
    let end = all.length;
    while (this.first < end && all.charCodeAt(this.first) === 0) this.first++;
    while (end > this.first && all.charCodeAt(end - 1) === 0) end--;
    this.text = all.slice(this.first, end);
    for (let i = this.first; i < end; i++) {
      this.hasSlots ||= all.charCodeAt(i) > 0 && all.charCodeAt(i) < E.LISTED;
      this.hasListed ||= all.charCodeAt(i) >= E.LISTED;
    }
  }
}

const NO_TABLE = new Table("", false);
export const tables = new Map<string, Table>();

export const byId = new Map<int, Guest>();
export const layouts = new Layouts(placeFor);

/** Where arrays are made that have only had integers. */
const undecided = new Set<string>();

/** They are made like those that they are mostly used together with. */
function decidePacking(guests: Guest[]): void {
  const lead = new Map<string, number>();
  for (const g of guests) {
    for (const [pc, names] of g.origins) {
      const weight = [...names].some(isPackedAt) ? g.counts[pc] : 0 - 4 * g.counts[pc];
      for (const name of names) lead.set(name, (lead.get(name) ?? 0) + weight);
    }
  }
  for (const name of undecided) {
    const [id, pc] = name.split(" ").map<int>(n => Number(n) | 0);
    if (!byId.get(id)!.packs.has(pc)) byId.get(id)!.packs.set(pc, (lead.get(name) ?? 0) > 0);
  }
}

function isPackedAt(name: string): boolean {
  if (name === "" || name === "*") return name === "*";
  const [id, pc] = name.split(" ").map<int>(n => Number(n) | 0);
  return (fits || journal !== "") && byId.get(id)?.packs.get(pc) === true;
}

function roomAt(site: Site | null | undefined, least: int): int {
  if (site == null) return least;
  const passed = new Set<Layout | null>([...site.reached].map(l => l.parent));
  return Math.max(cheapestRoom([...site.reached].filter(l => !passed.has(l)), 24), least);
}

function roomFor(root: Layout): int {
  return cheapestRoom([...root.next].filter(l => l.next.size === 0), 64);
}

/** What it costs to outgrow the room, in slots, besides the new ones */
const MOVE = 20;

/** If objects end in one as often as in another */
function cheapestRoom(ends: Layout[], most: int): int {
  const sizes = ends.map(l => Math.min(l.keys.length, most)).sort((a, b) => b - a);
  let best = 0, least = Infinity, moved = 0;
  for (const room of sizes) {
    if (moved + room * sizes.length < least) (least = moved + room * sizes.length), (best = room);
    moved += room + MOVE;
  }
  return best;
}

/** What the numbers in a profile stand for. */
export class Legend {
  readonly paths = new Map<int, string>();
  readonly roots = new Map<int, int>();
  readonly ancestries = new Map<int, string>();
  /** By the number that the profile has for it */
  readonly renamed = new Map<int, int>();
  /** By root: what has yet to be claimed. */
  readonly inherited = new Map<int, Gc<string[]>>();
  readonly layouts = new Map<int, Layout>();
  readonly guests = new Map<int, Guest>();
  /** Functions of files that have been changed, and the roots that have inherited them. Null until it has been read. */
  gone: Set<int> | null = null;
  readonly goneRoots = new Set<int>();

  findGone(lines: string[], end: int, guests: Map<string, Guest>): Set<int> {
    const gone = new Set<int>(), marks = new Set<string>();
    const copied = lines.slice(lines.lastIndexOf(E.FITTING) + 1).filter(line => line.startsWith("N ")).map(line => line.slice(2));
    for (const line of [...lines.slice(0, end).filter((_, i) => i % 7 === 0), ...copied]) {
      const fingerprint = line.slice(line.indexOf(" ") + 1), [path, start] = placeIn(fingerprint);
      if (guests.has(fingerprint) || !path.startsWith("/") || !isAllowed(path)) continue;
      gone.add(parseInt(line) | 0);
      marks.add(E.nameOfPlace(path, Number(start) | 0));
    }
    if (gone.size > 0) for (const g of guests.values()) marks.delete(E.nameOfCode(g.code));
    for (const line of marks.size === 0 ? [] : lines.slice(end + 2, lines.lastIndexOf(E.MODULES_USED))) {
      if (line[0] === "r" && line.split("\0")[0].split("\x05").some(part => marks.has(part.slice(1)))) this.goneRoots.add(parseInt(line.slice(1)) | 0);
    }
    return gone;
  }

  constructor(
    readonly name: string,
    /** The numbers of functions are those that copies go by. */
    readonly isLive: boolean,
  ) {}

  /** Shapes that stand for what they begin with */
  readonly shortened = new Set<int>();

  /** There will be other names in their place. */
  leaveOut(names: Set<string>): void {
    if (names.size === 0) return;
    for (const [n, path] of [...this.paths]) {
      const steps = path.split("\0"), first = steps.findIndex((step, i) => i > 0 && names.has(step.slice(1)));
      if (first > 0) this.paths.set(n, steps.slice(0, first).join("\0")), this.shortened.add(n);
    }
  }

  read(line: string): void {
    const n = parseInt(line.slice(1)) | 0;
    const rest = line.slice(line.indexOf(" ") + 1);
    if (line[0] === "s") {
      this.roots.set(n, parseInt(rest) | 0);
      this.paths.set(n, rest.slice(rest.indexOf(" ") + 1));
    } else if (line[0] === "S") {
      this.roots.set(n, this.roots.get(parseInt(rest) | 0)!);
      this.paths.set(n, this.paths.get(parseInt(rest) | 0)! + rest.slice(rest.indexOf(" ") + 1));
    } else if (line[0] === "R") {
      this.inherited.get(n)!.push(...rest.split("\0").slice(1));
    } else {
      const [ancestry, ...parts] = rest.split("\0");
      if (!this.ancestries.has(n)) this.ancestries.set(n, layouts.named(ancestry));
      this.renamed.set(E.numberOfDigest(E.digest(ancestry.split("\x04")[1])), E.numberOfDigest(E.digest(this.ancestries.get(n)!)));
      this.inherited.set(n, parts);
    }
  }
}

/** Where the part about the functions ends */
function learnFickleFrom(lines: string[]): int {
  let end = 0;
  while (lines[end] !== "") end += 7;
  for (const key of lines[end + 1].split("\0").slice(1)) layouts.fickle.add(key);
  return end;
}

function numbers(given: string, separator: string): int[] {
  const line = flat(given), all: int[] = [];
  const between = separator.charCodeAt(0);
  let n: int = 0, start = 0, isPlain = true;
  for (let i = 0; i <= line.length && line.length > 0; i++) {
    const c = i === line.length ? between : line.charCodeAt(i);
    if (c >= 48 && c <= 57 && i - start < 15) n = n * 10 + (c - 48);
    else if (c !== between) isPlain = false;
    if (c !== between) continue;
    all.push(isPlain ? n | 0 : Number(line.slice(start, i)) | 0);
    n = 0;
    start = i + 1;
    isPlain = true;
  }
  return all;
}

function withoutCode(fingerprint: string): string {
  return fingerprint.slice(0, fingerprint.lastIndexOf("#")) + fingerprint.slice(fingerprint.lastIndexOf(":"));
}

export function readProfile(lines: string[], guests: Map<string, Guest>, isCurrent: boolean, legend: Legend): void {
  const byProfile = legend.guests;
  const add = (to: int[], more: int[], join: (a: int, b: int) => int): int[] => more.map((n, i) => (to.length === 0 ? n : join(to[i], n)));
  const end = learnFickleFrom(lines), texts = new Set<string>([...guests.keys()].map(withoutCode));
  for (let i = 0; i < end; i += 7) {
    const g = guests.get(lines[i].slice(lines[i].indexOf(" ") + 1));
    if (g !== undefined) byProfile.set(parseInt(lines[i]) | 0, g);
    else if (texts.has(withoutCode(lines[i].slice(lines[i].indexOf(" ") + 1)))) console.error("REJECTED as the code is another one here: " + lines[i]);
  }
  for (const line of lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP))) {
    const g = line[0] === "N" ? guests.get(line.slice(line.indexOf(" ", 2) + 1)) : undefined;
    if (g?.isProfiled() === true) byProfile.set(parseInt(line.slice(2)) | 0, g);
  }
  const gone = (legend.gone ??= legend.isLive ? new Set<int>() : legend.findGone(lines, end, guests));
  const isOld = (n: int): boolean => gone.has(n) || byProfile.get(n)?.code.source.isOld === true;
  const isOfOld = (shape: int): boolean => legend.goneRoots.has(legend.roots.get(shape) ?? 0);
  broken |= Number(lines[end + 1].split("\0")[0]) | 0;
  const seenReplaced = new Set<string>(lines[end + 1].split("\0").slice(1));
  const isReplacedElsewhere = (key: string): boolean => isFinal && layouts.fickle.has(key) && !seenReplaced.has(key);
  const idOf = (n: int): int => (legend.isLive ? n | 0 : (byProfile.get(n)?.id ?? 0));
  for (let i = end + 2; lines[i] !== E.MODULES_USED; i++) legend.read(lines[i]);
  legend.leaveOut(new Set<string>(lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP)).filter(line => line[0] === "e").map(line => line.slice(2))));
  const isShort = (n: int): boolean => legend.shortened.has(n);
  const layoutOf = (n: int): Layout => {
    const root = legend.roots.get(n)!;
    if (!legend.layouts.has(n)) legend.layouts.set(n, layouts.find(legend.paths.get(n)!, legend.ancestries.get(root)!));
    const l = legend.layouts.get(n)!;
    l.needsTwin ||= isShort(n) && l.keys.length > 0;
    for (const part of legend.inherited.get(root)!.splice(0)) {
      const way = parseInt(part) as E.Way;
      const id = E.isNative(way) ? parseInt(part.slice(2)) | 0 : idOf(parseInt(part.slice(2)) | 0);
      const key = part.slice(part.indexOf(" ", 2) + 1);
      if (id !== 0 && !isReplacedElsewhere(key)) l.family.claim(key, way, id, parseInt(part.slice(part.indexOf(",") + 1)) | 0);
    }
    return l;
  };
  const counted = new Set<Guest>();
  const lie = Number(valuesOf("--lie=").at(0) ?? getenv("DOUGH_LIE") ?? -1) | 0;
  for (let i = 0; i < end; i += 7) {
    const g = guests.get(lines[i].slice(lines[i].indexOf(" ") + 1));
    if (g === undefined) continue;
    const offers = lines[i + 6] === "" ? [] : lines[i + 6].split(" ").map(n => Number(n));
    const isFirst = !g.isProfiled();
    const before = new Map<int, Offer>(g.offered), counts = numbers(lines[i + 3], ",");
    const outweighs = (many: int[], few: int[], pc: int): boolean => !legend.isLive && (many.at(pc) ?? 0) / E.HARDLY_EVER > (few.at(pc) ?? 0);
    g.offered.clear();
    for (let k = 0; k < offers.length; k += 3) {
      const isWhole = offers[k + 1] === E.Settled.Object && offers[k + 2] > 31;
      const isPrototype = offers[k + 1] === E.Settled.Object && offers[k + 2] < 0;
      const value = offers[k + 1] === E.Settled.Closure || offers[k + 1] >= E.Settled.Forwarded ? idOf(offers[k + 2] as int) : isWhole ? offers[k + 2] & 31 : isPrototype ? 0 : offers[k + 2];
      const old = before.get(offers[k] as int);
      const isOpen = (offers[k + 1] === E.Settled.Closure || offers[k + 1] >= E.Settled.Forwarded) && isOld(offers[k + 2] | 0);
      if (isOpen && old !== undefined) g.offered.set(offers[k] as int, old);
      else if (isOpen && isFirst) g.vacant.add(offers[k] | 0);
      if (isOpen) continue;
      const offer = new Offer((0 + (offers[k + 1] as int)) as E.Settled, value, isWhole && old?.block !== "" ? legend.name + (offers[k + 2] >> 5) : "");
      if (isPrototype) offer.ancestry = legend.renamed.get(-offers[k + 2] | 0) ?? -offers[k + 2] | 0;
      if (old !== undefined && offer.block !== "" && sameBlock(old.block) !== sameBlock(offer.block)) blocks.set(sameBlock(offer.block), sameBlock(old.block));
      if (isFirst || g.vacant.delete(offers[k] | 0) || outweighs(counts, g.counts, offers[k] | 0) || (old?.kind === offer.kind && Object.is(old.value, offer.value))) g.offered.set(offers[k] as int, offer);
    }
    for (const [pc, old] of before) if (outweighs(g.counts, counts, pc)) g.offered.set(pc, old);
    const [classes, kinds] = lines[i + 1].split(";");
    const bits = classes.split(",").map<int>((origin, k) => g.bitFor(Number(origin), k < E.FORMS));
    const own = (n: int): int => ((n & MORE) === 0 ? n : bits.reduce<int>((all, bit, k) => all | (((n >> (E.KINDS.length + k)) & 1) * bit), n & ~MORE));
    const inOwnTerms = (line: string): int[] => numbers(line, ",").map(own);
    if (legend.isLive && g.isForeseen) g.dropGuesses(numbers(kinds, ","), numbers(lines[i + 4], ",").slice(0, -1));
    g.kinds = add(g.kinds, inOwnTerms(kinds), (a, b) => a | b);
    g.counts = add(g.counts, counts, (a, b) => Math.min(a + b, 2147483647));
    g.hadCopy ||= lines[i + 3].endsWith(",1");
    g.isForeseen ||= lines[i + 3].endsWith(",2");
    if (!counted.has(g)) g.whole += counts[counts.length - 2] * 1024;
    counted.add(g);
    g.share = g.code.starts.reduce<number>((sum, pc) => sum + g.counts[pc], 0) / g.whole;
    g.calls = Math.max(g.calls, parseInt(lines[i + 3]) | 0);
    const comma = lines[i + 4].lastIndexOf(",");
    g.given = add(g.given, inOwnTerms(lines[i + 4].slice(0, comma)), (a, b) => a | b);
    g.counted |= Number(lines[i + 4].slice(comma + 1)) | 0;
    const called = numbers(lines[i + 2], ",");
    for (const pc of g.code.starts) {
      const op = g.code.ops[pc] as E.Op;
      const isAccess = op === E.Op.GetElem || op === E.Op.SetElem || E.isKeyed(op);
      if (isAccess && called[pc + 1] > 0) g.shortest.set(pc, Math.min(g.shortest.get(pc) ?? Infinity, called[pc + 1] - 1));
      if (isAccess) g.elements.set(pc, (g.elements.get(pc) ?? 0) | own(called[pc + 2]));
      if (op === E.Op.SetElem && (called[pc] & E.Met.MayEnd) !== 0 && g.isBesideLoops(pc)) called[pc] |= E.Met.Other;
      if (op === E.Op.SetElem && (called[pc] & (E.Met.End | E.Met.MayEnd)) === E.Met.MayEnd) g.mayEnd.add(pc);
      if (op === E.Op.SetElem && (called[pc] & E.Met.MayEnd) !== 0) called[pc] = (called[pc] & ~E.Met.MayEnd) | E.Met.End;
      if ((isAccess || op === E.Op.In) && (called[pc] & E.Met.InMap) !== 0) g.inMaps.add(pc);
      if (isAccess || op === E.Op.In || op === E.Op.Inner || op === E.Op.CopyArray) g.met.set(pc, (g.met.get(pc) ?? 0) | (called[pc] & ~E.Met.InMap));
      if (op === E.Op.GetProp && called[pc] !== 0) g.otherCalls.add(g.cacheAt(pc));
      if (op === E.Op.GetProp && called[pc + 3] === E.MANY) g.leadsBack.set(pc, null);
      else if (op === E.Op.GetProp && byProfile.has(called[pc + 3]) && !g.leadsBack.has(pc)) g.leadsBack.set(pc, byProfile.get(called[pc + 3])!);
      if ((op === E.Op.Jump || op === E.Op.Loop) && called[pc] !== 0) g.skipped.add(pc);
      const trap = op === E.Op.GetProp || op === E.Op.SetProp ? byProfile.get(called[pc + 1]) : undefined;
      if (trap !== undefined) g.called.set(pc, [trap]);
      if (trap !== undefined) g.meets.set(g.cacheAt(pc), (g.meets.get(g.cacheAt(pc)) ?? 0) | called[pc + 2]);
      const noted = E.placeOfLength(op) < 0 ? 0 : called[pc + E.placeOfLength(op)];
      const length = noted > E.LENGTHS && noted < E.NAMELESS ? noted - E.LENGTHS : 0;
      if (length !== 0) g.lengths.set(pc, (g.lengths.get(pc) ?? length) === length ? length : E.VARIES);
      for (let k = pc; k < pc + (ROOM_FOR_CALLEES.get(op) ?? 0) && called[k] !== 0; k++) {
        if (called[k] >= E.NAMELESS || called[k] === E.MANY) g.noteNative(pc, called[k]);
        if (called[k] >= E.LENGTHS || isOld(called[k])) continue;
        if (!g.called.has(pc)) g.called.set(pc, []);
        const callee = byProfile.get(called[k]) ?? null;
        if (!g.called.get(pc)!.includes(callee)) g.called.get(pc)!.push(callee);
      }
    }
    const sites = numbers(lines[i + 5], " ");
    for (let k = 0; k < sites.length; k += 4) {
      const pc = sites[k];
      const shape = lie >= 0 && sites[k + 1] > 0 && sites[1] > 0 && (k + i + lie) % 5 === 0 ? sites[1] : sites[k + 1];
      const way = sites[k + 2];
      if (isOfOld(shape) || (way === E.Way.Older && !fitting.findsOld)) continue;
      if (way === E.Way.Older && pc >= 0 && E.placeOfSubject(g.code.ops[pc] as E.Op) === 0) {
        g.meetsOlder.set(pc, sites[k + 3] / 100);
        continue;
      }
      if (pc < 0) {
        if (!g.givenLayouts.has(-1 - pc)) g.givenLayouts.set(-1 - pc, []);
        g.givenLayouts.get(-1 - pc)!.push(shape === 0 || isShort(shape) ? null : layoutOf(shape));
        continue;
      }
      if (E.placeOfSubject(g.code.ops[pc] as E.Op) !== 0) {
        if (!g.subjects.has(pc)) g.subjects.set(pc, []);
        if (way === 1) g.looseSubjects.add(pc);
        else g.subjects.get(pc)!.push(shape === 0 || isShort(shape) ? null : layoutOf(shape));
        continue;
      }
      if (shape < 0) {
        if (!g.accesses.has(pc)) g.accesses.set(pc, []);
        if (!g.declared.has(pc)) g.declared.set(pc, new Set<int>());
        g.declared.get(pc)!.add(-shape);
        continue;
      }
      if (way === E.Way.Facet && sites[k + 3] < 256) g.facets.set(g.cacheAt(pc), sites[k + 3]);
      const isGuest = way === E.Way.Method || way === E.Way.Getter || way === E.Way.Setter;
      if (isGuest && isOld(sites[k + 3])) continue;
      const what = isGuest ? idOf(sites[k + 3]) : sites[k + 3];
      const said = shape === 0 || (isGuest && (what === 0 || isReplacedElsewhere(g.keyAt(pc)))) || (isShort(shape) && (way === E.Way.Add || layoutOf(shape).keys.length === 0)) ? null : layoutOf(shape);
      if (way === E.Way.OwnAccessor && said !== null && !g.makes(pc)) g.noteAccessor(pc, said, what);
      const l = way === E.Way.OwnAccessor ? null : said === null || g.makes(pc) || g.couldFind(pc, said, way as E.Way, what) ? said : null;
      if (l !== null && !g.makes(pc) && way !== E.Way.Own && !E.defines(E.withName(g.code.ops[pc] as E.Op)) && !E.isTag(g.keyAt(pc))) l.family.use(g.keyAt(pc), way as E.Way, what);
      if (!g.accesses.has(pc)) g.accesses.set(pc, []);
      const seen = g.accesses.get(pc)!;
      if (!seen.some(a => a.layout === l)) seen.push(new Access(l, way as E.Way, what, l !== null && way === E.Way.Add ? l.grow(g.keyAt(pc), what) : null));
    }
  }
  const placeOf = new Map<int, string>();
  for (const each of lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP))) {
    if (each[0] === E.FORMER && fitting.findsOld) continue;
    const line = each[0] === E.FORMER ? each.slice(1) : each;
    if (line[0] === "o") readScope(guests, line);
    if ("oNFwkOe".includes(line[0])) continue;
    const all = numbers(line.slice(2), " ");
    if ("nihcxmr".includes(line[0]) && isShort(all[0])) continue;
    const named = (from: int): (Layout | null)[] => all.slice(from).filter(n => !isOfOld(n)).map(n => (n === 0 ? null : layoutOf(n)));
    const user = line[0] === "a" ? byProfile.get(all[0]) : undefined;
    const maker = line[0] === "p" && all[2] >= 0 ? byProfile.get(all[1]) : undefined;
    if (maker !== undefined && all[0] !== 0) placeOf.set(all[0], maker.id + " " + all[2]);
    if (maker !== undefined && all[3] === 2 && !maker.packs.has(all[2])) undecided.add(placeOf.get(all[0])!);
    if (maker !== undefined && all[3] !== 2) maker.packs.set(all[2], all[3] !== 0 && maker.packs.get(all[2]) !== false);
    if (user?.origins.has(all[1]) === false) user!.origins.set(all[1], new Set<string>());
    for (const born of user === undefined ? [] : all.slice(2)) user!.origins.get(all[1])!.add(born === E.Born.Doubles ? "*" : (placeOf.get(born) ?? ""));
    if (line[0] === "b") readBirth(byProfile.get(all[0]), legend.isLive && !inherited.has(all[0]) ? String(all[0]) : "", all[1], all[2] !== 0, named(3));
    if (line[0] === "G") fitting.hasGaps ||= !legend.isLive;
    if (line[0] === "q") byProfile.get(all[0])?.sites.get(all[1])?.renew();
    if (line[0] === "d") for (const l of named(2)) if (l !== null) byProfile.get(all[0])?.sites.get(all[1])?.left.add(l.family);
    if (line[0] === "g") byProfile.get(all[0])?.rooms.set(all[1], all[2]);
    if (line[0] === "r" && isCurrent) fitting.roots.set(all[1], layoutOf(all[0]));
    if (line[0] === "x" && isCurrent) layoutOf(all[0]).losses = all[1];
    if (line[0] === "y") layoutOf(all[0]).family.noteBegun(2 * all[1]);
    if (line[0] === "c") layoutOf(all[0]).computed += all[1];
    if (line[0] === "v") layoutOf(all[0]).uses += all[1];
    if (line[0] === "v") for (let l = layoutOf(all[0]); l.parent !== null; l = l.parent) l.usesOfLast += all[1] / layoutOf(all[0]).keys.length;
    if (line[0] === "n") layoutOf(all[0]).isAddedByName = true;
    if (line[0] === "i") layoutOf(all[0]).hasComputedNames = true;
    if (line[0] === "n") layoutOf(all[0]).family.use(layoutOf(all[0]).keys.at(-1)!, E.Way.Add, E.P.All);
    if (line[0] === "m") for (const l of named(1)) layoutOf(all[0]).missed.add(l);
    if (line[0] === "h") layoutOf(all[0]).kinds |= all[1];
    if (line[0] === "h") for (const origin of all.slice(3, 3 + all[2])) layoutOf(all[0]).classes.add(origin);
    if (line[0] === "h") for (const l of named(3 + all[2])) layoutOf(all[0]).holds.add(l);
    if (line[0] === "l") all.forEach((n, i) => void (all[i] = isShort(n) ? 0 : n));
    if (line[0] === "I") fitting.knowsOld = true;
    for (const l of "uLlstI".includes(line[0]) ? named(0) : []) {
      if (l === null) continue;
      l.holdsOlder ||= line[0] === "I";
      l.isLoose ||= line[0] === "u" || line[0] === "L";
      l.endures ||= line[0] === "L";
      l.isLost ||= line[0] === "l";
      l.needsTwin ||= line[0] === "t";
      l.family.isSeveral ||= line[0] === "s";
    }
  }
}

/** Of all profiles, before anything is made of them */
export function readSymbols(lines: string[], guests: Map<string, Guest>): void {
  const byProfile = new Map<string, Guest | undefined>();
  for (let i = 0; lines[i] !== ""; i += 7) byProfile.set(lines[i].slice(0, lines[i].indexOf(" ")), guests.get(lines[i].slice(lines[i].indexOf(" ") + 1)));
  for (const line of lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP))) {
    const parts = line.split(" ");
    const g = parts[0] === "k" ? byProfile.get(parts[1]) : undefined;
    if (g === undefined) continue;
    const cache = g.cacheAt(Number(parts[2]) | 0);
    const tag = parts.slice(3).join(" ");
    g.symbols.set(cache, (g.symbols.get(cache) ?? tag) === tag ? tag : "");
  }
}

function readScope(guests: Map<string, Guest>, line: string): void {
  const [, count, pc] = line.split(" ");
  const info = guests.get(line.slice(count.length + pc.length + 4))?.code.at.scopes.get(Number(pc) | 0);
  if (info !== undefined) made.set(info, Math.max(made.get(info) ?? 0, Number(count) | 0));
}

function readBirth(g: Guest | undefined, name: string, pc: int, hasLeft: boolean, reached: (Layout | null)[]): void {
  const site = fitting.site(pc + " " + (name || (g?.fingerprint ?? "")));
  g?.sites.set(pc, site);
  site.isLiteral = pc === E.allOf(E.Op.NewObject) || (pc >= 0 && g?.code.ops[pc] === E.Op.NewObject);
  site.count = g === undefined ? 0 : pc === E.INDIRECTLY ? 1 : pc >= 0 ? g.counts[pc] : g.code.starts.reduce<number>((sum, at) => sum + (E.allOf(g.code.ops[at] as E.Op) === pc ? g.counts[at] : 0), 0);
  site.hasLeft ||= hasLeft || reached.includes(null);
  site.isUnknown = g === undefined;
  for (const l of reached) if (l !== null) site.reached.add(l);
}

/** For tests: what a program does must not depend on what the profile says. */
export function lieAbout(g: Guest, seed: int): void {
  let state = (seed * 7919 + g.id) | 0;
  const below = (n: int): int => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 8) % n;
  const other = (kinds: int): int => ((kinds & ~E.EXECUTED) === 0 || below(3) !== 0 ? kinds : (kinds & E.EXECUTED) | (1 << below(E.KINDS.length + g.classes.length)));
  const unseen = isFinal && below(2) === 0 ? 4 : 30;
  g.isPutOff = isFinal && below(3) === 0;
  g.kinds = g.kinds.map((k, pc) => (pc > 0 && below(unseen) === 0 && (k & E.EXECUTED) !== 0 ? 0 : other(k)));
  g.given = g.given.map(other);
  if (below(4) === 0) g.counted = (1 << below(4)) | 0;
  g.counts = g.counts.map(n => n * 50);
  for (const pc of [...g.met.keys()]) if (below(2) === 0) g.met.set(pc, below(4) === 0 ? E.Met.Quick << below(6) : (1 + below(7)) | (below(4) === 0 ? E.Met.Part : 0));
  if (below(2) === 0) g.skipped.clear();
  for (const pc of [...g.shortest.keys()]) if (below(2) === 0) g.shortest.set(pc, 1 << below(20));
  for (const [pc, kinds] of [...g.elements]) g.elements.set(pc, other(kinds));
  for (const pc of [...g.packs.keys()]) if (below(3) === 0) g.packs.set(pc, below(2) === 0);
  for (const names of g.origins.values()) if (below(3) === 0) names.delete("");
  for (const pc of [...g.lengths.keys()]) if (below(2) === 0) g.lengths.set(pc, 1 + below(E.SPARE + 1));
  for (const given of g.givenLayouts.values()) if (given.length > 1 && below(2) === 0) given.splice(below(given.length), 1);
  for (const seen of g.accesses.values()) if (seen.length > 1 && below(2) === 0) seen.splice(below(seen.length), 1);
  for (const callee of [...g.called.values()].flatMap(list => list.slice())) {
    if (callee !== null) for (const pc of callee.code.starts) if (callee.code.ops[pc] === E.Op.GetProp && below(8) === 0) callee.leadsBack.set(pc, g);
  }
}

/** What gains the least for its size waits for the next addition, unless its share of the work is `enough` for each unit, which costs more in a long function. */
function putOff(all: Guest[], budget: number, enough: number): void {
  let left = budget;
  const news = all.filter(g => g.isProfiled() && !g.hadCopy && (g.calls >= 3 || g.reentries().length > 0));
  for (const g of news.sort((a, b) => b.share / b.weight() - a.share / a.weight())) g.isPutOff = (left -= g.weight()) < 0 && g.share < enough * g.weight() * Math.max(g.weight() / 1e4, 1) && g !== news[0];
}

/** The more there is beyond `units`, the less trouble is taken with each. */
function hurry(all: Guest[], units: number): void {
  const times = all.reduce<number>((sum, g) => sum + (g.isProfiled() && g.calls >= 3 ? g.weight() : 0), 0) / units;
  if (times <= 1) return;
  for (const g of all) g.haste = times * times;
  leastForAGeneral = Math.max(leastForAGeneral, times / 1e4);
}

/** The kind of what an instruction gives, 0 for a number, or `ORDINARY` if it does not show. */
function kindGivenBy(code: E.Code, pc: int): int {
  const op = pc < 0 ? E.Op.Call : E.opAt(code, pc);
  const bit = (name: string): int => 1 << E.KINDS.indexOf(name);
  if (op === E.Op.LoadUndefined) return bit("undefined");
  if (op === E.Op.LoadNull) return bit("null");
  if (op === E.Op.LoadTrue || op === E.Op.LoadFalse || op === E.Op.Not || (op >= E.Op.Lt && op <= E.Op.StrictNeI)) return bit("boolean");
  if (op === E.Op.LoadK) return 1 << E.kindOf(code.constants[code.ops[pc + 2]]);
  return op === E.Op.LoadI ? bit("i32") : op >= E.Op.Add && op <= E.Op.ToNumeric ? 0 : ORDINARY;
}

const assigned = new Map<E.Key, int>(), lexical = new Set<int>();

function findAssigned(guests: Guest[]): void {
  const keys = guests.flatMap(({ code }) => code.starts.filter(pc => E.opAt(code, pc) === E.Op.SetGlobal).map(pc => code.caches[code.ops[pc + 1]].key));
  for (const key of new Set<E.Key>(keys)) assigned.set(key, assigned.size + 1);
  for (const { code } of guests) {
    for (const pc of code.starts) if (E.opAt(code, pc) === E.Op.InitGlobalLexical) lexical.add(assigned.get(code.constants[code.ops[pc + 1]] as E.Key) ?? 0);
  }
}

function neverNamed(guests: Guest[]): Set<E.Code> {
  const idle = new Set<E.Code>();
  for (const { code } of guests.filter(g => g.code.functions.length > 0)) {
    const read = new Set<int>(code.starts.flatMap(pc => registersRead(code, pc)));
    const isKept = (r: int): boolean => r < code.locals && !read.has(r);
    for (const pc of code.starts) if (E.opAt(code, pc) === E.Op.NewClosure && isKept(code.ops[pc + 1])) idle.add(code.functions[positionAt(code, pc + 2)]);
    for (const info of code.at.scopes.values()) for (const inner of code.functions) if (info.origin?.vars.get(inner.name)?.used === false) idle.add(inner);
  }
  return idle;
}

/** Assignments that no run has come to may yet take place. */
function allowForUnseen(guests: Guest[]): void {
  const idle = neverNamed(guests);
  for (const g of guests) {
    const code = g.code;
    if (idle.has(code) || g.isHuge() || code.runsOnce || code.isProgram || (g.hasRun() ? g.calls === 1 && code.functions.length > 0 : code.isClass)) continue;
    code.starts.forEach((pc, i) => {
      const op = E.opAt(code, pc);
      if ((op !== E.Op.SetProp && op !== E.Op.Changes) || (g.isProfiled() && g.wasExecuted(pc)) || g.isOutOfTheWay(pc)) return;
      if (op === E.Op.Changes) return void unwatched.add(code.at.changes.get(pc)!);
      const key = code.caches[code.ops[pc + 2]].key;
      if (typeof key === "string") fitting.unseen.set(key, (fitting.unseen.get(key) ?? 0) | kindGivenBy(code, E.sourceOf(code, i, code.ops[pc + 3])));
    });
  }
}

const CROWD = 8;

/** Another input brings more of their kin, and fields do little for those who cannot tell what they have. */
function noteCrowds(guests: Guest[], many: number): void {
  for (const g of guests) {
    for (const [pc, seen] of g.accesses) {
      if (g.makes(pc) || new Set<Family | undefined>(seen.map(a => a.layout?.family)).size < many) continue;
      for (const a of seen) if (a.layout !== null) a.layout.usesInCrowds += g.times(pc);
    }
  }
}

/** The input has been made up, and so has what follows from it. */
function mayBeOption(name: string): boolean {
  return valuesOf("--unsure").length > 0 && !namesConstant(name);
}

/** Like the members of an `enum`, which are the same in every run. */
function namesConstant(name: string): boolean {
  return name.length > 1 && name.charCodeAt(0) >= 65 && name.charCodeAt(0) <= 90;
}

/** By a function that assigns the same method of the same prototype twice, to put it back. */
function methodsReplacedBy(code: E.Code): string[] {
  if (code.runsOnce || code.isProgram) return [];
  const keyAt = (pc: int, k: int): E.Key => code.caches[code.ops[pc + k]].key;
  const assigned = new Set<string>();
  const again: string[] = [];
  code.starts.forEach((pc, i) => {
    if (E.opAt(code, pc) !== E.Op.SetProp || typeof keyAt(pc, 2) !== "string" || keyAt(pc, 2) === "constructor") return;
    const from = code.starts.slice(Math.max(i - 4, 0), i).findLast(at => code.ops[at + 1] === code.ops[pc + 1]);
    if (from === undefined || E.opAt(code, from) !== E.Op.GetProp || keyAt(from, 3) !== "prototype") return;
    const maker = code.at.uses.get(E.sourceOf(code, code.starts.indexOf(from), code.ops[from + 2]))?.v;
    const key = keyAt(pc, 2) as string;
    if (maker !== undefined && assigned.size === assigned.add(maker.name + "." + key).size) again.push(key);
  });
  return again;
}

function findKinds(p: Program): void {
  const ts = p.types;
  usual.push(ts.i32, ts.f64, ts.str, ts.undef, ts.nul, ts.bool, ...E.KINDS.slice(6).map(name => p.classNamed(name)?.type ?? ts.any));
  for (const c of p.classes) if (c.type?.kind === TK.Class && !c.isClosure) byOrigin.set(c.origin(), byOrigin.has(c.origin()) ? ts.any : c.type);
  visitors!.eachOrigin((origin, t) => void byOrigin.set(origin, t));
}

export function typeHeld(p: Program, kinds: int, classes: int[]): Type {
  const few = classes.slice(0, E.MORE_KINDS);
  const more = few.length < classes.length ? 1 << E.KINDS.indexOf("JSObject") : ((1 << few.length) - 1) << E.KINDS.length;
  return typeOfKinds(p.types, usual.concat(few.map(origin => byOrigin.get(origin) ?? p.types.any)), kinds | more);
}

/** With `!`: only where it is called often. With `?`: only where it is known to be what is called. */
const OPEN = [
  "Math abs ceil floor round trunc sqrt imul max min sin cos pow clz32 fround sign random",
  "Math exp expm1 log log2 log10 log1p tan asin acos atan atan2 sinh cosh tanh asinh acosh atanh cbrt hypot",
  "globalThis Array",
  "String.prototype charCodeAt charAt codePointAt substring slice match matchAll replace replaceAll search split",
  "RegExp.prototype exec test",
  "String fromCharCode fromCodePoint",
  "Array.prototype push pop entries keys values at? includes? indexOf? slice? splice? join shift unshift concat?",
  "Array isArray",
  "Function.prototype call bind?",
  "Map.prototype get set has delete entries keys values size",
  "Set.prototype has add delete entries values size",
  "WeakMap.prototype get set has",
  "WeakSet.prototype has?",
  "Number isInteger isSafeInteger isNaN isFinite parseInt parseFloat",
  "String.prototype at? substr endsWith includes? indexOf? lastIndexOf? startsWith concat? padEnd padStart repeat toString? valueOf?",
  "String.prototype trim trimEnd trimStart toLowerCase toUpperCase localeCompare",
  "Number.prototype toString? toFixed valueOf?",
  "globalThis String Number Boolean isNaN? isFinite? Map? Set? Promise?",
  "globalThis Int8Array? Uint8Array? Uint8ClampedArray? Int16Array? Uint16Array? Int32Array? Uint32Array? Float32Array? Float64Array?",
  "Object is getPrototypeOf keys? hasOwn create",
  "Object.prototype hasOwnProperty valueOf? toString?",
  "Reflect get? has? set? getPrototypeOf?",
  "Generator next?",
  "Int8Array.prototype.__proto__ set?",
  "Atomics add? sub? load? store? exchange?",
  "DataView.prototype getInt8 getUint8 getInt16 getUint16 getInt32 getUint32 getFloat32 getFloat64 getBigInt64 getBigUint64",
  "DataView.prototype setInt8 setUint8 setInt16 setUint16 setInt32 setUint32 setFloat32 setFloat64 setBigInt64 setBigUint64",
];

/** By serial number, and those that can be run in place also by name. */
function findBuiltins(p: Program): Map<string, Gc<ClassInfo[]>> {
  const found = new Map<string, Gc<ClassInfo[]>>();
  const cells = new Map<int, ClassInfo | null>();
  for (const c of p.classes) if (c.isClosure && c.code!.reachable) cells.set(c.code!.origin(), cells.has(c.code!.origin()) ? null : c);
  for (const [origin, cell] of cells) if (cell !== null) found.set("-" + origin, [cell]);
  for (const cell of cells.values()) {
    const name = cell?.code!.directives.find(d => d.startsWith("use name "))?.slice(9);
    if (name !== undefined) found.set(name, [...(found.get(name) ?? []), cell!]);
  }
  for (const line of OPEN) {
    const [holder, ...names] = line.split(" ");
    let object: E.JS = E.realm.global;
    for (const step of holder.split(".")) object = step === "Generator" ? E.realm.generatorProto : E.getV(object, E.keyOfString(step));
    for (const marked of names) {
      const name = marked.replace("!", "").replace("?", "");
      const value = (object as E.JSObject).getOwn(E.keyOfString(name)).value;
      const cell = found.get("-" + ((value instanceof E.Accessor ? value.getter : value) as E.NativeFunction).serial)?.at(0);
      if (cell === undefined) continue;
      cell.code!.directives.push("use open", marked.endsWith("!") ? "use hot" : "");
      cell.code!.rest?.directives.push("use open");
      if (marked.endsWith("?")) continue;
      if (!found.has(name)) found.set(name, []);
      found.get(name)!.push(cell);
    }
  }
  const native = p.classNamed("NativeFunction")!.field("body")!.type;
  for (const cell of cells.values()) {
    const code = cell?.fnType === native ? cell.code! : null;
    if (code === null || code.directives.includes("use open") || code.noinline || code.cold || code.blocks.some(b => b.isLoop)) continue;
    const size = code.blocks.reduce<int>((n, b) => n + b.ins.length, 0);
    if (code.rest !== null || (size <= 60 && keepsOut(code) && !isAwkward(code, p.types))) code.directives.push("use open");
  }
  return found;
}

let foundBuiltins: Gc<Map<string, Gc<ClassInfo[]>>> | null = null;
const texts = new Map<string, string>();

let leastShare = 0.002;
let leastForAGeneral: number = 0;

/** What has copies, and what stands beside code that matters and may run another time. */
function nearby(all: Guest[], isWanted: (g: Guest) => boolean, isThorough: boolean): Guest[] {
  const inside = new Map<E.Code, number>();
  const sum = (code: E.Code): number => {
    if (!inside.has(code)) inside.set(code, code.functions.reduce<number>((n, f) => n + sum(f), byCode.get(code)?.share ?? 0));
    return inside.get(code)!;
  };
  const near = new Set<E.Code>();
  const spread = (code: E.Code): void => {
    for (const f of code.functions) {
      if (near.has(f) || (byCode.get(f)?.calls === 1 && !isThorough)) continue;
      near.add(f);
      spread(f);
    }
  };
  for (const g of all) if (sum(g.code) >= leastShare) spread(g.code);
  return all.filter(g => (isThorough || (isWanted(g) ? g.share >= leastForAGeneral : near.has(g.code))) && !g.code.isResumable && (isThorough || !g.code.isProgram) && g.size() <= HUGE);
}

/** For each copy: the function, those whose code is in it, the slots that it calls and the promises that it counts on. */
export const noted: string[] = [];

function noteContents(g: Guest, fn: Fn, from: Specializer): void {
  const all = new Set<Subject>();
  from.subjects(all);
  const slots = new Set<int>(fn.blocks.flatMap(b => b.ins.filter(ins => ins.op === Op.Call && ins.fn!.slot !== 0)).map(ins => ins.fn!.slot));
  noted.push([g.id, [...all].map(each => each.field("id")).join(), [...slots].join(), [...from.relied].join()].join(" "));
}

let theTemplate: Template | null = null;

function templateIn(p: Program, reach: Reach): Template {
  return (theTemplate ??= new Template(reach.fns.find(fn => fn.name === "interpret" && fn.indirect && p.isEngine(fn.module))!, p.types));
}

function copiesOf(p: Program, facts: Facts, template: Template, opened: Fn[]): Copies {
  const all: Gc<Set<Fn>> = new Set<Fn>(opened);
  return new Copies(p, facts, template.fn, new Vocabulary(facts.reach, [template.fn, ...opened], fn => (fn.inline || all.has(fn)) && fn.cpu === 0));
}

let withoutVisitors: Copies | null = null;

function specializeAll(p: Program, reach: Reach, facts: Facts, workers: Workers, embeds: boolean, profiles: string[]): void {
  const named = (name: string): Fn => reach.fns.find(fn => fn.name === name && p.isEngine(fn.module))!;
  pledges = p.pledges;
  const template = templateIn(p, reach);
  const table = named("nativeEntry");
  const type = table.ret!.member(TK.Fn)!;
  const wanted = getenv("DOUGH_DUMP");
  const builtins = (foundBuiltins ??= findBuiltins(p));
  const known = (visitors = new Visitors(p, reach, facts, p.instead === null ? [] : [...new Set<string>(profiles.flatMap(guestsIn))]));
  for (const cell of known.cells) builtins.set("-" + (OF_GUEST + cell.cid), [cell]);
  const opened = [...reach.fns.filter(fn => fn.directives.includes("use open")), ...known.called.keys()];
  const copies = (known.called.size === 0 ? withoutVisitors : null) ?? copiesOf(p, facts, template, opened);
  if (getenv("DOUGH_DUMP") === "vocabulary") console.error(copies.describe());
  if (getenv("DOUGH_DUMP") === "opened") for (const fn of opened) console.error((isAwkward(fn, p.types) ? "awkward " : "") + fn.blocks.reduce<int>((n, b) => n + b.ins.length, 0) + " " + fn.name);
  const guests = new Map<string, Guest>();
  for (const c of isLive ? [] : E.compiled.slice()) {
    if (guests.has(c.fingerprint)) continue;
    const guest = new Guest(c.code);
    guests.set(c.fingerprint, guest);
    guest.fingerprint = c.fingerprint;
    guest.id = after[Last.Function] + guests.size;
    byId.set(guest.id, guest);
    byCode.set(c.code, guest);
    guest.fn = copies.add(guest.name());
    if (!byName.has(c.code.name)) byName.set(c.code.name, []);
    byName.get(c.code.name)!.push(guest);
    customs!.study(c.code);
    kinds!.study(c.code);
  }
  byName.delete("");
  for (const line of journal.split("\n")) if (line.startsWith("s ") && line.split(" ")[2] === "0") layouts.remember(line.slice(line.indexOf(" 0 ") + 3));
  const contents = profiles.map<Gc<string[]>>(linesOf);
  for (const lines of contents) readSymbols(lines, guests);
  for (const lines of contents) learnFickleFrom(lines);
  if (isFinal && profiles.length > 0) for (const g of guests.values()) for (const key of methodsReplacedBy(g.code)) layouts.fickle.add(key);
  const legends = profiles.map(path => new Legend(path, false));
  contents.forEach((lines, i) => readProfile(lines, guests, journal !== "" && i === profiles.length - 1, legends[i]));
  decidePacking([...guests.values()]);
  const lie = valuesOf("--lie=").at(0) ?? getenv("DOUGH_LIE");
  if (lie !== undefined) for (const g of guests.values()) lieAbout(g, Number(lie) | 0);
  if (lie !== undefined) fitting.lie(layouts.all(), Number(lie) | 0);
  for (const g of guests.values()) if (g.isProfiled() && !g.isHuge()) g.findListings();
  for (const g of guests.values()) g.share = Math.max(g.share, g.shareOfCallbacks());
  for (const g of guests.values()) for (const f of g.code.functions) if (f.twinOf.length > 0) g.share = Math.max(g.share, byCode.get(f)?.share ?? 0);
  let left = NEGLIGIBLE;
  for (const share of [...guests.values()].map(g => g.share).sort((a, b) => a - b)) if ((left -= share) > 0) least = share;
  for (const units of valuesOf("--budget=")) putOff([...guests.values()], Number(units), Number(valuesOf("--enough=").at(0) ?? Infinity));
  for (const units of valuesOf("--effort=")) hurry([...guests.values()], Number(units));
  findKinds(p);
  findAssigned([...guests.values()]);
  if (isFinal && profiles.length > 0 && getenv("DOUGH_UNSEEN") !== "0") allowForUnseen([...guests.values()]);
  for (const g of guests.values()) for (const [pc, seen] of g.accesses) for (const a of seen) if (a.layout !== null && !g.makes(pc)) a.layout.uses += g.times(pc);
  for (const g of guests.values()) for (const [pc, seen] of g.accesses) for (const a of seen) if (a.layout !== null) a.layout.usesOfOlder += (g.meetsOlder.get(pc) ?? 0) * g.times(pc);
  for (const g of guests.values()) for (const [pc, seen] of g.accesses) for (const a of seen) if (a.layout !== null && a.way === E.Way.Own && !g.makes(pc)) upTo(a.layout, a.what + 1).usesOfLast += g.times(pc) / seen.length;
  if (isFinal && fitting.isWary) noteCrowds([...guests.values()], Number(valuesOf("--crowd=").at(0) ?? CROWD));
  const whole = [...guests.values()].reduce<number>((most, g) => Math.max(most, g.whole), 0);
  fitting.least = isThorough ? 0 : whole / 1e6;
  worthIt.uses = isFinal ? 0 : (least * whole) / UNITS_FOR_A_MATCH;
  worthIt.forOtherWidth = valuesOf("--enough=").length * 1e-5 * whole;
  fitting.mayGrow = isOpenEnded;
  fitting.leastForTypes = isFinal || (isOpenEnded && !isThorough) ? whole * Number(getenv("DOUGH_TYPED") ?? 1e-4) : 0;
  const ofTexts = ["Str8", "Str16", "Rope", "WideRope"].map<number>(name => p.classNamed(name)!.origin());
  if (isFinal) for (const g of guests.values()) g.expectTexts(ofTexts);
  if (journal !== "") fitting.repeat(p, layouts, journal, typeHeld);
  else if (fits) fitting.plan(p, layouts, [...guests.values()].flatMap(g => [...g.accesses].filter(([pc]) => !g.makes(pc)).map(([, seen]) => seen)), typeHeld, () => true);
  if (p.stages !== null) fitting.giveBits(p.stages, p.instead !== null, name => bitFor(name) | 0);
  if (p.stages !== null && getenv("DOUGH_STAGES") !== undefined) console.error(fitting.describe(p.stages));
  if (p.stages !== null) for (const g of guests.values()) g.tellFitted();
  if (p.stages !== null && journal === "") makeAccessors(p, named("newFitted"), named("writeFitted"), named("advanceFitted"), named("filledFitted"), E.MOST_FILLED);
  if (!E.watching.hasMissed) for (const g of guests.values()) if (g.isProfiled() && !g.isHuge()) g.findKnown();
  for (const f of layouts.all()) f.enterClaims();
  if (isFinal) for (const g of guests.values()) g.findPaths();
  const sizes = TABLES.map((name, i) => (i === 0 ? scopes.size : name === "knownStages" ? fitting.byStage.length : (places.get(name)?.size ?? 0)) + 1 + after[Last.Places + i]).map((n, i) => (session === null ? n : E.roomInTable(i)));
  for (let i = 0; i < sizes.length; i++) facts.madeLonger(p.globalNamed(TABLES[i]), sizes[i]);
  if (p.instead !== null && session === null && sizes.some((n, i) => n > (TABLES[i] === "knownNatives" ? E.DOORS : E.ROOM_IN_TABLES))) throw new Error("Too much is settled");
  if (p.instead !== null) facts.madeLonger(p.globalNamed("knownNatives"), E.ROOM_IN_TABLES);
  if (p.instead === null) makeTable(p, named("sizeOfTable"), sizes.map(n => p.constant(p.numberType(n), n, "")));
  layouts.first = after[Last.Layout];
  layouts.number(isFinal);
  for (const g of guests.values()) g.makePlans(p.stages);
  for (const g of guests.values()) g.findCrowds();
  for (const g of guests.values()) g.makePlans(p.stages);
  layouts.conclude();
  const nothing = p.constant(p.types.nul, 0, "");
  const serials = new Map<Fn, int>();
  const prepare = (guest: Guest): Specializer => {
    const specializer = new Specializer(p, facts, template, guest);
    specializer.builtins = builtins;
    return specializer;
  };
  const fillIn = (guest: Guest, fn: Fn, form: Form, piece: Piece | null, isFrugal: boolean = false): void => {
    const specializer = prepare(guest);
    specializer.isFrugal = isFrugal;
    specializer.isLenient = guest.isLenient || (isFinal && getenv("DOUGH_STRICT") === undefined);
    specializer.form = form;
    specializer.patience = guest.patience;
    specializer.piece = piece;
    specializer.generation = p.instead === null ? 0 : after[Last.Generation] + 1;
    specializer.serial = serials.get(fn)!;
    specializer.specialize(fn);
    known.redirect(fn);
    relied.set(fn, [specializer.serial, ...specializer.relied].join());
    if ((isLive || isOpenEnded) && !guest.isGivenUp) noteContents(guest, fn, specializer);
  };
  const tooLarge = new Set<int>(), givenUp = new Set<int>();
  const tryToFillIn = (guest: Guest, fn: Fn, form: Form, piece: Piece | null): string => {
    try {
      guest.isTooLarge &&= piece === null;
      fillIn(guest, fn, form, piece, form === Form.General);
      if (form === Form.General) return fn.vars.length > 2 * MOST_VARIABLES ? fn.name + " is too large" : "";
      if (fn.vars.length > MOST_VARIABLES) fillIn(guest, fn, form, piece, true);
      const canBeCut = piece === null && !isLive && !guest.code.isResumable && form !== Form.Wrapper;
      guest.isTooLarge = fn.vars.length > (canBeCut ? MOST_IN_ONE : 2 * MOST_VARIABLES) && guest.isProfiled();
      if (!guest.isTooLarge) return "";
      if (tells || wanted !== undefined) console.error("    too large:", fn.name, guest.weight(), "units,", fn.vars.length, "variables");
      if (canBeCut) tooLarge.add(guest.id);
      guest.isGivenUp = canBeCut;
      fillIn(guest, fn, form, piece);
      guest.isGivenUp = false;
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const examine = (fn: Fn): string[] => {
    const blank = fn.blocks.flatMap(b => b.ins.flatMap(ins => ins.place?.projs.slice() ?? [])).find(s => s.field?.isGhost === true);
    return blank !== undefined ? [fn.name + " looks for what only a specializer knows: " + blank.field!.name] : copies.examine(fn, () => facts.prove(fn, 10 * fn.blocks.length));
  };
  const handOver = (guest: Guest, fn: Fn, form: Form, piece: Piece | null): void => {
    if (form === Form.General) givenUp.add(fn.id);
    if (form !== Form.Direct && form !== Form.Reentry) return copies.giveUp(fn);
    guest.isGivenUp = true;
    fillIn(guest, fn, form, piece);
    guest.isGivenUp = false;
    const why = examine(fn);
    if (why.length > 0) throw new Error(fn.name + " cannot even hand over\n" + why.join("\n"));
  };
  const jobs: Job[] = [];
  /** They have to know where the others hand over. */
  const later: Job[] = [];
  const mistakes = new Mistakes(p, getenv("DOUGH_MUTATE_COPIES"));
  const make = (guest: Guest, fn: Fn, form: Form, piece: Piece | null = null, isStub: boolean = false): Var => {
    copies.declare(fn, template.typesFor(guest, form === Form.Direct));
    serials.set(fn, isStub ? E.MOST_COPIES - 1 : after[Last.Copy] + serials.size);
    if (after[Last.Copy] + serials.size + (places.get("promises")?.size ?? 0) + E.FIRST_PROMISE >= E.MOST_COPIES) throw new Error("There are too many copies");
    (form === Form.General && !guest.code.isResumable ? later : jobs).push(
      new Job(fn, 100 + (piece === null ? guest.size() : piece.to - piece.from) * (form === Form.Wrapper ? 0.1 : 1), () => {
        share = workers.me;
        haste = guest.haste;
        if (workers.isWarned) console.error("REJECTED The compiler has gone wrong in " + fn.name + ": it has broken down");
        if (isStub || workers.isWarned) return handOver(guest, fn, form, piece);
        effort.passes = effort.steps = 0;
        const began = performance.now();
        let failure = tryToFillIn(guest, fn, form, piece);
        if (failure === "" && fn.presumes) {
          guest.mayEnd.clear();
          failure = tryToFillIn(guest, fn, form, piece);
        }
        const spoiled = failure !== "" ? [] : mistakes.accepted(fn, name => copies.another(fn, name), examine);
        let why = failure !== "" ? [failure] : examine(fn);
        if (failure === "" && (mayGetStuck(fn) || checksEarly(fn))) {
          guest.jams = false;
          why = [tryToFillIn(guest, fn, form, piece)];
          if (why[0] === "") why = examine(fn);
        }
        mistakes.choose(fn, spoiled);
        if (tells && performance.now() - began > 100) console.error("    slow:", fn.name, guest.id, (performance.now() - began).toFixed(0), "ms,", guest.weight(), "units,", effort.passes, "passes,", effort.steps, "steps,", fn.vars.length, "variables");
        if (getenv("DOUGH_STATS") !== undefined) console.error(fn.name, effort.passes, "passes,", effort.steps, "steps,", effort.steps - effort.before, "kept,", guest.size(), "units,", fn.blocks.length, "blocks,", fn.vars.length, "variables");
        for (const line of why) console.error("REJECTED " + line);
        if (why.length > 0 && wanted === "REJECTED") console.error(dump(fn));
        if (why.length > 0) handOver(guest, fn, form, piece);
        if (wanted !== undefined && fn.name.includes(wanted)) console.error(dump(fn));
      }, form !== Form.General ? guest.share / guest.size() : guest.calls === 0 ? -2 : guest.fn === null ? 0 : -1),
    );
    return form === Form.Direct ? nothing : copies.asValue(fn, type);
  };
  const piecesOf = (g: Guest): Piece[] => {
    prepare(g).discover(new Fn(-1, "", template.fn.module, 0));
    const pieces = cut(g, g.flow!, E.PIECE, pc => E.opAt(g.code, pc) === E.Op.Loop);
    for (const piece of pieces) piece.survey(g, g.flow!);
    return pieces;
  };
  const others = (paths: string[], order: int, uses: number): void => {
    worthIt.uses = uses;
    specializePatterns(p, reach, facts, paths, false, jobs, true);
    compileModules(() => workshop(p, reach, facts), [], session!.newIn(paths.flatMap(modulesIn)), false, hasOwnCompiler(), "order " + order, jobs);
  };
  const pending = (): Job[] => jobs.splice(0);
  const carryOut = (some: Job[], delivery: int): Fn[] => {
    after[Last.Call] = delivery * E.CALLS_EACH;
    for (const job of some) job.fn.isEntry = true;
    for (const job of some) job.run();
    return some.map(job => job.fn);
  };
  const tools = new Tools(p, copies, template, workers, named, (g, fn, form, piece, isStub) => make(g, fn, form, piece, isStub), piecesOf, others, pending, carryOut);
  if (isLive) return session!.serve(tools);
  const list = [...guests.values()];
  const isWanted = (g: Guest): boolean => !g.isHuge() && !g.isPutOff && (profiles.length === 0 ? !isFinal || g.code.isResumable : (g.hasRun() && (isThorough || g.hadCopy || (g.isForeseen && g.calls >= 3) || (g.calls >= 3 && g.share >= least))));
  for (const g of list) if (!isWanted(g) || (g.code.isResumable && g.needsCutting())) g.fn = null;
  for (const g of list) {
    if (!isWanted(g) || !g.takesValues()) continue;
    for (let i = 0; i <= g.field("passed"); i++) g.signature.push(g.isProfiled() && (i > 0 || g.field("usesThis") !== 0) ? g.typeGiven(p, i) : p.types.any);
    g.direct = isOpenEnded ? copies.slot(template.typesFor(g, true)) : copies.add("direct " + g.code.name);
  }
  const getsReadyAlone = isOpenEnded || list.filter(isWanted).length > FEW_FUNCTIONS;
  for (const g of list) if (getsReadyAlone && g.needs.length > 0) g.numberNeeds("of " + g.id);
  const names = [...guests].map(([name, g]) => (g.isProfiled() ? "!" : "") + name).join("\n");
  const needs = list.map(g => (g.needs.length === 0 ? "" : [String(g.needsAreMet), ...g.needs].join("\0"))).join("\n");
  const births = list.map(g => g.plannedBirths()).join("\n");
  const plan = !isOpenEnded ? "" : E.digest([names, layouts.toString(), needs, births, ...fitting.journal, ...p.slotted.map(slot => workers.typeOfSlot(slot))].join("\n"));
  if (session !== null) {
    const [, last, ...about] = readFileSync(valuesOf("--base=")[0], "utf8").split("\n");
    if (!valuesOf("--base=")[0].endsWith("." + plan + ".about")) throw new Error("This is not what has been planned before");
    for (const g of list) if (g.isProfiled()) inherited.add(g.id);
    for (const g of list) if (!g.isProfiled()) byId.delete(g.id);
    for (const g of list) if (!g.isProfiled()) byCode.delete(g.code);
    after[Last.Copy] = Number(last.split(",")[Last.Copy]) | 0;
    isLive = true;
    isFinal = false;
    only = null;
    p.instead = new Map<Fn, Fn>();
    workers.prepare();
    workers.takeStagesAsKnown();
    byName.clear();
    fitting.leastForTypes = 0;
    knowPatterns(profiles);
    session.newIn(profiles.flatMap(modulesIn));
    session.inherit([...byId.values()], isWanted, about, contents.map((lines, i) => new Past(lines, legends[i])));
    return session.stay(E.socketFor(out, valuesOf("--base=")[0]), tools);
  }
  for (const g of list) if (isWanted(g) && g.code.isResumable && g.isProfiled() && !g.isModule() && !g.needsCutting()) g.resumed = copies.add("resumed " + g.code.name);
  const fills = list.filter(g => isOpenEnded && g.direct !== null).map(g => copies.filling(g.direct!, "direct " + g.code.name, true));
  for (const g of list) if (g.direct !== null) make(g, isOpenEnded ? fills[g.direct.slot - 1].fn : g.direct, Form.Direct);
  if (isOpenEnded) makeFiller(p, named("fillSlot"), fills);
  const generals = new Map<Guest, Var>();
  if (isFinal) for (const g of nearby(list, isWanted, isThorough || profiles.length === 0)) generals.set(g, make(g, copies.add("general " + g.code.name), Form.General));
  for (const g of list) if (isFinal && (generals.has(g) || g.hasRun())) g.guessPlans();
  const entries = list.map(g => (g.fn === null && generals.has(g) ? generals.get(g)! : g.fn === null || (g.isProfiled() && g.isModule()) ? nothing : g.needsCutting() ? make(g, g.fn!, Form.Whole, new Piece(0, 0)) : make(g, g.fn!, g.direct !== null && !g.needsBoth() ? Form.Wrapper : !g.code.isResumable || g.isProfiled() ? Form.Whole : Form.General)));
  for (const g of list) entries.push(generals.get(g) ?? nothing);
  const firstAgain = new Map<Guest, int>();
  const makeAgain = (g: Guest): Var => (firstAgain.set(g, after[Last.Copy] + serials.size), make(g, copies.add("again " + g.code.name), Form.Reentry));
  for (const g of list) entries.push(g.isHuge() || g.needsCutting() || g.reentries().length === 0 || (g.code.isResumable && !g.isProfiled()) ? nothing : makeAgain(g));
  for (let i = 0; i < list.length; i++) entries.push(list[i].resumed !== null ? make(list[i], list[i].resumed!, Form.Resumed) : list[i].isProfiled() ? nothing : entries[i]);
  let cuts = "";
  const cutUp = (g: Guest, i: int): void => {
    const pieces = piecesOf(g);
    cuts += "\n" + [i, entries.length, ...pieces.map(piece => piece.from)].join();
    for (const piece of pieces) {
      const isWorthIt = piece.entries.length > 0 && (isWanted(g) || g.code.starts.some(pc => piece.has(pc) && g.goesRound(pc)));
      entries.push(isWorthIt ? make(g, copies.add("piece " + g.code.name), Form.Reentry, piece) : nothing);
    }
  };
  for (let i = 0; i < list.length; i++) if (list[i].needsCutting() && (isWanted(list[i]) || list[i].reentries().length > 0)) cutUp(list[i], i);
  specializePatterns(p, reach, facts, profiles, isThorough || list.some(g => g.isForeseen), jobs, false, isFinal);
  compileModules(() => workshop(p, reach, facts), rest.filter(isModule), profiles.flatMap(modulesIn), isThorough, hasOwnCompiler(), "generation " + after[Last.Generation], jobs);
  const reliers = [String(after[Last.Copy])];
  const about: string[] = [];
  const run = (round: Job[], isRare: boolean): void => {
    shares = workers.divide(round);
    const exits = (): string => list.filter(g => g.handovers.size > 0).map(g => [g.id, ...g.handovers].join()).join(" ");
    const told = workers.run(round, () => [[...calls.keys()].join(" "), exits(), noted.join("\t"), [...tooLarge].join(), [...givenUp].join(), ...relied.values()].join("\n"), isRare).map<Gc<string[]>>(report => report.split("\n"));
    for (const id of told.flatMap(lines => lines[3].split(","))) if (id !== "") tooLarge.add(Number(id) | 0);
    for (const id of told.flatMap(lines => lines[4].split(","))) if (id !== "") givenUp.add(Number(id) | 0);
    const reports = told.map<Gc<string[]>>(lines => lines[0].split(" "));
    for (const [id, ...places] of told.flatMap(lines => lines[1].split(" ")).map<Gc<int[]>>(each => each.split(",").map<int>(n => Number(n) | 0))) for (const pc of places) byId.get(id)!.handovers.add(pc);
    for (const [serial, ...promises] of told.flatMap(lines => lines.slice(5)).map<Gc<string[]>>(line => line.split(","))) {
      for (const n of promises.map<int>(each => Number(each) | 0)) {
        while (reliers.length <= n) reliers.push("");
        reliers[n] += (reliers[n] === "" ? "" : ",") + serial;
      }
    }
    for (let i = 0; reports.some(report => i < report.length); i++) for (const report of reports) positions.push(report.at(i) || "0,0,0,0,0");
    about.push(...told.flatMap(lines => lines[2].split("\t")));
    calls.clear();
    relied.clear();
  };
  trust.inStages = getenv("DOUGH_DISTRUST") === undefined;
  run(jobs.splice(0), false);
  for (let i = 0; i < list.length; i++) {
    list[i].isTooLarge = false;
    if (tooLarge.has(list[i].id)) cutUp(list[i], i);
  }
  if (jobs.length > 0) run(jobs, false);
  trust.inStages = false;
  if (later.length > 0) run(later, true);
  makeTable(p, table, entries.map(entry => (givenUp.has(entry.cell?.code?.id ?? -1) ? nothing : entry)));
  if (after[Last.Copy] + serials.size + reliers.length > E.MOST_COPIES) throw new Error("There are too many copies and promises");
  const entryOf = new Map<string, int>([...guests].map(([name, g], i) => [name, 2 * i + (g.isProfiled() ? 1 : 0)]));
  const hot = [...new Set<string>([...guests].filter(([, g]) => g.isProfiled()).map(([name]) => name.slice(0, name.lastIndexOf("#"))))];
  const directory = E.directoryOf([...guests.keys(), ...hot], [...entryOf.values(), ...hot.map<int>(() => 0)]);
  const all = [directory, E.withIndex(layouts.toString().split("\n")), E.withIndex(needs.split("\n")), positions.map(call => E.spellCall(call.split(",").map(n => Number(n)))).join("")];
  all.push([after[Last.Generation] + 1, after[Last.Function] + list.length, after[Last.Call] + positions.length, layouts.last(), after[Last.Copy] + serials.size, ...sizes].join());
  all.push([after[Last.Function], after[Last.Call], plan].join() + cuts, E.withIndex(births.split("\n")), fitting.journal.join("\n"), E.withIndex(reliers));
  for (const line of contents.flatMap(lines => lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP)))) {
    if (line[0] === "F" && !fitting.findsOld && !E.programs.has(line.slice(2))) ignoringErrors(() => compileAgain(line.slice(2)));
  }
  const isUntried = profiles.length === 0;
  const books = fitting.findsOld ? ["", ""] : writeBooks(entryOf, !embeds, c => isUntried || c.isProgram || (byCode.get(c)?.calls ?? 0) > 0);
  all.push(E.allOutlines(), ...books, layouts.directory(), unmetAtFirst(list, reliers, serials.size));
  const usual = (g: Guest): Fn | null => (g.direct === null ? g.fn : isOpenEnded ? fills[g.direct.slot - 1].fn : g.direct);
  all.push(E.listOfNumbers(list.flatMap<int>(g => [(serials.get(usual(g) ?? table) ?? -1) + 1, (firstAgain.get(g) ?? -1) + 1])));
  if (isOpenEnded) writeFileSync(valuesOf("--about=")[0] + "." + plan + ".about", [rest.join("\t"), all[4], ...about.filter(line => line !== "")].join("\n"));
  if (isOpenEnded) writeFileSync(valuesOf("--about=")[0] + "." + plan + ".texts", ownTexts());
  for (const path of valuesOf("--tell=")) writeFileSync(path, all[4]);
  for (const path of valuesOf("--tell=")) writeFileSync(path + ".fitted", all[7]);
  if (embeds) all.push([...texts.keys()].join("\n"), ...texts.values());
  if (p.instead !== null) p.texts = all.map(flat);
  else makeTable(p, named("textInProgram"), all.map(text => p.constant(p.types.strLit(text), 0, text)));
}

/** They can wait for each other, and do without the test. */
const FEW_FUNCTIONS = Number(getenv("DOUGH_FEW") ?? 250);

/** See `awaitNeeds`. */
function unmetAtFirst(all: Guest[], reliers: string[], copies: int): string {
  const promises = all.map(g => g.needsAreMet).filter(promise => promise !== 0);
  const counts = new Uint16Array(copies);
  for (const promise of promises) for (const copy of (reliers.at(promise) ?? "").split(",")) if (copy !== "") counts[(Number(copy) | 0) - after[Last.Copy]]++;
  return promises.length === 0 ? "" : promises[0] + "," + promises.length + "\n" + [...counts].map(n => String.fromCharCode(48 + n)).join("");
}

function compileFile(name: string, host: string): void {
  const path = resolvePath(name.split("|")[0], process.cwd() + "/.");
  if (host.endsWith("main.ts")) return compileWithoutRunning(path);
  if (name.endsWith("|module")) {
    const m = E.moduleAt(path, "");
    m.load();
    return m.link();
  }
  const text = (name.endsWith("|strict") ? '"use strict";\n' : "") + readFileSync(path, "utf8");
  texts.set(path, text);
  const f = E.checkScript(text, path);
  f.code.isStrict = f.isStrict;
  E.compile(f.code, f);
}

/** The files with functions that have run. */
const linesRead = new Map<string, Gc<string[]>>();

function linesOf(profile: string): Gc<string[]> {
  const lines: Gc<string[]> = linesRead.get(profile) ?? readFileSync(profile, "utf8").split("\n");
  if (session === null) linesRead.set(profile, lines);
  return lines;
}

function filesIn(profile: string): Set<string> {
  const lines = linesOf(profile);
  const all = new Set<string>();
  for (let i = 0; lines[i] !== ""; i += 7) {
    const place = lines[i].slice(lines[i].indexOf(" ") + 1, lines[i].lastIndexOf("#"));
    all.add(place.slice(0, place.lastIndexOf(":", place.lastIndexOf(":") - 1)));
  }
  return all;
}

function madeUpIn(profile: string): string[] {
  return madeUpAmong(linesOf(profile).slice());
}

export function madeUpAmong(lines: string[]): string[] {
  return lines.slice(lines.lastIndexOf(E.MADE_UP) + 1, lines.lastIndexOf(E.PATTERNS_USED));
}

/** Those that are still there. */
function guestsIn(profile: string): string[] {
  const lines = linesOf(profile);
  const all = lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP)).filter(line => line.startsWith("G "));
  return all.map(line => line.slice(2) || valuesOf("--guest=").join()).filter(name => existsSync(name + ".sketch"));
}

let visitors: Visitors | null = null;

function executedIn(profile: string): Gc<Set<string>> {
  const lines = linesOf(profile);
  const all = new Set<string>();
  for (let i = 0; lines[i] !== ""; i += 7) {
    const name = lines[i].slice(lines[i].indexOf(" ") + 1);
    if (!name.startsWith("node:")) lines[i + 3].split(",").slice(0, -2).forEach((count, pc) => void (Number(count) !== 0 && all.add(name + pc)));
  }
  return all;
}

/** Of runs with all sorts of input, those that have got the program to do its work. */
function mostTelling(profiles: string[]): string[] {
  const left = new Map<string, Gc<Set<string>>>();
  for (const path of profiles) left.set(path, executedIn(path));
  const covered = new Set<string>();
  const picked: string[] = [];
  for (;;) {
    let best = "";
    let most = covered.size * 0.01;
    for (const [path, all] of left) {
      const news = [...all].filter(place => !covered.has(place)).length;
      if (news > most) best = path;
      most = Math.max(most, news);
    }
    if (best === "" && getenv("DOUGH_TELL_PICKED") !== undefined) console.error("picked", picked.join(" "));
    if (best === "") return picked;
    picked.push(best);
    for (const place of left.get(best)!) covered.add(place);
    left.delete(best);
  }
}

function modulesIn(profile: string): string[] {
  const lines = linesOf(profile);
  return lines.slice(lines.lastIndexOf(E.MODULES_USED) + 1, lines.lastIndexOf(E.FITTING));
}

const sites = new Map<string, E.StaticScope | null>([[E.GLOBALLY, null]]);
let searched = 0;

/** Not if it is not known yet where it comes from. */
export function compileMadeUp(line: string): boolean {
  if (E.isPrint(line)) return supplyPrint(line), true;
  const origin = new E.Origin(E.sourceFrom(line), 0);
  if (!isAllowed(origin.source.base)) return true;
  for (; searched < E.compiled.length; searched++) {
    const code = E.compiled[searched].code;
    for (const [pc, scope] of code.at.evals) sites.set(E.siteOf(code, pc), scope);
  }
  const outer = sites.get(origin.source.site);
  if (origin.source.site !== "" && outer === undefined) return false;
  const f = outer === undefined ? E.analyzeFunction(origin) : E.analyzeEval(origin, outer);
  f.code.isStrict = f.isStrict;
  E.compile(f.code, f);
  return true;
}

/** The files of an addition that is for packages. */
let only: Set<string> | null = null;

export function isAllowed(path: string): boolean {
  return only === null || path.startsWith("node:") || only.has(path);
}

export function changedFiles(): string[] {
  return forgetChangedFiles();
}

export function compileAgain(path: string): void {
  if (!isAllowed(path)) return;
  if (path.startsWith("node:")) {
    const f = compileBuiltin(path.slice(5));
    f.code.isStrict = f.isStrict;
    E.compile(f.code, f);
  } else if (path.startsWith("/") && !sourcesRead.has(path) && (formerTexts.has(path) || unitAt(path) !== null || existsSync(path))) {
    compileWithoutRunning(path);
  }
}

let root = "";
let host = "";
let out = "";
let rest: string[] = [];
let customs: Customs | null = null;
let kinds: Kinds | null = null;

/** It leaves much behind. */
function storeByACopy(): void {
  "use cold";
  const path = out + ".stored" + sys.processNumber();
  check(together(1, () => writeFileSync(path, shelveBuiltins())));
  order.stored = readFileSync(path, "utf8");
  unlinkSync(path);
}

function shelveBuiltins(): string {
  E.watching.isOn = E.writing.isOn = true;
  for (const name of namesOfSources()) compileAgain("node:" + name);
  const [index, books] = writeBooks(new Map<string, int>(), false, () => true);
  return E.forShelf(index, books);
}

function valuesOf(flag: string): string[] {
  return rest.filter(a => a.startsWith(flag)).map(a => a.slice(flag.length));
}

export function ignoringErrors(run: () => void): void {
  E.attempt(run, () => {});
}

function isModule(path: string): boolean {
  return path.endsWith(".wasm");
}

let late: Late | null = null;
let shop: Workshop | null = null;

let words: Vocabulary | null = null;

function workshop(p: Program, reach: Reach, facts: Facts): Workshop {
  return (shop ??= new Workshop(p, reach, facts, late!, words ?? wordsOfModules(p, reach)!));
}

/** Who orders parts of a module of WebAssembly */
let customer: Lines | null = null;
let partsLeft: int[] = [];

function preview(reach: Reach, inliner: Inliner, given: Late): void {
  order.copies.push(...openMatchers(reach, inliner));
  late = given;
}

function extend(p: Program, reach: Reach, facts: Facts, workers: Workers): void {
  workers.begin();
  const ordering = customer;
  if (ordering !== null || valuesOf("--whole-module=").length > 0) workshop(p, reach, facts).tune(valuesOf("--tune=").join());
  if (ordering !== null) workshop(p, reach, facts).serve(ordering, workers);
  const whole = valuesOf("--whole-module=").at(0);
  if (whole !== undefined) return void (partsLeft = workshop(p, reach, facts).whole(whole, Number(valuesOf("--part=").at(0) ?? -1) | 0, target(), workers));
  for (const text of valuesOf("--base=").map(path => readFileSync(path, "utf8"))) rest.push(...text.slice(0, text.indexOf("\n")).split("\t"));
  for (const path of valuesOf("--base=")) supplyFormerTexts(readFileSync(path.slice(0, path.lastIndexOf(".")) + ".texts", "utf8"));
  for (const path of valuesOf("--table=")) useTable(readFileSync(path));
  const profiles = [...valuesOf("--profile=").filter(path => E.isComplete(path)), ...mostTelling(valuesOf("--rehearsal="))];
  isOpenEnded = valuesOf("--about=").length > 0 && !profiles.some(path => guestsIn(path).length > 0);
  isLive = session !== null && !isOpenEnded;
  isFinal = rest.includes("--final");
  strangers.from = isFinal ? Number(valuesOf("--strangers=").at(0) ?? 4) : Infinity;
  for (const choice of valuesOf("--tight=")) tighten(Number(choice) | 0);
  echoes.ofCopies = Number(valuesOf("--echo=").join()) | 0;
  echoes.spoils = Number(valuesOf("--spoils=").join()) | 0;
  doubts.recalls ||= rest.includes("--recheck");
  if (session !== null) doubts.number = "serial";
  allIsBrisk = getenv("DOUGH_BRISK") === "all";
  leastShare = Number(valuesOf("--near=").at(0) ?? getenv("DOUGH_NEAR") ?? leastShare);
  leastForAGeneral = Number(valuesOf("--general=").at(0) ?? 0);
  const isPicked = isOpenEnded && !isFinal;
  E.watching.isLazy = isLive || isPicked;
  E.watching.notesReads = true;
  E.recallOutlines(session?.outlines() ?? "");
  E.writing.isOn = session === null;
  for (const path of valuesOf("--only=")) only = new Set<string>(E.linesIn(path));
  const files = rest.filter(a => !a.startsWith("--") && !isModule(a));
  const visiting = new Set<string>(p.instead === null ? [] : profiles.flatMap(guestsIn));
  for (const name of visiting) supplyStubs(readFileSync(name + ".about", "utf8").split("\n"), undefined);
  if (visiting.size > 0) writeFileSync(target() + ".guests", [...visiting].map(name => name + ".so").join("\n"));
  for (const line of profiles.flatMap(madeUpIn)) if (E.isPrint(line)) supplyPrint(line);
  for (const name of files) ignoringErrors(() => compileFile(name, host));
  if (isPicked) finder.findAll(profiles.map<Gc<string[]>>(linesOf), profiles.flatMap(madeUpIn));
  if (files.length === 0 && !isPicked) for (const path of new Set<string>(profiles.flatMap(profile => [...filesIn(profile)]))) ignoringErrors(() => compileAgain(path));
  for (const line of new Set<string>(isPicked ? [] : profiles.flatMap(madeUpIn))) ignoringErrors(() => void compileMadeUp(line));
  for (const [path, source] of sourcesRead) texts.set(path, source.text);
  const last = valuesOf("--after=").join();
  if (last !== "") after = last.split(",").map<int>(n => Number(n) | 0);
  isThorough = rest.includes("--all");
  for (const path of valuesOf("--fitted=")) journal = readFileSync(path, "utf8");
  fits = last === "" && !isLive && getenv("DOUGH_LOOSE") === undefined && !rest.includes("--loose");
  fitting.findsOld = rest.includes("--late");
  for (const part of valuesOf("--older=")) fitting.mostlyOlder = Number(part);
  fitting.isWary = rest.includes("--wary");
  specializeAll(p, reach, facts, workers, rest.includes("--embed"), profiles);
}

export function start(program: string, args: string[], settings: string[], input: i32 = 2): i32 {
  using launch = new Launch();
  for (const fd of [input, 2, 2]) launch.share(fd);
  return launch.start(program, [program, ...args], [...settings, "DOUGH_CLAIM=" + respectedClaim(), ...environment()], "", { isDetached: false, user: -1, group: -1 });
}

function hasOwnCompiler(): boolean {
  return compilers.has("link-addition") || getenv("DOUGH_CC") !== undefined;
}

export function finishAddition(args: string[], input: i32 = 2): i32 {
  const isInside = compilers.has("link-addition") && getenv("DOUGH_CC") === undefined;
  return isInside ? start("/proc/self/exe", ["link-addition", ...args], ["DOUGH_THREADS=" + processors()], input) : start(root + "/tools/addition.sh", args, [], input);
}

/** In ms. It takes little to start from an image. */
const SHORT_PATIENCE = 5000;

/** In bytes */
const MEMORY_FOR_A_FINAL = 6e9;
const MEMORY_FOR_A_SMALL_ONE = 4e9;

/** Carries out each order in a copy of the process. */
class Orders extends Order {
  private carryOut(from: Lines, finish: () => int): void {
    admission.at = out;
    const order = admission.admit(from.next(true) ?? "", from);
    const [made, ...more] = order.split("\t");
    rest = more;
    if (order === "") return;
    respect(valuesOf("--claim=").join());
    if (rest.includes("--session")) {
      session = new Session(made, from, Number(valuesOf("--trial=").join()) | 0, new Tuning(valuesOf("--tune=").join()));
      session.awaitRoom(false);
      return void finish();
    }
    standBack();
    if (rest.includes("--module")) {
      this.out = made;
      customer = from;
      return void finish();
    }
    if (memoryAtHand() < MEMORY_FOR_A_FINAL && valuesOf("--near=").length === 0 && !rest.includes("--larger")) rest.push("--near=2");
    if (memoryAtHand() < (valuesOf("--near=").length > 0 ? MEMORY_FOR_A_SMALL_ONE : MEMORY_FOR_A_FINAL)) rest = rest.filter(it => it !== "--final");
    // It counts as being made for a while.
    if (rest.includes("--larger") && !rest.includes("--final")) return;
    if (rest.includes("--larger")) E.remove(made.slice(0, -3) + E.SMALL);
    admission.guardMemory(made, valuesOf("--tried="), from);
    for (let i = 0; i < 20 && getenv("DOUGH_POLITE") !== undefined && !setNiceness(19); i++) sleep(130);
    for (const path of valuesOf("--await=").reverse()) admission.awaitProfile(path, from);
    const trained = valuesOf("--await=").at(-1), isPoor = valuesOf("--tried=").some(mark => !admission.judge(trained!, mark));
    // Copies that know nothing of what runs most are in the way.
    if (trained !== undefined && !valuesOf("--profile=").some(path => E.isComplete(path) && !(isPoor && path.includes(".trained")))) return E.remove(made + ".busy");
    for (const program of valuesOf("--beside=")) awaitProcessor(Number(program) | 0);
    const isIdle = valuesOf("--part=").length > 0;
    if (isIdle) sys.schedule(0, 5, new Int32Array(1));
    using turn = admission.awaitTurn(isIdle);
    comeBack(30);
    this.out = made + "." + E.digest(order + performance.now());
    const isWritten = finish() === 0;
    writeFileSync(this.out + ".files", [...sourcesRead.keys()].map(path => path + "\n" + E.stampOf(path)).join("\n"));
    comeBack(0);
    const pid = finishAddition([this.out, isWritten ? "" : "failed", made, "15"], turn.number);
    if (rest.includes("--wait") || partsLeft.length > 0) endOf(pid, true, new BigInt64Array(18));
    if (partsLeft.length > 0) {
      const base = valuesOf("--whole-module=")[0];
      writeFileSync(`${base}.part${partsLeft[0]}.busy`, "");
      using next = Lines.to(out);
      next?.send(`${base}.part${partsLeft[0]}\t--whole-module=${base}\t--part=${partsLeft[0]}`);
    }
  }

  /** The habits of the interpreter are the same for all programs. */
  rehearse(p: Program, reach: Reach, facts: Facts): void {
    const template = templateIn(p, reach), codes = E.compiled.length, births = E.births.length;
    const opens = (fn: Fn): boolean => (fn.inline || fn.directives.includes("use open")) && fn.blocks.every((b, i) => b.order === i);
    for (const fn of reach.fns) if (fn.blocks.length > 0 && opens(fn)) template.outlineOf(fn);
    if (host.endsWith("main.ts")) for (const name of namesOfSources()) ignoringErrors(() => compileAgain("node:" + name));
    for (const c of E.takeCompiled(codes)) new Specializer(p, facts, template, new Guest(c.code)).discover(new Fn(-1, "", template.fn.module, 0));
    E.forgetBirthsFrom(births);
    calls.clear();
    withoutVisitors = copiesOf(p, facts, template, reach.fns.filter(fn => fn.directives.includes("use open")));
    if (reach.fns.some(fn => fn.name === "viaRegisters")) workshop(p, reach, facts).rehearse();
  }

  fulfil(beginning: string, finish: () => int): int {
    const isResumed = isPreserved();
    if (isResumed) {
      putTranslatorInImage(beginning);
      if (preserve(1) < 0) return 1;
      take(process.argv.slice(3));
      this.out = out;
      if (rest.includes("--unpacked")) sealCompiler(getenv("DOUGH_IMAGE")!);
      if (!rest.includes("--serve")) return finish();
    }
    respect(valuesOf("--claim=").join());
    load.begin();
    yieldMemory();
    let toSweepAt = performance.now() + (rest.includes("--is-listening") ? UNTIL_SWEEP : 0);
    const tidyUp = (now: number): void => {
      if (now >= toSweepAt) detached(60, () => sweep(out.slice(0, out.lastIndexOf("/"))));
      if (now >= toSweepAt) toSweepAt = NaN;
    };
    tidyUp(performance.now());
    warden.begin(out + ".full");
    startTranslator(out, beginning);
    const atFirst = Number(valuesOf("--at-first=").at(0) ?? 1) | 0;
    if (atFirst > 1) alertTranslator();
    if (!isResumed) collectGarbage();
    if (!isResumed) prepareToBeCopied();
    const given = rest.includes("--is-listening") ? sys.duplicate(0, 1030, 3) : -1;
    if (typeof given === "number") {
      serveLines(out, -1, from => this.carryOut(from, finish));
      return 1;
    }
    using listener = given;
    serveFrom(listener, -1, SHORT_PATIENCE, from => this.carryOut(from, finish), new Staff(1, () => {}, busy => (tidyUp(performance.now()), warden.lookAfter(busy)), atFirst));
    unlinkSync(out);
    tidyUp(Infinity);
    return 0;
  }
}

let order = new Order("", Product.Whole);

function target(): string {
  return order.out;
}

/** In milliseconds. Who has started the server is waiting. */
const UNTIL_SWEEP = 300;
/** What reads, checks and translates modules of WebAssembly, which their copies do not do */
const BEYOND_FORMS = "api braid census checking decoder emitter front middle reader source sweeps tiers translator type-reader validator".split(" ");
/** What they leave to the host */
const BELOW_FORMS = ["/engine/wasm/interp.ts", ..."beside confine decimal descriptor heap inspect isolate node-fs parallel sort survey system thread weave".split(" ").map(name => "/lib/" + name)];
const BY_NAME_ONLY = ["$sameText", "longest", "lengthOfText"];

function take(args: string[]): void {
  [root, host, out] = args;
  rest = args.slice(3);
}

/** There has been none, or it does not fit. */
function startFromImage(args: string[]): int {
  const image = getenv("DOUGH_IMAGE")!, isCarried = E.carriesCompiler("/proc/self/exe");
  if (!isCarried && image.endsWith("/ahead")) unlinkSync(image);
  if (rest.includes("--unpacked") || !isCarried || !unpackCompiler(image)) return 1;
  const pid = start(E.compilerFor(image), ["aot", ...args, "--unpacked"], [], 0), status = new Int32Array(1);
  while (pid > 0 && !rest.includes("--serve") && sys.waitForNumber(pid, status, 0, new BigInt64Array(18)) === -4);
  return pid < 0 || status[0] !== 0 ? 1 : 0;
}

/** With DOUGH_PRESERVE, what all additions begin with goes into an image. With DOUGH_IMAGE, it goes on from there. */
export function compileAhead(args: string[]): int {
  take(args);
  if (rest.includes("--is-listening") || valuesOf("--table=").length > 0) return startFromImage(args);
  E.imaging.isOn = storage.isUsed = false;
  const keptIn = rest.includes("--addition") ? getenv("DOUGH_KEPT") : undefined;
  const kept = keptIn === undefined ? null : new Kept(keptIn, root, host, out, given => void (rest = given.slice()));
  const answer = kept?.ask(rest) ?? -1;
  if (answer >= 0) return answer;
  E.conventions.errorsOwnStacks = E.conventions.ignoresAttributes = E.conventions.goesByBun = host.endsWith("main.ts");
  E.installBuiltins(E.realm);
  customs = new Customs();
  kinds = new Kinds();
  if (host.endsWith("main.ts")) installHost([]);
  else installShell();
  const product = rest.includes("--host") && !isPreserved() ? Product.Host : rest.includes("--addition") || rest.includes("--serve") || isPreserved() ? Product.Addition : Product.Whole;
  order = kept ?? (rest.includes("--serve") || isPreserved() ? new Orders("", product) : new Order(out, product));
  if (rest.includes("--host") && isPreserved()) order.hostOut = out;
  if (host.endsWith("main.ts") && stamp === stampOf(root)) storeByACopy();
  E.watching.isOn = true;
  seekGlobalsOfTests();
  order.looksInto = fn => order.reads(fn.module) || fn.module.path.endsWith("/engine/guest.ts") || BY_NAME_ONLY.includes(fn.name);
  order.reads = m => m.path.includes("/engine/wasm/") && !BEYOND_FORMS.some(name => m.path.includes("/engine/wasm/" + name));
  order.markWhatOpens = p => void (foundBuiltins = findBuiltins(p));
  order.onlyCalls = m => BELOW_FORMS.some(name => m.path.includes(name));
  order.learn = (p, reach) => void (learnPrimitives(reach), (words = wordsOfModules(p, reach)));
  order.onlyNames = fn => order.reads(fn.module) && !fn.inline && !fn.isCtor && !fn.directives.some(d => d === "use open" || d === "use replaceable");
  order.forgetAllBut = known => {
    foundBuiltins = new Map([...foundBuiltins!].filter(([, cells]) => cells.every(c => known.fns.has(c.code!))));
    words?.forgetAllBut(known.fns, known.slots, known.types, known.keys());
  };
  return build(root, host, order, preview, extend);
}

if (import.meta.main) process.exit(compileAhead(process.argv.slice(2)));
