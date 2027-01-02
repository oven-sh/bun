// Finds the objects of a part of which every use is in sight. This is inference by unification: whatever may meet in one register,
// variable, field or element has one type. A type is closed unless something from unknown code gets into it, or it gets out.
//
// An instruction that "#see" does not know opens all that it touches.

import type { Reg } from "../../lower";
import { children, HIDDEN, isFunction, PRIVATE, type Node } from "../../scope";
import type { RegInstr } from "../../ssa";
import { OFFENDER, QUOTES_IN } from "../../wording";
import { declaredKeys } from "../annotations";
import { CAPTURES, HOLE, idOf, Link, VARIABLES, type Part, type PartLowering } from "../lower";
import { unsealed } from "../sealed";
import { Code, nameOf } from "./code";

/** What a slot may have besides numbers and booleans. Unlike types, these only go the way that values go. */
export const [NOTHING, REFERENCE] = [1, 2];
export const MAX_FIELDS = 64;
const MAX_TUPLE = 8;
/** In front of a key: the field that tells whether a record has that. */
export const HAS = HIDDEN + "has ";
/** In front of a key, as a member: something sets it after the record is made. */
export const IS_SET = "=";

/** Anything that holds a value. */
export class Slot {
  bits = 0;
  next?: Slot[] = undefined;
  /** What relies on its having no REFERENCE. */
  indexes?: Use[] = undefined;
  #up: Slot = this;
  // Of a root:
  isOpen = false;
  /** Some field, element or captured variable has this type. */
  isStored = false;
  own?: Type = undefined;
  uses?: Use[] = undefined;

  get root(): Slot {
    let slot: Slot = this;
    while (slot.#up !== slot) slot = slot.#up = slot.#up.#up;
    return slot;
  }
  joins(root: Slot) {
    this.#up = root;
  }
  /** If it is closed. */
  get type() {
    const { isOpen, own } = this.root;
    return isOpen ? undefined : own;
  }
}
const storedSlot = () => Object.assign(new Slot(), { isStored: true });
/** A tuple is an array literal with a type for each position, until a use makes an "array" of it. */
type Sort = "record" | "tuple" | "array" | "map" | "steps" | "cell" | "function" | "prototype" | "method" | "owned";
const isList = ({ sort }: Type) => sort === "tuple" || sort === "array";
export class Type {
  /** A property is behind a dot. The others are roles, the offsets of a cell and the positions of arguments. */
  members = new Map<string | number, Slot>();
  /** What has opened it. */
  cause?: RegInstr | string | null = undefined;
  constructor(
    public sort: Sort,
    /** The function, the constructor, the name of the built-in or the length of the tuple. */
    public of?: Body | string | number,
  ) {}
}
/** An instruction whose meaning depends on the type of one operand. */
interface Use {
  at: RegInstr;
  subject: Slot;
  inputs: Slot[];
  output?: Slot;
  /** It does not look inside. */
  isShallow: boolean;
  /** Returns whether it knows what happens. */
  apply(type: Type, use: Use): unknown;
}
export class Body extends Code {
  slots: Slot[];
  /** The "const" or "word" that a register always has. */
  constants: (RegInstr | undefined)[];
  itself = new Slot();
  signature = new Type("function", this);
  captures: Slot[] = [];
  /** Each "param" and "argument". */
  parameters: RegInstr[] = [];
  /** A built-in calls it. */
  isCallback = false;
  /** Of a class: its methods, getters and setters, each behind that number, and the instructions that define those. */
  methods?: Map<string, Body>;
  definition?: [Body, RegInstr][];
  constructor(lowering: PartLowering) {
    super(lowering);
    this.slots = new Array(lowering.nextReg).fill(undefined);
    this.constants = new Array(lowering.nextReg).fill(undefined);
  }
  typeOf(r: Reg) {
    return this.slots[r]?.type;
  }
  linkIn(r: Reg) {
    const x = this.constants[r]?.x;
    return x instanceof Link ? x.name : undefined;
  }
  keyIn(r: Reg) {
    const x = this.constants[r]?.x;
    return typeof x === "string" ? x : undefined;
  }
  /** The position that a "taken" or an "element" reads. */
  positionIn({ op, args, x }: RegInstr): number {
    return op === "element" ? x : this.constants[args[1]]!.x;
  }
}
export const [METHOD, GETTER, SETTER] = [0, 1, 2];
/** Where a record is made. */
export interface Site {
  body: Body;
  at: RegInstr;
  slot: Slot;
  /** Of a literal. */
  keys: string[];
}

/**
 * The only built-ins that may get a record. A mistake here is a memory error, so only add what is measured to pay.
 * A "callback" is called with each element, and a "reducer" with something unknown before that.
 * "mapped" is a new array of what those return, which is opened otherwise.
 */
const BUILTINS = new Map<string, [takes: Role[] | "elements", gives: Result]>([
  ["array push", ["elements", "number"]],
  ["array pop", [[], "element"]],
  ["array find", [["callback"], "element"]],
  ["array some", [["callback"], "unknown"]],
  ["array filter", [["callback"], "container"]],
  ["array map", [["callback"], "mapped"]],
  ["array flatMap", [["callback"], "unknown"]],
  ["array reduce", [["reducer", "unknown"], "unknown"]],
  ["map get", [["unknown"], "element"]],
  ["map set", [["unknown", "element"], "container"]],
  ["map has", [["unknown"], "unknown"]],
  ["map delete", [["unknown"], "unknown"]],
]);
type Role = "element" | "callback" | "reducer" | "unknown";
type Result = "element" | "container" | "mapped" | "number" | "unknown";

export const testsKind = ({ op, x }: RegInstr) =>
  op === "is" && /^(%?object|%array|string|number|boolean|function|symbol|bigint)$/.test(x);
export const isPrivate = (key?: string) => !!key && key.startsWith(PRIVATE);
const isField = (key: unknown): key is string =>
  typeof key === "string" &&
  !(key in Object.prototype) &&
  !/^\d/.test(key) &&
  (isPrivate(key) || !key.startsWith(HIDDEN));
const NO_OBJECT = `${OFFENDER} is not an Object.${QUOTES_IN}`;
const returnsValue = (n: Node): boolean =>
  n.type === "ReturnStatement" ? !!n.argument : !isFunction(n) && children(n).some(returnsValue);

let [setCounts, useMarks] = [new Uint8Array(0), new Uint8Array(0)];

export class Types {
  bodies = new Map<number, Body>();
  sites: Site[] = [];
  tuples: Site[] = [];
  /** The variables that no other part can name, and the private fields. */
  named = new Map<string, Slot>();
  #unknown = Object.assign(new Slot(), { isOpen: true, bits: NOTHING | REFERENCE });
  #number = Object.assign(new Slot(), { isOpen: true });
  #work: [() => unknown, RegInstr | null][] = [];
  #at: RegInstr | null = null;
  /** If not, no array or map is closed. Object.prototype, which is all that a record inherits from, is never unsealed. */
  #arePrototypesSealed = unsealed.every(code => code === "Date.now");

  constructor(
    public part: Part,
    lowerings: PartLowering[],
  ) {
    for (const lowering of lowerings) {
      const body = this.bodies.getOrInsert(idOf(lowering.fn), new Body(lowering));
      Object.assign(body.itself, { own: body.signature, bits: REFERENCE });
      if (part.exposed.has(lowering.fn)) this.open(body.itself);
    }
    for (const body of this.bodies.values()) this.#scan(body);
    this.#settle();
  }
  /** Makes ordinary objects of these after all. */
  refuse({ slot, at }: Site, reason: string) {
    this.#at = at;
    this.open(slot);
    slot.root.own!.cause = reason;
    this.#settle();
  }
  functionIn(body: Body, r: Reg) {
    const link = body.linkIn(r);
    return link?.[0] === "f" ? this.bodies.get(+link.slice(1)) : undefined;
  }

  // The solver

  #later(job: () => unknown) {
    this.#work.push([job, this.#at]);
  }
  #settle() {
    for (let job; (job = this.#work.pop());) ((this.#at = job[1]), job[0]());
  }
  open(slot: Slot) {
    const { root } = slot;
    if (root.isOpen) return;
    root.isOpen = true;
    const { own, uses } = root;
    if (own) own.cause = this.#at;
    if (!own && !uses) return;
    this.#later(() => {
      own?.members.forEach((member, key) => (key as string)[0] === "#" || this.#lose(member));
      for (const use of uses ?? []) this.#giveUp(use);
    });
  }
  /** Unknown code reads and writes it. */
  #lose(slot: Slot) {
    this.#flow(this.#unknown, slot);
  }
  #giveUp({ at, inputs, output }: Use) {
    this.#at = at;
    for (const input of inputs) this.open(input);
    if (output) this.#lose(output);
  }
  #mark(slot: Slot, bits: number) {
    if (slot.bits === (slot.bits |= bits) || !(slot.next || slot.indexes)) return;
    this.#later(() => {
      for (const to of slot.next ?? []) this.#mark(to, bits);
      for (const use of (bits & REFERENCE && slot.indexes) || []) ((this.#at = use.at), this.open(use.subject));
    });
  }
  #follow(from: Slot, to: Slot) {
    if (from !== this.#unknown && from !== this.#number && to !== this.#unknown) (from.next ??= []).push(to);
    this.#mark(to, from.bits);
  }
  #flow(from: Slot, to: Slot) {
    this.#follow(from, to);
    let a = from.root;
    let b = to.root;
    if (a === b) return true;
    if (a.isOpen || b.isOpen) return (this.open(a), this.open(b), true);
    if (a.own && b.own && (a.own.sort !== b.own.sort || a.own.of !== b.own.of)) {
      if (!isList(a.own) || !isList(b.own)) return (this.open(a), this.open(b), true);
      (this.#widen(a), this.#widen(b));
    }
    if ((a.own?.members.size ?? -1) < (b.own?.members.size ?? -1)) [a, b] = [b, a];
    b.joins(a);
    a.isStored ||= b.isStored;
    b.own?.members.forEach((member, key) => {
      const other = a.own!.members.getOrInsert(key, member);
      if (other !== member) this.#later(() => (this.#flow(member, other), this.#follow(other, member)));
    });
    if (a.own && !b.own) for (const use of b.uses ?? []) this.#apply(use);
    if ((a.uses?.length ?? 0) < (b.uses?.length ?? 0)) [a.uses, b.uses] = [b.uses, a.uses];
    for (const use of b.uses ?? []) a.uses!.push(use);
    return true;
  }
  #use(subject: Slot, inputs: Slot[], output: Slot | undefined, apply: Use["apply"], isShallow = false) {
    const [{ root }, use] = [subject, { at: this.#at!, subject, inputs, output, isShallow, apply }];
    if (root.isOpen) return (this.#giveUp(use), true);
    (root.uses ??= []).push(use);
    return (root.own && this.#apply(use), true);
  }
  #apply(use: Use) {
    const { subject, at } = use;
    this.#work.push([
      () => subject.type && (use.apply(subject.type, use) || this.#widen(subject) || this.open(subject)),
      at,
    ]);
  }
  /** Makes an array of a tuple. All its uses then have another look. */
  #widen({ root, type }: Slot) {
    if (type?.sort !== "tuple") return false;
    for (let n = 0; n < (type.of as number); n++) {
      const member = type.members.get("." + n)!;
      (type.members.delete("." + n), this.#later(() => this.#flow(member, this.#element(root))));
    }
    [type.sort, type.of] = ["array", undefined];
    for (const use of root.uses ?? []) this.#apply(use);
    return true;
  }
  /** Takes the slot, since types may merge at any time. */
  member(holder: Slot, key: string | number) {
    const { own, isOpen } = holder.root;
    if (isOpen) return this.#unknown;
    return own!.members.getOrInsertComputed(key, () =>
      /^(record|map|array|tuple|cell)$/.test(own!.sort) ? storedSlot() : new Slot(),
    );
  }
  #new(sort: Sort, of?: Type["of"]) {
    const made = new Slot();
    ((made.own = new Type(sort, of)), (made.bits = REFERENCE));
    return made;
  }
  /** Its second member keeps it from becoming rows. */
  #mapped(element: Slot) {
    const list = this.#new("array");
    return (this.member(list, "made by a built-in"), this.#flow(element, this.#element(list)), list);
  }
  #tuple(values: Slot[]) {
    const tuple = this.#new("tuple", values.length);
    return (values.forEach((value, n) => this.#flow(value, this.member(tuple, "." + n))), tuple);
  }
  #nothing() {
    const slot = new Slot();
    return ((slot.bits = NOTHING), slot);
  }
  /** Any container may have a gap. */
  #element(container: Slot) {
    const element = this.member(container, "element");
    return (this.#mark(element, NOTHING), element);
  }
  #private(key: string) {
    // A struct may be declared in other parts too, and the runtime checks what gets into it.
    if (this.part.showsPrivate || declaredKeys.has(key)) return this.#unknown;
    return this.named.getOrInsertComputed(key, storedSlot);
  }
  #variable(link: string) {
    return this.part.hidden.has(link) ? this.named.getOrInsertComputed(link, this.#nothing) : this.#unknown;
  }

  // What instructions mean

  #scan(body: Body) {
    const { blocks, constants, slots, lowering } = body;
    if (setCounts.length < slots.length) [setCounts, useMarks] = [0, 1].map(() => new Uint8Array(2 * slots.length));
    const [sets, isUsed] = [setCounts.fill(0, 0, slots.length), useMarks.fill(0, 0, slots.length)];
    for (const b of blocks)
      for (const i of b.instrs) {
        const { op, dst, args } = i;
        sets[dst] = sets[dst] ? 2 : 1;
        constants[dst] = sets[dst] === 1 && (op === "const" || op === "word") ? i : undefined;
        for (let n = 0; n < args.length; n++) isUsed[args[n]] = 1;
        if (op === "param" || op === "argument") body.parameters.push(i);
      }
    const unknown = (slots[lowering.frame] = slots[lowering.sentMode] = slots[lowering.sentValue] = this.#unknown);
    for (const b of blocks)
      for (const i of b.instrs) {
        const { op, dst, args } = (this.#at = i);
        if (op === "jmp" || op === "callable" || constants[dst] || ((op === "mov" || op === "param") && !isUsed[dst]))
          continue;
        let given: Slot | boolean | undefined;
        if (op === "mov")
          given = lowering.falsyMoves?.has(i) ? this.#falsy(this.#slot(body, args[0])) : this.#slot(body, args[0]);
        // Most instructions are about something unknown.
        else if (
          !args.length ||
          slots[args[0]] !== unknown ||
          (op === "get" ? isPrivate(body.keyIn(args[1])) : op !== "call" && op !== "br")
        )
          given = this.#see(body, i);
        if (!given) for (let n = 0; n < args.length; n++) this.open(this.#slot(body, args[n]));
        const result = typeof given === "object" ? given : unknown;
        if (sets[dst] === 1 && !slots[dst]) slots[dst] = result;
        else this.#flow(result, this.#slot(body, dst));
      }
  }
  #slot(body: Body, r: Reg): Slot {
    const constant = body.constants[r];
    return (body.slots[r] ??= constant ? this.#constant(constant.x) : new Slot());
  }
  #constant(x: unknown) {
    if (x == null || x === HOLE) return this.#nothing();
    if (typeof x === "number" || typeof x === "boolean") return this.#number;
    // Whoever gets a private name or the address of a variable can do anything with it.
    if (typeof x === "string" && isPrivate(x)) this.#lose(this.#private(x));
    if (!(x instanceof Link)) return this.#unknown;
    if (x.name[0] !== "p" && x.name[0] !== "f") this.#lose(this.#variable(x.name));
    return (x.name[0] === "f" && this.bodies.get(+x.name.slice(1))?.itself) || this.#unknown;
  }
  #falsy(value: Slot) {
    if (value.root.isOpen) return this.#unknown;
    const result = this.#nothing();
    return (this.#use(value, [], result, () => true, true), result);
  }
  /** Returns the result, true if that is unknown, or nothing if the whole instruction is. */
  #see(body: Body, i: RegInstr): Slot | boolean | undefined {
    const [{ args, x }, { lowering, itself }] = [i, body];
    const arg = (n: number) => this.#slot(body, args[n]);
    const rest = (from: number) => args.slice(from).map(r => this.#slot(body, r));
    const depends = (inputs: Slot[], apply: (type: Type, out: Slot, use: Use) => unknown) => {
      if (arg(0).root.isOpen) return undefined;
      const out = new Slot();
      return (this.#use(arg(0), inputs, out, (type, use) => apply(type, out, use)), out);
    };
    switch (nameOf(i)) {
      case "const":
        return this.#constant(x);
      case "param":
        return x ? this.member(itself, "this") : itself;
      case "argument":
        return this.member(itself, x);
      case "rest":
      case "many":
        return void this.open(itself);
      case "target":
        return !!lowering.fn.classNode && itself;
      case "ret":
        if (lowering.fn.node.isLazy) return this.#flow(arg(0), this.#variable("G" + idOf(lowering.fn)));
        if (lowering.fn.classNode) return this.#use(itself, [arg(0)], undefined, () => true);
        if (lowering.fn.node.async || lowering.fn.node.generator) return void this.#lose(this.member(itself, "result"));
        return this.#flow(arg(0), this.member(itself, "result"));
      case "is":
        if (x !== "undefined" && x !== "%nullish" && !body.constants[args[0]] && !testsKind(i)) this.open(arg(0));
      case "br":
      case "not":
      case "nonnull":
        return (arg(0), this.#number);
      case "seq":
        if (!args.some(r => body.constants[r] && (body.constants[r].x == null || body.constants[r].x === HOLE)))
          this.#flow(arg(0), this.#meeting(arg(1)));
        return (rest(0), this.#number);
      case "binary":
      case "tonumber": {
        const sum = x === "+" ? Object.assign(new Slot(), { isOpen: true }) : undefined;
        for (const operand of rest(0)) (this.open(operand), sum && this.#follow(operand, sum));
        return sum ?? this.#number;
      }
      case "has": {
        const key = body.keyIn(args[1]);
        if (!isField(key) || isPrivate(key)) return;
        const flag = () => this.#flow(this.#number, this.member(arg(0), "." + HAS + key));
        return this.#use(arg(0), [], undefined, ({ sort, of }) => sort === "record" && !of && flag()) && this.#number;
      }
      // These only tell the build who uses what.
      case "use_function":
        return true;
      case "at_run_time":
        return this.#nothing();

      case "lazy":
        return !!body.linkIn(args[0]) && this.#variable(body.linkIn(args[0])!);
      case "load":
      case "store":
      case "poke":
      case "declare": {
        const [link, reads] = [body.linkIn(args[0]), i.op === "load"];
        if (link) return reads ? this.#variable(link) : this.#flow(arg(1), this.#variable(link));
        if (args[0] === lowering.self) return reads && (body.captures[(x - CAPTURES) / 8] ??= storedSlot());
        return depends(
          rest(1),
          ({ sort }, out) => sort === "cell" && this.#access(this.member(arg(0), x), reads ? out : arg(1), reads),
        );
      }
      case "cell": {
        const cell = this.#new("cell");
        return (this.#flow(arg(0), this.member(cell, VARIABLES)), cell);
      }
      case "record": {
        const cell = this.#new("cell");
        for (let n = 0; n < body.constants[args[0]]!.x; n++) this.member(cell, VARIABLES + 8 * n).bits = NOTHING;
        return cell;
      }
      case "closure": {
        const { captures, itself } = this.bodies.get(x)!;
        return (rest(0).forEach((value, n) => this.#flow(value, (captures[n] ??= storedSlot()))), itself);
      }

      case "object": {
        if (x.tag || x.keys.length > MAX_FIELDS || !x.keys.every(isField) || x.keys.some(isPrivate)) return;
        const slot = this.#new("record");
        rest(0).forEach((value, n) => this.#flow(value, this.member(slot, "." + x.keys[n])));
        return (this.sites.push({ body, at: i, slot, keys: x.keys }), slot);
      }
      case "instance": {
        if (!lowering.fn.classNode) return;
        const slot = this.#new("record", body);
        this.#flow(arg(0), this.member(slot, "class"));
        this.#flow(slot, this.member(itself, "instance"));
        this.#use(itself, [], undefined, () => body.methods);
        return (this.sites.push({ body, at: i, slot, keys: [] }), slot);
      }
      case "create":
        return body.linkIn(args[0]) === "pObject.prototype" && this.#new("prototype");
      case "member":
        return this.#defineMember(body, i);
      case "clone": {
        const slot = this.#new("record");
        this.#flow(slot, this.#meeting(arg(0)));
        return (this.sites.push({ body, at: i, slot, keys: [] }), slot);
      }
      case "fields":
        return (rest(1).forEach((value, n) => this.#property(arg(0), x.keys[n], value, "define")), true);
      case "get":
      case "set": {
        const [key, reads] = [body.keyIn(args[1]), i.op === "get"];
        if (!isPrivate(key) && arg(0).root.isOpen) return;
        const value = reads ? new Slot() : arg(2);
        if (key !== undefined) this.#property(arg(0), key, value, x ? "define" : i.op);
        else this.#index(arg(0), arg(1), body.constants[args[1]]?.x, value, reads);
        return !reads || value;
      }

      // See declared.ts.
      case "borrow":
        return (this.open(arg(0)), this.#new("owned", x.prefix));
      case "cast":
        return this.#use(arg(0), [], undefined, ({ sort }) => sort === "owned") && arg(0);

      case "array": {
        if (x instanceof Link || !this.#arePrototypesSealed) return;
        if (!x && args.length > 1 && args.length <= MAX_TUPLE && !args.some(r => body.constants[r]?.x === HOLE)) {
          const slot = this.#tuple(rest(0));
          return (this.tuples.push({ body, at: i, slot, keys: Object.keys(args) }), slot);
        }
        const list = this.#new("array");
        return (rest(0).forEach(value => this.#flow(value, this.#element(list))), list);
      }
      case "push":
        return depends([arg(1)], ({ sort }) => sort === "array" && this.#flow(arg(1), this.#element(arg(0))));
      case "append":
        return depends([arg(1)], ({ sort }) => sort === "array" && this.#each(arg(1), this.#element(arg(0))));
      case "iterate":
        return depends([], (_, out) => {
          const steps = this.#new("steps");
          return this.#each(arg(0), this.#element(steps)) && this.#flow(steps, out);
        });
      case "next":
        return depends([], ({ sort }, out) => sort === "steps" && this.#flow(this.#element(arg(0)), out));
      case "take":
        return depends([], (type, out) => isList(type) && this.#flow(arg(0), out));
      case "taken":
      case "element":
        return depends([], ({ sort, members }, out) => {
          const n = body.positionIn(i);
          if (sort === "tuple") return members.has("." + n) && this.#flow(members.get("." + n)!, out);
          return sort === "array" && this.#flow(this.#element(arg(0)), out);
        });
      case "abandon":
        this.open(arg(1));
      case "close":
      case "listed":
        return !!depends([], () => true);

      case "new": {
        if (x.spread || x.hasTarget) return;
        if (body.linkIn(args[0]) === "pMap") return args.length === 2 && this.#arePrototypesSealed && this.#new("map");
        const inputs = rest(2);
        return depends(
          inputs,
          ({ sort, of }, out) =>
            sort === "function" &&
            (of as Body).methods &&
            this.#pass(of as Body, inputs) &&
            this.#flow(this.member(arg(0), "instance"), out),
        );
      }
      case "call": {
        const link = body.linkIn(args[0]);
        if (link === "plinkClass") return this.#defineClass(body, i);
        if (link === "ptakeNothing") return this.#use(arg(2), [], undefined, () => true);
        // That of "in", which no object gets to.
        if (link === "pthrowAbout" && body.keyIn(args[2]) === NO_OBJECT) return true;
        if (link === "phasPrivateField" && body.keyIn(args[3])) return (this.open(arg(2)), this.#number);
        if (x.spread || x.isCounted || x.hasTarget || arg(0).root.isOpen) return;
        const out = new Slot();
        return (this.#call(arg(0), rest(1), out, false), out);
      }
    }
  }
  #meeting(value: Slot) {
    const both = new Slot();
    return (this.#flow(value, both), both);
  }
  #access(place: Slot, value: Slot, reads: boolean) {
    return reads ? this.#flow(place, value) : this.#flow(value, place);
  }
  #index(list: Slot, key: Slot, constant: unknown, value: Slot, reads: boolean) {
    this.open(key);
    this.#use(list, reads ? [] : [value], reads ? value : undefined, ({ sort, members }, use) => {
      const member = sort === "tuple" && typeof constant === "number" && members.get("." + constant);
      if (member) return this.#access(member, value, reads);
      // A string could name a method.
      if (sort !== "array" || key.bits & REFERENCE) return false;
      return ((key.indexes ??= []).push(use), this.#access(this.#element(list), value, reads));
    });
  }
  #property(object: Slot, key: unknown, value: Slot, how: string) {
    const reads = how === "get";
    if (typeof key === "string" && isPrivate(key)) {
      this.#access(this.#private(key), value, reads);
      return this.#use(
        object,
        [],
        undefined,
        type => type.sort === "record" && type.of && type.members.set("#" + key, this.#private(key)),
      );
    }
    return this.#use(object, reads ? [] : [value], reads ? value : undefined, ({ sort, of }) => {
      if (sort === "owned")
        return how !== "define" && declaredKeys.has(`${of}${key}`) && this.#access(this.#unknown, value, reads);
      if (!isField(key)) return false;
      if (reads && (sort === "array" || sort === "map")) {
        if (key === (sort === "map" ? "size" : "length")) return this.#flow(this.#number, value);
        return BUILTINS.has(sort + " " + key) && this.#method(object, sort + " " + key, value);
      }
      if (sort !== "record") return false;
      const [method, getter, setter] = [METHOD, GETTER, SETTER].map(n => (of as Body)?.methods?.get(n + key));
      if (method) return reads && !getter && !setter && this.#flow(method.itself, value);
      if (getter && reads) return this.#call(getter.itself, [object], value, false);
      if (getter || setter)
        return how === "set" && setter && this.#call(setter.itself, [object, value], new Slot(), false);
      const field = this.member(object, "." + key);
      if (!reads) this.member(object, IS_SET + key);
      return (this.#mark(field, NOTHING), this.#access(field, value, reads));
    });
  }
  #method(object: Slot, name: string, to: Slot) {
    const method = this.#new("method", name);
    return this.#flow(object, this.member(method, "this")) && this.#flow(method, to);
  }
  #each(source: Slot, to: Slot) {
    return this.#use(source, [], to, ({ sort }) => sort === "array" && this.#flow(this.#element(source), to));
  }
  #pass({ itself, signature }: Body, inputs: Slot[]) {
    signature.members.forEach((param, n) => typeof n === "number" && this.#flow(inputs[n] ?? this.#nothing(), param));
    return !itself.root.isOpen;
  }
  /** The first input is the receiver. */
  #call(f: Slot, inputs: Slot[], out: Slot, isCallback: boolean) {
    return this.#use(f, inputs, out, ({ sort, of }) => {
      if (sort === "method") return !isCallback && this.#builtin(of as string, this.member(f, "this"), inputs, out);
      if (sort !== "function" || !(of instanceof Body) || of.lowering.fn.classNode) return false;
      of.isCallback ||= isCallback;
      if (of.signature.members.has("this")) this.#flow(inputs[0], this.member(f, "this"));
      return this.#pass(of, inputs.slice(1)) && this.#flow(this.member(f, "result"), out);
    });
  }
  #builtin(name: string, container: Slot, [receiver, ...inputs]: Slot[], out: Slot) {
    this.#flow(receiver, container);
    const [takes, gives] = BUILTINS.get(name)!;
    if (!container.type || (takes !== "elements" && inputs.length !== takes.length)) return false;
    const [element, returned] = [this.#element(container), new Slot()];
    const each = [element, this.#number, container];
    inputs.forEach((input, n) => {
      if (takes === "elements" || takes[n] === "element") this.#flow(input, element);
      else if (takes[n] === "callback") this.#call(input, [this.#nothing(), ...each], returned, true);
      else if (takes[n] === "reducer") this.#call(input, [this.#nothing(), this.#unknown, ...each], returned, true);
      else this.open(input);
    });
    if (gives === "mapped") return this.#flow(this.#mapped(returned), out);
    this.open(returned);
    return this.#flow({ element, container, number: this.#number, unknown: this.#unknown }[gives], out);
  }
  /** A constructor, its prototype, its methods and its instances are members of each other, and so they open together. */
  #defineClass(body: Body, i: RegInstr) {
    const [made, prototype] = [this.functionIn(body, i.args[2]), this.#slot(body, i.args[3])];
    const fn = made?.lowering.fn;
    if (!made || made.methods || prototype.type?.sort !== "prototype" || fn!.classNode.superClass) return false;
    // Only then is the class complete before any other code runs.
    if (returnsValue(fn!.node.body) || fn!.classNode.body.body.some((m: Node) => m.computed)) return false;
    [made.methods, made.definition, prototype.type.of] = [new Map(), [[body, i]], made];
    return (
      this.#flow(made.itself, this.member(prototype, "class")) &&
      this.#flow(prototype, this.member(made.itself, "prototype"))
    );
  }
  #defineMember(body: Body, i: RegInstr) {
    const [home, key, method] = [this.#slot(body, i.args[0]), body.keyIn(i.args[1]), this.functionIn(body, i.args[2])];
    const [owner, kind] = [home.type?.of, body.constants[i.args[3]]!.x];
    if (!(owner instanceof Body) || !owner.methods || !method || key === undefined) return false;
    if (home.type!.sort !== "prototype" || owner.methods.has(kind + key)) return false;
    (owner.methods.set(kind + key, method), owner.definition!.push([body, i]));
    return this.#flow(method.itself, this.member(home, kind + key));
  }
}
