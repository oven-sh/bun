// The shapes that an instance goes through while it is constructed. This follows it through the code of its constructor, and into
// the functions that it is predicted to be given to.

import { nameAfter } from "../../open/image";
import { RUNTIME } from "../../runtime";
import {
  functionOf,
  IS_ASYNC,
  IS_CLASS,
  IS_GENERATOR,
  IS_SYSTEM,
  type IrBlock,
  type IrFunction,
  type IrInstr,
} from "../ir";
import { wholeStruct } from "../shapes";
import { labelOf, shelvedCounts } from "../shelf";
import { predictionOf } from "./scramble";

/** The keys that an instance has at some time. */
export class Stage {
  #next = new Map<string, Stage>();
  #opened?: Stage;
  #name?: number;
  /** If it is open, there is no telling which keys follow these. */
  constructor(
    readonly keys: string[] = [],
    readonly isOpen = false,
  ) {}
  get opened(): Stage {
    return this.isOpen ? this : (this.#opened ??= new Stage(this.keys, true));
  }
  with(key: string): Stage {
    if (this.isOpen || this.keys.includes(key)) return this;
    if (this.keys.length === MAX_KEYS || !isName(key)) return this.opened;
    return this.#next.getOrInsertComputed(key, () => new Stage([...this.keys, key]));
  }
  /** That of its shape, or 0 if it is open or the root is 0. A stage belongs to one root. */
  nameFrom(root: number) {
    return (this.#name ??=
      this.isOpen || !root ? 0 : this.keys.reduce((name, key) => nameAfter(name, [key, 0]), root >>> 0));
  }
}
export const isName = (key: unknown): key is string => typeof key === "string" && !/^(-?\d|__proto__$|$)/.test(key);
/** How likely each stage is. */
export type Odds = Map<Stage, number>;

const [MAX_KEYS, MAX_ROOM, MAX_STAGES, MAX_DEPTH, MAX_STEPS] = [100, 240, 4, 8, 3000];
/** These give their first argument another shape. */
const RESHAPES = /(^|\.)(assign|definePropert(y|ies)|freeze|seal|preventExtensions|setPrototypeOf|deleteProperty)$/;

const sum = (odds: Odds) => odds.values().reduce((a, b) => a + b, 0);
const isCertain = (odds: Odds) => sum(odds) > 1 - 1e-9;
function addTo(odds: Odds, more: Odds, share = 1, change = (stage: Stage) => stage) {
  for (const [stage, chance] of more) odds.set(change(stage), (odds.get(change(stage)) ?? 0) + chance * share);
  if (odds.size <= MAX_STAGES) return odds;
  const [[{ keys }, ...others], total] = [odds.keys(), sum(odds)];
  const length = keys.findIndex((key, n) => others.some(other => other.keys[n] !== key)) >>> 0;
  odds.clear();
  return odds.set(new Stage(keys.slice(0, length), true), total);
}
const changed = (odds: Odds, change: (stage: Stage) => Stage) => addTo(new Map(), odds, 1, change);
const lost = (odds: Odds) => changed(odds, stage => stage.opened);
/** The blocks from which it can return. */
function returning({ blocks }: IrFunction) {
  const found = new Set(blocks.filter(b => b.instrs.at(-1)!.op === "ret"));
  for (const b of found) for (const from of b.preds) found.add(from);
  return found;
}

const storesAnyKey = (code?: IrFunction) =>
  code?.blocks.some(b => b.instrs.some(i => i.op === "set" && !code.constants[i.args[1]]));

/** As the "struct" of an `Instance`, if the function is no class and does nothing with its receiver. Most are like that. */
export function emptyStruct({ id, flags, blocks }: IrFunction) {
  if (flags & IS_CLASS || shelvedCounts(id) || blocks.reduce((sum, b) => sum + b.instrs.length, 0) > MAX_STEPS) return;
  const receivers: number[] = [];
  for (const b of blocks)
    for (const { op, x, args, dst } of b.instrs) {
      if (op === "param" && x === 1) receivers.push(dst);
      if (op === "new" ? x.hasTarget : op === "runtime" && x === "instance") return;
      for (const r of receivers) if (args.includes(r)) return;
    }
  const declared = labelOf(id)?.description.struct;
  return declared ? wholeStruct(id, 0, declared & RUNTIME.HIDES_THIS) : 0;
}

/** One call. "holders" are the registers that have the instance, and "given" its positions among the receiver and the arguments. */
interface Frame {
  code: IrFunction;
  holders: Set<number>;
  given: number[];
  isConstructor: boolean;
  /** By register, the key that it was read from. */
  read: Map<number, unknown>;
  returnsIt?: boolean;
}

export class Instance {
  /** By the id of a function and the index of a read or a store there, what it finds. */
  readonly early = new Map<number, Map<number, Odds>>();
  readonly finished: Odds;
  /** As from "structOf". It is 0 if the instance is made elsewhere, as by a built-in. */
  readonly struct: number = 0;
  /** Whether it has a struct all the same, whose name the program's profile depends on and which cannot be foreseen. */
  readonly isProfiled: boolean = false;
  readonly room: number;
  /** Something is done to it that may give it a shape of no struct. */
  isReshaped = false;
  /** The instructions that have been followed. */
  steps = 0;
  #isMade = false;
  /** The keys that it may get while it is made, and how many come before each. */
  readonly turns = new Map<string, number>();
  #isTooLong = false;
  #running: number[] = [];
  /** The keys that every instance gets, and with them those that a constructor may add by itself. */
  #certain = new Set<string>();
  #possible = new Set<string>();
  /** The room that its constructors declare by "structOf". */
  #declared = 0;

  constructor(
    id: number,
    private codeOf: typeof functionOf,
  ) {
    const isClass = !!(codeOf(id)?.flags! & IS_CLASS);
    this.#isMade = !isClass;
    this.finished = this.#run(id, isClass ? [] : [0], new Map([[new Stage(), 1]]), true).odds;
    // Room never shrinks, so an uncertain key gets none that it would not have had otherwise.
    this.room = Math.min(Math.max(this.#certain.size, this.#declared), this.#possible.size, MAX_ROOM);
    const declared = labelOf(id)?.description.struct;
    if (!declared || !this.#isMade || this.#isTooLong) return;
    // A profile knows its shapes by the names that follow from the declaration.
    if (shelvedCounts(id)) this.isProfiled = !(codeOf(id)!.flags & IS_SYSTEM);
    else this.struct = wholeStruct(id, this.room, declared & RUNTIME.HIDES_THIS);
  }

  #run(id: number, given: number[], odds: Odds, isConstructor: boolean): { odds: Odds; returnsIt?: boolean } {
    const code = this.codeOf(id);
    if (!code) return { odds: lost(odds) };
    const patience = isConstructor ? 2 : 1;
    const isTooDeep = this.#running.length > patience * MAX_DEPTH;
    if (isTooDeep || this.#running.includes(id) || code.flags & (IS_ASYNC | IS_GENERATOR))
      return { odds: isConstructor ? lost(odds) : odds };
    const steps = code.blocks.reduce((sum, b) => sum + b.instrs.length, this.steps);
    if (steps > patience * MAX_STEPS) {
      this.#isTooLong ||= isConstructor;
      return { odds: lost(odds) };
    }
    this.steps = steps;
    this.#running.push(id);
    if (isConstructor && isCertain(odds)) this.#declared += (labelOf(id)?.description.struct ?? 0) & 255;
    const frame: Frame = { code, holders: new Set(), given, isConstructor, read: new Map() };
    const [arriving, useful] = [new Map<IrBlock, Odds>([[code.blocks[0], odds]]), returning(code)];
    const [after, found]: [Odds, Map<number, Odds>] = [new Map(), new Map()];
    for (const b of code.blocks) {
      let now = arriving.get(b);
      if (!now) continue;
      for (const i of b.instrs) {
        // However unlikely the branches to that may look.
        if (this.isReshaped) now = lost(now);
        if (frame.holders.has(i.args[0]) && /^(get|set|fields|has)$/.test(i.op)) found.set(i.index, now);
        now = this.#step(frame, i, now);
      }
      // A loop is taken to run once at most.
      const onward = (to: IrBlock, left = 3): IrBlock[] =>
        to.id > b.id ? [to] : left ? to.succs.flatMap(next => onward(next, left - 1)) : [];
      const next = b.succs.flatMap(to => onward(to)).filter(to => useful.has(to));
      for (const to of next) addTo(arriving.getOrInsert(to, new Map()), now, 1 / next.length);
      if (b.instrs.at(-1)!.op === "ret") addTo(after, now);
    }
    this.#running.pop();
    // Any other function is taken to run more often on the finished instance.
    if (isConstructor || !after.keys().some(stage => odds.has(stage))) this.early.getOrInsert(id, found);
    return { odds: after.size ? addTo(new Map(), after, sum(odds) / sum(after)) : odds, returnsIt: frame.returnsIt };
  }
  #step(frame: Frame, i: IrInstr, odds: Odds): Odds {
    const [{ code, holders, given }, { op, args, dst, x }] = [frame, i];
    const [isOfIt, key] = [holders.has(args[0]), code.constants[args[1]]?.x];
    switch (op) {
      case "param":
      case "argument":
        if (op === "param" ? x === 1 && given.includes(0) : given.includes(x + 1)) holders.add(dst);
        break;
      case "mov":
        if (isOfIt) holders.add(dst);
        break;
      case "ret":
        frame.returnsIt ||= isOfIt;
        break;
      case "get":
        frame.read.set(dst, key);
        break;
      case "runtime":
        if (x === "instance" && frame.isConstructor) (holders.add(dst), (this.#isMade = true));
        break;
      case "set":
      case "fields":
        if (!isOfIt) break;
        // There is no telling what a setter adds.
        if (op === "set" && !x && predictionOf(code.id, i.index)?.where === "getter") return lost(odds);
        for (const added of op === "set" ? [key] : x.keys) odds = this.#add(frame, added, odds);
        break;
      case "call":
      case "new":
        return this.#call(frame, i, odds);
    }
    return odds;
  }
  #reshaped(odds: Odds) {
    this.isReshaped = true;
    return lost(odds);
  }
  #add({ isConstructor }: Frame, key: unknown, odds: Odds) {
    if (!isName(key)) return this.#reshaped(odds);
    const isSure = isCertain(odds) && (isConstructor || !odds.keys().some(stage => stage.isOpen));
    this.turns.getOrInsert(key, this.turns.size);
    if (isSure) this.#certain.add(key);
    if (isSure || isConstructor) this.#possible.add(key);
    return changed(odds, stage => stage.with(key));
  }
  #call(frame: Frame, { op, args, dst, x, index }: IrInstr, odds: Odds) {
    const { code, holders, read, isConstructor } = frame;
    const isSuper = op === "new" && x.hasTarget && isConstructor;
    const [callee, ...operands] = args;
    // As in `Base.call(this)`.
    const isForwarded = op === "call" && (read.get(callee) === "call" || read.get(callee) === "apply");
    const given = operands.slice(+isForwarded).flatMap((r, n) => (holders.has(r) ? n : []));
    if (!isSuper && (!given.length || op === "new" || read.get(callee) === "bind")) return odds;
    const targets = predictionOf(code.id, index)?.targets ?? [];
    const names = [code.constants[callee]?.x?.name, read.get(callee), ...targets.map(([target]) => target)];
    if (given[0] === 1 && names.some(name => typeof name === "string" && RESHAPES.test(name)))
      return this.#reshaped(odds);
    const isOfBase = isSuper || (isConstructor && isForwarded && !given[0]);
    const functions = targets.filter(([target]) => typeof target === "number");
    // A field that has been compiled for older engines, as in `__publicField(this, "key", value)`.
    const key = isConstructor && given[0] === 1 && operands.length <= 4 && code.constants[operands[2]]?.x;
    if (isName(key) && functions.every(([id]) => storesAnyKey(this.codeOf(id as number))))
      return this.#add(frame, key, odds);
    if (isSuper) holders.add(dst);
    if (!functions.length) return isSuper || !given[0] ? lost(odds) : odds;
    const [after, total]: [Odds, number] = [new Map(), functions.reduce((sum, [, share]) => sum + share, 0)];
    for (const [id, share] of functions) {
      const result = this.#run(id as number, isSuper ? [] : given, odds, isOfBase);
      addTo(after, result.odds, share / total);
      if (result.returnsIt) holders.add(dst);
    }
    return after;
  }
}
