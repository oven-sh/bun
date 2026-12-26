// Follows the steps of the functions that are called. A "frame" has a set for each local of a function.
// The callers of a function share one frame, unless the function is generic, like "map" or "inherits". Then each call has its own.

import { CONSTRUCTS, IS_CLASS } from "../ir";
import { Builtins } from "./builtins";
import { NOTHING, Pool } from "./graph";
import { CONSTRUCTOR, hasFields, Objects, PROTOTYPE, Rule } from "./objects";
import { Call, CERTAIN, Generic, Header, Key, keyOfIndex, KIND_OF, KINDS, Local, Step, Store, Type } from "./steps";
import { IS_CALLED, IS_VARIABLE } from "./things";

/** By Generic: how many words a summary may have for a call to get its own frame. */
const MAX_GENERIC_LENGTH = [0, 200, 600];
const MAX_CONSTRUCTOR_LENGTH = 2000;
/** How many calls with their own frames may be within each other. */
const MAX_DEPTH = 2;
const MAX_DEFINING_DEPTH = 8;
/** A call that may go to more functions shares their frames. */
const MAX_GENERIC_CALLEES = 3;
/** How many calls the built-ins may make for one of the program, as in f.call.apply(). */
const MAX_HOPS = 6;
/** The odds that an object meets a function that has not made it. */
const ODDS_IF_LATER = 0.6;
/** What nothing was seen to call may well never run. */
const ODDS_IF_FORCED = 0.125;
const OBJECTS = KINDS.record | KINDS.array | KINDS.view | KINDS.function;

/** The words of a frame. */
export const enum Frame {
  Summary,
  /** The thing of the function. */
  Closure,
  Depth,
  /** The Stage in which it was made. */
  Stage,
  /** The frame before it with the same summary. */
  Previous,
  Locals,
}
/** The words of a call that has been followed. */
export const enum CallWord {
  /** These two are frames. */
  Caller,
  Callee,
  Weight,
  /** The set of all that it may go to. */
  Callees,
  Count,
}
export const enum Stage {
  /** Only calls are followed. */
  Following = 1,
  /** See recover.ts. */
  Guessing,
  Forcing,
}

export interface Invocation {
  /** Of the caller. */
  frame: number;
  /** Where its step is. */
  step: number;
  flags: Call;
  weight: number;
  /** Shared by all calls that follow from the same one. */
  hops: { left: number };
  /** These are sets. For Call.Super, "receivers" has new.target. */
  callees: number;
  receivers: number;
  args: number[];
  result: number;
}

type Cause = Pick<Invocation, "frame" | "step" | "weight" | "hops">;

export class Solver extends Objects {
  /** The summaries of all functions. */
  readonly code: Int32Array;
  /** Where the summary of each is, by its id. */
  readonly summaries = new Map<number, number>();
  readonly frames: Pool;
  /** By summary. */
  readonly lastFrames = new Map<number, number>();
  readonly calls: Pool;
  readonly builtins: Builtins;
  stage = Stage.Following;
  isComplete = false;
  /** The frames from here on wait for their steps to be followed. */
  #followed = 1;
  /** The frames that are being followed, each with where its next step is. */
  #stack: number[] = [];
  /** How many words of summaries may still get frames of their own. */
  #spare: number;
  /** By id. */
  #functions = new Map<number, number>();
  #variables = new Map<number, number>();

  constructor(code: Int32Array, size: number, work: number) {
    super(size, work);
    this.code = code;
    for (let at = 1; at < code.length; at += code[at + Header.Length]) this.summaries.set(code[at + Header.Id], at);
    this.frames = new Pool(3 * size);
    this.calls = new Pool(2 * size);
    this.#spare = 2 * size;
    this.builtins = new Builtins(this);
  }

  /** Goes on until nothing more follows from what is known. */
  run() {
    const { missing } = this;
    for (let inherited = 0; ;) {
      this.settle();
      if (this.#followed < this.frames.end) this.#startFrames();
      if (this.#stack.length) this.#takeStep();
      else if (inherited < missing.length) this.inherit(missing[inherited++]);
      else break;
    }
    missing.length = 0;
  }
  /** The thing of a function without captures. */
  functionOf(id: number) {
    let thing = this.#functions.get(id);
    if (thing === undefined) this.#functions.set(id, (thing = this.#newFunction(id, 0, 0)));
    return thing;
  }
  #newFunction(id: number, frame: number, captures: number) {
    const summary = this.summaries.get(id);
    if (!summary) return Type.Unknown;
    const thing = this.things.add(Type.Function, frame, summary, summary);
    this.things.captures[thing] = captures;
    return thing;
  }
  flagsOf(fn: number) {
    return this.code[this.things.detail[fn] + Header.Flags];
  }

  // Frames

  #newFrame(fn: number, depth: number) {
    const summary = this.things.detail[fn];
    const self = this.alone(fn);
    const frame = this.frames.take(Frame.Locals + this.code[summary + Header.Locals]);
    const { words } = this.frames;
    words[frame + Frame.Summary] = summary;
    words[frame + Frame.Closure] = fn;
    words[frame + Frame.Depth] = depth;
    words[frame + Frame.Stage] = this.stage;
    words[frame + Frame.Locals + Local.Self] = self;
    this.things.isCalled[fn] = 1;
    words[frame + Frame.Previous] = this.lastFrames.get(summary) ?? 0;
    this.lastFrames.set(summary, frame);
    return frame;
  }
  /** Whether any function with its code has been called. */
  isFollowed(fn: number) {
    return this.lastFrames.has(this.things.detail[fn]);
  }
  #sharedFrame(fn: number) {
    const { things } = this;
    // A closure is as deep as the frame that has made it, or closures could make each other without end.
    return (things.sharedFrame[fn] ||= this.#newFrame(fn, this.#depthOf(things.frame[fn])));
  }
  #depthOf(frame: number) {
    return frame && this.frames.words[frame + Frame.Depth];
  }
  /** The set of an operand. */
  #setOf(frame: number, operand: number) {
    if (operand <= 0) return 0 - operand;
    return (this.frames.words[frame + Frame.Locals + operand] ||= this.graph.newSet());
  }
  /** The local becomes another name for the set, unless it already has one. */
  #define(frame: number, local: number, set: number) {
    const at = frame + Frame.Locals + local;
    if (this.frames.words[at]) this.graph.flow(set, this.frames.words[at]);
    else this.frames.words[at] = set;
  }
  /** They go before the rest of their callers, as when the program runs. So objects get their properties in about the right order. */
  #startFrames() {
    const { code, frames } = this;
    const started: number[] = [];
    while (this.#followed < frames.end) {
      started.push(this.#followed);
      this.#followed += Frame.Locals + code[frames.words[this.#followed + Frame.Summary] + Header.Locals];
    }
    for (const frame of started.reverse()) this.#stack.push(frame, frames.words[frame + Frame.Summary] + Header.Steps);
  }
  #takeStep() {
    const { code } = this;
    const stack = this.#stack;
    const at = stack.pop()!;
    const frame = stack.pop()!;
    const summary = this.frames.words[frame + Frame.Summary];
    if (at === summary + code[summary + Header.Length]) return;
    stack.push(frame, at + (code[at] >> 8));
    this.graph.spend(2);
    this.#step(frame, at);
  }
  #step(frame: number, at: number) {
    const { code, graph, things } = this;
    const a = code[at + 1];
    const b = code[at + 2];
    const c = code[at + 3];
    switch ((code[at] & 255) as Step) {
      case Step.Get:
        return this.#define(frame, a, this.get(this.#setOf(frame, b), c));
      case Step.Call:
        if (b & Call.Method)
          graph.watch(this.#setOf(frame, code[at + 5]), Rule.Receive, code[at + (code[at] >> 8) - 1], 0, 0);
        return graph.watch(this.#setOf(frame, code[at + 4]), Rule.Call, frame, at, 0);
      case Step.Set:
        return this.set(
          this.#setOf(frame, a),
          b,
          this.#setOf(frame, c),
          code[at + 5],
          this.#oddsIn(frame, a, code[at + 4]),
        );
      case Step.Flow:
        return graph.flow(this.#setOf(frame, b), this.#setOf(frame, a));
      case Step.Text:
        return this.#define(frame, a, this.alone(this.text(b)));
      case Step.Function:
        return this.#define(frame, a, this.alone(this.functionOf(b)));
      case Step.Closure:
        return this.#define(frame, a, this.alone(this.#newFunction(b, frame, at + 3)));
      case Step.Variable: {
        let variable = this.#variables.get(b);
        if (!variable) this.#variables.set(b, (variable = graph.newSet()));
        return this.#define(frame, a, variable);
      }
      case Step.Capture: {
        const closure = this.frames.words[frame + Frame.Closure];
        const captures = things.captures[closure];
        return this.#define(frame, a, captures && this.#setOf(things.frame[closure], code[captures + b]));
      }
      case Step.Cell: {
        const holder = this.#setOf(frame, b);
        const scope = graph.member(holder, 0);
        return this.#define(frame, a, things.type[scope] === Type.Scope ? this.valuesOf(scope, c) : holder);
      }
      case Step.New: {
        const family = code[at + 5] || (KIND_OF[b] === KINDS.array ? 0 : at);
        return this.#define(frame, a, this.newObject(b, frame, c, family, code[at + 4]));
      }
      case Step.GetComputed:
        return this.#define(frame, a, this.getComputed(this.#setOf(frame, b), this.#setOf(frame, c)));
      case Step.SetComputed:
        return this.setComputed(
          this.#setOf(frame, a),
          this.#setOf(frame, b),
          this.#setOf(frame, c),
          code[at + 5],
          this.#oddsIn(frame, a, code[at + 4]),
        );
      case Step.Copy:
        return this.copy(this.#setOf(frame, a), this.#setOf(frame, b));
      case Step.Instance:
        return graph.watch(this.#setOf(frame, b), Rule.Instance, this.#setOf(frame, a), 0, 0);
      case Step.Filter:
        return this.#define(frame, a, this.filter(this.#setOf(frame, b), c));
      case Step.Tagged:
        return graph.watch(this.#setOf(frame, b), Rule.Tagged, this.#setOf(frame, a), c, code[at + 4]);
      case Step.InstanceOf:
        return graph.watch(
          this.#setOf(frame, b),
          Rule.InstanceOf,
          this.#setOf(frame, a),
          this.get(this.#setOf(frame, c), PROTOTYPE),
          0,
        );
      case Step.Add:
        graph.watch(this.#setOf(frame, b), Rule.Add, this.#setOf(frame, a), this.#setOf(frame, c), 0);
        return graph.watch(this.#setOf(frame, c), Rule.Add, this.#setOf(frame, a), this.#setOf(frame, b), 0);
    }
  }
  /** The odds of an assignment to an operand, from those within its function. */
  #oddsIn(frame: number, operand: number, odds: number) {
    const { words } = this.frames;
    if (this.graph.isFixed(this.#setOf(frame, operand))) return odds;
    const isConstructor = this.fields.find(words[frame + Frame.Closure], PROTOTYPE);
    if (isConstructor) return odds;
    return Math.ceil(odds * (words[frame + Frame.Stage] === Stage.Forcing ? ODDS_IF_FORCED : ODDS_IF_LATER));
  }
  /** Returns its set. */
  newObject(type: Type, frame: number, index: number, family: number, weight: number) {
    const thing = this.things.add(type, frame, index, family);
    this.things.weight[thing] = weight;
    return this.alone(thing);
  }

  override tell(thing: number, rule: Rule, a: number, b: number, c: number): void {
    if (rule < Rule.Filter) return super.tell(thing, rule, a, b, c);
    const { graph, fields } = this;
    const type = this.things.type[thing];
    const kind = KIND_OF[type];
    switch (rule) {
      case Rule.Call:
        if (!kind || kind === KINDS.function) this.#invoke(thing, this.#invocationAt(a, b));
        return;
      case Rule.Receive: {
        const field = hasFields(type) && kind !== KINDS.array ? this.field(thing, a) : 0;
        if (!field || fields.flags[field] & IS_CALLED) return;
        fields.flags[field] |= IS_CALLED;
        return graph.watch(fields.values[field], Rule.Bind, thing, 0, 0);
      }
      case Rule.Bind:
        if (type === Type.Function && this.code[this.things.detail[thing] + Header.UsesThis])
          graph.add(this.#setOf(this.#sharedFrame(thing), Local.This), a);
        return;
      case Rule.Filter:
        if (!kind || kind & b) graph.add(a, thing);
        return;
      case Rule.Tagged:
        if (!kind || (hasFields(type) && this.#mayHaveTag(thing, b, c))) graph.add(a, thing);
        return;
      case Rule.InstanceOf:
        if (type === Type.Unknown) graph.watch(b, Rule.Get, Key.Heirs, a, 0);
        else if (kind & OBJECTS && this.#mayInherit(thing, b)) graph.add(a, thing);
        return;
      case Rule.Add:
        if (kind === KINDS.string) graph.add(a, Type.String);
        else if (type === Type.Unknown || type === Type.Data) graph.add(a, Type.Unknown);
        else if ((type === Type.Number || type === Type.BigInt) && graph.has(b, thing)) graph.add(a, thing);
        return;
      case Rule.Instance:
        if (type === Type.Function) graph.add(a, this.instanceOf(thing));
    }
  }

  // Branches

  filter(set: number, kinds: number) {
    const { graph } = this;
    if (kinds === KINDS.number) return Type.Number;
    if (kinds === KINDS.boolean) return Type.Boolean;
    if (graph.isFixed(set)) return KIND_OF[this.things.type[graph.member(set, 0)]] & ~kinds ? NOTHING : set;
    const filtered = graph.newSet();
    graph.watch(set, Rule.Filter, filtered, kinds, 0);
    return filtered;
  }
  #mayHaveTag(thing: number, key: number, tag: number) {
    const { graph, things } = this;
    const field = this.lookUp(thing, key);
    if (!field) return things.type[thing] === Type.Object || !things.lastField[thing];
    const values = this.fields.values[field];
    for (let n = 0; n < graph.sizeOf(values); n++) {
      const value = graph.member(values, n);
      if (things.type[value] !== Type.Text || things.detail[value] === tag) return true;
    }
    // More are likely to come, unless it has had the one from the start.
    return graph.sizeOf(values) !== 1 || !!(this.fields.flags[field] & IS_VARIABLE);
  }
  #mayInherit(thing: number, prototypes: number) {
    const isKnown = this.graph.sizeOf(prototypes) && !this.graph.has(prototypes, Type.Unknown);
    return isKnown ? this.inherits(thing, prototypes) : this.things.type[thing] !== Type.Literal;
  }
  /** As far as is known by now. */
  inherits(thing: number, prototypes: number) {
    const { fields, graph, things } = this;
    const chain = [thing, this.prototypes[things.type[thing]]];
    for (let at = 0; at < chain.length && at < 32; at++) {
      if (at && graph.has(prototypes, chain[at])) return true;
      chain.push(...graph.membersOf(fields.values[fields.find(chain[at], Key.Prototype)]));
    }
    return false;
  }

  // Constructors

  override givePrototype(fn: number) {
    const { things } = this;
    this.each(
      this.valuesOf(fn, PROTOTYPE),
      prototype => (things.isPrototype[prototype] = +(things.type[prototype] !== Type.Instance)),
    );
    if ((this.flagsOf(fn) & (CONSTRUCTS | IS_CLASS)) !== CONSTRUCTS || this.fields.findOwn(fn, PROTOTYPE)) return;
    const prototype = things.add(Type.Prototype, 0, things.detail[fn], things.detail[fn]);
    this.write(prototype, CONSTRUCTOR, this.alone(fn), Store.Method);
    this.write(fn, PROTOTYPE, this.alone(prototype), Store.Method);
  }
  instanceOf(fn: number) {
    const { things } = this;
    if (!things.instance[fn]) {
      things.instance[fn] = things.add(Type.Instance, 0, fn, things.detail[fn]);
      this.write(things.instance[fn], Key.Prototype, this.read(fn, PROTOTYPE));
    }
    return things.instance[fn];
  }

  // Calls

  #invocationAt(frame: number, step: number): Invocation {
    const { code } = this;
    const flags = code[step + 2];
    const end = step + (code[step] >> 8) - (flags & Call.Method ? 1 : 0);
    const args: number[] = [];
    for (let at = step + 6; at < end; at++) args.push(this.#setOf(frame, code[at]));
    return {
      frame,
      step,
      flags,
      weight: code[step + 3],
      hops: { left: MAX_HOPS },
      callees: this.#setOf(frame, code[step + 4]),
      receivers: this.#setOf(frame, code[step + 5]),
      args,
      result: this.#setOf(frame, code[step + 1]),
    };
  }
  /** A call that a built-in makes. Returns the set of its results. */
  callFor(cause: Cause, callees: number, receivers: number, args: number[], flags = Call.Plain, rounds = 1) {
    if (callees === NOTHING || --cause.hops.left < 0) return NOTHING;
    const { frame, step, weight, hops } = cause;
    const result = this.graph.newSet();
    const call = { frame, step, flags, weight: weight * rounds, hops, callees, receivers, args, result };
    this.each(callees, callee => this.#invoke(callee, call));
    return result;
  }
  override callImplicitly(callees: number, receivers: number, args: number[], flags = Call.Plain) {
    return this.callFor({ frame: 0, step: 0, weight: CERTAIN, hops: { left: 1 } }, callees, receivers, args, flags);
  }
  #invoke(callee: number, call: Invocation) {
    const { graph } = this;
    const type = this.things.type[callee];
    graph.spend(4 + call.args.length);
    if (call.flags & Call.Super) graph.watch(call.receivers, Rule.Instance, call.result, 0, 0);
    if (type === Type.Function) this.#enter(callee, call);
    else if (call.flags & Call.Super) return;
    else if (type === Type.Builtin || type === Type.Bound) this.builtins.invoke(callee, call);
    else if (!KIND_OF[type]) {
      graph.add(call.result, Type.Unknown);
      for (const arg of call.args) this.escape(arg);
    } else if (type === Type.Holder) this.#invoke(Type.Unknown, call);
  }
  #hasOwnFrame(fn: number, call: Invocation) {
    const { code } = this;
    const summary = this.things.detail[fn];
    const length = code[summary + Header.Length];
    const generic = code[summary + Header.Generic];
    if (!call.frame || this.frames.words[call.frame + Frame.Summary] === summary) return false;
    if (length > this.#spare || this.graph.sizeOf(call.callees) > MAX_GENERIC_CALLEES) return false;
    const depth = this.#depthOf(call.frame);
    const isParent =
      call.flags & Call.Super ||
      (code[summary + Header.Initializes] &&
        this.fields.find(fn, PROTOTYPE) &&
        !(call.flags & (Call.New | Call.Method)));
    if (isParent) return depth < MAX_DEFINING_DEPTH && length <= MAX_CONSTRUCTOR_LENGTH;
    if (
      call.flags & Call.New ||
      (call.flags & Call.Method && code[summary + Header.UsesThis] && generic !== Generic.Defines)
    )
      return false;
    return length <= MAX_GENERIC_LENGTH[generic] && depth < (generic === Generic.Defines ? MAX_DEPTH + 2 : MAX_DEPTH);
  }
  #enter(fn: number, call: Invocation) {
    const { code, graph } = this;
    const flags = this.flagsOf(fn);
    if (call.flags & Call.New ? !(flags & CONSTRUCTS) : flags & IS_CLASS) return;
    const summary = this.things.detail[fn];
    const isOwn = this.#hasOwnFrame(fn, call);
    if (isOwn) this.#spare -= code[summary + Header.Length];
    const frame = isOwn ? this.#newFrame(fn, this.#depthOf(call.frame) + 1) : this.#sharedFrame(fn);
    const pass = (local: number, set: number) =>
      isOwn ? this.#define(frame, local, set) : graph.flow(set, this.#setOf(frame, local));
    const at = this.calls.take(CallWord.Count);
    const { words } = this.calls;
    words[at + CallWord.Caller] = call.frame;
    words[at + CallWord.Callee] = frame;
    words[at + CallWord.Weight] = call.weight;
    words[at + CallWord.Callees] = call.callees;

    const { args } = call;
    const parameters = code[summary + Header.Parameters];
    const isSpread = !!(call.flags & Call.Spread);
    for (let n = 0; n < parameters && (isSpread || n < args.length); n++)
      pass(Local.Parameters + n, isSpread ? this.get(args[0], keyOfIndex(n)) : args[n]);
    if (code[summary + Header.HasArguments]) this.#passList(this.#setOf(frame, Local.Arguments), call, 0);
    if (code[summary + Header.RestFrom])
      this.#passList(this.#setOf(frame, Local.Rest), call, code[summary + Header.RestFrom]);

    if (!(call.flags & Call.New)) {
      // For a method, Rule.Bind only passes the receivers that have it.
      if (code[summary + Header.UsesThis] && (isOwn || !(call.flags & Call.Method))) pass(Local.This, call.receivers);
      if (code[summary + Header.ReturnsThis]) graph.watch(call.receivers, Rule.Filter, call.result, OBJECTS, 0);
      if (isOwn) this.#define(frame, Local.Result, call.result);
      else graph.flow(this.#setOf(frame, Local.Result), call.result);
    } else if (call.flags & Call.Super) {
      pass(Local.Target, call.receivers);
      if (!(flags & IS_CLASS)) pass(Local.This, call.result);
    } else {
      const instance = this.alone(this.instanceOf(fn));
      pass(Local.Target, this.alone(fn));
      pass(Local.This, instance);
      graph.flow(instance, call.result);
      if (!(flags & IS_CLASS)) graph.watch(this.#setOf(frame, Local.Result), Rule.Filter, call.result, OBJECTS, 0);
    }
  }
  #passList(list: number, { args, flags }: Invocation, from: number) {
    if (!(flags & Call.Spread)) return args.slice(from).forEach((arg, n) => this.set(list, keyOfIndex(n), arg));
    this.set(list, Key.Element, this.get(args[0], Key.Element));
    for (let n = 0; n < 4; n++) this.set(list, n, this.get(args[0], keyOfIndex(from + n)));
  }
}
