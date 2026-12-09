"use dough";
import { check, getenv } from "dough";
import { readFileSync, statSync } from "node:fs";
import { F, K, Node } from "./ast.ts";
import { Border } from "./border.ts";
import { Effects } from "./effects.ts";
import { SORTS } from "./faces.ts";
import { Block, Diag, Fn, Ins, Module, Op, Place, SK, Sym, VK, Var, whereIs } from "./ir.ts";
import { identityOf } from "./identity.ts";
import { openedIn } from "./left.ts";
import { Names } from "./names.ts";
import { eachNext } from "./order.ts";
import { parseModule } from "./parser.ts";
import { Failure, Program, Site, dirname, joinPath, undeclared } from "./program.ts";
import { Reach } from "./reach.ts";
import { Sameness } from "./sameness.ts";
import { Sketch } from "./sketch.ts";
import { countDefinitions, Inliner } from "./inline.ts";
import { lookInPlace } from "./looking.ts";
import { givesAway, Seeing } from "./seeing.ts";
import { ClassInfo, Field, TK, Type } from "./types.ts";

/** The numbers of classes from 16 on that a host keeps for guests. */
export const GUEST_CLASSES = 4096;
export const GUEST_STAGES = 4096;
export const HOSTED = ["JSObject", "JSSymbol", "JSBigInt", "Cache"];
const DIRECTIVES = ["use strict", "use inline", "use noinline", "use cold", "use table", "use total", "use no alloc", "use no throw", "use no js", "use script"];

/** The offers that can change how an array holds its items. */
const REARRANGE = ["countIn", "lengthIn", "isPlainList", "rareItem", "replaceItem", "pushTo", "popFrom", "shorten", "pin", "refill", "cut", "putItem", "canBeLent", "isAllAsLent", "endLoans", "beginAdoption", "endAdoption"];
const HOLDING = ["vec", "fixed", "asWord"];
export const QUESTIONS = ["runsJs", "writesTo", "replacesIn", "keeps", "isCalledOn", "isPassedOn", "isListed", "growsUnseen", "isAssigned", "touchesLists", "isNew", "sharesBuffers", "comparesInterfaces", "canLook", "canSee", "canScript", "blames"];

/** See engine/borrowed.ts. */
function withTakingBack(text: string): string {
  const door = '"use door";', apart = '"use noinline";', step = "if ($touchesLists()) $H.takeBack($sortsOfLists());";
  const after = (rest: string): string => (rest.startsWith(apart) ? apart + step + rest.slice(apart.length) : step + rest);
  return text.split(door).map((part, i) => (i === 0 ? part : after(part.trimStart()))).join(door);
}

/** The names of the fields of object types that change */
function assignedIn(fns: Fn[]): Set<string> {
  const names = new Set<string>();
  const note = (place: Place, isLent: boolean): void => {
    const changes = (f: Field, i: int): boolean => f.owner.sym === null && (f.type.has(TK.Struct) || (!isLent && i === place.projs.length - 1));
    for (const [i, { field }] of place.projs.entries()) if (field !== null && changes(field, i)) names.add(field.name);
    if (!isLent && place.type.kind === TK.Struct && place.type.cls!.sym === null && (place.deref || place.projs.length > 0)) for (const f of place.type.cls!.fields) names.add(f.name);
  };
  for (const fn of fns) for (const b of fn.blocks) for (const ins of b.ins) if (ins.place !== null && ins.op !== Op.Load && ins.op !== Op.Len && !ins.init) note(ins.place, ins.op === Op.Borrow);
  return names;
}

/** How many arguments JavaScript passes to the function that such a method gets. */
const PASSED = new Map<string, int>([["reduce", 4], ["reduceRight", 4], ["sort", 2], ["static from", 2], ["new", 2]]);
for (const name of "every filter find findIndex findLast findLastIndex flatMap forEach map some".split(" ")) PASSED.set(name, 3);

class Offer {
  constructor(
    readonly name: string,
    readonly head: string,
    readonly names: string[],
    readonly types: string[],
    readonly result: string,
    readonly runsJs: boolean,
  ) {}
}

/** In our own host, and in Bun. Guests go by the first. */
export const OFFERS = ["/engine/guest.ts", "/runtime/bun/guest.ts"];

/** What nucleus/guest.h looks at. */
export const INSIDE = ["Loose ownShape:ptr slots:ptr", "JSArray sparse:bool elems:Vec", "Cache own:ptr slot:u16"];

/** What a guest in Bun, which has no linker, calls of the nucleus. */
export const LINKED = "refill run_on any_cell long_tail new_buffer wider vec_grown four_words few_words more_spares seen dirty str_same mark_for clear_stack hash_slowly only_clears is_apart".split(" ");

function offersIn(src: string, how: string = "use offered"): Offer[] {
  const all: Offer[] = [];
  const text = (n: Node): string => src.slice(n.pos, n.end);
  for (const s of parseModule(src, true).list) {
    const f = s.kind === K.ExportDecl && s.a!.kind === K.FuncDecl ? s.a!.a! : null;
    const word = f?.a!.list.at(0)?.a?.str ?? "";
    if (f === null || !word.startsWith(how)) continue;
    all.push(new Offer(f.str, src.slice(s.pos, f.a!.pos), f.list.map(p => p.a!.str), f.list.map(p => text(p.c!)), text(f.b!), word.endsWith(" js")));
  }
  return all;
}

function offersFor(p: Program): string {
  const isInBun = p.guest?.isInBun ?? [...p.modules.keys()].some(path => path.endsWith(OFFERS[1]));
  return readFileSync(p.libDir + "/.." + OFFERS[isInBun ? 1 : 0], "utf8");
}

/** The module that makes the offers, with the function that takes them all up. */
export function withModel(src: string, isHost: boolean): string {
  const calls = offersIn(isHost ? src : "").map(o => "if (arbitrary<boolean>()) " + o.name + "(" + o.types.map(t => "arbitrary<" + t + ">()").join() + ");");
  return src.replace("declare function anyOffer(): void;", "function anyOffer(): void { " + calls.join(" ") + " }");
}

/** What a guest has to reckon with if it takes up an offer. */
function modelsOf(src: string): string {
  const placeFor = (type: string): string => (type.endsWith("<Uint8Array>") ? "block.bytes" : type.endsWith("<number[]>") ? "block.numbers" : type.endsWith("[]>") ? "block.items" : "");
  const keep = (name: string, type: string): string => {
    if (type === "JS" || type === "JSObject") return "kept = " + name + ";";
    if (placeFor(type) !== "") return type.startsWith("Own<") ? placeFor(type) + " = " + name + ";" : "";
    return type.startsWith("Own<") ? "a" + type.slice(4, -1) + " = " + name + ";" : "";
  };
  const one = (o: Offer): string => {
    const result = o.result === "void" ? "" : o.result.startsWith("View<") ? "return " + placeFor(o.result) + ";" : "return $arbitrary<" + o.result + ">();";
    const how = '"use hosted ' + o.name + '";' + (o.runsJs ? '"use js";' : "");
    return o.head + "{" + how + o.names.map((name, i) => keep(name, o.types[i])).join("") + (o.runsJs ? "anything();" : "touch();") + result + "}";
  };
  return offersIn(src).map(one).join("\n");
}

/** What a host offers to its guests. */
export function offeredBy(p: Program, how: string = "use offered", places: string[] = OFFERS): Sym[] {
  const m = p.isHost ? places.map(path => p.modules.get(dirname(p.libDir) + path)).find(each => each !== undefined) : undefined;
  return m === undefined ? [] : offersIn(m.src, how).map(o => m.scope.get(o.name)!);
}

export function isHosted(fn: Fn): boolean {
  return fn.directives.length > 0 && fn.directives[0].startsWith("use hosted ");
}

export function isDoor(fn: Fn): boolean {
  return fn.directives.includes("use door");
}

/** Of what the host and its guests both are made from. */
export function sourcesOf(p: Program, runtime: string): string {
  const shared = ["string", "sum", "text", "utf8", "memory", "primitives"].map(name => readFileSync(p.libDir + "/" + name + ".ts", "utf8"));
  return identityOf(runtime + shared.join("") + offersFor(p));
}

/** What says "use offered" alone neither throws nor gets to a door. */
export function checkOffers(p: Program, reach: Reach, offered: Fn[], entries: Fn[]): void {
  for (const fn of entries) if (fn.throws) p.diags.push(new Diag("offered", "This cannot throw", fn.module, fn.pos, []));
  const lead = new Set<Fn>(reach.fns.filter(fn => fn.directives.includes("use model") && fn.throws));
  for (const fn of lead) for (const c of reach.callers.get(fn)!) lead.add(c);
  for (const fn of offered) {
    if (!fn.directives.includes("use offered") || !(fn.throws || lead.has(fn))) continue;
    p.diags.push(new Diag("offered", "This can " + (lead.has(fn) ? "run a program" : "throw") + '. Say "use offered js"', fn.module, fn.pos, []));
  }
  const native = reach.fns.find(fn => fn.directives.includes("use model"));
  for (const fn of reach.fns) {
    for (const b of fn.blocks) {
      for (const ins of b.ins) {
        if (ins.name !== "doorOfGuest" || reach.closures.get(ins.ty!)?.includes(native!) === true) continue;
        p.diags.push(new Diag("offered", "The door of a guest is a Native", fn.module, ins.pos, []));
      }
    }
  }
}

function dropDeadBlocks(fn: Fn): void {
  const live = new Set<Block>([fn.blocks[0]]);
  for (const b of live) eachNext(b, next => void live.add(next));
  for (const b of fn.blocks) {
    if (live.has(b)) continue;
    b.reachable = false;
    b.ins.length = 0;
    b.ins.push(new Ins(Op.Trap, fn.pos));
    b.last().impossible = true;
  }
}

/** The Dough modules of a program, to be loaded by a host that is running. */
export class Guest {
  /** What the host has written about itself. */
  readonly host = new Map<string, string>();
  readonly modules: Module[] = [];
  readonly declared = new Set<ClassInfo>();
  private readonly made = new Map<string, Sym>();
  readonly sites = new Map<Var, string>();
  readonly border: Border;
  readonly sketch: Sketch;
  /** What the text that the compiler writes refers to by number. */
  readonly asked: Sym[] = [];
  readonly parameters: Node[] = [];
  /** The closures that call a function of JavaScript, the types of functions that `$isCalledOn` and `$isPassedOn`. */
  readonly literals = new Map<Node, Type>();
  readonly calledOn = new Set<Type>();
  /** On what has an owner */
  readonly notPassed = new Set<Type>();
  private readonly passedOn = new Set<Type>();
  readonly entrances = new Set<Module>();
  /** JavaScript may have them before their module has been evaluated. */
  readonly early = new Set<Sym>();
  /** The interfaces as which objects go to JavaScript. */
  readonly shown = new Set<ClassInfo>();
  /** What an instance returns. It throws if there is something wrong with that. */
  tries: ((decl: Node, at: Site, isMethod: boolean, params: Type[]) => Type) | null = null;
  globalOf: ((s: Sym) => Var) | null = null;
  /** The files that the result depends on. */
  readonly read = new Map<string, string>();
  seesFloats = false;
  /** It may own bytes that JavaScript has, too. So it leaves all typed arrays to the collector. */
  sharesBuffers = false;
  /** It may have a copy of what JavaScript can change meanwhile. */
  watches = false;

  constructor(
    readonly p: Program,
    description: string,
    /** The first kind, class, stage and byte for globals, counted from where those of guests begin. */
    readonly from: int[],
  ) {
    for (const line of description.split("\n")) this.host.set(line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1));
    this.border = new Border(this);
    this.sketch = new Sketch(this);
  }

  get isInBun(): boolean {
    return this.host.has("links");
  }

  /** The file that takes the place of a module of the library. */
  replacement(path: string): string {
    const name = path.slice(this.p.libDir.length + 1);
    return path.startsWith(this.p.libDir + "/") && ["globals.ts", "dough.ts", "heap.ts", "room.ts", "error.ts", "async.ts", "system.ts", "mirror.ts"].includes(name) ? this.p.libDir + "/guest/" + name : path;
  }

  completed(path: string, src: string): string {
    if (!this.isOfRoot(path)) this.read.set(path, identityOf(src));
    if (path === this.p.libDir + "/prelude.ts") {
      const kept = src.split("\n").filter(line => !["descriptor", "parallel", "beside", "isolate", "shared"].some(name => line.includes("/" + name + ".ts")));
      return kept.join("\n") + readFileSync(this.p.libDir + "/guest/prelude.ts", "utf8");
    }
    return path === this.p.libDir + "/guest/host.ts" ? src + modelsOf(offersFor(this.p)) : src;
  }

  /** The name that the host has for the class, or "". */
  hostedAs(c: ClassInfo): string {
    if (c.isForeign) return "JSObject";
    if (c.sym === null || !c.module!.isLib) return "";
    const name = c.name === "Symbol" ? "JSSymbol" : c.name === "BigInt" ? "JSBigInt" : c.name;
    return HOSTED.includes(name) || (this.p.types.str.cls !== null && c.extendsClass(this.p.types.str.cls)) ? name : "";
  }

  isOfProgram(m: Module): boolean {
    return !this.isOfRoot(m.path);
  }

  isOfRoot(path: string): boolean {
    return ["/lib/", "/bun/simd/"].some(part => path.startsWith(dirname(this.p.libDir) + part));
  }

  isOfLibrary(m: Module): boolean {
    return !this.isOfProgram(m) && m !== this.p.lib("$H").from && !this.p.isPolicy(m);
  }

  asksJs(m: Module): boolean {
    return !m.isLib || m.path.startsWith(this.p.libDir + "/guest/");
  }

  needsFace(c: ClassInfo): boolean {
    return c.module!.isLib && c.module!.origin === null && !c.isValue && this.hostedAs(c) === "" && !["/guest/border.ts", "/guest/faces.ts", "/string.ts"].some(end => c.module!.path.endsWith(end));
  }

  /** A type of which nothing is known. */
  isVague(s: Sym | null, from: Module): boolean {
    if (from.isLib || s === null) return !from.isLib;
    return s.kind === SK.Open || (s.typeTwin === null && s.module.isLib && s.node.has(F.Abstract) && s.kind === SK.Class);
  }

  /** It cannot say what is only for who makes the host. */
  admit(m: Module): void {
    this.modules.push(m);
    if (m.path.includes("\n")) this.p.diags.push(new Diag("import", "This path is not supported", m, 0, []));
    const visit = (n: Node | null): void => {
      if (n === null) return;
      const body = n.kind === K.Func && !n.has(F.ExprBody) ? (n.a?.list.slice() ?? []) : [];
      for (const s of body) {
        if (s.kind !== K.Expr || s.a!.kind !== K.Str) break;
        if (!DIRECTIVES.includes(s.a!.str)) this.p.diags.push(new Diag("trusted", "'" + s.a!.str + "' is not for a module that is loaded at run time", m, s.pos, []));
      }
      for (const part of [n.a, n.b, n.c, n.d, ...n.list]) visit(part);
      for (const i of n.kind === K.Class ? n.list2.slice() : []) if ((i.str === "Staged" || i.str === "Badged") && undeclared(m.ast, [i.str]).length > 0) this.p.diags.push(new Diag("trusted", "This belongs to the engine", m, i.pos, []));
    };
    visit(m.ast);
  }

  /** What JavaScript imports, and what these export as a whole. */
  readonly wanted = new Set<Module>();

  begin(paths: string[]): void {
    for (const path of paths) this.wanted.add(this.p.load(this.p.real(path)));
    for (const m of [...this.p.modules.values()].filter(it => it.remains !== null || this.p.left?.isWhole(it.path) === true)) {
      for (const s of this.importsLeftIn(m)) s.kind === SK.Module ? this.wanted.add(s.from!) : this.wantedByName.add(this.p.follow(s));
      for (const name of m.isForeign ? openedIn(m.ast) : m.remains!.opened.slice()) this.mustNotBeOpened(this.p.lookup(m, name));
      if (m.isForeign) for (const other of [...m.stars, ...[...m.exports.values()].flatMap<Module>(s => (s.from === null ? [] : [s.from]))]) this.wanted.add(other);
    }
    for (const m of this.wanted) {
      for (const other of m.stars) this.wanted.add(other);
      for (const named of m.exports.values()) if (named.kind === SK.Module) this.wanted.add(named.from!);
    }
    for (const m of this.modules) this.p.include(m);
  }

  /** What the result depends on, what JavaScript evaluates in the place of each module, and what it cannot use. */
  about(): string {
    const lines = [...[...this.read].map(([path, identity]) => "read " + identity + " " + path), ...this.p.aboutLinks()];
    for (const why of new Set<string>(this.border.closed)) lines.push("closed " + why.replaceAll("\n", " "));
    for (const why of new Set<string>(this.p.left?.reasons ?? [])) lines.push("closed left to JavaScript: " + why);
    for (const m of this.modules) lines.push((m.isUsual ? "usual " : "strict ") + whereIs(m, 0).slice(0, -4));
    if (this.p.usual !== null) lines.push(["does", ...this.done].join(" "));
    if (this.p.usual !== null) lines.push(["quotes " + ((this.from[3] >> 6) & 0xffff) + "\t\t", ...[...this.quotes.keys()].slice(0, 0xffff)].join("\x02"));
    for (const m of this.modules) lines.push("module " + m.path, this.border.stub(m));
    return lines.join("\n") + "\n";
  }

  private open(key: string): Module {
    const known = this.p.modules.get(key) ?? this.p.loadText(key, key, "");
    known.isForeign = true;
    return known;
  }

  /** As far as it takes to find Dough modules, and the types of the others. */
  locate(from: Module, n: Node): Module {
    const spec = n.str;
    if (!(spec.startsWith(".") || spec.startsWith("/")) || n.a?.kind === K.Object) return this.open(spec.startsWith(".") ? joinPath(dirname(from.path), spec) + "?data" : spec);
    const path = this.p.real(this.fileFor(joinPath(dirname(from.path), spec))), stem = path.slice(0, path.lastIndexOf("."));
    if (this.isOfRoot(path)) this.p.fail("trusted", "'" + spec + "' belongs to the library", from, n.pos);
    if (path.includes("\n")) this.p.fail("module", "The name of a module has one line", from, n.pos);
    const isScript = path.endsWith(".js") || path.endsWith(".mjs");
    const found = (isScript ? [stem + ".d.ts", stem + ".d.mts"] : [path]).find(f => f.endsWith("ts") && this.isFile(f));
    if (found === undefined) return this.open(path);
    try {
      const m = this.p.load(found);
      return isScript ? this.typedBy(path, m) : m;
    } catch (e) {
      if (!(e instanceof Failure) || !from.isForeign) throw e;
      return this.open(path + "?unread");
    }
  }

  /** What is not there counts as read, and empty. */
  private isFile(path: string): boolean {
    const is = statSync(path, { throwIfNoEntry: false })?.isFile() === true;
    if (!is) this.read.set(path, identityOf(""));
    return is;
  }

  /** The one that the loader takes */
  private fileFor(path: string): string {
    const dot = path.lastIndexOf("."), ending = path.slice(dot), endings = [".tsx", ".jsx", ".mts", ".ts", ".mjs", ".js", ".cts", ".cjs", ".json"];
    const instead = ending === ".js" || ending === ".jsx" ? [".ts", ".tsx", ".mts"] : ending === ".mjs" ? [".mts"] : ending === ".cjs" ? [".cts"] : [];
    const beside = [path, ...endings.map(e => path + e), ...instead.map(e => path.slice(0, dot) + e)].find(f => this.isFile(f));
    if (beside !== undefined) return beside;
    const told = this.isFile(path + "/package.json") ? readFileSync(path + "/package.json", "utf8") : "";
    this.read.set(path + "/package.json", identityOf(told));
    if (['"main":', '"module":'].some(field => told.replaceAll(" ", "").includes(field))) return path;
    return endings.map(e => path + "/index" + e).find(f => this.isFile(f)) ?? path;
  }

  private typedBy(path: string, types: Module): Module {
    const m = this.open(path);
    if (m.stars.length === 0) m.stars.push(types);
    return m;
  }

  foreignOf(m: Module): Module[] {
    return [...new Set<Module>(m.requests.values())].filter(from => from.isForeign);
  }

  namespaceOf(m: Module): Sym {
    return this.unset("namespace " + m.path);
  }

  leftOf(m: Module): Sym {
    return this.unset("left of " + m.path);
  }

  /** What JavaScript runs in the place of native code imports */
  importsLeftIn(m: Module): Sym[] {
    const all = m.isForeign ? [...m.scope.values()] : [...m.scope.values()].filter(s => m.remains?.used.has(s.name) === true);
    return all.filter(s => s.from !== null && s.from !== m && !s.node.has(F.TypeOnly) && ![SK.Alias, SK.Iface].includes(this.p.follow(s).kind));
  }

  readonly wantedByName = new Set<Sym>();

  /** A door that cannot be opened. What is behind it is left to JavaScript, if that is going to ask. */
  isShut(decl: Node, at: Site, why: string): void {
    this.noteShut(at.self === null ? "" : (at.self.decl?.list.find(m => m.b === decl)?.a?.str ?? "constructor"), new Diag("closed", why, at.module, decl.pos, []));
  }

  isNamedByLeft(s: Sym | null): boolean {
    return s !== null && (this.wantedByName.has(s) || s.module.remains?.used.has(s.name) === true);
  }

  /** Native code would not see what becomes of its prototype. */
  mustNotBeOpened(s: Sym | null): void {
    if (s?.kind === SK.Class && s!.module.isUsual && !s!.module.isForeign) this.p.fail("closed", "It is changed in a way that only JavaScript knows", s!.module, s!.node.pos);
  }

  /** What native code asks values of JavaScript for */
  readonly sought = new Set<string>();
  private readonly shut: [string, Diag][] = [];

  noteShut(member: string, d: Diag): void {
    if (d.module.isUsual) this.shut.push([member, d]);
  }

  reportShut(): void {
    if (this.p.usual !== null && this.p.types.guesses !== null) for (const t of this.notPassed) if (this.border.isTaken(t)) this.p.tell(t);
    const isAsked = (name: string): boolean => name === "" || this.sought.has(name) || [...this.p.modules.values()].some(m => this.p.left?.isWhole(m.path) === true || m.remains?.members.has(name) === true);
    for (const [name, d] of this.shut) if (isAsked(name)) this.p.diags.push(d);
  }

  isAssigned(s: Sym): boolean {
    const names = new Names();
    return names.of(s.module.ast).anyAssigned.has(s.name);
  }

  /** The classes that pass for the interface so far, or say that they do. */
  candidatesFor(i: ClassInfo): ClassInfo[] {
    const all = new Set<ClassInfo>(i.implementers.filter(c => c.module!.origin === null));
    for (const m of this.modules) {
      for (const s of m.scope.values()) {
        const says = s.kind === SK.Class && s.node.targs.length === 0 && s.node.list2.some(n => this.p.typeSym(n, m)?.node === i.decl && n.targs.length === 0);
        if (says && !this.p.isForeignClass(s)) all.add(this.p.classOf(s, []).cls!);
      }
    }
    return [...all].filter(c => !c.isValue);
  }

  /** The declarations of classes are written again in each round. */
  isInUse(text: Module, lastRound: int): boolean {
    return [...text.exports.keys()].every(name => !name.startsWith("$declare") || name.endsWith("_" + lastRound));
  }

  isClosed(c: ClassInfo): boolean {
    return c.isClosed || (c.base !== null && this.isClosed(c.base));
  }

  /** `method` of the library gets a function of that type, or a closure. */
  passes(method: string, t: Type | null, closure: Node | null): void {
    const type = closure === null ? t : this.literals.get(closure);
    if (type != null && type.params.length < (PASSED.get(method.slice(method.lastIndexOf(".") + 1)) ?? 0)) this.passedOn.add(type);
  }

  crosses(t: Type): void {
    for (const m of t.members) this.crosses(m);
    if (t.kind === TK.Class && !t.cls!.needsFace) this.declare(t.cls!);
  }

  // ── names for the text that the compiler writes ──

  private named(name: string, kind: SK): Sym {
    const s = new Sym(this.p.nextSym++, kind, name, new Node(K.Empty, 0), this.p.lib("$refused").module);
    this.p.prelude.set(name, s);
    return s;
  }

  nameOfType(t: Type): string {
    const name = "$T" + t.id;
    if (!this.p.prelude.has(name)) this.named(name, SK.Alias).instances.set("", t);
    return name;
  }

  nameOf(s: Sym): string {
    this.p.prelude.set("$s" + s.id, s);
    return "$s" + s.id;
  }

  /** A variable that is zero at first. */
  variable(key: string, type: Type): Sym {
    let s = this.made.get(key);
    if (s === undefined) {
      this.made.set(key, (s = this.named("$g" + this.made.size, SK.Global)));
      s.global = this.p.newGlobal(key, type);
      s.isMade = true;
    }
    return s;
  }

  unset(key: string): Sym {
    return this.variable(key, this.p.types.union2(this.p.types.any, this.p.types.empty));
  }

  site(key: string, name: string): Var {
    const g = this.variable("site " + key, this.p.classOf(this.p.lib("Cache"), [])).global!;
    g.own = true;
    this.sites.set(g, name);
    return g;
  }

  private readonly quotes = new Map<string, int>();
  /** The names of what is built in and is done without JavaScript */
  readonly done = new Set<string>();

  /** The number by which the host finds what a message quotes, see `referToNative` */
  say(how: string, where: string, text: string): number {
    const line = [how, where, text].join("\t");
    if (!this.quotes.has(line)) this.quotes.set(line, this.quotes.size + 1);
    return this.quotes.get(line)! > 0xffff ? 0 : ((this.from[3] >> 6) & 0xffff) * 0x10000 + this.quotes.get(line)!;
  }

  private texts = 0;

  /** What goes wrong in it is reported at `pos` in `origin`. */
  write(written: string, origin: Module, pos: i32): Module {
    const path = this.p.libDir + "/guest/$" + this.texts++ + ".ts", text = this.isInBun ? written : withTakingBack(written);
    if (getenv("DOUGH_DUMP") === "border") console.error(path + ": " + text);
    const m = this.p.loadText(path, path, text);
    m.origin = origin.origin ?? origin;
    m.originPos = origin.origin === null ? pos : origin.originPos;
    for (const [name, s] of m.exports) this.p.prelude.set(name, s);
    return m;
  }

  /** With all that are above and below, and all that pass for the same interface. */
  declare(c: ClassInfo): void {
    if (c.isDeclared || c.isForeign || c.isValue || c.isClosure || c.transparent || this.hostedAs(c) !== "" || c.module!.isLib) return;
    if (c.decl!.has(F.Moved)) this.p.diags.push(new Diag("closed", "Each call of its function makes another '" + c.name + "'", c.module!, c.decl!.pos, []));
    if (c.targs.includes(this.p.types.never) && this.p.types.guesses !== null) this.p.eraseAll(c.type!);
    c.isDeclared = true;
    this.declared.add(c);
  }

  declareRelatives(): void {
    for (const i of this.shown) for (const c of i.implementers) this.declare(c);
    for (const c of this.declared) {
      if (c.base !== null) this.declare(c.base);
      for (const s of c.subs) this.declare(s);
      for (const i of this.p.classes) if (i.implementers.includes(c)) for (const other of i.implementers) this.declare(other);
    }
  }

  /** Those above before those below. */
  inOrder(): ClassInfo[] {
    const all: ClassInfo[] = [];
    const visit = (c: ClassInfo): void => {
      all.push(c);
      for (const s of c.subs) visit(s);
    };
    for (const c of this.declared) if (c.base === null) visit(c);
    return all;
  }

  // ── the order of evaluation ──

  private below(m: Module): Set<Module> {
    const all = new Set<Module>(m.deps);
    for (const each of all) for (const d of each.deps) all.add(d);
    return all;
  }

  /** What has been evaluated when it is the turn of `m`, wherever the program has come in. */
  before(m: Module): Module[] {
    return [...this.below(m)].filter(d => this.modules.includes(d) && !this.below(d).has(m));
  }

  /** Nothing that runs when the module begins has a view of such a variable. */
  isDeclaredBy(m: Module, key: int): boolean {
    return this.p.globals.some(g => g.index === key && g.home === m);
  }

  isFirst(m: Module): boolean {
    return this.isOfLibrary(m) || (this.modules.includes(m) && this.modules.every(o => o === m || this.before(o).includes(m)));
  }

  /** If it is the door of a function that nothing has before its module has been evaluated: the module. */
  private homeOf(fn: Fn): Module | null {
    const isLate = fn.name.startsWith("$door") && ![...this.early].some(s => fn.name === "$door" + s.id);
    return isLate ? fn.module.origin : null;
  }

  private globalsBehind(from: Fn[], reach: Reach, isShut: (fn: Fn) => boolean): Set<Var> {
    const all = new Set<Var>();
    const seen = new Set<Fn>(from);
    for (const fn of seen) {
      for (const b of fn.blocks) for (const ins of b.ins) if (ins.place?.base.kind === VK.Global) all.add(ins.place.base);
      for (const t of reach.callees.get(fn)!) if (!isShut(t)) seen.add(t);
    }
    return all;
  }

  /** The globals that can be read before they are set are tested. JavaScript can get to run in the middle, and goes on if a module fails. */
  checkInits(reach: Reach): void {
    const setBy = (m: Module): Var[] => m.init!.blocks.flatMap(b => b.ins.filter(ins => ins.init && ins.place?.base.kind === VK.Global).map(ins => ins.place!.base));
    const doors = reach.fns.filter(fn => fn.indirect && isDoor(fn));
    for (const m of this.modules) {
      const around = this.modules.filter(o => o === m || (this.below(m).has(o) && this.below(o).has(m)));
      const unset = new Set<Var>(around.flatMap(setBy));
      const isShut = (fn: Fn): boolean => {
        const home = this.homeOf(fn);
        if (this.entrances.has(fn.module)) return true;
        return home !== null && around.length === 1 && (home === m || this.below(home).has(m));
      };
      const known = new Map<Fn, Gc<Set<Var>>>();
      const check = (read: Set<Var>): void => unset.forEach(g => void (g.checkedInit ||= read.has(g)));
      const byDoors = this.globalsBehind(doors.filter(fn => !isShut(fn)), reach, isShut);
      const step = (ins: Ins): void => {
        const g = ins.place?.base;
        if (g !== undefined && g.kind === VK.Global && ins.op !== Op.FactDef) {
          if (ins.init && ins.place!.isVar()) unset.delete(g);
          else g.checkedInit ||= unset.has(g);
        }
        if (ins.throws) check(byDoors);
        for (const t of reach.targets(ins)) {
          if (!known.has(t)) known.set(t, this.globalsBehind([t], reach, isShut));
          check(known.get(t)!);
        }
      };
      for (const b of m.init!.blocks) if (b.reachable) for (const ins of b.ins) step(ins);
      if (around.length > 1) check(byDoors);
    }
  }

  // ── late answers ──

  private runsJs(reach: Reach): Set<Fn> {
    const all = new Set<Fn>(reach.fns.filter(fn => fn.directives.includes("use js") || REARRANGE.some(name => fn.directives.includes("use hosted " + name))));
    for (const fn of all) for (const c of reach.callers.get(fn)!) all.add(c);
    return all;
  }

  private tell(fn: Fn, isAsked: (ins: Ins) => boolean, answer: (ins: Ins) => boolean): void {
    const asking = fn.blocks.filter(b => b.ins.some(ins => ins.op === Op.Prim && isAsked(ins)));
    for (const b of asking) {
      for (const ins of b.ins.filter(each => each.op === Op.Prim && isAsked(each))) {
        const branch = b.last(), yes = answer(ins);
        check(branch.op === Op.Br && branch.a === ins.dst);
        ins.op = Op.Nop;
        ins.name = "";
        ins.args.length = 0;
        ins.dst = ins.signature = ins.ty = null;
        branch.op = Op.Jmp;
        branch.to = yes ? branch.to : branch.other;
        branch.a = branch.other = null;
      }
    }
    if (asking.length > 0) dropDeadBlocks(fn);
  }

  /** After inlining. */
  look(reach: Reach, inliner: Inliner, groups: Fn[][]): void {
    const seeing = new Seeing(this, reach, inliner), drafts = this.sketch.drafts(), verdicts = new Map<Fn, int>();
    for (const fn of reach.fns.slice()) verdicts.set(fn, fn.module.isLib && fn.module.origin === null ? 0 : lookInPlace(fn, inliner) ? 2 : seeing.run(fn, drafts.includes(fn)));
    for (const [fn, like] of seeing.made) groups.find(group => group.includes(like))!.push(fn);
    const isIt = (fn: Fn, s: Sym): boolean => fn.module === s.module && fn.pos === s.node.pos, about = (s: Sym): int => [...verdicts].find(([fn]) => isIt(fn, s))?.[1] ?? 0;
    const can = (ins: Ins): boolean => (ins.name === "canScript" ? [...seeing.inPieces].some(fn => isIt(fn, this.asked[ins.stage])) : about(this.asked[ins.stage]) > Number(ins.name === "canLook"));
    for (const fn of reach.fns) this.tell(fn, ins => ins.name.startsWith("can") && QUESTIONS.includes(ins.name), can);
    for (const fn of reach.fns) this.tell(fn, ins => ins.name === "blames", ins => fn.module.origin?.isOrdinary === true && this.blame(ins));
    this.sketch.pieces = seeing.pieces.slice();
    inliner.keepsViews = false;
    for (const fn of reach.fns) countDefinitions(fn), inliner.throughViews(fn), countDefinitions(fn);
    for (const fn of this.givers) fn.noinline = false;
    for (const fn of reach.fns) if (inliner.inlineInto(fn, (call, isCold) => !isCold && call.fn !== fn && call.fn!.size <= 24 && this.givers.includes(call.fn!))) countDefinitions(fn);
  }

  readonly loans: string[] = [];

  private blame(ins: Ins): boolean {
    this.p.share(ins.ty!);
    if (this.loans[ins.stage] !== "" && this.p.refuseLoans([this.loans[ins.stage]])) this.p.types.guesses!.hasNewBearers = true;
    return false;
  }

  /** An optional field is set through a view. */
  readonly growUnseen = new Set<string>();

  /** They stay calls for as long as it is open what they get. */
  private givers: Fn[] = [];

  /** At which arrays that have a face a function gets, and which it changes, unless by way of JavaScript */
  private sortsOfLists(reach: Reach, effects: Effects): Map<Fn, int> {
    const { lists, modules } = this.border.faces, found = new Map<Fn, int>(), waiting: Fn[] = [];
    const byKey = new Map<int, int>();
    for (const [c, sort] of lists) for (const key of [c.fields[0].key, this.p.pinKey(c.fields[0].type)]) byKey.set(key, (byKey.get(key) ?? 0) | (1 << sort));
    const add = (fn: Fn, bits: int): void => {
      const known = found.get(fn) ?? 0;
      if ((known | bits) !== known) found.set(fn, known | bits), waiting.push(fn);
    };
    for (const fn of lists.size === 0 ? [] : reach.fns.filter(each => !modules.has(each.module))) {
      for (const b of fn.blocks) for (const ins of b.ins) for (const { field } of ins.place?.projs.slice() ?? []) if (field !== null && byKey.has(field.key)) add(fn, byKey.get(field.key)!);
      const changes = (key: int): void => add(fn, (byKey.get(key) ?? 0) | ((byKey.get(key) ?? 0) << SORTS));
      effects.eachChanged(fn, changes);
      effects.eachChangedInArguments(fn, changes);
    }
    const entrances = reach.fns.filter(fn => fn.blocks.some(b => b.ins.some(ins => ins.op === Op.Prim && ins.name === "evaluate"))), tops = new Set<Fn>(this.p.order.flatMap(m => [m.init!, ...m.pieces]));
    for (let fn = waiting.pop(); fn !== undefined; fn = waiting.pop()) for (const c of [...reach.callers.get(fn)!, ...(tops.has(fn) ? entrances.slice() : [])]) if (!isHosted(c)) add(c, found.get(fn)!);
    return found;
  }

  answer(reach: Reach, effects: Effects): void {
    const js = this.runsJs(reach), same = new Sameness(this.p, reach);
    this.givers = reach.fns.filter(fn => givesAway(fn) && !fn.noinline);
    for (const fn of this.givers) fn.noinline = true;
    const looksAtAddress = (ins: Ins): boolean =>
      ins.op === Op.Bin ? [ins.a!, ins.b!].some(v => v.type.has(TK.Iface)) && ![ins.a!, ins.b!].some(v => v.type.isNullish()) : ins.op === Op.Prim && !HOLDING.some(name => ins.name.startsWith(name)) && ins.args.some(v => v.type.has(TK.Iface));
    const compares = reach.fns.some(fn => fn.blocks.some(b => b.ins.some(looksAtAddress)));
    const assigned = assignedIn(reach.fns.filter(fn => fn.module.origin === null)), sorts = this.sortsOfLists(reach, effects);
    const isSo = (ins: Ins, fn: Fn): boolean => {
      if (ins.name === "runsJs") return js.has(fn);
      const i = fn.params.findIndex(v => v.name === "a" + ins.stage);
      if (ins.name === "keeps") return same.keeps(fn, fn.params[i]);
      return ins.name === "writesTo" ? effects.changesArgument(fn, i) : effects.replacesIn(fn, i, t => this.border.hasOriginals(t));
    };
    const answer = (ins: Ins, within: Fn): boolean => {
      if (ins.name === "isNew") {
        const isNew = same.isNew(within, ins.args[0]);
        if (!isNew && (within.module.origin ?? within.module).isOrdinary) this.p.share(ins.args[0].type);
        return isNew;
      }
      if (ins.name === "touchesLists") return sorts.has(within);
      if (ins.name === "sharesBuffers") return this.sharesBuffers;
      if (ins.name === "comparesInterfaces") return compares;
      if (ins.name === "isListed") return this.p.isListed(ins.ty!.cls!);
      if (ins.name === "growsUnseen") return this.growUnseen.has(this.p.namesOf(ins.ty!.cls!));
      if (ins.name === "isAssigned") return assigned.has(this.border.fieldsInOrder(ins.ty!.cls!)[ins.stage].name);
      if (ins.ty !== null) return (ins.name === "isCalledOn" ? this.calledOn : this.passedOn).has(ins.ty);
      const s = this.asked[ins.token];
      return reach.fns.some(fn => fn.module === s.module && fn.pos === s.node.pos && isSo(ins, fn));
    };
    for (const fn of reach.fns) {
      for (const ins of fn.blocks.flatMap(b => b.ins.filter(each => each.op === Op.Prim && each.name === "sortsOfLists"))) {
        [ins.op, ins.name, ins.signature, ins.a] = [Op.Mov, "", null, this.p.constant(ins.dst!.type, sorts.get(fn) ?? 0, "")];
      }
      this.tell(fn, ins => QUESTIONS.includes(ins.name) && !ins.name.startsWith("can") && ins.name !== "blames", ins => answer(ins, fn));
      this.watches ||= fn.blocks.some(b => b.ins.some(ins => ins.fn?.name === "$watch" || (this.isInBun && ins.fn?.name === "$borrow")));
    }
  }
}
