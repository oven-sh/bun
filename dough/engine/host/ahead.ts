"use dough";
// Modules that the program loads after the place where the image stops. See ../image-ahead.ts, and tools/image.ts for the plan.
import { collectGarbage, excused, getenv } from "dough";
import { callSites } from "../builtins/call-site.ts";
import * as E from "../index.ts";
import { JSObject, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { builtin, visible } from "./builtins.ts";
import { CommonModule, loadsAsUsual, newModule, permitLoading, underWay } from "./commonjs.ts";
import { home } from "./graphs.ts";
import { permitImportMeta } from "./import-meta.ts";
import { aboveNamespaces, fetchFor, importsOf, Parsed, prepare, rewriting } from "./loader.ts";
import { withGlobal } from "./renewal.ts";
import { givenTexts, mocking, plugins } from "./resolving.ts";

const ALL = 1 << 30;
/** The first number that `reportAs` gets for the lines of the plan */
const STEPS = 65536;

class Required extends E.Later {
  module: CommonModule | null = null;
  knowsId = false;

  constructor(private readonly path: string) {
    super();
  }

  run(): void {
    const m = (this.module = newModule(this.path, E.newObject(), this.asker));
    home.required.set(E.keyOfString(this.path), m);
    if (!fetchFor(m, this.path, "", "")) E.refuse("it is a module");
  }

  made(): JS[] {
    return [this.module];
  }

  accept(by: JS): boolean {
    const m = this.module, isFirst = by === undefined && home.required.size === 0;
    if (m === null) return false;
    if (!this.knowsId) m.id = isFirst ? "." : this.path;
    m.parent[0] = by instanceof CommonModule ? by : null;
    m.parentFilename = by instanceof CommonModule ? by.filename : null;
    m.otherParent = undefined;
    return !(isFirst && this.knowsId);
  }

  isInPlace(): boolean {
    return home.required.get(E.keyOfString(this.path)) === this.module;
  }
}

class Imported extends E.Later {
  private module: E.Module | null = null;

  constructor(
    private readonly path: string,
    private readonly count: int,
  ) {
    super();
  }

  run(): void {
    const m = (this.module = E.moduleAt(this.path, ""));
    m.load();
    m.link();
    m.evaluateUpTo(this.count);
    if (tooEarly.size > 0) E.refuse("it stops before what has run");
  }

  made(): JS[] {
    return this.module!.scopes(new Set<E.Module>());
  }

  accept(by: JS): boolean {
    return true;
  }

  isWhole(): boolean {
    return this.count === ALL;
  }

  isInPlace(): boolean {
    return home.find(this.path) === this.module;
  }
}

/** Only its code is made. */
class Read extends E.Later {
  parsed: Parsed | E.Code | null = null;

  constructor(private readonly path: string) {
    super();
  }

  run(): void {
    const parsed = (this.parsed = prepare(this.path));
    if (E.ahead.isTried) for (const each of importsOf(parsed) ?? []) onlyToRead.add(each);
  }

  accept(by: JS): boolean {
    return true;
  }

  isInPlace(): boolean {
    return true;
  }
}

/** `process.stdout` or `process.stderr` */
class Made extends E.Later {
  private readonly process = builtin("process") as E.GlobalObject;
  readonly deferred: JS | Empty;
  private value: JS = undefined;

  constructor(private readonly key: E.Key) {
    super();
    this.deferred = this.process.peekOwn(key).value;
  }

  run(): void {
    this.value = this.process.getProp(this.key);
    if (E.imaging.isHostOnly) E.refuse("it has failed");
  }

  accept(by: JS): boolean {
    return true;
  }

  isInPlace(): boolean {
    return this.process.peekOwn(this.key).value === this.value;
  }
}

const ready = new Map<string, E.Later>();
withGlobal(() => void (ready.clear(), members.clear()));
/** By path: what would load it */
const members = new Map<string, E.Later>();

function isUsual(): boolean {
  return plugins.hooks === null && mocking.hooks === null && rewriting.hooks === null && givenTexts.size === 0 && home.failures.size === 0 && loadsAsUsual();
}

function take(path: string, later: E.Later, by: JS): boolean {
  if (later.isTaken) return false;
  const isUntouched = later instanceof Read || !(home.has(path) || (later instanceof Required && home.required.has(E.keyOfString(path))));
  E.against.what = "the way to load it";
  const isTaken = isUntouched && isUsual() && later.take(by);
  if (E.ahead.now !== null) return isTaken;
  ready.delete(path);
  if (getenv("DOUGH_TELL_IMAGE") === undefined) return isTaken;
  console.error((!isTaken ? "Not ready: " + E.against.what : later instanceof Read ? "Read" : "Ready") + ": " + path);
  for (const [other, each] of ready) if (each.isTaken) console.error("Within: " + other);
  return isTaken;
}

/** The module, if it has been loaded this way. Nobody asks if it is imported. */
export function requireReady(path: string, by: JS): CommonModule | null {
  const later = ready.get(path);
  if (!(later instanceof Required) || (by !== undefined && !(by instanceof CommonModule))) return null;
  return take(path, later, by) ? later.module : null;
}

export function importReady(path: string): void {
  const later = ready.get(path);
  if (!(later instanceof Imported)) return;
  if (E.ahead.now !== null && !later.isWhole()) E.refuse("it needs what cannot run yet");
  take(path, later, undefined);
}

export function readReady(path: string): Parsed | E.Code | null {
  const later = ready.get(path);
  if (!(later instanceof Read)) return null;
  if (E.ahead.now !== null) E.refuse("it needs what cannot run yet");
  return take(path, later, undefined) ? later.parsed : null;
}

// ── what the loader goes by, and what it changes ──

let required = new E.Register<E.Key, JS>(home.required, false);
let modules = new E.Register<string, E.Module>(home.modules, false);
withGlobal(() => {
  required = new E.Register<E.Key, JS>(home.required, false);
  modules = new E.Register<string, E.Module>(home.modules, false);
});
/** What has been imported by a declaration, and would not have run yet */
const tooEarly = new Map<string, E.Later>();

export function looksForRequired(key: E.Key): void {
  required.looksUp(key);
}

export function looksForModule(among: E.Modules, path: string, type: string): void {
  if (among !== home) E.refuse("it loads in a way of its own");
  const later = type === "" ? ready.get(path) : undefined;
  if (later instanceof Imported && later.isWhole() && take(path, later, undefined)) tooEarly.set(path, later);
  modules.looksUp(E.keyOfModule(path, type));
  const m = home.modules.get(E.keyOfModule(path, type));
  if (m !== undefined && E.isOld(m) && !m.hasSucceeded()) E.refuse("it needs a module that is under way");
}

export function asksWhetherRun(key: E.Key): void {
  const hasRun = (m: JS): boolean => m instanceof CommonModule && m.wasRun, known = home.required.get(key);
  if (!hasRun(known)) return void (E.goesBy("a module that has been loaded", () => !hasRun(home.required.get(key))).isOnce = true);
  required.looksUp(key);
  E.reads(known, "exports");
}

export function importsCommonJS(): void {
  required.asksIfEmpty();
}

export function asksFrom(m: JS, name: JS, options: JS): void {
  if (E.hidesAny()) for (const v of [m instanceof CommonModule ? undefined : m, name, options]) E.mustHideNothing(v);
  if (E.ahead.now === null) return;
  if (!(m instanceof CommonModule) || m.space !== home || typeof name !== "string" || options !== undefined || !isUsual()) E.refuse("it loads in a way of its own");
  E.reads(m, "filename");
  usesField(m, "filename", each => each.filename);
}

export function usesField(m: CommonModule, name: string, get: Own<(m: CommonModule) => JS>): JS {
  const now = E.ahead.now, isOld = E.isOld(m);
  if (name === "children" || (isOld && (name === "parent" || name === "paths"))) E.refuse("it looks at its relatives");
  if (name === "id" && now instanceof Required && now.module === m) now.knowsId = true;
  const value = get(m);
  if (isOld) E.goesBy("a module", () => get(m) === value);
  return value;
}

class Adoption extends E.Change {
  private hasDone: boolean;

  constructor(
    private readonly parent: CommonModule,
    private readonly child: CommonModule,
  ) {
    super();
    this.hasDone = !parent.children.includes(child);
  }

  redo(): void {
    this.hasDone = !this.parent.children.includes(this.child);
    this.parent.adopt(this.child);
  }

  undo(): void {
    if (this.hasDone) this.parent.children.pop();
  }
}

export function handsTo(parent: JS, known: JS): void {
  E.mustNotHide(known);
  if (E.ahead.now === null) return;
  E.reads(known, "exports");
  if (!(known instanceof CommonModule) || !(parent instanceof CommonModule)) return;
  if (parent.showsChildren || (E.isOld(known) && (known.code !== null || underWay.has(known)))) E.refuse("it needs a module that is under way");
  if (!E.isOld(parent)) return;
  E.goesBy("a module", () => !parent.showsChildren);
  E.hasChanged(new Adoption(parent, known));
}

export function reached(path: string): void {
  const later = tooEarly.get(path);
  if (later !== undefined && !E.lookingAgain(() => later.couldBeNow())) E.refuse("the order matters");
  tooEarly.delete(path);
}

// ── the plan ──

/** What has been loaded first the last time */
const roots = new Set<string>();
const shared = new Set<string>();
/** They have ended the process. */
const skipped = new Set<string>();
/** They are imported by a module that cannot be loaded ahead of time. */
const onlyToRead = new Set<string>();
let loaded: string[] = [];
let isApart = false;

/** It has been in vain. */
function noteParsedAgain(path: string): void {
  if (members.size > 0 && members.get(path)?.isTaken === false && getenv("DOUGH_TELL_IMAGE") !== undefined) console.error("Again: " + path);
}

/** A file is about to be parsed. */
export function noteParsed(path: string): void {
  if (E.ahead.now === null) return noteParsedAgain(path);
  if (members.has(path)) shared.add(path);
  if (members.has(path) && !E.ahead.isTried) E.refuse("it is loaded twice");
  if (isApart && loaded.length > 0 && roots.has(path)) E.refuse("it needs what has loaded it");
  loaded.push(path);
}

/** Both need these, which turn from accessors into values. */
function warmUpForOutput(): void {
  E.preload(STEPS - 1, () => void ["fs", "tty"].map<JS>(name => E.getV(E.getV(builtin(name), "WriteStream"), "prototype")), [], E.ahead.pending);
  collectGarbage();
}

function carryOut(how: string, path: string): string {
  if (how === "made") warmUpForOutput();
  const later = how === "require" ? new Required(path) : how === "read" ? new Read(path) : how === "made" ? new Made(E.keyOfString(path)) : new Imported(path, Number(how) | 0);
  loaded = [];
  tooEarly.clear();
  E.head.done = 0;
  const refusal = E.doAhead(later);
  E.imaging.isHostOnly = false;
  if (refusal !== "") return refusal;
  if (later instanceof Made && later.deferred instanceof E.Deferred) later.deferred.ready = later;
  ready.set(path, later);
  for (const each of loaded) members.set(each, later);
  if (E.ahead.isTried) for (const each of loaded) say("member " + each + "\t" + path);
  return "";
}

function say(line: string): void {
  excused(() => console.error(line));
}

const PREPARATIONS = ["global", "Bun", "process", "builtin", "binding"];
/** It makes a difference when they are made. */
const NOT_EARLY = "s3 redis sql postgres secrets cwd origin stdin stdout stderr mainModule report".split(" ");
const madeFirst = new Set<string>(NOT_EARLY.flatMap(name => ["Bun " + name, "process " + name]));
let binding: JSObject | null = null;

function makeFirst(number: u32, line: string): void {
  const [how, name] = line.split(" ");
  const key = E.keyOfString(name);
  const make = (): JS => (how === "builtin" ? builtin(name) : how === "binding" ? E.askStandIn(binding!.getProp(key)) : E.getV(how === "global" ? realm.global : builtin(how.toLowerCase()), key));
  E.preload(number, () => void make(), visible(how === "builtin" ? name : ""), E.ahead.pending);
  collectGarbage();
}

function tryToMake(name: string, forPath: string): boolean {
  skipped.add(name);
  say("trying " + name);
  const isMade = tryOut("made", name);
  say("trying " + forPath);
  return isMade;
}

function tryOut(how: string, path: string): boolean {
  const before = shared.size;
  let refusal = carryOut(how, path);
  for (; E.ahead.wanted !== ""; refusal = carryOut(how, path)) {
    const line = E.ahead.wanted;
    E.ahead.wanted = "";
    if (["process stdout", "process stderr"].includes(line) && !skipped.has(line.slice(8)) && tryToMake(line.slice(8), path)) continue;
    if (madeFirst.has(line)) break;
    madeFirst.add(line);
    makeFirst(STEPS - 1, line);
    say("plan " + line);
  }
  if (refusal === "" && shared.size > before) refusal = "it shares a module";
  say(refusal === "" ? "plan " + how + " " + path : "refused " + how + " " + path + ": " + refusal);
  return refusal === "" || shared.size > before;
}

class Probe extends Read {
  readonly modules = new Set<string>();
  readonly imported = new Set<string>();

  constructor(private readonly paths: string[]) {
    super("");
  }

  run(): void {
    for (const path of this.paths) {
      E.ahead.refusal = "";
      say("trying " + path);
      const imports = E.attempt<string[] | null>(() => importsOf(prepare(path)), () => null);
      if (imports !== null) this.modules.add(path);
      for (const each of imports ?? []) this.imported.add(each);
    }
  }
}

function explore(candidates: string[], first: string[]): void {
  const left = candidates.filter(path => isUsual() && !home.has(path) && !home.required.has(E.keyOfString(path))), probe = new Probe(left.slice());
  if (left.length + first.length === 0) return;
  E.ahead.isTried = true;
  E.doAhead(probe);
  E.ahead.wanted = "";
  for (const path of new Set<string>([...first, ...left.filter(path => !probe.imported.has(path)), ...left.slice().reverse()])) {
    if (members.has(path)) continue;
    say("trying " + path);
    isApart = first.includes(path);
    const imports = probe.modules.has(path), mayRun = !skipped.has(path) && !(imports && onlyToRead.has(path));
    if (mayRun && tryOut(imports ? String(ALL) : "require", path)) continue;
    if (mayRun && imports && tryOut(String(E.head.done), path)) continue;
    tryOut("read", path);
  }
  for (const path of shared) say("shared " + path);
  excused(() => process.exit(5));
}

export function loadAhead(b: JSObject): void {
  binding = b;
  const lines = (getenv("DOUGH_PLAN") ?? "").split("\n").filter(line => line !== "");
  const after = (word: string): string[] => lines.filter(line => line.startsWith(word)).map(line => line.slice(word.length));
  E.reportAs(STEPS - 1);
  E.ledgers.push(required, modules);
  permitLoading();
  permitImportMeta();
  aboveNamespaces();
  callSites(null);
  E.permitAllIn(realm.intrinsic("CallSite.prototype"), 1, ["getScriptId"]);
  E.permitAllIn(b.getProp(E.keyOfString("newMessage")), 0, []);
  collectGarbage();
  for (const path of after("root ")) roots.add(path);
  for (const path of after("skip ")) skipped.add(path);
  const dropped = new Set<string>(after("drop "));
  if (lines.at(0) === "?") explore([...E.pathsOfBooks(), ...after("late /").map(path => "/" + path)].filter(path => !dropped.has(path)), after("shared "));
  for (let i = 0; i < lines.length && lines[0] !== "?"; i++) {
    const space = lines[i].indexOf(" "), how = lines[i].slice(0, space), path = lines[i].slice(space + 1);
    E.reportAs(STEPS + i);
    if (PREPARATIONS.includes(how)) makeFirst(STEPS + i, lines[i]);
    else carryOut(how, path);
  }
  const all = [...ready.values()];
  if (excused(() => E.countOnAll(all))) E.heldByHost.push(...all.flatMap(each => each.made()));
}
