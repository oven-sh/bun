// Reduces the code of a function to the steps by which values flow through it. Their order means nothing to the solver,
// so this is where a variable is split by its assignments, and by what the branches before a use have found out.

import { FRAME_KEYS, VALUE } from "../../lower";
import { functionOf, IS_GENERATOR, IS_SYSTEM, type IrFunction, type IrInstr } from "../ir";
import { CAPTURES, Link } from "../lower";
import { areForecast } from "../packing";
import { placesOf, Scoped, type Place } from "./control";
import {
  ALL_KINDS,
  Call,
  CERTAIN,
  Generic,
  hashOfName,
  Header,
  Key,
  keyOf,
  keyOfEvent,
  keyOfIndex,
  keyOfPath,
  KINDS,
  Local,
  Step,
  Store,
  Type,
} from "./steps";

const MAX_PARAMETERS = 24;
const MAX_KEY_LENGTH = 80;
/** How many assignments before a join are looked at. */
const MAX_MERGED = 256;
/** Where the frame of a generator has what it yields. */
const YIELDED = CAPTURES + 8 * FRAME_KEYS.indexOf(VALUE);
/** A lowering takes this register first, for its "frame". */
const FRAME_REGISTER = 0;

const OBJECTS = KINDS.record | KINDS.array | KINDS.view | KINDS.other;
const TESTED_KINDS = new Map([
  ["string", KINDS.string],
  ["number", KINDS.number],
  ["boolean", KINDS.boolean],
  ["function", KINDS.function],
  ["object", OBJECTS | KINDS.nullish],
]);
const RESULTS = new Map<string, Type>();
for (const op of "is not seq leq lt le gt ge has instanceof delete".split(" ")) RESULTS.set(op, Type.Boolean);
for (const op of "tonumber count".split(" ")) RESULTS.set(op, Type.Number);
for (const op of "tostring concat typeof".split(" ")) RESULTS.set(op, Type.String);
for (const op of "catch native".split(" ")) RESULTS.set(op, Type.Unknown);

/** A local that is only made if something uses it. */
type Lazy = number | (() => number);
const force = (local: Lazy) => (typeof local === "number" ? local : local());
function lazily(make: () => number) {
  let local: number | undefined;
  return () => (local ??= make());
}

const systemNames = new Map<number, string>();
const nameOfSystem = (id: number) => systemNames.getOrInsertComputed(id, () => functionOf(id)?.name ?? "");

export class Summary {
  readonly words: number[] = new Array(Header.Steps).fill(0);
  readonly places: Place[];
  #fn: IrFunction;
  #names: Map<number, string> | undefined;
  #place: Place;
  #locals: number;
  /** By register: its only assignment, or null if it has several. */
  #definitions: (IrInstr | null | undefined)[];
  /** By register, for constants, cells and those with one assignment. */
  #fixed: (number | undefined)[];
  #cells = new Set<number>();
  #assigned = new Scoped<Lazy>();
  /** By local. */
  #narrowed = new Scoped<Lazy>();
  /** Steps without effects are made once. */
  #known = new Map<number, number>();
  #merges: [local: number, register: number, place: Place][] = [];
  /** The locals that depend on the arguments. */
  #given = new Set<number>();
  /** The locals whose values are made here or by a call, and not just read. */
  #made = new Set<number>();
  #generator: number = Local.Nothing;

  /** "names" gets the texts of the keys. "observe" gets the operands that stand for the result and the first arguments of each instruction, and for what it stores or passes first. */
  constructor(
    fn: IrFunction,
    names?: Map<number, string>,
    observe?: (instr: IrInstr, place: Place, result: number, operands: number[], stored?: number[]) => void,
  ) {
    this.#fn = fn;
    this.#names = names;
    this.places = placesOf(fn);
    this.#place = this.places[0];
    this.#definitions = new Array(fn.registers).fill(undefined);
    this.#fixed = new Array(fn.registers).fill(undefined);
    const parameters = this.#findDefinitions();
    this.#locals = Local.Parameters + parameters;
    for (let local = Local.Arguments; local < this.#locals; local++) this.#given.add(local);
    const [reassigned, ends] = this.#findVariables();
    if (fn.flags & IS_GENERATOR) this.#generator = this.#new(Type.Iterator, 0);

    for (const place of this.places) {
      this.#place = place;
      if (place.previous.length > 1) this.#merge(place, reassigned, ends);
      else if (place.rank) this.#narrow(place.previous[0], place);
      if (fn.flags & IS_SYSTEM && fn.name === "__system_supplierOf") {
        this.#supply(place);
        continue;
      }
      for (const instr of place.block.instrs) {
        const result = this.#translate(instr) ?? Local.Nothing;
        const operands = OBSERVED.has(instr.op)
          ? instr.args.slice(0, 2).map(register => this.#observed(register))
          : undefined;
        const values =
          instr.op === "object"
            ? instr.args
            : instr.op === "set" || instr.op === "call"
              ? instr.args.slice(2, 4)
              : undefined;
        const stored = areForecast ? values?.map(register => this.#observed(register)) : undefined;
        if (operands || stored) observe?.(instr, place, result, operands ?? [], stored);
        if (instr.dst < 0 || this.#cells.has(instr.dst)) continue;
        if (this.#definitions[instr.dst]) this.#fixed[instr.dst] = result;
        else this.#assigned.set(instr.dst, place, result);
      }
    }
    this.#completeMerges();
    const { words } = this;
    words[Header.Length] = words.length;
    words[Header.Id] = fn.id;
    words[Header.Flags] = fn.flags;
    words[Header.Locals] = this.#locals;
    words[Header.Parameters] = parameters;
  }

  // Registers

  /** Returns the number of parameters. */
  #findDefinitions() {
    let parameters = 0;
    for (const { block } of this.places)
      for (const instr of block.instrs) {
        if (instr.dst >= 0) this.#definitions[instr.dst] = this.#definitions[instr.dst] === undefined ? instr : null;
        if (instr.op === "argument") parameters = Math.max(parameters, instr.x + 1);
      }
    return Math.min(parameters, MAX_PARAMETERS);
  }
  /** Gives all cells of a variable one local. Returns the other registers that are assigned again, by rank, and where each rank ends. */
  #findVariables() {
    const reassigned: number[] = [];
    const ends: number[] = [];
    for (const { block } of this.places) {
      for (const { op, dst, args } of block.instrs) {
        const source = op === "mov" ? this.#definitions[args[0]] : undefined;
        if (source?.op === "runtime" && source.x === "cell") {
          this.#fixed[args[0]] = this.#fixed[dst] ??= this.#locals++;
          this.#cells.add(dst).add(args[0]);
        } else if (dst >= 0 && !this.#definitions[dst]) reassigned.push(dst);
      }
      ends.push(reassigned.length);
    }
    return [reassigned, ends];
  }
  #merge(place: Place, reassigned: number[], ends: number[]) {
    const end = ends[Math.max(place.previous[0].rank, place.rank - 1)];
    const start = Math.max(ends[place.dominator.rank], end - MAX_MERGED);
    if (start === end) return;
    for (const register of new Set(reassigned.slice(start, end))) {
      const before = this.#assigned.get(register, place.previous.at(-1)!);
      const other = this.#assigned.get(register, place.previous[0]);
      if (
        before !== undefined &&
        before === other &&
        place.previous.length === 2 &&
        place.previous[0].rank < place.rank
      ) {
        this.#assigned.set(register, place, before);
        continue;
      }
      const merged = lazily(() => {
        const local = this.#locals++;
        this.#merges.push([local, register, place]);
        if (this.#given.has(before as number) || this.#given.has(other as number)) this.#given.add(local);
        return local;
      });
      this.#assigned.set(register, place, merged);
    }
  }
  #completeMerges() {
    for (const [local, register, place] of this.#merges) {
      const sources = new Set<number>();
      for (const before of place.previous) {
        this.#place = before;
        const source = this.#operand(register);
        const test = this.#testBetween(before, place);
        sources.add(test?.tested === this.#unnarrowed(register) ? test.narrowed() : source);
      }
      for (const source of sources) this.#flow(local, source);
    }
    if (this.#given.has(Local.Result)) this.#isGeneric(Generic.Passes);
  }
  #unnarrowed(register: number) {
    const fixed = this.#fixed[register];
    if (fixed !== undefined) return fixed;
    const constant = this.#fn.constants[register];
    if (constant) return (this.#fixed[register] = this.#constant(constant.x));
    return force(this.#assigned.get(register, this.#place) ?? Local.Nothing);
  }
  #operand(register: number | undefined): number {
    if (register === undefined) return Local.Nothing;
    const local = this.#unnarrowed(register);
    if (local === Local.This) this.words[Header.UsesThis] = 1;
    return force(this.#narrowed.get(local, this.#place) ?? local);
  }
  /** The same without a step for a constant that only matters by its kind. */
  #observed(register: number) {
    const value = this.#fn.constants[register]?.x;
    if (value instanceof Link && value.name[0] !== "f") return Local.Nothing;
    return typeof value === "string" ? -Type.String : this.#operand(register);
  }
  /** The instruction that has computed it. */
  #source(register: number) {
    let instr = this.#definitions[register];
    for (let moves = 0; instr?.op === "mov" && moves < 4; moves++) instr = this.#definitions[instr.args[0]];
    return instr;
  }
  #text(register: number): string | undefined {
    const value = this.#fn.constants[register]?.x;
    return typeof value === "string" ? value : undefined;
  }
  #link(register: number) {
    const value = this.#fn.constants[register]?.x;
    return value instanceof Link ? value.name : "";
  }
  #keyOfName(name: string) {
    const key = keyOf(name);
    this.#names?.set(key, name);
    return key;
  }
  #key(register: number) {
    const value = this.#fn.constants[register]?.x;
    if (typeof value === "number") return keyOfIndex(value);
    if (typeof value === "string") return value === "__proto__" ? Key.Prototype : this.#keyOfName(value);
  }
  #constant(value: unknown): number {
    if (value === undefined || value === null) return -Type.Nullish;
    if (typeof value === "boolean") return -Type.Boolean;
    if (typeof value === "number") return -Type.Number;
    if (typeof value === "bigint") return -Type.BigInt;
    if (typeof value === "string")
      return value.length <= MAX_KEY_LENGTH && /^[a-z_$@~][\w$@:./-]*$/i.test(value)
        ? this.#once(Step.Text, this.#keyOfName(value))
        : -Type.String;
    if (!(value instanceof Link)) return Local.Nothing;
    const name = value.name.slice(1);
    if (value.name[0] === "f") return this.#once(Step.Function, +name);
    if (value.name[0] === "p") return name === "globalThis" ? -Type.Global : this.#global(name.split("."));
    return -Type.Unknown;
  }

  // Branches

  #narrow(from: Place, to: Place) {
    const test = this.#testBetween(from, to);
    if (test) this.#narrowed.set(test.tested, to, test.narrowed);
  }
  #testBetween({ block }: Place, to: Place) {
    const branch = block.instrs.at(-1);
    if (branch?.op !== "br" || to.block === block.handler) return;
    let holds = to.block === block.succs[0];
    let test = this.#source(branch.args[0]);
    if (test?.op === "not") {
      holds = !holds;
      test = this.#source(test.args[0]);
    }
    if (!test) return;
    const { op, args, x } = test;
    const only = (kinds: number) => (holds ? kinds : (ALL_KINDS & ~kinds) | KINDS.nullish);
    if (op === "is" && TESTED_KINDS.has(x)) return this.#test(Step.Filter, args[0], only(TESTED_KINDS.get(x)!));
    if (op === "instanceof" && holds) return this.#test(Step.InstanceOf, args[0], this.#operand(args[1]));
    const read = op === "call" || op === "seq" || op === "leq" ? this.#source(args[0]) : undefined;
    const name = read?.op === "get" ? this.#text(read.args[1]) : undefined;
    if (!name) return;
    if (op === "call")
      return name === "isArray" && args.length > 2 ? this.#test(Step.Filter, args[2], only(KINDS.array)) : undefined;
    const tag = this.#text(args[1]);
    if (tag && holds) return this.#test(Step.Tagged, read!.args[0], keyOf(name), keyOf(tag));
  }
  #test(step: Step, register: number, ...operands: number[]) {
    const tested = this.#unnarrowed(register);
    if (tested <= 0) return;
    // Only a few tests add up, since each makes the one before it.
    const count = this.#tests.get(tested) ?? 0;
    this.#tests.set(tested, count + 1);
    const before = (count < MAX_TESTS && this.#narrowed.get(tested, this.#place)) || tested;
    return { tested, narrowed: lazily(() => this.#derive(step, force(before), ...operands)) };
  }
  /** By local. */
  #tests = new Map<number, number>();

  // Steps

  #emit(step: Step, operands: number[]) {
    this.words.push(step | ((operands.length + 1) << 8));
    for (const operand of operands) this.words.push(operand);
  }
  #compute(step: Step, operands: number[]) {
    this.words.push(step | ((operands.length + 2) << 8), this.#locals);
    for (const operand of operands) this.words.push(operand);
    return this.#locals++;
  }
  #derive(step: Step, from: number, ...operands: number[]) {
    const local = this.#compute(step, [from, ...operands]);
    this.#depend(local, from);
    return local;
  }
  #depend(local: number, on: number) {
    if (local > 0 && this.#given.has(on)) this.#given.add(local);
  }
  #isGeneric(level: Generic) {
    this.words[Header.Generic] = Math.max(this.words[Header.Generic], level);
  }
  #once(step: Step, word: number) {
    const id = -(step * 2 ** 32 + (word >>> 0)) - 1;
    let local = this.#known.get(id);
    if (!local) this.#known.set(id, (local = this.#compute(step, [word])));
    return local;
  }
  #get(object: number, key: number, step = Step.Get) {
    const id = (object + Type.Global) * 2 ** 32 + (key >>> 0);
    let local = this.#known.get(id);
    if (local) return local;
    this.#known.set(id, (local = this.#compute(step, [object, key])));
    // Code that knows the name of a property is for a certain kind of object.
    if (key >= 0 || key === PROTOTYPE) this.#depend(local, object);
    return local;
  }
  #global(path: string[]) {
    return path.reduce((object, name) => this.#get(object, this.#keyOfName(name)), -Type.Global);
  }
  #flow(to: number, from: number): undefined {
    if (to <= 0 || !from || from === to) return;
    this.#emit(Step.Flow, [to, from]);
    this.#depend(to, from);
  }
  #new(type: Type, index: number, family = 0, local = this.#locals++) {
    this.#emit(Step.New, [local, type, index, Math.ceil(CERTAIN * this.#place.weight), family]);
    this.#made.add(local);
    return local;
  }
  #set(object: number, key: number, value: number, store = Store.Assign, odds = 1): undefined {
    this.#emit(Step.Set, [object, key, value, Math.ceil(CERTAIN * odds), store]);
    if (object === Local.This) this.words[Header.Initializes] = 1;
    if (this.#made.has(object)) this.#depend(object, value);
    else if (this.#given.has(object) && (key === Key.Prototype || key === PROTOTYPE)) this.#isGeneric(Generic.Defines);
  }
  #copy(object: number, source: number) {
    this.#emit(Step.Copy, [object, source]);
    this.#depend(object, source);
    return object;
  }
  #invoke(flags: number, operands: number[]) {
    const result = this.#compute(Step.Call, [flags, Math.ceil(CERTAIN * this.#place.weight), ...operands]);
    if (flags & Call.Method) for (const operand of operands) this.#depend(result, operand);
    this.#made.add(result);
    return result;
  }

  // Instructions

  /** Returns the operand for its result. */
  #translate(instr: IrInstr): number | undefined {
    const { op, args, x, index } = instr;
    switch (op) {
      case "const":
        return this.#constant(x);
      case "mov":
        return this.#fixed[args[0]] === Local.This ? Local.This : this.#operand(args[0]);
      case "param":
        return x ? Local.This : Local.Self;
      case "target":
        return Local.Target;
      case "argument":
        return x < MAX_PARAMETERS ? Local.Parameters + x : -Type.Unknown;
      case "rest":
        return this.#arguments(x);
      case "listed":
        return this.#operand(args[0]);
      case "element":
        return this.#get(this.#operand(args[0]), Key.Element);
      case "closure": {
        const captures = args.map(register =>
          this.#cells.has(register) ? this.#unnarrowed(register) : this.#operand(register),
        );
        const closure = this.#compute(Step.Closure, [x, ...captures]);
        for (const capture of captures) this.#depend(closure, capture);
        this.#made.add(closure);
        return closure;
      }
      case "lazy":
        if (typeof x === "number" && !this.#initialized.has(x)) {
          this.#initialized.add(x);
          this.#invoke(Call.Plain, [this.#once(Step.Function, x), Local.Nothing]);
        }
        return this.#variable(args[0]);
      case "load":
        if (this.#link(args[0])) return this.#variable(args[0]);
        if (args[0] === this.#fn.self) return this.#once(Step.Capture, (x - CAPTURES) / 8);
        return this.#cell(args[0], x);
      case "store":
      case "poke":
        return this.#store(args[0], x, this.#operand(args[1]));
      case "ret":
        // The others end a turn of a coroutine.
        if (
          this.#fn.blocks.at(-1)!.instrs[0]?.op === "resume" &&
          !this.#place.block.instrs.some(({ op }) => op === "frame")
        )
          return;
        if (this.#operand(args[0]) === Local.This) return void (this.words[Header.ReturnsThis] = 1);
        return this.#flow(Local.Result, this.#operand(args[0]));
      case "object":
        return this.#literal(instr);
      case "fields":
        return this.#setAll(this.#operand(args[0]), x.keys, args.slice(1), this.#place.odds);
      case "array":
        return this.#array(instr);
      case "push":
        return this.#set(this.#operand(args[0]), Key.Element, this.#operand(args[1]));
      case "get":
        return this.#read(args[0], args[1]);
      case "set":
        return this.#write(args, Store.Assign);
      case "member":
        return this.#write(args, [Store.Method, Store.Getter, Store.Setter][this.#fn.constants[args[3]]?.x ?? 0]);
      case "next":
        return this.#get(this.#operand(args[0]), Key.Each);
      case "binary":
        return this.#arithmetic(x, this.#observed(args[0]), this.#observed(args[1]));
      case "call":
      case "new":
        return this.#callOfLibrary(instr) ?? this.#call(instr);
      case "runtime":
        return this.#runtime(instr);
      default:
        return 0 - (RESULTS.get(op) ?? Type.None);
    }
  }
  /** The ids of the lazy variables that it has read. */
  #initialized = new Set<number>();
  /** The latest operand of "await". */
  #awaited = new Scoped<number>();

  #runtime({ x, args, dst, index }: IrInstr) {
    const first = () => this.#operand(args[0]);
    switch (x) {
      case "cell":
        this.#cells.add(dst);
        return this.#flow((this.#fixed[dst] ??= this.#locals++), first());
      case "declare":
        return this.#store(args[0], 0, this.#operand(args[1]));
      case "record":
        return this.#new(Type.Scope, index);
      case "create": {
        const prototype = this.#new(Type.Prototype, index);
        this.#set(prototype, Key.Prototype, first());
        return prototype;
      }
      case "instance":
        return this.#compute(Step.Instance, [first()]);
      case "prototype":
        return this.#get(first(), Key.Prototype);
      case "get_for":
        return this.#read(args[0], args[1]);
      case "clone":
        return this.#copy(this.#new(Type.Object, index), first());
      case "spread":
        return this.#copy(first(), this.#operand(args[1]));
      case "append":
        return this.#set(first(), Key.Element, this.#get(this.#operand(args[1]), Key.Each));
      case "iterate":
      case "take":
      case "arguments":
      case "spread_alone":
        return first();
      case "listed":
        return this.#arguments((this.#source(args[0])?.x ?? 0) + (this.#fn.constants[args[1]]?.x ?? 0));
      case "argument_at":
        return this.#get(this.#arguments(this.#source(args[0])?.x ?? 0), Key.Element);
      case "taken":
        return this.#get(first(), this.#key(args[1]) ?? Key.Element);
      case "shared_pattern":
      case "pattern":
        return -Type.RegExp;
      case "await":
      case "await_step":
        return void this.#awaited.set(0, this.#place, this.#operand(args[1]));
      case "awaited":
        return this.#get(this.#awaited.get(0, this.#place) ?? Local.Nothing, Key.Awaited);
      case "go_on":
        return this.#get(this.#operand(args[1]), Key.Awaited);
    }
  }

  #arguments(from: number) {
    const local = from ? Local.Rest : Local.Arguments;
    if (from) this.words[Header.RestFrom] = from;
    else this.words[Header.HasArguments] = 1;
    return this.#made.has(local) ? local : this.#new(Type.Arguments, 0, 0, local);
  }
  #variable(register: number) {
    const name = this.#link(register);
    const count = this.#locals;
    const variable = this.#once(Step.Variable, hashOfName(name));
    // It starts as a function.
    if (name[0] === "F" && variable === count) this.#flow(variable, this.#once(Step.Function, parseInt(name.slice(1))));
    return variable;
  }
  #store(base: number, offset: number, value: number) {
    if (this.#link(base)) return this.#flow(this.#variable(base), value);
    if (base === FRAME_REGISTER) return offset === YIELDED ? this.#set(this.#generator, Key.Element, value) : undefined;
    return this.#flow(this.#cell(base, offset), value);
  }
  #cell(base: number, offset: number) {
    const holder = this.#unnarrowed(base);
    return this.#cells.has(base) ? holder : this.#get(holder, Key.Named + offset, Step.Cell);
  }
  #literal({ x, args, index }: IrInstr) {
    const object = this.#new(Type.Literal, index, args.length ? hashOfName(x.keys.join()) : 0);
    this.#setAll(object, x.keys, args, 1);
    this.#born.set(object, this.#place.odds);
    return object;
  }
  /** The odds of the place that makes each literal. */
  #born = new Map<number, number>();
  #setAll(object: number, keys: (string | string[])[], values: number[], odds: number): undefined {
    keys.forEach((key, n) =>
      this.#set(object, this.#keyOfName(String(key)), this.#operand(values[n]), Store.Assign, odds),
    );
  }
  #array({ args, index }: IrInstr) {
    const isTuple = args.length > 0 && args.length <= Key.Indices;
    const array = this.#new(isTuple ? Type.Tuple : Type.Array, index);
    if (isTuple) args.forEach((register, n) => this.#set(array, n, this.#operand(register)));
    else {
      const elements = args.map(register =>
        args.length > MAX_TEXTS ? this.#observed(register) : this.#operand(register),
      );
      for (const element of new Set(elements)) this.#set(array, Key.Element, element);
    }
    return array;
  }
  #read(base: number, name: number) {
    const object = this.#operand(base);
    const key = this.#key(name);
    if (key !== undefined) return this.#get(object, key);
    const computed = this.#operand(name);
    const value = this.#derive(Step.GetComputed, object, computed);
    this.#depend(value, computed);
    return value;
  }
  #write(args: number[], store: Store): undefined {
    const object = this.#operand(args[0]);
    const value = this.#operand(args[2]);
    const key = this.#key(args[1]);
    const odds = Math.min(1, this.#place.odds / (this.#born.get(object) || 1));
    if (key !== undefined) return this.#set(object, key, value, store, odds);
    const computed = this.#operand(args[1]);
    if (store === Store.Assign && value > 0 && !this.#made.has(value)) store = Store.Transfer;
    this.#emit(Step.SetComputed, [object, computed, value, Math.ceil(CERTAIN * odds), store]);
    if (this.#made.has(object)) this.#depend(object, value);
    else if (this.#given.has(object) && this.#given.has(value)) this.#isGeneric(Generic.Defines);
  }
  #arithmetic(operator: string, left: number, right: number) {
    if (left === -Type.BigInt || right === -Type.BigInt) return -Type.BigInt;
    if (operator !== "+" || (left === -Type.Number && right === -Type.Number)) return -Type.Number;
    if (left === -Type.String || right === -Type.String) return -Type.String;
    const sum = this.#compute(Step.Add, [left, right]);
    this.#made.add(sum);
    return sum;
  }
  #call({ op, args, x }: IrInstr) {
    if (this.#defineMembers(args)) return this.#operand(args[2]);
    const operands = args.slice(0, 2 + MAX_PARAMETERS).map(register => this.#operand(register));
    const read = this.#source(args[0]);
    const name =
      read?.op === "get" && this.#operand(read.args[0]) === operands[1] ? this.#text(read.args[1]) : undefined;
    let flags = x?.spread ? Call.Spread : Call.Plain;
    if (
      x?.hasTarget ||
      (operands[2] === Local.This && (name === "call" || name === "apply")) ||
      (x?.isCounted && operands[1] === Local.This)
    )
      this.words[Header.Initializes] = 1;
    if (name && args.length > 2) this.#passEvent(name, this.#text(args[2]), operands);
    if (op === "new") flags |= x?.hasTarget ? Call.New | Call.Super : Call.New;
    const callee = name === "call" || name === "apply" ? operands[1] : name ? Local.Nothing : operands[0];
    if (this.#given.has(callee)) this.#isGeneric(Generic.Passes);
    const defines = name ? DEFINERS.has(name) : this.#source(args[4])?.x?.keys?.includes("enumerable");
    if (defines && this.#given.has(operands[2])) this.#isGeneric(Generic.Defines);
    return name && op === "call"
      ? this.#invoke(flags | Call.Method, [...operands, keyOf(name)])
      : this.#invoke(flags, operands);
  }
  /** Goes straight from emit("name", ...) to on("name", listener). The code of an emitter mixes all of them. */
  #passEvent(method: string, event: string | undefined, operands: number[]) {
    if (event === undefined) return;
    const [, emitter, , ...args] = operands;
    if (method === "emit") this.#invoke(Call.Plain, [this.#get(emitter, keyOfEvent(event)), emitter, ...args]);
    else if (LISTENS.has(method) && args.length) {
      this.#set(emitter, keyOfEvent(event), args[0]);
      this.#invoke(Call.Plain, [-Type.Unknown, Local.Nothing, args[0]]);
    } else return;
    operands.length -= args.length;
  }
  /** A transpiled class is f(constructor, [{ key, value }, ...], [the same for static members]). They are too many for one set. */
  #defineMembers(args: number[]) {
    let isClass = false;
    for (let n = 3; n < args.length && n < 5; n++) {
      const list = this.#definitions[args[n]];
      if (list?.op !== "array") continue;
      for (const element of list.args) {
        const member = this.#definitions[element];
        if (member?.op !== "object" || member.x.keys[0] !== "key" || !MEMBERS.has(member.x.keys[1])) break;
        if (this.#source(member.args[1])?.op !== "closure" && !this.#link(member.args[1]) && !isClass) break;
        isClass = true;
        const key = this.#key(member.args[0]);
        const holder = n === 3 ? this.#get(this.#operand(args[2]), PROTOTYPE) : this.#operand(args[2]);
        for (let at = 1; at < member.args.length && key !== undefined; at++)
          this.#set(holder, key, this.#operand(member.args[at]), MEMBERS.get(member.x.keys[at]));
      }
    }
    return isClass;
  }

  // The system library provides its modules and globals by name. Here they are all members of the global object.

  #callOfLibrary({ args, x }: IrInstr) {
    const helper = this.#link(args[0]);
    if (helper === "pnewGenerator" || helper === "pnewAsyncGenerator") return this.#generator;
    if (helper === "psloppyThis" || helper === "ptoKey" || helper === "piteratorResult") return this.#operand(args[2]);
    if (helper === "pnameFunction") return this.#operand(args[2]);
    if (helper === "pprototypeToExtend") return this.#get(this.#operand(args[2]), PROTOTYPE);
    if (helper === "pimported") return this.#read(args[2], args[3]);
    const name = args.length > 2 ? this.#text(args[2]) : undefined;
    if (name === undefined) return;
    if (helper === "preadGlobal") return this.#global([name]);
    if (helper === "p__module" || helper === "pnamespaceOf")
      return this.#global([name.includes(":") ? name : "node:" + name]);
    if (!(this.#fn.flags & IS_SYSTEM) || !x?.known) return;
    const callee = nameOfSystem(x.known.id);
    if (callee === "__system_provided") return this.#get(-Type.Global, keyOfPath(name));
    if (callee === "__system_provide") return this.#provide(name, this.#operand(args[3]), Store.Assign);
    if (callee === "__system_provideLazily") return this.#provide(name, this.#operand(args[3]), Store.Getter);
  }
  #provide(name: string, value: number, store: Store) {
    this.#set(-Type.Global, keyOfPath(name), value, store);
    return Local.Nothing;
  }
  /** A case of the switch that loads the file for a name. */
  #supply({ block }: Place) {
    const test = block.instrs.at(-2);
    const name = test?.op === "seq" && this.#text(test.args[1]);
    const load = name && block.succs[0]?.instrs.find(instr => instr.op === "call");
    if (load) this.#provide(name, this.#operand(load.args[0]), Store.Getter);
  }
}

const LISTENS = new Set(["on", "once", "addListener", "prependListener", "prependOnceListener"]);
const MAX_TESTS = 16;
const MAX_TEXTS = 40;
const PROTOTYPE = keyOf("prototype");
const DEFINERS = new Set(["defineProperty", "defineProperties", "setPrototypeOf", "assign"]);
const MEMBERS = new Map([
  ["value", Store.Method],
  ["get", Store.Getter],
  ["set", Store.Setter],
]);
/** The instructions for which there are predictions. */
const OBSERVED = new Set(
  "get set has fields call new br not is seq leq binary lt le gt ge tonumber tostring next runtime".split(" "),
);

/** The summaries of some functions, one after the other, and the names of their keys. */
export function summarize(ids: Iterable<number>) {
  const names = new Map<number, string>();
  const summaries = Array.from(ids, id => new Summary(functionOf(id)!, names).words);
  const words = new Int32Array(new SharedArrayBuffer(4 * summaries.reduce((sum, { length }) => sum + length, 0)));
  let at = 0;
  for (const summary of summaries) {
    words.set(summary, at);
    at += summary.length;
  }
  return { words, keys: Int32Array.from(names.keys()), names: JSON.stringify([...names.values()]) };
}
export type Summaries = ReturnType<typeof summarize>;
