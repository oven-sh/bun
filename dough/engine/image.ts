"use dough";
// The program runs up to where it depends on what is outside, and goes on from there in each process that starts from the image.
// Up to there it is interpreted, and `attend` sees each instruction first.
import { check, confine, contact, EMPTY, excused, forbidContact, getenv, hasSameVariables, heapInUse, preserve, startAfresh, wipeNativeStack } from "dough";
import { hasForm, registersRead } from "./foresee-forms.ts";
import { Accessor, arm, Arith, attempt, callWith, Closure, Code, compile, countOfJobs, DEEP, Deferred, disarm, frameBases, framePositions, frames, GlobalObject, imaging } from "./index.ts";
import { JSObject, Kind, lineAndColumn, NativeFunction, O, offerAllCopies, Op, opAt, P, realm, rearm, Scope, shownVariables, showVariable, sourcePosition, stack, STACK_LIMIT } from "./index.ts";
import { adoptWhenCalled, isForAll, letGoAltogether } from "./index.ts";
import { ahead, divert, flight, getReady, releaseAll, goesBy, JSArray, keepHidden, keyToValue, natives } from "./index.ts";
import { countLater, noteUse, protoOfPrimitive, refuse, Survey, toKey, trusting, unknownElement, UnknownNames, vm } from "./index.ts";
import { forgetCallers, goesBack, isForShow, noteLinks, passOverAtFirst } from "./index.ts";
import { areAnyDeeds, areAnyUnknown, atStart, calledPurely, canHide, computedLater, fillIn, found, hiddenFor } from "./index.ts";
import { hidesAny, isDeed, isDefined, isTested, joined, lengthLater, mayHoldUnknowns, pinDown } from "./index.ts";
import { ignored, noteIndex, patient, patternLater, permitted, pure, putSample, Sample, scatters, scattersAny, settleUnknowns, takeSamplesBack, unknown, Unknown } from "./index.ts";
import type { JS, Key } from "./index.ts";
import { registers } from "./regexp-matcher.ts";

class Step {
  constructor(
    readonly take: () => boolean,
    readonly what: string = "",
  ) {}
}

const questions: Step[] = [];
let named: int = 0;
const renewals: Step[] = [];
const preparations: Step[] = [];

const lastSteps: Step[] = [];

const SHOWN = ["self/pagemap", "stat", "sys/kernel/hostname", "sys/kernel/osrelease", "sys/kernel/version"];

/** What the program reads can get into the image. */
export function beginImage(): void {
  "use gate";
  const trees = ["/usr/lib/x86_64-linux-gnu/libicudata.so.74", ...(getenv("DOUGH_READS")?.split(":") ?? [])], some = 0.3 / (trees.length + 1);
  // The library makes its tables for these when they are first asked for.
  check(String(Math.exp(some) + Math.log(some) + Math.sin(some + 1) + Math.atan(some) + Math.asin(some)) !== "");
  if (excused(() => confine(SHOWN.map(name => "/proc/" + name), trees, [], 600, 8e9, getenv("DOUGH_GC_TRIAL") === undefined ? [3] : [3, 4, 5, 6]))) return;
  excused(() => console.error("The system does not confine the program"));
  excused(() => process.exit(1));
}

/** It is still watched. */
export function atLast(todo: Own<() => void>): void {
  lastSteps.push(new Step(() => (todo(), true)));
}

export function beforeImage(todo: Own<() => void>): void {
  preparations.push(new Step(() => (todo(), true)));
}

/** The image is of no use to a process for which it is false. It changes nothing outside. */
export function countOn(what: string, holds: Own<() => boolean>): void {
  if (isForAll && isPreloading && !isAboutVariables(what)) leaveOut("it needs " + what);
  const made = new Step(holds, what);
  questions.push(made);
  if (what !== "") named++;
  if (ahead.now !== null) goesBy(what, () => made.take());
}

function isAboutVariables(what: string): boolean {
  return what === "" || what.startsWith("process.env.");
}

export function leaveOut(why: string): void {
  excused(() => console.error("left out: " + why + " at " + placeAt(vm.depth)));
  contact();
}


const lastQuestions: Step[] = [];

/** When the unknowns have been found */
export function countOnLast(what: string, holds: Own<() => boolean>): void {
  lastQuestions.push(new Step(holds, what));
}

/** Once all that has been counted on holds. */
export function renew(todo: Own<() => void>): void {
  renewals.push(new Step(() => (todo(), true)));
}

/** What to do in the place of a call. Empty: make it. The arguments may be unknown. */
export class StandIn {
  constructor(readonly call: (self: JS, args: Gc<JS[]>) => JS | Empty) {}
}

const standIns = new Map<JS, StandIn>();

export function standInFor(f: JS, call: Own<(self: JS, args: Gc<JS[]>) => JS | Empty>): void {
  standIns.set(f, new StandIn(call));
}

export function askStandIn(f: JS): JS {
  const result = standIns.get(f)!.call(undefined, []);
  return result === EMPTY ? undefined : result;
}

/** Without arguments */
export function askOrCall(f: JS): JS {
  const result = standIns.get(f)?.call(undefined, []) ?? EMPTY;
  return result === EMPTY ? callWith(f, undefined, []) : result;
}

/** A clock. It stands still for now. */
export function varies(f: JS): void {
  let first: JS = undefined;
  standInFor(f, self => unknown((first ??= excused<JS>(() => callWith(f, undefined, []))), Sample.Close, () => callWith(f, undefined, [])));
}

// ── instructions ──

const watched = new Map<Code, Gc<u32[]>>();

export function watch(code: Code, starts: Own<u32[]>): void {
  for (const pc of starts) arm(code, pc);
  watched.set(code, starts);
}

const enum Caller {
  Native,
  /** The result goes into a register, if it is an object. */
  CodeForObject,
  /** In any case. */
  Code,
}

/** By depth */
const callers = new Uint8Array(65537);

function valuesAt(first: int, count: int): JS[] {
  const all: JS[] = [];
  for (let i = 0; i < count; i++) all.push(stack[first + i]);
  return all;
}

function called(f: JS, self: JS, args: Gc<JS[]>): JS | Empty {
  if (f === realm.call) return called(self, args.at(0), args.slice(1));
  const standIn = standIns.get(f);
  const result = standIn !== undefined && (f as NativeFunction).ownRealm() === realm ? trusting(() => standIn.call(self, args)) : EMPTY;
  return result === EMPTY && areAnyUnknown() ? calledPurely(f, self, args) : result;
}

function property(v: JS, key: JS): JS | Empty {
  if (key instanceof JSObject || key instanceof Unknown || v instanceof Unknown) return key === "length" ? lengthLater(v) : EMPTY;
  if (key === "length" && v instanceof JSArray && v.isUnknown) return countLater(v);
  const own = v instanceof GlobalObject ? v.peekOwn(toKey(key)).value : undefined;
  if (own instanceof Deferred && own.find !== null) return unknown(own.sample, Sample.Close, () => own.find!());
  return (v instanceof UnknownNames ? v.laterValue(toKey(key)) : null) ?? hiddenFor(v, toKey(key));
}

function has(code: Code, key: JS, v: JS): JS | Empty {
  const u = v instanceof UnknownNames && typeof key === "string" ? v.laterValue(toKey(key)) : null;
  return u === null ? EMPTY : isDefined(code, u);
}

/** The result of the instruction, if it is not to run. */
function resultOf(code: Code, op: Op, pc: u32, base: u32): JS | Empty {
  const ops = code.ops;
  const b = base + ops[pc + 2], c = base + ops[pc + 3];
  if (op === Op.Call || op === Op.CallMethod || op === Op.CallTwin) {
    if (!(stack[b] instanceof NativeFunction)) return EMPTY;
    if (op === Op.Call) return called(stack[b], undefined, valuesAt(c, ops[pc + 4]));
    return called(stack[b], stack[c], valuesAt(base + ops[pc + 4], ops[pc + 5]));
  }
  if (op === Op.New) return patternLater(stack[b], valuesAt(c, ops[pc + 4]));
  if (op >= Op.Add && op <= Op.Xor) return computedLater((op - Op.Add) as Arith, stack[b], stack[c]);
  if (op >= Op.AddI && op <= Op.MulI) return computedLater((op - Op.AddI) as Arith, stack[b], (ops[pc + 3] << 16) >> 16);
  if (op === Op.OrI || op === Op.AndI) return computedLater(op === Op.OrI ? Arith.Or : Arith.And, stack[b], (ops[pc + 3] << 16) >> 16);
  if (op === Op.ToStr || op === Op.ToText) return computedLater(Arith.Add, "", stack[b]);
  if (op === Op.ToNumber || op === Op.ToNumeric) return computedLater(Arith.Sub, stack[b], 0);
  if (op === Op.Join) return joined(valuesAt(b, ops[pc + 3]));
  if (op === Op.GetProp || op === Op.GetLength) return property(stack[b], keyToValue(code.caches[ops[pc + 3]].key));
  if (op === Op.GetKeyed) return property(stack[b], stack[base + ops[pc + 4]]);
  if (op === Op.In) return has(code, stack[b], stack[c]);
  if (op !== Op.GetElem) return EMPTY;
  const element = unknownElement(stack[b], stack[c]);
  return element === EMPTY ? property(stack[b], stack[c]) : element;
}

function lengthOfInstruction(op: Op): u32 {
  if (op === Op.Call || op === Op.GetKeyed) return 5;
  return op === Op.CallMethod || op === Op.New ? 6 : op === Op.CallTwin ? 8 : op >= Op.ToNumber && op <= Op.ToText ? 3 : 4;
}

function holdsUnknown(place: Fixed<JS>): boolean {
  for (const v of place) if (v instanceof Unknown) return true;
  return false;
}

function goesByType(op: Op): boolean {
  return op === Op.TypeOf || op === Op.JTypeOf || op === Op.JNotTypeOf || (op >= Op.JNullish && op <= Op.JNeNull) || op === Op.RequireCoercible;
}

function variablesSet(code: Code, op: Op, pc: u32, scope: Scope): Fixed<JS> {
  let s = scope;
  for (let hops = op === Op.SetScoped0 ? 0 : code.ops[pc + (op === Op.SetScoped ? 1 : 2)]; hops > 0; hops--) s = s.parent!;
  return s.vars;
}

function onlyHasParameters(f: Closure): boolean {
  const code = f.code, pending = code.pending;
  if (pending !== null) compile(code, pending);
  return !code.needsArguments && !code.notesArguments;
}

function isStored(code: Code, op: Op, pc: u32, base: u32, register: int): boolean {
  const ops = code.ops, o = stack[base + ops[pc + 1]], u = stack[base + register] as Unknown;
  if (register !== ops[pc + 3] || register === ops[pc + 1]) return false;
  if (op === Op.SetProp || op === Op.InitProp) return canHide(o, keyToValue(code.caches[ops[pc + 2]].key), u, op === Op.InitProp);
  if (op === Op.SetElem || op === Op.InitElem) return canHide(o, stack[base + ops[pc + 2]], u, op === Op.InitElem);
  return (op === Op.SetKeyed || op === Op.InitKeyed) && canHide(o, stack[base + ops[pc + 4]], u, op === Op.InitKeyed);
}

function isMethodOf(u: Unknown, key: Key): boolean {
  const o = protoOfPrimitive(u.sample), slot = o?.shape.find(key) ?? -1;
  return slot >= 0 && key !== "length" && (o!.shape.flagsAt(slot) & P.Accessor) === 0;
}

/** It neither looks at the value in that register nor lets native code have it. */
function passesOn(code: Code, op: Op, pc: u32, base: u32, depth: u16, scope: Scope, register: int): boolean {
  if (op === Op.Mov || op === Op.ToKey || op === Op.CheckTDZ || op === Op.Changes) return true;
  if (op === Op.Return) return callers[depth] === Caller.Code;
  if (op === Op.SetScoped0 || op === Op.SetScoped || op === Op.SetScopedWide) {
    const ops = code.ops, index = op === Op.SetScoped0 ? ops[pc + 1] : op === Op.SetScoped ? ops[pc + 2] : ops[pc + 3] + ops[pc + 4] * 65536;
    mayHoldUnknowns(variablesSet(code, op, pc, scope));
    return shownVariables.get(variablesSet(code, op, pc, scope))?.some(each => each === index || each < 0) !== true;
  }
  const isMethod = op === Op.GetProp && isMethodOf(stack[base + register] as Unknown, code.caches[code.ops[pc + 3]].key);
  if (isMethod || goesByType(op) || isStored(code, op, pc, base, register) || scatters(code, op, pc, base, register)) {
    putSample(code, op, pc, base, register, isMethod || goesByType(op));
    return true;
  }
  if (callers[depth + 1] !== Caller.Code || op === Op.GetProp || (op === Op.CallMethod && stack[base + code.ops[pc + 3]] instanceof Unknown)) return false;
  return stack[base + code.ops[pc + 2]] !== realm.call && onlyHasParameters(stack[base + code.ops[pc + 2]] as Closure);
}

function getterFor(v: JS, key: Key): JS {
  for (let o = v instanceof JSObject ? v : null; o !== null && (o.flags & O.Exotic) === 0; o = o.shape.proto) {
    const slot = o.shape.find(key);
    if (slot >= 0) return (o.shape.flagsAt(slot) & P.Accessor) !== 0 ? (o.slot(slot) as Accessor).getter : undefined;
  }
  return undefined;
}

function callerFor(code: Code, op: Op, pc: u32, base: u32): Caller {
  const isPlain = op === Op.Call || op === Op.CallMethod || op === Op.GetProp;
  if (!isPlain && op !== Op.New && op !== Op.SuperCall && op !== Op.CallSpread && op !== Op.NewSpread) return Caller.Native;
  const second = stack[base + code.ops[pc + 2]], isPassedOn = op === Op.CallMethod && second === realm.call;
  const f = op === Op.GetProp ? getterFor(second, code.caches[code.ops[pc + 3]].key) : isPassedOn ? stack[base + code.ops[pc + 3]] : second;
  if (!(f instanceof Closure) || f.code.kind !== Kind.Normal) return Caller.Native;
  return isPlain && f.code.isPlain ? Caller.Code : Caller.CodeForObject;
}

const LOOK_AT_NOTHING: Op[] = [Op.PushScope, Op.PopScope, Op.CopyScope, Op.RestInto, Op.NoteArguments, Op.ReturnUndefined, Op.ThrowError, Op.InitialYield, Op.Awaits, Op.Tail, Op.Loop, Op.Here];

let keptAt = -1;

/** For native code that does not look into the result */
export function callToKeep(f: JS): JS {
  const before = keptAt;
  keptAt = vm.depth + 1;
  try {
    return callWith(f, undefined, []);
  } finally {
    keptAt = before;
  }
}

const bases = new Uint32Array(65537);
const GO_BACK: Op[] = [Op.Return, Op.ReturnUndefined, Op.Yield, Op.YieldResult, Op.Throw];
const HAND_ON: Op[] = [Op.Mov, Op.Return, Op.CheckTDZ, Op.Changes, Op.SetScoped0, Op.SetScoped, Op.SetScopedWide];

function examine(code: Code, op: Op, pc: u32, base: u32, depth: u16, scope: Scope): void {
  callers[depth + 1] = callerFor(code, op, pc, base);
  if (isForShow(depth - 1)) callers[depth] = Caller.Native;
  bases[depth] = base;
  if (!hasForm(op) && !LOOK_AT_NOTHING.includes(op)) refuse("it does what has not been thought of");
  if (op === Op.MappedArguments) showVariable(scope.vars, -1);
  noteLinks(code, op, pc, base);
  const yields = op === Op.Yield || op === Op.YieldResult;
  const isBack = GO_BACK.includes(op) && (callers[depth] === Caller.Native || yields) && depth !== keptAt;
  if (isBack) goesBack(op === Op.ReturnUndefined ? undefined : stack[base + code.ops[pc + (yields ? 2 : 1)]], op === Op.Throw, depth, bases);
  if (op === Op.Tail && (depth > DEEP || base > STACK_LIMIT / 2)) refuse("it goes too deep");
  if (!areAnyUnknown()) return;
  if ((op === Op.CopyScope || op === Op.MappedArguments) && holdsUnknown(scope.vars)) refuse("it needs what is not known");
  if (scattersAny()) noteIndex(code, op, pc, base);
  if (hidesAny()) keepHidden(code, op, pc, base, false);
  const all = [...new Set<int>(registersRead(code, pc))].filter(r => stack[base + r] instanceof Unknown);
  if (all.length > 0 && isTested(code, op, pc, base)) return all.forEach(r => putSample(code, op, pc, base, r, false));
  for (const r of all) if (!passesOn(code, op, pc, base, depth, scope, r) && !pinDown(base + r)) refuse("it needs what is not known");
}

const MOST_STEPS = 1 << 28;
const farEnough = Math.min(MOST_STEPS, Number(getenv("DOUGH_FAR_ENOUGH") ?? MOST_STEPS));
/** What tools/image.ts hears if it does not go on. */
let reported: u32 = 1;
let isInOnePiece = false;
let isPreloading = false;

/** There is no stopping in there. */
export function inOnePiece<T>(run: () => T): T {
  const before = isInOnePiece;
  isInOnePiece = true;
  try {
    return run();
  } finally {
    isInOnePiece = before;
  }
}

export function opsOf(code: Code): Gc<u32[]> {
  const pending = code.pending;
  if (pending !== null) compile(code, pending);
  return watched.get(code)!;
}

/** The modules of the host that it is going to need, unless a script can tell. */
export function preload(number: u32, load: () => void, visible: JS[], pending: () => int): void {
  reportAs(number);
  const survey = new Survey(visible);
  const jobs = countOfJobs() + pending();
  isPreloading = true;
  attempt(() => inOnePiece(load), () => leaveOut("it throws"));
  isPreloading = false;
  if (jobs !== countOfJobs() + pending()) leaveOut("it leaves something to be done");
  if (!survey.isUnchanged()) leaveOut("it changes what can be seen");
}

/** What tools/image.ts hears if that does not work. */
export function reportAs(number: u32): void {
  forbidContact((reported = MOST_STEPS + 1 + number));
}

/** Where to go on. */
export function attend(fn: Closure, pc: u32, base: u32, depth: u16, scope: Scope): u32 {
  "use gate";
  rearm();
  scopes.length = Math.min(scopes.length, depth);
  while (scopes.length <= depth) scopes.push(scope);
  takeSamplesBack();
  if (++imaging.step === farEnough && imaging.last === 0 && !isInOnePiece && getenv("DOUGH_PLAN") !== "") tellOfDoubts(), (imaging.last = imaging.step);
  if (imaging.step === imaging.last && isInOnePiece) imaging.last++;
  if (imaging.step === imaging.last) {
    stop(fn, depth, pc);
    return pc;
  }
  if (ahead.looksAgain) return disarm(fn.code, pc), pc;
  if (imaging.last === 0 && doubtsAtFirst >= 0) tellOfDoubts();
  if (!isInOnePiece) reported = imaging.step;
  if (!isInOnePiece && doubtsAtFirst < 0 && imaging.step > 1) doubtsAtFirst = doubts();
  forbidContact(reported);
  if (imaging.step === farEnough || ((isPreloading || imaging.isHostOnly) && !fn.code.source.isInternal)) contact();
  const code = fn.code, op = opAt(code, pc);
  framePositions[depth] = pc;
  if (ahead.refusal !== "") refuse("");
  if (areAnyDeeds() && !HAND_ON.includes(op) && registersRead(code, pc).some(r => isDeed(stack[base + r]))) refuse("it needs what is not known");
  if (op === Op.Pick && stack[base + code.ops[pc + 1]] instanceof Unknown) return pc + 4;
  const result = resultOf(code, op, pc, base);
  if (result !== EMPTY) {
    if (ahead.now !== null && op >= Op.GetProp && op <= Op.GetKeyed && !(stack[base + code.ops[pc + 2]] instanceof JSArray)) noteUse(code, op, pc, base, scope);
    stack[base + code.ops[pc + 1]] = result;
    return pc + lengthOfInstruction(op);
  }
  examine(code, op, pc, base, depth, scope);
  if (ahead.now !== null) noteUse(code, op, pc, base, scope);
  disarm(code, pc);
  return pc;
}

export function placeAt(depth: u16): string {
  const code = frames[depth]?.code;
  return code === undefined ? "" : code.name + " " + code.source.path + ":" + lineAndColumn(code.source, sourcePosition(code, framePositions[depth]));
}

let doubtsAtFirst: number = -1;

/** How much can turn out otherwise */
function doubts(): number {
  const { tests, deeds, scattered, typed } = atStart;
  return named + lastQuestions.length + tests.length + deeds.length + scattered.length + typed;
}

let doubtsTold: number = 0;
let inUseTold: number = 0;

/** After which step they come, or 0 if there is no new one, and how much has been made by then */
function tellOfDoubts(): void {
  const now = doubts() - doubtsAtFirst + imaging.terminals, inUse = heapInUse();
  if (now <= doubtsTold && inUse - inUseTold < 2 ** 20) return;
  excused(() => console.error("doubt " + (now > doubtsTold ? reported : 0) + " " + inUse));
  [doubtsTold, inUseTold] = [now, inUse];
}

function tellWhere(depth: u16, pc: u32): void {
  console.error("new doubts " + (doubtsAtFirst < 0 ? 0 : doubts() - doubtsAtFirst));
  console.error("after " + imaging.step + " instructions, counting on " + [...new Set(questions.map(q => q.what))].join(", "));
  console.error("terminals " + imaging.terminals);
  framePositions[depth] = pc;
  for (let d: int = depth; d > 0; d--) console.error("at " + placeAt(d & 0xffff));
}

/** By depth */
const scopes: JS[] = [];
/** What the host holds on to */
export const heldByHost: JS[] = [];

/** It is good for all programs. */
export function stopBeforeProgram(): void {
  stop(null, 0, 0);
}

/** What they throw is no business of the program. */
function takeLastSteps(): void {
  const { value, hasLanded, couldNotCall, depth } = flight, callers = [...flight.frames], positions = flight.positions.slice();
  for (const p of lastSteps.splice(0)) p.take();
  flight.value = value;
  flight.hasLanded = hasLanded;
  flight.couldNotCall = couldNotCall;
  flight.depth = depth;
  flight.positions.set(positions);
  for (let i = 0; i < callers.length; i++) flight.frames[i] = callers[i];
}

function getReadyToStop(fn: Closure | null, depth: u16, pc: u32): void {
  "use noinline";
  forgetCallers(depth);
  const around = scopes.slice(0, depth + 1);
  takeLastSteps();
  scopes.length = 0;
  divert(false);
  excused(() => tellWhere(depth, pc));
  rearm();
  imaging.isOn = false;
  const codes = [...watched.keys()];
  for (const [code, starts] of watched) for (const pc of starts) code.ops[pc] = opAt(code, pc);
  const roots = [realm.global, ...heldByHost.splice(0), ...around, ...valuesAt(0, vm.top)];
  if (fn === null) adoptWhenCalled(codes);
  if (fn !== null && codes.some(code => code.isNative)) excused(() => getReady(roots, codes));
  settleUnknowns();
  watched.clear();
  standIns.clear();
  natives.length = 0;
  for (const each of [ignored, patient, pure]) each.clear();
  permitted.clear();
  shownVariables.clear();
  for (const p of preparations.splice(0)) p.take();
  for (const place of [...atStart.holders]) if (!holdsUnknown(place)) atStart.holders.delete(place);
  excused(offerAllCopies);
  if (fn === null) letGoAltogether();
  releaseAll();
  passOverAtFirst();
  bases.fill(0);
  registers.fill(0);
  if (fn === null) framePositions.fill(0), frameBases.fill(0);
}

/** What the stack of the machine points at cannot be moved. */
function stop(fn: Closure | null, depth: u16, pc: u32): void {
  "use noinline";
  getReadyToStop(fn, depth, pc);
  wipeNativeStack();
  const result = preserve((imaging.word | (imaging.terminals << 16)) >>> 0);
  if (result < 0) process.exit(4);
  confineTrial();
  imaging.isByThisUser = result === 1;
  if (!hasSameVariables()) passOver("a variable that the engine goes by");
  if (fn !== null) goOn(true);
}

function passOver(against: string): never {
  if (getenv("DOUGH_TELL_IMAGE") !== undefined) console.error("The image is not used: " + against);
  startAfresh();
}

/** In an image for all programs, that has to wait until the command is known. */
export function goOn(mayStartAfresh: boolean): boolean {
  const against = attempt(goOnHere, () => "a value that cannot be found");
  if (against !== "" && mayStartAfresh) passOver(against);
  if (against === "" && getenv("DOUGH_TELL_IMAGE") !== undefined) console.error("The image is used");
  if (getenv("DOUGH_ON_TRIAL") === "0") process.exit(0);
  return against === "";
}

/** tools/image.ts wants to see what comes of it. */
function confineTrial(): void {
  if (getenv("DOUGH_ON_TRIAL") === undefined) return;
  if (!confine(["/dev/null", "/dev/urandom", ...process.argv.slice(2)], getenv("DOUGH_READS")?.split(":") ?? [], [], 10, 8e9)) process.exit(1);
}

/** What stands in the way. */
function goOnHere(): string {
  for (const q of questions.splice(0)) if (!q.take()) return q.what;
  for (const r of renewals.splice(0)) r.take();
  if (!fillIn([atStart])) return "a value";
  for (const q of lastQuestions.splice(0)) if (!q.take()) return q.what;
  for (let i = 0; i < vm.top; i++) if (stack[i] instanceof Unknown) stack[i] = found(stack[i]);
  return "";
}
