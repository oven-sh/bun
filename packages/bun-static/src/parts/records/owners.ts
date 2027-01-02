// Decides which records are stored inside their owners. A place owns its record if
//
//   1. whatever is stored there is moved: it is new, nothing else has kept it, and nothing uses it afterwards;
//   2. whatever is read there is only borrowed: it is never stored, captured or compared;
//   3. no borrower can tell that the place has been overwritten;
//   4. no borrower keeps the owner alive while it waits.

import type { Reg } from "../../lower";
import type { RegInstr } from "../../ssa";
import { CAPTURES, VARIABLES } from "../lower";
import { nameOf } from "./code";
import { BLANK, defines, onlyDeclares, storesBy, type Field, type Layout, type Layouts } from "./layouts";
import { isPrivate, NOTHING, REFERENCE, type Body, type Slot } from "./types";

/** In fields. An array has spare room for whole records, and a private field takes a key for each. */
const MAX_SIZES = { field: 32, variable: 32, capture: 16, private: 16, element: 6 };
export const MAX_CAPTURES = 24;
const [MAX_RECORD, MAX_ALIASES, MAX_CALLERS, MAX_DEPTH] = [64, 200, 100, 12];

export type At = [Body, RegInstr];
export class Place {
  loads: At[] = [];
  /** With the position of the operand. */
  moves: [Body, RegInstr, number][] = [];
  /** What may replace a record that has been seen there. */
  overwrites: At[] = [];
  isEmbedded?: boolean;
  /** Why it is not. */
  refusal?: [string, RegInstr];
  constructor(
    public kind: keyof typeof MAX_SIZES,
    public name: string,
    public layout: Layout,
  ) {}
  /** Whether its record can be lent. The slots of an object and the elements of an array move when those grow. */
  hasAddress = false;
}
const INERT =
  /^(const|word|mov|jmp|br|not|is|seq|nonnull|load|store|make|field|put|object|array|closure|cell|advance)$/;
const CONVERTS = /^(binary|tonumber|lt|le|gt|ge)$/;
export const isAccess = (i: RegInstr, n: number) => !n && (i.op === "field" || i.op === "put");

const isOnlyPassed = (body: Body, r: Reg, depth = 0): boolean =>
  body.usesOf(r).every(i => /^call/.test(i.op) || (i.op === "mov" && !depth && isOnlyPassed(body, i.dst, 1)));
/** Whether that value is still needed afterwards, by this register or by the one that it is a copy of. */
const isHeldAcross = (body: Body, r: Reg, at: RegInstr) => {
  const maker = body.makerOf(r);
  return !!maker && [r, maker.dst].some(r => body.isLiveAcross(r, i => i === at));
};

export class Owners {
  /** By the Field, the slot of a capture, the type of a cell or an array, or the private name. */
  places = new Map<unknown, Place>();
  /** Where each instruction reads, or what else it does with an array. */
  loaded = new Map<RegInstr, Place>();
  arrayUses = new Map<RegInstr, [Place, string]>();
  /** The loads that copy the fields, which never change, since the place may. */
  copying = new Set<RegInstr>();
  #callers = new Map<Body, At[]>();
  /** For each register, an instruction that may keep its value. */
  #kept = new Map<Body, Map<Reg, RegInstr>>();
  #sizes = new Map<Layout, number>();
  #isNew = new Map<unknown, boolean>();

  constructor(public layouts: Layouts) {
    for (const body of layouts.types.bodies.values())
      for (const b of body.blocks) for (const i of b.instrs) this.#collect(body, i);
    if (this.places.size) this.#findKept();
    for (const layout of layouts.all.values()) this.sizeOf(layout);
    for (const place of this.places.values()) if (place.kind !== "field") this.#decide(place);
  }
  embeddedAt(id: unknown) {
    const place = this.places.get(id);
    return place?.isEmbedded ? place : undefined;
  }
  /** Decides on its fields first. A type that leads back to itself has no size yet. */
  sizeOf(layout: Layout, depth = 0) {
    if (this.#sizes.has(layout) || depth > MAX_DEPTH) return this.#sizes.get(layout) ?? Infinity;
    this.#sizes.set(layout, Infinity);
    let size = layout.fields.size;
    for (const field of layout.fields.values()) {
      const place = this.places.get(field);
      if (!place || size > MAX_RECORD || !this.#decide(place, depth + 1)) continue;
      size += this.sizeOf(place.layout) - 1;
      layout.isMutable ||= place.layout.isMutable;
    }
    return (this.#sizes.set(layout, size), size);
  }
  calleeOf(body: Body, i: RegInstr) {
    const type = i.op === "call" ? body.typeOf(i.args[0]) : undefined;
    return type?.sort === "function" ? (type.of as Body) : undefined;
  }

  // The places

  #place(id: unknown, kind: Place["kind"], name: string, slot?: Slot) {
    const layout = slot && this.layouts.all.get(slot.type);
    return layout && this.places.getOrInsertComputed(id, () => new Place(kind, name, layout));
  }
  #load(place: Place | undefined, body: Body, i: RegInstr) {
    if (place) (place.loads.push([body, i]), this.loaded.set(i, place));
  }
  #store(place: Place | undefined, body: Body, i: RegInstr, n: number, isFirst: boolean) {
    if (i.args[n] !== BLANK) place?.moves.push([body, i, n]);
    if (!isFirst) place?.overwrites.push([body, i]);
  }
  #field = (field: Field) => this.#place(field, "field", field.key, field.slot);
  #private = (key?: string) =>
    isPrivate(key) ? this.#place(key, "private", key!, this.layouts.types.named.get(key!)) : undefined;
  #capture({ captures, lowering }: Body, n: number) {
    return lowering.captured.length > MAX_CAPTURES
      ? undefined
      : this.#place(captures[n], "capture", lowering.captured[n].name, captures[n]);
  }
  #inside(body: Body, r: Reg, sort: "cell" | "array") {
    const type = body.typeOf(r);
    if (type?.sort !== sort || type.members.size !== 1) return;
    return this.#place(
      type,
      sort === "cell" ? "variable" : "element",
      "",
      type.members.get(sort === "cell" ? VARIABLES : "element"),
    );
  }
  #collect(body: Body, i: RegInstr) {
    const { op, args, x, dst } = i;
    if (op === "const" || op === "mov" || op === "jmp" || op === "br" || op === "callable") return;
    const callee = this.calleeOf(body, i);
    if (callee) this.#callers.getOrInsert(callee, []).push([body, i]);
    const rows = this.#inside(body, op === "array" ? dst : (args[0] ?? 0), "array");
    if (rows) this.#collectElements(body, i, rows);
    switch (nameOf(i)) {
      case "make":
        return (x as Layout).fields.values().forEach((field, n) => this.#store(this.#field(field), body, i, n, true));
      case "field":
        return this.#load(this.#field(x), body, i);
      case "put":
        return this.#store(this.#field(x), body, i, 1, this.layouts.firstPuts.has(i));
      case "closure":
        return args.forEach((_, n) =>
          this.#store(this.#capture(this.layouts.types.bodies.get(x)!, n), body, i, n, true),
        );
      // The operand of a "record" is its size, which is no move.
      case "cell":
      case "record":
        return this.#store(this.#inside(body, dst, "cell"), body, i, 0, true);
      case "load":
        return this.#load(
          args[0] === body.lowering.self
            ? this.#capture(body, (x - CAPTURES) / 8)
            : this.#inside(body, args[0], "cell"),
          body,
          i,
        );
      case "store":
      case "poke":
        return this.#store(this.#inside(body, args[0], "cell"), body, i, 1, false);
      case "get":
        return this.#load(this.#private(body.keyIn(args[1])), body, i);
      case "set":
      case "fields":
        for (const [key, n] of storesBy(body, i)) {
          const place = this.#private(key);
          if (!place) continue;
          const birth = body.lowering.fn.classNode && this.layouts.birthOf(body);
          const isFirst = !!birth && birth.stores.has(i) && birth.valued.has(key);
          if (!isFirst || !onlyDeclares(body, i, n)) this.#store(place, body, i, n, isFirst || defines(i));
        }
    }
  }
  /** "#decide" sees to it that these are all the uses of the array. So it only grows, and a row that has been there stays. */
  #collectElements(body: Body, i: RegInstr, place: Place) {
    const { op, args } = i;
    const note = (at: RegInstr, what: string) => void this.arrayUses.set(at, [place, what]);
    const moves = (at: RegInstr, from: number) =>
      at.args.forEach((_, n) => n >= from && this.#store(place, body, at, n, true));
    const key = body.keyIn(args[1]);
    if (op === "array" || op === "push") (note(i, op), moves(i, +(op === "push")));
    else if (op === "get" && key === "length") note(i, key);
    else if (op === "get" && key === undefined) (note(i, "index"), this.#load(place, body, i));
    else if (op === "get" && key === "push") {
      const [call, ...more] = body.usesOf(i.dst).filter(use => use.op !== "callable");
      if (more.length || call?.op !== "call" || call.args.lastIndexOf(i.dst) || call.args[1] !== args[0]) return;
      (note(i, "method"), note(call, "push()"), moves(call, 2));
    } else if (nameOf(i) === "iterate") {
      const uses = body.usesOf(i.dst);
      if (!uses.every(use => use.op === "next" || /^(close|abandon)$/.test(nameOf(use)))) return;
      note(i, "iterate");
      for (const use of uses) if (use.op === "next") (note(use, "next"), this.#load(place, body, use));
    }
  }

  // Who keeps what

  /** Every caller is a "call" in sight. */
  #isOnlyCalled(body: Body) {
    return !!body.itself.type && !body.isCallback;
  }
  /** Where a function has an operand of its calls. */
  #parameters(callee: Body, n: number) {
    return callee.parameters.filter(({ op, x }) => x === (op === "param" ? n : n - 2));
  }
  #keeperOf(body: Body, r: Reg) {
    return this.#kept.get(body)?.get(r);
  }
  /** Goes backward from the instructions that keep an operand. A function's result counts as one more register. */
  #findKept() {
    const RESULT = -2;
    const sources = new Map<Body, Map<Reg, [Body, Reg][]>>();
    const sourcesOf = (body: Body, r: Reg) => sources.getOrInsertComputed(body, () => new Map()).getOrInsert(r, []);
    const pending: [Body, Reg, RegInstr][] = [];
    for (const body of this.layouts.bodies)
      for (const i of body.instrs) {
        const callee = this.calleeOf(body, i);
        if (this.layouts.of(body, i.dst)) {
          if (callee) sourcesOf(body, i.dst).push([callee, RESULT]);
          // The frame of a coroutine is on the heap, where an address without a header would keep nothing alive.
          const isCopy = i.op === "mov" && body.setsOf(i.dst).length === 1;
          if (body.lowering.coroutine && !isCopy && !this.loaded.has(i)) pending.push([body, i.dst, i]);
        }
        i.args.forEach((r, n) => {
          if (!this.layouts.of(body, r) || isAccess(i, n) || body.isTest(i)) return;
          if (i.op === "mov") sourcesOf(body, i.dst).push([body, r]);
          else if (i.op === "ret" && this.#isOnlyCalled(body)) sourcesOf(body, RESULT).push([body, r]);
          else if (callee) for (const { dst } of this.#parameters(callee, n)) sourcesOf(callee, dst).push([body, r]);
          else pending.push([body, r, i]);
        });
      }
    for (const [body, r, keeper] of pending) {
      const kept = this.#kept.getOrInsertComputed(body, () => new Map());
      if (!kept.has(r) && kept.set(r, keeper)) for (const from of sourcesOf(body, r)) pending.push([...from, keeper]);
    }
  }
  /** Of an operand that is no "mov". */
  #onlyBorrows(body: Body, i: RegInstr, n: number) {
    const callee = this.calleeOf(body, i);
    if (!callee) return isAccess(i, n) || body.isTest(i);
    return !this.#parameters(callee, n).some(({ dst }) => this.#keeperOf(callee, dst));
  }

  // Rule 1

  #remember(id: unknown, depth: number, test: () => boolean) {
    if (!this.#isNew.has(id) && depth < MAX_DEPTH) this.#isNew.set(id, false).set(id, test());
    return !!this.#isNew.get(id);
  }
  /** Whether its result is the only reference to a record. */
  #makesNew(body: Body, i: RegInstr, depth: number): boolean {
    if (i.op === "make") return true;
    const callee = this.calleeOf(body, i);
    if (callee)
      return this.#remember(callee, depth, () =>
        callee.instrs.every(end => end.op !== "ret" || this.#isMoved(callee, end, 0, depth + 1)),
      );
    if (i.op !== "argument" || !this.#isOnlyCalled(body) || this.#parameters(body, i.x + 2).length > 1) return false;
    return this.#remember(i, depth, () =>
      (this.#callers.get(body) ?? []).every(at => this.#isMoved(...at, i.x + 2, depth + 1)),
    );
  }
  #isMoved(body: Body, at: RegInstr, position: number, depth = 0) {
    if (!this.layouts.of(body, at.args[position])) return false;
    // Where it comes from, and then all that may point to it or into it.
    const aliases = new Set([at.args[position]]);
    for (const r of aliases)
      for (const i of body.setsOf(r))
        if (i.op === "mov" ? aliases.add(i.args[0]).size > MAX_ALIASES : !this.#makesNew(body, i, depth)) return false;
    const parts = new Set<Reg>();
    let count = 0;
    const mayBeInside = (i: RegInstr) =>
      this.layouts.of(body, i.dst) && (i.op === "field" || (i.op === "call" && !this.#makesNew(body, i, depth)));
    for (const r of aliases)
      for (const i of body.usesOf(r)) {
        if (++count > MAX_ALIASES) return false;
        if (i === at) continue;
        if (i.op === "mov") aliases.add(i.dst);
        // Each "ret" hands it over, and so ends all that this function does with it.
        else if (i.op !== "ret" && i.args.some((operand, n) => operand === r && !this.#onlyBorrows(body, i, n)))
          return false;
        else if (mayBeInside(i)) parts.add(i.dst);
      }
    for (const r of parts)
      for (const i of body.usesOf(r)) {
        if (++count > MAX_ALIASES) return false;
        if (i !== at && (i.op === "mov" || mayBeInside(i))) parts.add(i.dst);
      }
    const all = aliases.union(parts);
    return (
      at.args.every((r, n) => n === position || !all.has(r)) &&
      !all.values().some(r => body.isLiveAcross(r, i => i === at))
    );
  }

  // Rules 2 to 4

  /** Whether the result is the same borrow as the operand, or a part of it. */
  continuesBorrow(body: Body, i: RegInstr) {
    return i.op === "mov" ? body.setsOf(i.dst).length === 1 : i.op === "field" && !!this.embeddedAt(i.x);
  }
  /** Returns a test for the instructions that may overwrite the place. */
  #disturbers({ overwrites }: Place) {
    const [direct, reaching] = [new Set(overwrites.map(at => at[1])), new Set(overwrites.map(at => at[0]))];
    let isPublic = false;
    for (const body of reaching) {
      const { fn, coroutine } = body.lowering;
      // Nothing calls the top level.
      if ((isPublic = !!coroutine || (!!fn.parent && !this.#isOnlyCalled(body)) || direct.size > MAX_CALLERS)) break;
      for (const [caller, call] of this.#callers.get(body)?.slice(0, MAX_CALLERS + 1) ?? [])
        (direct.add(call), reaching.add(caller));
    }
    isPublic ||= direct.size > MAX_CALLERS;
    return (body: Body, i: RegInstr) => {
      if (direct.has(i) || body.suspends(i)) return true;
      if (!isPublic || INERT.test(nameOf(i)) || this.arrayUses.has(i)) return false;
      if (i.op === "get" || i.op === "set") return !isPrivate(body.keyIn(i.args[1]));
      return !CONVERTS.test(i.op) || i.args.some(r => (body.slots[r]?.bits ?? REFERENCE) & REFERENCE);
    };
  }
  #refusalOfLoad(place: Place, body: Body, load: RegInstr, disturbs?: (...at: At) => boolean): Place["refusal"] {
    if (body.setsOf(load.dst).length > 1) return ["it is mixed with others", load];
    let [lent, stale]: (RegInstr | undefined)[] = [];
    const borrows = new Set([load.dst]);
    for (const r of borrows) {
      for (const i of body.usesOf(r)) {
        if (this.continuesBorrow(body, i)) borrows.add(i.dst);
        else if (!body.isTest(i) && !isAccess(i, i.args.lastIndexOf(r))) lent = i;
        const isOutOfSight = () =>
          i.op !== "call" || (this.layouts.of(body, i.dst) && body.usesOf(i.dst).length && !this.#makesNew(body, i, 0));
        if (lent === i && disturbs && (disturbs(body, i) || isOutOfSight())) stale = i;
      }
      if (disturbs && body.isLiveAcross(r, i => disturbs(body, i))) stale = load;
    }
    const keeper = lent && this.#keeperOf(body, load.dst);
    if (keeper) return ["a reference to it is kept or compared", keeper];
    if (stale && place.layout.isMutable) return ["it may be replaced while it is in use", stale];
    const waitsAlone = (i: RegInstr) => body.suspends(i) && !isHeldAcross(body, load.args[0], i);
    const outlives = body.lowering.coroutine && borrows.values().some(r => body.isLiveAcross(r, waitsAlone));
    if (outlives && (place.layout.isMutable || place.kind === "element")) return ["it may outlive its owner", load];
    if (stale || outlives) this.copying.add(load);
    // The callee gets a copy instead.
    if (lent && !place.hasAddress && (place.layout.isMutable || (place.kind === "element" && load.op !== "next")))
      return ["it is lent, and its owner may move it", lent];
  }
  #refusalOf(place: Place, depth: number): Place["refusal"] {
    const { kind, layout, moves, loads } = place;
    if (this.sizeOf(layout, depth) > MAX_SIZES[kind]) return ["it is recursive or too large", layout.sites[0].at];
    if (!moves.length) return ["nothing is stored there", layout.sites[0].at];
    // What never changes becomes ordinary captures.
    place.hasAddress = kind === "field" || kind === "variable" || (kind === "capture" && layout.isMutable);
    // The emitter can only do without a closure whose captures never change.
    const callback = kind === "capture" && layout.isMutable && moves.find(([body, i]) => isOnlyPassed(body, i.dst));
    if (callback) return ["the closure may not be made at all", callback[1]];
    if (kind === "element") {
      const [body, { op, args, dst }] = moves[0];
      const { uses = [] } = body.slots[op === "array" ? dst : args[+(op === "call")]].root;
      const other = uses.find(({ at, isShallow }) => !isShallow && this.arrayUses.get(at)?.[0] !== place);
      if (other) return ["the array is used in another way", other.at];
    }
    for (const [body, i, n] of moves)
      if (!this.#isMoved(body, i, n))
        return [(body.slots[i.args[n]]?.bits ?? NOTHING) & REFERENCE ? "it may be shared" : "it may be missing", i];
    const disturbs = place.overwrites.length ? this.#disturbers(place) : undefined;
    for (const at of loads) {
      const refusal = this.#refusalOfLoad(place, ...at, disturbs);
      if (refusal) return refusal;
    }
  }
  #decide(place: Place, depth = 0) {
    if (this.layouts.types.part.without.includes("embedding")) return false;
    return (place.isEmbedded = !(place.refusal = this.#refusalOf(place, depth)));
  }
}
