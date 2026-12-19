// Gives each closed type of objects a layout, and turns what the program does with those into three instructions: "make", "field" and
// "put". Methods and constructors become plain functions. No prototype, shape or key is left.

import type { Reg } from "../../lower";
import { exits, type RegBlock, type RegInstr } from "../../ssa";
import { calleeOf, idOf, Link } from "../lower";
import { structOf } from "../shapes";
import { nameOf, type Writer } from "./code";
import {
  Body,
  GETTER,
  HAS,
  IS_SET,
  isPrivate,
  MAX_FIELDS,
  METHOD,
  NOTHING,
  SETTER,
  testsKind,
  type Site,
  type Slot,
  type Type,
  type Types,
} from "./types";

/** In place of a register: the constructor sets that field before anything can read it. */
export const BLANK = -1;
/** A record is then still smaller than the object would be. That hardly matters if only registers have it. */
const [MAX_ABSENT, MAX_ABSENT_IN_PASSING] = [1, 8];

export interface Field {
  layout: Layout;
  key: string;
  slot: Slot;
}
export class Layout {
  fields = new Map<string, Field>();
  /** Some field changes once the object can be seen. */
  isMutable = false;
  constructor(
    public type: Type,
    public sites: Site[],
  ) {
    const listed = new Set(sites.flatMap(site => site.keys));
    for (const [name, slot] of type.members as Map<string, Slot>) {
      const key = name.slice(1);
      // A key that is only read needs no field.
      if (
        name[0] === "#" ||
        (name[0] === "." && (listed.has(key) || key.startsWith(HAS) || type.members.has(IS_SET + key)))
      )
        this.fields.set(key, { layout: this, key, slot });
    }
  }
}

/** The keys that an instruction sets, each with the position of its value among the operands. */
export function storesBy(body: Body, { op, x, args }: RegInstr): [string, number][] {
  if (op === "fields")
    return x.keys.flatMap((key: unknown, n: number) => (typeof key === "string" ? [[key, n + 1]] : []));
  return op === "set" && body.keyIn(args[1]) !== undefined ? [[body.keyIn(args[1])!, 2]] : [];
}
export const defines = (i: RegInstr) => i.op === "fields" || (i.op === "set" && !!i.x);
/** As for a field without an initializer. */
export function onlyDeclares(body: Body, i: RegInstr, n: number) {
  const value = body.constants[i.args[n]];
  return defines(i) && !!value && value.x === undefined;
}

/** What a constructor does before its first loop, and before any other code can see the object. */
export class Birth {
  stores = new Set<RegInstr>();
  /** The keys that every reader finds, and those that have had more than a declaration by then. */
  present = new Set<string>();
  valued = new Set<string>();

  constructor(body: Body) {
    const { blocks, index } = body;
    const isThis = (r: Reg) => body.makerOf(r)?.op === "runtime" && body.makerOf(r)!.x === "instance";
    const runsNoCode = (key?: string) =>
      isPrivate(key) ||
      (key !== undefined && body.itself.type && ![GETTER, SETTER].some(n => body.methods!.has(n + key)));
    // Two bits for each key.
    const bits = new Map<string, bigint>();
    const bitOf = (key: string) => bits.getOrInsert(key, 1n << BigInt(2 * bits.size));
    const [ahead, passed] = [new Map([[blocks[0], 0n]]), new Set<RegBlock>()];
    let [sure, ever] = [-1n, 0n];
    walk: for (const b of blocks) {
      if (b.handler || index.preds.get(b)?.some(from => !passed.has(from))) break;
      let known = ahead.get(b)!;
      for (const i of b.instrs) {
        if (i.op !== "ret" && (!i.args.some(isThis) || i.op === "nonnull" || isThis(i.dst))) continue;
        const key = body.keyIn(i.args[1]);
        const isAccess = defines(i) || ((i.op === "get" || i.op === "set") && runsNoCode(key));
        if (!isAccess || i.args.findLastIndex(isThis) || bits.size > 4 * MAX_FIELDS) {
          ahead.set(b, known);
          break walk;
        }
        // It may find less than later readers do.
        if (i.op === "get" || (!defines(i) && isPrivate(key)))
          sure &= known | ~(bitOf(key!) * (i.op === "get" ? 3n : 1n));
        for (const [key, n] of storesBy(body, i)) {
          const value = 2n * bitOf(key);
          if (ever & value) sure &= ~value;
          ever |= known |= bitOf(key) | (onlyDeclares(body, i, n) ? 0n : value);
          this.stores.add(i);
        }
      }
      (passed.add(b), ahead.delete(b));
      for (const to of exits(b)) ahead.set(to, (ahead.get(to) ?? -1n) & known);
    }
    for (const known of ahead.values()) sure &= known;
    for (const [key, bit] of bits) {
      if (sure & ever & bit) this.present.add(key);
      if (sure & ever & (2n * bit)) this.valued.add(key);
    }
  }
}

export class Layouts {
  all = new Map<Type | undefined, Layout>();
  /** The functions that may have a record. */
  bodies: Body[] = [];
  /** The first "put" of a field, which nothing can have read yet. */
  firstPuts = new Set<RegInstr>();
  #births = new Map<Body, Birth>();

  constructor(public types: Types) {
    const tuples = types.tuples.filter(({ slot }) => slot.type?.sort === "tuple");
    for (const [type, sites] of Map.groupBy([...types.sites, ...tuples], site => site.slot.type))
      if (type && sites[0].slot.type) {
        const obstacle = this.#obstacleIn(this.all.getOrInsert(type, new Layout(type, sites)));
        if (obstacle) types.refuse(sites[0], obstacle);
      }
    for (const [type, { sites }] of this.all) if (!sites[0].slot.type) this.all.delete(type);
    if (!this.all.size) return;
    this.bodies = [...types.bodies.values()].filter(body => body.slots.some(slot => slot && this.all.has(slot.type)));
    for (const body of this.bodies) if (body.lowering.fn.classNode) this.birthOf(body);
    for (const { type } of this.all.values()) if (type.of instanceof Body) this.#dissolve(type.of);
    for (const body of this.bodies) for (const b of body.blocks) for (const i of b.instrs) this.#rewrite(body, i);
    for (const body of types.bodies.values()) body.commit();
  }
  of(body: Body, r: Reg) {
    return this.all.get(body.typeOf(r));
  }
  birthOf(body: Body) {
    return this.#births.getOrInsertComputed(body, () => new Birth(body));
  }
  #obstacleIn({ fields, sites }: Layout) {
    const absent = sites[0].slot.root.isStored ? MAX_ABSENT : MAX_ABSENT_IN_PASSING;
    if (!fields.size || fields.size > MAX_FIELDS) return "its size";
    for (const { body, at, keys } of sites) {
      if (at.x === "clone" && body.slots[at.args[0]].bits & NOTHING) return "a copy of what may be missing";
      // What the object would have room for.
      const room =
        at.x === "instance"
          ? Math.max(structOf(body.lowering.fn) & 255, 2)
          : at.op === "object"
            ? at.x.room || keys.length || 4
            : MAX_FIELDS;
      if (fields.size > room + absent) return "others with more keys";
      // Reading one that is not there has to throw.
      if (at.x === "instance" && fields.keys().some(key => isPrivate(key) && !this.birthOf(body).present.has(key)))
        return "a private field that comes late";
    }
  }
  #function(w: Writer, body: Body, f: Body, dst?: Reg) {
    const r = w.const(new Link("f" + idOf(f.lowering.fn)), dst);
    return ((body.slots[r] = f.itself), r);
  }
  #call(w: Writer, body: Body, f: Body, operands: Reg[], dst?: Reg) {
    w.emit("call", [this.#function(w, body, f), ...operands], { spread: false, known: calleeOf(f.lowering.fn) }, dst);
  }
  #rewrite(body: Body, i: RegInstr) {
    const { op, args, dst, x } = i;
    if (op === "const" || op === "mov" || op === "jmp") return;
    const [made, layout] = [this.of(body, dst), this.of(body, args[0])];
    const layoutOfReceiver = this.of(body, args[1]);
    const make = (w: Writer, value: (field: Field) => Reg, to?: Reg) =>
      w.emit("make", Array.from(made!.fields.values(), value), made, to);
    if (op === "object" && made) {
      const w = body.replace(i);
      const other = (key: string) => (key.startsWith(HAS) ? x.keys.includes(key.slice(HAS.length)) : undefined);
      make(w, ({ key }) => args[x.keys.lastIndexOf(key)] ?? w.const(other(key)), dst);
    } else if (op === "array" && made) make(body.replace(i), ({ key }) => args[+key], dst);
    else if (layout && testsKind(i)) {
      const w = body.replace(i);
      if (!x.endsWith("object") && (x !== "%array" || layout.type.sort !== "tuple")) w.const(false, dst);
      else w.emit("not", [w.emit("is", args, x === "object" ? "undefined" : "%nullish")], undefined, dst);
    } else if (op === "call" && body.linkIn(args[0]) === "ptakeNothing") {
      if (this.of(body, args[2])) body.replace(i).const(undefined, dst);
    } else if (nameOf(i) === "clone" && made) {
      const w = body.replace(i);
      make(
        w,
        field => {
          const r = w.emit("field", [args[0]], field);
          return ((body.slots[r] = field.slot), r);
        },
        dst,
      );
    } else if (op === "new" && made && body.typeOf(args[0])) {
      const [w, ctor] = [body.replace(i), made.type.of as Body];
      // It throws, in the words that go with it.
      if (body.slots[args[0]].bits & NOTHING) w.emit("nonnull", [args[0]], "need_class");
      const object = make(w, ({ key }) => (this.birthOf(ctor).valued.has(key) ? BLANK : w.const(undefined)));
      body.slots[object] = made.sites[0].slot;
      this.#call(w, body, ctor, [object, ...args.slice(2)]);
      w.move(object, dst);
    } else if (op === "call" && !x.known && layoutOfReceiver && body.typeOf(args[0])?.sort === "function") {
      if (!(body.slots[args[0]].bits & NOTHING))
        i.x = { ...x, known: calleeOf((body.typeOf(args[0])!.of as Body).lowering.fn) };
    } else if (op === "nonnull" && layout) {
      if (!(body.slots[args[0]].bits & NOTHING)) body.replace(i);
    } else if (layout?.type.sort === "tuple") this.#useTuple(body, i, layout);
    else if (layout && op === "has")
      body.replace(i).emit("field", [args[0]], layout.fields.get(HAS + body.keyIn(args[1])), dst);
    else if (layout && (op === "get" || op === "set" || op === "fields")) this.#access(body, i, layout);
  }
  #useTuple(body: Body, i: RegInstr, layout: Layout) {
    const [{ args, dst }, name] = [i, nameOf(i)];
    if (!/^(get|set|take|taken|element|listed|close|abandon)$/.test(name)) return;
    const [w, field] = [body.replace(i), () => layout.fields.get("" + body.positionIn(i))];
    if (/^(get|set|take)$/.test(name) && body.slots[args[0]].bits & NOTHING)
      w.emit("nonnull", [args[0]], name === "take" ? name : undefined);
    if (name === "take") w.move(args[0], dst);
    else if (name === "listed" || name === "close") w.const(true, dst);
    else if (name === "abandon") w.emit("runtime", [w.const(new Link("pNOTHING_LEFT")), args[1]], name);
    else if (name === "set") (w.emit("put", [args[0], args[2]], field()), (layout.isMutable = true));
    else w.emit("field", [args[0]], field(), dst);
  }
  #access(body: Body, i: RegInstr, layout: Layout) {
    const [w, [object], ctor] = [body.replace(i), i.args, layout.type.of as Body | undefined];
    const method = (kind: number) => i.op !== "fields" && ctor?.methods!.get(kind + body.keyIn(i.args[1])!);
    if (body.slots[object].bits & NOTHING) w.emit("nonnull", [object]);
    if (i.op === "get") {
      const [plain, getter] = [method(METHOD), method(GETTER)];
      if (plain) return this.#function(w, body, plain, i.dst);
      if (getter) return this.#call(w, body, getter, [object], i.dst);
      const field = layout.fields.get(body.keyIn(i.args[1])!);
      return field ? w.emit("field", [object], field, i.dst) : w.const(undefined, i.dst);
    }
    const setter = method(SETTER);
    if (setter) return this.#call(w, body, setter, [object, i.args[2]]);
    const birth = body === ctor && this.birthOf(body).stores.has(i) && this.birthOf(body);
    // Only the rest of a literal defines anything on one.
    layout.isMutable ||= ctor ? !birth : !defines(i);
    for (const [key, n] of storesBy(body, i)) {
      const isFirst = birth && birth.valued.has(key);
      if (isFirst && onlyDeclares(body, i, n)) continue;
      w.emit("put", [object, i.args[n]], layout.fields.get(key));
      if (isFirst) this.firstPuts.add(w.instrs.at(-1)!);
      if (!ctor && layout.fields.has(HAS + key)) w.emit("put", [object, w.const(true)], layout.fields.get(HAS + key));
    }
  }
  /** The constructor now gets its object from the caller. */
  #dissolve(ctor: Body) {
    for (const [body, i] of ctor.definition!) body.replace(i);
    const receiver = ctor.parameters.find(i => i.op === "param" && i.x === 1)!.dst;
    for (const i of ctor.instrs) {
      if (i.op === "target") this.#function(ctor.replace(i), ctor, ctor, i.dst);
      if (nameOf(i) === "instance") (ctor.replace(i).move(receiver, i.dst), (ctor.slots[receiver] = ctor.slots[i.dst]));
      if (i.op !== "ret") continue;
      const w = ctor.replace(i);
      w.emit("ret", [w.const(undefined)]);
    }
    ctor.lowering.fn.isDissolved = true;
  }
}
