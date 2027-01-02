// The instructions that open/infer.ts has left to the runtime, with their fast paths.

import { argument, as, Emitter, ENTRIES, INDEX, isRare, nameOf, OPERATORS, type Value } from "../emit";
import { TRACKED } from "../frames";
import { STRING_TAG } from "../image";
import { keyOf, type Arm, type Class, type Field, type Instance } from "../infer";
import type { Integers } from "../integers";
import type { Arrangement } from "../linearize";
import {
  add,
  and,
  atFrame,
  below,
  bitAnd,
  bitOr,
  call,
  choose,
  declared,
  eq,
  goto,
  int,
  label,
  likely,
  listSlot,
  low,
  mul,
  ne,
  NO,
  node,
  not,
  once,
  or,
  parameter,
  ret,
  seq,
  set,
  shl,
  shr,
  signed,
  slot,
  sub,
  threw,
  toDouble,
  unlikely,
  unsigned,
  variable,
  when,
  YES,
  type Code,
  type Kind,
  type Node,
  type Procedure,
} from "../lir";
import { captureKey, DENSE, FRAME_KEYS, hasDirective, IDLE_SLOTS, isIdleKey, Lowering, MAX_IDLE } from "../lower";
import type { Ownership } from "../ownership";
import { targets, written } from "../plan";
import {
  bytesOf,
  convert,
  DATA,
  EXTRA,
  HEADER,
  increase,
  isNonzero,
  isNumber,
  isReference,
  LENGTH,
  lengthOf,
  load,
  native,
  newCell,
  place,
  primitive,
  purify,
  store,
  toInt32,
  unbox,
  wordFor,
  type Place,
} from "../primitives";
import { RUNTIME } from "../runtime";
import { isHidden, type Key } from "../snapshot";
import { base, isQuiet, type Block, type Instr } from "../ssa";
import { DEEP } from "../tails";
import { TooWide } from "../tools";
import * as T from "../types";
import {
  answer,
  findsMemo,
  half,
  hasRoom,
  hits,
  IS_OWN,
  keepsAnswer,
  MEMO,
  MEMO_KEY,
  MEMO_WHERE,
  setShape,
  SITE,
  storeBySite,
  storeSlot,
  takesStore,
  UNUSUAL,
  valueByMemo,
  word,
} from "./caches";
import { Flow } from "./flow";
import { guessHeat } from "./heat";
import {
  BUILTIN,
  CLOSED,
  FIXED_LENGTH,
  INFO,
  IRREGULAR,
  KIND,
  OpenImage,
  OWN_KIND,
  OWN_SLOTS,
  PERMANENT,
  READ_ONLY,
  TAG,
} from "./image";
import { isDynamic, type OpenInference } from "./infer";
import { CALLEE, RECEIVER, TARGET } from "./lower";
import { DYNAMIC_NATIVES, MARKED_SLOTS } from "./natives";
import {
  addHandlers,
  fulfill,
  headerOfPromise,
  INLINE_NATIVES,
  isPromise,
  readMarked,
  subscribe,
  writeMarked,
} from "./promises";
import { ownerOfSlot, ownersAmong } from "./slots";

const ENTRY = ["callee", "receiver", "count", "arguments", "target"].map(name => parameter(name));
const [COUNT, ARGUMENTS] = ENTRY.slice(2);
const FOUND = declared(variable("dynamic result"), "V");
const BODY = variable("body");
const HOT_BLOCKS = 16;
/** The most that a guessed callee may cost for it to be inlined, and in a loop. */
const [SMALL_CALLEE, SMALL_IN_LOOP] = [16, 48];
const MAX_INLINED_ENTRY = 400;
/** For all guessed callees of a program together. */
const INLINING_BUDGET = 12000;
/** As in dynamic.h. */
const MAX_EXPECTED = 48;
const NEW = variable("new");
const isInteger = (v: Value) => v.rep === "i64" || !!v.integer;
const integerIn = (code: Node): Value => ({ code, rep: "i64", type: T.int(-T.WIDE, T.WIDE) });
const boxed = (v: Value) => as(v, "V");
/** The shape and the prototype are stored as one, or a cache's load of both would have to wait. */
const storeWords = (o: Node, offset: number, words: (Node | number)[], body: number): Code =>
  words.map((x, n) =>
    n === body
      ? store(word(o, offset + 4 * n, "i64"), bitOr(int(x), shl(wordFor(int(words[n + 1])), 32)))
      : n !== body + 1 && store(word(o, offset + 4 * n, n === body + 2 ? "slots" : n === body - 2 ? "data" : "u32"), x),
  );
const elementAt = (array: Node) => place("V", add(load(DATA(array)), mul(INDEX, 8)), 0, "element");
const GETTER = variable("getter");
const findsGetter = (pair: Node) => seq(set(GETTER, load(word(load(DATA(pair)), 0, "V"))), ne(GETTER, 0));
const BYTES: T.Kind = { bits: 0, has: c => c.name === "Uint8Array" || c.name === "Buffer" };
const byteOf = (array: Node) => place("u8", add(bytesOf(array), INDEX), 0);
const listFlags = (array: Node) => load(word(load(word(array, 16, "R")), 0));
const allFlags = (array: Node) => bitOr(listFlags(array), load(word(RUNTIME["&state.list_flags"], 0)));
/** Whether it can be the key of a site. */
const isName = (key?: Key): key is Key =>
  key !== undefined && (typeof key === "symbol" || !/^(-?\d|NaN|-?Infinity)/.test(key));

export const SHORT_SOURCE = 5e5;

export class OpenEmitter extends Emitter {
  declare image: OpenImage;
  inference: OpenInference;
  /** The ways out of the current function for an exception. Most instructions may throw, so they share them. */
  #exits = new Map<Node, string>();
  #captures = new Map<Class, Key[]>();
  #procedures = new Map<string, Procedure>();
  /** Fast paths are calls too. That is for exceptions, and in a large program for all but short loops. */
  #isCompact = false;
  #hot = new Set<Block>();
  /** What such loops call, in any function. */
  #repeated = new Set<Instance>();
  #heat: ReturnType<typeof guessHeat>;
  /** The message of the check in front of the current instruction, which is left to its slow path. */
  #message = 0;
  #flow?: Flow;
  /** The loops of the current function, each as its blocks. */
  #loops: Set<Block>[] = [];

  constructor(ownership: Ownership, image = new OpenImage(ownership.plan)) {
    super(ownership, image);
    this.inference = this.image.inference;
    this.#heat = guessHeat(this.inference);
    const { parts, source } = this.inference.snapshot;
    if (!parts) this.#flow = new Flow(this.plan);
    this.guessesNumbers = !this.inference.isCoarse || (parts?.isShort ?? source.length < SHORT_SOURCE);
    this.smallProcedure = this.inference.isCoarse ? 30 : 150;
    for (const c of this.inference.any.cls)
      for (const slot of this.plan.slots(c)) for (const held of slot.type.cls) this.shared.set(held, undefined);
  }

  #isCold(f: Instance) {
    return f.fn.prelude ? !this.#heat[this.hasParts ? "likely" : "possible"].has(f) : this.inference.isCoarse;
  }
  protected override arrangement(patterns: Map<Int32Array, string>): Arrangement {
    const last = new Set(this.plan.instances.filter(f => !this.#heat.likely.has(f)).map(nameOf));
    for (const name of patterns.values()) last.add(`wide_${name}`);
    const own = this.inference.entries.values().filter(f => !f.fn.prelude);
    return { ...super.arrangement(patterns), first: [...ENTRIES, ...own.map(nameOf)], last };
  }
  /** The names of those that no short loop calls, directly or through one other. */
  protected idleProcedures() {
    const behind = [...this.#repeated].flatMap(f => f.instrs().flatMap(targets));
    const busy = this.#repeated.union(this.#heat.likely.intersection(new Set(behind)));
    return new Set(this.plan.instances.filter(f => !busy.has(f)).map(nameOf));
  }
  protected override function(f: Instance): Procedure {
    this.#exits.clear();
    this.#hot.clear();
    this.#mixesBits = !f.fn.prelude && f.instrs().filter(i => i.op === "binary" && T.BITWISE.has(i.x)).length >= 4;
    this.#loops = f.blocks.flatMap(head => {
      const body = new Set(head.preds.filter(p => p.id >= head.id && p.taken.has(head)));
      for (const b of body) if (b !== head) for (const p of b.preds) body.add(p);
      return body.size ? body : [];
    });
    for (const body of this.#loops) if (body.size <= HOT_BLOCKS) for (const b of body) this.#hot.add(b);
    for (const b of this.#hot) for (const i of b.instrs) for (const target of targets(i)) this.#repeated.add(target);
    const made = super.function(f);
    this.#isCompact = false;
    // Only a guessed call names an entry.
    if (f.callee.code!.isEntry) made.small = MAX_INLINED_ENTRY;
    const tracking = this.#trackCallee(f);
    if (tracking) made.inline = false;
    const body = seq(
      tracking,
      made.body,
      [...this.#exits].map(([code, name]) => [label(name), code]),
    );
    return { ...made, body, params: f.callee.code!.isEntry ? ENTRY : made.params };
  }
  protected override checkStack(i: Instr): Code {
    if (i.op !== "entry" || !this.ownership.tails.open.has(this.instance)) return super.checkStack(i);
    const isLooped = this.global("is looped", "B");
    return when(unlikely(below(slot("top", 4), DEEP)), [
      when(not(load(isLooped)), ret(native("dyn_tail_loop", ...ENTRY, isLooped.base))),
      store(isLooped, NO),
      super.checkStack(i),
    ]);
  }
  /** A stack trace names a frame after its function object, which the program may have renamed. */
  #trackCallee(f: Instance): Code {
    const [self, { isEntry, resume }] = [f.params[0], f.callee.code!];
    if (!self || isEntry || resume || f.fn.prelude) return;
    if (!this.inference.snapshot.realm.__mentions[f.fn.node.parent?.computed ? "stack" : "frameNames"]) return;
    if (self.type.bits || self.type.cls.length !== 1 || self.type.cls[0] !== this.inference.dynamic.function) return;
    if (self.type.only) return void (this.owner.callee = this.image.address(self.type.only));
    if (!this.ownership.throws.has(f)) return;
    const at = slot("callee", 8);
    this.owner.flags |= TRACKED;
    return [
      store(place("R", at, 0, "callee"), argument(0, "P")),
      store(place("i32", (this.owner.callee = this.image.reserve(4)), 0, "offset"), sub(at, node("Frame", "i"))),
    ];
  }
  protected override block(b: Block, integers: Integers) {
    this.#isCompact = this.#isCold(this.instance) && !this.#hot.has(b);
    return super.block(b, integers);
  }
  #isReference(v: Value) {
    return v.type.bits & ~T.STRING ? isReference(boxed(v)) : YES;
  }
  /**
   * For a reference that seems to have the shape of a model. That may be the length of a long typed array.
   * Only the "$$bytes" of a buffer can exceed "maxBytes", and nothing asks those for a slot of a model.
   */
  #hasShape(o: Node) {
    return this.inference.snapshot.maxBytes < RUNTIME.SHAPES ? YES : likely(below(this.#tagOf(o), TAG.array));
  }
  /** What `#hasShape` relies on, whether or not the length happens to be a shape. */
  #checkLength(o: Node) {
    const isLong = not(below(load(word(o, 4)), this.inference.snapshot.maxBytes + 1));
    return when(and(eq(this.#tagOf(o), TAG.bytes), isLong), this.trap("the bytes of a buffer in place of an object"));
  }
  #tagOf(o: Node) {
    return node("Load16Z", "w", [o], low(load(HEADER(o))).x);
  }
  /** An object that is no array. */
  #hasBodyInFront(o: Node) {
    return and(isReference(o), below(sub(this.#tagOf(o), TAG.object), TAG.array - TAG.object));
  }
  protected override isKind(v: Value, kind: string | T.Kind): Node {
    if (!isDynamic(v.type)) return super.isKind(v, kind);
    const part = T.kindPart(v.type, kind, true);
    const tags = part.cls.flatMap(c => this.plan.tags.get(c) ?? []).sort((a, b) => a - b);
    if (part.bits & T.STRING) tags.unshift(STRING_TAG);
    const isRange = tags.length > 0 && tags.every((tag, n) => tag === tags[0] + n);
    if (part.bits & ~T.STRING || !(isRange || tags.length === 2) || !T.hasRef(T.kindPart(v.type, kind, false)))
      return super.isKind(v, kind);
    return and(
      this.#isReference(v),
      once(this.#tagOf(boxed(v)), tag =>
        isRange && tags[1] ? below(sub(tag, tags[0]), tags.length) : or(...tags.map(n => eq(tag, n))),
      ),
    );
  }
  #exit(code: Code) {
    const all = seq(code);
    if (!this.#exits.has(all)) this.#exits.set(all, `exit${this.#exits.size}`);
    return goto(this.#exits.get(all)!);
  }
  protected override unwind(): Code {
    const { held, ownership } = this;
    const { block } = this.instr;
    const needed = new Set(block.handler ? ownership.liveOnEdge(block, block.handler) : []);
    const outer = this.#isCompact;
    // See `RESUMES`.
    const isApart =
      this.#mayResume(this.instr) && (this.#repeated.has(this.instance) || this.#loops.some(body => body.has(block)));
    const shared = (code: Code) => (isApart ? code : this.#exit(code));
    this.#isCompact = true;
    this.held = held.intersection(needed);
    let exit = shared(super.unwind());
    this.held = held;
    for (const v of held) if (!needed.has(v)) exit = shared([this.drop(v), exit]);
    this.#isCompact = outer;
    return exit;
  }
  /** For each depth of calls. */
  #resuming = [0, 1, 2].map(() => new Map<Instance, boolean>());
  #mayResume(i: Instr, depth = 0): boolean {
    const resumes = (f: Instance) =>
      this.#resuming[depth]?.getOrInsertComputed(f, () => f.instrs().some(inner => this.#mayResume(inner, depth + 1)));
    return !i.block.handler && (this.ownership.mayLackRoom(i) || targets(i).some(resumes));
  }
  /** Calls a procedure that is made on first use. */
  #outlined(name: string, kind: Kind, args: (Node | number)[], body: (...params: Node[]) => Code): Node {
    if (!this.#procedures.has(name)) {
      const params = args.map((_, n) => parameter(`p${n}`));
      const outer = this.#isCompact;
      this.#isCompact = false;
      this.#procedures.set(name, {
        name,
        params,
        body: seq(body(...params), kind === "v" && ret()),
        inline: false,
        isOutlined: true,
      });
      this.#isCompact = outer;
    }
    const result = kind === "v" ? undefined : variable("outlined", kind);
    return seq(call(name, args.map(int), result), result);
  }
  protected override truthy(v: Value): Node {
    if (!isDynamic(v.type) || v.rep !== "V") return super.truthy(v);
    if (this.#isCompact) return this.#outlined("truthy", "w", [v.code], x => ret(this.truthy(this.#any(x))));
    const x = v.code;
    const isZero = (tag: Node) => or(...v.type.cls.filter(c => c.falsy).map(c => eq(tag, this.plan.tags.get(c) ?? 0)));
    const ofReference = once(this.#tagOf(x), tag =>
      choose(eq(tag, STRING_TAG), ne(lengthOf(x), 0), not(unlikely(isZero(tag)))),
    );
    return choose(below(x, 16), eq(x, 3), choose(isNumber(x), isNonzero(unbox(x)), ofReference));
  }
  protected override finishProgram(procedures: Procedure[]) {
    procedures.push(...this.#procedures.values());
    return this.image.realm(Number(this.throwing.base.x), Number(this.global("thrown", "V").base.x));
  }
  override fixups() {
    return [
      ...super.fixups(),
      ...this.image.fixups.map(([at, f]): [number, string] => [at + OWN_KIND + KIND.entry, nameOf(f)]),
    ];
  }

  // Objects

  #any = (code: Node): Value => ({ code, rep: "V", type: this.inference.any });
  protected override fieldPlace(object: Value, f: Field) {
    if (!f.cls.dynamic) return super.fieldPlace(object, f);
    const { callee } = this.instance;
    const code = callee.code!;
    if (!this.#captures.has(callee)) {
      const lowering = new Lowering(this.inference.snapshot, code, 0);
      this.#captures.set(callee, lowering.captures(code.fn).map(captureKey));
    }
    const keys = [FRAME_KEYS as Key[], code.keys ?? this.instance.frameKeys, this.#captures.get(callee)].find(keys =>
      keys?.includes(f.key),
    )!;
    return place("V", object.code, 24 + 8 * this.#laidOut(keys).indexOf(ownerOfSlot(keys, f.key)), "capture");
  }
  #laidOut(all: Key[]) {
    const keys = ownersAmong(all);
    return isIdleKey(keys[1]) || isIdleKey(keys[FRAME_KEYS.length])
      ? keys.filter(key => !isIdleKey(key) || this.plan.idleKeys.has(key))
      : keys;
  }
  protected override allocate(c: Class, body: (o: Value) => Code, extra?: number, filled?: Key[]): Code {
    if (!c.dynamic) return super.allocate(c, body, extra, filled);
    const words = [this.image.shape([]), this.image.address(c.proto), 0, 0];
    return super.allocate(c, o => [storeWords(o.code, 16, words, 0), body(o)]);
  }
  protected override instantiate(c: Class, prototype: object, body: (o: Value) => Code): Code {
    if (!c.dynamic) return super.instantiate(c, prototype, body);
    return [
      set(NEW, this.#create(int(this.image.address(prototype)), this.#roomFor(this.instr))),
      body({ code: NEW, rep: "P", type: T.instanceOf(c) }),
    ];
  }
  protected override checkChange(arm: Arm, array: Value): Code {
    const [c] = arm.type.cls;
    const { op } = this.instr;
    if (!c?.dynamic || c.kind !== "array" || !written(this.instr, [arm]).length) return super.checkChange(arm, array);
    const flags =
      op === "push" ? CLOSED | FIXED_LENGTH : op === "put" || op === "swap" ? READ_ONLY : PERMANENT | FIXED_LENGTH;
    return this.typeError(
      ne(bitAnd(listFlags(array.code), flags), 0),
      op === "pop" ? "Unable to delete property." : "Attempted to assign to readonly property.",
    );
  }
  protected override equals(a: Value, b: Value): Node {
    const isLarge =
      [a, b].every(v => v.type.bits & T.STRING && (isDynamic(v.type) || !v.type.cls.length)) &&
      (a.type.bits | b.type.bits) & T.STR;
    if (this.#isCompact && isLarge)
      return this.#outlined("equals", "w", [boxed(a), boxed(b)], (x, y) =>
        ret(this.equals(this.#any(x), this.#any(y))),
      );
    if (!T.hasBigInt(a.type) || !T.hasBigInt(b.type)) return super.equals(a, b);
    const [x, y] = [boxed(a), boxed(b)];
    const isText = not(below(sub(this.tagAt(x), TAG.object), TAG.bytes + 2 - TAG.object));
    const same = or(
      eq(x, y),
      and(
        isReference(x),
        isReference(y),
        isText,
        or(ne(this.tagAt(x), STRING_TAG), and(eq(lengthOf(x), lengthOf(y)), not(below(bitOr(x, y), RUNTIME.HEAP)))),
        native("dyn_same_text", x, y),
      ),
    );
    return choose(
      and(this.isKind(a, "number"), this.isKind(b, "number")),
      eq(this.double(this.#number(a)), this.double(this.#number(b))),
      same,
    );
  }
  #number(v: Value) {
    return T.within(v.type, T.NUMBER) || v.integer ? v : this.typed(boxed(v), T.make(T.DOUBLE), "V");
  }

  // Instructions

  #checked(code: Node, rep = "V"): Code {
    const i = this.instr;
    const isWanted = this.hasVariable(i) && code.kind !== "v";
    return [
      isWanted ? this.made(code, rep) : code,
      i.dynamic === "runs" && when(unlikely(load(this.throwing)), this.unwind()),
    ];
  }
  /** A value that something else owns. */
  #found(code: Node) {
    return this.result({ code, rep: "V", type: this.instr.type });
  }
  #key(v: Instr): Node {
    const key = keyOf(v);
    return key !== undefined && isHidden(key) ? int(this.image.dynamicKey(key)) : boxed(this.value(v));
  }
  #isElement(array: Value, key: Value, kind: string | T.Kind = "%list") {
    if (!(key.type.bits & T.NUMBER)) return NO;
    const inBounds = seq(set(INDEX, this.index(this.#number(key))), below(INDEX, lengthOf(boxed(array))));
    return and(this.isKind(array, kind), this.isKind(key, "number"), inBounds);
  }
  /** Sets BODY to that in which a lookup starts, for the more common kinds of values, and MEMO to what may know the rest. */
  #recalls(o: Node, key: Node, ifNoRecord?: Code) {
    if (this.hasParts) return NO;
    const { String, Number } = this.inference.snapshot.realm;
    const is = (body: Node | number) => seq(set(BODY, body), ifNoRecord, YES);
    const ofReference = once(this.#tagOf(o), tag =>
      choose(
        likely(below(sub(tag, TAG.object), TAG.array - TAG.object)),
        seq(set(BODY, add(o, 4)), YES),
        choose(
          eq(tag, STRING_TAG),
          is(this.image.address(String.prototype) + 4),
          and(below(sub(tag, TAG.array), TAG.bytes + 1 - TAG.array), is(add(o, 16))),
        ),
      ),
    );
    const hasBody = choose(
      likely(isReference(o)),
      ofReference,
      and(isNumber(o), is(this.image.address(Number.prototype) + 4)),
    );
    return likely(and(hasBody, findsMemo("reads", BODY, key)));
  }
  /** As `set_quickly`, and for functions too. It returns if it can. */
  #storeByMemo(o: Node, key: Node, v: Node, defines: boolean, mayDoSo = YES): Code {
    const body = add(o, 4);
    const isKnown = and(
      this.#hasBodyInFront(o),
      findsMemo("stores", body, key),
      eq(MEMO_KEY, add(key, defines ? UNUSUAL : 0)),
      mayDoSo,
    );
    const end = shl(load(word(load(word(body, 0, "R")), 4)), 3);
    return when(
      this.hasParts ? NO : isKnown,
      when(
        IS_OWN,
        when(likely(hasRoom(body, MEMO_WHERE)), [storeSlot(body, MEMO_WHERE, v), ret()]),
        once(end, offset =>
          when(likely(hasRoom(body, offset)), [
            setShape(body, MEMO_WHERE, load(word(MEMO, 4))),
            storeSlot(body, offset, v),
            ret(),
          ]),
        ),
      ),
    );
  }
  #unlessNullish(o: Node, message: Node, stored?: Node) {
    return when(unlikely(below(o, 2)), [call("type_error", [add(message, o)]), stored ? ret() : ret(int(0))]);
  }
  /** The fast path, unless the code is to be compact. */
  #either(isFast: Node, fast: () => Code, slowly: Node): Code {
    return (this.#isCompact && this.instr.x !== DENSE) || isFast === NO
      ? this.#checked(slowly)
      : when(isFast, fast(), this.#checked(slowly));
  }
  #get(i: Instr, object: Value, index: Value): Code {
    const [key, o] = [keyOf(i.args[1]), boxed(object)];
    const { snapshot } = this.inference;
    const verb = i.dynamic === "pure" ? "internal" : "get";
    if (!isName(key)) {
      const isPresent = (list: Value, at: Value) =>
        and(this.#isElement(list, at), seq(set(FOUND, load(elementAt(boxed(list)))), ne(FOUND, 4)));
      const slowly = this.#outlined(`${verb}_computed`, "i", [o, boxed(index), this.#message], (o, key, message) => [
        when(
          isNumber(key),
          [
            when(isPresent(this.#any(o), this.#any(key)), ret(FOUND)),
            when(this.#isElement(this.#any(o), this.#any(key), BYTES), ret(convert(load(byteOf(o)), "i64", "V"))),
          ],
          when(and(this.#mayBeCached(key), this.#recalls(o, key), eq(MEMO_KEY, key)), ret(valueByMemo(BODY))),
        ),
        this.#unlessNullish(o, message),
        ret(native(`dyn_${verb}`, o, key)),
      ]);
      const atIndex = () =>
        this.#outlined(`${verb}_index`, "i", [o, as(index, "i64"), this.#message], (o, n, message) => {
          const at = integerIn(n);
          return [
            when(this.#findsIndex(o, n, true), ret(load(word(FOUND, 0, "V")))),
            when(this.#isElement(this.#any(o), at, "string"), ret(primitive("str_unit", primitive("str_code", o, n)))),
            when(
              this.#isElement(this.#any(o), at, "%typed"),
              this.#byView(o, element =>
                ret(
                  convert(
                    element.rep[0] === "f"
                      ? purify(convert(load(element), element.rep, "f64"))
                      : toDouble(load(element)),
                    "f64",
                    "V",
                  ),
                ),
              ),
            ),
            this.#unlessNullish(o, message),
            ret(native(`dyn_${verb}`, o, boxed(at))),
          ];
        });
      const read = (at: Place) =>
        at.rep[0] === "f"
          ? this.madeNumber(purify(convert(load(at), at.rep, "f64")), "f64")
          : this.madeNumber(load(at), "i64");
      const unlessGuessed = (usual: Code) => this.#guessedViews(i, object, index)?.(read, usual) ?? usual;
      if (!isInteger(index) || this.#isCompact)
        return unlessGuessed(this.#either(isPresent(object, index), () => this.#found(FOUND), slowly));
      const isCopied = i.block.instrs.some(to => to.op === "set" && to.args[2] === i && this.#copiesBytes(to));
      const isByte = this.isGuessedNumber || isCopied ? this.#isElement(object, index, BYTES) : NO;
      const usual = when(
        likely(isPresent(object, index)),
        this.#found(FOUND),
        this.#orWord(
          this.isGuessedNumber,
          object,
          index,
          at => this.madeNumber(load(at), "i64"),
          this.#either(isByte, () => this.madeNumber(load(byteOf(o)), "i64"), atIndex()),
        ),
      );
      return unlessGuessed(usual);
    }
    const hasLength = (v: Value) =>
      likely(
        or(and(this.isKind(v, "%indexed"), eq(bitAnd(listFlags(boxed(v)), IRREGULAR), 0)), this.isKind(v, "string")),
      );
    if (key === "length" && i.dynamic === "pure")
      return this.made(choose(hasLength(object), lengthOf(o), native("dyn_length", o)), "i64");
    const getters = key === "length" || i.dynamic === "pure" ? [] : this.#inlinable(i, this.#flow?.getters(key));
    // The second site is for accessors.
    const site = int(this.image.site(key, this.#message, getters.length ? 2 : 1));
    const way =
      key === "length"
        ? key
        : getters.length
          ? "accessor"
          : this.#isCompact || this.hasParts || isHidden(key)
            ? "named"
            : "missed";
    const slowly = this.#outlined(`${verb}_${way}`, "i", [o, site], (o, site) => [
      key === "length" && when(hasLength(this.#any(o)), ret(convert(lengthOf(o), "i64", "V"))),
      way !== "missed" &&
        when(likely(isReference(o)), [
          when(hits(o, site), ret(answer(o, site))),
          this.hasParts &&
            when(and(this.isKind(this.#any(o), "%indexed"), hits(o, site, 16)), ret(answer(o, site, 16))),
        ]),
      once(load(word(site, SITE.key)), key =>
        when(this.#recalls(o, key, when(hits(BODY, site, 0), ret(answer(BODY, site, 0)))), [
          when(likely(and(eq(MEMO_KEY, key), keepsAnswer(site))), ret(valueByMemo(BODY))),
          when(verb === "get" ? and(eq(MEMO_KEY, add(key, UNUSUAL)), findsGetter(valueByMemo(BODY))) : NO, [
            way === "accessor" &&
              when(
                not(likely(keepsAnswer(add(site, SITE.size)))),
                native("dyn_note_accessor", BODY, add(site, SITE.size)),
              ),
            ret(this.#enter(GETTER, o, [])),
          ]),
        ]),
      ),
      this.#unlessNullish(o, load(word(site, SITE.message, "i64"))),
      ret(native(`dyn_${verb}_at`, o, site)),
    ]);
    const at = boxed(object);
    if (key === "length") {
      // The prelude checks bounds with it.
      const isStored = or(hasLength(object), this.instance.fn.prelude ? this.isKind(object, "%typed") : NO);
      return this.#either(isStored, () => this.madeNumber(lengthOf(at), "i64"), slowly);
    }
    const known = this.#modelSlot(object, key);
    if (known) return this.#either(known[0], () => this.#found(load(known[1])), slowly);
    const isMemberOf = (C: Function) => i.node.type === "CallExpression" && Object.hasOwn(C.prototype, key);
    if (isMemberOf(snapshot.realm.String) && key !== "toString" && object.type.bits & T.STRING) {
      const method =
        !this.#isCompact &&
        !this.instance.fn.prelude &&
        this.inference.fixedMethod(snapshot.realm.String.prototype, key);
      if (method) return this.#either(this.isKind(object, "string"), () => this.result(this.literal(method)), slowly);
      const holder = int(this.image.address(snapshot.realm.String.prototype));
      return this.#either(
        and(this.isKind(object, "string"), hits(holder, site)),
        () => this.#found(answer(holder, site)),
        slowly,
      );
    }
    const body = isMemberOf(snapshot.realm.Array) ? 16 : 4;
    const isCached = and(
      body === 16 ? this.isKind(object, "%indexed") : this.#isReference(object),
      hits(at, site, body),
    );
    if (!getters.length) return this.#either(likely(isCached), () => this.#found(answer(at, site, body)), slowly);
    const second = add(site, SITE.size);
    const isAccessor = and(this.#isReference(object), hits(at, second), findsGetter(answer(at, second)));
    const getter: Value = { code: GETTER, rep: "P", type: T.instanceOf(this.inference.dynamic.function) };
    return when(
      isCached,
      this.#found(answer(at, site, body)),
      this.#callGuessed(getters, getter, o, [], this.#checked(slowly), isAccessor),
    );
  }
  /** No memo has a string of the heap, and none knows the length of an array. */
  #mayBeCached(key: Node) {
    return and(below(key, RUNTIME.HEAP), ne(key, this.image.address("length")));
  }
  #has(i: Instr, object: Value, index: Node): Code {
    const [key, isOwn, o] = [keyOf(i.args[1]), +(i.x === "own"), boxed(object)];
    if (!isName(key) || key === "length") return this.#checked(native("dyn_has", o, index, isOwn), "B");
    const site = int(this.image.site(key, 0));
    const isFound = isOwn ? ne(load(word(site, 8)), 0) : ne(load(word(site, 12)), this.image.undefined);
    const known = this.#modelSlot(this.#any(o), key);
    return when(
      this.#isCompact ? NO : (known?.[0] ?? likely(and(this.#isReference(object), hits(boxed(object), site)))),
      this.made(known ? YES : isFound, "B"),
      this.#checked(native("dyn_has_at", o, site, isOwn), "B"),
    );
  }
  /** Sets FOUND to the address of the value, if an ordinary object has a plain one under this index. */
  #findsIndex(o: Node, n: Node, reads: boolean) {
    if (this.hasParts) return NO;
    return and(
      isReference(o),
      eq(this.#tagOf(o), TAG.object),
      seq(set(FOUND, native("dyn_index_slot", o, n, +reads)), ne(FOUND, 0)),
    );
  }
  /** Tries the kinds of typed arrays that seem to get to an access, if those are few. */
  #guessedViews(i: Instr, array: Value, index: Value) {
    const all = this.#isCompact ? [] : (this.#flow?.arrays(i.args[0]) ?? []);
    const typed = all.filter(c => c.kind === "typed" && c.name !== "Uint8ClampedArray");
    const groups = [...Map.groupBy(typed, c => this.plan.elementRep(c))];
    const seemsTyped = typed.length === all.length;
    if (
      !groups.length ||
      groups.length > 2 ||
      !(index.type.bits & T.NUMBER) ||
      !(seemsTyped || T.within(index.type, T.NUMBER))
    )
      return;
    return (body: (element: Place) => Code, otherwise: Code, fits = YES) =>
      groups.reduce((rest, [rep, [only]]) => {
        const isElement = and(
          this.#isElement(array, index, rep === "u8" ? BYTES : { bits: 0, has: c => c === only }),
          fits,
        );
        const at = place(rep, add(bytesOf(boxed(array)), mul(INDEX, this.plan.sizeOf(rep))), 0);
        return when(isElement, body(at), rest);
      }, otherwise);
  }
  /** Runs the code for the element at INDEX of a typed array of the more common kinds. */
  #byView(o: Node, body: (element: Place) => Code): Code {
    return ["Int32Array", "Uint32Array", "Uint8Array", "Buffer", "Float64Array", "Uint16Array", "Float32Array"].map(
      name => {
        const c = this.inference.typedClass(name);
        const rep = this.plan.elementRep(c);
        return when(
          eq(this.tagAt(o), this.plan.tags.get(c)!),
          body(place(rep, add(bytesOf(o), mul(INDEX, this.plan.sizeOf(rep))), 0)),
        );
      },
    );
  }
  /** A function that is full of bitwise operators likely works on arrays of 32 bits. */
  #orWord(isWanted: boolean, array: Value, index: Value, body: (element: Place) => Code, otherwise: Code): Code {
    for (const [name, rep] of isWanted && this.#mixesBits
      ? [
          ["Int32Array", "i32"],
          ["Uint32Array", "u32"],
        ]
      : [])
      if (this.inference.snapshot.words.has(name))
        otherwise = when(
          this.#isElement(array, index, { bits: 0, has: c => c.name === name }),
          body(place(rep, add(bytesOf(boxed(array)), mul(INDEX, 4)), 0)),
          otherwise,
        );
    return otherwise;
  }
  #mixesBits = false;
  /** Whether a store has the form `a[i] = b[j]`, in a function that seems to deal in bytes. */
  #copiesBytes({ node }: Instr) {
    const { fn } = this.instance;
    if (fn.prelude || !node?.left?.computed || !node.right?.computed) return false;
    return (fn.node.hasBytes ??= /buf|byte|uint8/i.test(
      this.inference.snapshot.source.slice(fn.node.start, fn.node.end),
    ));
  }
  #setInViews(object: Value, index: Value, value: Value, otherwise: Code) {
    if (!(value.type.bits & T.NUMBER)) return;
    const number = this.double(this.#number(value));
    const write = (at: Place) =>
      store(
        at,
        at.rep[0] === "f" ? convert(number, "f64", at.rep) : isInteger(value) ? low(as(value, "i64")) : toInt32(number),
      );
    return this.#guessedViews(this.instr, object, index)?.(write, otherwise, this.isKind(value, "number"));
  }
  #setAt(verb: string, object: Value, index: Value, value: Value): Code {
    const slowly = this.#outlined(
      `${verb}_index`,
      "v",
      [boxed(object), as(index, "i64"), boxed(value), this.#message],
      (o, n, v, message) => [
        when(
          and(this.#isElement(this.#any(o), integerIn(n), "%typed"), isNumber(v)),
          this.#byView(o, at => [
            store(at, at.rep[0] === "f" ? convert(unbox(v), "f64", at.rep) : toInt32(unbox(v))),
            ret(),
          ]),
        ),
        when(
          and(
            this.isKind(this.#any(o), "%array"),
            eq(n, lengthOf(o)),
            below(n, shr(load(EXTRA(o)), 2)),
            eq(allFlags(o), 0),
          ),
          [set(INDEX, n), store(elementAt(o), v), store(LENGTH(o), add(n, 1)), ret()],
        ),
        when(this.#findsIndex(o, n, false), [store(word(FOUND, 0, "V"), v), ret()]),
        this.#unlessNullish(o, message, v),
        native(`dyn_${verb}`, o, boxed(integerIn(n)), v, ...(verb === "set" ? [0] : [])),
      ],
    );
    const o = boxed(object);
    const usual = when(
      likely(and(this.#isElement(object, index), eq(allFlags(o), 0))),
      this.put(elementAt(o), value),
      this.#orWord(
        isInteger(value),
        object,
        index,
        at => store(at, low(as(value, "i64"))),
        this.#either(
          isInteger(value) || this.#copiesBytes(this.instr)
            ? and(this.#isElement(object, index, BYTES), this.isKind(value, "number"))
            : NO,
          () => store(byteOf(o), isInteger(value) ? low(as(value, "i64")) : toInt32(unbox(boxed(value)))),
          slowly,
        ),
      ),
    );
    return this.#setInViews(object, index, value, usual) ?? usual;
  }
  #set(i: Instr, object: Value, index: Value, value: Value): Code {
    const key = keyOf(i.args[1]);
    const verb = i.x ? "define" : isQuiet(i) ? "offer" : "set";
    if (isInteger(index) && !this.#isCompact && !i.x) return this.#setAt(verb, object, index, value);
    if (!isName(key)) {
      const slowly = this.#checked(
        this.#outlined(
          `${verb}_computed`,
          "v",
          [boxed(object), boxed(index), boxed(value), this.#message],
          (o, key, v, message) => [
            when(isNumber(key), [
              when(and(this.#isElement(this.#any(o), this.#any(key)), eq(allFlags(o), 0)), [
                store(elementAt(o), v),
                ret(),
              ]),
              when(and(this.#isElement(this.#any(o), this.#any(key), BYTES), isNumber(v)), [
                store(byteOf(o), toInt32(unbox(v))),
                ret(),
              ]),
            ]),
            when(below(key, RUNTIME.HEAP), this.#storeByMemo(o, key, v, !!i.x)),
            this.#unlessNullish(o, message, v),
            isQuiet(i) ? native("dyn_offer", o, key, v) : native("dyn_set", o, key, v, +!!i.x),
          ],
        ),
      );
      return (!i.x && this.#setInViews(object, index, value, slowly)) || slowly;
    }
    const [isKnown = NO, at] = this.#modelSlot(object, key) ?? [];
    const site = int(this.image.site(key, this.#message));
    const slowly = this.#outlined(`${verb}_named`, "v", [boxed(object), site, boxed(value)], (o, site, v) => {
      const key = load(word(site, SITE.key));
      const isOfArray = and(this.isKind(this.#any(o), "%array"), ne(key, this.image.address("length")));
      return [
        when(likely(and(isReference(o), takesStore(add(o, 4), site))), [storeBySite(add(o, 4), site, v), ret()]),
        this.#storeByMemo(o, key, v, !!i.x, keepsAnswer(site)),
        when(this.hasParts ? NO : and(isOfArray, takesStore(add(o, 16), site)), [
          storeBySite(add(o, 16), site, v),
          ret(),
        ]),
        this.#unlessNullish(o, load(word(site, SITE.message, "i64")), v),
        native(`dyn_${verb}_at`, o, site, v),
      ];
    });
    return this.#either(isKnown, () => this.put(at!, value), slowly);
  }
  #enter(callee: Node, receiver: Node, args: Node[], target?: Node): Node {
    const list = args.length ? listSlot("arguments", 8 * args.length) : int(0);
    const field = (base: Node, offset: number) => load(place("u32", base, offset, "constant"));
    const info = field(callee, 20);
    const entry = this.hasParts ? field(field(info, INFO.kind), KIND.entry) : field(info, OWN_KIND + KIND.entry);
    const enter = node(
      "CCall",
      "i",
      [entry, callee, target ? int(0) : receiver, int(args.length), list, target ?? int(0)],
      "writes",
    );
    const constructs = and(this.isKind(this.#any(callee), "function"), ne(field(info, OWN_KIND + KIND.constructs), 0));
    return seq(
      args.map((v, n) => store(place("V", list, 8 * n, "arguments"), v)),
      target
        ? choose(
            this.#isCompact || this.hasParts ? NO : likely(constructs),
            enter,
            native("dyn_construct", callee, args.length, list, target),
          )
        : enter,
    );
  }
  #costs = new Map<Instance, number>();
  /** Roughly in steps of four machine instructions, with what it calls directly. */
  #costOf(f: Instance): number {
    if (this.#costs.has(f)) return this.#costs.get(f)!;
    this.#costs.set(f, Infinity);
    let cost = 0;
    for (const i of f.instrs()) {
      if (cost > SMALL_IN_LOOP) break;
      for (const callee of targets(i))
        cost += isRare(callee) || T.isNever(callee.result.type) ? 1 : this.#costOf(callee);
      if (!f.callee.code!.isEntry) cost += i.dynamic ? 3 : +!/^(const|param|ph?i|jmp|br|ret|nonnull|keep)$/.test(i.op);
    }
    return (this.#costs.set(f, cost), cost);
  }
  #inlined = new Set<Instr>();
  #budget = INLINING_BUDGET;
  /** Those of the functions that an instruction seems to call which are worth a test. */
  #inlinable(i: Instr, all: Class[] = []) {
    const { entries, codes } = this.inference;
    if (this.#isCompact || this.instance.fn.prelude || !all.length || all.length > 2) return [];
    // The callee's slow paths would spill it in this frame, where the collector finds it long after its last use.
    if (i.args.some(v => T.hasRef(v.type) && /^(call|new)$/.test(base(v).op))) return [];
    const most = this.#loops.some(body => body.has(i.block)) ? SMALL_IN_LOOP : SMALL_CALLEE;
    // The loop for tail calls takes the frame that calls it for that of the entry.
    const fits = (entry: Instance) =>
      !entry.fn.classNode &&
      entry.fn !== this.instance.fn &&
      !this.ownership.tails.open.has(entry) &&
      this.#costOf(entry) <= most;
    if (!all.every(c => (this.#flow!.closures.has(c) || codes.get(c.singleton) === c) && fits(entries.get(c)!)))
      return [];
    // An instruction asks more than once, and has to get the same answer.
    if (this.#budget > 0 && !this.#inlined.has(i)) {
      this.#inlined.add(i);
      for (const c of all) this.#budget -= 4 + this.#costOf(entries.get(c)!);
    }
    return this.#inlined.has(i) ? all : [];
  }
  #guessedCallees(i: Instr) {
    return i.op === "call" && !i.x.spread ? this.#inlinable(i, this.#flow?.functions(i.args[0])) : [];
  }
  /** Calls the entry of `callee` by its name if it is one of these, so that it can be inlined. */
  #callGuessed(guesses: Class[], callee: Value, receiver: Node, args: Node[], otherwise: Code, isReady = YES): Code {
    const f = boxed(callee);
    return guesses.reduce((rest, c, n) => {
      const closure = this.#flow!.closures.get(c);
      const isIt = and(
        isReady,
        closure
          ? and(this.isKind(callee, "function"), eq(half(f, 20), this.#infoOf(closure)))
          : eq(f, this.image.address(c.singleton)),
      );
      const list = this.ownSlot("guessed", 8 * Math.max(args.length, 1));
      return when(
        n ? isIt : likely(isIt),
        [
          args.map((v, n) => store(place("V", list, 8 * n, "arguments"), v)),
          call(nameOf(this.inference.entries.get(c)!), [f, receiver, int(args.length), list, int(0)], FOUND),
          when(unlikely(threw(load(this.throwing), !!this.instr.block.handler)), this.unwind()),
          this.made(FOUND, "V"),
        ],
        rest,
      );
    }, otherwise);
  }
  #call(i: Instr, [callee, receiver, ...args]: Node[]): Code {
    const target = i.op === "call" ? undefined : i.x.hasTarget ? receiver : callee;
    if (i.x.spread) return this.#checked(native("dyn_apply", callee, receiver, args[0], target ?? 0));
    if (!this.#checksItself(i)) return this.#checked(this.#enter(callee, receiver, args, target));
    const general = this.#checked(
      this.#outlined(
        `call${args.length}`,
        "i",
        [callee, receiver, this.#message, ...args],
        (f, self, message, ...rest) => [
          when(unlikely(not(this.isKind(this.#any(f), "function"))), [
            call("type_error_about", [message, f, int(this.image.address(""))]),
            ret(int(0)),
          ]),
          atFrame(-1, true, true),
          ret(this.#enter(f, self, rest)),
        ],
      ),
    );
    return this.#callGuessed(this.#guessedCallees(i), this.value(i.args[0]), receiver, args, general);
  }
  /** Whether it does the `nonnull` or `callable` in front of it. */
  #checksItself(i: Instr) {
    if (i.dynamic !== "runs") return false;
    return i.op === "call"
      ? (this.#isCompact && !i.x.spread) || this.#guessedCallees(i).length > 0
      : i.op === "get" || i.op === "set";
  }
  #operator(i: Instr, a: Value, b?: Value): Code {
    const general = this.image.address(this.inference.operator(i));
    if (
      this.#isCompact &&
      b &&
      ![a, b].every(v => T.within(v.type, T.NUMBER)) &&
      ![a, b].some(v => T.within(v.type, T.STRING)) &&
      (T.BITWISE.has(i.x) || /^([-+*]|[lg][te])$/.test(i.x ?? i.op))
    )
      return this.#checked(
        this.#outlined(`operator${general}`, "i", [boxed(a), boxed(b)], (x, y) => {
          const apply = OPERATORS[i.x ?? i.op];
          const fast = T.BITWISE.has(i.x)
            ? convert((i.x === ">>>" ? unsigned : signed)(apply(toInt32(unbox(x)), toInt32(unbox(y)))), "i64", "V")
            : convert(apply(unbox(x), unbox(y)), i.x ? "f64" : "B", "V");
          return ret(
            choose(and(isNumber(x), isNumber(y)), fast, native(i.x === "+" ? "dyn_add" : "dyn_operate", general, x, y)),
          );
        }),
      );
    const slowly = this.#checked(
      i.op === "leq"
        ? this.#looselyEqual(general, a, b!)
        : i.op === "tostring"
          ? this.#outlined(`text_of${general}`, "i", [boxed(a)], x =>
              ret(choose(isReference(x), native("dyn_operate", general, x, 0), native("to_string", x))),
            )
          : native(i.x === "+" ? "dyn_add" : "dyn_operate", general, boxed(a), b ? boxed(b) : 0),
    );
    if (i.op === "tostring" || (i.x === "+" && T.constantOf(b!.type)?.value === ""))
      return when(likely(this.isKind(a, "string")), this.#found(boxed(a)), slowly);
    const areNumbers = and(this.isKind(a, "number"), b ? this.isKind(b, "number") : YES);
    const areStrings = b && !this.#isCompact ? and(this.isKind(a, "string"), this.isKind(b, "string")) : NO;
    const otherwise =
      areStrings === NO
        ? slowly
        : i.x === "+"
          ? when(areStrings, this.made(native("str_add", boxed(a), boxed(b!)), "P"), slowly)
          : i.op === "binary"
            ? slowly
            : when(
                areStrings,
                this.made((OPERATORS[i.op] ?? eq)(primitive("str_compare", boxed(a), boxed(b!)), int(0)), "B"),
                slowly,
              );
    if (![a, b ?? a].every(v => v.type.bits & T.NUMBER)) return otherwise;
    const [x, y] = [this.#number(a), b && this.#number(b)];
    const fast = !y
      ? this.result(x)
      : i.op === "binary"
        ? this.binary(i.x, x, y, T.make(T.DOUBLE))
        : this.made((OPERATORS[i.op] ?? eq)(this.double(x), this.double(y)), "B");
    return when(i.x === "+" || i.op === "leq" ? areNumbers : likely(areNumbers), fast, otherwise);
  }
  #looselyEqual(general: number, a: Value, b: Value) {
    return this.#outlined(`loosely_equal${general}`, "i", [boxed(a), boxed(b)], (x, y) => {
      const both = (kind: string) => and(this.isKind(this.#any(x), kind), this.isKind(this.#any(y), kind));
      return [
        when(or(below(x, 2), below(y, 2)), ret(convert(below(bitOr(x, y), 2), "B", "V"))),
        when(or(both("%object"), both("symbol"), below(bitOr(x, y), 4)), ret(convert(eq(x, y), "B", "V"))),
        ret(native("dyn_operate", general, x, y)),
      ];
    });
  }
  #users = new WeakMap<Instance, Map<Instr, Instr[]>>();
  /** The number of names that the code near by stores in a new object. */
  #roomFor(made: Instr, keys = new Set<Key | undefined>()) {
    const seen = new Set<Instr>();
    const pass = (f: Instance, n: number) =>
      f.blocks[0].instrs.forEach(i => i.op === "param" && i.x === n && follow(i, f));
    const follow = (v: Instr, f: Instance) => {
      if (seen.size > 12 || seen.size === seen.add(v).size) return;
      const users = this.#users.getOrInsertComputed(f, () => {
        const all = new Map<Instr, Instr[]>();
        for (const i of f.instrs())
          if (/^(set|phi|call)$/.test(i.op))
            for (const a of i.op === "phi" ? i.args : [i.args[+(i.op === "call")]])
              all.getOrInsert(base(a), []).push(i);
        return all;
      });
      for (const i of users.get(v) ?? [])
        if (i.op === "set") keys.add(keyOf(i.args[1]));
        else if (i.op === "phi") follow(i, f);
        else for (const callee of targets(i)) pass(callee, 1);
    };
    if (made.op === "new") for (const callee of targets(made)) pass(callee, 1);
    follow(made, this.instance);
    return Math.min(keys.size, MAX_EXPECTED);
  }
  /** As `dyn_create`, where that has settled on just as many slots for the heirs of this prototype. */
  #create(proto: Node, wanted: number) {
    const { snapshot } = this.inference;
    if (proto.op === "Const" && proto === this.#promisePrototype()) {
      const { length } = Object.keys(snapshot.prelude("NEW_PROMISE"));
      return this.#outlined("create_promise", "i", [proto], proto =>
        ret(this.#cell(TAG.object, 20 + 8 * length, this.image.shape([]), proto, add(NEW, 20), length << 1)),
      );
    }
    if (this.#isCompact || this.hasParts) return native("dyn_create", proto);
    const room = Math.max(wanted, 2);
    return this.#outlined(`create${room}`, "i", [proto], proto => [
      this.#tryCreate(proto, room),
      ret(native("dyn_create", proto)),
    ]);
  }
  #promisePrototype() {
    const { prototype } = this.inference.snapshot.prelude("Promise");
    return this.inference.objects.has(prototype) && int(this.image.address(prototype));
  }
  #tryCreate(proto: Node, room: number) {
    // Its `expected`, below a `credit` that is full. With `has_plain_tag`, it is left to the runtime.
    const expected = sub(load(word(load(word(proto, 4, "R")), 28, "u16")), 0xff00);
    const isSame = room > 2 ? eq(expected, room) : below(expected, 3);
    return when(
      likely(and(isReference(proto), eq(this.#tagOf(proto), TAG.object), isSame)),
      ret(this.#cell(TAG.object, 20 + 8 * room, this.image.shape([]), proto, add(NEW, 20), room << 1)),
    );
  }
  /** As `dyn_instance`. */
  #instanceFor(target: Node, wanted: number) {
    const room = Math.max(wanted, 2);
    return this.#outlined(`instance${room}`, "i", [target], target => {
      const key = int(this.image.address("prototype"));
      const isKnown = and(
        eq(this.#tagOf(target), TAG.function),
        findsMemo("reads", add(target, 4), key),
        eq(MEMO_KEY, key),
      );
      return [
        when(
          likely(isKnown),
          once(valueByMemo(add(target, 4)), proto => this.#tryCreate(proto, room)),
        ),
        ret(native("dyn_instance", target)),
      ];
    });
  }
  /** A native function whose usual case takes no call of the runtime. */
  #quickNative(i: Instr, args: Value[]): Node | undefined {
    const [a, b, c] = args;
    if (i.x === "dyn_like") return this.#like(a, b.type.only);
    if (i.x === "dyn_promise") return this.#promise(a, b.type.only, i.args[2].x);
    if (i.x in INLINE_NATIVES)
      return INLINE_NATIVES[i.x](
        ...args.map((v, n) => (DYNAMIC_NATIVES[i.x].params[n] === "i" ? as(v, "i64") : boxed(v))),
      );
    if (this.hasParts) return;
    const jobs = () => int(this.image.address(this.inference.snapshot.prelude("jobs")));
    if (i.x === "dyn_subscribe") return subscribe(jobs(), boxed(a), boxed(b));
    if (i.x === "dyn_then") return addHandlers(args.map(boxed), this.isKind(c, "function"));
    if (i.x === "dyn_settle" && i.args[1].op === "const" && !i.args[1].x) return fulfill(jobs(), boxed(a), boxed(c));
    if (i.x === "dyn_instance") return this.#instanceFor(boxed(a), this.#roomFor(i));
    if (i.x === "dyn_create" && a.type.cls.length) return this.#create(boxed(a), this.#roomFor(i));
    if (i.x !== "dyn_prototype" || this.#isCompact) return;
    const proto = load(word(boxed(a), 8, "R"));
    const hasOne = and(this.#hasBodyInFront(boxed(a)), ne(proto, 0));
    return choose(likely(hasOne), proto, native(i.x, boxed(a)));
  }
  #native(i: Instr, args: Value[]): Code {
    if (i.x === "dyn_is_like") return this.made(this.#isLike(args[0], args[1].type.only), "B");
    const { params } = DYNAMIC_NATIVES[i.x];
    const fits = (v: Value, letter: string) =>
      letter === "k"
        ? not(or(this.isKind(v, "%object"), this.isKind(v, "bigint")))
        : "vi".includes(letter)
          ? YES
          : this.isKind(v, { o: "%object", f: "function", a: "%array" }[letter]!);
    const code =
      this.#quickNative(i, args) ??
      native(
        i.x,
        ...args.map((v, n) => (params[n] === "i" ? as(v, "i64") : params[n] === "k" ? this.#key(i.args[n]) : boxed(v))),
      );
    return [
      args.map((v, n) => when(unlikely(not(fits(v, params[n]))), this.trap(`this operand of ${i.x}`))),
      this.#checked(code, this.plan.rep(i.type)),
    ];
  }
  #cell(tag: number, size: number, ...words: (Node | number)[]) {
    return seq(newCell(NEW, size), store(HEADER(NEW), tag), storeWords(NEW, 4, words, tag === TAG.array ? 3 : 0), NEW);
  }
  #shapeOf(model: object) {
    return this.image.shape(this.inference.snapshot.keysOf(model).map(key => [key, 0]));
  }
  /** A copy of one of the prelude's MODELS. */
  #like(prototype: Value, model: object) {
    const values = Object.values(model);
    return seq(
      this.#cell(
        TAG.object,
        28 + 8 * values.length,
        this.#shapeOf(model),
        boxed(prototype),
        add(NEW, 20),
        (values.length + 1) << 1,
      ),
      values.map((value, n) => store(word(NEW, 20 + 8 * n, "V"), boxed(this.literal(value)))),
      NEW,
    );
  }
  /** As `promise_with`. A waiter is behind the first slot, so there is none if the model has more. */
  #promise(prototype: Value, model: object, hasWaiter: boolean) {
    const { length } = Object.keys(model);
    const [header, size] = [headerOfPromise(hasWaiter), 20 + 8 * length + 4 * +hasWaiter];
    return seq(
      this.#cell(header, size, this.#shapeOf(model), boxed(prototype), add(NEW, 20), length << 1),
      Array.from({ length }, (_, n) => store(word(NEW, 20 + 8 * n, "V"), 0)),
      hasWaiter && store(word(NEW, size - 4), 0),
      NEW,
    );
  }
  #marked(i: Instr, o: Node, value: Value): Code {
    if (i.op === "has") return this.made(isPromise(o), "B");
    const key = keyOf(i.args[1])!;
    if (i.op === "set") return writeMarked(o, key, boxed(value), this.trap("this promise"));
    return readMarked(
      o,
      key,
      v => this.#found(v),
      n => this.madeNumber(n, "i64"),
      x => this.result(this.literal(x)),
    );
  }
  #isLike(object: Value, model: object) {
    const o = boxed(object);
    return likely(
      and(
        object.type.bits & ~T.STRING ? isReference(o) : YES,
        this.checking ? seq(this.#checkLength(o), YES) : YES,
        eq(low(load(word(o, 4))), this.#shapeOf(model)),
        this.#hasShape(o),
      ),
    );
  }
  /** Where such a copy has this slot, and whether the object is one. */
  #modelSlot(object: Value, key: Key): [Node, Place] | undefined {
    if (!isHidden(key)) return;
    const { snapshot } = this.inference;
    const name = snapshot.inRealm(key as string);
    const model = snapshot.prelude("MODELS").find((m: object) => name in m);
    if (!model) return;
    return [
      this.#isLike(object, model),
      word(load(word(boxed(object), 12, "slots")), 8 * Object.keys(model).indexOf(name), "V"),
    ];
  }
  #infoOf(closure: Instr) {
    return this.image.info(
      this.inference.codes.get(closure)!,
      this.#laidOut(closure.x.code.keys ?? closure.x.keys).length,
    );
  }
  /** As `dyn_function`. */
  #function(info: number, captures: number) {
    if (this.#isCompact || this.hasParts) return native("dyn_function", info);
    const [shape, proto] = [KIND.shape, KIND.proto].map(offset => load(word(info, OWN_KIND + offset)));
    return this.#cell(TAG.function, 24 + 8 * captures, shape, proto, info + OWN_SLOTS, 0, info);
  }
  #make(made: Node, ...fill: Code[]): Code {
    return [set(NEW, made), fill, this.made(NEW, "P")];
  }

  protected override operation(i: Instr): Code {
    const { image, inference } = this;
    const { realm } = inference.snapshot;
    const args = i.args.map(v => this.value(v));
    const [a, b, c] = args;
    switch (i.op) {
      case "nonnull":
      case "callable": {
        const next = i.block.instrs[i.block.instrs.indexOf(i) + 1];
        const isFused =
          !T.isNever(i.type) &&
          this.#checksItself(next) &&
          next.args[0] === i.args[0] &&
          (next.op === "call") === (i.op === "callable");
        if (!isFused && i.op === "callable" && isDynamic(a.type))
          return this.typeError(
            not(this.isKind(a, "function")),
            this.complaint(i),
            a,
            T.kindPart(a.type, "function", false),
          );
        if (!isFused) break;
        return void (this.#message = this.message(this.complaint(i)));
      }
      case "entry":
        return;
      case "argument": {
        const fixed = { [CALLEE]: ENTRY[0], [RECEIVER]: ENTRY[1], [TARGET]: ENTRY[4] }[i.x as number];
        return this.#found(
          fixed ?? choose(below(int(i.x), COUNT), load(place("V", ARGUMENTS, 8 * i.x, "arguments")), 0),
        );
      }
      case "any":
        return this.result(a);
      case "argumentCount":
        return this.made(COUNT, "i64");
      case "argumentList":
        return this.made(native("dyn_list", COUNT, ARGUMENTS), "P");
      case "setTarget":
        return store(this.global("target", "V"), boxed(a));
      case "target":
        // It would be a root until the next construction.
        return [this.#found(load(this.global("target", "V"))), store(this.global("target", "V"), 0)];
      case "isDynamic":
        return this.made(isDynamic(a.type) ? YES : NO, "B");
      case "state":
        return (
          isDynamic(a.type) &&
          this.made(
            bitAnd(
              choose(
                this.isKind(a, "%indexed"),
                listFlags(boxed(a)),
                choose(this.isKind(a, "%object"), load(word(load(word(boxed(a), 4, "R")), 0)), 0),
              ),
              127,
            ),
            "i64",
          )
        );
      case "isRegular": {
        const list = boxed(a);
        const refused = i.x.includes("changes") ? IRREGULAR | CLOSED | FIXED_LENGTH | BUILTIN : IRREGULAR;
        const inherits = /prototype|everything/.test(i.x)
          ? or(eq(load(word(list, 20)), image.address(realm.Array.prototype)), not(this.isKind(a, "%array")))
          : YES;
        const isRegular = and(eq(bitAnd(allFlags(list), refused), 0), inherits);
        return isDynamic(a.type) && this.made(likely(or(not(this.isKind(a, "%indexed")), isRegular)), "B");
      }
      case "at":
        if (i.arms.length <= 4 || !isDynamic(a.type)) break;
        // An element of a typed array is a number, so nobody owns it.
        return when(
          this.#isElement(a, b),
          this.#found(once(load(elementAt(boxed(a))), v => choose(eq(v, 4), int(0), v))),
          when(
            and(this.isKind(a, "%typed"), below(this.index(b), lengthOf(boxed(a)))),
            this.#found(native("typed_get", boxed(a), this.index(b))),
            this.mayFindDetached(i)
              ? when(this.isKind(a, "%typed"), this.detachedElement(), native("out_of_bounds"))
              : native("out_of_bounds"),
          ),
        );
    }
    if (!i.dynamic) return super.operation(i);
    if (/^(get|set|has)$/.test(i.op) && MARKED_SLOTS.has(keyOf(i.args[1])!)) return this.#marked(i, boxed(a), c);
    switch (i.op) {
      case "get":
        return this.#get(i, a, b);
      case "set":
        return this.#set(i, a, b, c);
      case "has":
        return this.#has(i, a, boxed(b));
      case "delete":
        return this.#checked(native("dyn_delete", boxed(a), boxed(b)));
      case "call":
      case "new":
        return this.#call(i, args.map(boxed));
      case "instanceof": {
        if (i.dynamic === "runs")
          return this.#checked(
            native(
              "dyn_instanceof_at",
              boxed(a),
              boxed(b),
              image.site("prototype", 0),
              image.site(Symbol.hasInstance, 0),
            ),
            "B",
          );
        const { cls } = inference.brandedPart(a.type, b.type.only);
        const prototype = image.address(b.type.only.prototype);
        const isDirect = cls.some(c => c.indexed) ? NO : eq(load(word(boxed(a), 8)), prototype);
        const isBranded = this.isKind(a, { bits: 0, has: c => cls.includes(c) });
        return this.made(and(isBranded, or(isDirect, native("dyn_inherits", boxed(a), prototype))), "B");
      }
      case "object": {
        const shape = image.shape(i.x.keys.map((key: Key) => [key, 0]));
        const room = Math.min(i.x.room ?? 0, 96) || args.length || 4;
        const keys = new Set<Key | undefined>();
        const { fn } = this.instance;
        if (
          !args.length &&
          !i.x.room &&
          (fn.prelude ? hasDirective(fn, "use expected lengths") : (this.#roomFor(i, keys), keys.has(undefined)))
        )
          return this.#make(native("dyn_empty_object", shape, image.address(realm.Object.prototype)));
        return this.#make(
          this.#isCompact
            ? native("dyn_object", shape, image.address(realm.Object.prototype), room)
            : this.#cell(
                TAG.object,
                20 + 8 * room,
                shape,
                image.address(realm.Object.prototype),
                add(NEW, 20),
                room << 1,
              ),
          args.map((v, n) => store(word(NEW, 20 + 8 * n, "V"), boxed(v))),
        );
      }
      case "array":
        if (!args.length && this.instance.fn.prelude && hasDirective(this.instance.fn, "use expected lengths"))
          return this.#make(native("dyn_expected_array"));
        return this.#make(
          this.#isCompact || args.length > 16
            ? native("dyn_array", args.length || 4)
            : this.#cell(
                TAG.array,
                32 + 8 * (args.length || 4),
                0,
                add(NEW, 32),
                (args.length || 4) << 2,
                image.shape([]),
                image.address(realm.Array.prototype),
                0,
                0,
              ),
          !!i.x && [
            increase(HEADER(NEW), TAG.arguments - TAG.array),
            [4, 8, 12].map(at => store(word(NEW, 12 + at), load(word(image.address(i.x), at)))),
          ],
          args.length > 0 && store(LENGTH(NEW), args.length),
          this.constantElements(load(DATA(NEW)), "V") ??
            once(load(DATA(NEW)), data => args.map((v, n) => store(place("V", data, 8 * n, "element"), boxed(v)))),
        );
      case "closure": {
        const keys = this.#laidOut(i.x.code.keys ?? i.x.keys);
        if (24 + 8 * keys.length > RUNTIME.MAX_SMALL)
          throw new TooWide(`unsupported: this many live variables in ${i.x.code.fn.name}`);
        const captured = (key: Key) => (i.x.keys.includes(key) ? boxed(args[i.x.keys.indexOf(key)]) : 0);
        const idle = keys.slice(0, MAX_IDLE).reduce((bits, key, n) => bits | (+isIdleKey(key) << n), 0);
        return this.#make(
          this.#function(this.#infoOf(i), keys.length),
          !!idle && [store(word(NEW, 4), image.shape([])), store(word(NEW, IDLE_SLOTS), idle)],
          keys.map((key, n) => store(place("V", NEW, 24 + 8 * n, "capture"), captured(key))),
        );
      }
      case "native":
        return this.#native(i, args);
    }
    return this.#operator(i, a, b);
  }
}
