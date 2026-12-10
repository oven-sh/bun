// Infers what a Rust programmer writes by hand: which values are borrowed, which are moved, and which stay on the stack.

import type { Instance, Slot } from "./infer";
import { created, targets, written, type Plan } from "./plan";
import { base, dominates, type Block, type Instr } from "./ssa";
import * as T from "./types";

/** A borrowed value is valid while its `owners` live and none of the storage on its `path` is overwritten. */
interface Loan {
  owners: Set<Instr>;
  path: bigint;
}

const LOADS = ["get", "load", "at", "gget", "ownValue"];
const CONSTRUCTS = ["object", "array", "closure", "cell", "box"];
const STORED_OPERAND: Record<string, number> = { set: 2, put: 2, push: 1, store: 1, gset: 0, throw: 0 };
const INSPECTS = [
  "pi",
  "keep",
  "nonnull",
  "callable",
  "is",
  "typeof",
  "not",
  "br",
  "seq",
  "leq",
  "instanceof",
  "has",
  "losesKeys",
  "holdsStrings",
  "holdsReferences",
];
const ACCESSES = [
  ...LOADS,
  "set",
  "store",
  "take",
  "push",
  "put",
  "pop",
  "shift",
  "truncate",
  "swap",
  "present",
  "reserve",
];

/** Which parameter of its targets an operand becomes. */
export function parameterOf(i: Instr, operand: number): number {
  return i.op === "call" || i.op === "new" ? operand : [1, 3, 2][operand];
}

export class Ownership {
  loans = new Map<Instr, Loan>();
  onStack = new Set<Instr>();
  ownedParams = new Set<Slot>();
  /** Functions whose result is borrowed from their arguments or from a global. */
  lends = new Map<Instance, bigint>();
  /** Functions that may run below a `catch` or `finally`. In the others, a throw ends the process. */
  guarded = new Set<Instance>();
  throws = new Set<Instance>();
  liveIn = new Map<Block, Set<Instr>>();
  liveAfter = new Map<Instr, Set<Instr>>();
  #overwrites = new Map<Instance, bigint>();
  #initializes = new Map<Instance, bigint>();
  #escaping = new Set<Instr | Slot>();
  #bits = new Map<Slot, bigint>();
  #borrow: boolean;

  constructor(public plan: Plan) {
    this.#borrow = !plan.options.without.includes("borrow");
    const size = () => this.guarded.size + this.throws.size + this.ownedParams.size + this.#escaping.size;
    for (let changed = true; changed;) {
      const before = size();
      changed = plan.instances.map(instance => this.#summarize(instance)).includes(true) || size() !== before;
    }
    for (const i of plan.options.without.includes("stack") ? [] : plan.owner.keys()) {
      const [c, other] = created(i);
      if (!c || other || i.arms.length > 1 || i.op === "typed" || !plan.onHeap(c) || this.#escaping.has(i)) continue;
      if (i.args.length <= 32 && !targets(i).some(t => this.#escaping.has(t.params[1]!) || t.result.type.cls.length))
        this.onStack.add(i);
    }
    const called = new Set<Instance>(Object.values(plan.inference.roots));
    for (const instance of plan.instances) {
      for (const i of instance.instrs()) for (const t of targets(i)) called.add(t);
      this.#inferLoans(instance, !called.has(instance));
    }
  }

  #bit(slot: Slot): bigint {
    if (!this.#bits.has(slot)) this.#bits.set(slot, this.plan.counted(slot.type) ? 1n << BigInt(this.#bits.size) : 0n);
    return this.#bits.get(slot)!;
  }
  /** Storage whose old value this instruction may release. */
  #kills(i: Instr, includeInit = true): bigint {
    let bits = i.op === "gset" ? this.#bit(this.plan.inference.globals.get(i.x)!) : 0n;
    if (i.op !== "push" && i.op !== "swap" && (includeInit || !i.init))
      for (const [, slot] of written(i)) bits |= this.#bit(slot);
    for (const t of targets(i))
      bits |= (includeInit && i.op === "call" ? this.#initializes : this.#overwrites).get(t) ?? 0n;
    return bits;
  }
  #summarize(instance: Instance): boolean {
    let overwrites = 0n;
    let initializes = 0n;
    for (const i of instance.instrs()) {
      overwrites |= this.#kills(i, false);
      if (instance.constructs) initializes |= this.#kills(i);
      if (i.block.guarded || this.guarded.has(instance)) for (const t of targets(i)) this.guarded.add(t);
      if (this.guarded.has(instance) && !i.block.handler && this.mayThrow(i) && this.#canRun(i.block))
        this.throws.add(instance);
      i.args.forEach((operand, n) => {
        if (i.op === "phi" && !i.block.preds[n].taken.has(i.block)) return;
        const v = base(operand);
        const param = v.op === "param" ? instance.params[v.x] : undefined;
        if (
          param &&
          this.#borrow &&
          i.op !== "ret" &&
          this.consumes(i, n) &&
          this.tracked(operand) &&
          !instance.isNewThis(v)
        )
          this.ownedParams.add(param);
        const stays =
          INSPECTS.includes(i.op) ||
          i.op === "keys" ||
          (i.op === "native" && (i.x === "str_join" || i.x === "array_find")) ||
          (ACCESSES.includes(i.op) && !n) ||
          i.op === "call" ||
          (i.op === "new" && (n > 0 || !i.arms.some(arm => arm.field)));
        if (!stays || targets(i).some(t => this.#escaping.has(t.params[parameterOf(i, n)]!)))
          this.#escaping.add(param ?? v);
      });
    }
    initializes |= overwrites;
    const changed = overwrites !== this.#overwrites.get(instance) || initializes !== this.#initializes.get(instance);
    this.#overwrites.set(instance, overwrites);
    this.#initializes.set(instance, initializes);
    return changed;
  }
  /** False inside a handler that nothing throws to. */
  #canRun(b: Block | null): boolean {
    while (b && b.instrs[0].op !== "catch") b = b.idom;
    return !b || b.preds.some(p => p.instrs.slice(0, p.length).some(i => this.mayThrow(i)));
  }

  mayThrow(i: Instr): boolean {
    if (i.op === "nonnull") return !!(i.args[0].type.bits & T.NULLISH);
    if (i.op === "callable") return !T.isNever(T.kindPart(i.args[0].type, "function", false));
    if (
      this.plan.recursions.has(i) ||
      written(i).some(([c]) => c.attributed || (c.kind === "typed" && i.op !== "set" && i.op !== "put"))
    )
      return true;
    if ((i.op === "set" || i.op === "copy") && i.arms.some(arm => arm.how === "computed")) return true;
    return i.op === "throw" || targets(i).some(t => this.throws.has(t));
  }
  /** `this` of a value class in its constructor, which is a pointer to the struct being filled. */
  isRaw(v: Instr) {
    return !!this.plan.valueClass(v.type) && !!this.plan.owner.get(v)?.isNewThis(v);
  }
  tracked(v: Instr) {
    return this.plan.counted(v.type) && !this.isRaw(v);
  }
  isOwned(v: Instr) {
    return v.op !== "pi" && this.tracked(v) && !this.loans.has(v);
  }
  /** Whether the instruction takes over a reference to this operand. */
  consumes(i: Instr, operand: number): boolean {
    if (i.op === "ret") return !this.lends.has(this.plan.owner.get(i)!);
    if (i.op !== "call" && i.op !== "new") return CONSTRUCTS.includes(i.op) || STORED_OPERAND[i.op] === operand;
    return i.arms.length > 0 && i.arms.every(a => this.ownedParams.has(a.target?.params[operand]!));
  }
  /** The values that have to be alive for `operand` to be usable. */
  needs(operand: Instr): Instr[] {
    return this.tracked(operand) ? [base(operand), ...(this.loans.get(base(operand))?.owners ?? [])] : [];
  }

  /** What a value would be borrowed from, or undefined if it has to be owned. */
  #origin(i: Instr, instance: Instance): { from: Instr[]; path: bigint } | undefined {
    if (i.op === "param") return this.ownedParams.has(instance.params[i.x]!) ? undefined : { from: [], path: 0n };
    if (!this.#borrow) return;
    if (i.op === "phi") return { from: i.args.filter((_, n) => i.block.preds[n].taken.has(i.block)), path: 0n };
    if (i.op === "tostring" && T.within(i.args[0].type, T.STRING)) return { from: i.args, path: 0n };
    if (i.op === "gget") return { from: [], path: this.#bit(this.plan.inference.globals.get(i.x)!) };
    if (i.op === "call" ? i.x.region : !LOADS.includes(i.op)) return;
    let path = 0n;
    for (const arm of i.arms) {
      const c = arm.type.cls[0];
      if (arm.how === "trap") continue;
      if (
        arm.how === "computed" ||
        arm.how === "host" ||
        (arm.how === "element" && (!c || (c.kind === "typed" && c.strays)))
      )
        return;
      if (arm.field?.weak || arm.steps?.some(s => "field" in s && s.field.weak)) return;
      if (arm.how === "element" || arm.field) path |= this.#bit(arm.field ?? c.elements);
      for (const s of arm.steps ?? []) if ("field" in s) path |= this.#bit(s.field);
      if (!arm.target || !this.plan.counted(arm.target.result.type)) continue;
      if (!this.lends.has(arm.target)) return;
      path |= this.lends.get(arm.target)!;
    }
    return { from: i.op === "call" ? i.args.filter((_, n) => !this.consumes(i, n)) : [i.args[0]], path };
  }

  /** Starts with everything borrowed, and takes ownership wherever the borrow check fails. */
  #inferLoans(instance: Instance, mayLend: boolean) {
    const { loans } = this;
    const instrs = [...instance.instrs()];
    const origins = new Map<Instr, { from: Instr[]; path: bigint }>();
    for (const i of instrs) {
      const origin = i.op !== "pi" && this.tracked(i) && this.#origin(i, instance);
      if (origin) origins.set(i, { ...origin, from: origin.from.filter(v => this.tracked(v)).map(base) });
    }
    const kills = new Map(instrs.map(i => [i, this.#kills(i)]));
    for (;;) {
      for (const [v, { path }] of origins) loans.set(v, { owners: new Set(), path });
      for (let changed = true; changed;) {
        changed = false;
        for (const [v, { from }] of origins) {
          const loan = loans.get(v)!;
          const [size, path] = [loan.owners.size, loan.path];
          for (const source of from) {
            for (const owner of loans.get(source)?.owners ?? [source]) loan.owners.add(owner);
            loan.path |= loans.get(source)?.path ?? 0n;
          }
          changed ||= size !== loan.owners.size || path !== loan.path;
        }
      }
      const invalid = new Set<Instr>();
      for (const v of origins.keys()) {
        if (v.op !== "phi") continue;
        // An owner inside `try` may not exist yet on the path through the handler.
        const available = (o: Instr) =>
          o.block !== v.block &&
          dominates(o.block, v.block) &&
          (!o.block.handler || dominates(o.block.succs[0], v.block));
        if (![...loans.get(v)!.owners].every(available)) invalid.add(v);
      }
      if (!invalid.size) {
        this.#liveness(instance);
        for (const [i, killed] of kills) {
          if (!killed) continue;
          const during =
            targets(i).length || !(i.op in STORED_OPERAND)
              ? i.args.filter((a, n) => !this.consumes(i, n) && this.tracked(a))
              : [];
          for (const v of [...this.liveAfter.get(i)!, ...during.map(base)])
            if (v !== i && (loans.get(v)?.path ?? 0n) & killed) invalid.add(v);
        }
      }
      if (!invalid.size) break;
      const first = [...invalid].filter(v => !origins.get(v)!.from.some(source => invalid.has(source)));
      const phis = [...invalid].filter(v => v.op === "phi");
      for (const v of first.length ? first : phis) {
        origins.delete(v);
        loans.delete(v);
      }
    }

    const results = instrs.filter(i => i.op === "ret" && this.tracked(i.args[0])).map(i => loans.get(base(i.args[0])));
    if (this.#borrow && mayLend && results.every(loan => loan && !loan.owners.size))
      this.lends.set(
        instance,
        results.reduce((path, loan) => path | loan!.path, 0n),
      );
  }

  /** What is live on the edge from `b` to `to`, the inputs of its phis included. */
  liveOnEdge(b: Block, to: Block): Instr[] {
    const through = [...this.liveIn.get(to)!].filter(v => v.op !== "phi" || v.block !== to);
    const phis = to.phis.filter(phi => this.liveIn.get(to)!.has(phi));
    return [...through, ...phis.flatMap(phi => this.needs(phi.args[to.preds.indexOf(b)]))];
  }
  /** What variables hold during a call that never returns, and so never gets to the next `keep`. */
  #keptPast(b: Block): Instr[] {
    return b.instrs.slice(b.length).flatMap(i => (i.op === "keep" ? i.args.flatMap(v => this.needs(v)) : []));
  }
  #liveness(instance: Instance) {
    const blocks = instance.blocks.filter(b => b.reached).reverse();
    const stuck = new Map(blocks.map(b => [b, this.#keptPast(b)]));
    for (const b of blocks) this.liveIn.set(b, new Set());
    for (let changed = true; changed;) {
      changed = false;
      for (const b of blocks) {
        let live = new Set([...[...b.taken].flatMap(to => this.liveOnEdge(b, to)), ...stuck.get(b)!]);
        for (let n = b.length - 1; n >= 0; n--) {
          const i = b.instrs[n];
          this.liveAfter.set(i, live);
          const used = i.op === "pi" ? [] : i.args.flatMap(a => this.needs(a));
          if (!live.has(i) && used.every(v => live.has(v))) continue;
          live = new Set([...live, ...used]);
          live.delete(i);
        }
        changed ||= live.size !== this.liveIn.get(b)!.size;
        this.liveIn.set(b, live);
      }
    }
  }
}
