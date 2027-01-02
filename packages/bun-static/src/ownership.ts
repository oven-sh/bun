// Infers what a Rust programmer writes by hand: which values are borrowed, which are moved, and which stay on the stack.

import { mayPassDense, type Instance, type Slot } from "./infer";
import { hasDirective } from "./lower";
import { created, measuredOperands, targets, written, type Plan } from "./plan";
import { contains, type Node } from "./scope";
import { base, dominates, type Block, type Instr } from "./ssa";
import { Tails } from "./tails";
import * as T from "./types";

/** The library reserves all that it goes on to push. */
function followsReserve({ block, args: [list] }: Instr) {
  const blocks = new Set([block]);
  for (const b of blocks) for (const p of b.preds) if (p.reached) blocks.add(p);
  return blocks.values().some(b => b.instrs.some(i => i.op === "reserve" && base(i.args[0]) === base(list)));
}

/** A borrowed value is valid while its `owners` live and none of the storage on its `path` is overwritten. */
interface Loan {
  owners: Set<Instr>;
  path: bigint;
}

interface Body {
  calls: Instr[];
  callees: Set<Instance>;
  callers: Instance[];
}
function withBitsOf(callees: Iterable<Instance>, known: Map<Instance, bigint>, bits: bigint) {
  let last = 0n;
  for (const f of callees) {
    const more = known.get(f)!;
    // Each operation makes a number of thousands of bits.
    if (more && more !== last) bits |= last = more;
  }
  return bits;
}

const NONE = new Set<Instr>();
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
  "mayBeFrozen",
  "state",
  "isDynamic",
  "isRegular",
  "isSparse",
  "direction",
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
  #tails?: Tails;
  get tails() {
    return (this.#tails ??= new Tails(this.plan.owner, this.plan.recursions));
  }
  /** Functions whose result is borrowed from their arguments or from a global. */
  lends = new Map<Instance, bigint>();
  /** Functions that may run below a `catch` or `finally`. In the others, a throw ends the process. */
  guarded = new Set<Instance>();
  throws = new Set<Instance>();
  liveIn = new Map<Block, Set<Instr>>();
  #overwrites = new Map<Instance, bigint>();
  #initializes = new Map<Instance, bigint>();
  #escaping = new Set<Instr | Slot>();
  #bits = new Map<Slot, bigint>();
  #borrow: boolean;
  /** In an open program, the slots that anything stores to. There are too many for a bit each. */
  #changing?: Set<Slot>;

  constructor(public plan: Plan) {
    this.#borrow = !plan.options.without.includes("borrow");
    const { snapshot, roots, entries, globals } = plan.inference;
    if (snapshot.open) {
      for (const f of plan.instances) if (!Object.values(roots).includes(f)) this.guarded.add(f);
      this.#changing = new Set();
      for (const i of plan.owner.keys()) {
        if (i.node?.isFirstStore) continue;
        if (i.op === "gset") this.#changing.add(globals.get(i.x)!);
        for (const [, slot] of written(i)) this.#changing.add(slot);
      }
    }
    this.#guardClosings();
    this.#summarizeAll();
    // The frame may be left before the callee is done.
    for (const i of this.tails.rings) for (const v of i.args) this.#escaping.add(base(v));
    for (const i of plan.options.without.includes("stack") ? [] : plan.owner.keys()) {
      if (!created(i).length || plan.keepers.has(created(i)[0])) continue;
      const [c, other] = created(i);
      if (c.dynamic || other || i.arms.length > 1 || i.op === "typed" || !plan.mayBeOwned(c) || this.#escaping.has(i))
        continue;
      if (i.args.length <= 32 && !targets(i).some(t => this.#escaping.has(t.params[1]!) || t.result.type.cls.length))
        this.onStack.add(i);
    }
    const called = new Set<Instance>([...Object.values(roots), ...entries.values()]);
    for (const instance of plan.instances) {
      for (const i of instance.instrs()) for (const t of targets(i)) called.add(t);
      this.#inferLoans(instance, !called.has(instance));
    }
  }

  /** An error that nothing catches ends the process where it is thrown, unless closing an iterator on its way out runs the program's code. */
  #guardClosings() {
    const cleansUp = (n: Node) => n.finalizer || n.delegate || n.type === "ForOfStatement" || n.kind === "using";
    const known = new Map<Instance, boolean>();
    function runsProgram(i: Instr) {
      return i.dynamic === "runs" || targets(i).some(matters);
    }
    function matters(f: Instance): boolean {
      if (known.has(f)) return known.get(f)!;
      const { prelude, node } = f.fn;
      known.set(f, false);
      const result = prelude ? f.instrs().some(runsProgram) : !f.callee.code!.resume || contains(node, cleansUp);
      return (known.set(f, result), result);
    }
    for (const f of this.plan.instances) {
      if (this.guarded.has(f)) continue;
      const handlers = new Map<Block, boolean>();
      const closes = (handler: Block) =>
        handlers.getOrInsertComputed(handler, () => {
          const blocks = new Set([handler]);
          for (const b of blocks) for (const next of [...b.succs, b.handler]) if (next?.reached) blocks.add(next);
          return blocks.values().some(b => b.instrs.slice(0, b.length).some(runsProgram));
        });
      for (const b of f.blocks) if (!b.guarded && b.handler?.reached) b.guarded = closes(b.handler);
    }
  }

  /** Once `guarded` is known, facts only flow from callees to callers. */
  #summarizeAll() {
    const { instances } = this.plan;
    const bodies = new Map(instances.map(f => [f, this.#survey(f)]));
    for (const [f, { callees }] of bodies) for (const t of callees) bodies.get(t)!.callers.push(f);
    for (const f of this.guarded) for (const t of bodies.get(f)!.callees) this.guarded.add(t);
    const spread = (learns: (f: Instance, body: Body) => boolean) => {
      const pending = new Set(instances);
      for (const f of pending) {
        pending.delete(f);
        if (learns(f, bodies.get(f)!)) for (const caller of bodies.get(f)!.callers) pending.add(caller);
      }
    };
    spread((f, body) => this.#summarizeStores(f, body));
    spread((f, { calls }) => calls.reduce((learns, i) => this.#followOperands(i, f) || learns, false));
    spread(f => {
      if (!this.guarded.has(f) || this.throws.has(f)) return false;
      return (
        f.instrs().some(i => !i.block.handler && this.mayThrow(i) && this.#canRun(i.block)) && !!this.throws.add(f)
      );
    });
  }
  /** Finds what does not depend on its callees. */
  #survey(f: Instance): Body {
    const body: Body = { calls: [], callees: new Set(), callers: [] };
    let overwrites = 0n;
    for (const i of f.instrs()) {
      if (i.op === "const" || i.op === "jmp") continue;
      const [stored, callees] = [this.#stores(i, false), targets(i)];
      if (stored) overwrites |= stored;
      for (const t of callees) (body.callees.add(t), i.block.guarded && this.guarded.add(t));
      callees.length ? body.calls.push(i) : this.#followOperands(i, f);
    }
    this.#overwrites.set(f, overwrites);
    this.#initializes.set(f, overwrites);
    return body;
  }
  #bit(slot: Slot): bigint {
    if (this.#changing)
      return this.#changing.has(slot) && this.plan.isTracked(slot.type) ? 1n << BigInt(slot.id % 251) : 0n;
    if (!this.#bits.has(slot))
      this.#bits.set(slot, this.plan.isTracked(slot.type) ? 1n << BigInt(this.#bits.size) : 0n);
    return this.#bits.get(slot)!;
  }
  #stores(i: Instr, includeInit: boolean): bigint {
    if (i.dynamic === "runs") return -1n;
    let bits = i.op === "gset" ? this.#bit(this.plan.inference.globals.get(i.x)!) : 0n;
    if (i.op !== "push" && i.op !== "swap" && (includeInit || !i.init))
      for (const [, slot] of written(i)) bits |= this.#bit(slot);
    return bits;
  }
  /** Storage whose old value this instruction may drop. */
  #kills(i: Instr): bigint {
    return withBitsOf(targets(i), i.op === "call" ? this.#initializes : this.#overwrites, this.#stores(i, true));
  }
  #summarizeStores(instance: Instance, { callees }: Body): boolean {
    const overwrites = withBitsOf(callees, this.#overwrites, this.#overwrites.get(instance)!);
    let initializes = overwrites;
    if (instance.constructs) for (const i of instance.instrs()) initializes |= this.#kills(i);
    const changed = overwrites !== this.#overwrites.get(instance) || initializes !== this.#initializes.get(instance);
    this.#overwrites.set(instance, overwrites);
    this.#initializes.set(instance, initializes);
    return changed;
  }
  /** Finds those that escape or are taken over. Returns whether that is news about a parameter. */
  #followOperands(i: Instr, instance: Instance): boolean {
    let isNews = false;
    for (let n = 0; n < i.args.length; n++) {
      const operand = i.args[n];
      const v = base(operand);
      const param = v.op === "param" ? instance.params[v.x] : undefined;
      // Nothing else could be on the stack.
      if (!param && !created(v).length) continue;
      if (i.op === "phi" && !i.block.preds[n].taken.has(i.block)) continue;
      if (
        param &&
        this.#borrow &&
        i.op !== "ret" &&
        !this.ownedParams.has(param) &&
        this.consumes(i, n) &&
        this.tracked(operand) &&
        !instance.isNewThis(v)
      )
        isNews = !!this.ownedParams.add(param);
      if (this.#escaping.has(param ?? v)) continue;
      const stays =
        INSPECTS.includes(i.op) ||
        i.op === "keys" ||
        (i.op === "native" &&
          /^(str_join|str_split|text_order|sort_by_difference|array_find|reflect_count|reflect_trim|address_of)$/.test(
            i.x,
          )) ||
        (ACCESSES.includes(i.op) && !n) ||
        i.op === "call" ||
        (i.op === "new" && (n > 0 || !i.arms.some(arm => arm.field)));
      if (stays && !targets(i).some(t => this.#escaping.has(t.params[parameterOf(i, n)]!))) continue;
      this.#escaping.add(param ?? v);
      isNews ||= !!param;
    }
    return isNews;
  }
  /** False inside a handler that nothing throws to. */
  #canRun(b: Block | null): boolean {
    while (b && b.instrs[0].op !== "catch") b = b.idom;
    return !b || b.preds.some(p => p.instrs.slice(0, p.length).some(i => this.mayThrow(i)));
  }

  /** Whether something could catch the error for a full heap. The lists that the library keeps to itself have no way back. */
  #asksForRoom({ op, block, instance }: Instr) {
    return (
      (op === "reserve" || block.guarded || this.guarded.has(instance)) &&
      (!instance.fn.prelude || hasDirective(instance.fn, "use room"))
    );
  }
  /** Whether it throws if an array cannot grow. */
  mayLackRoom(i: Instr) {
    return (
      (i.op === "push" || i.op === "reserve" || i.op === "set") &&
      this.#asksForRoom(i) &&
      !(i.op === "push" && i.instance.fn.prelude && followsReserve(i)) &&
      i.arms.some(
        arm =>
          arm.type.cls[0]?.kind === "array" &&
          (i.op !== "set" ||
            arm.how === "length" ||
            (arm.how === "element" && !arm.safe && mayPassDense(i.args[1].type))),
      )
    );
  }
  mayThrow(i: Instr): boolean {
    if (i.dynamic === "runs" || i.op === "needStack") return true;
    if (i.op === "nonnull") return !!(i.args[0].type.bits & T.NULLISH);
    if (i.op === "callable") return !T.isNever(T.kindPart(i.args[0].type, "function", false));
    if (
      this.plan.recursions.has(i) ||
      measuredOperands(i).length ||
      this.plan.inference.mayGather(i) ||
      this.mayLackRoom(i) ||
      written(i).some(
        ([c]) =>
          c.attributed || (c.dynamic && c.kind === "array") || (c.kind === "typed" && i.op !== "set" && i.op !== "put"),
      )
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
    return this.plan.isTracked(v.type) && !this.isRaw(v);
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
    if (!this.tracked(operand)) return [];
    const owners = this.loans.get(base(operand))?.owners;
    return owners?.size ? [base(operand), ...owners] : [base(operand)];
  }

  /** What a value would be borrowed from, or undefined if it has to be owned. */
  #origin(i: Instr, instance: Instance): { from: Instr[]; path: bigint } | undefined {
    if (i.op === "param") return this.ownedParams.has(instance.params[i.x]!) ? undefined : { from: [], path: 0n };
    if (i.op === "argument") return { from: [], path: 0n };
    if (!this.#borrow || i.dynamic) return;
    if (i.op === "phi") return { from: i.args.filter((_, n) => i.block.preds[n].taken.has(i.block)), path: 0n };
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
      if (arm.how === "element" || arm.field) path |= this.#bit(arm.field ?? c.elements);
      for (const s of arm.steps ?? []) if ("field" in s) path |= this.#bit(s.field);
      if (!arm.target || !this.plan.isTracked(arm.target.result.type)) continue;
      if (!this.lends.has(arm.target)) return;
      path |= this.lends.get(arm.target)!;
    }
    return { from: i.op === "call" ? i.args.filter((_, n) => !this.consumes(i, n)) : [i.args[0]], path };
  }

  /** Starts with everything borrowed, and takes ownership wherever the borrow check fails. */
  #inferLoans(instance: Instance, mayLend: boolean) {
    const { loans } = this;
    const instrs = instance.instrs();
    const origins = new Map<Instr, { from: Instr[]; path: bigint }>();
    for (const i of instrs) {
      const origin = i.op !== "pi" && this.tracked(i) && this.#origin(i, instance);
      if (origin) origins.set(i, { ...origin, from: origin.from.filter(v => this.tracked(v)).map(base) });
    }
    let kills: bigint[] | undefined;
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
        const atRisk = origins.keys().reduce((path, v) => path | loans.get(v)!.path, 0n);
        for (let at = 0; atRisk && at < instrs.length; at++) {
          const i = instrs[at];
          const killed = (kills ??= instrs.map(i => this.#kills(i)))[at];
          if (!killed) continue;
          const during =
            i.dynamic || targets(i).length || !(i.op in STORED_OPERAND)
              ? i.args.filter((a, n) => !this.consumes(i, n) && this.tracked(a))
              : [];
          for (const v of [...i.liveAfter, ...during.map(base)])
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
    const live: Instr[] = [];
    const wanted = this.liveIn.get(to)!;
    for (const v of wanted) if (v.op !== "phi" || v.block !== to) live.push(v);
    for (const phi of to.phis) if (wanted.has(phi)) live.push(...this.needs(phi.args[to.preds.indexOf(b)]));
    return live;
  }
  #liveness(instance: Instance) {
    const blocks = instance.blocks.filter(b => b.reached).reverse();
    for (const b of blocks) this.liveIn.set(b, NONE);
    const pending = new Set(blocks);
    for (let changed = true; changed;) {
      changed = false;
      for (const b of blocks) {
        if (!pending.delete(b)) continue;
        // The sets are shared until they differ.
        let live = NONE;
        let isOwn = false;
        const add = (v: Instr) => {
          if (!live.has(v)) ((live = isOwn ? live : new Set(live)).add(v), (isOwn = true));
        };
        for (const to of b.taken.list())
          if (to.phis.length) this.liveOnEdge(b, to).forEach(add);
          else if (live.size) this.liveIn.get(to)!.forEach(add);
          else live = this.liveIn.get(to)!;
        for (let n = b.length - 1; n >= 0; n--) {
          const i = b.instrs[n];
          i.liveAfter = live;
          isOwn = false;
          if (i.op !== "pi") for (const v of i.args) if (this.tracked(v)) this.needs(v).forEach(add);
          if (live.has(i)) (live = isOwn ? live : new Set(live)).delete(i);
        }
        if (live.size !== this.liveIn.get(b)!.size) for (const p of b.preds) changed = !!pending.add(p);
        this.liveIn.set(b, live);
      }
    }
  }
}
