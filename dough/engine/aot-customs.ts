"use dough";
import { positionAt, writesFirst } from "./foresee-forms.ts";
import * as E from "./index.ts";
import { Op } from "./index.ts";

/** A function that has so many is not called all the time. */
const FEWEST_PARTS = 6;

export function numberOf(code: E.Code, pc: int): int {
  let low = 0;
  for (let high = code.starts.length - 1; low < high; ) {
    const middle = (low + high) >> 1;
    if (code.starts[middle] < pc) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** It does not look for what has been moved from the registers before `stable`. */
export function writerOf(code: E.Code, i: int, register: int, stable: int = 0): int {
  for (let k = i - 1; k >= 0; k--) {
    const pc = code.starts[k];
    if (code.ops[pc + 1] !== register || !writesFirst(E.opAt(code, pc))) continue;
    return E.opAt(code, pc) === Op.Mov && code.ops[pc + 2] >= stable ? writerOf(code, k, code.ops[pc + 2], stable) : pc;
  }
  return -1;
}

function opOf(code: E.Code, pc: int): Op {
  return pc < 0 ? Op.Loop : E.opAt(code, pc);
}

function isThis(op: Op): boolean {
  return op === Op.This || op === Op.StrictThis || op === Op.SuperCall;
}

function startsInCapitals(name: E.Key): boolean {
  return typeof name === "string" && name !== "" && name.charCodeAt(0) >= 65 && name.charCodeAt(0) <= 90;
}

function seemsToConstruct(code: E.Code): boolean {
  return code.isClass || (code.isConstructor && startsInCapitals(E.keyOfString(code.name)));
}

function usesThis(code: E.Code): boolean {
  return code.pending !== null || code.starts.some(pc => isThis(E.opAt(code, pc)));
}

export class Chained {
  place = 0;
  nearest = 0xffff;
  /** The last one is where it ends. */
  readonly leads: int[] = [];
  constructor(readonly compared: int) {}

  at(place: int): Chained {
    this.place = place;
    return this;
  }
}

function keepsFirstValue(v: E.Variable | undefined): boolean {
  return v?.writes === 1 && !v.isParameter && !v.isElusive && ((!v.scope.allCaptured && !E.watching.isLazy) || v.kind === E.BindingKind.Const);
}

/** What the text of a program suggests about its properties, for code that nobody has seen running. */
export class Customs {
  private readonly inherited = new Set<E.Key>();
  private readonly own = new Set<E.Key>();
  /** What objects get when they are made. */
  private readonly given = new Set<E.Key>();

  private readonly builtIn = new Set<E.Key>();
  private readonly written = new Set<E.Key>();

  private readonly variables = new Map<E.Variable, int>();
  /** Paths, and keys of whatever object, that are assigned again and again. */
  private readonly changingPaths = new Set<string>();
  private readonly changing = new Set<E.Key>();
  private readonly assigned = new Set<E.Key>();

  constructor() {
    const global = E.realm.global;
    for (const name of global.ownKeys()) {
      const holder = global.getOwn(name).value;
      this.builtIn.add(name);
      if (!(holder instanceof E.JSObject) || holder === global) continue;
      for (const key of holder.ownKeys()) this.own.add(key);
      const proto = holder.getOwn("prototype").value;
      if (proto instanceof E.JSObject) for (const key of proto.ownKeys()) this.inherited.add(key);
    }
    for (const key of [...this.own, ...this.inherited]) this.builtIn.add(key);
  }

  /** And the program has no function of that name. */
  isBuiltIn(name: E.Key): boolean {
    return this.builtIn.has(name) && !this.written.has(name);
  }

  study(code: E.Code): void {
    const { ops, starts } = code;
    this.written.add(E.keyOfString(code.name));
    for (let i = 0; i < starts.length; i++) {
      const pc = starts[i];
      const op = E.opAt(code, pc);
      if (op === Op.DefineMethod) this.studyMethod(code, i);
      if (op === Op.SetGlobal) this.noteAssignment(code, code.caches[ops[pc + 1]].key);
      if (op !== Op.SetProp && !E.defines(op)) continue;
      const key = code.caches[ops[pc + 2]].key;
      const holder = writerOf(code, i, ops[pc + 1]);
      const value = writerOf(code, i, ops[pc + 3]);
      const isNew = op === Op.InitProp || (isThis(opOf(code, holder)) && seemsToConstruct(code));
      if (isNew) this.given.add(key);
      if (!isNew && !code.runsOnce) this.noteChange(code, holder, key);
      if (opOf(code, value) === Op.NewClosure) this.written.add(key);
      if (opOf(code, holder) === Op.GetProp && code.caches[ops[holder + 3]].key === "prototype") this.inherited.add(key);
      else if (opOf(code, value) !== Op.NewClosure || isThis(opOf(code, holder))) this.own.add(key);
      else (usesThis(code.functions[positionAt(code, value + 2)]) ? this.inherited : this.own).add(key);
    }
  }

  private noteAssignment(code: E.Code, name: E.Key): void {
    if (!code.runsOnce || this.assigned.has(name)) this.changingPaths.add(E.textOfKey(name));
    this.assigned.add(name);
  }

  private noteChange(code: E.Code, holder: int, key: E.Key): void {
    const path = this.pathAt(code, holder);
    if (path !== "") this.changingPaths.add(path + "." + E.textOfKey(key));
    const reads = (pc: int): boolean => E.opAt(code, pc) === Op.GetProp && code.caches[code.ops[pc + 3]].key === key && this.pathAt(code, pc) === "";
    if (path === "" && opOf(code, holder) !== Op.NewObject && (isThis(opOf(code, holder)) || code.starts.some(reads))) this.changing.add(key);
  }

  /** From a variable that is assigned once to the result of the instruction. */
  private pathAt(code: E.Code, pc: int): string {
    const op = opOf(code, pc);
    if (op === Op.GetGlobal) return E.textOfKey(code.caches[code.ops[pc + 2]].key);
    if (op === Op.GetProp) {
      const key = code.caches[code.ops[pc + 3]].key;
      const before = typeof key !== "string" || key.includes(".") ? "" : this.pathAt(code, writerOf(code, numberOf(code, pc), code.ops[pc + 2]));
      return before === "" ? "" : before + "." + E.textOfKey(key);
    }
    const v = op === Op.GetScoped0 || op === Op.GetScoped1 || op === Op.GetScoped || op === Op.GetImport ? code.at.uses.get(pc)?.v : undefined;
    if (v === undefined || v.writes > 1 || !(v.scope.isSingle || (v.scope.func?.code.functions.length ?? 0) >= FEWEST_PARTS)) return "";
    if (!this.variables.has(v)) this.variables.set(v, this.variables.size);
    return "\0" + String(this.variables.get(v)!);
  }

  steadyPathAt(code: E.Code, pc: int): string {
    if (E.opAt(code, pc) !== Op.GetProp) return "";
    const key = code.caches[code.ops[pc + 3]].key;
    const path = this.changing.has(key) && !startsInCapitals(key) ? "" : this.pathAt(code, pc);
    for (let end = path.length; end > 0; end = path.lastIndexOf(".", end - 1)) if (this.changingPaths.has(path.slice(0, end))) return "";
    return path;
  }

  /** The number of the comparison that ends the case, or -1. */
  private endOfCase(code: E.Code, from: int): int {
    const { ops, starts } = code, op = E.opAt(code, starts[from]);
    if ((op !== Op.GetScoped0 && op !== Op.GetScoped1 && op !== Op.GetScoped) || !keepsFirstValue(code.at.uses.get(starts[from])?.v)) return -1;
    const written: u16[] = [ops[starts[from] + 1]];
    for (let i = from + 1, r = written[0]; r >= code.locals; i++) {
      const pc = starts[i], next = E.opAt(code, pc);
      if (next === Op.JStrictEq) return ops[pc + 2] === r && !written.includes(ops[pc + 1]) ? i : -1;
      if (next === Op.CheckTDZ ? ops[pc + 1] !== r : ops[pc + 2] !== r || this.steadyPathAt(code, pc) === "") return -1;
      written.push((r = ops[pc + 1]));
    }
    return -1;
  }

  chainsIn(code: E.Code): Map<int, Chained> {
    const { ops, starts } = code, all = new Map<int, Chained>();
    for (let i = 0; i < starts.length; i++) {
      let end = this.endOfCase(code, i);
      if (end < 0) continue;
      const first = starts[i], chain = new Chained(ops[starts[end] + 1]);
      for (; end >= 0 && ops[starts[end] + 1] === chain.compared && chain.leads.length < E.LONGEST_CHAIN; end = this.endOfCase(code, i)) {
        const op = E.opAt(code, starts[i]);
        chain.nearest = Math.min(chain.nearest, op === Op.GetScoped ? ops[starts[i] + 2] : op === Op.GetScoped1 ? 1 : 0);
        chain.leads.push(positionAt(code, starts[end] + 3));
        i = end + 1;
      }
      chain.leads.push(starts[i--]);
      if (chain.leads.length > E.SHORTEST_CHAIN) all.set(first, chain);
    }
    return all;
  }

  private studyMethod(code: E.Code, i: int): void {
    const pc = code.starts[i];
    const named = writerOf(code, i, code.ops[pc + 2]);
    const key = opOf(code, named) === Op.LoadK ? code.constants[code.ops[named + 2]] : undefined;
    if (typeof key !== "string") return;
    const isStatic = opOf(code, writerOf(code, i, code.ops[pc + 1])) === Op.NewClass;
    (isStatic ? this.own : this.inherited).add(E.keyOfString(key));
  }

  /** By cache. */
  looksIn(code: E.Code): Map<int, E.Look> {
    const { ops, starts } = code;
    const looks = new Map<int, E.Look>();
    const set = new Set<E.Key>();
    for (let i = 0; i < starts.length; i++) {
      const pc = starts[i];
      const op = E.opAt(code, pc);
      if (op === Op.SetProp) {
        const key = code.caches[ops[pc + 2]].key;
        const holder = opOf(code, writerOf(code, i, ops[pc + 1]));
        const isFresh = holder === Op.NewObject || (isThis(holder) && seemsToConstruct(code));
        if (isFresh ? !set.has(key) : !this.given.has(key) && !this.isRead(code, key)) looks.set(ops[pc + 2], E.Look.Other);
        set.add(key);
      }
      if (op === Op.GetGlobal && !this.changingPaths.has(this.pathAt(code, pc))) looks.set(ops[pc + 2], E.Look.Other);
      if (op === Op.GetLength && isThis(opOf(code, writerOf(code, i, ops[pc + 2])))) looks.set(ops[pc + 3], E.Look.Both);
      if (op !== Op.CallMethod && op !== Op.CallTwin && op !== Op.CallApply && op !== Op.CallSpread) continue;
      const read = writerOf(code, i, ops[pc + 2]);
      if (opOf(code, read) !== Op.GetProp) continue;
      const key = code.caches[ops[read + 3]].key;
      const holder = writerOf(code, starts.indexOf(read), ops[read + 2]);
      if (opOf(code, holder) === Op.GetGlobal && startsInCapitals(code.caches[ops[holder + 2]].key)) continue;
      if (this.inherited.has(key) || !this.own.has(key)) looks.set(ops[read + 3], this.inherited.has(key) && !this.own.has(key) ? E.Look.Other : E.Look.Both);
    }
    return looks;
  }

  private isRead(code: E.Code, key: E.Key): boolean {
    return code.starts.some(pc => E.opAt(code, pc) === Op.GetProp && code.caches[code.ops[pc + 3]].key === key);
  }
}
