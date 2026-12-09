"use dough";
import { beginOneGo, collectYoung, endOneGo, getenv } from "dough";
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { fromHex } from "../bun/crypto/bytes.ts";
import { Lines } from "../bun/net/lines.ts";
import { respect } from "../bun/net/processors.ts";
import { lap, resetLaps, tellLaps } from "../compiler/clock.ts";
import { dump } from "../compiler/dump.ts";
import { Facts } from "../compiler/facts.ts";
import { FIRST_GIVEN, Filling, Fn, Var } from "../compiler/ir.ts";
import { Late } from "../compiler/late.ts";
import { tidy } from "../compiler/order.ts";
import { Job, Workers } from "../compiler/pipeline.ts";
import { Program } from "../compiler/program.ts";
import { Reach } from "../compiler/reach.ts";
import { makeFiller, makeTable } from "../compiler/tables.ts";
import { TK, Type } from "../compiler/types.ts";
import { Copies } from "../compiler/verify-copy.ts";
import { Vocabulary } from "../compiler/vocabulary.ts";
import { alertTranslator, hasTranslator, translate } from "./aot-batches.ts";
import { Forms, Writer } from "./aot-wasm-forms.ts";
import { Company, DEEPEST, sweeping } from "./aot-wasm-function.ts";
import { WayWriter } from "./aot-wasm-ways.ts";
import { Common, HIDDEN, Usual } from "./aot-wasm-values.ts";
import { isIntact, remove } from "./index.ts";
import { Body, decode, DefType, digestOfModule, Kind, Module, partOf, Ranks, T, TESTED } from "./wasm/front.ts";
import { Unsupported } from "./wasm/source-function.ts";
import { Calls } from "./wasm/source-calls.ts";
import { sampleModule, sampleWithReferences } from "./wasm/source-sample.ts";

/** What has done less is left to the interpreter. */
const WORTH_IT = 50;
const SMALL = 40;
const MANY = 12;
/** In bytes: such a function is written once more, for calls from outside. */
const SHORT = 600;
const LARGEST = 300000;
/** So many modules are kept. */
const MOST_KEPT = 64;
/** So many bytes of code are compiled by one process, which forgets nothing. */
/** In bytes: the collector waits until a batch has been delivered. */
const UNCOLLECTED = 48 << 20;
const ROOM = 400000;

/** By the path of the module. Empty: all. */
function wanted(files: string[], used: string[], isThorough: boolean): Map<string, Gc<Set<int>>> {
  const all = new Map<string, Gc<Set<int>>>();
  for (const line of used) {
    const [path, ...parts] = line.split("\0");
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (!isThorough && Number(parts[i + 1]) < WORTH_IT) continue;
      if (!all.has(path)) all.set(path, new Set<int>());
      all.get(path)!.add(Number(parts[i]) | 0);
    }
  }
  for (const path of files) all.set(path, new Set<int>());
  return all;
}

function makeRoom(directory: string): void {
  const names = readdirSync(directory, { withFileTypes: true }).map(e => e.name), since = (name: string): number => statSync(directory + name, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const old = names.filter(name => name.endsWith(".used")).sort((a, b) => since(b) - since(a)).slice(MOST_KEPT).map(name => name.slice(0, 65));
  for (const name of names) if (old.includes(name.slice(0, 65))) remove(directory + name);
}

function bytesIn(path: string): Own<Uint8Array> {
  const all = new Uint8Array(statSync(path, { throwIfNoEntry: false })!.size >>> 0), fd = openSync(path, 0);
  for (let at = 0, more = 1; more > 0 && at < all.length; at += more) more = readSync(fd, all, at, all.length - at, null);
  closeSync(fd);
  return all;
}

function named(p: Program, reach: Reach, name: string): Fn | undefined {
  return reach.fns.find(fn => fn.name === name && p.isEngine(fn.module) && (fn.indirect || name !== "viaRegisters"));
}

/** What copies of functions of modules can say */
export function wordsOfModules(p: Program, reach: Reach): Vocabulary | null {
  const like = named(p, reach, "viaRegisters"), directory = like?.module.path.slice(0, like.module.path.lastIndexOf("/") + 1) ?? "";
  return like === undefined ? null : new Vocabulary(reach, [like], fn => fn.module.path.startsWith(directory));
}

export class Workshop {
  private readonly like: Fn;
  private readonly nativeCall: Fn;
  private readonly knownModules: Fn;
  private readonly filler: Fn;
  private readonly copies: Copies;
  private readonly usual: Usual;
  private isHasty = false;
  private isAwaited = false;
  isFar = false;
  private values: Var[] = [];
  private lines: (() => string)[] = [];
  private fills: Filling[] = [];
  /** By what this process has made before */
  private readonly filled = new Set<int>();

  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    private readonly facts: Facts,
    late: Late,
    words: Vocabulary,
  ) {
    this.like = this.named("viaRegisters");
    this.nativeCall = this.named("nativeCall");
    this.knownModules = this.named("knownModules");
    this.filler = this.named("fillSlotInModule");
    this.copies = new Copies(p, facts, this.like, words);
    late.begin(fn => !this.copies.allows(fn) || fn.inline || (!fn.noinline && !fn.cold && fn.size <= SMALL && fn.module.hasBodies));
    this.usual = new Usual(new Forms(p, facts, late, this.like));
  }

  private readonly settings = new Map<string, number>();

  /** name=number,... */
  tune(text: string): void {
    for (const pair of text.split(",")) this.settings.set(pair.slice(0, Math.max(pair.indexOf("="), 0)), Number(pair.slice(pair.indexOf("=") + 1)));
  }

  private setting(name: string, usual: number): number {
    return this.settings.get(name) ?? usual;
  }

  private readonly ranks = new Map<Module, Ranks>();

  private ranksIn(m: Module): Ranks {
    if (!this.ranks.has(m)) this.ranks.set(m, new Ranks(m));
    return this.ranks.get(m)!;
  }

  private named(name: string): Fn {
    return named(this.p, this.reach, name)!;
  }

  private declared(name: string, types: Type[], result: Type): Fn {
    const fn = this.copies.add(name);
    this.copies.take(fn, types, result);
    fn.params.forEach((v, i) => void (v.index = i));
    return fn;
  }

  /** Why what it writes is not to be used */
  private why(fn: Fn, write: () => void): string {
    try {
      this.usual.forms.supply(write);
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      return e.what;
    }
    lap("write");
    if (!this.isHasty && this.setting("tidy", 0) > 0) tidy(fn, this.p, this.setting("tidy", 0) > 1 ? this.facts : null);
    lap("tidy");
    if (fn.name === getenv("DOUGH_DUMP")) console.error(dump(fn));
    const patience = 10 * fn.blocks.length;
    return this.copies.examine(fn, () => (this.isAwaited ? this.facts.proveBriefly(fn, patience) : this.facts.prove(fn, patience))).join("\n");
  }

  private insist(fn: Fn, write: () => void): void {
    const wrong = this.why(fn, write);
    if (wrong !== "") throw new Error(fn.name + " cannot be done without: " + wrong);
  }

  add(m: Module, digest: string, wanted: Body[], loopsAsked: Gc<Map<u32, i32>>, jobs: Job[], firstSlot: int = 0): void {
    const possible = wanted.filter(body => body.end - body.start <= LARGEST), calls = new Calls(m, possible, false, this.setting(this.isHasty ? "slight" : "small", !this.isHasty ? 80 : m.hasStructs ? 28 : 40) | 0), company = new Company(this.ranksIn(m), calls, loopsAsked);
    const bodies = possible.filter(body => !calls.withLongTailCalls.has(body.index)), usual = this.usual, type = this.nativeCall.ret!.member(TK.Fn)!;
    const items = bodies.map(body => String(body.index));
    const writer = (fn: Fn, isWayIn: boolean, isWary: boolean = false): WayWriter => {
      const w = new Writer(usual.forms, fn);
      return new WayWriter(m, usual, new Common(w, isWayIn ? w.fresh(usual.instance) : fn.params[0], isWary, this.isFar), company);
    };
    const exported = new Set<u32>(m.exports.filter(e => e.kind === Kind.Func).map<u32>(e => e.index));
    const isWorthTwo = (body: Body): boolean =>
      !this.isHasty && exported.has(body.index) && body.type.isBrief && body.end - body.start <= SHORT && !loopsAsked.has(body.index) &&
      !calls.mayPassOnForEver(body.index);
    const takes = (t: DefType): Type[] => [usual.instance, ...t.params.map(p => usual.typeOf(p))];
    const gives = (t: DefType): Type => (t.results.length === 0 ? usual.nothing : usual.typeOf(t.results[0]));
    const wayTo = (func: u32): Fn => {
      const fn = this.declared("way_" + calls.nameOf(func), takes(m.funcs[func]), gives(m.funcs[func]));
      jobs.push(new Job(fn, 20, () => this.insist(fn, () => writer(fn, false).writeWayTo(func))));
      return fn;
    };
    const slotOf = (func: u32): Fn => this.copies.slotAt(firstSlot + func, takes(m.funcs[func]), gives(m.funcs[func]));
    const needAnySlot = (t: DefType): void => {
      if (!company.anySlot.has(company.alike(t))) company.anySlot.set(company.alike(t), this.copies.anySlotLike(this.copies.slotAt(firstSlot, takes(t), gives(t))));
    };
    const areMany = firstSlot !== 0 && bodies.length >= this.setting("many", MANY), sharedWaysIn = new Map<DefType, Var>();
    const wayInto = (body: Body, isShared: boolean): Var => {
      const wayIn = this.declared("to_" + calls.nameOf(body.index), this.like.params.map(v => v.type), this.like.ret!);
      const enter = (): void => {
        if (!isShared && isWorthTwo(body) && this.why(wayIn, () => void writer(wayIn, true).write(body)) === "") return;
        this.insist(wayIn, () => writer(wayIn, true).writeWayIn(body, isShared));
      };
      if (isShared) needAnySlot(body.type);
      jobs.push(new Job(wayIn, isWorthTwo(body) ? body.end - body.start : 20, enter));
      return this.copies.asValue(wayIn, type);
    };
    bodies.forEach((body, i) => {
      const fn = this.declared(calls.nameOf(body.index), [...takes(body.type), ...(loopsAsked.has(body.index) ? [usual.types[0]] : [])], gives(body.type));
      const fill = (): void => {
        let entrances = "";
        for (const isWary of [false, true]) {
          const wrong = this.why(fn, () => void (entrances = writer(fn, false, isWary).write(body)));
          if (wrong === "") return void (items[i] += entrances);
          console.error((isWary ? "REJECTED " : "AGAIN ") + fn.name + " " + wrong);
        }
        this.insist(fn, () => writer(fn, false).writeStandIn(body));
      };
      company.fns.set(body.index, fn);
      jobs.push(new Job(fn, body.end - body.start, fill));
      const shares = areMany && !loopsAsked.has(body.index) && !exported.has(body.index), like = company.alike(body.type);
      if (shares && !sharedWaysIn.has(like)) sharedWaysIn.set(like, wayInto(body, true));
      this.values.push(shares ? sharedWaysIn.get(like)! : wayInto(body, false));
      if (firstSlot !== 0) this.fills.push(this.copies.fillingWith(slotOf(body.index), loopsAsked.has(body.index) ? wayTo(body.index) : fn, false));
    });
    const others = [...calls.calledBy(new Set<u32>(company.fns.keys()), DEEPEST)], once = new Set<DefType>();
    for (const t of others.filter(func => firstSlot !== 0 && !this.filled.has(firstSlot + func)).map(func => company.alike(m.funcs[func]))) {
      if (!once.has(t) || company.around.has(t)) {
        once.add(t);
        continue;
      }
      const fn = this.declared("around" + calls.numberOf(t), [...takes(t), this.p.types.u32], gives(t));
      fn.noinline = true;
      company.around.set(t, fn);
      jobs.push(new Job(fn, 20, () => this.insist(fn, () => writer(fn, false).writeWayAround(t))));
    }
    for (const func of others) {
      const hasSlot = firstSlot !== 0 && func >= m.funcs.length - m.bodies.length, way = hasSlot ? slotOf(func) : wayTo(func);
      if (hasSlot && !this.filled.has(way.slot)) this.fills.push(this.copies.fillingWith(way, wayTo(func), true));
      this.filled.add(way.slot);
      company.outside.set(func, way);
    }
    for (const isFromTable of [true, false]) {
      const shared = new Map<DefType, Fn>();
      const chooser = (t: DefType, isShared: boolean): Fn => {
        const fn = this.declared("choose" + calls.numberOf(t), [...takes(t), usual.types[isFromTable ? 0 : 5], ...(isShared ? [this.p.types.u32] : [])], gives(t));
        const write = (w: WayWriter): void => (isShared ? w.writeSharedChooser(t, isFromTable) : w.writeChooser(t, isFromTable));
        jobs.push(new Job(fn, 100, () => this.insist(fn, () => write(writer(fn, false)))));
        if (isShared) shared.set(company.alike(t), fn);
        return fn;
      };
      for (const t of isFromTable ? calls.fromTables : calls.byReference) {
        const hasSlots = firstSlot !== 0 && company.lowestRank(t) !== 0, isShared = hasSlots && areMany && !company.mayBeImported(t);
        if (firstSlot !== 0) needAnySlot(t);
        const fn = (isShared ? shared.get(company.alike(t)) : undefined) ?? chooser(t, isShared);
        (isFromTable ? company.fromTable : isShared ? company.byAnyReference : company.byReference).set(t, fn);
        if (!isFromTable || !hasSlots) continue;
        const shortcut = this.declared("cut" + calls.numberOf(t), [...takes(t), usual.types[0]], gives(t));
        company.fromTable.set(t, shortcut);
        jobs.push(new Job(shortcut, 20, () => this.insist(shortcut, () => writer(shortcut, false).writeShortcut(t, fn, isShared))));
      }
    }
    if (items.length > 0) this.lines.push(() => digest + " " + items.join(" "));
    lap("declare");
  }

  /** What most functions consist of is ready from then on. */
  rehearse(): void {
    for (const m of [decode(sampleModule(), false), decode(sampleWithReferences(), false)]) {
      for (const [isFar, many] of [[true, 1], [true, MANY], [false, MANY]] as [boolean, int][]) {
        const jobs: Job[] = [];
        this.isFar = isFar;
        this.settings.set("many", many);
        this.add(m, "sample", m.bodies, new Map<u32, i32>(m.bodies.slice(many === 1 ? 1 : 0).map<[u32, i32]>(body => [body.index, 0])), jobs, isFar ? FIRST_GIVEN : 0);
        for (const job of jobs) job.run();
      }
    }
    this.usual.forms.supply(() => [T.F32, T.F64].forEach(t => HIDDEN.forEach((_, i) => void this.usual.hidden(t, i))));
    this.usual.forms.supply(() => ([1, 2, 4, 8] as u32[]).forEach(size => [true, false].forEach(fills => void this.usual.forms.of(sweeping(fills, size)))));
    this.values.length = this.lines.length = this.fills.length = 0;
    this.filled.clear();
    this.usual.forms.tells = getenv("DOUGH_TIMES") !== undefined;
  }

  /** Where copies can take over is known if they have been written in this process. */
  sign(name: string, isForAll: boolean, firstSlot: int = 0): void {
    const first = name + (this.isFar ? "\tfar" : "") + (this.fills.length > 0 ? "\tslots " + firstSlot : "");
    const text = [first, ...this.lines.splice(0).map(line => line())].join("\n");
    if (this.fills.length > 0) makeFiller(this.p, this.filler, this.fills.splice(0));
    makeTable(this.p, this.nativeCall, this.values.splice(0));
    const returned = isForAll ? "" : text;
    if (isForAll) this.p.texts = [text];
    makeTable(this.p, this.knownModules, [this.p.constant(this.p.types.strLit(returned), 0, returned)]);
  }

  /** Each line is an order: the name of the addition, which begins like that of the module, the slot of the first function or 0, and functions. The answer is + or -, with a dot if it is the last. */
  serve(from: Lines, workers: Workers): never {
    const modules = new Map<string, Module>();
    let last = "", room = ROOM;
    this.isAwaited = true;
    workers.prepare();
    alertTranslator();
    for (let line = from.next(true); line !== null; line = from.next(true)) {
      resetLaps();
      const since = beginOneGo(UNCOLLECTED);
      const [name, firstSlot, manner, claimed, ...items] = line.split("\t");
      const jobs: Job[] = [], base = name.slice(0, name.lastIndexOf("/") + 65);
      respect(claimed);
      if (!modules.has(base)) modules.set(base, decode(bytesIn(base + ".wasm"), true));
      const m = modules.get(base)!, loops: Gc<Map<u32, i32>> = new Map<u32, i32>();
      for (const item of items) if (item.includes("@")) loops.set(parseInt(item) >>> 0, Number(item.slice(item.indexOf("@") + 1)) | 0);
      const bodies = items.map(item => m.bodies[(parseInt(item) >>> 0) - (m.funcs.length - m.bodies.length)]);
      const size = bodies.reduce<int>((sum, b) => sum + b.end - b.start, 0);
      this.isHasty = manner !== "care";
      lap("decode");
      this.p.instead = new Map<Fn, Fn>();
      this.isFar = !base.slice(0, -65).endsWith("/" + TESTED);
      this.add(m, base.slice(-64), bodies, loops, jobs, Number(firstSlot) | 0);
      for (const job of jobs) job.fn.isEntry = true;
      for (const job of jobs) job.run();
      this.sign(name + "\tbatch" + (manner === "stopgap" ? "\tstopgap" : ""), true, Number(firstSlot) | 0);
      const isMade = workers.writeAll(name, jobs.map(job => job.fn), hasTranslator()) && translate(name, this.isHasty, false);
      const goesOn = isMade && workers.canGoOn && (room -= size + 500 * bodies.length) > 0;
      lap("cc");
      from.send((isMade ? "+" : "-") + (goesOn ? "" : "."));
      if (getenv("DOUGH_KEEP") === undefined) remove(name + ".0.c");
      if (getenv("DOUGH_TIMES") !== undefined) console.error(`${bodies.length} functions, ${size} bytes`);
      tellLaps();
      last = name + ".so";
      if (!goesOn) process.exit(0);
      endOneGo(UNCOLLECTED, since);
      collectYoung();
    }
    remove(last);
    process.exit(0);
  }

  /** What has run, or of the rest that part. The result has the parts that are worth asking for next. */
  whole(base: string, part: int, name: string, workers: Workers): int[] {
    const m = decode(bytesIn(base + ".wasm"), true), jobs: Job[] = [];
    if (digestOfModule(m.bytes) !== base.slice(-64)) throw new Error(base + ".wasm has been changed");
    if (part < 0) makeRoom(base.slice(0, -64));
    this.isFar = !base.slice(0, -65).endsWith("/" + TESTED);
    const used = new Set<int>(readFileSync(base + ".used", "utf8").split("\n").slice(1).map<int>(n => Number(n) | 0));
    this.add(m, base.slice(-64), m.bodies.filter(b => (part < 0 ? used.has(b.index) : !used.has(b.index) && partOf(m, b) === part)), new Map<u32, i32>(), jobs);
    this.sign(name, true);
    workers.run(jobs, () => "");
    return [...new Set<int>(m.bodies.filter(b => !used.has(b.index)).map(b => partOf(m, b)))].filter(each => each > part && !isIntact(base + ".part" + each));
  }
}

/** `used` is what profiles say. */
export function compileModules(shop: () => Workshop, files: string[], used: string[], isThorough: boolean, isOwnCompiler: boolean, name: string, jobs: Job[]): void {
  const modules = wanted(files, used, isThorough);
  if (modules.size > 0) shop().isFar = isOwnCompiler && getenv("DOUGH_WASM_FAR") !== "0";
  for (const [path, funcs] of modules) {
    const spelt = used.map(line => line.split("\0")).find(parts => parts[0] === path && parts.length % 2 === 0);
    const bytes: Lasting<Uint8Array> = spelt === undefined ? new Uint8Array(readFileSync(path)) : fromHex(spelt.at(-1)!);
    const m = decode(bytes, false);
    shop().add(m, digestOfModule(bytes), m.bodies.filter(b => funcs.size === 0 || funcs.has(b.index)), new Map<u32, i32>(), jobs);
  }
  if (modules.size > 0) shop().sign(name, false);
}
