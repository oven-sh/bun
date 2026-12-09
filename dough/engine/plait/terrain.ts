"use dough";
"use on demand";
// What the instructions of a function read and write, and where they lead.
import { atom } from "dough";
import { Code, compile, handlerFor, Inner, Op, opAt, realm } from "../index.ts";
import type { Key } from "../index.ts";

/**
 * By operand. w: is written, W: it and the next are, r: is read, and may be written, p: it and the next are, s: the first of as many as the next says,
 * c: may be written, and so may two more, j: a position, -: something else. A point at the end: it does not go on with what follows.
 */
const forms: string[] = [];
for (let op = 0; op <= Op.Loop; op++) forms.push("");

function say(form: string, ops: Op[]): void {
  for (const op of ops) forms[op] = form;
}

function sayOfRange(form: string, first: Op, last: Op): void {
  for (let op: int = first; op <= last; op++) forms[op] = form;
}

sayOfRange("w", Op.LoadUndefined, Op.LoadTDZ);
sayOfRange("w", Op.This, Op.NewTarget);
sayOfRange("wrr", Op.Add, Op.Xor);
sayOfRange("wr-", Op.AddI, Op.OrI);
sayOfRange("wr", Op.Neg, Op.TypeOf);
sayOfRange("wrr", Op.Lt, Op.In);
sayOfRange("rj-", Op.JTrue, Op.JNeNull);
sayOfRange("rrj-", Op.JLt, Op.JStrictNe);
sayOfRange("r-j-", Op.JLtI, Op.JNotTypeOf);
say("w", [Op.SaveScope, Op.Arguments, Op.MappedArguments, Op.NewDisposer, Op.ImportMeta]);
say("w-", [Op.LoadK, Op.LoadI, Op.GetScoped0, Op.GetScoped1, Op.HasGlobal, Op.GetImport, Op.Resolve, Op.DeleteName, Op.NewRegExp, Op.Template, Op.Rest]);
say("w--", [Op.LoadKWide, Op.GetScoped, Op.GetGlobal, Op.HolderOfAdded, Op.NewObject, Op.CopyArray, Op.NewClosure]);
say("w---", [Op.GetScopedWide, Op.NewPrivateName]);
say("c---", [Op.GetAdded]);
say("r", [Op.RestoreScope, Op.DerefImport, Op.Inc, Op.Dec, Op.ArrayHole, Op.RestArray, Op.ArgumentsObject, Op.BindThis, Op.RequireCoercible, Op.RequireObject]);
say("r", [Op.IterExpose]);
say("r-", [Op.CheckTDZ, Op.IterSetDone]);
say("r--", [Op.Pick]);
say("r---", [Op.SetScopedWide]);
say("-", [Op.PushScope]);
say("-r", [Op.SetScoped0, Op.PushWith, Op.InitGlobalLexical]);
say("-r-", [Op.SetGlobal, Op.SetVar]);
say("--r", [Op.SetScoped, Op.Changes]);
say("---", [Op.Debugger]);
say("----", [Op.Tail]);
say("wr", [Op.Mov, Op.ThisOfResolved, Op.SuperHome, Op.SuperBase, Op.RestLength, Op.ArgumentCount, Op.ForIn, Op.GetIter, Op.GetAsyncIter, Op.IterDone, Op.Delegates, Op.DisposeMethod]);
say("wr-", [Op.StrictEqI, Op.StrictNeI, Op.GetProp, Op.GetLength, Op.IterRest, Op.GetMethod]);
say("wr--", [Op.GetResolved]);
say("wr-r", [Op.PrivateIn, Op.GetKeyed, Op.GetPrivate, Op.GetSuperProp]);
say("wrr", [Op.GetElem, Op.RestAt, Op.ArgumentAt, Op.DerivedResult]);
say("wrr-", [Op.Delete, Op.ImportCall]);
say("wrrr", [Op.GetSuper, Op.NewSpread]);
say("wrrr-", [Op.CallSpread, Op.CallEval]);
say("wrrrr", [Op.SliceArguments, Op.CallForward, Op.ForwardRest]);
say("wrrp-", [Op.CallApply]);
say("wrs-", [Op.Call]);
say("wrs--", [Op.New]);
say("wrrs-", [Op.CallMethod]);
say("wrrs---", [Op.CallTwin]);
say("wrrs-r", [Op.SuperCall]);
say("ws-", [Op.Join]);
say("ws--", [Op.NewArray]);
say("w-s-", [Op.Decorate]);
say("w-rrr", [Op.Inner]);
say("W", [Op.Async]);
say("Wr", [Op.PatternIter, Op.IterParts]);
say("Ws-", [Op.LiteralIter]);
say("rr", [Op.ArrayPush, Op.SetProtoOf, Op.SetHome, Op.SetFields, Op.InitFields, Op.Suppress]);
say("rr-", [Op.ArraySpread, Op.SetName, Op.AddDisposable]);
say("rrr", [Op.InitElem]);
say("rrr-", [Op.SetElem, Op.DefineMethod]);
say("rrrr--", [Op.SetSuper]);
say("rrs-", [Op.CopyProps]);
say("rs-", [Op.LiteralArray]);
say("rp", [Op.Awaits]);
say("rp-", [Op.IterStep]);
say("r-r", [Op.InitProp]);
say("r-r-", [Op.SetResolved, Op.SetProp, Op.DefineProp]);
say("r-rr", [Op.InitKeyed, Op.SetPrivate]);
say("r-rr-", [Op.SetKeyed, Op.AddPrivate]);
say("p", [Op.IterClose, Op.IterCloseQuietly]);
say("prr-", [Op.NewClass]);
say("c-", [Op.RestInto]);
say("Wr", [Op.Yield, Op.Await, Op.YieldResult]);
say("Wrp", [Op.Wait]);
say("crj-", [Op.ForInNext, Op.NextDisposable]);
say("crj-j-", [Op.IterNext]);
say("cr-j-", [Op.IterNextPair]);
say("crrj-j-", [Op.StepInner]);
say("rrj-", [Op.JInstanceOf, Op.JNotInstanceOf]);
say("r--j-", [Op.JAnd, Op.JNotAnd]);
say("-rj-", [Op.JNotRest]);
say("-j-", [Op.JNotCount]);
say("j-.", [Op.Jump]);
say("r--j-.", [Op.Switch]);
say("r.", [Op.Return, Op.Throw]);
say("rr.", [Op.Fulfil, Op.Fail]);
say("--.", [Op.ThrowError]);
say(".", [Op.ReturnUndefined]);

const W = 119, PAIR = 87, R = 114, P = 112, S = 115, C = 99;
const sizes = new Uint8Array(256);
const ends = new Uint8Array(256);
const firsts = new Uint8Array(256);
/** Eight for each, and where the first and the second position is, or 0 */
const letters = new Uint8Array(256 * 8);
const jumps = new Uint8Array(256 * 2);
/** A bit for each operand that is read, unless one stands for `SEVERAL` */
const singles = new Uint8Array(256);
const SEVERAL = 255;
/** It does not just go on with what follows. */
const turnsOff = new Uint8Array(256);
for (const [op, form] of forms.entries()) {
  for (let k = 0; k < form.length && k < 8; k++) letters[op * 8 + k] = form.charCodeAt(k);
  jumps[op * 2] = 1 + form.indexOf("j");
  jumps[op * 2 + 1] = 1 + form.indexOf("j", jumps[op * 2]);
  ends[op] = Number(form.endsWith("."));
  sizes[op] = 1 + form.length - ends[op];
  firsts[op] = form === "" ? 0 : form.charCodeAt(0);
  for (let k = 0; k < form.length; k++) singles[op] |= letters[op * 8 + k] === R ? 1 << k : letters[op * 8 + k] === P || letters[op * 8 + k] === S ? SEVERAL : 0;
  turnsOff[op] = Number(ends[op] + jumps[op * 2] !== 0 || op === Op.GetAdded);
}

/** Which of the registers from `first` on the instructions from `from` on may have to do with */
export function noteMentioned(ops: u16[], from: int, first: int, seen: Uint8Array): void {
  for (let pc = from; pc < ops.length; pc += ops[pc] === Op.Switch ? 6 + 2 * ops[pc + 3] : sizes[ops[pc] & 255]) {
    const form = forms[ops[pc]];
    for (let k = 1; k < sizes[ops[pc] & 255]; k++) {
      const how = form.charCodeAt(k - 1), at = ops[pc + k] - first;
      const count = how === C ? 3 : how === PAIR || how === P ? 2 : how === W || how === R || how === S ? 1 : 0;
      if (at + count > 0) seen.fill(1, Math.max(at, 0), at + count);
    }
  }
}

/** There is nothing to note about them at first sight. */
const isUsual = new Uint8Array(256);
for (const op of [Op.Mov, Op.LoadK, Op.LoadI, Op.LoadUndefined, Op.GetProp, Op.SetProp, Op.InitProp, Op.GetElem]) isUsual[op] = 1;
for (const op of [Op.GetLength, Op.GetScoped0, Op.GetScoped1, Op.GetScoped, Op.CheckTDZ, Op.Return, Op.Loop]) isUsual[op] = 1;

export const wide = (ops: Fixed<u16>, at: int): u32 => ops[at] + ops[at + 1] * 65536;

export const sizeOf = (op: Op, ops: Fixed<u16>, pc: int): int => (op === Op.Switch ? 6 + 2 * ops[pc + 3] : sizes[op & 255]);
export const sizeAt = (code: Code, pc: int): int => sizeOf(opAt(code, pc), code.ops, pc);

/** It begins at `from`, or at `test` if that is not the same, and `to` follows it. */
export const isOfRest = (op: Op): boolean => (op >= Op.RestArray && op <= Op.JNotRest && op !== Op.RestInto) || op === Op.ForwardRest;

/** The operand that has what is made when it is needed */
export const placeOfLate = (op: Op): int => (op >= Op.SliceArguments ? 5 : op === Op.ArgumentAt ? 3 : op === Op.RestArray || op === Op.ArgumentsObject ? 1 : 2);

/** The code sees to it that `arguments` and the parameters agree, and counts on when it is made. */
const TIED = -2;

export class Round {
  test: i32;
  isTurned = false;
  changesScope = false;
  calls = false;
  /** What does not have the name of a method that is built in. */
  callsScripts = false;
  /** Where it stores, or gets a method that does. */
  readonly stores: Gc<i32[]> = [];
  /** The registers of iterators that go on in it. */
  readonly steps = new Set<int>();
  /** The registers that are compared in it, and those that have last got a property */
  readonly tested: Gc<int[]> = [];
  readonly fetched: Gc<int[]> = [];
  isSurveyed = false;
  /** The registers that are written in it. */
  writes: Gc<Uint32Array> = new Uint32Array(0);
  constructor(
    readonly from: i32,
    public to: i32,
  ) {
    this.test = from;
  }
}

function soundsBuiltIn(name: Key): boolean {
  return realm.stringProto.shape.find(name) >= 0 || realm.arrayProto.shape.find(name) >= 0 || realm.mapShape.proto!.shape.find(name) >= 0 || OF_MATH.has(name);
}
const OF_MATH = new Set<Key>(["abs", "ceil", "clz32", "cos", "exp", "floor", "imul", "log", "max", "min", "pow", "round", "sin", "sqrt", "trunc"].map(it => atom(it)));

const SHORT_TEST = 40;
/** What follows the last instruction. */
const PADDING = 8;

export function startsOf(code: Code): u32[] {
  const all: u32[] = [];
  for (let pc = 0; pc + PADDING <= code.ops.length; pc += sizeAt(code, pc)) all.push(pc >>> 0);
  return all;
}

/** Of the loop that goes round there, roughly. */
export function sizeOfLoop(code: Code, test: int): int {
  "use gate";
  for (let pc = test; pc + PADDING <= code.ops.length; pc += sizeAt(code, pc)) {
    const k = jumps[opAt(code, pc) * 2];
    if (k > 0 && wide(code.ops, pc + k) <= test) return pc - wide(code.ops, pc + k);
  }
  return 0;
}

export function isInLoop(code: Code, at: int): boolean {
  for (let pc = 0; pc + PADDING <= code.ops.length; pc += sizeAt(code, pc)) {
    const k = pc < at ? 0 : jumps[opAt(code, pc) * 2];
    if (k > 0 && wide(code.ops, pc + k) <= at) return true;
  }
  return false;
}

/** By the place to which they lead, the first first: the instructions, each followed by the place of its target. */
export function jumpsBackAround(code: Code, at: int): Map<int, Gc<int[]>> {
  const all = new Map<int, Gc<int[]>>();
  for (let pc = 0; pc + PADDING <= code.ops.length; pc += sizeAt(code, pc)) {
    const k = forms[opAt(code, pc)].indexOf("j"), to = k < 0 ? at + 1 : wide(code.ops, pc + 1 + k);
    if (to <= at && to <= pc) all.set(to, [...(all.get(to) ?? []), pc, pc + 1 + k]);
  }
  return new Map<int, Gc<int[]>>([...all].filter(([, jumps]) => jumps[jumps.length - 2] >= at).sort((a, b) => a[0] - b[0]));
}

/** Where there is `Op.Loop`, and no jump comes back, nor to what lies ahead of it as its body */
export function waysBack(code: Code): Set<int> {
  const all = new Set<int>(), jumps = new Set<int>();
  for (let pc = 0; pc + PADDING <= code.ops.length; pc += sizeAt(code, pc)) {
    const form = forms[opAt(code, pc)];
    if (opAt(code, pc) === Op.Loop) all.add(pc);
    if (opAt(code, pc) === Op.Jump) jumps.add(pc);
    for (let k = form.indexOf("j"); k >= 0; k = form.indexOf("j", k + 1)) {
      const to = wide(code.ops, pc + 1 + k);
      all.delete(to);
      if (to <= pc && jumps.has(to - 3)) all.delete(wide(code.ops, to - 2));
    }
  }
  return all;
}

/** The properties that it seems to give to `this` */
export function noteStoresToThis(code: Code, names: Set<Key>): void {
  if (code.pending !== null) compile(code, code.pending);
  const selves = new Set<int>();
  let bound = -1;
  for (let pc = 0; pc + PADDING <= code.ops.length; pc += sizeAt(code, pc)) {
    const [op, first] = [opAt(code, pc), code.ops[pc + 1]];
    if (op === Op.This || op === Op.StrictThis || op === Op.BindThis || (op === Op.Mov && selves.has(code.ops[pc + 2]))) selves.add(first);
    else if (forms[op].startsWith("w") && first !== bound) selves.delete(first);
    else if (selves.has(first) && (op === Op.SetProp || op === Op.InitProp || op === Op.AddPrivate)) names.add(code.caches[code.ops[pc + 2]].key);
    if (op === Op.BindThis) bound = first;
  }
}

/** How much of it a call runs, if each test comes out either way and loops go round once. */
export function usualWay(code: Code): int {
  "use gate";
  const starts: int[] = [], rest = new Float32Array(code.ops.length + 1);
  for (let pc = 0; pc + PADDING <= code.ops.length; pc += sizeAt(code, pc)) starts.push(pc);
  for (const pc of starts.reverse()) {
    const [op, size] = [opAt(code, pc), sizeAt(code, pc)];
    let [sum, ways] = ends[op] === 0 ? [rest[pc + size], 1] : [0, 0];
    for (let at = op * 2; at < op * 2 + 2 && jumps[at] !== 0; at++) {
      const to = wide(code.ops, pc + jumps[at]);
      if (to > pc) [sum, ways] = [sum + rest[to], ways + 1];
    }
    for (let i = 0; op === Op.Switch && i < code.ops[pc + 3]; i++) [sum, ways] = [sum + rest[wide(code.ops, pc + 6 + 2 * i)], ways + 1];
    rest[pc] = size + sum / Math.max(ways, 1);
  }
  return Math.trunc(rest[0]);
}

export const enum Wanted {
  UpperBits,
  SignOfZero,
  /** For more than a key */
  More,
  /** To count or to index with. It is only a hint. */
  Integer,
  /** To find an element with */
  Place,
  Anything,
}

export const cuts = (op: int): boolean => (op >= Op.Shl && op <= Op.Xor) || (op >= Op.ShlI && op <= Op.OrI) || op === Op.BitNot || op === Op.JAnd || op === Op.JNotAnd;
const compares = (op: int): boolean => (op >= Op.Lt && op <= Op.StrictNe) || (op >= Op.JTrue && op <= Op.JStrictNe) || op === Op.Inc || op === Op.Dec;
const counts = (op: int): boolean => cuts(op) || op === Op.Inc || op === Op.Dec || op === Op.AddI || op === Op.SubI || op === Op.Mod || op === Op.Switch;
const ignores = (op: int, what: Wanted): boolean => cuts(op) || (what === Wanted.SignOfZero && compares(op));

/** It is wanted of the operands if it is of the result. */
function passesOn(op: int, what: Wanted): boolean {
  return op === Op.Mov || (what !== Wanted.UpperBits && ((op >= Op.Add && op <= Op.Mul) || (op >= Op.AddI && op <= Op.MulI) || op === Op.ToKey));
}

/** Of which operands it is wanted */
const enum Passing {
  None,
  All,
  Second,
  Third,
  FirstAndThird,
  /** Of all, if it is of the result, or that is a parameter, or it is of one of the two */
  IfResult,
  IfKept,
  IfEither,
}

function passing(op: int, what: Wanted): Passing {
  if (what === Wanted.Anything) return Passing.All;
  if (what !== Wanted.UpperBits && what < Wanted.Integer && (op === Op.GetElem || op === Op.SetElem)) return op === Op.GetElem ? Passing.Second : Passing.FirstAndThird;
  if (what === Wanted.More) return op === Op.Mov || op === Op.ToKey ? Passing.IfKept : Passing.All;
  if (what < Wanted.Integer) return passesOn(op, what) ? Passing.IfKept : ignores(op, what) ? Passing.None : Passing.All;
  if (op === Op.GetElem) return Passing.Third;
  if (what === Wanted.Place) return (op >= Op.Add && op <= Op.OrI) || op === Op.Mov || op === Op.ToKey ? Passing.IfResult : Passing.None;
  if (counts(op)) return Passing.All;
  if (op >= Op.JLt && op <= Op.JStrictNe) return Passing.IfEither;
  return passesOn(op, what) || op === Op.Call || op === Op.CallMethod ? Passing.IfResult : op === Op.SetElem ? Passing.Second : Passing.None;
}

const passings = new Uint8Array(8 * 256);
for (const what of [Wanted.UpperBits, Wanted.SignOfZero, Wanted.More, Wanted.Integer, Wanted.Place, Wanted.Anything]) {
  for (let op = 0; op <= Op.Loop; op++) passings[what * 256 + op] = passing(op, what);
}

const SHORT_WAY = 120;
const ROUNDINGS = new Set<Key>(["floor", "round", "ceil", "trunc"].map(it => atom(it)));

export const CHANGE_LISTS = ["push", "pop", "shift", "unshift", "splice", "fill", "sort", "reverse", "copyWithin"];
const READ_LISTS = [Op.GetElem, Op.GetLength, Op.GetIter];

export class Terrain {
  readonly words: int;
  readonly starts: Gc<i32[]> = [];
  /** By position: whether something jumps there, or a jump comes before it. */
  readonly isLabel: Gc<Uint8Array>;
  readonly rounds: Gc<Round[]> = [];

  depthAt(pc: int): int {
    let depth = 0;
    for (const it of this.rounds) if (it.from <= pc && pc < it.to) depth++;
    return depth;
  }

  /** Of the loops that begin later and call scripts */
  deepestAfter(pc: int): int {
    let most = 0;
    for (const it of this.rounds) if (it.from > pc && it.callsScripts) most = Math.max(most, this.depthAt(it.from));
    return most;
  }
  /** By where they go round to */
  readonly heads = new Map<int, Round>();
  readonly sums: Gc<i32[]> = [];
  /** Where `yield*` jumps back to. It stops before it gets there again. */
  readonly restarts = new Set<int>();
  /** The registers that get them. */
  readonly iterators: Gc<int[]> = [];
  /** So many of these are for how far it has got, the others for the state of a generator. */
  private steppers = 0;
  /** By register: where that begins among the values of a frame, and above that how much room it has. */
  private readonly rooms = new Map<int, int>();
  /** Where a generator stops */
  readonly halts: Gc<int[]> = [];
  /** The handlers to which plaits jump, and those to which they cannot */
  readonly landings = new Set<int>();
  readonly barred = new Set<int>();
  delegates = false;
  /** It has not done to run it in the loop that asks for its values. */
  isNotDriven = false;
  /** Where one of these is closed. It has no number of steps behind it, as that of a pattern has. */
  readonly closings = new Set<int>();
  /** Where arguments are spread out. */
  readonly forCalls = new Set<int>();
  /** The register for the arguments, or the rest of them, which are made when they are needed */
  putOff = -1;
  /** The same, for each by itself */
  lateRest = -1;
  lateArguments = -1;
  isRegular = true;
  hasCuts = false;
  asksForTarget = false;
  asksForThis = false;
  callsNothing = true;
  /** How often it may stop. */
  stops = 0;
  /** The least register at which arguments begin, and so the frame of what is called. */
  firstGiven = 0xffff;
  private readonly number: Gc<Int32Array>;
  /** By instruction: what is read from there on. */
  private readonly live: Gc<Uint32Array>;

  constructor(readonly code: Code) {
    const size = code.ops.length;
    this.words = (code.registers + 32) >> 5;
    this.isLabel = new Uint8Array(size + 1);
    this.number = new Int32Array(size + 1);
    this.number.fill(-1);
    for (let pc = 0; pc + PADDING <= size; pc += sizeAt(code, pc)) this.number[pc] = this.starts.push(pc) - 1;
    this.live = new Uint32Array((this.starts.length + 1) * this.words);
    const latest = new Map<int, Round>(), ofLoops = new Set<int>(), spreads = new Map<int, Gc<int[]>>();
    const names = new Map<int, Key>();
    for (const pc of this.starts) {
      const op = opAt(code, pc);
      if (isUsual[op] !== 0) continue;
      if (op >= Op.Add && op <= Op.Mul) this.sums.push(pc);
      if (op === Op.GetIter) ofLoops.add(code.ops[pc + 1]);
      else if (op === Op.PatternIter || op === Op.LiteralIter || op === Op.LiteralArray) ofLoops.delete(code.ops[pc + 1]);
      else if ((op === Op.IterClose || op === Op.IterCloseQuietly) && ofLoops.has(code.ops[pc + 1])) this.closings.add(pc);
      if (op === Op.NewArray) spreads.set(code.ops[pc + 1], []);
      else if (op === Op.ArraySpread) spreads.get(code.ops[pc + 1])?.push(pc);
      else if (op === Op.CallSpread || op === Op.NewSpread) spreads.get(code.ops[pc + 4])?.forEach(at => void this.forCalls.add(at));
      if ((op === Op.RestArray || op === Op.ArgumentsObject) && code.ops[pc + 1] < code.locals) this.putOff = code.ops[pc + 1];
      else if (op === Op.ForwardRest || op === Op.CallForward) this.putOff = code.ops[pc + 5];
      if (isOfRest(op)) this.lateRest = code.ops[pc + placeOfLate(op)];
      else if (op === Op.ArgumentCount && code.ops[pc + 1] === code.ops[pc + 2]) this.lateArguments = TIED;
      else if (this.lateArguments !== TIED && op >= Op.ArgumentsObject && op <= Op.CallForward) {
        this.lateArguments = code.ops[pc + placeOfLate(op)];
      }
      this.hasCuts ||= cuts(op);
      this.asksForTarget ||= op === Op.NewTarget;
      this.asksForThis ||= op === Op.This || op === Op.StrictThis;
      this.callsNothing &&= op !== Op.Call && op !== Op.CallMethod && op !== Op.New && op !== Op.CallTwin && op !== Op.CallForward;
      if (op === Op.Wait || op === Op.Await) this.stops++;
      if (op === Op.Call || op === Op.New) this.firstGiven = Math.min(this.firstGiven, code.ops[pc + 3]);
      if (op === Op.CallMethod) this.firstGiven = Math.min(this.firstGiven, code.ops[pc + 4]);
      if (op === Op.GetProp) names.set(code.ops[pc + 1], code.caches[code.ops[pc + 3]].key);
      if (op === Op.CallMethod && ROUNDINGS.has(names.get(code.ops[pc + 2]) ?? "")) this.makeWhole.add(pc);
      if (beginsSteps(code, pc) && !this.iterators.includes(code.ops[pc + 1])) this.iterators.push(code.ops[pc + 1]);
      if (op === Op.InitialYield || op === Op.Yield) this.halts.push(pc);
      // The scope that is kept has to be of one kind.
      this.isNotDriven ||= this.halts.length > 0 && (op === Op.PushScope || op === Op.PushWith || op === Op.PopScope);
      this.delegates ||= op === Op.YieldResult || op === Op.StepInner || op === Op.Delegates || op === Op.IterExpose;
      this.eachJump(pc, to => {
        this.isRegular &&= this.number[to] >= 0;
        this.isLabel[to] = this.isLabel[pc + sizeAt(code, pc)] = 1;
        if (to > pc) return;
        if (!latest.has(to)) latest.set(to, new Round(to, 0));
        latest.get(to)!.to = pc + sizeAt(code, pc);
      });
    }
    this.steppers = this.iterators.length;
    if (this.firstGiven === 0xffff || this.firstGiven === 0) this.firstGiven = 1;
    if (!this.isRegular) return;
    for (const round of latest.values()) {
      if (code.isResumable && opAt(code, round.from) !== Op.Loop && !this.leadsInto(round.from - 3, round)) this.restarts.add(round.from);
      else this.rounds.push(round);
    }
    this.rounds.sort((a, b) => a.from - b.from);
    for (const inner of this.rounds.toReversed()) for (const it of this.rounds) if (it.from < inner.from && inner.from < it.to) it.to = Math.max(it.to, inner.to);
    for (const round of this.rounds) this.survey(round);
    for (const round of this.rounds.toReversed()) this.heads.set(round.isTurned ? round.from : round.test, round);
    this.find(this.live, Wanted.Anything);
  }

  private survey(round: Round): void {
    const { code, starts } = this;
    const before = round.from - 3;
    if (opAt(code, round.from) !== Op.Loop || (before >= 0 && this.leadsInto(before, round) && wide(code.ops, before + 1) !== round.from)) {
      this.isRegular &&= before >= 0 && this.leadsInto(before, round);
      if (!this.isRegular) return;
      round.test = wide(code.ops, before + 1);
      this.isRegular &&= !this.rounds.some(it => it.from >= round.test && it.from < round.to);
      round.isTurned = round.to - round.test <= SHORT_TEST;
    }
    round.writes = new Uint32Array(this.words);
    const note = (r: int): void => void (r < code.registers && (round.writes[r >> 5] |= 1 << (r & 31)));
    const leadsBack = this.whatLeadsBack(round);
    for (let h = 2; h < code.handlers.length; h += 4) if (code.handlers[h] > round.from && code.handlers[h] < round.to) note(code.handlers[h + 1] & 0xffff);
    const isBuiltIn = new Set<int>();
    for (let i = this.number[round.from]; i < starts.length && starts[i] < round.to; i++) {
      const [pc, op] = [starts[i], opAt(code, starts[i])];
      if (leadsBack[pc - round.from] === 0) continue;
      const first = firsts[op];
      if (op === Op.IterNext || op === Op.IterNextPair || op === Op.ForInNext) round.steps.add(code.ops[pc + 2]);
      if (beginsSteps(code, pc)) round.steps.add(code.ops[pc + 1]);
      if (op === Op.Inner && code.ops[pc + 2] === Inner.GoesOn) round.steps.add(code.ops[pc + 3]);
      round.calls ||= op === Op.Call || op === Op.CallMethod || op === Op.New || op === Op.CallTwin || op === Op.IterNext || op === Op.ForInNext;
      round.callsScripts ||= op === Op.Call || op === Op.New || op === Op.CallTwin || (op === Op.CallMethod && !isBuiltIn.has(code.ops[pc + 2]));
      const name = op === Op.GetProp ? code.caches[code.ops[pc + 3]].key : "";
      if (name !== "" && soundsBuiltIn(name)) isBuiltIn.add(code.ops[pc + 1]);
      if (op === Op.SetProp || op === Op.SetElem || op === Op.SetScoped0 || op === Op.SetScoped || name === "push" || name === "pop" || name === "set" || name === "add" || name === "delete") round.stores.push(pc);
      round.changesScope ||= op === Op.CopyScope || op === Op.RestoreScope;
      const count = op === Op.RestInto ? code.ops[pc + 2] : op === Op.IterNext || op === Op.ForInNext ? 1 : first === C ? 3 : first === PAIR || first === P ? 2 : first === W || op === Op.Inc || op === Op.Dec ? 1 : 0;
      for (let k = 0; k < count; k++) note(code.ops[pc + 1] + k);
      if (!changesOperands(op)) continue;
      this.eachRead(pc, note);
    }
  }

  eachResultIn(round: Round, visit: (pc: int, op: Op, register: int) => void): void {
    const { code, starts } = this;
    for (let i = this.number[round.from]; i < starts.length && starts[i] < round.to; i++) {
      const [op, r] = [opAt(code, starts[i]), code.ops[starts[i] + 1]];
      if ((firsts[op] === W || op === Op.Inc || op === Op.Dec) && r < code.registers) visit(starts[i], op, r);
    }
  }

  usesIn(round: Round): Round {
    if (round.isSurveyed) return round;
    round.isSurveyed = true;
    this.eachTestedIn(round, r => void (round.tested.includes(r) || round.tested.push(r)));
    this.eachFetchedIn(round, r => void round.fetched.push(r));
    return round;
  }

  private eachTestedIn(round: Round, visit: (register: int) => void): void {
    const { code, starts } = this;
    for (let i = this.number[round.from]; i < starts.length && starts[i] < round.to; i++) {
      const op = opAt(code, starts[i]);
      if (op >= Op.JLt && op <= Op.JStrictNeI) this.eachRead(starts[i], r => void (r < code.registers && visit(r)));
    }
  }

  /** What has last got a property, and has not been looked at since. */
  private eachFetchedIn(round: Round, visit: (register: int) => void): void {
    const { code, starts } = this, all = new Set<int>();
    for (let i = this.number[round.from]; i < starts.length && starts[i] < round.to; i++) {
      const [op, first] = [opAt(code, starts[i]), code.ops[starts[i] + 1]];
      const isPassed = op === Op.Mov && all.has(code.ops[starts[i] + 2]);
      if (op === Op.SetProp || op === Op.SetElem) all.delete(first);
      else if (op !== Op.Mov && (op < Op.JTrue || op > Op.JNeNull)) this.eachRead(starts[i], r => void all.delete(r));
      if (op === Op.GetProp || isPassed) all.add(first);
      else if (firsts[op] === W) all.delete(first);
    }
    for (const r of all) if (r < code.registers) visit(r);
  }

  /** By position in the loop. */
  private whatLeadsBack(round: Round): Uint8Array {
    const { from, to } = round;
    const all = new Uint8Array(to - from + 1);
    for (let isNews = true; isNews; ) {
      isNews = false;
      for (let i = this.number[from] + this.countIn(round) - 1; i >= this.number[from]; i--) {
        const pc = this.starts[i];
        if (all[pc - from] !== 0) continue;
        let leads = this.goesOn(pc) && all[pc + sizeAt(this.code, pc) - from] !== 0;
        this.eachJump(pc, it => void (leads ||= it === from || (it > from && it < to && all[it - from] !== 0)));
        const handler = leads || this.code.handlers.length === 0 ? -1 : handlerFor(this.code, pc >>> 0);
        leads ||= handler >= 0 && this.code.handlers[handler + 2] < to && all[this.code.handlers[handler + 2] - from] !== 0;
        if (leads) all[pc - from] = 1;
        isNews ||= leads;
      }
    }
    return all;
  }

  private countIn(round: Round): int {
    let i = this.number[round.from];
    while (i < this.starts.length && this.starts[i] < round.to) i++;
    return i - this.number[round.from];
  }

  private leadsInto(pc: int, round: Round): boolean {
    if (pc < 0 || this.number[pc] < 0 || opAt(this.code, pc) !== Op.Jump) return false;
    const to = wide(this.code.ops, pc + 1);
    return to >= round.from && to < round.to && opAt(this.code, to) === Op.Loop;
  }

  eachJump(pc: int, visit: (to: int) => void): void {
    const [ops, op] = [this.code.ops, opAt(this.code, pc)];
    for (let at = op * 2; at < op * 2 + 2 && jumps[at] !== 0; at++) visit(wide(ops, pc + jumps[at]));
    if (op === Op.Switch) for (let i = 0; i < ops[pc + 3]; i++) visit(wide(ops, pc + 6 + 2 * i));
    if (op === Op.GetAdded) visit(pc + ops[pc + 4]);
  }

  /** Those that are registers which it reads. */
  eachOperand(pc: int, visit: (which: int) => void): void {
    const op = opAt(this.code, pc);
    for (let k = 1; k < sizes[op]; k++) if (letters[op * 8 + k - 1] === R || letters[op * 8 + k - 1] === P) visit(k);
  }

  private eachRead(pc: int, visit: (register: int) => void): void {
    const ops = this.code.ops;
    const op = opAt(this.code, pc);
    for (let k = 0; k + 1 < sizes[op]; k++) {
      const [how, r] = [letters[op * 8 + k], ops[pc + 1 + k]];
      for (let i = how === R ? 1 : how === P ? (this.closings.has(pc) ? 1 : 2) : how === S ? ops[pc + 2 + k] : 0; i-- > 0; ) visit(r + i);
    }
  }

  private add(live: Uint32Array, now: Uint32Array, pc: int): void {
    for (let k = 0, at = this.number[pc] * this.words; k < now.length; k++) now[k] |= live[at + k];
  }

  /** What is read on the ways that lead on from an instruction. `isHeld`: `now` has it for the next. */
  private gather(live: Uint32Array, now: Uint32Array, i: int, isHeld: boolean): void {
    "use noinline";
    const { code, starts } = this, pc = starts[i], op = opAt(code, pc), to = code.ops[pc + 1];
    const drop = (r: int): void => void (r < code.registers && (now[r >> 5] &= ~(1 << (r & 31))));
    const got = op === Op.IterNext ? wide(code.ops, pc + 5) : op === Op.ForInNext || op === Op.IterNextPair ? starts[i + 1] : -1;
    const stays = isHeld && got < 0 && ends[op] === 0;
    if (!stays) now.fill(0);
    if (got >= 0) this.add(live, now, got), drop(to);
    if (op === Op.IterNextPair) drop(to + 1);
    if (!stays && ends[op] === 0 && i + 1 < starts.length && starts[i + 1] !== got) this.add(live, now, starts[i + 1]);
    this.eachJump(pc, it => void (it !== got && this.add(live, now, it)));
  }

  /** `around`: the handlers that end behind it */
  private addCaught(live: Uint32Array, now: Uint32Array, pc: int, around: int[]): void {
    "use noinline";
    const { handlers, registers } = this.code;
    for (const h of around) {
      if (pc < handlers[h]) continue;
      const thrown = handlers[h + 3] & 0xffff, isWanted = thrown >= registers || ((now[thrown >> 5] >>> (thrown & 31)) & 1) !== 0;
      this.add(live, now, handlers[h + 2]);
      if (!isWanted) now[thrown >> 5] &= ~(1 << (thrown & 31));
    }
  }

  /** Calls of `floor` and its like */
  private readonly makeWhole = new Set<int>();

  private find(live: Uint32Array, what: Wanted): void {
    const { code, starts, words } = this, { ops, registers, handlers } = code;
    const now = new Uint32Array(words);
    const has = (r: int): boolean => r < registers && ((now[r >> 5] >>> (r & 31)) & 1) !== 0;
    const drop = (r: int): void => void (r < registers && (now[r >> 5] &= ~(1 << (r & 31))));
    const read = (r: int): void => void (r < registers && (now[r >> 5] |= 1 << (r & 31)));
    const byEnd: int[] = [], around: int[] = [];
    for (let h = 0; h + 3 < handlers.length; h += 4) byEnd.push(h);
    byEnd.sort((a, b) => handlers[b + 1] - handlers[a + 1] || handlers[a] - handlers[b]);
    for (let isNews = true, looksAtAll = true; isNews; looksAtAll = handlers.length > 0) {
      let hasChanged = (isNews = false), held = -1, entered = (around.length = 0);
      for (let i = starts.length - 1; i >= 0; i--) {
        if (!looksAtAll && !hasChanged && i + 1 < starts.length && this.isLabel[starts[i + 1]] === 0) continue;
        const pc = starts[i], op = opAt(code, pc) & 255, to = ops[pc + 1];
        const how = op === Op.CallMethod && what === Wanted.Integer && this.makeWhole.has(pc) ? Passing.None : passings[what * 256 + op];
        if (held !== i + 1 || turnsOff[op] !== 0) this.gather(live, now, i, held === i + 1);
        const isRead = how === Passing.All || (how >= Passing.IfResult && (has(to) || (how === Passing.IfKept ? to < code.parameters : how === Passing.IfEither && has(ops[pc + 2]))));
        if (firsts[op] === W || firsts[op] === PAIR) drop(to);
        if (firsts[op] === PAIR) drop(to + 1);
        if (how === Passing.Second || how === Passing.Third) read(ops[pc + how]);
        else if (how === Passing.FirstAndThird) read(to), read(ops[pc + 3]);
        else if (isRead && singles[op] === SEVERAL) this.eachRead(pc, read);
        else for (let left = isRead ? singles[op] : 0; left !== 0; left &= left - 1) read(ops[pc + 32 - Math.clz32(left & -left)]);
        for (; entered < byEnd.length && pc < handlers[byEnd[entered] + 1]; entered++) around.push(byEnd[entered]);
        while (around.length > 0 && pc < handlers[around[around.length - 1]]) around.pop();
        if (around.length > 0) this.addCaught(live, now, pc, around);
        let changes = 0;
        for (let k = 0, at = i * words; k < words; k++) {
          changes |= live[at + k] ^ now[k];
          live[at + k] = now[k];
        }
        held = i;
        hasChanged = changes !== 0;
        isNews ||= hasChanged;
      }
      isNews &&= this.rounds.length + this.restarts.size + code.handlers.length > 0;
    }
  }

  /** Where an element is soon asked or given to the result of that instruction, or 0. */
  holderUse(pc: int): int {
    const { code, starts } = this, r = code.ops[pc + 1];
    for (let i = this.number[pc] + 1; i < starts.length && starts[i] < pc + SHORT_WAY; i++) {
      const [op, first] = [opAt(code, starts[i]), code.ops[starts[i] + 1]];
      if (op === Op.GetElem ? code.ops[starts[i] + 2] === r : op === Op.SetElem && first === r) return starts[i];
      if ((firsts[op] === W && first === r) || op === Op.Return) return 0;
    }
    return 0;
  }

  private readonly wanted: Gc<(Uint32Array | null)[]> = [null, null, null, null, null];

  /** Of the number in that register, by what is done from there on. */
  wants(what: Wanted, pc: int, r: int): boolean {
    if (r < this.code.parameters && what < Wanted.Integer) return true;
    let known = this.wanted[what];
    if (known === null) this.find((known = this.wanted[what] = new Uint32Array(this.live.length)), what);
    return ((known[this.number[pc] * this.words + (r >> 5)] >>> (r & 31)) & 1) !== 0;
  }

  /** The instruction ahead of that one. */
  before(pc: int): i32 {
    return this.starts[this.number[pc] - 1];
  }

  isLive(pc: int, r: int): boolean {
    return ((this.live[this.number[pc] * this.words + (r >> 5)] >>> (r & 31)) & 1) !== 0;
  }

  /** Also of what follows the registers in `Frame.values`. */
  /** The handler of a `catch` that gets what is thrown there, or -1 */
  catcherAt(pc: int): int {
    const { code } = this, at = code.handlers.length === 0 ? -1 : handlerFor(code, pc >>> 0);
    if (at < 0 || opAt(code, code.handlers[at + 2]) !== Op.RestoreScope) return -1;
    const isAgain = (it: int): boolean => it > code.handlers[at + 2] && opAt(code, it) === Op.Throw && code.ops[it + 1] === (code.handlers[at + 3] & 0xffff);
    return this.starts.some(isAgain) ? -1 : at;
  }

  isSpare(r: int): boolean {
    return r > this.code.registers + this.steppers;
  }

  /** Frames that there are do not get longer by it. */
  roomFor(iterator: int, count: int): int {
    if ((this.rooms.get(iterator) ?? 0) >> 16 < count) {
      this.rooms.set(iterator, count * 65536 + this.code.registers + 1 + this.iterators.length);
      for (let i = 0; i < count; i++) this.iterators.push(iterator);
    }
    return this.rooms.get(iterator)! & 0xffff;
  }

  matters(pc: int, r: int): boolean {
    const beyond = r - this.code.registers;
    return beyond === 0 || this.isLive(pc, beyond < 0 ? r : this.iterators[beyond - 1]);
  }

  changesIn(round: Round, r: int): boolean {
    const beyond = r - this.code.registers;
    return beyond < 0 ? ((round.writes[r >> 5] >>> (r & 31)) & 1) !== 0 : beyond === 0 ? round.changesScope : round.steps.has(this.iterators[beyond - 1]);
  }

  forksIn(round: Round): boolean {
    return this.starts.some(pc => pc > round.from && pc < round.to && pc !== round.test && this.isLabel[pc] !== 0);
  }

  /** By short loops in that one, which does nothing else with it */
  isGoneThrough(round: Round, r: int, longest: int): boolean {
    const { code } = this, isInner = (it: Round): boolean => it !== round && it.from >= round.from && it.to <= round.to && it.to - it.from <= longest;
    let [isSo, isRead] = [r < code.registers && !this.changesIn(round, r), false];
    for (let i = this.number[round.from]; isSo && i < this.starts.length && this.starts[i] < round.to; i++) {
      const [pc, op] = [this.starts[i], opAt(code, this.starts[i])];
      this.eachOperand(pc, k => {
        if (code.ops[pc + k] !== r) return;
        isRead = true;
        isSo &&= k === 2 && ((op === Op.Mov && opAt(code, this.starts[i + 1]) === Op.GetIter) || ((op === Op.GetLength || op === Op.GetElem) && this.rounds.some(it => isInner(it) && pc >= it.from && pc < it.to)));
      });
    }
    return isSo && isRead;
  }

  /** It seems so, of a list in that register. */
  isOnlyRead(round: Round, r: int): boolean {
    const { code } = this, changes = (pc: int): boolean => CHANGE_LISTS.some(it => it === code.caches[code.ops[pc + 3]].key);
    const reads = (pc: int): boolean => (opAt(code, pc) === Op.GetProp ? !changes(pc) : READ_LISTS.includes(opAt(code, pc)));
    let isSo = true;
    for (let i = this.number[round.from]; isSo && i < this.starts.length && this.starts[i] < round.to; i++) {
      const [pc, op] = [this.starts[i], opAt(code, this.starts[i])];
      this.eachOperand(pc, k => {
        if (code.ops[pc + k] !== r) return;
        isSo &&= k === 2 ? reads(op === Op.Mov ? this.starts[i + 1] : pc) : k === 3 && (op === Op.CallMethod || op === Op.CallTwin);
      });
    }
    return isSo;
  }

  /** So many registers from 32 times `word` on. */
  liveAt(pc: int, word: int): u32 {
    return this.live[this.number[pc] * this.words + word];
  }

  /** A way begins there that leads straight to a `throw`. */
  onlyThrows(from: int): boolean {
    if (this.isLabel[from] === 0) return false;
    let pc = from;
    while (this.goesOn(pc) && this.isLabel[pc + sizeAt(this.code, pc)] === 0 && pc < from + SHORT_WAY) pc += sizeAt(this.code, pc);
    return pc > from && opAt(this.code, pc) === Op.Throw;
  }

  goesOn(pc: int): boolean {
    return ends[opAt(this.code, pc) & 255] === 0;
  }
}

function beginsSteps(code: Code, pc: int): boolean {
  const op = opAt(code, pc);
  return op === Op.GetIter || op === Op.ForIn || (op === Op.Inner && code.ops[pc + 2] === Inner.Entries);
}

function changesOperands(op: Op): boolean {
  if (op >= Op.IterParts && op <= Op.IterSetDone) return false;
  return op === Op.DerefImport || (op >= Op.RestArray && op <= Op.ForwardRest) || op === Op.SuperCall || (op >= Op.LiteralArray && op <= Op.Suppress);
}

/** A stretch of instructions that only begins at its first one. The test of a short loop is there twice. */
export class Leg {
  /** Where it comes among the others. */
  order: i32 = -1;
  /** If a loop begins with it: which, and the last that belongs to it. */
  round: Round | null = null;
  last: i32 = -1;
  constructor(
    readonly pc: i32,
    /** It is part of the test of that loop, and lies ahead of the rest. */
    readonly ahead: Round | null,
  ) {}
}

/** What can be reached from a position, in an order in which only loops lead back. */
export class Course {
  readonly legs: Gc<Leg[]> = [];
  isRegular: boolean;
  private readonly plain = new Map<int, Leg>();
  private readonly early = new Map<int, Leg>();
  /** Where the loops go round in which it begins. */
  private readonly outer = new Set<int>();
  /** Loops whose test comes last, by their ends. No test lies in another. */
  private readonly tested: Gc<Round[]>;
  readonly first: Leg;

  constructor(
    readonly terrain: Terrain,
    entry: i32,
    /** Nothing follows a `yield`. */
    readonly halts = false,
  ) {
    this.isRegular = terrain.isRegular;
    this.tested = terrain.rounds.filter(it => it.test !== it.from);
    this.tested.sort((a, b) => a.to - b.to);
    for (const it of terrain.rounds) if (entry > 0 && it.from <= entry && entry < it.to && it.test !== entry) this.outer.add(it.test);
    this.first = this.at(-1, null, entry);
    const [froms, tos] = [[] as Leg[], [] as Leg[]];
    for (let i = 0; i < this.legs.length && this.isRegular; i++) {
      const it = this.legs[i];
      this.eachNext(it, to => void (froms.push(it), tos.push(to)));
    }
    const major = (it: Leg): int => it.ahead?.from ?? it.pc;
    this.legs.sort((a, b) => major(a) - major(b) || Number(a.ahead === null) - Number(b.ahead === null) || a.pc - b.pc);
    for (const [i, it] of this.legs.entries()) it.order = i;
    if (!this.isRegular) return;
    for (const [k, to] of tos.entries()) {
      if (to.order > froms[k].order) continue;
      to.round ??= terrain.heads.get(to.pc) ?? null;
      to.last = Math.max(to.last, froms[k].order);
      this.isRegular &&= to.round !== null;
    }
    const [heads, open, all] = [[] as (Leg | null)[], [] as Leg[], this.legs.filter(it => it.round !== null)];
    for (const inner of all.toReversed()) for (const it of all) if (it.order < inner.order && inner.order <= it.last) it.last = Math.max(it.last, inner.last);
    for (const it of this.legs) {
      while (open.length > 0 && open[open.length - 1].last < it.order) open.pop();
      heads.push(open.at(-1) ?? null);
      if (it.round !== null) open.push(it);
    }
    for (const [k, to] of tos.entries()) {
      const head = heads[to.order];
      this.isRegular &&= head === null || (froms[k].order >= head.order && froms[k].order <= head.last);
    }
  }

  private testedAt(pc: i32): Round | null {
    let low = 0;
    for (let high = this.tested.length; low < high; ) {
      const middle = (low + high) >> 1;
      if (this.tested[middle].to > pc) high = middle;
      else low = middle + 1;
    }
    return low < this.tested.length && pc >= this.tested[low].test ? this.tested[low] : null;
  }

  private at(from: int, ahead: Round | null, pc: i32): Leg {
    const round = this.testedAt(pc);
    const isEarly = round !== null && (!round.isTurned || ahead === round || from < round.from || from >= round.to);
    const all = isEarly ? this.early : this.plain;
    let it = all.get(pc);
    if (it === undefined) {
      all.set(pc, (it = new Leg(pc, isEarly ? round : null)));
      this.legs.push(it);
    }
    return it;
  }

  /** Null if that is the next round of a loop of which it only has the rest. */
  next(from: Leg, pc: i32): Leg | null {
    return this.outer.has(pc) || (pc <= from.pc && this.terrain.restarts.has(pc)) ? null : this.at(from.pc, from.ahead, pc);
  }

  private eachNext(leg: Leg, visit: (to: Leg) => void): void {
    const t = this.terrain;
    let pc: int = leg.pc;
    const goesOn = (): boolean => t.goesOn(pc) && !(this.halts && opAt(t.code, pc) === Op.Yield) && pc + sizeAt(t.code, pc) + PADDING <= t.code.ops.length;
    const go = (to: int): void => {
      const it = this.next(leg, to);
      if (it !== null) visit(it);
    };
    for (; ; pc += sizeAt(t.code, pc)) {
      const handler = t.landings.size === 0 ? -1 : handlerFor(t.code, pc >>> 0);
      if (handler >= 0 && t.landings.has(t.code.handlers[handler + 2])) go(t.code.handlers[handler + 2]);
      if (!goesOn() || t.isLabel[pc + sizeAt(t.code, pc)] !== 0) break;
    }
    t.eachJump(pc, go);
    if (goesOn()) go(pc + sizeAt(t.code, pc));
  }
}
