// Carries out what owners.ts has decided. A borrowed record is no value but a "Ref": a way to its fields that is known here.
//
// Only one that is lent gets an address, from "inner". That has the bits of a number, so nothing but "field" and "put" ever follows it.

import { isKeep, type Reg } from "../../lower";
import type { RegBlock, RegInstr } from "../../ssa";
import { MAX_KEYS } from "../literals";
import { CAPTURES, VARIABLES } from "../lower";
import { nameOf, type Writer } from "./code";
import { BLANK, defines, storesBy, type Field, type Layout } from "./layouts";
import { isAccess, MAX_CAPTURES, type Owners, type Place } from "./owners";
import type { Body } from "./types";

/** Values by position. The solver knows each field by its name, wherever it is. */
interface Storage {
  read(w: Writer, n: number, name: string): Reg;
  write?(w: Writer, n: number, name: string, value: Reg): unknown;
  address?(w: Writer, n: number): Reg;
}
interface Ref {
  storage: Storage;
  at: number;
  /** Its register then tells. */
  mayBeMissing?: boolean;
  /** With --check, what its stamp was when it was borrowed. */
  stamp?: Reg;
}

const inMemory = (base: Reg, start = VARIABLES): Storage => ({
  read: (w, n, name) => w.emit("field", [base, w.word(start + 8 * n)], name),
  write: (w, n, name, value) => w.emit("put", [base, value, w.word(start + 8 * n)], name),
  address: (w, n) => w.emit("inner", [base], start + 8 * n - VARIABLES),
});
const inRegisters = (regs: Reg[]): Storage => ({
  read: (w, n) => w.move(regs[n]),
  write: (w, n, _, value) => w.move(value, regs[n]),
});
/** Errors and the profile go by the instruction that has borrowed it. */
const underKeys = (holder: Reg, load: RegInstr, key: string): Storage => ({
  read: (w, n) => w.as(load, () => w.emit("get", [holder, w.const(privateKey(key, n))])),
  write: (w, n, _, value) => w.emit("set", [holder, w.const(privateKey(key, n)), value]),
});
/** A row is known by where it ends. Its address only holds for the next instruction. */
const inRow = (list: Reg, end: Reg, size: number): Storage => ({
  read: (w, ...rest) => inMemory(w.emit("elements", [list, end], size)).read(w, ...rest),
  write: (w, ...rest) => inMemory(w.emit("elements", [list, end], size)).write!(w, ...rest),
});
/** Reads each field that is ever asked for at once. */
function copied({ storage, at }: Ref, early: Writer): Storage {
  const regs: Reg[] = [];
  return { read: (_, n, name) => (regs[n] ??= storage.read(early, at + n, name)) };
}
const privateKey = (key: string, n: number) => (n ? `${key} ${n}` : key);

export class Embedder {
  #names = new Map<Layout, string[]>();
  #positions = new Map<Field, number>();
  #moves = new Map<RegInstr, Place[]>();
  #count = 0;
  #body!: Body;
  #refs = new Map<Reg, Ref>();
  #passed = new Set<RegBlock>();
  /** Of each loop over rows: the array and the end of the current row. */
  #loops = new Map<Reg, [Reg, Reg]>();

  constructor(
    private owners: Owners,
    /** No other part has numbers from there on. */
    private first: number,
    /** Each record then starts with a stamp, which tells its type and differs from that of any other. */
    private checks: boolean,
  ) {
    const { layouts, places, arrayUses } = owners;
    for (const place of places.values())
      for (const [, i, n] of place.isEmbedded ? place.moves : []) this.#moves.getOrInsert(i, [])[n] = place;
    const withRecords = new Set(layouts.bodies);
    for (const body of layouts.types.bodies.values()) {
      const more = this.#capturesBefore(body, body.captures.length) - body.captures.length;
      const hasRows = () => arrayUses.size && body.blocks.some(b => b.instrs.some(i => arrayUses.has(i)));
      if (!withRecords.has(body) && !more && !hasRows()) continue;
      [this.#body, this.#refs, this.#loops] = [body, new Map(), new Map()];
      this.#passed.clear();
      for (const b of body.blocks) (b.instrs.forEach(i => this.#rewrite(i)), this.#passed.add(b));
      body.commit();
      body.lowering.captured.length += more;
    }
  }
  namesOf(layout: Layout): string[] {
    return this.#names.getOrInsertComputed(layout, () => {
      const newName = () => `Y_${this.first + this.#count++}`;
      const names = this.checks ? [newName()] : [];
      for (const field of layout.fields.values()) {
        const inside = this.owners.embeddedAt(field)?.layout;
        this.#positions.set(field, names.length);
        names.push(...(inside ? this.namesOf(inside) : [newName()]));
      }
      return names;
    });
  }
  #positionOf(field: Field) {
    return (this.namesOf(field.layout), this.#positions.get(field)!);
  }
  #capturesBefore({ captures }: Body, index: number) {
    let count = index;
    for (let n = 0; n < Math.min(index, MAX_CAPTURES); n++) {
      const place = this.owners.embeddedAt(captures[n]);
      if (place) count += this.namesOf(place.layout).length - 1;
    }
    return count;
  }

  // References

  #bind(r: Reg, ref: Ref) {
    const { index, lowering } = this.#body;
    if (this.#body.usesOf(r).some(i => this.#passed.has(index.places.get(i)![0])))
      throw new Error(`a record is used before it is borrowed in ${lowering.fn.name}`);
    return (this.#refs.set(r, ref), ref);
  }
  #steady(w: Writer, r: Reg) {
    return this.#body.setsOf(r).length > 1 ? w.move(r) : r;
  }
  #refIn(w: Writer, r: Reg, layout: Layout): Ref {
    const ref = this.#refs.get(r) ?? { storage: inMemory(this.#steady(w, r)), at: 0 };
    if (!this.checks) return ref;
    const stamp = this.#stampOf(w, ref, layout);
    return (w.emit("runtime", [stamp, ref.stamp ?? stamp, this.#numberOf(w, layout)], "check_record"), ref);
  }
  #numberOf = (w: Writer, layout: Layout) => w.word(+this.namesOf(layout)[0].slice(2));
  #stampOf = (w: Writer, { storage, at }: Ref, layout: Layout) => storage.read(w, at, this.namesOf(layout)[0]);
  #borrow(w: Writer, { layout, overwrites }: Place, ref: Ref) {
    if (this.owners.copying.has(w.at)) ref = { ...ref, storage: copied(ref, w), at: 0 };
    this.#bind(w.at.dst, {
      ...ref,
      stamp: this.checks && overwrites.length ? this.#stampOf(w, ref, layout) : undefined,
    });
    if (!ref.mayBeMissing) w.const(true, w.at.dst);
  }
  #readAll(w: Writer, { storage, at }: Ref, layout: Layout) {
    return this.namesOf(layout).map((name, n) => storage.read(w, at + n, name));
  }
  #writeAll(w: Writer, { storage, at }: Ref, layout: Layout, values: Reg[]) {
    this.namesOf(layout).forEach((name, n) => values[n] !== BLANK && storage.write!(w, at + n, name, values[n]));
  }
  #make(w: Writer, layout: Layout, values: Reg[], dst?: Reg) {
    const keys = this.namesOf(layout).map((name, n) => (values[n] === BLANK ? "Y_unread" : name));
    return w.emit(
      "make",
      values.map(r => (r === BLANK ? w.const(undefined) : r)),
      { keys },
      dst,
    );
  }
  /** The values that an operand stands for: all the fields of a record that is moved, and otherwise one. */
  #valuesAt(w: Writer, n: number): Reg[] {
    const { op, args } = w.at;
    const [r, place] = [args[n], this.#moves.get(w.at)?.[n]];
    if (!place && !this.#refs.has(r)) return [r];
    const layout = this.owners.layouts.of(this.#body, r)!;
    const ref = this.#refIn(w, r, layout);
    if (place) {
      const values = this.#readAll(w, ref, layout);
      if (this.checks) ref.storage.write!(w, ref.at, this.namesOf(layout)[0], w.const(undefined));
      return values;
    }
    if (!/^(call|mov|ret)$/.test(op) || ref.mayBeMissing || (!ref.storage.address && layout.isMutable))
      throw new Error(`a borrowed record gets to ${nameOf(w.at)} in ${this.#body.lowering.fn.name}`);
    return [ref.storage.address?.(w, ref.at) ?? this.#make(w, layout, this.#readAll(w, ref, layout))];
  }

  // Instructions

  #rewrite(i: RegInstr) {
    const [body, { owners }, { op, args, x, dst }] = [this.#body, this, i];
    const [loaded, [rows, use] = [], moved] = [owners.loaded.get(i), owners.arrayUses.get(i), this.#moves.get(i)];
    const [place, ref] = [loaded?.isEmbedded && loaded, this.#refs.get(args[0])];
    if (rows?.isEmbedded) return this.#useRows(body.replace(i), rows, use!);
    if (op === "make") return this.#create(body.replace(i), x);
    if (op === "field" || op === "put") return this.#access(body.replace(i), x);
    if (op === "load" && args[0] === body.lowering.self) {
      const start = (i.x = CAPTURES + 8 * this.#capturesBefore(body, (x - CAPTURES) / 8));
      if (!place) return;
      const read = (w: Writer, n: number) => w.emit("load", [args[0]], start + 8 * n);
      return this.#borrow(body.replace(i), place, {
        storage: place.hasAddress ? inMemory(args[0], start) : { read },
        at: 0,
      });
    }
    if (place) {
      const w = body.replace(i);
      const holder = this.#steady(w, args[0]);
      if (op === "load") return this.#borrow(w, place, { storage: inMemory(holder), at: 0 });
      if (!this.#isReadAtOnce(i)) w.emit("get", args);
      return this.#borrow(w, place, {
        storage: underKeys(holder, i, place.name),
        at: 0,
      });
    }
    if (storesBy(body, i).some(([key]) => owners.embeddedAt(key))) return this.#storePrivate(body.replace(i));
    if (moved) {
      const [w, { layout }] = [body.replace(i), moved.at(-1)!];
      if (op === "closure") return this.#capture(w, moved);
      if (nameOf(i) === "cell") return this.#make(w, layout, this.#valuesAt(w, 0), dst);
      return this.#writeAll(w, { storage: inMemory(args[0]), at: 0 }, layout, this.#valuesAt(w, 1));
    }
    if ((op === "br" || op === "not") && !isKeep(i) && !ref && owners.layouts.of(body, args[0])) {
      const w = body.replace(i);
      return w.emit(op, [w.emit("not", [w.emit("is", args, "%nullish")])], x, dst);
    }
    if (!args.some(r => this.#refs.has(r))) return;
    if (owners.continuesBorrow(body, i)) return this.#bind(dst, ref!);
    if (body.isTest(i)) return op === "nonnull" && !ref!.mayBeMissing && body.replace(i);
    const w = body.replace(i);
    w.emit(
      op,
      args.flatMap((_, n) => this.#valuesAt(w, n)),
      x,
      dst,
    );
  }
  /** That read then throws if the holder is of another class. */
  #isReadAtOnce(load: RegInstr) {
    const [{ instrs }, n] = this.#body.index.places.get(load)!;
    const next = instrs
      .slice(n + 1, n + 5)
      .find(i => i.op !== "const" && (i.op !== "nonnull" || i.args[0] !== load.dst));
    return next?.op === "field" && next.args[0] === load.dst && !this.owners.embeddedAt(next.x);
  }
  #access(w: Writer, field: Field) {
    const [{ op, args, dst }, place] = [w.at, this.owners.embeddedAt(field)];
    const [{ storage, at: start }, position] = [this.#refIn(w, args[0], field.layout), this.#positionOf(field)];
    const [at, name] = [start + position, this.namesOf(field.layout)[position]];
    if (op === "field")
      return place ? this.#borrow(w, place, { storage, at }) : w.result(storage.read(w, at, name), dst);
    if (!place) return storage.write!(w, at, name, this.#valuesAt(w, 1)[0]);
    // It has been built there.
    if (!this.#refs.get(args[1])?.storage.address)
      this.#writeAll(w, { storage, at }, place.layout, this.#valuesAt(w, 1));
  }
  #create(w: Writer, layout: Layout) {
    const [body, { args, dst }] = [this.#body, w.at];
    const values = this.checks ? [w.emit("runtime", [this.#numberOf(w, layout)], "stamp_record")] : [];
    layout.fields.values().forEach((field, n) => {
      const inside = args[n] === BLANK && this.owners.embeddedAt(field)?.layout;
      values.push(...(inside ? this.namesOf(inside).map(() => BLANK) : this.#valuesAt(w, n)));
    });
    const [regs, moves, others]: [Set<Reg>, RegInstr[], RegInstr[]] = [new Set([dst]), [], []];
    for (const r of regs)
      for (const i of body.usesOf(r)) {
        const n = i.args.lastIndexOf(r);
        if (this.owners.continuesBorrow(body, i)) regs.add(i.dst);
        else if (this.#moves.get(i)?.[n]) moves.push(i);
        else if (!body.isTest(i) && !isAccess(i, n)) others.push(i);
      }
    const isAlone = body.setsOf(dst).length === 1;
    if (isAlone && !others.length && (moves.length || !body.lowering.coroutine))
      this.#bind(dst, { storage: inRegisters(values.map(r => w.move(r))), at: 0 });
    else if (
      isAlone &&
      moves.length === 1 &&
      this.owners.layouts.firstPuts.has(moves[0]) &&
      others.every(i => i.op === "call")
    ) {
      const ref = { storage: inMemory(body.makerOf(moves[0].args[0])!.dst), at: this.#positionOf(moves[0].x) };
      this.#writeAll(w, this.#bind(dst, ref), layout, values);
    } else return this.#make(w, layout, values, dst);
    w.const(true, dst);
  }
  #capture(w: Writer, moved: Place[]) {
    const { args, x, dst } = w.at;
    const values = args.map((_, n) => this.#valuesAt(w, n));
    w.emit(
      "closure",
      values.flatMap((all, n) => (moved[n]?.hasAddress ? all.map(() => w.const(undefined)) : all)),
      x,
      dst,
    );
    moved.forEach(({ hasAddress, layout }, n) => {
      if (!hasAddress) return;
      this.#writeAll(w, { storage: inMemory(dst, CAPTURES), at: values.slice(0, n).flat().length }, layout, values[n]);
      this.#body.lowering.modestClosures.delete(dst);
    });
  }
  #storePrivate(w: Writer) {
    const [body, i] = [this.#body, w.at];
    const given = storesBy(body, i);
    const all = given.flatMap(([key, n]) => {
      const declared = !this.#moves.get(i)?.[n] && this.owners.embeddedAt(key)?.layout;
      const values = declared ? this.namesOf(declared).map(() => i.args[n]) : this.#valuesAt(w, n);
      return values.map((value, n) => ({ key: privateKey(key, n), value }));
    });
    const { classNode } = body.lowering.fn;
    if (classNode && defines(i)) classNode.moreFields = (classNode.moreFields ?? 0) + all.length - given.length;
    if (i.op === "set" || all.length > MAX_KEYS)
      for (const { key, value } of all)
        w.emit("set", [i.args[0], w.const(key), value], defines(i) ? "define" : undefined);
    else w.emit("fields", [i.args[0], ...all.map(it => it.value)], { ...i.x, keys: all.map(it => it.key) });
  }
  /** The array has the fields of one record after those of another. */
  #useRows(w: Writer, place: Place, use: string) {
    const [body, { op, args, x, dst }, size] = [this.#body, w.at, this.namesOf(place.layout).length];
    const list = args[+(op === "call")];
    const fill = (list: Reg, end: Reg, values: Reg[]) =>
      this.#writeAll(w, { storage: inRow(list, end, size), at: 0 }, place.layout, values);
    if (op === "get") w.emit("nonnull", [list]);
    switch (use) {
      case "array": {
        const rows = args.map((_, n) => this.#valuesAt(w, n));
        w.emit(
          op,
          rows.flat().map(() => w.const(undefined)),
          x,
          dst,
        );
        return rows.forEach((values, n) => fill(dst, w.const(size * (n + 1)), values));
      }
      case "push":
      case "push()":
        for (let n = op === "call" ? 2 : 1; n < args.length; n++) {
          const values = this.#valuesAt(w, n);
          fill(list, w.emit("add_row", [list, w.const(undefined)], size), values);
        }
      case "length":
        return body.usesOf(dst).length && w.emit("rows", [w.emit("extent", [list])], size, dst);
      case "index": {
        const end = w.emit("row", [w.emit("extent", [list]), args[1]], size);
        w.emit("has_row", [end], undefined, dst);
        return this.#borrow(w, place, { storage: inRow(this.#steady(w, list), end, size), at: 0, mayBeMissing: true });
      }
      case "iterate":
        // It throws if there is no array.
        w.emit(op, args, x, dst);
        return this.#loops.set(dst, [this.#steady(w, list), w.move(w.const(0))]);
      case "next": {
        const [[rows, end], [test]] = [this.#loops.get(list)!, body.usesOf(dst)];
        if (test.op !== "seq") throw new Error("a loop does not test for its end");
        w.move(w.emit("next_row", [end], size), end);
        [test.op, test.args] = ["lt", [w.emit("extent", [rows]), end]];
        return this.#borrow(w, place, { storage: inRow(rows, end, size), at: 0 });
      }
    }
  }
}
