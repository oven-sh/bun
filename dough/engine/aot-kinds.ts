"use dough";
import { numberOf, writerOf } from "./aot-customs.ts";
import { writesFirst } from "./foresee-forms.ts";
import * as E from "./index.ts";
import { Op } from "./index.ts";

/** By `Elem`. */
const MAKERS = ["Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "", "Float32Array", "Float64Array"];
const ALIKE = ["subarray", "slice", "fill", "map", "reverse", "sort"];
const ROUNDS = 5;

const enum Sort {
  /** From 1 on: one more than `Elem`. */
  None,
  List = 13,
  Text,
  Several,
  /** So much more for the constructor. */
  Maker,
}

/** Which typed arrays go by which names. */
export class Kinds {
  private readonly all: E.Code[] = [];
  private readonly named = new Map<string, int>();
  private readonly variables = new Map<E.Variable, int>();
  private readonly locals = new Map<E.Code, Uint8Array>();
  private isFound = false;
  private hasAny = false;

  study(code: E.Code): void {
    this.all.push(code);
    this.hasAny ||= code.caches.some(c => typeof c.key === "string" && c.key !== "" && (MAKERS.includes(c.key) || c.key === "Buffer"));
    this.isFound = false;
  }

  /** One more than `Elem`, or 0. */
  expectedAt(code: E.Code, pc: int): int {
    if (!this.hasAny) return 0;
    for (let round = 0; !this.isFound && round < ROUNDS; round++) for (const each of this.all) this.follow(each);
    this.isFound = true;
    const sort = this.sortIn(code, numberOf(code, pc), code.ops[pc + (E.opAt(code, pc) === Op.SetElem ? 1 : 2)]);
    return sort < Sort.List ? sort : 0;
  }

  private both(a: int, b: int): int {
    if (a === Sort.None || a === b || (a === Sort.Maker + Sort.List && b > Sort.Maker)) return b;
    return b === Sort.None || (b === Sort.Maker + Sort.List && a > Sort.Maker) ? a : Sort.Several;
  }

  private note(name: string, sort: int): void {
    if (sort !== Sort.None) this.named.set(name, this.both(this.named.get(name) ?? Sort.None, sort));
  }

  private sortIn(code: E.Code, i: int, r: int): int {
    if (r < code.locals) return this.locals.get(code)?.[r] ?? Sort.None;
    const pc = writerOf(code, i, r, code.locals);
    return pc < 0 ? Sort.None : this.resultOf(code, pc);
  }

  private resultOf(code: E.Code, pc: int): int {
    const { ops } = code, op = E.opAt(code, pc), i = numberOf(code, pc);
    if (op === Op.Mov) return this.sortIn(code, i, ops[pc + 2]);
    if (op === Op.NewArray) return Sort.List;
    if (op === Op.LoadK) return typeof code.constants[ops[pc + 2]] === "string" ? Sort.Text : Sort.None;
    if (op === Op.GetProp || op === Op.GetGlobal) {
      const key = E.textOfKey(code.caches[ops[pc + (op === Op.GetProp ? 3 : 2)]].key);
      if (key === "Array") return Sort.Maker + Sort.List;
      if (key === "Buffer") return Sort.Maker + 1 + E.Elem.U8;
      return key !== "" && MAKERS.includes(key) ? Sort.Maker + 1 + MAKERS.indexOf(key) : (this.named.get("." + key) ?? Sort.None);
    }
    if (op === Op.New) return Math.max(this.sortIn(code, i, ops[pc + 2]) - Sort.Maker, Sort.None);
    if (op === Op.Call || op === Op.CallMethod || op === Op.CallTwin) {
      const name = code.at.calleeNames.get(pc) ?? "", self = op === Op.Call ? Sort.None : this.sortIn(code, i, ops[pc + 3]);
      if (self > Sort.Maker) return name.startsWith("alloc") || name === "from" || name === "of" || name === "concat" ? self - Sort.Maker : Sort.None;
      return self !== Sort.None && ALIKE.includes(name) ? self : (this.named.get("()" + name) ?? Sort.None);
    }
    const v = code.at.uses.get(pc)?.v;
    return v === undefined || !writesFirst(op) ? Sort.None : (this.variables.get(v) ?? Sort.None);
  }

  private follow(code: E.Code): void {
    const { ops, starts } = code;
    if (!this.locals.has(code)) this.locals.set(code, new Uint8Array(code.locals));
    const locals = this.locals.get(code)!;
    for (let r = 0; r < code.parameters && r < locals.length; r++) locals[r] = this.both(locals[r], this.named.get(r + " " + code.name) ?? Sort.None);
    for (let i = 0; i < starts.length; i++) {
      const pc = starts[i], op = E.opAt(code, pc);
      if (writesFirst(op) && ops[pc + 1] < locals.length) locals[ops[pc + 1]] = this.both(locals[ops[pc + 1]], this.resultOf(code, pc));
      if (op === Op.SetProp || E.defines(op)) this.note("." + E.textOfKey(code.caches[ops[pc + 2]].key), this.sortIn(code, i, ops[pc + 3]));
      if (op === Op.SetGlobal) this.note("." + E.textOfKey(code.caches[ops[pc + 1]].key), this.sortIn(code, i, ops[pc + 2]));
      if (op === Op.Return) this.note("()" + code.name, this.sortIn(code, i, ops[pc + 1]));
      const changed = op === Op.Changes ? code.at.changes.get(pc) : undefined;
      if (changed !== undefined) this.variables.set(changed, this.both(this.variables.get(changed) ?? Sort.None, this.sortIn(code, i, ops[pc + 3])));
      if (op !== Op.Call && op !== Op.New && op !== Op.CallMethod && op !== Op.CallTwin) continue;
      const first = pc + (op === Op.Call || op === Op.New ? 3 : 4), name = op === Op.New ? this.nameOfMaker(code, i) : (code.at.calleeNames.get(pc) ?? "");
      for (let k = 0; name !== "" && k < ops[first + 1]; k++) this.note(k + " " + name, this.sortIn(code, i, ops[first] + k));
    }
  }

  private nameOfMaker(code: E.Code, i: int): string {
    const pc = writerOf(code, i, code.ops[code.starts[i] + 2]);
    if (pc < 0) return "";
    const op = E.opAt(code, pc);
    return op === Op.GetProp || op === Op.GetGlobal ? E.textOfKey(code.caches[code.ops[pc + (op === Op.GetProp ? 3 : 2)]].key) : (code.at.uses.get(pc)?.v.name ?? "");
  }
}
