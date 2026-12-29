// SSA with types and ownership to the low-level IR.
import { types } from "node:util";
import { allocatingInstances } from "./allocating";
import { Builders } from "./builders";
import { Chains } from "./chains";
import { isAppending, isFilledInLoop } from "./filling";
import { ownerOfCode, UNSEEN, type Frame, type FrameOwner } from "./frames";
import { hoist, hoistable } from "./hoisting";
import { hashOf, Image, STRING_TAG } from "./image";
import {
  ANY_NAME,
  keyOf,
  mayPassDense,
  mayStray,
  mayThin,
  type Arm,
  type Class,
  type Field,
  type Instance,
  type Step,
} from "./infer";
import { ingredients, Integers, isConversion, isMathCall, withOperators } from "./integers";
import { linearize, type Arrangement } from "./linearize";
import {
  add,
  and,
  atFrame,
  below,
  bitAnd,
  bitOr,
  bits,
  bitXor,
  call,
  choose,
  constant,
  declared,
  div,
  eq,
  flag,
  ge,
  goto,
  gt,
  int,
  label,
  le,
  likely,
  listSlot,
  loop,
  low,
  lt,
  mul,
  mulHigh,
  ne,
  NO,
  node,
  not,
  NOTHING,
  once,
  OOPS,
  or,
  parameter,
  RESUMES,
  ret,
  sar,
  select,
  seq,
  set,
  shl,
  shr,
  signed,
  slot,
  slotOf,
  sub,
  threw,
  toDouble,
  toInteger,
  umod,
  unlikely,
  unsigned,
  using,
  variable,
  when,
  wordsOf,
  YES,
  type Code,
  type Node,
  type Operand,
  type Procedure,
} from "./lir";
import { hasDirective } from "./lower";
import { NATIVES, OPERAND_KINDS } from "./natives";
import { isConstructor } from "./open/lower";
import { parameterOf, type Ownership } from "./ownership";
import { Patterns } from "./patterns";
import { ACTIONS, NEW, placeAt, places, TAIL_CALL } from "./places";
import { created, flagsOf, isVisible, measuredOperands, targets, written, type Plan, type Rep } from "./plan";
import {
  byteAt,
  bytesOf,
  CHARACTER_SIZE,
  characterAt,
  charactersOf,
  convert,
  DATA,
  EXTRA,
  hashOfBits,
  hasText,
  HEADER,
  IN_LINE,
  increase,
  INDICES,
  isInteger,
  isNonzero,
  isNumber,
  isReference,
  isSafe,
  LENGTH,
  lengthOf,
  load,
  local,
  max,
  min,
  native,
  newCell,
  newInArena,
  NO_INDEX,
  NOT_A_NUMBER,
  numberedLocal,
  place,
  plainStore,
  power,
  powerOfTwo,
  primitive,
  purify,
  quotient,
  recycle,
  remainder,
  reuseCell,
  setLeastCell,
  shaped,
  state,
  store,
  STRUCTS,
  tableGet,
  tagOf,
  toInt32,
  toNumber,
  unbox,
  zero,
  type Place,
} from "./primitives";
import { IS_FOR_STRESS, RUNTIME, sanitized } from "./runtime";
import { HIDDEN } from "./scope";
import { functionName, isHidden, MAKER, type Key } from "./snapshot";
import { base, isQuiet, type Block, type Instr } from "./ssa";
import { maskOfWords, masksOfValues } from "./stale";
import { DEEP } from "./tails";
import { seedOfInspector, TooWide } from "./tools";
import { Turns } from "./turns";
import * as T from "./types";
import { constantOf, isNever, type Type } from "./types";
import { complaintOf, OFFENDER, quotedNode } from "./wording";
import { HEAP_FIELDS } from "./words";

/** An expression without side effects. */
export interface Value {
  code: Node;
  rep: Rep;
  type: Type;
  /** The same value as an i64, where it has been guessed to be one. */
  integer?: Node;
}

const NUMBER_TAG = 5;
/** For the frames between two checks, and for the runtime. */
const STACK_RESERVE = 8 << 20;
/** What lies deeper is left to the collector. */
const MAX_DESTRUCTOR_DEPTH = 256;
export const OPERATORS: Record<string, (a: Node, b: Node) => Node> = {
  lt,
  le,
  gt,
  ge,
  min,
  max,
  "+": add,
  "-": sub,
  "*": mul,
  "/": div,
  "%": remainder,
  "&": bitAnd,
  "|": bitOr,
  "^": bitXor,
  "<<": shl,
  ">>": sar,
  ">>>": shr,
};
const DOUBLE = T.make(T.DOUBLE);
const HOLE: Value = { code: int(4), rep: "P", type: T.make(T.HOLE) };
/** The procedures that the runtime calls. */
export const ENTRIES = ["run", "set_globals"];
export const [INDEX, OTHER] = [variable("index"), variable("other")];
const MEMBER_REPS = ["B", "R", "i32", "N32", "i64", "N", "f64", "V"];
/** The values of this type that name the property. */
const spellings = (key: Key, t: Type) => [
  key,
  ...(typeof key === "string"
    ? [+key, undefined, null, true, false].filter(x => `${x}` === key && t.bits & ~T.STRING)
    : []),
];
const identifier = (name: string) => name.replace(/\W/g, "_").slice(0, 40);
export const nameOf = (f: Instance) =>
  (f.name ??= `${identifier(f.fn.name || (f.fn.node.parent?.left?.property?.name ?? "")).replace(/^(?=\d|$)/, "fn")}_js${f.id}`);
export function as(v: Value, rep: Rep) {
  // The conversion from 32 bits does not wait for the old contents of its register.
  const isNarrow = v.integer
    ? v.integer.op === "SExt32"
    : v.rep === "i64" && v.type.bits === T.INT && v.type.lo >= T.INT32.lo && v.type.hi <= T.INT32.hi;
  if (isNarrow && (rep === "f64" || rep === "V")) return convert(toDouble(low(v.integer ?? v.code)), "f64", rep);
  if (v.rep === "V" && rep === "N" && !v.integer && T.within(v.type, T.INT | T.UNDEF))
    return once(v.code, x => choose(likely(ne(x, 0)), convert(x, "V", "i64"), convert(int(0), "P", "N")));
  return v.integer ? convert(v.integer, "i64", rep) : convert(v.code, v.rep, rep);
}
const unguessed = (v: Value): Value => (v.integer ? { ...v, code: v.integer, rep: "i64" } : v);
export const argument = (n: number, rep: Rep) => shaped(rep, (kind, word) => parameter(`a${n}.${word}`, kind));
const pointerTo = (c: Class, code: Node): Value => ({ code, rep: "P", type: T.instanceOf(c) });
const addressOf = (p: Place) => add(p.base, p.offset);
const inBounds = (array: Value, index = INDEX) => below(index, lengthOf(array.code));
/** As in heap.h. */
function mayBeThin({ code }: Value) {
  const isNearEnd = (least: number, shift: number) =>
    and(ge(lengthOf(code), least), ge(add(INDEX, shr(lengthOf(code), shift)), lengthOf(code)));
  return or(isNearEnd(RUNTIME.MIN_THINNED, 7), isNearEnd(RUNTIME.MAX_PADDED / 4 + 1, 4));
}
const hasRoom = (array: Value, index: Node) => below(index, shr(load(EXTRA(array.code)), 2));
export const isRare = (f: Instance) => hasDirective(f.fn, "use rare");
const fails = (b: Block) =>
  b.instrs.some(i => i.arms.length === 1 && i.arms[0].target && isRare(i.arms[0].target)) ||
  !["jmp", "br", "ret"].includes(b.instrs[b.length - 1]?.op);
const isSmall = (x: Node) => (x.op === "SExt32" ? YES : eq(signed(low(x)), x));
/** Of a counter. One that can only pass one of the bounds takes one comparison. */
function staysSafe(type: Type, x: Node, step: Type) {
  if (type.lo >= -T.SAFE) return le(x, T.SAFE);
  if (type.hi <= T.SAFE) return ge(x, -T.SAFE);
  return Math.max(-step.lo, step.hi) <= 2 ? or(likely(isSmall(x)), isSafe(x)) : isSafe(x);
}
const IS_SMALL_KEY = below(add(INDEX, 2 ** 30), 2 ** 31);
const INDEX_AS_KEY = add(shl(INDEX, 1), 1);
const IS_STRAY = not(below(INDEX, 2 ** 32 - 1));
/** As in object.h. */
/** As in static_tier/object.h. */
const IS_LITERAL = 2;
const PROTO_SETTER = 32;
/** The word of that field in a `Description`. */
const IS_PRIMITIVE = 15;

export class Emitter {
  plan: Plan;
  image: Image;
  /** Classes that some code takes a second reference to, with one place where. They are left to the collector. */
  shared = new Map<Class, Instr | undefined>();
  /** The others are dropped by their owner. Known once all code is emitted. */
  unique = new Set<Class>();
  /** The classes of each flag that asks whether one of them is unique. */
  #questions = new Map<string, Class[]>();
  #globals = new Map<string, number>();
  #messages = new Map<string, number>();
  #messagesLength = 0;
  #stored?: Set<Class>;
  #tagSets = new Map<string, number>();
  #keys = new Map<Key, number>();
  /** Typed arrays of different types may share storage. */
  #aliased: boolean;
  protected instance!: Instance;
  protected instr!: Instr;
  #firstValue = 0;
  /** Set while the copy of a function that guesses integers is emitted. */
  #integers?: Integers;
  protected held = new Set<Instr>();
  #jumpedTo = new Set<Block>();
  #patterns: Patterns;
  #chained = new Set<Block>();
  #chains!: Chains;

  #turns?: Turns;
  #builders?: Builders;

  constructor(
    public ownership: Ownership,
    image = new Image(ownership.plan),
  ) {
    this.plan = ownership.plan;
    this.image = image;
    this.#patterns = Patterns.of(image);
    if (!this.plan.inference.snapshot.parts) this.#turns = new Turns(this.plan);
    setLeastCell(this.#turns ? 8 : 16);
    const typed = [...this.plan.tags.keys()].filter(c => c.kind === "typed" && c.name !== "Bytes");
    const buffers = typed.flatMap(c => [...new Set(c.statics.map(o => o.buffer))]);
    const reinterprets = this.plan.instances.some(f => f.fn.prelude && /^(viewOfBuffer|bufferOver)$/.test(f.fn.name));
    this.#aliased = reinterprets || new Set(buffers).size < buffers.length;
    const { plan } = this;
    if (plan.tags.size + 16 > 0xffff) throw new Error("unsupported: this many classes");
    const scalars = (rep: Rep, offset: number): { rep: Rep; offset: number }[] => {
      const c = plan.classOfRep(rep);
      if (!c) return [{ rep, offset }];
      const tag = { rep: "R", offset: offset + plan.layout(c).size };
      return [
        ...plan.inlineFields(c).flatMap(f => scalars(plan.fieldRep(f), offset + f.offset)),
        ...(rep[0] === "O" ? [tag] : []),
      ];
    };
    STRUCTS.clear();
    for (const { id } of plan.values) for (const rep of [`S${id}`, `O${id}`]) STRUCTS.set(rep, scalars(rep, 0));
  }

  // Values

  protected literal(value: unknown, isFirstValue = false): Value {
    const type = this.plan.inference.typeOf(value);
    const rep = this.plan.rep(type);
    if (rep === "i64" || rep === "B")
      return { code: shaped(rep, kind => constant(kind, +(value as number))), rep, type };
    if (typeof value === "number") return { code: convert(constant("d", value), "f64", rep), rep, type };
    const address = int(isFirstValue ? this.image.storedAddress(value) : this.image.address(value));
    return { code: STRUCTS.has(rep) ? load(place(rep, address, 0, "constant")) : address, rep, type };
  }
  protected typed(code: Node, type: Type, rep = this.plan.rep(type)): Value {
    const constant = constantOf(type);
    if (constant) return this.literal(constant.value);
    return { code: convert(code, rep, this.plan.rep(type)), rep: this.plan.rep(type), type };
  }
  protected variable(v: Instr) {
    // The instances of a function get the same names, and so share most of their trees.
    return numberedLocal(v.id - this.#firstValue, this.plan.rep(v.type));
  }
  #guessed(v: Instr) {
    if (!this.#integers!.guessed.has(v)) return variable(`d${v.id}`, "d");
    return declared(variable(`w${v.id}`, this.#integers!.small.has(v) ? "w" : "i"), "N");
  }
  #setGuessed(v: Instr, value: Node) {
    return set(this.#guessed(v), this.#integers!.small.has(v) ? low(value) : value);
  }
  protected value(v: Instr): Value {
    if (this.ownership.isRaw(v)) return { code: argument(1, "P"), rep: "P", type: v.type };
    if (this.#integers?.guessed.has(v)) {
      const integer = this.#integers.small.has(v) ? signed(this.#guessed(v)) : this.#guessed(v);
      return { ...this.typed(integer, this.#integers.numbers.has(v) ? DOUBLE : v.type, "i64"), integer };
    }
    if (this.#integers?.numbers.has(v)) return this.typed(this.#guessed(v), DOUBLE);
    if (this.#integers?.hits.has(v) && v.type.bits & T.DOUBLE && this.plan.rep(v.type) === "V")
      return { code: this.variable(v), rep: "V", type: T.make(T.DOUBLE) };
    if (this.#integers?.hits.has(v) && v.type.bits & T.INT && this.plan.rep(v.type) === "N")
      return { code: this.variable(v), rep: "N", type: v.type, integer: this.variable(v) };
    return v.op === "const" ? this.literal(v.x) : this.typed(this.variable(v), v.type);
  }
  protected hasVariable(v: Instr) {
    return !isNever(v.type) && !constantOf(v.type) && v.op !== "const" && !this.ownership.isRaw(v);
  }
  /** An empty object of the build has a class to itself. It may be the first node of a queue, and would never die as a constant. */
  #avoidsConstant(type: Type) {
    return !!constantOf(type) && type.cls[0]?.literalKeys?.length === 0 && this.plan.rep(type) === "P";
  }
  protected narrow(v: Value, type: Type): Value {
    if (v.rep === "P" && this.#avoidsConstant(type)) return { code: v.code, rep: "P", type };
    return v.rep === "P" && this.plan.valueClass(type) ? v : this.typed(v.code, type, v.rep);
  }
  #isSpecial(v: Value, code: number) {
    if (v.rep === "B") return code === 3 ? v.code : not(v.code);
    return STRUCTS.has(v.rep) ? eq(as(v, "P"), code) : eq(v.code, convert(int(code), "P", v.rep));
  }
  #isPresent(v: Value) {
    return v === HOLE ? NO : v.type.bits & T.HOLE ? not(this.#isSpecial(v, 4)) : YES;
  }
  #tagsOf(t: Type): number[] {
    const tags: number[] = [];
    for (let n = 0; n < 5; n++) if (t.bits & (1 << n)) tags.push(n);
    if (t.bits & T.NUMBER) tags.push(NUMBER_TAG);
    if (t.bits & T.STRING) tags.push(STRING_TAG);
    for (const c of t.cls) {
      const tag = this.plan.tags.get(c);
      if (tag) tags.push(tag);
    }
    return tags;
  }
  protected tagAt(p: Node) {
    return tagOf(p);
  }
  #tag(v: Value, absent = 0) {
    if (v.rep[0] === "O")
      return choose(eq(as(v, "P"), 8), constant("w", this.plan.tags.get(v.type.cls[0])!), low(as(v, "P")));
    return once(as(v, "V"), x => {
      const isSpecial = v.type.bits & ~(T.STRING | T.NUMBER | absent) ? below(x, 16) : NO;
      const [isNumeric, number] = [v.type.bits & T.NUMBER ? isNumber(x) : NO, constant("w", NUMBER_TAG)];
      if (!absent || !T.hasRef(v.type)) return choose(isNumeric, number, choose(isSpecial, low(x), this.tagAt(x)));
      // A receiver is seldom anything else.
      const hasTag = isSpecial === NO ? not(isNumeric) : isReference(x, isNumeric === NO ? "P" : "V");
      return choose(likely(hasTag), this.tagAt(x), isSpecial === NO ? number : choose(isNumeric, number, low(x)));
    });
  }
  /** A test that tells two disjoint parts of the value's type apart. */
  #test(v: Value, yes: Type, no: Type): Node {
    if (isNever(yes) || isNever(no)) return isNever(yes) ? NO : YES;
    const cost = (t: Type) => this.#tagsOf(T.filter(t, ~T.STRING, false)).length + (T.hasRef(t) ? 1.5 : 0);
    if (cost(no) < cost(yes)) return not(this.#test(v, no, yes));
    const tags = this.#tagsOf(yes);
    const immediate = tags
      .filter(tag => tag <= NUMBER_TAG)
      .map(tag => (tag < NUMBER_TAG ? this.#isSpecial(v, tag) : isNumber(v.code, v.rep)));
    if (tags[0] === 0 && tags[1] === 1 && (v.rep === "P" || v.rep === "V")) immediate.splice(0, 2, below(v.code, 2));
    const rest = tags.filter(tag => tag > NUMBER_TAG);
    if (!rest.length) return or(...immediate);
    if (v.rep[0] === "O") return or(...immediate, this.#isSpecial(v, 8));
    const isAmong = (rest: number[]) =>
      once(this.tagAt(as(v, "P")), tag => {
        if (rest.length > 1 && rest.at(-1)! - rest[0] === rest.length - 1) return below(sub(tag, rest[0]), rest.length);
        if (rest.length <= 3) return or(...rest.map(n => eq(tag, n)));
        if (!this.#tagSets.has(`${rest}`)) {
          const table = new Uint8Array(this.plan.tags.size + 16);
          for (const n of rest) table[n] = 1;
          this.#tagSets.set(`${rest}`, this.image.bytes(table));
        }
        return byteAt(this.#tagSets.get(`${rest}`)!, unsigned(tag));
      });
    const others = this.#tagsOf(no).filter(tag => tag > NUMBER_TAG);
    const matches = !others.length
      ? YES
      : others.length < Math.min(rest.length, 3)
        ? not(isAmong(others))
        : isAmong(rest);
    return or(...immediate, and(v.type.bits & ~T.STRING ? isReference(v.code, v.rep) : YES, matches));
  }
  protected isKind(v: Value, kind: string | T.Kind) {
    return this.#test(v, T.kindPart(v.type, kind, true), T.kindPart(v.type, kind, false));
  }
  /** Runs the code for the arm that the value belongs to. Arms with the same code share it. */
  #dispatch(v: Value, arms: Arm[], body: (arm: Arm, narrowed: Value) => Code): Code {
    const i = this.instr;
    const groups = new Map<Node, number[]>();
    const keyed: [Node, Node][] = [];
    const expected = new Set<number>();
    for (const arm of arms) {
      const tags = this.#tagsOf(arm.type);
      if (!tags.length) continue;
      const narrowed = this.narrow(v, arm.type);
      let code =
        arm.how === "trap"
          ? arm.error
            ? this.trap(arm.error)
            : native("dead_code")
          : arm.how === "host"
            ? seq(
                this.#call(
                  arm.target!,
                  [undefined, narrowed, i.args[2] && this.value(i.args[2]), this.value(i.args[1])],
                  i.op === "set" || i.op === "delete" ? this.#discard : undefined,
                ),
              )
            : isQuiet(i)
              ? when(
                  this.#refusesChange(arm, narrowed)?.[0] ?? NO,
                  i.args[2] && this.giveUp(this.value(i.args[2])),
                  body(arm, narrowed),
                )
              : seq(this.checkChange(arm, narrowed), body(arm, narrowed));
      if (arm.key !== undefined) {
        const key = this.value(i.args[1]);
        const isName = () =>
          unlikely(
            and(
              isReference(as(key, "V")),
              eq(this.index(key), NO_INDEX),
              arm.type.cls[0]?.kind === "typed" ? not(native("spells_number", as(key, "V"))) : YES,
            ),
          );
        keyed.push([
          arm.key === ANY_NAME
            ? T.hasRef(key.type)
              ? isName()
              : NO
            : or(...spellings(arm.key, key.type).map(x => this.equals(key, this.literal(x)))),
          code,
        ]);
        continue;
      }
      code = keyed.splice(0).reduceRight((rest, [test, then]) => when(test, then, rest), code);
      if (this.#isExpected(arm) && !(this.#expectsMember && arm.how === "named" && arms.some(a => a.how === "length")))
        expected.add(tags[0]);
      groups.get(code)?.push(...tags) ?? groups.set(code, tags);
    }
    const covered = [...groups.values()].flat().length;
    const checked = ["get", "set", "call", "new", "delete"].includes(i.op);
    const cases = [...groups].sort((a, b) => a[1].length - b[1].length);
    const partial = !covered || (!checked && covered < this.#tagsOf(v.type).length);
    const last = partial
      ? this.trap(`this receiver of a built-in${this.checking ? ` (${i.op} in ${this.instance.fn.name})` : ""}`)
      : cases.pop()![0];
    if (!cases.length) return last;
    const tag = this.#tag(v, checked ? T.NULLISH : 0);
    const isRemote = (n: number) => v.type.cls.some(c => c.host && this.plan.tags.get(c) === n);
    const isHolder = (n: number) => n !== STRING_TAG && expected.has(n) && !isRemote(n);
    const holders = [...groups].flatMap(([code, tags]): [Node, number[]][] => {
      const own = this.#expectsMember ? tags.filter(isHolder) : [];
      return own.length ? [[code, own]] : [];
    });
    if (
      (v.type.bits & T.NUMBER || v.type.cls.some(c => c.host)) &&
      holders.length &&
      holders.flatMap(([, tags]) => tags).length <= 4
    )
      return once(tag, n =>
        holders.reduceRight(
          (no, [yes, tags], at) => {
            const matches = or(...tags.map(t => eq(n, t)));
            return when(at === holders.length - 1 ? likely(matches) : matches, yes, no);
          },
          select(
            n,
            cases.filter(([, tags]) => !tags.every(isHolder)),
            last,
          ),
        ),
      );
    const favorites = expected.size <= 3 ? expected : expected.intersection(new Set([STRING_TAG]));
    const first = cases.filter(([, tags]) => tags.length <= 3 && tags.some(n => favorites.has(n)));
    const rest = cases.filter(found => !first.includes(found));
    // The length of a string takes so little code that it can be there twice.
    if (rest.length > 2 && arms.some(arm => arm.how === "length" && arm.type.bits & T.STRING && arm.key === undefined))
      for (const [code, tags] of groups)
        if (tags.length > 3 && tags.includes(STRING_TAG)) first.unshift([code, [STRING_TAG]]);
    return once(tag, n =>
      first.reduceRight((no, [yes, tags]) => when(or(...tags.map(t => eq(n, t))), yes, no), select(n, rest, last)),
    );
  }
  get #expectsMember() {
    return !!this.#integers?.members.has(this.instr);
  }
  /** Where many classes meet, most of them only arrive as far as inference can tell, and lack the member. */
  #isExpected({ type, how, steps, field }: Arm) {
    const [c] = type.cls;
    if (c ? !this.plan.allocated.has(c) : !(type.bits & T.STRING)) return false;
    const found = field ?? (steps?.[0] as { field?: Field })?.field;
    return found ? c?.has(found.key) || found.constructed : how === "element" || how === "length" || how === "call";
  }
  protected checkChange(arm: Arm, object: Value): Code {
    const [refuses, exists] = this.#refusesChange(arm, object) ?? [];
    const { op } = this.instr;
    const adds = op === "set" && arm.how !== "element" && exists !== YES;
    return (
      refuses &&
      when(unlikely(refuses), [
        adds && this.typeError(not(exists!), "Attempting to define property on object that is not extensible."),
        this.typeError(
          YES,
          op === "delete" || op === "pop" ? "Unable to delete property." : "Attempted to assign to readonly property.",
        ),
      ])
    );
  }
  #refusesChange(arm: Arm, object: Value): [refuses: Node, exists: Node] | undefined {
    const i = this.instr;
    const c = arm.type.cls[0];
    if (!c?.attributed || i.op === "copy" || !written(i, [arm]).some(([, slot]) => isVisible(slot))) return;
    if (c.kind === "typed" && arm.how === "element") return;
    const attributes = this.#attributes(object, c);
    const key = i.op === "set" || i.op === "delete" ? as(this.value(i.args[1]), "V") : 0;
    let exists = arm.how === "computed" ? native("reflect_has", object.code, key, 1) : NO;
    if ((arm.how === "element" && key) || i.op === "put")
      exists = seq(
        set(INDEX, this.index(this.value(i.args[1]))),
        choose(
          inBounds(object),
          this.#isPresent(this.#loadElement(object, c)),
          this.#isPresent(this.#spilled(object, c)),
        ),
      );
    // These have own properties that are no fields.
    const isPattern = c.proto === this.plan.inference.snapshot.realm.RegExp.prototype;
    const implicit = c.code && !c.singleton ? ["name", "length"] : isPattern ? ["lastIndex"] : [];
    if (c.code && !c.singleton && (isConstructor(c.code.fn) || c.code.fn.node.generator)) implicit.push("prototype");
    if (arm.field) exists = c.has(arm.field.key) ? YES : this.#isPresent(this.#loadField(object, arm.field));
    if (i.op === "delete" && implicit.length)
      exists = or(exists, ...implicit.map(name => this.equals(this.value(i.args[1]), this.literal(name))));
    const removes =
      arm.how === "length" && i.op === "set"
        ? seq(
            set(INDEX, this.index(this.value(i.args[2]))),
            c.sparse ? or(inBounds(object), below(INDEX, load(this.#farLength(object, c)))) : inBounds(object),
          )
        : i.op === "pop" && c.elements.type.bits & T.HOLE
          ? seq(
              set(INDEX, sub(lengthOf(object.code), 1)),
              and(inBounds(object), this.#isPresent(this.#loadElement(object, c))),
            )
          : +(/^(delete|pop|shift|truncate)$/.test(i.op) && i.x !== "changes");
    if (!key ? i.op !== "push" && i.op !== "put" : arm.how === "length") exists = YES;
    return [
      and(unlikely(ne(load(attributes), 0)), native("refuses_change", addressOf(attributes), key, exists, removes)),
      exists,
    ];
  }
  protected trap(what: string) {
    return native("sys_trap", this.image.address(what));
  }
  #unreachable() {
    return this.checking ? native("dead_code") : OOPS;
  }
  protected truthy(given: Value): Node {
    const v = unguessed(given);
    const { code, rep, type } = v;
    if (rep === "B" || rep === "i64") return ne(code, 0);
    if (!(type.bits & (T.NUMBER | T.STRING))) return this.#test(v, T.truthy(type, true), T.truthy(type, false));
    if (rep === "f64") return isNonzero(code);
    const isTrue = type.bits & T.BOOL ? this.#isSpecial(v, 3) : NO;
    if (rep === "N") return choose(isInteger(code), ne(code, 0), isTrue);
    const reference =
      type.bits & T.STRING ? or(type.cls.length ? ne(this.tagAt(code), STRING_TAG) : NO, ne(lengthOf(code), 0)) : YES;
    const other = choose(
      type.bits & ~(T.NUMBER | T.STRING) ? isReference(code, "P") : YES,
      and(...type.cls.filter(c => c.falsy).map(c => ne(this.tagAt(code), this.plan.tags.get(c) ?? 0)), reference),
      isTrue,
    );
    return rep === "V" ? choose(isNumber(code), isNonzero(unbox(code)), other) : other;
  }
  protected double(v: Value) {
    v = unguessed(v);
    if (v.rep === "V" && T.within(v.type, T.NUMBER)) return unbox(v.code);
    if (v.rep === "V" && T.within(v.type, T.NUMBER | T.UNDEF)) return choose(likely(ne(v.code, 0)), unbox(v.code), NaN);
    if (v.rep === "V" || T.hasRef(v.type)) return toNumber(as(v, "V"));
    return v.rep === "B" ? toDouble(v.code) : v.rep === "P" ? convert(as(v, "N"), "N", "f64") : as(v, "f64");
  }
  #int32(v: Value) {
    v = unguessed(v);
    if (v.rep === "i64" || v.rep === "B") return low(v.code);
    if (v.rep !== "N") return toInt32(this.double(v));
    // The low half of undefined is 0.
    return T.within(v.type, T.INT | T.UNDEF)
      ? low(v.code)
      : choose(likely(isInteger(v.code)), low(v.code), this.#isSpecial(v, 3));
  }
  /** A number without its fraction, or else something far from zero. */
  #truncated(v: Value) {
    v = unguessed(v);
    return v.rep === "f64" ? toInteger(v.code) : v.code;
  }
  /** As an unsigned index, which is out of bounds for anything that is no index. */
  protected index(v: Value) {
    v = unguessed(v);
    if (v.rep === "i64" || (v.rep === "N" && !(v.type.bits & T.NEGZERO))) return v.code;
    return INDICES[v.rep]?.(v.code) ?? INDICES.V(as(v, "V"));
  }

  // Ownership

  #isAnyUnique(classes: Class[]) {
    const name = `unique ${classes.map(c => c.id)}`;
    return (this.#questions.set(name, classes), flag(name));
  }
  /** The value gets a second owner. That takes no code, since its classes are then traced. */
  protected share(v: Value) {
    if (this.plan.isTracked(v.type)) for (const c of this.plan.pointees(v.type)) this.shared.getOrInsert(c, this.instr);
    return NOTHING;
  }
  /** An owner gives the value up. `stored` values may also be zeroed storage. `depth` is given inside destructors. */
  protected giveUp(v: Value, stored = false, depth = NO): Node {
    const { plan } = this;
    if (!plan.isTracked(v.type)) return NOTHING;
    const c = plan.valueClass(v.type);
    if (c) {
      const struct = { ...v, code: as(v, `S${c.id}`), rep: `S${c.id}` };
      // The image leaves out what nothing reads.
      const mayBeZero = (f: Field) => stored || v.rep[0] === "O" || (!f.read && c.statics.length > 0);
      return seq(plan.inlineFields(c).map(f => this.giveUp(this.#loadField(struct, f), mayBeZero(f), depth)));
    }
    const classes = v.type.cls.filter(c => this.#mayBeUnique(c));
    if (!classes.length) return NOTHING;
    const name = v.type.cls.length === 1 && !(v.type.bits & T.STRING) ? `free${classes[0].id}` : "free_any";
    return when(
      this.#isAnyUnique(classes),
      once(v.code, p => when(stored || v.type.bits & ~T.STRING ? isReference(p, v.rep) : YES, call(name, [p, depth]))),
    );
  }
  #mayBeUnique(c: Class) {
    const { plan } = this;
    if (this.hasParts || plan.options.without.includes("drops")) return false;
    return plan.mayBeOwned(c) && !c.statics.length && !this.shared.has(c);
  }
  /** Only a reference to the heap needs the barrier. */
  protected put(at: Place, v: Value, isFresh = false, code = as(v, at.rep)) {
    return (isFresh || !this.plan.isTraced(v.type) ? plainStore : store)(at, code);
  }
  protected drop(v: Instr) {
    return this.ownership.onStack.has(v)
      ? this.#dropInFrame(created(v)[0], this.variable(v))
      : this.giveUp(this.value(v));
  }
  #dropInFrame(c: Class, p: Node): Code {
    return [call(`clear${c.id}`, [p, NO]), this.checking && plainStore(HEADER(p), 0)];
  }
  /** Sets the current instruction's result. */
  protected result(v: Value, owned = false): Code {
    const i = this.instr;
    if (!this.hasVariable(i)) return;
    const isCopy = !owned && this.ownership.isOwned(i) && this.plan.isTracked(v.type);
    return [
      set(this.variable(i), as(v, this.plan.rep(i.type))),
      isCopy && this.share(this.typed(this.variable(i), i.type)),
    ];
  }
  protected made(code: Node, rep: Rep) {
    return this.result({ code, rep, type: this.instr.type }, true);
  }
  #edge(from: Block, to: Block, drops = true): Code {
    const { ownership } = this;
    this.#jumpedTo.add(to);
    if (!this.held.size && !to.phis.length) return goto(this.#label(to));
    const live = ownership.liveIn.get(to)!;
    const dying = new Set([...this.held].filter(v => !live.has(v) || (v.op === "phi" && v.block === to)));
    const copies: Code[] = [];
    const assignments: Code[] = [];
    for (const phi of to.phis) {
      if (!this.hasVariable(phi)) continue;
      const input = phi.args[to.preds.indexOf(from)];
      const guessed = this.#integers?.has(phi);
      const rep = this.#integers?.guessed.has(phi) ? "i64" : guessed ? "f64" : this.plan.rep(phi.type);
      const copy = local(`copy${assignments.length}`, rep);
      copies.push(set(copy, rep === "f64" ? this.double(this.value(input)) : as(this.value(input), rep)));
      assignments.push(guessed ? this.#setGuessed(phi, copy) : set(this.variable(phi), copy));
      if (live.has(phi) && ownership.isOwned(phi) && ownership.tracked(input) && !dying.delete(base(input)))
        copies.push(this.share(this.value(input)));
    }
    return [copies, drops && [...dying].map(v => this.drop(v)), assignments, goto(this.#label(to))];
  }
  #canSkip = (i: Instr) => {
    const [integers, turns] = [this.#integers, this.#turns];
    if (this.#builders?.shares.has(i) || turns?.starts.has(i.block)) return false;
    if (i.block.succs.some(next => next.id > i.block.id && turns?.loops.has(next))) return false;
    if (!integers?.has(i)) return true;
    // Any other guess has a check.
    return integers.follows(i) && !integers.numbers.has(i) && !integers.numbers.has(i.args[0]);
  };
  /** See chains.ts. It goes on with what follows for any other value. */
  #lookUpChain(head: Block): Code {
    const chain = !this.plan.options.without.includes("chains") && this.#chains.at(head);
    if (!chain) return;
    const v = unguessed(this.value(chain.subject));
    if (!(chain.isText ? /^[PV]$/ : /^(i64|N|f64|V)$/).test(v.rep)) return;
    const slotOf = (code: number) => (chain.isText ? (code * CHARACTER_SIZE) >> 4 : code);
    const table = new Uint8Array(slotOf(128));
    const { instr } = this;
    const [[usual], ...others] = chain.exits.map(({ from, to, codes, names }, n): [Code, number[]] => {
      for (const code of codes) table[slotOf(code)] = n;
      const named = names.map(([i, holds]) => {
        this.instr = i;
        if (i.op !== "pi") return this.made(holds ? YES : NO, "B");
        return this.#integers?.has(i) ? this.#guess(i) : this.operation(i);
      });
      this.instr = instr;
      return [[named, this.#edge(from, to)], [n]];
    });
    const go = (n: Node) => {
      if (!others.length) return usual;
      const at = this.#tagSets.getOrInsertComputed(`chain ${table}`, () => this.image.bytes(table));
      return once(byteAt(at, n), exit => when(eq(exit, 0), usual, select(exit, others.slice(1), others[0][0])));
    };
    if (chain.isText) return once(sub(v.code, RUNTIME.IMAGE), n => when(below(n, 128 * CHARACTER_SIZE), go(shr(n, 4))));
    if (v.rep === "i64" || v.rep === "N") return when(below(v.code, 128), go(v.code));
    return once(v.rep === "V" ? unbox(v.code) : v.code, x =>
      once(bitAnd(low(toInteger(x)), 127), n => when(eq(bits(toDouble(n)), bits(x)), go(unsigned(n)))),
    );
  }
  /** A `switch` is a chain of comparisons with constants. After the first, this goes straight to the next that can hold. */
  #skipTests(head: Block): Code {
    const testOf = (b: Block) => {
      const [test] = b.instrs[b.length - 1].args;
      return b.succs.length === 2 &&
        b.taken.has(b.succs[1]) &&
        test.op === "seq" &&
        test.block === b &&
        constantOf(test.args[1].type)
        ? test
        : undefined;
    };
    const subject = testOf(head)?.args[0];
    if (!subject || this.#chained.has(head)) return;
    const kindOf = (test: Instr, { value } = constantOf(test.args[1].type)!) =>
      typeof value === "string" || typeof value === "number" ? typeof value : "other";
    const kind = kindOf(testOf(head)!);
    const isIdle = (v: Instr) =>
      this.#integers?.guessed.has(v) || (this.#integers?.numbers.has(v) && !this.#integers.numbers.has(v.args[0]))
        ? v.op === "pi" &&
          this.#integers.follows(v) &&
          this.#integers.numbers.has(v) === this.#integers.numbers.has(v.args[0])
        : /^(pi|const|jmp|br)$/.test(v.op) ||
          (v === testOf(v.block) && base(v.args[0]) === base(subject) && kindOf(v) === kind) ||
          (v.op === "nonnull" && !this.ownership.mayThrow(v)) ||
          (v.op === "get" &&
            !v.dynamic &&
            constantOf(v.type) &&
            v.arms.every(arm => arm.steps?.every(step => "value" in step)));
    const chain: Block[] = [];
    for (
      let b = head.succs[1];
      b.preds.length === 1 &&
      b.length === b.instrs.length &&
      b.instrs.every(isIdle) &&
      (b.succs.length === 1 || testOf(b));
      b = b.succs.at(-1)!
    )
      chain.push(b);
    const tests = chain.filter(testOf);
    const v = unguessed(this.value(subject));
    if (tests.length < (kind === "number" ? 6 : 8) || STRUCTS.has(v.rep) || T.hasBigInt(v.type)) return;
    if (kind === "string" && !(v.type.bits & T.STRING && /^[PV]$/.test(v.rep))) return;
    const texts: string[] = kind === "string" ? tests.map(b => constantOf(testOf(b)!.args[1].type)!.value) : [];
    const hashes = Map.groupBy(texts, text => text[0])
      .values()
      .some(same => same.length > 5);
    const mask = -1 >>> Math.clz32(tests.length);
    const keyOf = ({ value }: { value: any }) =>
      hashes
        ? hashOf(value) & mask
        : kind === "number"
          ? value | 0
          : kind === "string"
            ? value.charCodeAt(0) & 255
            : this.image.address(value);
    const key = hashes
      ? choose(this.isKind(v, "string"), bitAnd(low(primitive("str_hash", v.code)), mask), 0)
      : kind === "other"
        ? low(as(v, "V"))
        : kind === "string"
          ? choose(
              and(this.isKind(v, "string"), ne(lengthOf(v.code), 0)),
              low(load(place("u8", charactersOf(v.code), 0, "text"))),
              0,
            )
          : v.rep === "N"
            ? choose(likely(isInteger(v.code)), low(v.code), 0)
            : low(as(v, "i64"));
    const { instr } = this;
    const names = chain
      .flatMap(b => (this.#chained.add(b), b.instrs))
      .map(i => {
        this.instr = i;
        return i.op === "seq"
          ? this.made(NO, "B")
          : i.op === "pi" && (this.#integers?.has(i) ? this.#guess(i) : this.operation(i));
      });
    this.instr = instr;
    const cases = Map.groupBy(tests, b => keyOf(constantOf(testOf(b)!.args[1].type)!));
    return [
      names,
      select(
        key,
        [...cases].map(([n, [b]]) => [this.#edge(head, b), [n]]),
        this.#edge(head, tests.at(-1)!),
      ),
    ];
  }

  #label(b: Block) {
    return `${this.#integers ? "q" : "b"}${b.id}`;
  }
  #return(value?: Value, drops = true): Code {
    const rep = this.resultRep(this.instance);
    return [
      drops && [...this.held].map(v => this.drop(v)),
      ret(rep === "void" ? undefined : value ? as(value, rep) : zero(rep), !value),
    ];
  }
  protected unwind(): Code {
    const { block } = this.instr;
    if (!block.guarded && !this.ownership.guarded.has(this.instance)) return [call("uncaught", []), OOPS];
    // In a long list of calls, each would have code to drop the results of all before it. The collector can do that.
    const drops = this.held.size <= 256;
    return block.handler ? this.#edge(block, block.handler, drops) : this.#return(undefined, drops);
  }
  /** Before the instruction has done anything with the operands that it consumes. */
  #throw(raise: Code): Code {
    const { ownership } = this;
    const i = this.instr;
    return [
      raise,
      i.args.map((v, n) => ownership.tracked(v) && ownership.consumes(i, n) && this.giveUp(this.value(v))),
      this.unwind(),
    ];
  }
  #probesDepth?: boolean;
  #checkLength(i: Instr): Code {
    if (!measuredOperands(i).length) return;
    const operands = measuredOperands(i).map(v => this.value(v));
    if (i.op === "call" || i.op === "new") {
      // The lists are on the heap, which a recursion that passes long ones fills before the stack.
      const count = lengthOf(as(operands[0], "P"));
      const fillsHeap = and(
        below(slot("top", 4), sub(load(state("stack_top")), 2 ** 17)),
        native("lists_fill_heap", count),
      );
      const [isTooLong, refuse] = [gt(count, RUNTIME.MAX_ARGUMENTS), this.#throw(call("stack_overflow", []))];
      // Other callers stay small enough to be inlined, unless a recursion may go on until one of them throws.
      this.#probesDepth ??=
        this.plan.recursions
          .values()
          .some(({ instance }) => !instance.fn.prelude && instance.blocks.some(b => b.handler)) &&
        this.plan.inference.snapshot.text.own.has("instanceof RangeError");
      if (!i.dynamic && !this.plan.recursions.has(i) && !this.#probesDepth) return when(unlikely(isTooLong), refuse);
      // As in lacks_room_for, with both sides times 128.
      const used = sub(load(state("stack_top")), slot("top", 4));
      const exceeds = (weight: number, limit: number) => gt(add(mul(count, 128), mul(used, weight)), 128 * limit);
      const isTooDeep = and(exceeds(33, RUNTIME.MAX_ARGUMENTS), exceeds(1, (RUNTIME.MAX_ARGUMENTS / 8) * 5));
      return when(unlikely(gt(count, 1024)), when(or(isTooLong, isTooDeep, fillsHeap), refuse));
    }
    const lengths = operands
      .filter(v => v.type.bits & T.STRING)
      .map(v => choose(this.isKind(v, "string"), lengthOf(as(v, "V")), 0));
    return when(
      and(
        not(and(...operands.map(v => this.isKind(v, "number")))),
        unlikely(
          ge(
            lengths.reduce((a, b) => add(a, b), int(0)),
            this.plan.inference.snapshot.tooLong,
          ),
        ),
      ),
      this.#throw(call("too_long", [])),
    );
  }
  /** What `type_error` takes, less the kind of the offending value. */
  protected message(text: string) {
    if (!this.#messages.has(text)) this.#messages.set(text, (this.#messagesLength += text.length) - text.length);
    return (this.#messages.get(text)! * 256 + text.length) * 4;
  }
  protected complaint(i: Instr) {
    return complaintOf(i, this.instance.fn.prelude);
  }
  /** `bad` is what `value` can be if that has failed. */
  protected typeError(failed: Node, message: string, value?: Value, bad = T.NEVER) {
    if (failed === NO) return;
    const where = this.message(message);
    const raise =
      message[0] !== OFFENDER || T.within(bad, T.UNDEF)
        ? call("type_error", [int(where)])
        : T.within(bad, T.NULLISH)
          ? call("type_error", [add(choose(this.isKind(value!, "undefined"), int(0), int(1)), where)])
          : call("type_error_about", [int(where), ...this.#offender(value!, bad)]);
    return when(unlikely(failed), this.#throw(raise));
  }
  /** A value for `newTypeError`, and a name that stands for it if that function cannot take its class. */
  #offender(value: Value, bad: Type): Node[] {
    const [none, isInPlace] = [int(this.image.address("")), /^[SO]/.test(value.rep)];
    const primitive = !isInPlace
      ? as(value, "V")
      : choose(
          this.isKind(value, "undefined"),
          int(0),
          choose(this.isKind(value, "%nullish"), int(1), choose(this.truthy(value), int(3), 2)),
        );
    if (
      !bad.cls.length ||
      (this.plan.inference.snapshot.open && bad.cls.every(c => c.dynamic || c.kind === "symbol" || c.kind === "bigint"))
    )
      return [primitive, none];
    const names = new Set(bad.cls.map(c => this.#nameOfClass(c)));
    const name =
      names.size === 1
        ? int(this.image.address([...names][0]))
        : load(
            place(
              "R",
              shl(unsigned(this.tagAt(primitive)), 2),
              (this.#classNames ??= this.#tableOfNames()),
              "constant",
            ),
          );
    const isObject = this.#test(value, T.filter(bad, 0, true), T.filter(bad, bad.bits, false));
    return [choose(isObject, int(0), primitive), choose(isObject, name, none)];
  }
  #classNames?: number;
  #nameOfClass(c: Class) {
    if (c.kind === "symbol") return "Symbol()";
    return c.isArguments
      ? "Arguments"
      : functionName(this.plan.inference.snapshot.findProperty(c.proto, "constructor")?.value) || "Object";
  }
  #tableOfNames() {
    const names: number[] = [];
    for (const [c, tag] of this.plan.tags) names[tag] = this.image.address(this.#nameOfClass(c));
    return this.image.array(Array.from(names, at => at ?? 0));
  }

  // Storage

  protected global(name: string, rep: Rep) {
    if (!this.#globals.has(name)) this.#globals.set(name, this.image.reserve(this.plan.sizeOf(rep)));
    return place(rep, this.#globals.get(name)!, 0, name);
  }
  protected get throwing() {
    return this.global("throwing", "B");
  }
  get #thrown() {
    return this.global("thrown", "V");
  }
  protected fieldPlace(object: Value, f: Field) {
    this.plan.layout(f.cls);
    return place(
      this.plan.fieldRep(f),
      object.code,
      f.offset,
      this.plan.values.has(f.cls) ? "value" : `field${this.#keyNumber(f.key)}`,
    );
  }
  #table(object: Value, c: Class) {
    return place("R", object.code, this.plan.layout(c).table, "side table");
  }
  #keyAndHint(f: Field): [number, number] {
    return [this.image.key(f.key), this.#keyNumber(f.key) & 4095];
  }
  /** Zero while the array is dense. */
  #farLength(array: Value, c: Class) {
    return place("u32", array.code, this.plan.layout(c).far, "far");
  }
  #length(array: Value, c?: Class): Code {
    const dense = this.made(lengthOf(array.code), "i64");
    if (!c?.sparse || hasDirective(this.instance.fn, "use dense")) return dense;
    const far = load(this.#farLength(array, c));
    if (this.plan.inference.seesSparse(this.instr)) return when(likely(eq(far, 0)), dense, this.made(far, "i64"));
    const refuse = when(ne(load(this.#farLength(array, c)), 0), this.#throw(call("too_long", [])));
    return [when(unlikely(ne(far, 0)), [this.#onFar("gather", array, c), refuse]), dense];
  }
  #onFar(action: string, array: Value, c: Class, ...rest: Node[]) {
    const rep = ["R", "N32", "N", "V"].indexOf(this.plan.elementRep(c));
    if (rep < 0) throw new Error("unsupported: a sparse array of values");
    return native(
      `far_${action}`,
      array.code,
      addressOf(this.#table(array, c)),
      addressOf(this.#farLength(array, c)),
      rep,
      ...rest,
    );
  }
  #attributes(object: Value, c: Class) {
    return place("R", object.code, this.plan.layout(c).attributes, "attributes");
  }
  #keyNumber(key: Key) {
    if (!this.#keys.has(key)) this.#keys.set(key, this.#keys.size + 1);
    return this.#keys.get(key)!;
  }
  /** What the current instruction's key names, given that INDEX is out of bounds. */
  #spilled(array: Value, c?: Class): Value {
    const key = this.value(this.instr.args[1]);
    if (!c?.strays || !mayStray(c, key.type)) return HOLE;
    const type = T.join((c.kind === "typed" ? c.unconverted : c.elements).type, HOLE.type);
    const asks = c.kind === "typed" ? not(this.isKind(key, "number")) : YES;
    const found = once(load(this.#table(array, c)), table =>
      choose(
        unlikely(and(ne(table, 0), asks)),
        choose(likely(IS_SMALL_KEY), native("stray_at", table, INDEX_AS_KEY), native("stray_get", table, as(key, "V"))),
        HOLE.code,
      ),
    );
    return this.typed(found, type, "V");
  }
  #inheritedMembers(proto: object | null) {
    const { opaque, type } = this.plan.inference.builtinMembers(proto);
    const members = [...opaque.values()];
    return this.image.keySet(type ? [...opaque.keys()] : [], n => this.image.address(members[n]));
  }
  /** An integer goes to the runtime as a key, and not by way of a double. */
  #reflect(action: string, object: Value, key: Value, ...rest: Operand[]) {
    const general = native(`reflect_${action}`, object.code, as(key, "V"), ...rest);
    const { code, rep } = unguessed(key);
    if (rep !== "i64" && rep !== "N") return general;
    const direct = native(`reflect_${action}_at`, object.code, add(shl(code, 1), 1), ...rest);
    return choose(likely(below(code, 2 ** 30)), direct, general);
  }
  #unlessRefused(flags: Node) {
    return once(flags, refused =>
      when(unlikely(refused), [
        this.typeError(bitAnd(refused, PROTO_SETTER), this.plan.inference.snapshot.prelude("FIXED_PROTOTYPE")),
        isQuiet(this.instr)
          ? this.giveUp(this.value(this.instr.args[2]))
          : this.typeError(YES, "Attempted to assign to readonly property."),
      ]),
    );
  }
  #loadField(object: Value, f: Field, followsHole = true): Value {
    const type = this.plan.fieldType(f);
    const rep = this.plan.fieldRep(f);
    const inTable = () =>
      this.typed(tableGet(load(this.#table(object, f.cls)), ...this.#keyAndHint(f), this.#expectsMember), type, "V");
    if (f.external) return inTable();
    if (f.removable && followsHole) {
      const v = this.typed(load(this.fieldPlace(object, f)), type, rep);
      return {
        ...v,
        code: once(v.code, code => choose(likely(this.#isPresent({ ...v, code })), code, inTable().code)),
      };
    }
    if (isNever(f.type)) return HOLE;
    if (!STRUCTS.has(object.rep)) return this.typed(load(this.fieldPlace(object, f)), type, rep);
    const first = STRUCTS.get(object.rep)!.findIndex(word => word.offset >= f.offset);
    return this.typed(
      shaped(rep, (_, n) => object.code.args[first + n]),
      type,
      rep,
    );
  }
  #replace(at: Place, type: Type, write: Node): Code {
    const old = local("old", at.rep);
    const drop = this.giveUp(this.typed(old, type, at.rep), true);
    // The back end sees that a word of a new object is still zero, but it does not look into a site.
    const read = () => (at.rep === "R" ? node("WidenCell", "i", [node("NarrowCell", "w", [load(at)])]) : load(at));
    return [drop !== NOTHING && set(old, read()), write, drop];
  }
  #storeField(object: Value, f: Field, v: Value, fresh = false): Code {
    const inTable = () =>
      native("table_put", addressOf(this.#table(object, f.cls)), ...this.#keyAndHint(f), as(v, "V"));
    if (f.external) return inTable();
    if (this.plan.fieldRep(f) === "none") return;
    const at = this.fieldPlace(object, f);
    // A collection sets the cards of what the stack points at, as it does at an object that is being constructed.
    const isNew = !!this.instr.init && !this.plan.arena.has(f.cls);
    const inPlace = this.#replace(at, fresh ? T.NEVER : this.plan.fieldType(f), this.put(at, v, isNew));
    if (!f.removable || fresh) return inPlace;
    return when(likely(this.#isPresent(this.typed(load(at), this.plan.fieldType(f), at.rep))), inPlace, inTable());
  }
  /** Copies one field after the other if `source` is of the class `from`, and nothing can hide or refuse a property. */
  #copyFields(target: Value, to: Class, source: Value, from: Class, otherwise: Node): Node {
    const { snapshot } = this.plan.inference;
    const isPlain = (c: Class) =>
      c.kind === "object" &&
      !c.accessors.size &&
      !c.delegate &&
      (!c.singleton || !snapshot.properties(c.singleton).values().some(flagsOf));
    if (
      !this.plan.tags.has(from) ||
      !isPlain(from) ||
      !isPlain(to) ||
      (from.proto && from.proto !== snapshot.realm.Object.prototype)
    )
      return otherwise;
    const fields = this.plan.inlineFields(from).filter(f => !isHidden(f.key));
    const isFree = ({ key }: Field) =>
      this.instr.x || (to.proto === snapshot.realm.Object.prototype ? key !== "__proto__" : !to.proto);
    const isFixed = (f: Field) => !isNever(f.type) && !f.removable && from.ordered?.includes(f.key);
    if (fields.length > 32 || !fields.every(f => isFixed(f) && isFree(f))) return otherwise;
    const o = pointerTo(from, as(source, "P"));
    const tables = [this.#table(o, from), this.#attributes(o, from), this.#attributes(target, to)].filter(
      at => at.offset,
    );
    return when(
      likely(and(this.isKind(source, { bits: 0, has: c => c === from }), ...tables.map(at => eq(load(at), 0)))),
      fields
        .sort((f, g) => from.ordered!.indexOf(f.key) - from.ordered!.indexOf(g.key))
        .map(f => [
          this.share(this.#loadField(o, f)),
          this.#storeField(target, to.fields.get(f.key)!, this.#loadField(o, f)),
        ]),
      otherwise,
    );
  }

  #elementSize(c: Class) {
    return this.plan.sizeOf(this.plan.elementRep(c));
  }
  #element(array: Value, c: Class, index = INDEX) {
    const heap = c.kind !== "typed" ? "element" : this.#aliased ? "bytes" : "typed";
    const data = c.kind === "typed" ? bytesOf(array.code) : load(DATA(array.code));
    return place(this.plan.elementRep(c), add(data, mul(index, this.#elementSize(c))), 0, heap);
  }
  #loadElement(array: Value, c: Class, index = INDEX) {
    const at = this.#element(array, c, index);
    if (c.kind === "typed" && c.elements.type.bits & T.DOUBLE)
      return this.typed(purify(convert(load(at), at.rep, "f64")), c.elements.type);
    return this.typed(load(at), c.elements.type, at.rep);
  }
  /** A built-in may have called back since it read the length. The program's own loops read it each time, unless it is a constant. */
  protected mayFindDetached({ instance, args }: Instr) {
    return this.plan.inference.snapshot.detaches && (instance.fn.prelude || !!args[0].type.only);
  }
  /** See "detaches" of Snapshot. */
  protected detachedElement() {
    return this.result(this.typed(int(0), T.int(0, 0), "i64"));
  }
  #asElement(c: Class, v: Value) {
    const rep = this.plan.elementRep(c);
    if (c.kind === "array") return as(v, rep);
    if (c.name === "Uint8ClampedArray") return primitive("clamp_byte", this.double(v));
    return rep[0] === "f" ? convert(this.double(v), "f64", rep) : this.#int32(v);
  }
  #putElement(array: Value, c: Class, index: Node, v: Value, isFresh = false) {
    return this.put(this.#element(array, c, index), v, isFresh, this.#asElement(c, v));
  }
  #storeElement(array: Value, c: Class, v: Value): Code {
    return [
      this.#replace(this.#element(array, c), c.elements.type, this.#putElement(array, c, INDEX, v)),
      c.kind === "typed" && this.giveUp(v),
    ];
  }
  #reserve(array: Value, c: Class, count: Node) {
    return this.#grow(array, c, count, below(shr(load(EXTRA(array.code)), 2), count));
  }
  #unlessFull(fits: Node) {
    return when(unlikely(not(fits)), this.#throw([call("too_long", []), RESUMES]));
  }
  #grow(array: Value, c: Class, count: Node, isFull: Node) {
    const operands = [array.code, count, this.#elementSize(c)];
    if (!this.ownership.mayLackRoom(this.instr)) return when(unlikely(isFull), native("inferred_grow", ...operands));
    const grows = native("inferred_grows", ...operands);
    // See `RESUMES`.
    return this.instr.block.handler
      ? seq([
          when(unlikely(isFull), when(not(grows), call("too_long", []))),
          when(unlikely(load(this.throwing)), this.#throw(NOTHING)),
        ])
      : when(unlikely(isFull), this.#unlessFull(grows));
  }
  #storeFar(array: Value, c: Class, index: Node, v: Value) {
    return this.ownership.mayLackRoom(this.instr)
      ? this.#unlessFull(this.#onFar("stores", array, c, index, as(v, "V")))
      : this.#onFar("set", array, c, index, as(v, "V"));
  }
  /** Otherwise only variables hold the instances, so their size hardly matters. */
  #mayPileUp(cls: Class) {
    this.#stored ??= new Set(
      this.plan.tags
        .keys()
        .flatMap(c => [c.elements, c.computed, ...c.fields.values()])
        .flatMap(s => s.type.cls),
    );
    return this.#stored.has(cls) || this.plan.arena.has(cls);
  }
  #push(array: Value, c: Class, v: Value) {
    return once(lengthOf(array.code), end => [
      this.#grow(array, c, add(end, 1), not(hasRoom(array, end))),
      this.#putElement(array, c, end, v),
      store(LENGTH(array.code), add(end, 1)),
    ]);
  }
  /** Empty unless the classes all store their elements in one way, and have nothing else to mind. */
  #plainElementRep(classes: Class[]) {
    const isOdd = (c: Class) => !c.indexed || c.attributed || c.sparse || (c.kind === "array" && c.dynamic);
    const reps = new Set(classes.map(c => (isOdd(c) ? "" : this.plan.elementRep(c))));
    return reps.size === 1 ? [...reps][0] : "";
  }
  /** Whether it has copied a range of elements. The prelude has a loop for when it has not, as when there is a hole. */
  #appendAtOnce(out: Value, list: Value, operands: Node[]) {
    const { plan } = this;
    const classes = [...out.type.cls, ...list.type.cls];
    const rep = this.#plainElementRep(classes);
    if (!rep || out.type.bits | list.type.bits || classes.some(c => c.kind !== "array")) return NO;
    const type = list.type.cls.map(c => c.elements.type).reduce((a, b) => T.join(a, b));
    const items = T.filter(type, ~T.HOLE, true);
    if (out.type.cls.some(c => T.join(c.elements.type, items) !== c.elements.type)) return NO;
    if (type.bits & T.HOLE && !/^(R|N32|N|V)$/.test(rep)) return NO;
    for (const c of list.type.cls) this.share(this.#loadElement(list, c));
    return native("array_append", ...operands, plan.sizeOf(rep), type.bits & T.HOLE ? as(HOLE, rep) : 0);
  }
  /** Copies the operands of the current instruction from the image, if they are many primitive constants. */
  protected constantElements(data: Node, rep: Rep) {
    const values = this.instr.args.map(v => (v.type.cls.length ? undefined : constantOf(v.type)));
    if (values.length < 24 || !values.every(Boolean) || STRUCTS.has(rep)) return;
    const size = this.plan.sizeOf(rep);
    const at = this.image.reserve(size * values.length);
    values.forEach((known, n) => this.image.write(at + size * n, rep, known!.value));
    return native("bytes_move_within", 0, data, at, size * values.length);
  }
  #padWithHoles(array: Value, c: Class): Code {
    if (!(c.elements.type.bits & T.HOLE)) return;
    // Only a new length is likely to add many.
    const isLong = /^[RV]$/.test(this.plan.elementRep(c)) && this.instr.arms.some(arm => arm.how === "length");
    const pad = when(
      isLong ? unlikely(gt(sub(INDEX, OTHER), 64)) : NO,
      native("array_pad", array.code, INDEX, this.#elementSize(c)),
      loop(
        below(OTHER, INDEX),
        store(this.#element(array, c, OTHER), this.#asElement(c, HOLE)),
        set(OTHER, add(OTHER, 1)),
      ),
    );
    return [
      set(OTHER, lengthOf(array.code)),
      when(below(OTHER, INDEX), [this.#reserve(array, c, INDEX), pad, store(LENGTH(array.code), INDEX)]),
    ];
  }
  #holdsUnique(array: Class) {
    return this.#isAnyUnique(this.plan.pointees(array.elements.type));
  }
  #truncate(array: Value, c: Class) {
    const drop = this.giveUp(this.#loadElement(array, c, OTHER), true);
    const place = this.#element(array, c, OTHER);
    // The collector may search all the storage of an array that the stack points to.
    const clear = this.plan.isTraced(c.elements.type) && /^[RV]$/.test(place.rep) && store(place, zero(place.rep));
    const eachLost = (...steps: Code[]) => loop(below(INDEX, OTHER), set(OTHER, sub(OTHER, 1)), ...steps);
    const [lost, size] = [sub(OTHER, INDEX), this.#elementSize(c)];
    const clearAtOnce = () => native("wasm_fill", load(DATA(array.code)), mul(INDEX, size), 0, mul(lost, size));
    return when(inBounds(array), [
      set(OTHER, lengthOf(array.code)),
      store(LENGTH(array.code), INDEX),
      drop !== NOTHING && when(this.#holdsUnique(c), eachLost(drop, clear)),
      clear && when(unlikely(gt(lost, RUNTIME.MIN_TRIMMED - 1)), clearAtOnce(), eachLost(clear)),
    ]);
  }
  /** For a new length. Built-ins mostly fill the room again, but this may give it up. */
  #shorten(array: Value, c: Class) {
    const before = variable("length before");
    return [
      set(before, lengthOf(array.code)),
      this.#truncate(array, c),
      when(
        unlikely(gt(sub(before, INDEX), RUNTIME.MIN_TRIMMED - 1)),
        native("array_trim", array.code, this.#elementSize(c)),
      ),
    ];
  }
  /** Yields a value from storage, or runs `otherwise` if it is a hole. */
  #unlessHole(v: Value, otherwise: Code, owned = false, isLikely = true): Code {
    if (!(v.type.bits & T.HOLE)) return this.result(v, owned);
    const found = { ...v, code: local("found", v.rep) };
    const present = T.filter(v.type, ~T.HOLE, true);
    if (isNever(present)) return otherwise;
    const exists = isLikely ? likely(this.#isPresent(found)) : this.#isPresent(found);
    return [set(found.code, v.code), when(exists, this.result(this.narrow(found, present), owned), otherwise)];
  }
  /**
   * Gives `body` an instance whose fields are zeroed or absent, but for those that it will fill.
   * If an array has `extra` bytes for its elements, `body` sets its length, data and capacity.
   */
  protected allocate(c: Class, body: (o: Value) => Code, extra = 0, filled: Key[] = []): Code {
    const { plan } = this;
    const layout = plan.layout(c);
    const size = layout.size + extra;
    const inFrame = plan.values.has(c) || this.ownership.onStack.has(this.instr);
    if (!inFrame && size > RUNTIME.MAX_SMALL) throw new TooWide("unsupported: an object of more than 8 KB");
    const p = inFrame ? this.#slotFor(c, size) : variable("new");
    const o = pointerTo(c, p);
    // Making its table may collect.
    if (layout.table > 0 && filled.some(key => c.fields.get(key)?.external)) filled = [];
    return [
      !inFrame &&
        (plan.arena.has(c)
          ? [newInArena(p, size), c.indexed && !(c.tuple && c.tuple.length <= 4) && native("arena_own", p)]
          : when(this.#mayBeUnique(c) ? this.#isAnyUnique([c]) : NO, reuseCell(p, size), newCell(p, size))),
      !plan.values.has(c) && store(HEADER(p), plan.tags.get(c)!),
      c.indexed && !extra && [LENGTH, DATA, EXTRA].map(word => store(word(p), 0)),
      c.attributed && store(this.#attributes(o, c), 0),
      c.sparse && store(this.#farLength(o, c), 0),
      layout.table > 0 && store(this.#table(o, c), 0),
      plan
        .inlineFields(c)
        .filter(f => !filled.includes(f.key))
        .map(f => {
          const at = this.fieldPlace(o, f);
          return store(at, c.has(f.key) || f.removable ? zero(plan.fieldRep(f)) : as(HOLE, plan.fieldRep(f)));
        }),
      body(o),
    ];
  }
  /** The latest instruction that has asked for a slot. */
  #withSlot?: Instr;
  /** Room in the frame for the current instruction, and for as long as that holds an object on the stack. */
  protected ownSlot(name: string, size: number, masks = masksOfValues(size)) {
    const [{ ownership }, i] = [this, (this.#withSlot = this.instr)];
    const isNeverDropped = ownership.onStack.has(i) && !ownership.isOwned(i);
    return isNeverDropped ? slot(`${i.id} ${name}`, size) : slotOf(i.id, name, size, ...masks);
  }
  #slotFor(c: Class, size: number) {
    const fields = this.plan.inlineFields(c);
    const maskOf = (half: number, ...reps: Rep[]) =>
      maskOfWords(fields.filter(f => reps.includes(this.plan.fieldRep(f))).map(f => f.offset + half));
    const numbers = maskOf(0, "i32", "u32", "i64", "f32", "f64", "N32", "N") + maskOf(4, "i64", "f64", "N", "V");
    return this.ownSlot(`${c.id}`, size, [maskOf(0, "V"), numbers]);
  }
  protected instantiate(c: Class, _prototype: object, body: (o: Value) => Code): Code {
    return this.allocate(c, body);
  }
  #finished(o: Value): Value {
    const rep = this.plan.rep(o.type);
    return STRUCTS.has(rep) ? { ...o, rep, code: load(place(rep, o.code, 0, "value")) } : o;
  }
  #finish(o: Value) {
    return this.result(this.#finished(o), true);
  }
  // Calls

  protected resultRep(f: Instance) {
    return isNever(f.result.type) || constantOf(f.result.type) ? "void" : this.plan.rep(f.result.type);
  }
  #params(f: Instance): [number, Rep][] {
    return f.params.flatMap((slot, n) =>
      constantOf(slot!.type) ? [] : [[n, n === 1 && f.constructs ? "P" : this.plan.rep(slot!.type)]],
    );
  }
  #invoke(f: Instance, args: (Value | undefined)[]): [Node, Value] {
    const result = local(`result${f.id}`, this.plan.rep(f.result.type));
    const operands = this.#params(f).map(([n, rep]) => as(args[n] ?? this.literal(undefined), rep));
    return [
      call(nameOf(f), operands, this.resultRep(f) === "void" ? undefined : result),
      this.typed(result, f.result.type),
    ];
  }
  #call(
    f: Instance,
    args: (Value | undefined)[],
    use = (result: Value, owned: boolean) => this.result(result, owned),
    onThrow?: Code,
  ): Code {
    const { ownership } = this;
    const i = this.instr;
    const before: Code[] = [];
    const after: Code[] = [];
    i.args.forEach((operand, index) => {
      const n = parameterOf(i, index);
      if (!args[n] || !ownership.tracked(operand)) return;
      const wanted = ownership.ownedParams.has(f.params[n]!);
      if (wanted && !ownership.consumes(i, index)) before.push(this.share(args[n]));
      if (!wanted && ownership.consumes(i, index)) after.push(this.giveUp(args[n]));
    });
    if (f.region !== this.instance.region) {
      before.push(native("arena_enter"));
      after.push(native("arena_leave"));
    }
    let [invoke, result] = this.#invoke(f, args);
    let failed = threw(load(this.throwing), !!i.block.handler);
    if (ownership.tails.rings.has(i) && this.plan.recursions.has(i) && !ownership.lends.has(f) && !f.constructs) {
      const { name } = this.#loops.getOrInsertComputed(f, () => this.#loopOf(f));
      invoke = when(unlikely(below(slot("top", 4), DEEP)), node("call", "v", invoke.args, name), invoke);
      failed = load(this.throwing);
    }
    const check = ownership.throws.has(f) && when(unlikely(failed), [after, onThrow, this.unwind()]);
    return [
      before,
      invoke,
      check,
      isNever(f.result.type) ? this.#unreachable() : use(result, !ownership.lends.has(f)),
      after,
    ];
  }
  #discard = (result: Value, owned: boolean): Code => owned && this.giveUp(result);

  // Operators

  #roundedQuotient(exact: Value, how: string, a: Value, b: Value): Code {
    const rounded = primitive(how, this.double(exact));
    if (this.instr.type.bits & T.DOUBLE) return this.made(rounded, "f64");
    const divides = how !== "ceil" && constantOf(b.type) && a.type.lo >= 0 && a.type.hi < T.SAFE;
    return this.made(divides ? quotient(as(a, "i64"), BigInt(b.type.lo)) : toInteger(rounded), "i64");
  }
  protected binary(op: string, a: Value, b: Value, type = this.instr.type): Code {
    const exponent = op === "**" && constantOf(b.type)?.value;
    if (Number.isInteger(exponent) && exponent >= 2 && exponent <= 16)
      return this.madeNumber(power(this.double(a), exponent), "f64");
    if (op === "**" && constantOf(a.type)?.value === 2 && unguessed(b).rep === "i64")
      return this.madeNumber(powerOfTwo(as(b, "i64")), "f64");
    if (op === "/" && type.bits === T.INT) {
      const of = (x: Node) => quotient(x, BigInt(b.type.lo));
      const divide = (x: Node) => choose(a.type.lo < 0 ? ge(x, 0) : YES, of(x), sub(int(0), of(sub(int(0), x))));
      return this.made(once(as(a, "i64"), divide), "i64");
    }
    const apply = OPERATORS[op];
    if (T.BITWISE.has(op))
      return this.madeNumber((op === ">>>" ? unsigned : signed)(apply(this.#int32(a), this.#int32(b))), "i64");
    if (type.bits & T.STRING) {
      const [x, y] = [as(a, "V"), as(b, "V")];
      const sum = convert(add(unbox(x), unbox(y)), "f64", "V");
      const both = (kind: string) => and(this.isKind(a, kind), this.isKind(b, kind));
      return (
        this.hasVariable(this.instr) &&
        when(
          both("number"),
          this.made(sum, "V"),
          this.concatIf(both("string"), [x, y], () => this.made(native("add_slow", x, y), "V")),
        )
      );
    }
    const named = ({ "%": "mod", "**": "pow", min: "min", max: "max" } as Record<string, string>)[op];
    const slow = this.madeNumber(
      named ? primitive(`f64_${named}`, this.double(a), this.double(b)) : apply(this.double(a), this.double(b)),
      "f64",
    );
    if (op === "%" && type.bits & T.DOUBLE && b.rep === "i64" && b.code.op === "Const" && b.type.lo > 0)
      return once(this.double(a), x =>
        once(toInteger(x), n =>
          when(
            likely(and(eq(bits(toDouble(n)), bits(x)), below(n, 2 ** 62))),
            this.made(toDouble(remainder(n, b.code, true)), "f64"),
            this.made(native("f64_mod", x, this.double(b)), "f64"),
          ),
        ),
      );
    if (type.bits & T.DOUBLE || op === "**") return slow;
    return this.#ifIntegers(a, b, slow, (x, y, guards) => {
      let code = apply(x, y);
      if (op === "%") {
        if (type.bits & T.NEGZERO) guards.push(ge(x, 0));
        if (type.bits & T.NAN) guards.push(ne(y, 0));
        if (y.op === "Const") code = remainder(x, y, true);
        else if (Math.max(a.type.hi, b.type.hi) < 2 ** 32 && b.type.lo >= 0) code = unsigned(umod(low(x), low(y)));
      } else if (op === "*" && type.bits & T.NEGZERO) guards.push(or(ne(code, 0), ge(bitOr(x, y), 0)));
      else if (!named && (type.hi > T.SAFE || type.lo < -T.SAFE))
        code = choose(likely(staysSafe(type, code, b.type)), code, native("round_counter", code));
      return this.made(code, "i64");
    });
  }
  #ifIntegers(a: Value, b: Value, slow: Code, fast: (a: Node, b: Node, guards: Node[]) => Code) {
    [a, b] = [a, b].map(v => (v.rep === "N" ? unguessed(v) : v));
    if (![a, b].every(v => v.rep === "i64" || v.rep === "N")) return slow;
    const guards = [a, b].filter(v => v.rep === "N").map(v => isInteger(v.code));
    const code = fast(a.code, b.code, guards);
    return when(likely(and(...guards)), code, slow);
  }
  /** Undefined and NaN lie below all integers, so only the operand that is to be the lesser needs a test. */
  #orderOfIntegers(op: string, a: Value, b: Value) {
    if (![a, b].every(v => v.rep === "i64" || (v.rep === "N" && T.within(v.type, T.INT | T.UNDEF | T.NAN)))) return;
    const [less, more] = op[0] === "l" ? [a, b] : [b, a];
    const holds = OPERATORS[op](a.code, b.code);
    if (less.rep === "i64") return holds;
    if (less.type.lo < 0 || more.type.bits !== T.INT || more.type.lo < 0) return and(holds, isInteger(less.code));
    return below(less.code, op[1] === "t" ? more.code : add(more.code, 1));
  }
  protected equals(a: Value, b: Value): Node {
    if ([a, b].every(v => unguessed(v).rep === "i64")) return eq(as(a, "i64"), as(b, "i64"));
    const common = T.equalPart(a.type, b.type);
    const either = a.type.bits | b.type.bits;
    if (T.within(common, T.SPECIAL))
      return or(...this.#tagsOf(common).map(n => and(this.#isSpecial(a, n), this.#isSpecial(b, n))));
    // Any number but zero is boxed in one way.
    for (const [x, y] of [
      [a, b],
      [b, a],
    ])
      if (x.rep === "V" && !x.integer && y.rep === "i64" && constantOf(y.type)?.value) return eq(x.code, as(y, "V"));
    const integers = [a, b].every(v => v.rep === "i64" || v.rep === "N");
    if (integers && !(either & T.NEGZERO))
      return and(eq(a.code, b.code), a.type.bits & b.type.bits & T.NAN ? ne(a.code, NOT_A_NUMBER) : YES);
    if (T.within(common, T.NUMBER) && [a, b].every(v => T.within(v.type, T.NUMBER | T.UNDEF)))
      return eq(this.double(a), this.double(b));
    if (constantOf(a.type)) [a, b] = [b, a];
    return once(as(a, "V"), x =>
      once(as(b, "V"), y => {
        let same = eq(x, y);
        if (common.bits & T.STRING && either & T.STR) {
          const text: string | undefined = b.type.cls.length ? undefined : constantOf(b.type)?.value;
          // A chain of these loads the length once.
          if (text !== undefined) {
            const matches = and(
              this.isKind(a, "string"),
              eq(lengthOf(x), text.length),
              text ? or(text.length > 4 ? same : NO, hasText(x, text, y)) : YES,
            );
            return /^[\0-\xff]$/.test(text) ? choose(below(x, RUNTIME.HEAP), same, matches) : matches;
          }
          // Two strings of the image are equal only if they are the same.
          const onHeap = ge(bitOr(x, y), RUNTIME.HEAP);
          same = or(
            same,
            and(
              onHeap,
              this.isKind(a, "string"),
              this.isKind(b, "string"),
              eq(lengthOf(x), lengthOf(y)),
              native("str_matches", x, y, 0),
            ),
          );
        }
        return a.type.bits & T.NUMBER && b.type.bits & T.NUMBER
          ? choose(this.isKind(b, "number"), eq(unbox(x), unbox(y)), same)
          : same;
      }),
    );
  }
  #holder(receiver: Value, { object, via }: { object?: unknown; via?: Field }): Value {
    if (object && object === receiver.type.only && this.#avoidsConstant(receiver.type)) return receiver;
    return object !== undefined ? this.literal(object) : via ? this.#loadField(receiver, via) : receiver;
  }
  #steps(arm: Arm, object: Value, [step, ...rest]: Step[]): Code {
    if (!step || ("accessor" in step && !arm.target)) return this.result(this.literal(undefined));
    if ("value" in step) return this.result(this.literal(step.value));
    if ("accessor" in step) return this.#call(arm.target!, [this.literal(arm.accessor), object]);
    const holder = this.#holder(object, step);
    if (!step.optional && isNever(step.field.type)) return this.#unreachable();
    const found = this.#loadField(holder, step.field);
    return this.#unlessHole(
      found,
      !!step.optional && this.#steps(arm, object, rest),
      false,
      step.field.constructed ||
        (this.#expectsMember && rest.every(next => !("accessor" in next) && !("value" in next && next.value))),
    );
  }

  protected operation(i: Instr): Code {
    const { plan } = this;
    if (i.op === "const" && !i.error) return;
    const args = i.args.map(v => this.value(v));
    const [a, b, c] = args;
    const absent = () => this.result(this.literal(undefined));
    const elements = (body: (array: Value, cls: Class) => Code) =>
      this.#dispatch(a, i.arms, (arm, array) => body(array, arm.type.cls[0]));
    // A guess that misses has no more use for the index. A negative one is out of bounds either way, as long as the
    // constant limit of lengths is no higher than it is.
    const isShort = this.#integers?.hits.has(i) && a.type.cls.every(c => plan.inference.maxLength(c) <= 2 ** 31);
    const index = (v = b, n = this.index(v)) => set(INDEX, isShort && n.op === "SExt32" ? unsigned(low(n)) : n);
    const checkBounds = (array: Value, n = INDEX) => when(unlikely(not(inBounds(array, n))), native("out_of_bounds"));
    const checkedIndex = (array: Value) => [index(), checkBounds(array)];
    if (i.error && !i.arms.some(arm => arm.error === i.error)) return this.trap(i.error);
    switch (i.op) {
      case "const":
      case "keep":
      case "runtimeOnly":
        return;
      case "hold":
        return [a && this.share(a), store(place("i64", slot(`held ${i.x}`, 8), 0), a ? as(a, "V") : 0)];
      case "needStack": {
        const lacksRoom = this.#lacksStack(RUNTIME.SEGMENT + RUNTIME.LIBRARY_STACK);
        // A recursion of inferred async generators has no other check that ends it early.
        const endsEarly = this.hasParts ? NO : this.#lacksStack(0, true);
        return when(or(lacksRoom, endsEarly), this.#throw(call("stack_overflow", [])));
      }
      case "fold":
        return this.result(this.literal(i.x));
      case "freeze":
        return elements(
          (o, cls) => cls.attributed && native("close_object", addressOf(this.#attributes(o, cls)), as(b, "i64")),
        );
      case "attributes":
        if (c) return elements(o => native("set_attributes", o.code, as(b, "V"), as(c, "i64")));
        return this.made(native("get_attributes", as(a, "P"), as(b, "V")), "i64");
      case "param":
        return this.made(argument(i.x, plan.rep(i.type)), plan.rep(i.type));
      case "pi":
        return this.result(a, true);
      case "catch":
        return [
          store(this.throwing, NO),
          // The frames that have just ended may be what has filled the heap.
          when(unlikely(gt(load(state("used_pages")), (256 << 20) >> RUNTIME.PAGE_BITS)), native("scrub_stack")),
          this.made(load(this.#thrown), "V"),
          store(this.#thrown, 0),
        ];
      case "throw":
        return [store(this.#thrown, as(a, "V")), store(this.throwing, YES), this.unwind()];
      case "ret":
        return this.#return(a);
      case "jmp":
      case "br": {
        const edges = i.block.succs.filter(s => i.block.taken.has(s)).map(s => this.#edge(i.block, s));
        if (edges.length < 2) return edges[0];
        const shortcut = this.#lookUpChain(i.block);
        edges[1] = this.#skipTests(i.block) ?? edges[1];
        const [yes, no] = i.block.succs.map(fails);
        return [
          shortcut,
          when(yes === no ? this.truthy(a) : (yes ? unlikely : likely)(this.truthy(a)), edges[0], edges[1]),
        ];
      }
      case "nonnull":
        return this.typeError(this.isKind(a, "%nullish"), this.complaint(i), a, T.filter(a.type, T.NULLISH, false));
      case "callable":
        return this.typeError(
          this.#test(a, T.kindPart(a.type, "function", false), T.kindPart(a.type, "function", true)),
          this.complaint(i),
          a,
          T.kindPart(a.type, "function", false),
        );

      case "binary":
        return this.binary(i.x, a, b);
      case "tonumber":
        return this.#ifIntegers(a, a, this.made(this.double(a), "f64"), x => this.made(x, "i64"));
      case "position": {
        if (a.rep === "i64" && a.type.lo >= i.type.lo && a.type.hi <= i.type.hi) return this.result(a);
        const fits = (x: Node) => likely(below(add(x, T.MAX_LENGTH), 2 ** 31 - 1));
        return this.made(
          once(this.#truncated(a), x => choose(fits(x), x, native("num_clamp", this.double(a)))),
          "i64",
        );
      }
      case "codeAt": {
        const read = this.made(primitive("str_code", a.code, INDEX), "i64");
        const missing = this.result(this.literal(NaN));
        const slow =
          unguessed(b).rep === "i64"
            ? missing
            : [set(INDEX, native("num_clamp", this.double(b))), when(inBounds(a), read, missing)];
        return [set(INDEX, this.#truncated(b)), when(likely(inBounds(a)), read, slow)];
      }
      case "round":
        if (args[2]) return this.#roundedQuotient(a, b.type.only, args[2], args[3]);
        return a.rep === "f64" ? this.made(primitive(`${b.type.only}`, a.code), "f64") : this.result(a);
      case "tostring":
        if (T.within(a.type, T.STRING)) return this.result(a);
        if (a.rep === "i64") return this.made(native("str_integer", a.code), "P");
        return when(
          this.isKind(a, "string"),
          !!(a.type.bits & T.STRING) && this.result(this.narrow(a, T.kindPart(a.type, "string", true))),
          this.made(native("to_string", as(a, "V")), "P"),
        );
      case "concat":
        return (
          this.hasVariable(i) &&
          this.concatIf(
            YES,
            args.map(v => v.code),
          )
        );
      case "not":
        return this.made(not(this.truthy(a)), "B");
      case "is":
        return this.made(this.isKind(a, i.x), "B");
      case "typeof":
        return this.#dispatch(
          a,
          T.TYPEOF.map(kind => ({ type: T.kindPart(a.type, kind, true), how: "named", steps: [{ value: kind }] })),
          (arm, v) => this.#steps(arm, v, arm.steps!),
        );
      case "seq":
        return this.made(this.equals(a, b), "B");
      case "leq": {
        const both = T.filter(T.join(a.type, b.type), ~T.NULLISH, true);
        const sameKind = !both.bits || [T.NUMBER, T.STRING, T.BOOL].some(bits => T.within(both, bits));
        if (!sameKind && !both.cls.length) return this.made(native("loose_equals", as(a, "V"), as(b, "V")), "B");
        return this.made(or(this.equals(a, b), and(this.isKind(a, "%nullish"), this.isKind(b, "%nullish"))), "B");
      }
      case "lt":
      case "le":
      case "gt":
      case "ge": {
        const compare = (x: Node, y: Node) => this.made(OPERATORS[i.op](x, y), "B");
        // In the form of a bounds check, which the back end can then leave out.
        if (i.op === "lt" && [a, b].every(v => v.rep === "i64" && v.type.lo >= 0))
          return this.made(below(as(a, "i64"), as(b, "i64")), "B");
        const ordered = this.#orderOfIntegers(i.op, unguessed(a), unguessed(b));
        if (ordered) return this.made(ordered, "B");
        const numeric = this.#ifIntegers(unguessed(a), unguessed(b), compare(this.double(a), this.double(b)), compare);
        if (!(a.type.bits & T.STRING && b.type.bits & T.STRING)) return numeric;
        return when(
          and(this.isKind(a, "string"), this.isKind(b, "string")),
          compare(primitive("str_compare", as(a, "P"), as(b, "P")), int(0)),
          numeric,
        );
      }
      case "instanceof":
        return this.#dispatch(b, i.arms, ({ type }) =>
          this.made(
            this.#test(
              a,
              plan.inference.instancePart(a.type, type, true),
              plan.inference.instancePart(a.type, type, false),
            ),
            "B",
          ),
        );
      case "direction":
        return this.made(int(i.x), "i64");
      case "holdsReferences":
      case "holdsStrings":
        return this.made(i.x ? YES : NO, "B");
      case "isSparse":
        return elements((array, cls) =>
          this.made(cls?.sparse ? unlikely(ne(load(this.#farLength(array, cls)), 0)) : NO, "B"),
        );
      case "seesCharacters":
      case "losesKeys":
      case "mayBeFrozen":
        return this.made(YES, "B");
      case "hash":
        if (T.within(a.type, T.STRING) || this.hasParts)
          return this.made(primitive(T.within(a.type, T.STRING) ? "str_hash" : "hash_value", as(a, "V")), "i64");
        return once(as(a, "V"), x => {
          // Both zeros are one key, and so is every NaN.
          const isOdd = and(this.isKind(a, "number"), unlikely(not(isNonzero(unbox(x)))));
          const other = choose(isOdd, int(0), hashOfBits(x, this.isKind(a, "number")));
          return this.made(choose(this.isKind(a, "string"), primitive("str_hash", x), other), "i64");
        });
      case "native": {
        const { params, result } = NATIVES[i.x];
        const operands = args.map((v, n) =>
          params[n] === "d" ? this.double(v) : as(v, params[n] === "i" ? "i64" : "P"),
        );
        const doubtful = args.filter((v, n) => params[n] === "p" && v.type.bits & ~T.STRING);
        const checks = [
          ...doubtful.map(v => isReference(as(v, "V"))),
          ...args.map((v, n) => (params[n] in OPERAND_KINDS ? this.isKind(v, OPERAND_KINDS[params[n]]) : YES)),
        ].map(fits => fits !== YES && when(unlikely(not(fits)), this.trap("this operand of a built-in")));
        if (i.x === "host_bytes" || i.x === "weak_watch") for (const v of args) this.share(v);
        if (i.x === "array_append") return this.made(doubtful.length ? NO : this.#appendAtOnce(a, b, operands), "B");
        if (i.x === "array_find_integer") {
          const rep = this.#plainElementRep(args.flatMap(v => v.type.cls));
          const isIrregular = ({ elements: { type } }: Class) => type.bits & T.HOLE || plan.isTraced(type);
          if (doubtful.length || !/^(i32|u8)$/.test(rep) || a.type.cls.some(isIrregular))
            return this.made(int(-2), "i64");
          operands.push(int(plan.sizeOf(rep)));
        }
        if (i.x === "sort_by_difference") {
          const reps = new Set(a.type.cls.map(c => (c.kind === "array" && !c.attributed ? plan.elementRep(c) : "")));
          const form = ["u8", "i32", "N32", "i64", "N", "f64", "V"].indexOf([...reps].join());
          if (doubtful.length || form < 0) return this.made(NO, "B");
          operands.push(int(form));
        }
        if (i.x === "str_split") {
          const [c] = a.type.cls;
          const fits = !a.type.bits && a.type.cls.length === 1 && c.kind === "array" && !c.sparse && !c.attributed;
          if (!fits || !(c.elements.type.bits & T.STR) || !/^[RV]$/.test(plan.elementRep(c)))
            return this.made(int(0), "i64");
          operands.push(int(plan.sizeOf(plan.elementRep(c))));
        }
        if (i.x === "wasm_run") return [checks, call(i.x, operands)];
        if (i.x === "re_adopt") operands.push(int(this.#patterns.list()));
        const matcher = i.x === "re_search" && this.#patterns.names.get(constantOf(a.type)?.value);
        const code = matcher ? seq(call(matcher, operands.slice(1), INDEX), INDEX) : primitive(i.x, ...operands);
        return [checks, this.hasVariable(i) ? this.made(code, plan.rep(result)) : code];
      }
      case "gready":
        return this.made(load(this.global(`ready${i.x.id}`, "B")), "B");
      case "gget":
      case "gset": {
        const { type } = plan.inference.globals.get(i.x)!;
        const at = this.global(`g${i.x.id}`, plan.rep(type));
        if (i.op === "gget") return this.result(this.typed(load(at), type));
        return [
          !i.x.initialized && store(this.global(`ready${i.x.id}`, "B"), YES),
          !constantOf(type) && this.#replace(at, i.node.isFirstStore ? T.NEVER : type, this.put(at, a)),
        ];
      }
      case "load":
        return this.#dispatch(a, i.arms, (arm, o) => this.result(this.#loadField(o, arm.field!)));
      case "take":
        return this.#dispatch(a, i.arms, ({ field }, o) => [
          this.result(this.#loadField(o, field!), true),
          plan.isTraced(field!.type) && store(this.fieldPlace(o, field!), zero(plan.fieldRep(field!))),
        ]);
      case "store":
        return this.#dispatch(a, i.arms, (arm, o) => this.#storeField(o, arm.field!, b, i.node.isFirstStore));
      case "prototypeOf":
      case "ownValue":
      case "get":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.how === "named") return this.#steps(arm, o, arm.steps!);
          const found = (code: Node) => this.result({ code, rep: "V", type: i.type });
          if (arm.how === "absent")
            return arm.inherits
              ? found(
                  native("inherited_get", this.#inheritedMembers(plan.inference.builtinAbove(arm.type)), as(b, "V")),
                )
              : absent();
          if (arm.how === "length") return this.#length(o, cls);
          if (arm.how === "computed")
            return found(this.#reflect("get", o, b, i.op === "ownValue" ? 1 : arm.inherits ? 0 : 2));
          if (this.#integers?.hits.has(i)) {
            const found = this.#loadElement(o, cls);
            if (this.#integers.guessed.has(i))
              return [index(), when(likely(inBounds(o)), this.#checkGuess(found, "before"), this.#leave("before"))];
            const fits =
              plan.rep(i.type) === "N" && found.rep !== "i64"
                ? isInteger(as(found, "N"))
                : this.isKind(found, "number");
            return [index(), when(likely(and(inBounds(o), fits)), this.result(found), this.#leave("before"))];
          }
          const inside = cls
            ? this.#unlessHole(this.#loadElement(o, cls), absent())
            : this.made(characterAt(o.code, INDEX), "P");
          return [
            index(),
            arm.safe ? inside : when(likely(inBounds(o)), inside, this.#unlessHole(this.#spilled(o, cls), absent())),
          ];
        });
      case "set":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.target) return this.#call(arm.target, [this.literal(arm.accessor), o, c], this.#discard);
          if (arm.field) return !(i.x === "declare" && cls.has(keyOf(i.args[1])!)) && this.#storeField(o, arm.field, c);
          if (arm.how === "computed") return this.#unlessRefused(this.#reflect("set", o, b, as(c, "V"), +!!i.x));
          const isSparse = () => ne(load(this.#farLength(o, cls)), 0);
          if (arm.how === "length") {
            const resize = [this.#shorten(o, cls), this.#padWithHoles(o, cls)];
            if (!cls.sparse) return [index(c), resize, this.giveUp(c)];
            return [
              index(c),
              when(unlikely(or(gt(INDEX, RUNTIME.FREELY_PADDED), isSparse())), this.#onFar("resize", o, cls, INDEX)),
              when(not(isSparse()), resize),
              this.giveUp(c),
            ];
          }
          const typed = cls.kind === "typed";
          let outside: Code = typed ? this.giveUp(c) : [this.#padWithHoles(o, cls), this.#push(o, cls, c)];
          if (cls.sparse && mayPassDense(b.type))
            outside = when(
              unlikely(and(gt(INDEX, RUNTIME.MIN_FAR), or(ne(INDEX, lengthOf(o.code)), isSparse()))),
              this.#storeFar(o, cls, INDEX, c),
              outside,
            );
          if (cls.strays && mayStray(cls, b.type))
            outside = when(
              unlikely(
                typed
                  ? and(
                      not(this.isKind(b, "number")),
                      not(and(this.isKind(b, "string"), native("spells_number", as(b, "V")))),
                      below(sub(INDEX, NO_INDEX), 8),
                    )
                  : cls.isArguments
                    ? YES
                    : IS_STRAY,
              ),
              when(
                IS_SMALL_KEY,
                native("table_put", addressOf(this.#table(o, cls)), INDEX_AS_KEY, 0, as(c, "V")),
                native("stray_set", addressOf(this.#table(o, cls)), as(b, "V"), as(c, "V")),
              ),
              outside,
            );
          if (this.#integers?.hits.has(i)) outside = this.#leave("before");
          else if (!typed && !arm.safe && !cls.isArguments && !constantOf(b.type)) {
            // Storing at the end is a common way to append. A constant index hardly does that twice to one array.
            const isNext = and(eq(INDEX, lengthOf(o.code)), hasRoom(o, INDEX), cls.sparse ? not(isSparse()) : YES);
            const append = [this.#putElement(o, cls, INDEX, c), store(LENGTH(o.code), add(INDEX, 1))];
            if (!this.instance.fn.prelude && isAppending(i))
              return [index(), when(likely(isNext), append, when(inBounds(o), this.#storeElement(o, cls, c), outside))];
            outside = when(likely(isNext), append, outside);
          }
          return [index(), when(arm.safe ? YES : likely(inBounds(o)), this.#storeElement(o, cls, c), outside)];
        });
      case "present":
      case "has":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.how === "length") return this.made(YES, "B");
          if (arm.how === "computed") return this.made(this.#reflect("has", o, b, +(i.x === "own")), "B");
          if (arm.how === "element")
            return [
              index(),
              this.made(
                choose(inBounds(o), this.#isPresent(this.#loadElement(o, cls)), this.#isPresent(this.#spilled(o, cls))),
                "B",
              ),
            ];
          return this.made(
            or(
              ...arm.steps!.map(s =>
                "field" in s ? this.#isPresent(this.#loadField(this.#holder(o, s), s.field)) : YES,
              ),
            ),
            "B",
          );
        });
      case "delete":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          const remove = (key: Operand) => native("table_delete", addressOf(this.#table(o, cls)), key);
          if (arm.how === "element")
            return [
              index(),
              when(
                inBounds(o),
                [
                  this.#storeElement(o, cls, HOLE),
                  cls.sparse &&
                    !cls.attributed &&
                    mayThin(i, cls) &&
                    when(unlikely(mayBeThin(o)), this.#onFar("thin", o, cls, INDEX)),
                ],
                cls.strays && native("stray_set", addressOf(this.#table(o, cls)), as(b, "V"), HOLE.code),
              ),
            ];
          if (!arm.field) return native("reflect_delete", o.code, as(b, "V"));
          return arm.field.external ? remove(this.image.key(arm.field.key)) : this.#storeField(o, arm.field, HOLE);
        });
      case "keys":
        return native("reflect_keys", a.code, as(b, "P"), +i.x);
      case "copy":
        for (const from of b.type.cls)
          for (const slot of plan.slots(from))
            for (const held of plan.pointees(slot.type)) this.shared.getOrInsert(held, i);
        return elements((o, to) =>
          (i.arms.length * b.type.cls.length > 6 ? [] : b.type.cls).reduce(
            (rest, from) => this.#copyFields(o, to, b, from, rest),
            this.#unlessRefused(native("reflect_copy", o.code, as(b, "P"), +!!i.x)),
          ),
        );
      case "at":
        return elements((array, cls) => {
          const inside = this.#unlessHole(this.#loadElement(array, cls), absent());
          if (cls.kind === "typed" && this.mayFindDetached(i))
            return [index(), when(likely(inBounds(array)), inside, this.detachedElement())];
          if (!cls.sparse) return [checkedIndex(array), inside];
          return [
            index(),
            when(likely(inBounds(array)), inside, this.#unlessHole(this.#spilled(array, cls), absent())),
          ];
        });
      case "put":
        return elements((array, cls) => [checkedIndex(array), this.#storeElement(array, cls, c)]);
      case "clear":
        return elements((array, cls) => [
          checkedIndex(array),
          this.#replace(
            this.#element(array, cls),
            cls.elements.type,
            store(this.#element(array, cls), zero(plan.elementRep(cls))),
          ),
        ]);
      case "swap":
        return elements((array, cls) => {
          if (i.x) return native(`array_${i.x}`, array.code, this.index(b), this.index(c), this.#elementSize(cls));
          const [x, y] = [INDEX, OTHER].map(n => this.#element(array, cls, n));
          const old = local("old", x.rep);
          return [
            checkedIndex(array),
            set(OTHER, this.index(c)),
            checkBounds(array, OTHER),
            set(old, load(x)),
            store(x, load(y)),
            store(y, old),
          ];
        });
      case "push":
      case "pop":
      case "shift":
      case "truncate":
      case "reserve":
        return elements((array, cls) => {
          if (cls.kind === "typed")
            return i.op !== "reserve" && this.typeError(YES, "Attempted to assign to readonly property.");
          if (i.op === "push" && cls.sparse)
            return once(load(this.#farLength(array, cls)), far =>
              when(likely(eq(far, 0)), this.#push(array, cls, b), this.#storeFar(array, cls, far, b)),
            );
          if (i.op === "push") return this.#push(array, cls, b);
          if (i.op === "reserve") return this.#reserve(array, cls, this.index(b));
          if (i.op === "truncate" && i.x === "shrink")
            return [index(), this.#truncate(array, cls), native("array_fit", array.code, this.#elementSize(cls))];
          if (i.op === "truncate") return i.x !== "changes" && [index(), this.#truncate(array, cls)];
          const [p, place] = [array.code, this.#element(array, cls, i.op === "shift" ? int(0) : INDEX)];
          return [
            checkBounds(array, int(0)),
            set(INDEX, sub(lengthOf(p), 1)),
            store(LENGTH(p), INDEX),
            this.#unlessHole(this.#loadElement(array, cls, i.op === "shift" ? int(0) : INDEX), absent(), true),
            // The collector may search all the storage of an array that the stack points to.
            this.plan.isTraced(cls.elements.type) && /^[RV]$/.test(place.rep) && store(place, zero(place.rep)),
            // One less of capacity, and SHIFTED.
            i.op === "shift" && [
              increase(DATA(p), this.#elementSize(cls)),
              store(EXTRA(p), bitOr(sub(load(EXTRA(p)), 4), 2)),
            ],
          ];
        });
      case "create":
        return this.#dispatch(a, i.arms, ({ creates }, proto) =>
          this.allocate(creates!, o => [
            creates!.delegate && [this.share(proto), this.#storeField(o, creates!.delegate, proto, true)],
            this.#finish(o),
          ]),
        );
      case "object":
      case "box":
      case "closure":
      case "cell": {
        const keys: Key[] = i.x?.keys ?? [];
        const fill = (o: Value) => keys.map((key, n) => this.#storeField(o, i.cls!.fields.get(key)!, args[n], true));
        return this.allocate(i.cls!, o => [fill(o), this.#finish(o)], 0, keys);
      }
      case "array": {
        const cls = i.cls!;
        // An array that will grow starts with some room next to its header.
        const spare =
          cls.tuple || isNever(cls.elements.type)
            ? 0
            : this.ownership.onStack.has(i)
              ? 96
              : !this.instance.fn.prelude && args.length && !this.#mayPileUp(cls) && isFilledInLoop(i)
                ? 128
                : this.instance.fn.prelude
                  ? args.length
                    ? 32
                    : 48
                  : args.length || this.#mayPileUp(cls)
                    ? 0
                    : 48;
        const withRoom = (spare: number) => {
          const capacity = Math.max(args.length, Math.floor(spare / this.#elementSize(cls)));
          const bytes = capacity * this.#elementSize(cls);
          const inline = bytes <= 256;
          const fill = (o: Value) => [
            inline
              ? [store(DATA(o.code), add(o.code, plan.layout(cls).size)), store(EXTRA(o.code), capacity << 2)]
              : this.#reserve(o, cls, int(args.length)),
            store(LENGTH(o.code), args.length),
            this.constantElements(load(DATA(o.code)), plan.elementRep(cls)) ??
              args.map((v, n) => this.#putElement(o, cls, int(n), v, inline)),
            this.#finish(o),
          ];
          return this.allocate(cls, fill, inline ? (bytes + 3) & ~3 : 0);
        };
        const asks =
          (spare === 48 || spare === 32) &&
          this.instance.fn.prelude &&
          hasDirective(this.instance.fn, "use expected lengths");
        if (!asks) return withRoom(spare);
        const short = when(native("expects_one_element"), withRoom(8), withRoom(16));
        return when(native("expects_short_list"), short, withRoom(spare));
      }
      case "typed":
        return this.allocate(i.cls!, o => [
          native("inferred_zeroed", o.code, this.index(b), this.#elementSize(i.cls!)),
          this.#finish(o),
        ]);
      case "call":
      case "new":
        if (isConversion(i) && T.within(c.type, T.NUMBER)) return this.result(c);
        // A sign is hard to predict.
        if (isMathCall(i, "abs", 1) && c.rep === "f64") return this.made(node("Abs", "d", [c.code]), "f64");
        if (isMathCall(i, "abs", 1) && c.rep === "i64") return this.made(max(c.code, sub(int(0), c.code)), "i64");
        return this.#dispatch(args[i.on], i.arms, ({ target, creates, field, prototype }, narrowed) => {
          const values = args.with(i.on, narrowed);
          if (!creates) return this.#call(target!, values);
          return this.instantiate(creates, prototype!, o => {
            const discard = this.ownership.onStack.has(i)
              ? this.#dropInFrame(creates, o.code)
              : this.giveUp(this.#finished(o), true);
            const use = (r: Value, owned: boolean) =>
              when(this.isKind(r, "%object"), r.type.cls.length > 0 && [this.result(r, owned), discard], [
                this.#discard(r, owned),
                this.#finish(o),
              ]);
            return [
              field && [this.share(narrowed), this.#storeField(o, field, narrowed, true)],
              this.ownership.ownedParams.has(target!.params[1]!) && this.share(o),
              this.#call(target!, values.with(1, o), use, discard),
            ];
          });
        });
    }
    throw new Error(`cannot emit ${i.op}`);
  }

  /** Goes on in the copy of the function that does not guess. */
  #leave(where: "before" | "after"): Code {
    const i = this.instr;
    const integers = this.#integers!;
    const live = new Set([
      ...integers.liveAfter.get(i)!,
      ...(where === "before" ? i.args.filter(v => integers.has(v)) : []),
    ]);
    return [
      [...live].map(v => set(this.variable(v), as(this.value(v), this.plan.rep(v.type)))),
      // The other copy drops these, for all it knows of them.
      [...this.held].map(
        v => integers.numbers.has(v) && !live.has(v) && set(this.variable(v), as(this.literal(0), "V")),
      ),
      goto(`${where}${i.id}`),
    ];
  }
  /** Input is not always as it seems, so the loops of the other copy are not to be compiled as rare code. */
  #asGuessed(holds: Node) {
    return this.isGuessedNumber && this.#integers!.hasLoops && !this.plan.inference.snapshot.open
      ? holds
      : likely(holds);
  }
  #checkGuess(v: Value, leave: "before" | "after") {
    if (v.rep === "i64" && v.type.lo >= T.INT32.lo && v.type.hi <= T.INT32.hi)
      return this.#setGuessed(this.instr, v.code);
    return once(["i64", "N", "f64"].includes(v.rep) ? v.code : unbox(as(v, "V")), found =>
      once(found.kind === "d" ? toInteger(found) : found, x =>
        when(
          this.#asGuessed(
            found.kind === "d"
              ? eq(bits(toDouble(low(x))), bits(found))
              : this.#integers!.small.has(this.instr)
                ? isSmall(x)
                : below(x, 2 ** 32),
          ),
          this.#setGuessed(this.instr, x),
          this.#leave(leave),
        ),
      ),
    );
  }
  /** Ends the instruction with a number. An integer has to be one of 32 bits, signed or not. */
  protected madeNumber(code: Node, rep: Rep): Code {
    const i = this.instr;
    const isInteger = this.#integers?.guessed.has(i);
    if (!this.#integers?.numbers.has(i) || (isInteger && (rep !== "i64" || this.#integers.small.has(i))))
      return this.made(code, rep);
    return [this.#setGuessed(i, isInteger ? code : convert(code, rep, "f64")), goto(`guessed${i.id}`)];
  }
  protected get isGuessedNumber() {
    return !!this.#integers?.numbers.has(this.instr);
  }
  #guessNumber(i: Instr): Code {
    const isInteger = this.#integers!.guessed.has(i);
    const [a, b] = i.args.map(v => this.value(v));
    const computes = [a, b ?? a].every(v => v && T.within(v.type, T.NUMBER));
    const adds = i.op === "binary" && [a, b].every(v => T.within(v.type, T.NUMBER | T.UNDEF));
    if (computes && !isInteger && (i.op === "pi" || i.op === "tonumber")) return this.#setGuessed(i, this.double(a));
    const found = this.variable(i);
    const check = this.#integers!.small.has(i)
      ? this.#checkGuess(this.typed(found, i.type), "after")
      : !isInteger
        ? when(this.#asGuessed(isNumber(found)), this.#setGuessed(i, unbox(found)), this.#leave("after"))
        : once(toInteger(unbox(found)), x =>
            when(
              likely(and(eq(bits(toDouble(x)), bits(unbox(found))), below(add(sar(x, 32), 1), 2))),
              this.#setGuessed(i, x),
              this.#leave("after"),
            ),
          );
    return [
      adds ? this.binary(i.x, a, b, DOUBLE) : this.operation(i),
      this.#integers!.truncated.has(i) && when(unlikely(eq(found, 0)), set(found, as(this.literal(0), "V"))),
      this.#integers!.compared.has(i) &&
        when(
          unlikely(below(found, 2)),
          set(found, choose(eq(found, 0), as(this.literal(NaN), "V"), as(this.literal(0), "V"))),
        ),
      check,
      label(`guessed${i.id}`),
    ];
  }
  #guess(i: Instr): Code {
    const integers = this.#integers!;
    if (integers.hits.has(i)) return this.operation(i);
    if (integers.numbers.has(i) && !(integers.guessed.has(i) && integers.follows(i))) return this.#guessNumber(i);
    if (!integers.follows(i))
      return [this.operation(i), this.#checkGuess(this.typed(this.variable(i), i.type), "after")];
    const [x, y] = ingredients(i).map(v => as(this.value(v), "i64"));
    if (i.op !== "binary") {
      const narrows = integers.small.has(i) && integers.numbers.has(i.args[0]);
      return when(narrows ? likely(isSmall(x)) : YES, this.#setGuessed(i, x), narrows && this.#leave("before"));
    }
    const result = OPERATORS[i.x](x, y);
    const step = constantOf(i.args[1].type)?.value * (i.x === "+" ? 1 : i.x === "-" ? -1 : NaN);
    if (integers.small.has(i) && x.op === "SExt32" && Math.abs(step) < 2 ** 30) {
      const fits = integers.hasRoomFor(i.args[0], step)
        ? YES
        : step > 0
          ? le(low(x), T.INT32.hi - step)
          : ge(low(x), T.INT32.lo - step);
      return when(likely(fits), this.#setGuessed(i, add(low(x), step)), this.#leave("before"));
    }
    const guards: Node[] = [];
    if (i.x === "%") guards.push(gt(y, 0), or(ge(x, 0), ne(result, 0)));
    if (i.x === "*") {
      const narrow = integers.bound(i.args[0]) * integers.bound(i.args[1]) <= 2 ** 62;
      guards.push(narrow ? YES : eq(mulHigh(x, y), sar(result, 63)));
      if (!integers.signless.has(i) && !i.args.some(v => constantOf(v.type)?.value > 0))
        guards.push(or(likely(ne(result, 0)), ge(bitOr(x, y), 0)));
    }
    return when(
      likely(
        and(...guards, integers.small.has(i) ? isSmall(result) : integers.bound(i) < T.SAFE ? YES : isSafe(result)),
      ),
      this.#setGuessed(i, result),
      this.#leave("before"),
    );
  }
  protected concatIf(areStrings: Node, parts: Node[], otherwise?: () => Code): Code {
    const { node, args } = this.instr;
    const left = base(args[0]);
    const repeats = left.op === "phi" || left.op === "concat" || node?.operator === "+=";
    const web = this.#builders?.appends.get(this.instr);
    if (parts.length === 2 && web === undefined)
      return when(areStrings, this.made(native(repeats ? "str_append" : "str_add", ...parts), "P"), otherwise?.());
    const [list, own] = [listSlot("parts", 8 * parts.length), local(`own${web}`, "P")];
    if (parts.length === 2)
      return once(native("str_extend", ...parts, own), sum => [
        when(and(ne(sum, parts[0]), ne(sum, parts[1])), set(own, sum)),
        this.made(sum, "P"),
      ]);
    return [
      parts.map((part, n) => store(place("P", list, 8 * n, "parts"), part)),
      web === undefined
        ? this.made(native(repeats ? "str_concat_onto" : "str_concat", parts.length, list), "P")
        : [set(own, native("str_extend_all", parts.length, list, own)), this.made(own, "P")],
    ];
  }

  /** See Turn in pacing.h. */
  #turn(head: Block) {
    const at = this.#globals.getOrInsertComputed(`turn ${nameOf(this.instance)} ${head.id}`, () =>
      this.image.reserve(32),
    );
    return place("i64", at, 0, "turn");
  }
  #beginTurns(head: Block): Code {
    const start = this.#turn(head);
    return [when(unlikely(eq(load(start), 0)), native("begin_turns")), store(start, load(state("allocated")))];
  }
  #endTurn(head: Block): Code {
    const start = this.#turn(head);
    return once(load(state("allocated")), now =>
      when(unlikely(gt(sub(now, load(start)), 1 << 15)), native("end_turn", start.base), store(start, now)),
    );
  }
  protected block(b: Block, integers: Integers): Code {
    const { ownership } = this;
    const held = (this.held = new Set([...ownership.liveIn.get(b)!].filter(v => ownership.isOwned(v))));
    const heldOnStack = () => (held.size ? [...held].filter(v => ownership.onStack.has(v)).map(v => v.id) : []);
    let inUse = heldOnStack();
    const code: Code[] = [
      label(this.#label(b)),
      inUse.length > 0 && using(inUse),
      this.#turns?.starts.has(b) && this.#endTurn(this.#turns.starts.get(b)!),
    ];
    for (const i of b.instrs.slice(0, b.length)) {
      this.instr = i;
      const [ids, start] = [heldOnStack(), code.push(undefined) - 1];
      const live = i.liveAfter;
      const isBorrowed = (v: Instr) =>
        i.args.some((a, n) => !ownership.consumes(i, n) && ownership.needs(a).includes(v));
      i.args.forEach((v, n) => {
        if (i.op === "pi") return;
        if (this.checking && !STRUCTS.has(this.plan.rep(v.type)) && T.hasRef(v.type) && !constantOf(v.type))
          code.push(native("check_alive", as(this.value(v), "V")));
        if (!ownership.tracked(v) || !ownership.consumes(i, n)) return;
        const moved = !live.has(base(v)) && held.has(base(v)) && !isBorrowed(base(v)) && held.delete(base(v));
        if (!moved) code.push(this.share(this.value(v)));
      });
      const runs = i.dynamic === "runs" || (i.op === "native" && /^(dyn_frames|frames_capture)$/.test(i.x));
      if (runs || i.op === "call" || i.op === "new" || ownership.mayThrow(i))
        code.push(atFrame(this.#frameOf(i), runs, ownership.tails.calls.has(i)));
      for (const next of i === b.instrs.at(-1) ? b.succs : [])
        if (next.id > b.id && this.#turns?.loops.has(next)) code.push(this.#beginTurns(next));
      for (const web of this.#builders?.shares.get(i) ?? []) code.push(set(local(`own${web}`, "P"), 0));
      code.push(this.checkStack(i));
      code.push(this.#checkLength(i));
      if (this.#integers) code.push(integers.has(i) ? this.#guess(i) : this.operation(i));
      else if (integers.has(i) || integers.hits.has(i))
        code.push(label(`before${i.id}`), this.operation(i), label(`after${i.id}`));
      else code.push(this.operation(i));
      if (runs) code.push(atFrame(-1, false));
      if (ownership.isOwned(i)) held.add(i);
      if (!isNever(i.type)) for (const v of held) if (!live.has(v) && held.delete(v)) code.push(this.drop(v));
      if (this.#withSlot === i) ids.push(i.id);
      if (ids.length + inUse.length) code[start] = using((inUse = ids));
    }
    return [code, inUse.length > 0 && using([]), this.#unreachable()];
  }
  /** The collector may end a recursion of the program early. See recursion.h. */
  #lacksStack(needed = 0, mayEndEarly = false) {
    const { fn } = this.instance;
    const isLess = (room: number) => below(slot("top", 4), RUNTIME.STACK_BOTTOM + room + needed);
    if (hasDirective(fn, "use reserve")) return unlikely(isLess(STACK_RESERVE / 2));
    const lacksReserve = fn.prelude ? or(eq(load(state("is_in_message")), 0), isLess(STACK_RESERVE / 2)) : YES;
    const isLow = mayEndEarly ? below(slot("top", 4), load(state("own_stack_limit"))) : isLess(STACK_RESERVE);
    return and(unlikely(isLow), lacksReserve);
  }
  #allocating?: Set<Instance>;
  protected checkStack(i: Instr): Code {
    if (!this.plan.recursions.has(i)) return false;
    const stops = !this.instance.fn.prelude && this.plan.inference.snapshot.realm?.__mentions?.limitsFromDisk;
    // The prelude may count on the room that it has checked for, but not on what the program's functions do.
    const isOwn = !this.instance.fn.prelude || (i.op !== "entry" && targets(i).every(f => !f.fn.prelude));
    this.#allocating ??= this.hasParts ? new Set() : allocatingInstances(this.ownership);
    // An async generator has taken its request by the time that its frame runs, and would stay busy. See "$$request".
    const isAsked = ({ fn, callee }: Instance) =>
      fn.node.async && fn.node.generator && callee.code!.resume && !callee.code!.isEntry;
    const calls = i.op === "entry" ? this.instance.instrs() : [i];
    const lacksStack = this.#lacksStack(
      isOwn ? RUNTIME.LIBRARY_STACK : 0,
      isOwn && this.#allocating.has(this.instance) && !calls.flatMap(targets).some(isAsked),
    );
    return when(or(lacksStack, stops ? IN_LINE.host_may_stop() : NO), this.#throw(call("stack_overflow", [])));
  }
  #loops = new Map<Instance, Procedure>();
  /** Stands in for `f` once the stack is deep. See tails.ts. */
  #loopOf(f: Instance): Procedure {
    const [id, waiting] = [f.id + 1, this.global("tail call", "i64")];
    const params = this.#params(f).map(([n, rep]) => ({
      n,
      given: argument(n, rep),
      value: this.typed(local(`passed${n}`, rep), f.params[n]!.type),
      saved: wordsOf(argument(n, rep)).map((word, at) =>
        this.global(`tail ${id} ${n} ${at}`, { w: "B", d: "f64" }[word.kind as string] ?? "i64"),
      ),
    }));
    const borrowed = params.filter(p => !this.ownership.ownedParams.has(f.params[p.n]!)).map(p => p.value);
    const pointers = borrowed.filter(v => v.rep === "P" || v.rep === "V").map(v => v.code);
    const [invoke, result] = this.#invoke(
      f,
      f.params.map((_, n) => params.find(p => p.n === n)?.value),
    );
    const [rep, bottom] = [this.resultRep(f), RUNTIME.STACK_BOTTOM];
    const body = seq(
      params.map(p => set(p.value.code, p.given)),
      once(native("tail_loop", id), top =>
        when(and(ne(top, 0), ...pointers.map(p => not(below(sub(p, bottom), sub(top, bottom))))), [
          borrowed.map(v => this.share(v)),
          params.map(p => wordsOf(p.given).map((word, at) => store(p.saved[at], word))),
          store(waiting, id),
          ret(rep === "void" ? undefined : zero(rep)),
        ]),
      ),
      label("again"),
      atFrame(this.frames.push([{ name: "", flags: UNSEEN, end: id }, placeAt(0)]) - 1, false, true),
      invoke,
      when(ne(load(waiting), id), ret(rep === "void" ? undefined : result.code)),
      store(waiting, 0),
      params.map(p => wordsOf(p.value.code).map((word, at) => set(word, load(p.saved[at])))),
      // They would be roots for good if a variable that shares their card is ever written.
      params.map(p => wordsOf(p.given).map((word, at) => word.kind === "i" && store(p.saved[at], 0))),
      goto("again"),
    );
    return { name: `loop_${nameOf(f)}`, params: params.flatMap(p => wordsOf(p.given)), body, inline: false };
  }
  frames: Frame[] = [[{ name: "", flags: UNSEEN, end: 0 }, placeAt(0, TAIL_CALL)]];
  /** What each of them is evaluating, if it is the program's. */
  quoted: Instr["node"][] = [];
  protected owner!: FrameOwner;
  #frameOf(i: Instr) {
    const place = places[i.site];
    if (!place || (this.owner.flags === UNSEEN && place % ACTIONS !== NEW)) return -1;
    this.quoted[this.frames.length] = this.instance.fn.prelude ? undefined : quotedNode(i);
    return this.frames.push([this.owner, place]) - 1;
  }
  checking = false;
  protected guessesNumbers = true;
  protected hasParts = false;
  /** The size up to which a procedure is inlined. */
  protected smallProcedure = 450;
  protected function(f: Instance): Procedure {
    this.instance = f;
    this.#firstValue = f.blocks[0].instrs[0].id;
    this.owner = ownerOfCode(f.callee, this.plan.inference.snapshot);
    if (this.#turns && !this.plan.options.without.includes("appends")) this.#builders = new Builders(f);
    const [integers, restoreCalls] = withOperators(
      f,
      () =>
        new Integers(
          f,
          !this.plan.options.without.includes("integers"),
          this.guessesNumbers && !f.fn.prelude,
          this.plan.inference.snapshot.open,
        ),
    );
    const body: Code[] = [...new Set(this.#builders?.appends.values())].map(web => set(local(`own${web}`, "P"), 0));
    for (this.#integers of integers.any ? [integers, undefined] : [undefined]) {
      if (!this.#integers) restoreCalls();
      this.#jumpedTo = new Set([f.blocks[0]]);
      this.#chained.clear();
      this.#chains = new Chains(f, this.#canSkip);
      const blocks: Code[] = [];
      for (const b of this.#jumpedTo) blocks[b.id] = this.block(b, integers);
      body.push(blocks);
    }
    const isTopLevel = f.fn === this.plan.inference.snapshot.main;
    const needsFrame = isTopLevel || isNever(f.result.type) || isRare(f) || this.plan.holders.has(f);
    return {
      name: nameOf(f),
      params: this.#params(f).flatMap(([n, rep]) => wordsOf(argument(n, rep))),
      body: seq(body),
      inline: needsFrame ? false : hasDirective(f.fn, "use inline") || undefined,
      hasTurns: f.blocks.some(b => this.#turns?.loops.has(b)),
      isHeavy: this.#turns?.isHeavy(f),
      mindsLitter: isTopLevel || (!f.fn.prelude && f.blocks.some(b => b.guarded)),
      litters: f.blocks.some(b => b.preds.some(p => p.id >= b.id) && b.phis.some(v => this.plan.isTraced(v.type))),
    };
  }

  #children(o: Value, each: (v: Value) => Node): Code {
    const [c] = o.type.cls;
    const element = c.indexed ? each(this.#loadElement(o, c)) : NOTHING;
    return [
      // What is in the side table is left to the collector.
      this.plan.inlineFields(c).map(f => each(this.#loadField(o, f, false))),
      element !== NOTHING &&
        when(this.#holdsUnique(c), [set(INDEX, 0), loop(inBounds(o), element, set(INDEX, add(INDEX, 1)))]),
    ];
  }
  /** An `Outline`. */
  #outline(c: Class): number[] {
    const { plan } = this;
    const { table, attributes } = plan.layout(c);
    /** Those of the fields, and those of an element. */
    const stepsTo = (isWanted: (type: Type) => boolean) => {
      const ofFields = (c: Class, at: number) =>
        plan.inlineFields(c).flatMap(f => steps(f.type, plan.fieldRep(f), at + f.offset));
      const steps = (type: Type, rep: Rep, at: number): number[] =>
        !isWanted(type)
          ? []
          : STRUCTS.has(rep)
            ? ofFields(plan.classOfRep(rep)!, at)
            : [at | (rep === "V" ? 0 : 32 << 16)];
      return [ofFields(c, 0), c.kind === "array" ? steps(c.elements.type, plan.elementRep(c), 0) : []];
    };
    const isNumeric = (type: Type, rep: Rep): boolean =>
      STRUCTS.has(rep)
        ? plan.inlineFields(plan.classOfRep(rep)!).every(f => isNumeric(f.type, plan.fieldRep(f)))
        : !T.hasRef(type);
    const areNumbers = c.kind === "array" && isNumeric(c.elements.type, plan.elementRep(c));
    const areValues = c.kind === "array" && plan.elementRep(c) === "V";
    const [fields, element] = stepsTo(type => plan.isTraced(type));
    const fixed = stepsTo(T.hasRef).map((all, n) => [...new Set(all).difference(new Set(n ? element : fields))]);
    const counts = fixed[0].length | (fixed[1].length << 16);
    const flags = +(c.kind === "typed") | (+areNumbers << 1) | (+areValues << 2) | (+!!counts << 3);
    return [
      this.image.array([...fields, ...element, ...(counts ? [counts, ...fixed.flat()] : [])]),
      fields.length | (element.length << 16),
      (c.indexed ? this.#elementSize(c) : 0) | (table << 16),
      attributes | (c.indexed || table || attributes ? 1 << 16 : 0) | (flags << 24),
    ];
  }
  /** The start of a `Description`. */
  #description(c: Class): number[] {
    const { plan, image } = this;
    const { snapshot } = plan.inference;
    const { table, attributes } = plan.layout(c);
    const order = new Map((c.ordered ?? []).map((key, n) => [key, n]));
    const position = (f: Field) => order.get(f.key) ?? order.size;
    for (const key of c.fields.keys()) if (!isHidden(key)) image.key(key);
    const fields = [...plan.inlineFields(c), ...c.fields.values().filter(f => f.external && c.accessors.has(f.key))]
      .filter(f => !isHidden(f.key))
      .sort((a, b) => position(a) - position(b));
    const rows = fields.flatMap(f => {
      const d = c.accessors.get(f.key) ?? (c.singleton && snapshot.properties(c.singleton).get(f.key));
      return [image.key(f.key), f.offset, MEMBER_REPS.indexOf(plan.fieldRep(f)) | (d ? flagsOf(d) << 16 : 0)];
    });
    const members = image.array([...rows, 0]);
    const index = image.keySet(
      fields.map(f => f.key),
      n => members + 12 * n,
    );
    const builtin = snapshot.builtins.has(c.proto);
    const proto = !builtin && plan.inference.objects.get(c.proto)?.reflected ? image.address(c.proto) : 0;
    const isError = !c.singleton && (c.fields.has(HIDDEN + "error") || c.statics.some(types.isNativeError));

    const lacks = (key: string) => c.fields.get(`${HIDDEN}lacks_${key}`);
    const unlisted = ["message", "cause", "stack", "line", "column", "sourceURL"].filter(
      key =>
        (c.attributed || !c.has(key) || !c.fields.get(key)!.defined) &&
        !(lacks(key) && !lacks(key)!.offset && constantOf(lacks(key)!.type)?.value),
    );
    const implicit =
      c.code && !c.singleton
        ? image.keySet(["name", "length", ...(snapshot.prototypeFor(c.code.fn) ? ["prototype"] : [])], n =>
            n < 2 ? 3 : 5,
          )
        : 0;
    const inherited = new Map<Key, number>();
    for (let o = builtin && c.proto; o; o = Object.getPrototypeOf(o))
      for (const [key, d] of snapshot.properties(o))
        if (!inherited.has(key))
          inherited.set(key, key === "stack" ? 1 : key === "__proto__" ? PROTO_SETTER : flagsOf(d) | 1);
    const flags = [...inherited.values()];
    const listed = fields
      .filter((f, n) => f.offset && typeof f.key === "string" && !(rows[3 * n + 2] & (1 << 16)))
      .map(f => f.key as string);
    const isPlain = !isError && !listed.some(key => /^[-\d]/.test(key));
    const guarded =
      !proto &&
      !c.delegate &&
      (!c.proto || c.proto === snapshot.realm.Object.prototype) &&
      fields.every((_, n) => !(rows[3 * n + 2] >> 16)) &&
      flags.every(f => f === PROTO_SETTER || !(f & ~1))
        ? image.key("__proto__")
        : 0;
    const isLiteral =
      guarded &&
      isPlain &&
      c.kind === "object" &&
      c.proto === snapshot.realm.Object.prototype &&
      !(c.indexed || c.shared || c.host || c.standIn || c.inherited) &&
      listed.length === fields.length &&
      [...plan.inlineFields(c)].every(f => !isHidden(f.key) || f.key === MAKER);

    return [
      members,
      index,
      image.keySet([...inherited.keys()], n => flags[n]),
      proto,
      table,
      attributes,
      isError ? image.keySet(unlisted, n => lacks(unlisted[n])?.offset || 1) : 0,
      implicit,
      this.#inheritedMembers(builtin ? c.proto : null),
      c.delegate?.offset ?? 0,
      isPlain ? image.array([listed.length, ...listed.map(key => image.key(key))]) : 0,
      attributes ? 0 : guarded,
      guarded,
      isLiteral ? IS_LITERAL : +!c.indexed,
      +fields.some(f => f.removable),
    ];
  }

  /** Where the image needs the address of a procedure. */
  fixups(): [number, string][] {
    return [...this.#patterns.names].map(([code, name]) => [this.image.dataOf(code) + code.byteLength - 4, name]);
  }
  protected arrangement(_patterns: Map<Int32Array, string>): Arrangement {
    if (this.hasParts || sanitized || this.plan.options.without.includes("hoisting")) return {};
    const names = new Set(hoistable(this.plan.instances).map(nameOf));
    return { rewrite: (name, lines) => (names.has(name) ? hoist(lines, this.image.mappedEnd) : lines) };
  }
  /** Returns the address of the `Realm`, if there is one. */
  protected finishProgram(_procedures: Procedure[]) {
    return 0;
  }
  program() {
    const { code, ...fields } = this.dataOfProgram();
    return { ...fields, ...code() };
  }
  /** The image is complete before the code is written out. */
  dataOfProgram() {
    const { plan, image } = this;
    const { roots, globals, thrown, snapshot } = plan.inference;
    // Every run writes to these, so they come before what the functions add to the image.
    const stored = [...globals]
      .filter(([, { type }]) => !constantOf(type) && !isNever(type))
      .map(([g, { type }]) => ({ g, type, at: this.global(`g${g.id}`, plan.rep(type)) }));
    const procedures = plan.instances.map(f => this.function(f));
    const define = (name: string, params: Node[], body: Code, inline = false) =>
      procedures.push({ name, params, body: seq(body, ret()), inline, endsTraces: name === "uncaught" });
    const classes = [...plan.tags.keys()].filter(c => !plan.values.has(c));
    const [p, depth] = [parameter("p"), parameter("depth", "w")];
    this.unique = new Set(classes.filter(c => this.#mayBeUnique(c)));
    for (const c of classes.filter(c => plan.mayBeOwned(c))) {
      const children = seq(this.#children(pointerTo(c, p), v => this.giveUp(v, true, depth)));
      const storage =
        c.kind === "typed"
          ? when(ne(bitAnd(load(HEADER(p)), RUNTIME.OWNS_BYTES), 0), native("bytes_free", p))
          : c.indexed && when(ne(bitAnd(load(EXTRA(p)), 1), 0), native("array_free", p));
      define(`clear${c.id}`, [p, depth], [children, storage], true);
      define(
        `free${c.id}`,
        [p, depth],
        this.unique.has(c) && [
          children !== NOTHING && when(unlikely(gt(depth, MAX_DESTRUCTOR_DEPTH)), ret()),
          call(`clear${c.id}`, [p, add(depth, 1)]),
          this.checking || IS_FOR_STRESS
            ? native("spoil", p)
            : recycle(p, c.kind === "array" ? undefined : plan.layout(c).size),
        ],
        children === NOTHING,
      );
    }
    const cases = [...this.unique].map((c): [Node, number[]] => [call(`free${c.id}`, [p, depth]), [plan.tags.get(c)!]]);
    define("free_any", [p, depth], select(this.tagAt(p), cases, NOTHING));

    const [offender, className] = [parameter("offender", p.kind), parameter("className", p.kind)];
    const [makeError, error] = this.#invoke(roots.newTypeError, [
      undefined,
      undefined,
      this.literal([...this.#messages.keys()].join("")),
      this.typed(shr(p, 10), T.LENGTH),
      this.typed(add(shr(p, 10), bitAnd(shr(p, 2), 255)), T.LENGTH),
      this.typed(offender, plan.inference.offenders, "V"),
      this.typed(className, T.make(T.ATOM)),
    ]);
    define("type_error", [p], call("type_error_about", [p, bitAnd(p, 1), int(image.address(""))]));
    // Nothing could catch an overflow in there, so it may use the reserve like the bridge.
    const usesReserve = state("is_in_message");
    const withReserve = (code: Code) =>
      once(load(usesReserve), before => seq(store(usesReserve, 1), code, store(usesReserve, before)));
    define("type_error_about", [p, offender, className], [
      withReserve(makeError),
      store(this.#thrown, as(error, "V")),
      store(this.throwing, YES),
    ]);
    for (const name of ["stack_overflow", "too_long"]) {
      const [make, made] = this.#invoke(roots.newStackOverflow, [
        undefined,
        undefined,
        this.literal(name === "too_long"),
      ]);
      const note = name === "stack_overflow" && native("note_overflow");
      define(name, [], [note, withReserve(make), store(this.#thrown, as(made, "V")), store(this.throwing, YES)]);
    }
    const [report] = this.#invoke(roots.uncaught, [
      undefined,
      undefined,
      this.typed(load(this.#thrown), thrown.type, "V"),
    ]);
    define("uncaught", [], [store(this.throwing, NO), withReserve(report), native("sys_exit", 1)]);
    for (const { at } of stored)
      if (seedOfInspector() && /^(N|[Niu]\d+)$/.test(at.rep))
        image.hideFromInspector(Number(at.base.x), plan.sizeOf(at.rep));
      else image.holds(Number(at.base.x), at.rep);
    const [main] = this.#invoke(roots.main, []);
    const stores = stored.map(({ g, at }) => g.initialized && store(at, as(this.literal(g.value, true), at.rep)));
    define("set_globals", [], stores);
    define("run", [], [
      [...snapshot.unset].map(name => native("assume_unset", image.address(name))),
      main,
      // The frames of the loop last, and may have slots that nothing writes.
      native("scrub_stack"),
      this.#invoke(roots.drainJobs, [])[0],
    ]);
    procedures.push(...this.#loops.values());
    procedures.push(...this.#patterns.procedures, ...snapshot.wasm.procedures());

    const outlines = new Uint32Array(4 * (plan.tags.size + 16));
    const descriptions = new Uint32Array(16 * (plan.tags.size + 16));
    for (const c of classes) {
      if (c.reflected) descriptions.set(this.#description(c), 16 * plan.tags.get(c)!);
      if (c.kind === "symbol" || c.kind === "bigint") descriptions[16 * plan.tags.get(c)! + IS_PRIMITIVE] = 1;
      if (!c.dynamic) outlines.set(this.#outline(c), 4 * plan.tags.get(c)!);
    }
    const flags = this.#questions.keys().filter(name => this.#questions.get(name)!.some(c => this.unique.has(c)));
    const results_size = 8 * Math.max(1, ...[...STRUCTS.values()].map(words => words.length));
    const scratch = image.reserve(results_size);
    return {
      jobs: plan.inference.snapshot.open ? image.address(plan.inference.snapshot.prelude("jobs")) : 0,
      realm: this.finishProgram(procedures),
      code: () =>
        linearize(
          procedures,
          [...ENTRIES, ...plan.inference.entries.values().map(nameOf), ...this.#patterns.names.values()],
          new Set(flags),
          scratch,
          this.smallProcedure,
          this.arrangement(this.#patterns.names),
        ),
      results: scratch,
      results_size,
      checking: +this.checking,
      tags: plan.tags.size + 16,
      outlines: image.array(outlines),
      ...HEAP_FIELDS,
      regions_hold: +plan.arena
        .values()
        .some(c => c.attributed || plan.layout(c).table || plan.slots(c).some(s => plan.isTraced(s.type))),
      max_bytes: plan.inference.snapshot.maxBytes,
      max_position: plan.inference.snapshot.maxPosition,
      too_long: plan.inference.snapshot.tooLong,
      has_ropes: +!plan.options.without.includes("ropes"),
      descriptions: image.array(descriptions),
      ...image.finish(),
    };
  }
}
