// Runs one instruction of a stretch while it is compiled, and leaves steps for what only a run can tell.

import type { Reg } from "../../lower";
import { RUNTIME } from "../../runtime";
import { HIDDEN, PRIVATE } from "../../scope";
import type { RegInstr } from "../../ssa";
import { BITWISE } from "../../types";
import type { Surroundings } from "../emit";
import { MAY, type Known } from "../facts";
import { ANY, BOOL, INT, INTEGER, NUMBER, OBJECT, OTHER, STRING, within, WORD, type Block, type Flow } from "../flow";
import { isLoopHead } from "../inlining";
import { CAPTURES, HOLE, Link, VARIABLES } from "../lower";
import { FIRST_FUNCTION } from "../outline";
import { FINDS_CLOSURE, RUNS_CODE, type Facts } from "../profile";
import { isLiteral } from "../scalars";
import { SEEN } from "../seen";
import type { Key, Origin, Real, State, Step, Term } from "./state";
import { areSame, Computed, Constant, numberOf, Virtual } from "./state";

/** What the emitter knows. Its facts and kinds are only guesses. */
export interface Advisor extends Pick<Surroundings, "otherFunction" | "sourceOf"> {
  /** A stretch does not look out for a time limit. */
  mayLoop(head: Block): boolean;
  /** Whether a stretch may stand for the instruction. */
  allows(i: RegInstr, isOuter: boolean): boolean;
  /** Whether the usual code has the value of that register of the outer function. */
  hasValue(r: Reg): boolean;
  /** Whether it has the fields of that register in variables, given a literal of its own or of the callee. */
  hasScalars(r: Reg): boolean;
  /** Whether the usual code makes that instance twice, to pack it, and a stretch only once. */
  savesCopy(v: Virtual): boolean;
  /** Whether the usual code fills it in a constructor that meets the shapes of several classes. A stretch knows which it has. */
  savesMisses(v: Virtual): boolean;
  /** Whether few calls of its function get there. Only a profile can tell. */
  isRare(flow: Flow, block: Block): boolean | undefined;
  /** The name that a constant is, if it is no index. */
  nameOf(x: unknown): string | undefined;
  factsOf(origin: Origin, key: string): Facts | undefined;
  /** As bits of SEEN, or 0. */
  kindsOf(origin: Origin, operand: number): number;
  /** Whether a computed key is likely to be an index. */
  seemsIndex(origin: Origin): boolean;
  /** It may be a method of one of those classes. */
  calleeOf(origin: Origin, classes?: number[], isOfReceiver?: boolean): Facts | undefined;
  /** The `f` of `f.call()` or `f.apply()`. */
  forwardedBy(origin: Origin): Facts | undefined;
  /** The first of those classes whose prototype seems to have the key. */
  ownerOf(classes: number[], key: string): number | undefined;
  /** The facts of a read that runs a getter of one of those classes. */
  getterOf(classes: number[], key: string): Facts | undefined;
  /** The built-in that a call is likely to have, if that has a fast path without effects. */
  builtinOf(origin: Origin, link: string | undefined, count: number): string | undefined;
}

/** These are thrown if the usual code would throw, and if a stretch cannot have the instruction. */
export const [FAILS, IS_BEYOND] = [Symbol(), Symbol()];
const [MAX_DEPTH, MAX_FIELDS, MAX_SOURCE] = [8, 16, 3000];
const UNDEFINED = new Constant(undefined);
const linked = (name: string) => new Constant(new Link(name));
const linkIn = (v: Term) => (v instanceof Constant && v.x instanceof Link ? v.x.name : undefined);
const functionIn = (v: Term): number | undefined =>
  v instanceof Virtual
    ? v.kind === "closure"
      ? v.origin.i.x
      : undefined
    : linkIn(v)?.[0] === "f"
      ? +linkIn(v)!.slice(1)
      : undefined;
/** The tests of "is" that each passes. */
const TESTS = {
  literal: ["object", "%object", "%record"],
  instance: ["object", "%object", "%record"],
  array: ["object", "%object", "%array", "%list", "%indexed"],
  closure: ["function", "%object"],
};
const ALL_TESTS = new Set([
  ...Object.values(TESTS).flat(),
  ..."undefined %nullish boolean number string symbol bigint".split(" "),
]);
/** Enough for what is done with the length of an array. */
const FOLDS: Record<string, (a: number, b: number) => number | boolean> = {
  "lt": (a, b) => a < b,
  "le": (a, b) => a <= b,
  "gt": (a, b) => a > b,
  "ge": (a, b) => a >= b,
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
};
const hasKeys = (v: Term): v is Virtual => v instanceof Virtual && (v.kind === "literal" || v.kind === "instance");
const isArray = (v: Term): v is Virtual => v instanceof Virtual && v.kind === "array";
/** The others are slots of built-ins. */
const isOrdinary = (key: string) => !key.startsWith(HIDDEN) || key.startsWith(PRIVATE);

function must(condition: unknown): asserts condition {
  if (!condition) throw IS_BEYOND;
}
const real = (v: Term) => (must(!(v instanceof Virtual)), v as Real);

export class Evaluator {
  origin!: Origin;

  constructor(
    public state: State,
    public advisor: Advisor,
  ) {}

  /** A step with a name is only taken once for the same operands. */
  #step(kind: Step["kind"], operands: Term[], type = 0, x?: unknown, name?: string | number) {
    const { known, piece } = this.state;
    const spell = (v: Real) =>
      v instanceof Computed ? numberOf(v) : [typeof v.x, linkIn(v) ?? String(v.x), Object.is(v.x, -0)];
    const key = name === undefined ? "" : JSON.stringify([kind, name, ...operands.map(real).map(spell)]);
    if (known.has(key)) return known.get(key)!;
    const result = new Computed(type);
    piece.steps.push({ kind, origin: this.origin, operands: operands.map(real), x, result });
    return (key && known.set(key, result), result);
  }
  #operation(operands: Term[], name?: string, type = this.#type) {
    return this.#step("operation", operands, type, undefined, name);
  }
  get #type() {
    return this.origin.flow.resultOf(this.origin.i) || ANY;
  }
  #expect(v: Real, expected: Constant) {
    return (this.#step("same", [v, expected], 0, undefined, ""), expected);
  }
  #make(kind: Virtual["kind"], fields: [Key, Term][], parents?: Real[]) {
    must(fields.length <= MAX_FIELDS);
    const made = new Virtual(kind, this.origin, parents);
    return (this.state.made++, (made.fields = new Map(fields)), made);
  }
  noteEdge(to: Block) {
    this.#step("edge", [], 0, to);
  }
  operand(n: number): Term {
    const [{ flow, registers }, r] = [this.state.frame, this.origin.i.args[n]];
    const constant = flow.constants[r];
    if (constant) return new Constant(constant.x, constant.op === "word" ? WORD : undefined);
    if (registers.has(r)) return registers.get(r)!;
    must(this.state.frames.length === 1 && this.advisor.hasValue(r));
    return this.#step("register", [], flow.types[r] || ANY, r, r);
  }
  truthOf(v: Term) {
    if (v instanceof Virtual) return (must(v.kind in TESTS), true);
    if (v instanceof Constant && v.x !== HOLE && (!linkIn(v) || functionIn(v))) return !!v.x;
  }
  #guard(v: Term, known?: Known) {
    if (!known) return;
    if (!(v instanceof Virtual)) return void this.#step("guard", [v], 0, known, JSON.stringify(known));
    if (v.kind === "closure") return must(known.functions?.includes(v.origin.i.x));
    must(v.kind in TESTS && known.may & MAY.object);
    v.guards.set(JSON.stringify(known), known);
  }
  /** Ends the instruction of the last frame. */
  #finish(result: Term | void) {
    const { frame } = this.state;
    const { dst, guards } = frame.block.instrs[frame.position++];
    if (result) (this.#guard(result, guards?.result), frame.registers.set(dst, result));
  }
  /** Any instruction but a jump or a branch. A call only begins its frame. */
  run() {
    const [{ frames }, { i }] = [this.state, this.origin];
    const [args, depth] = [i.args.map((_, n) => this.operand(n)), frames.length];
    if (i.op === "ret") return this.#return(args[0]);
    const result = this.#resultOf(i, args);
    if (isLiteral(i)) this.#discount(result!, this.origin.flow);
    if (frames.length === depth) this.#finish(result);
  }
  /** Nothing is saved by an object that the usual code does not make either. */
  #discount(v: Term, maker: Flow) {
    const { state, advisor, origin } = this;
    const isPlain = v instanceof Virtual && v.origin.flow === maker && isLiteral(v.origin.i) && !v.adders.size;
    if (!isPlain || state.frames.length > 1 || !advisor.hasScalars(origin.i.dst)) return;
    // The results of an iterator that is not made still tell that its loop gains.
    if (!state.frame.registers.values().some(other => other instanceof Virtual && other.kind === "instance"))
      state.made--;
  }
  #resultOf(i: RegInstr, args: Term[]): Term | void {
    const [a, b, c] = args;
    switch (i.op) {
      case "const":
        return new Constant(i.x);
      case "word":
        return new Constant(i.x, WORD);
      case "mov":
        return a;
      case "param":
      case "argument":
      case "target":
      case "count":
      case "many":
      case "rest":
        return this.#given(i);
      case "undisturbed":
        return (this.#needUndisturbed(), new Constant(true));
      case "advance":
        return a instanceof Constant ? new Constant(a.x + 1, WORD) : this.#operation(args);

      case "not":
        return this.truthOf(a) === undefined ? this.#operation(args) : new Constant(!this.truthOf(a));
      case "is":
        return this.#is(a, i.x);
      case "seq":
        return this.#equals(a, b);
      case "leq":
        return this.#operation(args);
      case "tonumber":
        return this.#number(a, 0);
      case "lt":
      case "le":
      case "gt":
      case "ge":
        return this.#arithmetic(i.op, args, BOOL);
      case "binary":
        // That is how a transpiler converts the key of a field. Any other string may be owned until the addition disowns it.
        if (i.x === "+" && a instanceof Constant && a.type === STRING && b instanceof Constant && b.x === "") return a;
        return this.#arithmetic(i.x, args, BITWISE.has(i.x) ? INT : within(this.#type, INTEGER) ? this.#type : NUMBER);
      case "instanceof":
        return this.#instanceOf(a, real(b));
      case "has":
        return (must(!i.x), this.#has(a, this.#nameOf(b)));
      case "nonnull":
        return void (a.type & OTHER && this.#operation(args, "nonnull"));

      case "object": {
        const isName = (key: unknown) => typeof key === "string" && this.advisor.nameOf(key) && !key.startsWith(HIDDEN);
        must(i.x.keys.every(isName) && new Set(i.x.keys).size === args.length);
        return this.#make(
          "literal",
          args.map((v, n) => [i.x.keys[n], v]),
        );
      }
      case "array":
        must(!i.x && !args.some(v => v instanceof Constant && v.x === HOLE));
        return this.#make("array", [...args.entries()]);
      case "closure":
        return this.#make(
          "closure",
          args.map((v, n) => [CAPTURES + 8 * n, v]),
        );
      case "make":
        return this.#make(
          "record",
          args.map((v, n) => [VARIABLES + 8 * n, v]),
        );
      case "load":
        return this.#load(args, i.x);
      case "field":
        return this.#load(args, (b as Constant).x);
      case "lazy":
        return this.#operation(args, "lazy");
      case "store":
      case "put": {
        const offset = i.op === "put" ? (c as Constant).x : i.x;
        must(a instanceof Virtual && a.fields.has(offset));
        return void a.fields.set(offset, b);
      }
      case "get":
        if (this.state.frames.length === 1) this.state.reads.set(i.dst, linkIn(a) === "pglobalThis");
        return (this.#guard(a, i.guards?.subject), this.#get(a, b));
      case "set":
        if (isArray(a)) return this.#setElement(a, b, c);
        return this.#set(a, this.#nameOf(b), c, !!i.x);
      case "fields":
        return i.x.keys.forEach((key: unknown, n: number) => this.#set(a, this.advisor.nameOf(key), args[n + 1], true));
      case "call":
        return (this.#guard(b, i.guards?.receiver), this.#call(a, b, this.#argumentsOf(i, args.slice(2))));
      case "new":
        return this.#new(a, i.x.hasTarget ? b : undefined, this.#argumentsOf(i, args.slice(2)));
      case "push":
        must(!i.x && !(b instanceof Constant && b.x === HOLE));
        return this.#push(a, [b]);
      case "next":
        if (!(a instanceof Virtual)) return this.#ofList(args);
        must(isArray(a) && b instanceof Constant);
        return a.fields.get(b.x) ?? new Constant(HOLE);
      case "runtime":
        return this.#runtime(i.x, args);
    }
    throw IS_BEYOND;
  }
  #given({ op, x }: RegInstr) {
    must(this.state.frames.length > 1);
    const [f, self, target, ...args] = this.state.frame.given;
    if (op === "param") return x ? self : f;
    if (op === "argument") return args[x] ?? UNDEFINED;
    if (op === "rest") return this.#make("array", [...args.slice(x).entries()]);
    // With more arguments, that is a list.
    if (op === "many") return (must(args.length <= 4), new Constant(args.slice(x).length));
    return op === "target" ? target : new Constant(args.length);
  }
  #runtime(name: string, args: Term[]): Term | void {
    const [a, b, c] = args;
    switch (name) {
      case "cell":
        return this.#make("cell", [[VARIABLES, a]]);
      case "clone":
        return this.#spread(this.#make("literal", []), a);
      case "spread":
        must(a instanceof Virtual && a.kind === "literal" && c instanceof Constant && c.x === 0);
        return this.#spread(a, b);
      case "instance":
        return this.#instance(a);
      case "prototype":
        return functionIn(a) ? this.#step(name, args, OBJECT, undefined, "") : this.#operation(args, name);
      case "get_for": {
        const key = this.#nameOf(b);
        must(key && isOrdinary(key) && this.origin.i.node.type === "CallExpression" && c);
        return this.#step("lookup", [a], ANY, key, key);
      }
      // Only its first run gets here.
      case "use_function":
        throw FAILS;
      case "listed":
        if (isArray(a)) return a;
        must(a instanceof Constant && b instanceof Constant);
        return this.#make("array", [...args.slice(2 + b.x, 2 + a.x).entries()]);
      case "argument_at":
        must(isArray(a) || a instanceof Constant);
        return this.#element(isArray(a) ? [...a.fields.values()] : args.slice(2, 2 + a.x), b);
      case "spread_alone":
        return (must(isArray(a)), this.#needUndisturbed(), a);
      case "append":
        must(isArray(b));
        return (this.#needUndisturbed(), this.#push(a, [...b.fields.values()]));
      case "iterate":
      case "take":
        return isArray(a) ? (this.#needUndisturbed(), a) : this.#ofList(args);
      case "taken":
        return isArray(a) && b instanceof Constant ? (a.fields.get(b.x) ?? UNDEFINED) : this.#ofList(args);
      case "close":
        return isArray(a) ? UNDEFINED : this.#ofList(args);
    }
    throw IS_BEYOND;
  }
  #push(list: Term, values: Term[]) {
    must(isArray(list) && list.fields.size + values.length <= MAX_FIELDS);
    for (const v of values) list.fields.set(list.fields.size, v);
  }
  #element(elements: Term[], index: Term) {
    this.state.picked++;
    if (!(index instanceof Constant)) {
      const type = elements.reduce((all, { type }) => all | type, 0);
      return (must(type && index.type & NUMBER), this.#step("element", [index, ...elements], type));
    }
    must(typeof index.x === "number" && Number.isInteger(index.x) && index.x >= 0 && index.x < MAX_FIELDS);
    return elements[index.x] ?? (this.#needUndisturbed(), UNDEFINED);
  }
  #setElement(list: Virtual, index: Term, v: Term) {
    this.state.hasFilled = true;
    must(index instanceof Constant && typeof index.x === "number");
    if (list.fields.has(index.x)) return void list.fields.set(index.x, v);
    must(index.x === list.fields.size);
    this.#needUndisturbed();
    this.#push(list, [v]);
  }
  #needUndisturbed() {
    this.#step("undisturbed", [], 0, undefined, "");
  }
  #ofList(args: Term[]) {
    must(within(this.advisor.kindsOf(this.origin, 0), SEEN.list) && args[0].type & OBJECT);
    return this.#operation(args);
  }

  // Tests and numbers

  #number(v: Term, operand: number) {
    if (within(v.type, NUMBER)) return v;
    if (v.type === BOOL) return this.#step("number", [v], INT);
    must(v.type & NUMBER && within(this.advisor.kindsOf(this.origin, operand), SEEN.number));
    return this.#step("number", [v], NUMBER, undefined, "");
  }
  #arithmetic(operator: string, args: Term[], type: number) {
    const [a, b] = args.map(this.#number, this);
    const fold = a instanceof Constant && b instanceof Constant && FOLDS[operator];
    return fold ? new Constant(fold(a.x, b.x)) : this.#step("arithmetic", [a, b], type);
  }
  #instanceOf(v: Term, f: Real) {
    if (!hasKeys(v)) {
      const answer = this.#step("instanceof", [v, f], BOOL, false, "");
      return v.type & OBJECT ? answer : this.#expect(answer, new Constant(false));
    }
    const answer = this.#step("instanceof", [this.#prototypeOf(v), f], BOOL, true, "heir");
    const isOwnClass = v.kind === "instance" && areSame(v.parents[0], f);
    const isForegone = isOwnClass || (v.kind === "literal" && linkIn(f) !== "pObject");
    return isForegone ? this.#expect(answer, new Constant(isOwnClass)) : answer;
  }
  #is(v: Term, test: string) {
    const kind = functionIn(v) ? "closure" : v instanceof Virtual && v.kind;
    if (kind) {
      must(kind in TESTS && ALL_TESTS.has(test));
      return new Constant(TESTS[kind as "array"].includes(test));
    }
    if (v instanceof Constant && !linkIn(v) && v.x !== HOLE && ALL_TESTS.has(test))
      return new Constant(test === "%nullish" ? v.x == null : typeof v.x === test);
    if (/^(undefined|%nullish)$/.test(test) && !(v.type & OTHER)) return new Constant(false);
    if (within(v.type, NUMBER) && ALL_TESTS.has(test)) return new Constant(test === "number");
    return this.#operation([v]);
  }
  #equals(a: Term, b: Term) {
    if (a instanceof Virtual || b instanceof Virtual) return new Constant(a === b);
    if ([a, b].some(v => within(v.type, NUMBER)) && [a, b].some(v => !(v.type & NUMBER))) return new Constant(false);
    if (!(a instanceof Constant && b instanceof Constant)) return this.#operation([a, b]);
    if (!linkIn(a) && !linkIn(b)) return new Constant(a.x === b.x);
    // Two links may be to the same object.
    return areSame(a, b) ? new Constant(true) : this.#operation([a, b]);
  }

  // Objects

  #nameOf(key: Term) {
    return key instanceof Constant ? this.advisor.nameOf(key.x) : undefined;
  }
  #load(args: Term[], offset: number) {
    const [holder] = args;
    if (!(holder instanceof Virtual)) return this.#operation(args, this.origin.i.op + offset);
    return (must(holder.fields.has(offset)), holder.fields.get(offset));
  }
  #instance(target: Term, ...last: number[]) {
    const found = this.#step("lookup", [target], ANY, "prototype", "prototype");
    const prototype = this.#step("record", [found], OBJECT, undefined, "");
    // That of a class is an ordinary object for good.
    const id = functionIn(target);
    if (id && this.advisor.sourceOf(id)?.classNode) found.isSure = prototype.isSure = true;
    const made = this.#make("instance", [], [real(target), prototype]);
    const heirs = this.state.frames.slice(1).filter(({ given }) => areSame(given[2], target));
    return ((made.classes = [...heirs.map(({ flow }) => flow.code.id), ...last]), made);
  }
  #prototypeOf(o: Virtual) {
    return o.parents[1] ?? linked("pObject.prototype");
  }
  /** Whether it is sure to inherit no such key. */
  #lacks({ kind }: Virtual, key: string) {
    return kind === "literal" && this.origin.flow.lowering.part.sealed && !(key in Object.prototype);
  }
  /** The guess is that it inherits no such key. */
  #has(o: Term, key: string | undefined) {
    must(hasKeys(o) && key && !key.startsWith(HIDDEN));
    if (!o.fields.has(key) && !this.#lacks(o, key)) {
      must(!(key in Object.prototype) && key !== "length" && key !== "lastIndex");
      // Where the key is spelled out, the test is likely to tell classes apart. A transpiler asks about any new field.
      const isSpelled = this.origin.flow.constants[this.origin.i.args[1]];
      must(o.kind === "literal" || !(isSpelled || this.advisor.ownerOf(o.classes, key)));
      this.#step("absent", [this.#prototypeOf(o)], 0, key, key);
    }
    return new Constant(o.fields.has(key));
  }
  #set(o: Term, key: string | undefined, v: Term, defines: boolean) {
    must(hasKeys(o) && key && isOrdinary(key) && key !== "lastIndex");
    const isPrivate = key.startsWith(HIDDEN);
    must(!isPrivate || defines !== o.fields.has(key));
    if (!o.fields.has(key)) {
      must(o.fields.size < MAX_FIELDS);
      if (!defines && !this.#lacks(o, key)) this.#step("addable", [this.#prototypeOf(o)], 0, key, key);
      o.adders.set(key, this.origin);
    }
    o.fields.set(key, v);
  }
  #spread(to: Virtual, from: Term) {
    to.isCopy = this.state.hasFilled = true;
    if (within(from.type, OTHER)) return to;
    must(hasKeys(from));
    for (const [key, v] of from.fields as Map<string, Term>) if (!key.startsWith(PRIVATE)) this.#set(to, key, v, true);
    return to;
  }
  #get(o: Term, index: Term): Term | void {
    const key = this.#nameOf(index);
    if (isArray(o)) {
      if (key === "length") return new Constant(o.fields.size);
      if (key === "push" || key === "slice")
        return this.#expect(
          this.#step("lookup", [linked("pArray.prototype")], ANY, key, key),
          linked("pArray.prototype." + key),
        );
      return this.#element([...o.fields.values()], index);
    }
    if (key === undefined) {
      must(within(index.type, NUMBER) || (index.type & NUMBER && this.advisor.seemsIndex(this.origin)));
      return this.#step("read", [o, index], this.#type, undefined, "");
    }
    if (within(o.type, OTHER)) throw FAILS;
    must(key && isOrdinary(key) && key !== "lastIndex");
    if (within(o.type, NUMBER) && !(key in Number.prototype))
      return this.#expect(this.#step("lookup", [linked("pNumber.prototype")], ANY, key, key), UNDEFINED);
    must(o.type & (OBJECT | STRING));
    if (hasKeys(o) && o.fields.has(key)) return o.fields.get(key);
    const getter = hasKeys(o) && this.advisor.getterOf(o.classes, key);
    const facts = getter || this.advisor.factsOf(this.origin, key);
    const holder = hasKeys(o) ? this.#prototypeOf(o) : real(o);
    // No facts tell of a getter for the length.
    const mayBeGetter = key === "length" && !getter && this.origin.i.node.type !== "CallExpression";
    must(holder === o || !(key.startsWith(HIDDEN) || mayBeGetter));
    const isOfGetter =
      facts && (facts.kinds & RUNS_CODE || (facts.claims! & RUNTIME.CLAIMS_ABOVE) === RUNTIME.CLAIMS_GETTER);
    // The forecast does not tell the exports of a CommonJS file from the getters of their members.
    if (isOfGetter && !facts.callee && key === "default" && holder === o)
      return this.#step("lookup", [o], ANY, key, key);
    if (isOfGetter) {
      must(!this.origin.i.guards?.subject && !key.startsWith(HIDDEN));
      const [f, id] = this.#callee(this.#step("getter", [holder], ANY, key, key), facts);
      return this.#enter(id, [f, o, UNDEFINED]);
    }
    if (functionIn(holder) && (key === "call" || key === "apply"))
      return this.#expect(this.#step("lookup", [holder], ANY, key, key), linked("pFunction.prototype." + key));
    if (!hasKeys(o)) return this.#step("read", [o, index], this.#type, undefined, "");
    if (this.#lacks(o, key)) return UNDEFINED;
    const found = Object.assign(this.#step("lookup", [holder], ANY, key, key), { holder });
    return o.kind === "literal" && !(key in Object.prototype) ? this.#expect(found, UNDEFINED) : found;
  }

  // Calls

  #argumentsOf({ x }: RegInstr, args: Term[]) {
    if (x.spread) return (must(isArray(args[0])), [...(args[0] as Virtual).fields.values()]);
    if (!x.isCounted) return args;
    must(args[4] instanceof Constant && args[4].x + x.more <= 4);
    return args.slice(0, args[4].x + x.more);
  }
  /** The function as it is then known, and its id. */
  #callee(f: Term, guess: Facts | undefined): [Term, number] {
    const id = functionIn(f);
    if (id) return [f, id];
    must(guess && guess.callee! >= FIRST_FUNCTION && f instanceof Computed && f.type & OBJECT);
    const isClosure = guess.kinds & FINDS_CLOSURE;
    this.#step("callee", [f], 0, guess, guess.callee + (isClosure ? "" : "!"));
    return [isClosure ? f : linked("f" + guess.callee), guess.callee!];
  }
  /** That is not so for a method of "super". */
  #isMethodOf(o: Virtual, f: Term) {
    return f instanceof Computed && f.holder === o.parents[1];
  }
  #call(f: Term, self: Term, args: Term[]): Term | void {
    if (linkIn(f) === "pFunction.prototype.call") {
      must(functionIn(self));
      return this.#enter(functionIn(self)!, [self, args[0] ?? UNDEFINED, UNDEFINED, ...args.slice(1)]);
    }
    if (linkIn(f) === "ppreparePrivate" || linkIn(f) === "phasPrivateField") {
      const [o, x] = args;
      must(hasKeys(o) && x instanceof Constant);
      if (linkIn(f) === "ppreparePrivate") return (must(x.x === false), UNDEFINED);
      return (must(this.#nameOf(x)), new Constant(o.fields.has(this.#nameOf(x)!)));
    }
    // A receiver is hardly ever a primitive, unless the profile says so.
    if (linkIn(f) === "psloppyThis" && args[0] instanceof Computed)
      throw this.advisor.isRare(this.origin.flow, this.origin.block) === false ? IS_BEYOND : FAILS;
    if (isArray(self) && linkIn(f) === "pArray.prototype.push") {
      this.state.hasFilled = true;
      return (this.#needUndisturbed(), this.#push(self, args), new Constant(self.fields.size));
    }
    if (isArray(self) && linkIn(f) === "pArray.prototype.slice") {
      const range = args.map(v => (must(v instanceof Constant && typeof v.x === "number"), (v as Constant).x));
      this.#needUndisturbed();
      return this.#make("array", [...[...self.fields.values()].slice(...range).entries()]);
    }
    const known = functionIn(f) ?? this.origin.i.x.known?.id;
    if (known) return this.#enter(known, [f, self, UNDEFINED, ...args]);
    const builtin = !(self instanceof Virtual) && this.advisor.builtinOf(this.origin, linkIn(f), args.length);
    if (builtin === "Array.isArray") {
      this.#expect(real(f), linked("p" + builtin));
      return args[0] instanceof Virtual
        ? this.#is(args[0], "%array")
        : this.#step("builtin", [self, ...args], BOOL, builtin);
    }
    if (builtin === "Number") {
      // What nothing is known of is more likely a string.
      must(within(args[0].type, NUMBER | BOOL) || this.advisor.kindsOf(this.origin, 2));
      return (this.#expect(real(f), linked("pNumber")), this.#number(args[0], 2));
    }
    if (builtin && args.every(v => v.type & NUMBER)) {
      this.#expect(real(f), linked("p" + builtin));
      const numbers = args.map(v => (within(v.type, NUMBER) ? v : this.#step("number", [v], NUMBER, undefined, "")));
      return this.#step("builtin", [self, ...numbers], /^(Math|String)\./.test(builtin) ? NUMBER : ANY, builtin);
    }
    const classes = [self, ...args].find(hasKeys)?.classes ?? [];
    const guess = this.advisor.calleeOf(this.origin, classes, hasKeys(self) && this.#isMethodOf(self, f));
    const { node, x } = this.origin.i;
    if (node.callee?.property?.name === "call" && !(guess?.callee! >= FIRST_FUNCTION)) {
      const [callee, id] = this.#callee(self, this.advisor.forwardedBy(this.origin));
      this.#expect(real(f), linked("pFunction.prototype.call"));
      return this.#enter(id, [callee, args[0] ?? UNDEFINED, UNDEFINED, ...args.slice(1)]);
    }
    const [callee, id] = this.#callee(f, guess ?? (x.isCounted ? this.advisor.forwardedBy(this.origin) : undefined));
    this.#enter(id, [callee, self, UNDEFINED, ...args]);
  }
  #new(f: Term, target: Term | undefined, args: Term[]) {
    const [callee, id] = this.#callee(real(f), this.advisor.calleeOf(this.origin));
    const source = this.advisor.sourceOf(id);
    must(source?.classNode || source?.takesThis);
    const self = source.classNode ? UNDEFINED : this.#instance(target ?? callee, id);
    this.#enter(id, [callee, self, target ?? callee, ...args]);
    this.state.frame.constructs = !source.classNode;
  }
  #enter(id: number, given: Term[]) {
    const isPromising = this.origin.i.op === "new" || given.some(v => v instanceof Virtual);
    const [{ frames }, flow] = [this.state, this.advisor.otherFunction(id, isPromising ? MAX_SOURCE : undefined)];
    must(flow && !flow.resume && !flow.lowering.runsOnce(flow.lowering.fn) && !isLoopHead(flow.blocks[0]));
    // A constructor that is called often constructs itself.
    const recurs = frames.filter(frame => frame.flow.code.id === id).length > +(this.origin.i.op === "new");
    must(frames.length < MAX_DEPTH && !recurs);
    frames.push({ flow, block: flow.blocks[0], position: 0, registers: new Map(), given });
  }
  #return(v: Term) {
    const { frames, frame } = this.state;
    must(frames.length > 1);
    if (frame.constructs && !(v instanceof Virtual && v.kind in TESTS))
      (must(!(v.type & OBJECT)), (v = frame.given[1]));
    frames.pop();
    const { flow, block, position } = this.state.frame;
    const i = block.instrs[position];
    this.origin = { flow, block, i };
    if (i.op === "call") this.#discount(v, frame.flow);
    if (i.op === "new" && hasKeys(v) && v.kind === "instance" && areSame(v.parents[0], frame.given[0]))
      ((v.construction = this.origin),
        (this.state.made += +(this.advisor.savesCopy(v) || this.advisor.savesMisses(v))));
    this.#finish(v);
  }
}
