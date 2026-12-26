// Guesses which functions and which kinds of arrays a dynamic value may be. It takes all properties of one name for one
// variable, and ignores computed keys and what the built-ins pass on. So code that goes by a guess has to test it.

import { keyOf, type Class, type Instance } from "../infer";
import { parameterOf } from "../ownership";
import { targets, type Plan } from "../plan";
import type { Node } from "../scope";
import type { Key } from "../snapshot";
import { base, type Instr } from "../ssa";
import type { OpenInference } from "./infer";
import { RECEIVER } from "./lower";

/** A variable that has as many takes no further function. */
const MAX_FUNCTIONS = 32;
const MAKES_VIEW = /^(alloc\w*|from|concat)$/;
const KEEPS_KIND = /^(slice|subarray|fill|reverse)$/;

class Variable {
  /** Classes of arrays, and those that `entries` has functions under. */
  values = new Set<Class>();
  readers: (Variable | ((value: Class) => void))[] = [];
}

/** The name of the property that a function seems to be the getter of. */
function gottenKey({ parent: member }: Node): Key | undefined {
  if (!member?.key || member.computed) return;
  const [name, { callee, arguments: given }] = [member.key.name ?? member.key.value, member.parent.parent];
  if (member.kind === "get" || callee?.name === "__export") return name;
  if (name === "get" && given?.[2] === member.parent) return given[1].value;
}

export class Flow {
  /** An instruction that makes each of those that are closures. */
  closures = new Map<Class, Instr>();
  #getters = new Map<Key, Set<Class>>();
  /** By instruction, slot, global variable or key. */
  #variables = new Map<unknown, Variable>();
  #arguments = new Map<Instance, Instr[]>();
  #views = new Map<Class | undefined, Class>();
  #pending: [Variable, Class][] = [];
  #inference: OpenInference;

  constructor(plan: Plan) {
    const { snapshot, objects, codes, any } = (this.#inference = plan.inference as OpenInference);
    for (const c of any.cls.filter(c => c.kind === "typed")) {
      const maker = snapshot.properties(c.proto).get("constructor")?.value;
      if (typeof maker !== "function") continue;
      this.#views.set(codes.get(maker), c);
      for (const [key, d] of snapshot.properties(maker))
        if (MAKES_VIEW.test(String(key))) this.#views.set(codes.get(d.value), c);
    }
    for (const [o, c] of objects)
      for (const [key, d] of c.kind === "object" || c.kind === "function" ? snapshot.properties(o) : [])
        if ("value" in d) this.#addConstant(key, d.value);
        else if (codes.has(d.get)) this.#addGetter(key, codes.get(d.get)!);
    for (const f of plan.instances) if (!f.fn.prelude) for (const i of f.instrs()) this.#follow(i, f);
    for (let next; (next = this.#pending.pop());)
      for (const reader of next[0].readers) reader instanceof Variable ? this.#add(reader, next[1]) : reader(next[1]);
  }

  #valuesOf = (v: Instr) => [...(this.#variables.get(base(v))?.values ?? [])];
  functions = (v: Instr) => this.#valuesOf(v).filter(c => c.code);
  arrays = (v: Instr) => this.#valuesOf(v).filter(c => c.indexed);
  getters = (key: Key) => [...(this.#getters.get(key) ?? [])];

  #of = (holder: unknown) => this.#variables.getOrInsertComputed(holder, () => new Variable());
  #add(to: Variable, value: Class) {
    if (to.values.has(value) || (value.code && to.values.size >= MAX_FUNCTIONS)) return;
    to.values.add(value);
    this.#pending.push([to, value]);
  }
  #addConstant(holder: unknown, value: unknown) {
    const { codes, objects } = this.#inference;
    const c = codes.get(value) ?? objects.get(value);
    if (c && (codes.has(value) || (c.dynamic && c.indexed))) this.#add(this.#of(holder), c);
  }
  #addGetter(key: Key, c: Class) {
    this.#getters.getOrInsert(key, new Set()).add(c);
    this.#link(this.#inference.entries.get(c)!.result, key);
  }
  #link(from: unknown, to: unknown) {
    const [source, reader] = [this.#of(from), this.#of(to)];
    source.readers.push(reader);
    for (const value of source.values) this.#add(reader, value);
  }
  #pass(v: Instr | undefined, to: unknown) {
    if (v?.type.cls[0]?.dynamic && to !== undefined) this.#link(base(v), to);
  }
  #store(key: Key | undefined, v: Instr) {
    if (key === undefined || (v.op === "closure" && gottenKey(v.x.code.fn.node) !== undefined)) return;
    this.#pass(v, key);
  }
  #follow(i: Instr, f: Instance) {
    const { cls, only } = i.type;
    const take = (from: unknown) => cls[0]?.dynamic && from !== undefined && this.#link(from, i);
    if (only !== undefined) this.#addConstant(i, only);
    else if (cls.length <= 3) for (const c of cls) if (c.dynamic && c.indexed) this.#add(this.#of(i), c);
    for (const callee of targets(i)) {
      if (callee.fn.prelude) continue;
      i.args.forEach((v, n) => this.#pass(v, callee.params[parameterOf(i, n)]));
      take(callee.result);
    }
    switch (i.op) {
      case "phi":
        return i.args.forEach(v => this.#pass(v, i));
      case "param":
        return take(f.params[i.x]);
      case "argument":
        return this.#arguments.getOrInsert(f, []).push(i);
      case "ret":
        return this.#pass(i.args[0], f.result);
      case "gget":
        return (this.#addConstant(i, i.x.value), take(i.x));
      case "gset":
        return this.#pass(i.args[0], i.x);
      case "load":
      case "take":
        return i.arms.forEach(arm => take(arm.field));
      case "store":
        return i.arms.forEach(arm => this.#pass(i.args[1], arm.field));
      case "get":
        return take(keyOf(i.args[1]));
      case "native":
      case "set":
        return (i.op === "set" || i.x === "dyn_member") && this.#store(keyOf(i.args[1]), i.args[2]);
      case "object":
        return i.args.forEach((v, n) => this.#store(i.x.keys[n], v));
      case "closure":
        if (i.dynamic && !i.x.code.resume) {
          const [c, key] = [this.#inference.codes.get(i)!, gottenKey(i.x.code.fn.node)];
          this.closures.set(c, i);
          this.#add(this.#of(i), c);
          if (key !== undefined) this.#addGetter(key, c);
        }
      case "cell":
        return i.args.forEach((v, n) => this.#pass(v, i.cls?.fields.get(i.x.keys[n])));
      case "call":
      case "new":
        if (KEEPS_KIND.test(i.node?.callee?.property?.name)) this.#pass(i.args[1], i);
        this.#of(base(i.args[0])).readers.push(c => this.#call(i, c));
    }
  }
  #call(i: Instr, c: Class) {
    if (this.#views.has(c)) this.#add(this.#of(i), this.#views.get(c)!);
    const entry = this.#inference.entries.get(c);
    if (!entry || entry.fn.prelude || !i.dynamic) return;
    this.#link(entry.result, i);
    for (const to of i.x.spread ? [] : this.#arguments.get(entry)!)
      if (to.x >= 0 || (to.x === RECEIVER && i.op === "call")) this.#pass(i.args[to.x < 0 ? 1 : to.x + 2], to);
  }
}
