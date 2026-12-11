// SSA with types and ownership to the low-level IR.
import { hasDirective } from "./lower";
import {
  NO,
  NOTHING,
  OOPS,
  YES,
  add,
  and,
  below,
  bitAnd,
  bitOr,
  bitXor,
  bits,
  call,
  choose,
  constant,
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
  loop,
  low,
  lt,
  mod,
  mul,
  mulHigh,
  ne,
  node,
  not,
  once,
  or,
  parameter,
  ret,
  sar,
  select,
  seq,
  set,
  shl,
  shr,
  signed,
  slot,
  sub,
  toDouble,
  toInteger,
  umod,
  unlikely,
  unsigned,
  variable,
  when,
  wordsOf,
  type Code,
  type Node,
  type Operand,
  type Procedure,
} from "./lir";
import { linearize } from "./linearize";
import {
  DATA,
  EXTRA,
  HEADER,
  IMMORTAL,
  INDICES,
  LENGTH,
  NO_INDEX,
  STRUCTS,
  byteAt,
  convert,
  freeCell,
  increase,
  isInteger,
  isNonzero,
  isNumber,
  isReference,
  isSafe,
  lengthOf,
  load,
  local,
  max,
  min,
  native,
  newCell,
  newInArena,
  place,
  primitive,
  purify,
  shaped,
  state,
  store,
  tableGet,
  toInt32,
  toNumber,
  unbox,
  zero,
  type Place,
} from "./primitives";
import { RUNTIME } from "./runtime";
import { types } from "node:util";
import { HIDDEN } from "./scope";
import { Image, STRING_TAG } from "./image";
import {
  ANY_NAME,
  keyOf,
  mayBeFar,
  mayStray,
  type Arm,
  type Class,
  type Field,
  type Instance,
  type Step,
} from "./infer";
import { Integers } from "./integers";
import { compilePatterns } from "./patterns";
import { NATIVES } from "./natives";
import { parameterOf, type Ownership } from "./ownership";
import { created, flagsOf, isVisible, written, type Plan, type Rep } from "./plan";
import { isHidden, type Key } from "./snapshot";
import { base, type Block, type Instr } from "./ssa";
import * as T from "./types";
import { constantOf, isNever, type Type } from "./types";

/** An expression without side effects. */
interface Value {
  code: Node;
  rep: Rep;
  type: Type;
  /** The same value as an i64, where it has been guessed to be one. */
  integer?: Node;
}

const NUMBER_TAG = 5;
/** For the frames between two checks, and for the runtime. */
const STACK_RESERVE = 8 << 20;
const DEAD = IMMORTAL | 9;
const MAX_DESTRUCTOR_DEPTH = 256;
const OPERATORS: Record<string, (a: Node, b: Node) => Node> = {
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
  "%": mod,
  "&": bitAnd,
  "|": bitOr,
  "^": bitXor,
  "<<": shl,
  ">>": sar,
  ">>>": shr,
};
const HOLE: Value = { code: int(4), rep: "P", type: T.make(T.HOLE) };
/** The procedures that the runtime calls. */
export const ENTRIES = ["run", "release_globals", "free_any", "clear_any", "visit_children", "match"];
const [INDEX, OTHER] = [variable("index"), variable("other")];
const MEMBER_REPS = ["B", "R", "i32", "N32", "i64", "N", "f64", "V", "weak"];
/** The values of this type that name the property. */
const spellings = (key: Key, t: Type) => [
  key,
  ...(typeof key === "string"
    ? [+key, undefined, null, true, false].filter(x => `${x}` === key && t.bits & ~T.STRING)
    : []),
];
const identifier = (name: string) => name.replace(/\W/g, "_").slice(0, 40);
const nameOf = (f: Instance) =>
  `${identifier(f.fn.name || (f.fn.node.parent?.left?.property?.name ?? "")).replace(/^(?=\d|$)/, "fn")}_js${f.id}`;
function as(v: Value, rep: Rep) {
  // The conversion from 32 bits does not wait for the old contents of its register.
  const isNarrow = v.integer
    ? v.integer.op === "SExt32"
    : v.rep === "i64" && v.type.bits === T.INT && v.type.lo >= T.INT32.lo && v.type.hi <= T.INT32.hi;
  if (isNarrow && (rep === "f64" || rep === "V")) return convert(toDouble(low(v.integer ?? v.code)), "f64", rep);
  return v.integer ? convert(v.integer, "i64", rep) : convert(v.code, v.rep, rep);
}
const unguessed = (v: Value): Value => (v.integer ? { ...v, code: v.integer, rep: "i64" } : v);
const argument = (n: number, rep: Rep) => shaped(rep, (kind, word) => parameter(`a${n}.${word}`, kind));
const pointerTo = (c: Class, code: Node): Value => ({ code, rep: "P", type: T.instanceOf(c) });
const addressOf = (p: Place) => add(p.base, p.offset);
const inBounds = (array: Value, index = INDEX) => below(index, lengthOf(array.code));
const isRare = (f: Instance) => hasDirective(f.fn, "use rare");
const fails = (b: Block) =>
  b.instrs.some(i => i.arms.length === 1 && i.arms[0].target && isRare(i.arms[0].target)) ||
  !["jmp", "br", "ret"].includes(b.instrs[b.length - 1]?.op);
const isSmall = (x: Node) => (x.op === "SExt32" ? YES : eq(signed(low(x)), x));
const IS_SMALL_KEY = below(add(INDEX, 2 ** 30), 2 ** 31);
const INDEX_AS_KEY = add(shl(INDEX, 1), 1);
const IS_FAR = gt(INDEX, T.MAX_LENGTH);
const IS_STRAY = not(below(INDEX, 2 ** 32 - 1));
/** As in object.h. */
const PROTO_SETTER = 32;

export class Emitter {
  plan: Plan;
  image: Image;
  /** Classes that some code takes a second reference to. The others are uniquely owned and never counted. */
  shared = new Set<Class>();
  retains: Instr[] = [];
  #globals = new Map<string, number>();
  /** A count of one in a header. */
  #one: number;
  #messages = new Map<string, number>();
  #messagesLength = 0;
  #tagSets = new Map<string, number>();
  #keys = new Map<Key, number>();
  /** Typed arrays of different types may share storage. */
  #aliased: boolean;
  #instance!: Instance;
  #instr!: Instr;
  /** Set while the copy of a function that guesses integers is emitted. */
  #integers?: Integers;
  #held = new Set<Instr>();
  #jumpedTo = new Set<Block>();

  constructor(public ownership: Ownership) {
    this.plan = ownership.plan;
    this.image = new Image(this.plan);
    const typed = [...this.plan.tags.keys()].filter(c => c.kind === "typed" && c.name !== "Bytes");
    const buffers = typed.flatMap(c => [...new Set(c.statics.map(o => o.buffer))]);
    const reinterprets = this.plan.instances.some(f => f.fn.prelude && f.fn.name === "viewOfBuffer");
    this.#aliased = reinterprets || new Set(buffers).size < buffers.length;
    const { plan } = this;
    this.#one = 2 << Math.max(8, Math.ceil(Math.log2(plan.tags.size + 16)));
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

  #literal(value: unknown): Value {
    const type = this.plan.inference.typeOf(value);
    const rep = this.plan.rep(type);
    if (rep === "i64" || rep === "B")
      return { code: shaped(rep, kind => constant(kind, +(value as number))), rep, type };
    if (typeof value === "number") return { code: convert(constant("d", value), "f64", rep), rep, type };
    const address = int(this.image.address(value));
    return { code: STRUCTS.has(rep) ? load(place(rep, address, 0, "constant")) : address, rep, type };
  }
  #typed(code: Node, type: Type, rep = this.plan.rep(type)): Value {
    const constant = constantOf(type);
    if (constant) return this.#literal(constant.value);
    return { code: convert(code, rep, this.plan.rep(type)), rep: this.plan.rep(type), type };
  }
  #variable(v: Instr) {
    return local(`v${v.id}`, this.plan.rep(v.type));
  }
  #guessed(v: Instr) {
    return variable(`w${v.id}`, this.#integers!.small.has(v) ? "w" : "i");
  }
  #setGuessed(v: Instr, value: Node) {
    return set(this.#guessed(v), this.#integers!.small.has(v) ? low(value) : value);
  }
  #value(v: Instr): Value {
    if (this.ownership.isRaw(v)) return { code: argument(1, "P"), rep: "P", type: v.type };
    if (this.#integers?.guessed.has(v)) {
      const integer = this.#integers.small.has(v) ? signed(this.#guessed(v)) : this.#guessed(v);
      return { ...this.#typed(integer, v.type, "i64"), integer };
    }
    if (this.#integers?.hits.has(v) && v.type.bits & T.DOUBLE && this.plan.rep(v.type) === "V")
      return { code: this.#variable(v), rep: "V", type: T.make(T.DOUBLE) };
    return v.op === "const" ? this.#literal(v.x) : this.#typed(this.#variable(v), v.type);
  }
  #hasVariable(v: Instr) {
    return !isNever(v.type) && !constantOf(v.type) && v.op !== "const" && !this.ownership.isRaw(v);
  }
  #narrow(v: Value, type: Type): Value {
    return v.rep === "P" && this.plan.valueClass(type) ? v : this.#typed(v.code, type, v.rep);
  }
  #isSpecial(v: Value, code: number) {
    if (v.rep === "B") return code === 3 ? v.code : not(v.code);
    return STRUCTS.has(v.rep) ? eq(as(v, "P"), code) : eq(v.code, convert(int(code), "P", v.rep));
  }
  #isPresent(v: Value) {
    return v === HOLE ? NO : v.type.bits & T.HOLE ? not(this.#isSpecial(v, 4)) : YES;
  }
  #tagsOf(t: Type): number[] {
    const primitives = [0, 1, 2, 3, 4].filter(n => t.bits & (1 << n));
    if (t.bits & T.NUMBER) primitives.push(NUMBER_TAG);
    if (t.bits & T.STRING) primitives.push(STRING_TAG);
    return [...primitives, ...t.cls.flatMap(c => this.plan.tags.get(c) ?? [])];
  }
  #tagAt(p: Node) {
    return bitAnd(low(load(HEADER(p))), this.#one / 2 - 1);
  }
  #tag(v: Value, absent = 0) {
    if (v.rep[0] === "O")
      return choose(eq(as(v, "P"), 8), constant("w", this.plan.tags.get(v.type.cls[0])!), low(as(v, "P")));
    return once(as(v, "V"), x => {
      const isSpecial = v.type.bits & ~(T.STRING | T.NUMBER | absent) ? below(x, 16) : NO;
      return choose(
        v.type.bits & T.NUMBER ? isNumber(x) : NO,
        constant("w", NUMBER_TAG),
        choose(isSpecial, low(x), this.#tagAt(x)),
      );
    });
  }
  /** A test that tells two disjoint parts of the value's type apart. */
  #test(v: Value, yes: Type, no: Type): Node {
    if (isNever(yes) || isNever(no)) return isNever(yes) ? NO : YES;
    const cost = (t: Type) => this.#tagsOf(t).length + (T.hasRef(t) ? 100 : 0);
    if (cost(no) < cost(yes)) return not(this.#test(v, no, yes));
    const tags = this.#tagsOf(yes);
    const immediate = tags
      .filter(tag => tag <= NUMBER_TAG)
      .map(tag => (tag < NUMBER_TAG ? this.#isSpecial(v, tag) : isNumber(v.code, v.rep)));
    if (tags[0] === 0 && tags[1] === 1 && (v.rep === "P" || v.rep === "V")) immediate.splice(0, 2, below(v.code, 2));
    const rest = tags.filter(tag => tag > NUMBER_TAG);
    if (!rest.length) return or(...immediate);
    if (v.rep[0] === "O") return or(...immediate, this.#isSpecial(v, 8));
    const matches = once(this.#tagAt(as(v, "P")), tag => {
      if (rest.length <= 3) return or(...rest.map(n => eq(tag, n)));
      if (!this.#tagSets.has(`${rest}`)) {
        const table = new Uint8Array(this.plan.tags.size + 16);
        for (const n of rest) table[n] = 1;
        this.#tagSets.set(`${rest}`, this.image.bytes(table));
      }
      return byteAt(this.#tagSets.get(`${rest}`)!, unsigned(tag));
    });
    return or(...immediate, and(v.type.bits & ~T.STRING ? isReference(v.code, v.rep) : YES, matches));
  }
  #isKind(v: Value, kind: string) {
    return this.#test(v, T.kindPart(v.type, kind, true), T.kindPart(v.type, kind, false));
  }
  /** Runs the code for the arm that the value belongs to. Arms with the same code share it. */
  #dispatch(v: Value, arms: Arm[], body: (arm: Arm, narrowed: Value) => Code): Code {
    const i = this.#instr;
    const groups = new Map<Node, number[]>();
    const keyed: [Node, Node][] = [];
    for (const arm of arms) {
      const tags = this.#tagsOf(arm.type);
      if (!tags.length) continue;
      const narrowed = this.#narrow(v, arm.type);
      let code =
        arm.how === "trap"
          ? arm.error
            ? this.#trap(arm.error)
            : native("dead_code")
          : arm.how === "host"
            ? seq(
                this.#call(
                  arm.target!,
                  [undefined, narrowed, i.args[2] && this.#value(i.args[2]), this.#value(i.args[1])],
                  i.op === "set" || i.op === "delete" ? this.#discard : undefined,
                ),
              )
            : seq(this.#checkChange(arm, narrowed), body(arm, narrowed));
      if (arm.key !== undefined) {
        const key = this.#value(i.args[1]);
        const isName = () =>
          unlikely(
            and(
              isReference(as(key, "V")),
              eq(this.#index(key), NO_INDEX),
              arm.type.cls[0]?.kind === "typed" ? not(native("spells_number", as(key, "V"))) : YES,
            ),
          );
        keyed.push([
          arm.key === ANY_NAME
            ? isName()
            : or(...spellings(arm.key, key.type).map(x => this.#equals(key, this.#literal(x)))),
          code,
        ]);
        continue;
      }
      code = keyed.splice(0).reduceRight((rest, [test, then]) => when(test, then, rest), code);
      groups.get(code)?.push(...tags) ?? groups.set(code, tags);
    }
    const covered = [...groups.values()].flat().length;
    const checked = ["get", "set", "call", "new", "delete"].includes(i.op);
    const cases = [...groups].sort((a, b) => a[1].length - b[1].length);
    const partial = !covered || (!checked && covered < this.#tagsOf(v.type).length);
    const last = partial ? this.#trap(`this receiver of a built-in`) : cases.pop()![0];
    return cases.length ? select(this.#tag(v, checked ? T.NULLISH : 0), cases, last) : last;
  }
  #checkChange(arm: Arm, object: Value): Code {
    const i = this.#instr;
    const c = arm.type.cls[0];
    if (!c?.attributed || i.op === "copy" || !written(i, [arm]).some(([, slot]) => isVisible(slot))) return;
    if (c.kind === "typed" && arm.how === "element") return;
    const attributes = this.#attributes(object, c);
    const key = i.op === "set" || i.op === "delete" ? as(this.#value(i.args[1]), "V") : 0;
    let exists = arm.how === "computed" ? native("reflect_has", object.code, key, 1) : NO;
    if ((arm.how === "element" && key) || i.op === "put")
      exists = seq(
        set(INDEX, this.#index(this.#value(i.args[1]))),
        choose(
          inBounds(object),
          this.#isPresent(this.#loadElement(object, c)),
          this.#isPresent(this.#spilled(object, c)),
        ),
      );
    // These have own properties that are no fields.
    const implicit = c.code || c.proto === this.plan.inference.snapshot.realm.RegExp.prototype;
    if (i.op === "delete" && implicit) exists = YES;
    else if (arm.field) exists = c.has(arm.field.key) ? YES : this.#isPresent(this.#loadField(object, arm.field));
    const removes =
      arm.how === "length" && i.op === "set"
        ? seq(
            set(INDEX, this.#index(this.#value(i.args[2]))),
            c.sparse ? or(inBounds(object), below(INDEX, load(this.#farLength(object, c)))) : inBounds(object),
          )
        : +/^(delete|pop|shift|truncate)$/.test(i.op);
    if (!key ? i.op !== "push" && i.op !== "put" : arm.how === "length") exists = YES;
    const refuses = and(
      unlikely(ne(load(attributes), 0)),
      native("refuses_change", addressOf(attributes), key, exists, removes),
    );
    return this.#typeError(
      refuses,
      i.op === "delete" ? "Unable to delete property." : "Attempted to assign to readonly property.",
    );
  }
  #trap(what: string) {
    return native("sys_trap", this.image.address(what));
  }
  #unreachable() {
    return this.checking ? native("dead_code") : OOPS;
  }
  #truthy(given: Value): Node {
    const v = unguessed(given);
    const { code, rep, type } = v;
    if (rep === "B" || rep === "i64") return ne(code, 0);
    if (!(type.bits & (T.NUMBER | T.STRING))) return this.#test(v, T.truthy(type, true), T.truthy(type, false));
    if (rep === "f64") return isNonzero(code);
    const isTrue = type.bits & T.BOOL ? this.#isSpecial(v, 3) : NO;
    if (rep === "N") return choose(isInteger(code), ne(code, 0), isTrue);
    const reference =
      type.bits & T.STRING ? or(type.cls.length ? ne(this.#tagAt(code), STRING_TAG) : NO, ne(lengthOf(code), 0)) : YES;
    const other = choose(
      type.bits & ~(T.NUMBER | T.STRING) ? isReference(code, "P") : YES,
      and(...type.cls.filter(c => c.falsy).map(c => ne(this.#tagAt(code), this.plan.tags.get(c) ?? 0)), reference),
      isTrue,
    );
    return rep === "V" ? choose(isNumber(code), isNonzero(unbox(code)), other) : other;
  }
  #double(v: Value) {
    v = unguessed(v);
    if (v.rep === "V" && T.within(v.type, T.NUMBER)) return unbox(v.code);
    if (v.rep === "V" && T.within(v.type, T.NUMBER | T.UNDEF)) return choose(likely(ne(v.code, 0)), unbox(v.code), NaN);
    if (v.rep === "V" || T.hasRef(v.type)) return toNumber(as(v, "V"));
    return v.rep === "B" ? toDouble(v.code) : v.rep === "P" ? convert(as(v, "N"), "N", "f64") : as(v, "f64");
  }
  #int32(v: Value) {
    v = unguessed(v);
    if (v.rep === "i64" || v.rep === "B") return low(v.code);
    if (v.rep !== "N") return toInt32(this.#double(v));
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
  #index(v: Value) {
    v = unguessed(v);
    if (v.rep === "i64" || (v.rep === "N" && !(v.type.bits & T.NEGZERO))) return v.code;
    return INDICES[v.rep]?.(v.code) ?? INDICES.V(as(v, "V"));
  }

  // Ownership

  #eachReference(v: Value, stored: boolean, action: (pointer: Node, classes: Class[], type: Type) => Code): Node {
    const { plan } = this;
    if (!plan.counted(v.type)) return NOTHING;
    const c = plan.valueClass(v.type);
    if (c) {
      const struct = { ...v, code: as(v, `S${c.id}`), rep: `S${c.id}` };
      return seq(
        plan
          .inlineFields(c)
          .map(f => this.#eachReference(this.#loadField(struct, f), stored || v.rep[0] === "O", action)),
      );
    }
    return once(v.code, p => {
      const code = action(
        p,
        v.type.cls.filter(c => plan.onHeap(c)),
        v.type,
      );
      return (
        code &&
        when(stored || v.type.bits & ~T.STRING ? isReference(p, v.rep) : YES, [
          this.checking && native("check_alive", p),
          code,
        ])
      );
    });
  }
  #retain(v: Value) {
    return this.#eachReference(v, false, (p, classes) => {
      for (const c of classes) this.shared.add(c);
      this.retains.push(this.#instr);
      return once(low(load(HEADER(p))), header => when(ge(header, 0), store(HEADER(p), add(header, this.#one))));
    });
  }
  /** `stored` values may also be zeroed storage. `depth` is given inside destructors. */
  #release(v: Value, stored = false, depth = NO) {
    return this.#eachReference(v, stored, (p, classes, type) => {
      const name = classes.length === 1 && !(type.bits & T.STR) ? `free${classes[0].id}` : "free_any";
      const free = classes.length ? call(name, [p, depth]) : native("str_free", p);
      const counted = once(low(load(HEADER(p))), header =>
        when(ge(header, 2 * this.#one), store(HEADER(p), sub(header, this.#one)), when(ge(header, 0), free)),
      );
      return name === "free_any" || type.cls.length > 1 || type.bits & T.ATOM
        ? counted
        : when(flag(`unique${classes[0].id}`), free, counted);
    });
  }
  #drop(v: Instr) {
    return this.ownership.onStack.has(v)
      ? call(`clear${created(v)[0].id}`, [this.#variable(v), NO])
      : this.#release(this.#value(v));
  }
  /** Sets the current instruction's result. */
  #result(v: Value, owned = false): Code {
    const i = this.#instr;
    if (!this.#hasVariable(i)) return;
    const retains = !owned && this.ownership.isOwned(i) && this.plan.counted(v.type);
    return [set(this.#variable(i), as(v, this.plan.rep(i.type))), retains && this.#retain(this.#value(i))];
  }
  #made(code: Node, rep: Rep) {
    return this.#result({ code, rep, type: this.#instr.type }, true);
  }
  #edge(from: Block, to: Block): Code {
    const { ownership } = this;
    const live = ownership.liveIn.get(to)!;
    const dying = new Set([...this.#held].filter(v => !live.has(v) || (v.op === "phi" && v.block === to)));
    const copies: Code[] = [];
    const assignments: Code[] = [];
    for (const phi of to.phis) {
      if (!this.#hasVariable(phi)) continue;
      const input = phi.args[to.preds.indexOf(from)];
      const guessed = this.#integers?.guessed.has(phi);
      const rep = guessed ? "i64" : this.plan.rep(phi.type);
      const copy = local(`copy${assignments.length}`, rep);
      copies.push(set(copy, rep === "f64" ? this.#double(this.#value(input)) : as(this.#value(input), rep)));
      assignments.push(guessed ? this.#setGuessed(phi, copy) : set(this.#variable(phi), copy));
      if (live.has(phi) && ownership.isOwned(phi) && ownership.tracked(input) && !dying.delete(base(input)))
        copies.push(this.#retain(this.#value(input)));
    }
    this.#jumpedTo.add(to);
    return [copies, [...dying].map(v => this.#drop(v)), assignments, goto(this.#label(to))];
  }
  #label(b: Block) {
    return `${this.#integers ? "q" : "b"}${b.id}`;
  }
  #return(value?: Value): Code {
    const rep = this.#resultRep(this.#instance);
    return [[...this.#held].map(v => this.#drop(v)), rep === "void" ? ret() : ret(value ? as(value, rep) : zero(rep))];
  }
  #unwind(): Code {
    const { block } = this.#instr;
    if (!block.guarded && !this.ownership.guarded.has(this.#instance)) return [call("uncaught", []), OOPS];
    return block.handler ? this.#edge(block, block.handler) : this.#return();
  }
  /** Before the instruction has done anything with the operands that it consumes. */
  #throw(raise: Code): Code {
    const { ownership } = this;
    const i = this.#instr;
    return [
      raise,
      i.args.map((v, n) => ownership.tracked(v) && ownership.consumes(i, n) && this.#release(this.#value(v))),
      this.#unwind(),
    ];
  }
  #typeError(failed: Node, message: string, value?: Value) {
    if (failed === NO) return;
    if (!this.#messages.has(message))
      this.#messages.set(message, (this.#messagesLength += message.length) - message.length);
    const where = (this.#messages.get(message)! * 256 + message.length) * 4;
    const kind = !value
      ? int(2)
      : T.within(T.filter(value.type, T.NULLISH, false), T.UNDEF) && this.#instr.op === "nonnull"
        ? int(0)
        : choose(this.#isKind(value, "undefined"), int(0), choose(this.#isKind(value, "%nullish"), int(1), 2));
    return when(unlikely(failed), this.#throw(call("type_error", [add(kind, where)])));
  }
  /** The text of a part of the current instruction's expression, unless that is the prelude's. */
  #quote(n: Instr["node"]) {
    const text = !this.#instance.fn.prelude && n?.end && this.plan.inference.snapshot.source.slice(n.start, n.end);
    return text && (text.length > 64 ? `${text.slice(0, 61)}...` : text);
  }

  // Storage

  #global(name: string, rep: Rep) {
    if (!this.#globals.has(name)) this.#globals.set(name, this.image.reserve(this.plan.sizeOf(rep)));
    return place(rep, this.#globals.get(name)!, 0, name);
  }
  get #throwing() {
    return this.#global("throwing", "B");
  }
  get #thrown() {
    return this.#global("thrown", "V");
  }
  #fieldPlace(object: Value, f: Field) {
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
    return place("R", array.code, this.plan.layout(c).far, "far");
  }
  #length(array: Value, c?: Class): Code {
    const dense = this.#made(lengthOf(array.code), "i64");
    if (!c?.sparse || hasDirective(this.#instance.fn, "use dense")) return dense;
    const far = load(this.#farLength(array, c));
    return when(
      likely(eq(far, 0)),
      dense,
      this.plan.inference.seesSparse(this.#instr)
        ? this.#made(far, "i64")
        : this.#trap("the length of an array of more than 2^29 elements, in a built-in or without the `sparse` rule"),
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
    const key = this.#value(this.#instr.args[1]);
    if (!c?.strays || !mayStray(c, key.type)) return HOLE;
    const type = T.join((c.kind === "typed" ? c.unconverted : c.elements).type, HOLE.type);
    const asks = c.kind === "typed" ? not(this.#isKind(key, "number")) : YES;
    const found = once(load(this.#table(array, c)), table =>
      choose(
        unlikely(and(ne(table, 0), asks)),
        choose(likely(IS_SMALL_KEY), native("stray_at", table, INDEX_AS_KEY), native("stray_get", table, as(key, "V"))),
        HOLE.code,
      ),
    );
    return this.#typed(found, type, "V");
  }
  #inheritedMembers(proto: object | null) {
    const { opaque, type } = this.plan.inference.builtinMembers(proto);
    const members = [...opaque.values()];
    return this.image.keySet(type ? [...opaque.keys()] : [], n => this.image.address(members[n]));
  }
  #unlessRefused(flags: Node) {
    return once(flags, refused =>
      when(unlikely(refused), [
        this.#typeError(bitAnd(refused, PROTO_SETTER), this.plan.inference.snapshot.prelude("FIXED_PROTOTYPE")),
        this.#typeError(YES, "Attempted to assign to readonly property."),
      ]),
    );
  }
  #loadField(object: Value, f: Field): Value {
    const type = this.plan.fieldType(f);
    const rep = this.plan.fieldRep(f);
    if (f.external) return this.#typed(tableGet(load(this.#table(object, f.cls)), ...this.#keyAndHint(f)), type, "V");
    if (isNever(f.type)) return HOLE;
    if (!STRUCTS.has(object.rep)) return this.#typed(load(this.#fieldPlace(object, f)), type, rep);
    const first = STRUCTS.get(object.rep)!.findIndex(word => word.offset >= f.offset);
    return this.#typed(
      shaped(rep, (_, n) => object.code.args[first + n]),
      type,
      rep,
    );
  }
  #replace(at: Place, type: Type, code: Node): Code {
    const old = local("old", at.rep);
    const release = this.#release(this.#typed(old, type, at.rep), true);
    return [release !== NOTHING && set(old, load(at)), store(at, code), release];
  }
  #storeField(object: Value, f: Field, v: Value, fresh = false): Code {
    if (f.external)
      return native("table_set", addressOf(this.#table(object, f.cls)), ...this.#keyAndHint(f), as(v, "V"));
    if (this.plan.fieldRep(f) === "none") return;
    const at = this.#fieldPlace(object, f);
    if (f.weak) return [store(at, native("weak_replace", fresh ? 0 : load(at), as(v, "P"))), this.#release(v)];
    return this.#replace(at, fresh ? T.NEVER : this.plan.fieldType(f), as(v, at.rep));
  }
  #elementSize(c: Class) {
    return this.plan.sizeOf(this.plan.elementRep(c));
  }
  #element(array: Value, c: Class, index = INDEX) {
    const heap = c.kind !== "typed" ? "element" : this.#aliased ? "bytes" : "typed";
    return place(this.plan.elementRep(c), add(load(DATA(array.code)), mul(index, this.#elementSize(c))), 0, heap);
  }
  #loadElement(array: Value, c: Class, index = INDEX) {
    const at = this.#element(array, c, index);
    if (c.kind === "typed" && c.elements.type.bits & T.DOUBLE)
      return this.#typed(purify(convert(load(at), at.rep, "f64")), c.elements.type);
    return this.#typed(load(at), c.elements.type, at.rep);
  }
  #asElement(c: Class, v: Value) {
    const rep = this.plan.elementRep(c);
    if (c.kind === "array") return as(v, rep);
    if (c.name === "Uint8ClampedArray") return native("clamp_byte", this.#double(v));
    return rep[0] === "f" ? convert(this.#double(v), "f64", rep) : this.#int32(v);
  }
  #storeElement(array: Value, c: Class, v: Value): Code {
    return [
      this.#replace(this.#element(array, c), c.elements.type, this.#asElement(c, v)),
      c.kind === "typed" && this.#release(v),
    ];
  }
  #reserve(array: Value, c: Class, count: Node) {
    return when(
      unlikely(below(shr(load(EXTRA(array.code)), 2), count)),
      native("array_grow", array.code, count, this.#elementSize(c)),
    );
  }
  #push(array: Value, c: Class, v: Value) {
    return once(lengthOf(array.code), end => [
      this.#reserve(array, c, add(end, 1)),
      store(this.#element(array, c, end), this.#asElement(c, v)),
      store(LENGTH(array.code), add(end, 1)),
    ]);
  }
  #padWithHoles(array: Value, c: Class): Code {
    if (!(c.elements.type.bits & T.HOLE)) return;
    const pad = loop(
      below(OTHER, INDEX),
      store(this.#element(array, c, OTHER), this.#asElement(c, HOLE)),
      set(OTHER, add(OTHER, 1)),
    );
    return [
      set(OTHER, lengthOf(array.code)),
      when(below(OTHER, INDEX), [this.#reserve(array, c, INDEX), pad, store(LENGTH(array.code), INDEX)]),
    ];
  }
  #truncate(array: Value, c: Class) {
    const release = this.#release(this.#loadElement(array, c, OTHER), true);
    return when(inBounds(array), [
      set(OTHER, lengthOf(array.code)),
      store(LENGTH(array.code), INDEX),
      release !== NOTHING && loop(below(INDEX, OTHER), set(OTHER, sub(OTHER, 1)), release),
    ]);
  }
  /** Yields a value from storage, or runs `otherwise` if it is a hole. */
  #unlessHole(v: Value, otherwise: Code, owned = false): Code {
    if (!(v.type.bits & T.HOLE)) return this.#result(v, owned);
    const found = { ...v, code: local("found", v.rep) };
    const present = T.filter(v.type, ~T.HOLE, true);
    if (isNever(present)) return otherwise;
    return [
      set(found.code, v.code),
      when(this.#isPresent(found), this.#result(this.#narrow(found, present), owned), otherwise),
    ];
  }
  /** Gives `body` an instance whose fields are zeroed or absent, but for those that it will fill. */
  #allocate(c: Class, body: (o: Value) => Code, extra = 0, filled: Key[] = []): Code {
    const { plan } = this;
    const layout = plan.layout(c);
    const size = layout.size + extra;
    const inFrame = plan.values.has(c) || this.ownership.onStack.has(this.#instr);
    if (!inFrame && size > RUNTIME.MAX_SMALL) throw new Error("unsupported: an object of more than 8 KB");
    const p = inFrame ? slot(`${this.#instr.id} ${c.id}`, size) : variable("new");
    const o = pointerTo(c, p);
    return [
      !inFrame &&
        (plan.arena.has(c)
          ? [newInArena(p, size), this.#needsClearing(c) && native("arena_own", p)]
          : newCell(p, size, plan.cyclic.has(c))),
      !plan.values.has(c) &&
        store(HEADER(p), (inFrame || plan.arena.has(c) ? IMMORTAL : this.#one) | plan.tags.get(c)!),
      c.indexed && [LENGTH, DATA, EXTRA].map(word => store(word(p), 0)),
      plan.weaklyHeld.has(c) && store(place("u32", p, 4, "weak count"), 0),
      c.attributed && store(this.#attributes(o, c), 0),
      c.sparse && store(this.#farLength(o, c), 0),
      layout.table > 0 && store(this.#table(o, c), 0),
      plan
        .inlineFields(c)
        .filter(f => !filled.includes(f.key))
        .map(f => store(this.#fieldPlace(o, f), c.has(f.key) ? zero(plan.fieldRep(f)) : as(HOLE, plan.fieldRep(f)))),
      body(o),
    ];
  }
  #finished(o: Value): Value {
    const rep = this.plan.rep(o.type);
    return STRUCTS.has(rep) ? { ...o, rep, code: load(place(rep, o.code, 0, "value")) } : o;
  }
  #finish(o: Value) {
    return this.#result(this.#finished(o), true);
  }
  #needsClearing(c: Class) {
    return (
      (c.indexed && !(c.tuple && c.tuple.length <= 4)) ||
      !!this.plan.layout(c).table ||
      c.attributed ||
      this.plan.slots(c).some(s => this.plan.counted(s.type))
    );
  }

  // Calls

  #resultRep(f: Instance) {
    return isNever(f.result.type) || constantOf(f.result.type) ? "void" : this.plan.rep(f.result.type);
  }
  #params(f: Instance): [number, Rep][] {
    return f.params.flatMap((slot, n) =>
      constantOf(slot!.type) ? [] : [[n, n === 1 && f.constructs ? "P" : this.plan.rep(slot!.type)]],
    );
  }
  #invoke(f: Instance, args: (Value | undefined)[]): [Node, Value] {
    const result = local(`result${f.id}`, this.plan.rep(f.result.type));
    const operands = this.#params(f).map(([n, rep]) => as(args[n] ?? this.#literal(undefined), rep));
    return [
      call(nameOf(f), operands, this.#resultRep(f) === "void" ? undefined : result),
      this.#typed(result, f.result.type),
    ];
  }
  #call(
    f: Instance,
    args: (Value | undefined)[],
    use = (result: Value, owned: boolean) => this.#result(result, owned),
    onThrow?: Code,
  ): Code {
    const { ownership } = this;
    const i = this.#instr;
    const before: Code[] = [];
    const after: Code[] = [];
    i.args.forEach((operand, index) => {
      const n = parameterOf(i, index);
      if (!args[n] || !ownership.tracked(operand)) return;
      const wanted = ownership.ownedParams.has(f.params[n]!);
      if (wanted && !ownership.consumes(i, index)) before.push(this.#retain(args[n]));
      if (!wanted && ownership.consumes(i, index)) after.push(this.#release(args[n]));
    });
    if (f.region !== this.#instance.region) {
      before.push(native("arena_enter"));
      after.push(native("arena_leave"));
    }
    const [invoke, result] = this.#invoke(f, args);
    const check = ownership.throws.has(f) && when(unlikely(load(this.#throwing)), [after, onThrow, this.#unwind()]);
    return [
      before,
      invoke,
      check,
      isNever(f.result.type) ? this.#unreachable() : use(result, !ownership.lends.has(f)),
      after,
    ];
  }
  #discard = (result: Value, owned: boolean): Code => owned && this.#release(result);

  // Operators

  #binary(op: string, a: Value, b: Value): Code {
    const { type } = this.#instr;
    const apply = OPERATORS[op];
    if (T.BITWISE.has(op))
      return this.#made((op === ">>>" ? unsigned : signed)(apply(this.#int32(a), this.#int32(b))), "i64");
    if (type.bits & T.STRING) {
      const [x, y] = [as(a, "V"), as(b, "V")];
      if (!T.within(a.type, T.STRING)) {
        const sum = convert(add(unbox(x), unbox(y)), "f64", "V");
        return this.#made(
          choose(and(this.#isKind(a, "number"), this.#isKind(b, "number")), sum, native("add_slow", x, y)),
          "V",
        );
      }
      const append = this.#append(this.#instr);
      if (T.within(b.type, T.STRING)) return this.#made(append(x, y), "P");
      const converted = once(b.rep === "i64" ? native("str_integer", b.code) : native("to_string", y), text => [
        this.#made(append(x, text), "P"),
        this.#release(this.#typed(text, T.make(T.STR))),
      ]);
      return when(this.#isKind(b, "string"), this.#made(append(x, y), "P"), converted);
    }
    const named = ({ "%": "mod", "**": "pow", min: "min", max: "max" } as Record<string, string>)[op];
    const slow = this.#made(
      named ? primitive(`f64_${named}`, this.#double(a), this.#double(b)) : apply(this.#double(a), this.#double(b)),
      "f64",
    );
    if (type.bits & T.DOUBLE) return slow;
    return this.#ifIntegers(a, b, slow, (x, y, guards) => {
      let code = apply(x, y);
      if (op === "%") {
        if (type.bits & T.NEGZERO) guards.push(ge(x, 0));
        if (type.bits & T.NAN) guards.push(ne(y, 0));
        if (Math.max(a.type.hi, b.type.hi) < 2 ** 32 && b.type.lo >= 0) code = unsigned(umod(low(x), low(y)));
      } else if (op === "*" && type.bits & T.NEGZERO) guards.push(or(ne(code, 0), ge(bitOr(x, y), 0)));
      else if (!named && (type.hi > T.SAFE || type.lo < -T.SAFE))
        code = choose(
          likely(Math.max(-b.type.lo, b.type.hi) <= 2 ? or(likely(isSmall(code)), isSafe(code)) : isSafe(code)),
          code,
          native("round_counter", code),
        );
      return this.#made(code, "i64");
    });
  }
  #ifIntegers(a: Value, b: Value, slow: Code, fast: (a: Node, b: Node, guards: Node[]) => Code) {
    [a, b] = [a, b].map(v => (v.rep === "N" ? unguessed(v) : v));
    if (![a, b].every(v => v.rep === "i64" || v.rep === "N")) return slow;
    const guards = [a, b].filter(v => v.rep === "N").map(v => isInteger(v.code));
    const code = fast(a.code, b.code, guards);
    return when(likely(and(...guards)), code, slow);
  }
  #equals(a: Value, b: Value): Node {
    if ([a, b].every(v => unguessed(v).rep === "i64")) return eq(as(a, "i64"), as(b, "i64"));
    const common = T.equalPart(a.type, b.type);
    const either = a.type.bits | b.type.bits;
    if (T.within(common, T.SPECIAL))
      return or(...this.#tagsOf(common).map(n => and(this.#isSpecial(a, n), this.#isSpecial(b, n))));
    const integers = [a, b].every(v => v.rep === "i64" || v.rep === "N");
    if (integers && !(either & T.NEGZERO) && !(a.type.bits & b.type.bits & T.NAN)) return eq(a.code, b.code);
    if (T.within(common, T.NUMBER) && [a, b].every(v => T.within(v.type, T.NUMBER | T.UNDEF)))
      return eq(this.#double(a), this.#double(b));
    if (constantOf(a.type)) [a, b] = [b, a];
    return once(as(a, "V"), x =>
      once(as(b, "V"), y => {
        let same = eq(x, y);
        if (common.bits & T.STRING && either & T.STR) {
          const text: string | undefined = b.type.cls.length ? undefined : constantOf(b.type)?.value;
          const matches =
            text === ""
              ? YES
              : text?.length === 1
                ? eq(primitive("str_code", x, int(0)), text.charCodeAt(0))
                : native("str_matches", x, y, 0);
          // Two strings of the image are equal only if they are the same.
          const onHeap = ge(text === undefined ? bitOr(x, y) : x, RUNTIME.HEAP);
          same = or(
            same,
            and(
              onHeap,
              this.#isKind(a, "string"),
              this.#isKind(b, "string"),
              eq(lengthOf(x), text?.length ?? lengthOf(y)),
              matches,
            ),
          );
        }
        return a.type.bits & T.NUMBER && b.type.bits & T.NUMBER
          ? choose(this.#isKind(b, "number"), eq(unbox(x), unbox(y)), same)
          : same;
      }),
    );
  }
  #holder(receiver: Value, { object, via }: { object?: unknown; via?: Field }): Value {
    return object !== undefined ? this.#literal(object) : via ? this.#loadField(receiver, via) : receiver;
  }
  #checkAlive(holder: Value, f: Field): Code {
    if (!f.weak) return;
    const p = load(this.#fieldPlace(holder, f));
    return when(
      unlikely(and(isReference(p, "P"), eq(load(HEADER(p)), DEAD))),
      native("sys_broken", this.image.address(f.weak)),
    );
  }
  #steps(arm: Arm, object: Value, [step, ...rest]: Step[]): Code {
    if (!step || ("accessor" in step && !arm.target)) return this.#result(this.#literal(undefined));
    if ("value" in step) return this.#result(this.#literal(step.value));
    if ("accessor" in step) return this.#call(arm.target!, [this.#literal(arm.accessor), object]);
    const holder = this.#holder(object, step);
    if (!step.optional && isNever(step.field.type)) return this.#unreachable();
    const found = this.#loadField(holder, step.field);
    return [
      this.#checkAlive(holder, step.field),
      this.#unlessHole(found, !!step.optional && this.#steps(arm, object, rest)),
    ];
  }

  #operation(i: Instr): Code {
    const { plan } = this;
    const args = i.args.map(v => this.#value(v));
    const [a, b, c] = args;
    const absent = () => this.#result(this.#literal(undefined));
    const elements = (body: (array: Value, cls: Class) => Code) =>
      this.#dispatch(a, i.arms, (arm, array) => body(array, arm.type.cls[0]));
    const index = (v = b) => set(INDEX, this.#index(v));
    const checkBounds = (array: Value, n = INDEX) => when(unlikely(not(inBounds(array, n))), native("out_of_bounds"));
    const checkedIndex = (array: Value) => [index(), checkBounds(array)];
    if (i.error && !i.arms.some(arm => arm.error === i.error)) return this.#trap(i.error);
    switch (i.op) {
      case "const":
      case "keep":
      case "runtimeOnly":
        return;
      case "fold":
        return this.#result(this.#literal(i.x));
      case "freeze":
        return elements(
          (o, cls) => cls.attributed && native("close_object", addressOf(this.#attributes(o, cls)), as(b, "i64")),
        );
      case "attributes":
        if (c) return elements(o => native("set_attributes", o.code, as(b, "V"), as(c, "i64")));
        return this.#made(native("get_attributes", as(a, "P"), as(b, "V")), "i64");
      case "param":
        return this.#made(argument(i.x, plan.rep(i.type)), plan.rep(i.type));
      case "pi":
        return this.#result(a, true);
      case "catch":
        return [store(this.#throwing, NO), this.#made(load(this.#thrown), "V")];
      case "throw":
        return [store(this.#thrown, as(a, "V")), store(this.#throwing, YES), this.#unwind()];
      case "ret":
        return this.#return(a);
      case "jmp":
      case "br": {
        const edges = i.block.succs.filter(s => i.block.taken.has(s)).map(s => this.#edge(i.block, s));
        if (edges.length < 2) return edges[0];
        const [yes, no] = i.block.succs.map(fails);
        return when(yes === no ? this.#truthy(a) : (yes ? unlikely : likely)(this.#truthy(a)), edges[0], edges[1]);
      }
      case "nonnull": {
        const text = this.#quote(i.node?.callee ?? i.node);
        return this.#typeError(
          this.#isKind(a, "%nullish"),
          `\0 is not an object${text ? ` (evaluating '${text}')` : ""}`,
          a,
        );
      }
      case "callable": {
        const [callee, whole] = [this.#quote(i.node?.callee), this.#quote(i.node)];
        const message = !callee
          ? "\0 is not a function"
          : i.node.type === "NewExpression"
            ? `\0 is not a constructor (evaluating '${whole}')`
            : `${callee} is not a function. (In '${whole}', '${callee}' is \0)`;
        return this.#typeError(
          this.#test(a, T.kindPart(a.type, "function", false), T.kindPart(a.type, "function", true)),
          message,
          a,
        );
      }

      case "binary":
        return this.#binary(i.x, a, b);
      case "tonumber":
        return this.#ifIntegers(a, a, this.#made(this.#double(a), "f64"), x => this.#made(x, "i64"));
      case "position": {
        if (a.rep === "i64" && a.type.lo >= i.type.lo && a.type.hi <= i.type.hi) return this.#result(a);
        const fits = (x: Node) => likely(below(add(x, T.LENGTH.hi), 2 * T.LENGTH.hi));
        return this.#made(
          once(this.#truncated(a), x => choose(fits(x), x, native("num_clamp", this.#double(a)))),
          "i64",
        );
      }
      case "codeAt": {
        const read = this.#made(primitive("str_code", a.code, INDEX), "i64");
        const missing = this.#result(this.#literal(NaN));
        const slow =
          unguessed(b).rep === "i64"
            ? missing
            : [set(INDEX, native("num_clamp", this.#double(b))), when(inBounds(a), read, missing)];
        return [set(INDEX, this.#truncated(b)), when(likely(inBounds(a)), read, slow)];
      }
      case "round":
        return a.rep === "f64" ? this.#made(primitive(`${b.type.only}`, a.code), "f64") : this.#result(a);
      case "tostring":
        if (T.within(a.type, T.STRING)) return this.#result(a);
        if (a.rep === "i64") return this.#made(native("str_integer", a.code), "P");
        return when(
          this.#isKind(a, "string"),
          !!(a.type.bits & T.STRING) && this.#result(this.#narrow(a, T.kindPart(a.type, "string", true))),
          this.#made(native("to_string", as(a, "V")), "P"),
        );
      case "concat": {
        const parts = slot("parts", 8 * args.length);
        return [
          args.map((v, n) => store(place("P", parts, 8 * n, "parts"), v.code)),
          this.#made(native("str_concat", args.length, parts), "P"),
        ];
      }
      case "not":
        return this.#made(not(this.#truthy(a)), "B");
      case "is":
        return this.#made(this.#isKind(a, i.x), "B");
      case "typeof":
        return T.TYPEOF.map(kind => when(this.#isKind(a, kind), this.#result(this.#literal(kind))));
      case "seq":
        return this.#made(this.#equals(a, b), "B");
      case "leq": {
        const both = T.filter(T.join(a.type, b.type), ~T.NULLISH, true);
        const sameKind = !both.bits || [T.NUMBER, T.STRING, T.BOOL].some(bits => T.within(both, bits));
        if (!sameKind && !both.cls.length) return this.#made(native("loose_equals", as(a, "V"), as(b, "V")), "B");
        return this.#made(or(this.#equals(a, b), and(this.#isKind(a, "%nullish"), this.#isKind(b, "%nullish"))), "B");
      }
      case "lt":
      case "le":
      case "gt":
      case "ge": {
        const compare = (x: Node, y: Node) => this.#made(OPERATORS[i.op](x, y), "B");
        // In the form of a bounds check, which B3 can then leave out.
        if (i.op === "lt" && [a, b].every(v => v.rep === "i64" && v.type.lo >= 0))
          return this.#made(below(as(a, "i64"), as(b, "i64")), "B");
        const numeric = this.#ifIntegers(
          unguessed(a),
          unguessed(b),
          compare(this.#double(a), this.#double(b)),
          compare,
        );
        if (!(a.type.bits & T.STRING && b.type.bits & T.STRING)) return numeric;
        return when(
          and(this.#isKind(a, "string"), this.#isKind(b, "string")),
          compare(native("str_compare", as(a, "P"), as(b, "P")), int(0)),
          numeric,
        );
      }
      case "instanceof":
        return this.#dispatch(b, i.arms, ({ type }) =>
          this.#made(
            this.#test(
              a,
              plan.inference.instancePart(a.type, type, true),
              plan.inference.instancePart(a.type, type, false),
            ),
            "B",
          ),
        );
      case "holdsReferences":
      case "holdsStrings":
        return this.#made(i.x ? YES : NO, "B");
      case "losesKeys":
        return this.#made(YES, "B");
      case "hash":
        return this.#made(primitive(T.within(a.type, T.STRING) ? "str_hash" : "hash_value", as(a, "V")), "i64");
      case "native": {
        const { params, result } = NATIVES[i.x];
        const operands = args.map((v, n) =>
          params[n] === "d" ? this.#double(v) : as(v, params[n] === "i" ? "i64" : "P"),
        );
        const doubtful = args.filter((v, n) => params[n] === "p" && v.type.bits & ~T.STRING);
        const checks = doubtful.map(v =>
          when(unlikely(not(isReference(as(v, "V")))), this.#trap("this operand of a built-in")),
        );
        if (i.x === "host_bytes") for (const held of a.type.cls) this.shared.add(held);
        const code = primitive(i.x, ...operands);
        return [checks, this.#hasVariable(i) ? this.#made(code, plan.rep(result)) : code];
      }
      case "gready":
        return this.#made(load(this.#global(`ready${i.x.id}`, "B")), "B");
      case "gget":
      case "gset": {
        const { type } = plan.inference.globals.get(i.x)!;
        const at = this.#global(`g${i.x.id}`, plan.rep(type));
        if (i.op === "gget") return this.#result(this.#typed(load(at), type));
        return [
          !i.x.initialized && store(this.#global(`ready${i.x.id}`, "B"), YES),
          !constantOf(type) && this.#replace(at, type, as(a, at.rep)),
        ];
      }
      case "load":
        return this.#dispatch(a, i.arms, (arm, o) => [
          this.#checkAlive(o, arm.field!),
          this.#result(this.#loadField(o, arm.field!)),
        ]);
      case "take":
        return this.#dispatch(a, i.arms, ({ field }, o) => [
          this.#result(this.#loadField(o, field!), true),
          plan.counted(field!.type) && store(this.#fieldPlace(o, field!), zero(plan.fieldRep(field!))),
        ]);
      case "store":
        return this.#dispatch(a, i.arms, (arm, o) => this.#storeField(o, arm.field!, b));
      case "prototypeOf":
      case "ownValue":
      case "get":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.how === "named") return this.#steps(arm, o, arm.steps!);
          const found = (code: Node) => this.#result({ code, rep: "V", type: i.type });
          if (arm.how === "absent")
            return arm.inherits
              ? found(
                  native("inherited_get", this.#inheritedMembers(plan.inference.builtinAbove(arm.type)), as(b, "V")),
                )
              : absent();
          if (arm.how === "length") return this.#length(o, cls);
          if (arm.how === "computed")
            return found(native("reflect_get", o.code, as(b, "V"), i.op === "ownValue" ? 1 : arm.inherits ? 0 : 2));
          if (this.#integers?.hits.has(i)) {
            const found = this.#loadElement(o, cls);
            if (this.#integers.guessed.has(i))
              return [index(), when(likely(inBounds(o)), this.#checkGuess(found, "before"), this.#leave("before"))];
            return [
              index(),
              when(likely(and(inBounds(o), this.#isKind(found, "number"))), this.#result(found), this.#leave("before")),
            ];
          }
          const inside = cls
            ? this.#unlessHole(this.#loadElement(o, cls), absent())
            : this.#made(primitive("str_unit", primitive("str_code", o.code, INDEX)), "P");
          return [
            index(),
            arm.safe ? inside : when(likely(inBounds(o)), inside, this.#unlessHole(this.#spilled(o, cls), absent())),
          ];
        });
      case "set":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.target) return this.#call(arm.target, [this.#literal(arm.accessor), o, c], this.#discard);
          if (arm.field) return !(i.x === "declare" && cls.has(keyOf(i.args[1])!)) && this.#storeField(o, arm.field, c);
          if (arm.how === "computed")
            return this.#unlessRefused(native("reflect_set", o.code, as(b, "V"), as(c, "V"), +!!i.x));
          const far = () => [addressOf(this.#table(o, cls)), addressOf(this.#farLength(o, cls)), INDEX];
          if (arm.how === "length") {
            const resize = [this.#truncate(o, cls), this.#padWithHoles(o, cls)];
            if (!cls.sparse) return [index(c), resize, this.#release(c)];
            return [
              index(c),
              when(unlikely(or(IS_FAR, ne(load(this.#farLength(o, cls)), 0))), native("far_resize", ...far())),
              when(not(IS_FAR), resize),
              this.#release(c),
            ];
          }
          const typed = cls.kind === "typed";
          let outside: Code = typed ? this.#release(c) : [this.#padWithHoles(o, cls), this.#push(o, cls, c)];
          if (cls.sparse && mayBeFar(b.type))
            outside = when(unlikely(IS_FAR), native("far_set", ...far(), as(c, "V")), outside);
          if (cls.strays && mayStray(cls, b.type))
            outside = when(
              unlikely(
                typed
                  ? and(
                      not(this.#isKind(b, "number")),
                      not(and(this.#isKind(b, "string"), native("spells_number", as(b, "V")))),
                      below(sub(INDEX, NO_INDEX), 8),
                    )
                  : IS_STRAY,
              ),
              when(
                IS_SMALL_KEY,
                native("table_set", addressOf(this.#table(o, cls)), INDEX_AS_KEY, 0, as(c, "V")),
                native("stray_set", addressOf(this.#table(o, cls)), as(b, "V"), as(c, "V")),
              ),
              outside,
            );
          if (this.#integers?.hits.has(i)) outside = this.#leave("before");
          return [index(), when(arm.safe ? YES : likely(inBounds(o)), this.#storeElement(o, cls, c), outside)];
        });
      case "present":
      case "has":
        return this.#dispatch(a, i.arms, (arm, o) => {
          const cls = arm.type.cls[0];
          if (arm.how === "length") return this.#made(YES, "B");
          if (arm.how === "computed")
            return this.#made(native("reflect_has", o.code, as(b, "V"), +(i.x === "own")), "B");
          if (arm.how === "element")
            return [
              index(),
              this.#made(
                choose(inBounds(o), this.#isPresent(this.#loadElement(o, cls)), this.#isPresent(this.#spilled(o, cls))),
                "B",
              ),
            ];
          return this.#made(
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
                this.#storeElement(o, cls, HOLE),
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
          for (const slot of plan.slots(from)) for (const held of plan.pointees(slot.type)) this.shared.add(held);
        return elements(o => this.#unlessRefused(native("reflect_copy", o.code, as(b, "P"), +!!i.x)));
      case "at":
        return elements((array, cls) => [
          checkedIndex(array),
          this.#unlessHole(this.#loadElement(array, cls), absent()),
        ]);
      case "put":
        return elements((array, cls) => [checkedIndex(array), this.#storeElement(array, cls, c)]);
      case "clear":
        return elements((array, cls) => [
          checkedIndex(array),
          this.#replace(this.#element(array, cls), cls.elements.type, zero(plan.elementRep(cls))),
        ]);
      case "swap":
        return elements((array, cls) => {
          const [x, y] = [INDEX, OTHER].map(n => this.#element(array, cls, n));
          const old = local("old", x.rep);
          return [
            checkedIndex(array),
            set(OTHER, this.#index(c)),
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
            return i.op !== "reserve" && this.#typeError(YES, "Attempted to assign to readonly property.");
          if (i.op === "push") return this.#push(array, cls, b);
          if (i.op === "reserve") return this.#reserve(array, cls, this.#index(b));
          if (i.op === "truncate") return [index(), this.#truncate(array, cls)];
          const p = array.code;
          return [
            checkBounds(array, int(0)),
            set(INDEX, sub(lengthOf(p), 1)),
            store(LENGTH(p), INDEX),
            this.#unlessHole(this.#loadElement(array, cls, i.op === "shift" ? int(0) : INDEX), absent(), true),
            // One less of capacity, and SHIFTED.
            i.op === "shift" && [
              increase(DATA(p), this.#elementSize(cls)),
              store(EXTRA(p), bitOr(sub(load(EXTRA(p)), 4), 2)),
            ],
          ];
        });
      case "create":
        return this.#dispatch(a, i.arms, ({ creates }, proto) =>
          this.#allocate(creates!, o => [
            creates!.delegate && [this.#retain(proto), this.#storeField(o, creates!.delegate, proto, true)],
            this.#finish(o),
          ]),
        );
      case "object":
      case "box":
      case "closure":
      case "cell": {
        const keys: Key[] = i.x?.keys ?? [];
        const fill = (o: Value) => keys.map((key, n) => this.#storeField(o, i.cls!.fields.get(key)!, args[n], true));
        return this.#allocate(i.cls!, o => [fill(o), this.#finish(o)], 0, keys);
      }
      case "array": {
        const cls = i.cls!;
        // An array that will grow starts with some room next to its header.
        const spare =
          cls.tuple || isNever(cls.elements.type)
            ? 0
            : this.ownership.onStack.has(i)
              ? 96
              : this.#instance.fn.prelude
                ? 32
                : 0;
        const capacity = Math.max(args.length, Math.floor(spare / this.#elementSize(cls)));
        const bytes = capacity * this.#elementSize(cls);
        const inline = bytes <= 256;
        const fill = (o: Value) => [
          inline
            ? [store(DATA(o.code), add(o.code, plan.layout(cls).size)), store(EXTRA(o.code), capacity << 2)]
            : this.#reserve(o, cls, int(args.length)),
          store(LENGTH(o.code), args.length),
          args.map((v, n) => store(this.#element(o, cls, int(n)), this.#asElement(cls, v))),
          this.#finish(o),
        ];
        return this.#allocate(cls, fill, inline ? (bytes + 3) & ~3 : 0);
      }
      case "typed":
        return this.#allocate(i.cls!, o => [
          native("array_zeroed", o.code, this.#index(b), this.#elementSize(i.cls!)),
          this.#finish(o),
        ]);
      case "call":
      case "new":
        return this.#dispatch(args[i.on], i.arms, ({ target, creates, field }, narrowed) => {
          const values = args.with(i.on, narrowed);
          if (!creates) return this.#call(target!, values);
          return this.#allocate(creates, o => {
            const discard = this.ownership.onStack.has(i)
              ? call(`clear${creates.id}`, [o.code, NO])
              : this.#release(this.#finished(o), true);
            const use = (r: Value, owned: boolean) =>
              when(this.#isKind(r, "%object"), r.type.cls.length > 0 && [this.#result(r, owned), discard], [
                this.#discard(r, owned),
                this.#finish(o),
              ]);
            return [
              field && [this.#retain(narrowed), this.#storeField(o, field, narrowed, true)],
              this.#call(target!, values.with(1, o), use, discard),
            ];
          });
        });
    }
    throw new Error(`cannot emit ${i.op}`);
  }

  /** Goes on in the copy of the function that does not guess. */
  #leave(where: "before" | "after"): Code {
    const i = this.#instr;
    const { guessed, liveAfter } = this.#integers!;
    const live = new Set([...liveAfter.get(i)!, ...(where === "before" ? i.args.filter(v => guessed.has(v)) : [])]);
    return [[...live].map(v => set(this.#variable(v), this.#value(v).code)), goto(`${where}${i.id}`)];
  }
  #checkGuess(v: Value, leave: "before" | "after") {
    return once(["i64", "N", "f64"].includes(v.rep) ? v.code : unbox(as(v, "V")), found =>
      once(found.kind === "d" ? toInteger(found) : found, x =>
        when(
          likely(found.kind === "d" ? eq(bits(toDouble(low(x))), bits(found)) : isSmall(x)),
          this.#setGuessed(this.#instr, x),
          this.#leave(leave),
        ),
      ),
    );
  }
  #guess(i: Instr): Code {
    const integers = this.#integers!;
    if (integers.hits.has(i)) return this.#operation(i);
    if (!integers.follows(i))
      return [this.#operation(i), this.#checkGuess(this.#typed(this.#variable(i), i.type), "after")];
    const [x, y] = i.args.map(v => as(this.#value(v), "i64"));
    if (i.op !== "binary") return this.#setGuessed(i, x);
    const result = OPERATORS[i.x](x, y);
    const guards: Node[] = [];
    if (i.x === "%") guards.push(gt(y, 0), or(ge(x, 0), ne(result, 0)));
    if (i.x === "*") {
      const narrow = i.args.every(v =>
        integers.guessed.has(v) ? integers.small.has(v) : Math.max(-v.type.lo, v.type.hi) <= 2 ** 31,
      );
      guards.push(narrow ? YES : eq(mulHigh(x, y), sar(result, 63)), or(likely(ne(result, 0)), ge(bitOr(x, y), 0)));
    }
    return when(
      likely(
        and(...guards, integers.small.has(i) ? isSmall(result) : integers.bound(i) < T.SAFE ? YES : isSafe(result)),
      ),
      this.#setGuessed(i, result),
      this.#leave("before"),
    );
  }
  /** `a + b` writes into `a` when nothing else can see it, as Rust's String does. */
  #append(i: Instr): (a: Node, b: Node) => Node {
    const { ownership } = this;
    const left = base(i.args[0]);
    const dies = !ownership.liveAfter.get(i)!.has(left) && !ownership.needs(i.args[1]).includes(left);
    if (dies && ownership.tracked(i.args[0]) && this.#held.delete(left))
      return (a, b) => native("str_append", a, b, +(left.op === "phi"));
    const store = i.block.instrs
      .slice(i.block.instrs.indexOf(i) + 1)
      .find(next =>
        next.op === "nonnull"
          ? left.op !== "get" || base(next.args[0]) !== base(left.args[0])
          : next.op !== "load" || next.x === left.x,
      )!;
    const same = (x: Instr, y: Instr): boolean =>
      base(x) === base(y) ||
      (x.op === "load" &&
        y.op === "load" &&
        x.x === y.x &&
        x.args[0] === y.args[0] &&
        !x.arms.some(a => a.field!.assigned));
    const own = (arm: Arm) => arm.field && !arm.field.cls.attributed && arm.field.cls.has(arm.field.key);
    const overwrites =
      store.op === "gset"
        ? left.op === "gget" && left.x === store.x
        : store.op === "store"
          ? left.op === "load" && left.x === store.x && same(left.args[0], store.args[0])
          : store.op === "set" &&
            left.op === "get" &&
            left.args[1] === store.args[1] &&
            same(left.args[0], store.args[0]) &&
            store.arms.every(own) &&
            !store.x;
    const name = overwrites && store.args.at(-1) === i && dies && ownership.loans.has(left) ? "str_replace" : "str_add";
    return (a, b) => native(name, a, b);
  }

  #block(b: Block, { guessed, hits }: Integers): Code {
    const { ownership } = this;
    const held = (this.#held = new Set([...ownership.liveIn.get(b)!].filter(v => ownership.isOwned(v))));
    const code: Code[] = [label(this.#label(b))];
    for (const i of b.instrs.slice(0, b.length)) {
      this.#instr = i;
      const live = ownership.liveAfter.get(i)!;
      const borrowed = new Set(i.args.flatMap((v, n) => (ownership.consumes(i, n) ? [] : ownership.needs(v))));
      i.args.forEach((v, n) => {
        if (i.op === "pi") return;
        if (this.checking && !STRUCTS.has(this.plan.rep(v.type)) && T.hasRef(v.type) && !constantOf(v.type))
          code.push(native("check_alive", as(this.#value(v), "V")));
        if (!ownership.tracked(v) || !ownership.consumes(i, n)) return;
        const moved = !live.has(base(v)) && !borrowed.has(base(v)) && held.delete(base(v));
        if (!moved) code.push(this.#retain(this.#value(v)));
      });
      if (this.plan.recursions.has(i))
        code.push(
          when(
            unlikely(
              below(
                slot("top", 4),
                RUNTIME.STACK_BOTTOM +
                  (hasDirective(this.plan.owner.get(i)!.fn, "use reserve") ? STACK_RESERVE / 2 : STACK_RESERVE),
              ),
            ),
            this.#throw(call("stack_overflow", [])),
          ),
        );
      if (this.#integers) code.push(guessed.has(i) ? this.#guess(i) : this.#operation(i));
      else if (guessed.has(i) || hits.has(i))
        code.push(label(`before${i.id}`), this.#operation(i), label(`after${i.id}`));
      else code.push(this.#operation(i));
      if (ownership.isOwned(i)) held.add(i);
      if (!isNever(i.type)) for (const v of held) if (!live.has(v) && held.delete(v)) code.push(this.#drop(v));
    }
    return [code, this.#unreachable()];
  }
  checking = false;
  #function(f: Instance): Procedure {
    this.#instance = f;
    const integers = new Integers(f, !this.plan.options.without.includes("integers"));
    const body: Code[] = [];
    for (this.#integers of integers.any ? [integers, undefined] : [undefined]) {
      this.#jumpedTo = new Set([f.blocks[0]]);
      const blocks: Code[] = [];
      for (const b of this.#jumpedTo) blocks[b.id] = this.#block(b, integers);
      body.push(blocks);
    }
    return {
      name: nameOf(f),
      params: this.#params(f).flatMap(([n, rep]) => wordsOf(argument(n, rep))),
      body: seq(body),
      inline: isNever(f.result.type) || isRare(f) ? false : undefined,
    };
  }

  #children(o: Value, each: (v: Value) => Node): Code {
    const [c] = o.type.cls;
    const element = c.indexed ? each(this.#loadElement(o, c)) : NOTHING;
    return [
      this.plan.inlineFields(c).map(f => !f.weak && each(this.#loadField(o, f))),
      element !== NOTHING && [set(INDEX, 0), loop(inBounds(o), element, set(INDEX, add(INDEX, 1)))],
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
      return [
        image.key(f.key),
        f.offset,
        MEMBER_REPS.indexOf(f.weak ? "weak" : plan.fieldRep(f)) | (d ? flagsOf(d) << 16 : 0),
      ];
    });
    const members = image.array([...rows, 0]);
    const index = image.keySet(
      fields.map(f => f.key),
      n => members + 12 * n,
    );
    const builtin = snapshot.builtins.has(c.proto);
    const proto = !builtin && plan.inference.objects.get(c.proto)?.reflected ? image.address(c.proto) : 0;
    const isError = !c.singleton && (c.fields.has(HIDDEN + "error") || c.statics.some(types.isNativeError));
    const unlisted = ["message", "cause", "stack"].filter(
      key => c.attributed || !c.has(key) || !c.fields.get(key)!.defined,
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
    return [
      members,
      index,
      image.keySet([...inherited.keys()], n => flags[n]),
      proto,
      table,
      attributes,
      isError ? image.keySet(unlisted) : 0,
      implicit,
      this.#inheritedMembers(builtin ? c.proto : null),
      c.delegate?.offset ?? 0,
    ];
  }

  program() {
    const { plan, image } = this;
    const { roots, globals, thrown, snapshot } = plan.inference;
    const { acyclic } = snapshot.signatures;
    const procedures = plan.instances.map(f => this.#function(f));
    const define = (name: string, params: Node[], body: Code, inline = false) =>
      procedures.push({ name, params, body: seq(body, ret()), inline });
    const classes = [...plan.tags.keys()].filter(c => !plan.values.has(c));
    const heap = classes.filter(c => plan.onHeap(c));
    const [p, depth, visit] = [parameter("p"), parameter("depth", "w"), parameter("visit")];
    const byClass = (list: Class[], body: (c: Class) => Code, otherwise?: Code) =>
      select(
        this.#tagAt(p),
        list.map(c => [body(c), [plan.tags.get(c)!]]),
        otherwise,
      );

    for (const c of classes) {
      const o = pointerTo(c, p);
      const tables = [this.#table(o, c), this.#attributes(o, c)].filter(at => at.offset).map(load);
      const clear = [
        this.#children(o, v => this.#release(v, true, depth)),
        plan.inlineFields(c).map(f => !!f.weak && native("weak_release", load(this.#fieldPlace(o, f)))),
        tables.map(table => when(ne(table, 0), native("table_destroy", table, depth))),
        c.indexed && when(ne(bitAnd(load(EXTRA(p)), 1), 0), native("array_free", p)),
      ];
      define(`clear${c.id}`, [p, depth], clear, true);
      if (!plan.onHeap(c)) continue;
      const recursive = plan.recursive.has(c);
      define(
        `free${c.id}`,
        [p, depth],
        [
          recursive && when(unlikely(gt(depth, MAX_DESTRUCTOR_DEPTH)), [native("defer_free", p), ret()]),
          call(`clear${c.id}`, [p, add(depth, +recursive)]),
          plan.weaklyHeld.has(c) ? native("retire", p) : this.checking ? native("free_cell", p) : freeCell(p),
          recursive &&
            when(and(unlikely(ne(load(state("deferred.length")), 0)), eq(depth, 0)), native("free_deferred")),
        ],
      );
    }
    define("free_any", [p, depth], byClass(heap, c => call(`free${c.id}`, [p, depth]), native("str_free", p)));
    const cleared = classes.filter(c => this.checking || plan.cyclic.has(c) || plan.arena.has(c));
    define("clear_any", [p], byClass(cleared, c => call(`clear${c.id}`, [p, NO])));
    const visitChild = (v: Value) =>
      this.#eachReference(
        v,
        true,
        (child, held) => held.some(h => plan.cyclic.has(h)) && node("CCall", "v", [visit, child], "writes"),
      );
    define("visit_children", [p, visit], byClass([...plan.cyclic.keys()], c => [
      this.#children(pointerTo(c, p), visitChild),
      plan.layout(c).table > 0 && native("table_visit", add(p, plan.layout(c).table), visit),
    ]));

    const names = image.array(["undefined", "null", "another value"].map(name => image.address(name)));
    const [makeError, error] = this.#invoke(roots.newTypeError, [
      undefined,
      undefined,
      this.#literal([...this.#messages.keys()].join("")),
      this.#typed(shr(p, 10), T.LENGTH),
      this.#typed(add(shr(p, 10), bitAnd(shr(p, 2), 255)), T.LENGTH),
      this.#typed(load(place("R", shl(bitAnd(p, 3), 2), names, "constant")), T.make(T.ATOM)),
    ]);
    define("type_error", [p], [makeError, store(this.#thrown, as(error, "V")), store(this.#throwing, YES)]);
    const [makeOverflow, overflow] = this.#invoke(roots.newStackOverflow, []);
    define("stack_overflow", [], [makeOverflow, store(this.#thrown, as(overflow, "V")), store(this.#throwing, YES)]);
    const [report] = this.#invoke(roots.uncaught, [
      undefined,
      undefined,
      this.#typed(load(this.#thrown), thrown.type, "V"),
    ]);
    define("uncaught", [], [store(this.#throwing, NO), report, native("sys_exit", 1)]);
    const stored = [...globals]
      .filter(([, { type }]) => !constantOf(type) && !isNever(type))
      .map(([g, { type }]) => ({ g, type, at: this.#global(`g${g.id}`, plan.rep(type)) }));
    const [main, result] = this.#invoke(roots.main, []);
    define("run", [], [
      [...snapshot.unset].map(name => native("assume_unset", image.address(name))),
      stored.map(({ g, at }) => g.initialized && store(at, as(this.#literal(g.value), at.rep))),
      main,
      this.#release(result),
      this.#invoke(roots.drainJobs, [])[0],
    ]);
    define("release_globals", [], this.checking &&
      stored.map(({ type, at }) => this.#release(this.#typed(load(at), type), true)));
    procedures.push(...compilePatterns(image));

    const descriptions = new Uint32Array(12 * (plan.tags.size + 16));
    for (const c of classes) {
      if (c.reflected) descriptions.set(this.#description(c), 12 * plan.tags.get(c)!);
      descriptions.set(
        [+plan.weaklyHeld.has(c), image.address(acyclic && plan.cyclic.has(c) ? c.name : "")],
        12 * plan.tags.get(c)! + 10,
      );
    }
    const unique = heap.filter(c => !this.shared.has(c) && !c.statics.length && !plan.cyclic.has(c));
    const scratch = image.reserve(8 * Math.max(0, ...[...STRUCTS.values()].map(words => words.length)));
    return {
      ...linearize(procedures, ENTRIES, new Set(unique.map(c => `unique${c.id}`)), scratch),
      checking: +this.checking,
      tag_mask: this.#one / 2 - 1,
      one: this.#one,
      has_cycles: +(plan.cyclic.size > 0),
      claims_acyclic: +acyclic,
      weak_rule: image.address("the signature of a weak field that is read by computed key"),
      descriptions: image.array(descriptions),
      ...image.finish(),
    };
  }
}
