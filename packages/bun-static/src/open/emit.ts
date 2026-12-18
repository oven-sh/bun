// The instructions that open/infer.ts has left to the runtime, with their fast paths.

import { argument, as, Emitter, ENTRIES, INDEX, nameOf, OPERATORS, type Value } from "../emit";
import { TRACKED } from "../frames";
import { STRING_TAG } from "../image";
import { keyOf, type Arm, type Class, type Field, type Instance } from "../infer";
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
  eq,
  goto,
  int,
  label,
  likely,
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
import { DENSE, captureKey, FRAME_KEYS, IDLE_SLOTS, isIdleKey, Lowering, MAX_IDLE } from "../lower";
import type { Ownership } from "../ownership";
import { written } from "../plan";
import {
  convert,
  DATA,
  EXTRA,
  HEADER,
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
  type Place,
} from "../primitives";
import type { Integers } from "../integers";
import { RUNTIME } from "../runtime";
import { isHidden, type Key } from "../snapshot";
import { isQuiet, type Block, type Instr } from "../ssa";
import { DEEP } from "../tails";
import * as T from "../types";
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
import { TooWide } from "../tools";
import { DYNAMIC_NATIVES } from "./natives";

const ENTRY = ["callee", "receiver", "count", "arguments", "target"].map(name => parameter(name));
const [COUNT, ARGUMENTS] = ENTRY.slice(2);
const FOUND = variable("dynamic result");
const HOT_BLOCKS = 16;
const NEW = variable("new");
const isInteger = (v: Value) => v.rep === "i64" || !!v.integer;
const integerIn = (code: Node): Value => ({ code, rep: "i64", type: T.int(-T.WIDE, T.WIDE) });
const boxed = (v: Value) => as(v, "V");
/** The runtime and generated code see these at different widths. */
const word = (base: Node | number, offset: number, rep = "R") => place(rep, base, offset);
/** The shape and the prototype are stored as one, or a cache's load of both would have to wait. */
const storeWords = (o: Node, offset: number, words: (Node | number)[], body: number): Code =>
  words.map((x, n) =>
    n === body
      ? store(word(o, offset + 4 * n, "i64"), bitOr(int(x), shl(int(words[n + 1]), 32)))
      : n !== body + 1 && store(word(o, offset + 4 * n), x),
  );
const elementAt = (array: Node) => place("V", add(load(DATA(array)), mul(INDEX, 8)), 0, "element");
const BYTES: T.Kind = { bits: 0, has: c => c.name === "Uint8Array" || c.name === "Buffer" };
const byteOf = (array: Node) => place("u8", add(load(DATA(array)), INDEX), 0);
const listFlags = (array: Node) => load(word(load(word(array, 16)), 0));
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
  #heat: ReturnType<typeof guessHeat>;
  /** The message of the check in front of the current instruction, which is left to its slow path. */
  #message = 0;

  constructor(ownership: Ownership) {
    super(ownership, new OpenImage(ownership.plan));
    this.inference = this.image.inference;
    this.#heat = guessHeat(this.inference);
    const { parts, source } = this.inference.snapshot;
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
    return { first: [...ENTRIES, ...own.map(nameOf)], last };
  }
  protected override function(f: Instance): Procedure {
    this.#exits.clear();
    this.#hot.clear();
    this.#mixesBits = !f.fn.prelude && f.instrs().filter(i => i.op === "binary" && T.BITWISE.has(i.x)).length >= 4;
    for (const head of this.#isCold(f) ? f.blocks : []) {
      const body = new Set(head.preds.filter(p => p.id >= head.id && p.taken.has(head)));
      for (const b of body) if (b !== head && body.size <= HOT_BLOCKS) for (const p of b.preds) body.add(p);
      if (body.size <= HOT_BLOCKS) for (const b of body) this.#hot.add(b);
    }
    const made = super.function(f);
    this.#isCompact = false;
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
    this.#isCompact = true;
    this.held = held.intersection(needed);
    let exit = this.#exit(super.unwind());
    this.held = held;
    for (const v of held) if (!needed.has(v)) exit = this.#exit([this.drop(v), exit]);
    this.#isCompact = outer;
    return exit;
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
    if (!isDynamic(v.type) || v.rep !== "V" || !this.#isCompact) return super.truthy(v);
    return this.#outlined("truthy", "w", [v.code], x => ret(this.truthy(this.#any(x))));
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
    return place("V", object.code, 24 + 8 * this.#laidOut(keys).indexOf(f.key), "capture");
  }
  #laidOut(keys: Key[]) {
    return isIdleKey(keys[FRAME_KEYS.length])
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
      set(NEW, native("dyn_create", this.image.address(prototype))),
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
  /** The length of an array or a string is where the shape of another object is. */
  #hits(o: Node, site: Node, body = 4) {
    return eq(load(word(o, body, "i64")), load(word(site, 0, "i64")));
  }
  #answer(o: Node, site: Node, body = 4) {
    return load(word(add(bitAnd(load(word(o, body + 8)), load(word(site, 8))), load(word(site, 12))), 0, "V"));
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
        when(isPresent(this.#any(o), this.#any(key)), ret(FOUND)),
        when(this.#isElement(this.#any(o), this.#any(key), BYTES), ret(convert(load(byteOf(o)), "i64", "V"))),
        this.#unlessNullish(o, message),
        ret(native(`dyn_${verb}`, o, key)),
      ]);
      const atIndex = () =>
        this.#outlined(`${verb}_index`, "i", [o, as(index, "i64"), this.#message], (o, n, message) => {
          const at = integerIn(n);
          return [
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
      if (!isInteger(index) || this.#isCompact)
        return this.#either(isPresent(object, index), () => this.#found(FOUND), slowly);
      const isCopied = i.block.instrs.some(to => to.op === "set" && to.args[2] === i && this.#copiesBytes(to));
      const isByte = this.isGuessedNumber || isCopied ? this.#isElement(object, index, BYTES) : NO;
      return when(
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
    }
    const hasLength = (v: Value) =>
      likely(
        or(and(this.isKind(v, "%indexed"), eq(bitAnd(listFlags(boxed(v)), IRREGULAR), 0)), this.isKind(v, "string")),
      );
    if (key === "length" && i.dynamic === "pure")
      return this.made(choose(hasLength(object), lengthOf(o), native("dyn_length", o)), "i64");
    const site = int(this.image.site(key, this.#message));
    const slowly = this.#outlined(`${verb}_${key === "length" ? key : "named"}`, "i", [o, site], (o, site) => [
      key === "length" && when(hasLength(this.#any(o)), ret(convert(lengthOf(o), "i64", "V"))),
      when(likely(isReference(o)), [
        when(this.#hits(o, site), ret(this.#answer(o, site))),
        when(and(this.isKind(this.#any(o), "%indexed"), this.#hits(o, site, 16)), ret(this.#answer(o, site, 16))),
      ]),
      this.#unlessNullish(o, load(word(site, 24, "i64"))),
      ret(native(`dyn_${verb}_at`, o, site)),
    ]);
    if (key === "length") {
      // The prelude checks bounds with it.
      const isStored = or(hasLength(object), this.instance.fn.prelude ? this.isKind(object, "%typed") : NO);
      return this.#either(isStored, () => this.madeNumber(lengthOf(o), "i64"), slowly);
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
        and(this.isKind(object, "string"), this.#hits(holder, site)),
        () => this.#found(this.#answer(holder, site)),
        slowly,
      );
    }
    const body = isMemberOf(snapshot.realm.Array) ? 16 : 4;
    const isCandidate =
      body === 16 ? this.isKind(object, "%indexed") : object.type.bits & ~T.STRING ? isReference(o) : YES;
    return this.#either(
      likely(and(isCandidate, this.#hits(o, site, body))),
      () => this.#found(this.#answer(o, site, body)),
      slowly,
    );
  }
  #has(i: Instr, o: Node, index: Node): Code {
    const [key, isOwn] = [keyOf(i.args[1]), +(i.x === "own")];
    if (!isName(key) || key === "length") return this.#checked(native("dyn_has", o, index, isOwn), "B");
    const site = int(this.image.site(key, 0));
    const isFound = isOwn ? ne(load(word(site, 8)), 0) : ne(load(word(site, 12)), this.image.undefined);
    const known = this.#modelSlot(this.#any(o), key);
    return when(
      this.#isCompact ? NO : (known?.[0] ?? likely(and(isReference(o), this.#hits(o, site)))),
      this.made(known ? YES : isFound, "B"),
      this.#checked(native("dyn_has_at", o, site, isOwn), "B"),
    );
  }
  /** Runs the code for the element at INDEX of a typed array of the more common kinds. */
  #byView(o: Node, body: (element: Place) => Code): Code {
    return ["Int32Array", "Uint32Array", "Uint8Array", "Buffer", "Float64Array", "Uint16Array", "Float32Array"].map(
      name => {
        const c = this.inference.typedClass(name);
        const rep = this.plan.elementRep(c);
        return when(
          eq(this.tagAt(o), this.plan.tags.get(c)!),
          body(place(rep, add(load(DATA(o)), mul(INDEX, this.plan.sizeOf(rep))), 0)),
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
          body(place(rep, add(load(DATA(boxed(array))), mul(INDEX, 4)), 0)),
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
        this.#unlessNullish(o, message, v),
        native(`dyn_${verb}`, o, boxed(integerIn(n)), v, ...(verb === "set" ? [0] : [])),
      ],
    );
    const o = boxed(object);
    return when(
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
  }
  #set(i: Instr, object: Value, index: Value, value: Value): Code {
    const key = keyOf(i.args[1]);
    const verb = i.x ? "define" : isQuiet(i) ? "offer" : "set";
    if (isInteger(index) && !this.#isCompact && !i.x) return this.#setAt(verb, object, index, value);
    if (!isName(key))
      return this.#checked(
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
            this.#unlessNullish(o, message, v),
            isQuiet(i) ? native("dyn_offer", o, key, v) : native("dyn_set", o, key, v, +!!i.x),
          ],
        ),
      );
    const [isKnown = NO, at] = this.#modelSlot(object, key) ?? [];
    return this.#either(
      isKnown,
      () => this.put(at!, value),
      this.#outlined(
        `${verb}_named`,
        "v",
        [boxed(object), this.image.site(key, this.#message), boxed(value)],
        (o, site, v) => {
          // As `store_as`.
          const [next, offset] = [load(word(site, 8)), load(word(site, 12))];
          const at = word(add(load(word(o, 12)), offset), 0, "V");
          return [
            when(likely(and(isReference(o), this.#hits(o, site), below(offset, mul(shr(load(word(o, 16)), 1), 8)))), [
              when(eq(next, 0), store(at, v), [
                store(at, v),
                store(word(o, 4, "i64"), bitOr(next, shl(load(word(site, 4)), 32))),
              ]),
              ret(),
            ]),
            this.#unlessNullish(o, load(word(site, 24, "i64")), v),
            native(`dyn_${verb}_at`, o, site, v),
          ];
        },
      ),
    );
  }
  #enter(callee: Node, receiver: Node, args: Node[], target?: Node): Node {
    const list = args.length ? slot("arguments", 8 * Math.max(args.length, 4)) : int(0);
    const field = (base: Node, offset: number) => load(place("R", base, offset, "constant"));
    const info = field(callee, 20);
    const entry = this.hasParts ? field(field(info, INFO.kind), KIND.entry) : field(info, OWN_KIND + KIND.entry);
    return seq(
      args.map((v, n) => store(place("V", list, 8 * n, "arguments"), v)),
      target
        ? native("dyn_construct", callee, args.length, list, target)
        : node("CCall", "i", [entry, callee, receiver, int(args.length), list, int(0)], "writes"),
    );
  }
  #call(i: Instr, [callee, receiver, ...args]: Node[]): Code {
    const target = i.op === "call" ? undefined : i.x.hasTarget ? receiver : callee;
    if (i.x.spread) return this.#checked(native("dyn_apply", callee, receiver, args[0], target ?? 0));
    if (!this.#checksItself(i)) return this.#checked(this.#enter(callee, receiver, args, target));
    return this.#checked(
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
  }
  /** Whether it does the `nonnull` or `callable` in front of it. */
  #checksItself(i: Instr) {
    return (
      i.dynamic === "runs" && (i.op === "get" || i.op === "set" || (i.op === "call" && this.#isCompact && !i.x.spread))
    );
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
    const slowly = this.#checked(native(i.x === "+" ? "dyn_add" : "dyn_operate", general, boxed(a), b ? boxed(b) : 0));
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
  #native(i: Instr, args: Value[]): Code {
    if (i.x === "dyn_is_like") return this.made(this.#modelSlot(args[0], Object.keys(args[1].type.only)[0])![0], "B");
    const { params } = DYNAMIC_NATIVES[i.x];
    const fits = (v: Value, letter: string) =>
      letter === "k"
        ? not(or(this.isKind(v, "%object"), this.isKind(v, "bigint")))
        : "vi".includes(letter)
          ? YES
          : this.isKind(v, { o: "%object", f: "function", a: "%array" }[letter]!);
    const code =
      i.x === "dyn_like"
        ? this.#like(args[0], args[1].type.only)
        : native(
            i.x,
            ...args.map((v, n) =>
              params[n] === "i" ? as(v, "i64") : params[n] === "k" ? this.#key(i.args[n]) : boxed(v),
            ),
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
    return this.image.shape(Object.keys(model).map(key => [key, 0]));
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
  /** Where such a copy has this slot, and whether the object is one. */
  #modelSlot(object: Value, key: Key): [Node, Place] | undefined {
    const model = isHidden(key) && this.inference.snapshot.prelude("MODELS").find((m: object) => key in m);
    if (!model) return;
    const o = boxed(object);
    return [
      likely(and(object.type.bits & ~T.STRING ? isReference(o) : YES, eq(low(load(word(o, 4))), this.#shapeOf(model)))),
      word(load(word(o, 12)), 8 * Object.keys(model).indexOf(key as string), "V"),
    ];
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
        if (!isFused) break;
        return void (this.#message = this.message(this.complaint(i)));
      }
      case "entry":
        return;
      case "argument": {
        const fixed = { [CALLEE]: ENTRY[0], [RECEIVER]: ENTRY[1], [TARGET]: ENTRY[4] }[i.x as number];
        return this.#found(fixed ?? choose(below(int(i.x), COUNT), load(word(ARGUMENTS, 8 * i.x, "V")), 0));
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
        return this.#found(load(this.global("target", "V")));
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
                choose(this.isKind(a, "%object"), load(word(load(word(boxed(a), 4)), 0)), 0),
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
            native("out_of_bounds"),
          ),
        );
    }
    if (!i.dynamic) return super.operation(i);
    switch (i.op) {
      case "get":
        return this.#get(i, a, b);
      case "set":
        return this.#set(i, a, b, c);
      case "has":
        return this.#has(i, boxed(a), boxed(b));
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
        const isDirect = cls[0]?.indexed ? NO : eq(load(word(boxed(a), 8)), prototype);
        const isBranded = this.isKind(a, { bits: 0, has: c => cls.includes(c) });
        return this.made(and(isBranded, or(isDirect, native("dyn_inherits", boxed(a), prototype))), "B");
      }
      case "object": {
        const shape = image.shape(i.x.keys.map((key: Key) => [key, 0]));
        const room = Math.min(i.x.room ?? 0, 96) || args.length || 4;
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
            store(HEADER(NEW), TAG.arguments),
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
          this.#function(image.info(inference.codes.get(i)!, keys.length), keys.length),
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
