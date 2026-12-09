"use dough";
// What js/inspector-debugger.js is built on
import { EMPTY, fixed } from "dough";
import * as E from "../index.ts";
import { Closure, Halt, JSObject, Loose, realm, Scope, ScopeKind, Script } from "../index.ts";
import type { JS } from "../index.ts";
import { witness } from "./inspect-errors.ts";
import { callback, expose, integer, text } from "./system.ts";

const enum Step {
  None,
  Into,
  Over,
  Out,
}

const MOST_FRAMES = 200;
const HIDDEN = ["this", "new.target", "*default*"];

class ScopeObject extends Loose {
  constructor(readonly scope: Scope) {
    super(E.rootShape(null));
  }

  className(): string {
    return "DebuggerScope";
  }
}

class Frame {
  constructor(
    readonly fn: Closure,
    readonly scope: Scope,
    readonly context: u16,
    readonly position: int,
  ) {}
}

function placeIn(source: E.Source, position: int): JS {
  return E.arrayOf([source.script?.id ?? 0, ...E.lineAndColumn(source, position).split(":").map<JS>(n => Number(n) - 1)]);
}

/** Past the end if there is no such line */
function positionOf(source: E.Source, line: int, column: int): int {
  E.lineAndColumn(source, 0);
  const at = line - source.linesBefore;
  if (at < 0) return 0;
  return at < source.lineStarts.length ? source.lineStarts[at] + Math.max(column - (at === 0 ? source.columnsBefore : 0), 0) : source.length + 1;
}

function nameOf(fn: Closure): string {
  const { code } = fn, script = code.source.script;
  if (code.isEval) return "eval code";
  if (code.isProgram) return script?.role === E.Role.Module ? "module code" : "global code";
  return new E.Site(fn, 0, false, 0, false).name;
}

function hiddenIn(from: Scope, name: Atom, otherwise: JS): JS {
  for (let s: Scope | null = from; s !== null && s.info.kind !== ScopeKind.Global; s = s.parent) {
    const i = s.info.names.indexOf(name);
    if (i >= 0) return s.vars[i] === EMPTY ? undefined : s.vars[i];
  }
  return otherwise;
}

/** No `super` and no `new.target` where the function has not been made to be looked into */
function contextOf(frame: Frame): u16 {
  const fn = hiddenIn(frame.scope, "%function", undefined);
  const has = (name: Atom): boolean => hiddenIn(frame.scope, name, realm.lexicals) !== realm.lexicals;
  const isOwn = fn === frame.fn || frame.fn.code.isArrow || frame.fn.code.isEval;
  if (!has("this") || !has("new.target") || !isOwn || !(fn instanceof Closure)) return frame.context & 1;
  return fn.home === null ? frame.context & ~4 : frame.context;
}

function isPublic(name: string): boolean {
  return !HIDDEN.includes(name) && !name.startsWith("%") && !name.startsWith("#");
}

/** What `var` declares stays in there. */
function evaluateIn(scope: Scope, context: u16, code: string): JS {
  const info = new E.ScopeInfo(ScopeKind.EvalVars), before = realm.compilesStrings;
  info.names.push("%object");
  info.kinds.push(E.BindingKind.Var);
  info.isVarScope = true;
  info.seal();
  realm.compilesStrings = true;
  try {
    return E.evaluate(code, new Scope(scope, info, 1), context, undefined, -1);
  } finally {
    realm.compilesStrings = before;
  }
}

/** The name, the value and whether it can be changed, for each */
function variablesOf(s: Scope): JS {
  const all: JS[] = [];
  for (let i = 0; i < s.info.names.length; i++) {
    if (!isPublic(s.info.names[i]) || s.vars[i] === EMPTY) continue;
    const name = s.info.names[i], kind = s.info.kinds[i];
    const value = kind !== E.BindingKind.Import ? s.vars[i] : E.attempt<JS>(() => evaluateIn(s, 1, name), () => undefined);
    all.push(E.arrayOf([name, value, kind !== E.BindingKind.Const && kind !== E.BindingKind.Import]));
  }
  return E.arrayOf(all);
}

function typeOf(info: E.ScopeInfo): string {
  if (info.kinds.includes(E.BindingKind.CatchParameter)) return "catch";
  return info.isVarScope || info.isParameters || info.origin?.func?.scope === info.origin ? "closure" : "nestedLexical";
}

/** The type, the object, and the name and the place of its function, for each */
function chainFrom(from: Scope): JS {
  const all: JS[] = [];
  for (let s: Scope | null = from; s !== null; s = s.parent) {
    const { info } = s, code = info.origin?.func?.role === E.Role.Function ? info.origin.func.code : null;
    if (info.kind === ScopeKind.Global) all.push(E.arrayOf(["globalLexicalEnvironment", realm.lexicals]), E.arrayOf(["global", realm.global]));
    else if (info.kind === ScopeKind.With) all.push(E.arrayOf(["with", s.vars[0]]));
    else if (info.origin === null && info.names.includes("__dirname")) continue;
    else if (info.isVarScope || info.names.some(isPublic)) all.push(E.arrayOf([typeOf(info), new ScopeObject(s), code?.name, code === null ? undefined : placeIn(code.source, code.start)]));
  }
  return E.arrayOf(all);
}

class Watcher extends E.Debugger {
  isActive = false;
  stopsAtStatements = false;
  /** 0 never, 1 if nobody catches it, 2 always */
  stopsAtThrows: int = 0;
  stopsAtOnce = false;
  step: Step = Step.None;
  /** It does not stop while it is busy. */
  muted: int = 0;
  frames: Frame[] = [];
  private depth: u32 = 0;
  private readonly latest: Fixed<Frame | null> = fixed<Frame | null>(65536, null);
  private lastThrown: JS = undefined;
  private thrownAt: u32 = 0;

  constructor(
    private readonly onParsed: JSObject,
    private readonly onHalt: JSObject,
  ) {
    super();
  }

  parsed(script: Script): void {
    this.quietly(() => E.call1(this.onParsed, undefined, describe(script)));
  }

  private quietly(todo: () => JS): void {
    this.muted++;
    E.attempt<JS>(todo, thrown => void E.host.report(thrown));
    this.muted--;
  }

  private hasStepped(depth: u32): boolean {
    return this.step === Step.Into || (this.step === Step.Over && depth <= this.depth) || (this.step === Step.Out && depth < this.depth);
  }

  reached(fn: Closure, scope: Scope, depth: u32, how: u16, position: int): void {
    this.latest[depth & 0xffff] = new Frame(fn, scope, how >> 2, position);
    if (this.muted > 0) return;
    const breakpoints = fn.code.source.script?.breakpoints;
    if (this.isActive && breakpoints?.has(position) === true) this.halt("Breakpoint", position, depth);
    else if (this.isActive && this.stopsAtStatements && (how & 3) === Halt.Debugger) this.halt("DebuggerStatement", undefined, depth);
    else if (this.stopsAtOnce) this.halt("PauseOnNextStatement", undefined, depth);
    else if (this.hasStepped(depth)) this.halt("other", undefined, depth, (how & 3) === Halt.Leaving ? 1 : 0);
  }

  private isCaught(): boolean {
    let found = false;
    E.eachFrame((fn, pc) => {
      const { code } = fn, script = code.source.script;
      found = script === null ? E.handlerFor(code, pc) >= 0 : script.isGuarded(code.start, E.sourcePosition(code, pc));
      return !found;
    });
    return found;
  }

  thrown(value: JS, depth: u32, pc: u32): void {
    const isOnItsWay = value === this.lastThrown && depth < this.thrownAt;
    this.lastThrown = value;
    this.thrownAt = depth;
    if (isOnItsWay || this.muted > 0 || !this.isActive || this.stopsAtThrows === 0 || pc >= E.IN_COPY || E.ending.isOn) return;
    E.framePositions[depth & 0xffff] = pc;
    if (this.stopsAtThrows === 2 || !this.isCaught()) this.halt("exception", value, depth);
  }

  private halt(reason: string, about: JS, depth: u32, further: int = 0): void {
    const frames: Frame[] = [];
    E.eachFrame((fn, pc, at) => {
      const known = this.latest[at & 0xffff], own = known?.fn === fn ? known : null;
      const position = own !== null && at === depth && reason !== "exception" ? own.position + further : E.sourcePosition(fn.code, pc);
      if (fn.code.source.script !== null) frames.push(new Frame(fn, own?.scope ?? fn.scope, own?.context ?? 0, position));
      return frames.length < MOST_FRAMES;
    });
    if (frames.length === 0) return;
    this.frames = frames;
    this.depth = depth;
    this.quietly(() => E.call3(this.onHalt, undefined, reason, about, this.stopsAtOnce || this.hasStepped(depth)));
    this.frames = [];
  }
}

function pathOf(script: Script): string {
  return script.role === E.Role.Eval || E.isMadeUp(script.source) ? "" : script.source.path;
}

function describe(script: Script): JS {
  const { source } = script, type = script.role === E.Role.Module ? "module" : script.role === E.Role.Function ? "webassembly" : "program";
  return E.arrayOf([script.id, pathOf(script), type, placeIn(source, 0), placeIn(source, source.length), source.text]);
}

let watcher: Watcher | null = null;

function scriptAt(v: JS): Script | null {
  return E.knownScripts().find(each => each.id === v) ?? null;
}

function frameAt(v: JS): Frame {
  return watcher?.frames.at(integer(v, "frame", 0, MOST_FRAMES)) ?? E.throwRange("There is no such frame");
}

function count(v: JS): int {
  return integer(v, "position", -2147483648, 2147483647);
}

function setOption(w: Watcher, name: string, value: JS): void {
  if (name === "active") w.isActive = value === true;
  else if (name === "statements") w.stopsAtStatements = value === true;
  else if (name === "throws") w.stopsAtThrows = integer(value, name, 0, 2);
  else if (name === "atOnce") w.stopsAtOnce = value === true;
  else if (name === "step") w.step = integer(value, name, 0, 3) as Step;
  else if (name === "muted") w.muted += value === true ? 1 : -1;
}

export function newDebugger(onParsed: JS, onHalt: JS): JSObject {
  const w = (watcher = new Watcher(callback(onParsed, "onParsed"), callback(onHalt, "onHalt")));
  const made = E.newObject();
  E.debugging.by = w;
  expose(made, "set", 2, (self, args) => void setOption(w, text(args.at(0), "name"), args.at(1)));
  expose(made, "scripts", 0, () => E.arrayOf(E.knownScripts().map(describe)));
  expose(made, "textOf", 1, (self, args) => scriptAt(args.at(0))?.source.text);
  /** The position, the line and the column of each from one place to another */
  expose(made, "haltsIn", 5, (self, args) => {
    const script = scriptAt(args.at(0));
    if (script === null) return undefined;
    const from = positionOf(script.source, count(args.at(1)), count(args.at(2))), to = positionOf(script.source, count(args.at(3)), count(args.at(4)));
    return E.arrayOf(script.allHalts().filter(at => at >= from && at < to).map<JS>(at => E.arrayOf([at, placeIn(script.source, at)])));
  });
  expose(made, "breakAt", 3, (self, args) => {
    const breakpoints = scriptAt(args.at(0))?.breakpoints;
    if (args.at(2) === true) breakpoints?.add(count(args.at(1)));
    else breakpoints?.delete(count(args.at(1)));
    return undefined;
  });
  expose(made, "frames", 0, () => {
    const describe = (f: Frame): JS => E.arrayOf([nameOf(f.fn), placeIn(f.fn.code.source, f.position), chainFrom(f.scope), hiddenIn(f.scope, "this", realm.global)]);
    return E.arrayOf([...w.frames].map<JS>(describe));
  });
  expose(made, "evaluateIn", 2, (self, args) => {
    const frame = frameAt(args.at(0));
    return evaluateIn(frame.scope, contextOf(frame), text(args.at(1), "code"));
  });
  expose(made, "evaluate", 1, (self, args) => E.evaluateScript(text(args.at(0), "code"), ""));
  expose(made, "variablesOf", 1, (self, args) => {
    const o = args.at(0);
    return o instanceof ScopeObject ? variablesOf(o.scope) : undefined;
  });
  expose(made, "placeOf", 1, (self, args) => {
    const f = args.at(0);
    return f instanceof Closure && f.code.source.script !== null ? placeIn(f.code.source, f.code.start) : undefined;
  });
  /** The name, the path and the place of each function that is running */
  expose(made, "stack", 0, () => {
    const all: JS[] = [];
    E.eachFrame((fn, pc) => {
      const { source } = fn.code;
      if (source.script !== null) all.push(E.arrayOf([nameOf(fn), source.path, placeIn(source, E.sourcePosition(fn.code, pc))]));
      return all.length < MOST_FRAMES;
    });
    return E.arrayOf(all);
  });
  expose(made, "hearOfErrors", 1, (self, args) => void (witness.inspector = args.at(0)));
  expose(made, "placeOfCaller", 0, () => {
    const site = E.runningSite();
    const place = site === null ? new E.Location("", 0, 0) : E.placeOf(site.fn.code.source, site.position);
    return E.arrayOf([place.path, place.line]);
  });
  expose(made, "boundTo", 1, (self, args) => {
    const f = args.at(0);
    return f instanceof E.BoundFunction ? E.arrayOf([f.target, f.self, E.arrayOf([...f.bound])]) : undefined;
  });
  /** The names and values of the private fields */
  expose(made, "privatesOf", 1, (self, args) => {
    const o = E.toObject(args.at(0)), all: JS[] = [];
    for (let i = 0; i < o.shape.count; i++) {
      const key = o.shape.table.keys[i];
      if (key instanceof E.JSSymbol && key.isPrivate && !key.isPrivateMethod && key.description?.startsWith("#") === true) {
        all.push(E.arrayOf([key.description, o.slot(i)]));
      }
    }
    return E.arrayOf(all);
  });
  return made;
}

function coverageOf(script: Script, { blocks, functions }: E.Coverage): JS {
  const named = script.source.text.lastIndexOf("//# sourceURL=");
  const url = named < 0 ? pathOf(script) : script.source.text.slice(named + 14).split("\n")[0].trim();
  const entries = new Set<E.CountedRange>([...functions.values()].map(f => blocks[f.block]));
  const startOf = (b: E.CountedRange): int => (b.start === 0 && entries.has(b) ? Math.max(script.source.text.indexOf("("), 0) : b.start);
  const shown = blocks.filter(b => !b.isInHeadOfLoop && b.start < b.end && (b.count > 0 || !entries.has(b)));
  const ranges = shown.map<JS>(b => E.arrayOf([startOf(b), b.end, b.count]));
  const known = [...functions.values()].filter(f => blocks[f.around].count > 0).map(f => blocks[f.block]);
  return E.arrayOf([script.id, url, script.source.length, E.arrayOf(ranges), E.arrayOf(known.map<JS>(b => E.arrayOf([b.start, b.end, b.count > 0])))]);
}

export function newCoverage(): JSObject {
  const made = E.newObject();
  expose(made, "start", 0, () => void (E.covering.isOn = true));
  /** The id, the URL, the length, the blocks and the functions of each script */
  expose(made, "collect", 0, () => {
    const covered = E.knownScripts().filter(each => each.source.coverage !== null);
    return E.covering.isOn ? E.arrayOf(covered.map(each => coverageOf(each, each.source.coverage!))) : undefined;
  });
  return made;
}
