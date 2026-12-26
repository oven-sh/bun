// Checks and carries out "owned". The fields of such a struct are hidden fields of its owner, and a reference to it is that owner.
// So a borrow cannot dangle, however long it is kept. No program can tell, since the build fails unless
//
//   1. the struct is moved into its owner: it is new, nothing else has kept it, and nothing uses it afterwards;
//   2. nothing is stored there later;
//   3. every use of a borrow is in sight, and it meets nothing but other borrows of that field, null and undefined.

import { BrokenRule } from "../../signatures";
import type { RegInstr } from "../../ssa";
import { fieldAt, fileAt, isWithin, positionAt, structIn, typeOfStruct, type Owned } from "../annotations";
import { HOLE, idOf, type PartLowering } from "../lower";
import { Code } from "./code";
import type { Body, Types } from "./types";

const [MAX_USES, MAX_DEPTH] = [400, 12];
const isCopy = ({ op }: RegInstr) => op === "mov" || op === "cast";
function keyOf(code: Code, { op, args, x }: RegInstr) {
  const key = op === "get" || (op === "set" && !x) ? code.makerOf(args[1]) : undefined;
  return key?.op === "const" ? key.x : undefined;
}

export class OwnedFields {
  #codes: Map<number, Code>;
  #borrowed = new Map<unknown, Owned>();
  #verdicts = new Map<string, RegInstr | undefined>();
  #faults = new Set<string>();

  /** Leaves a "borrow" for each read, which types.ts follows. */
  constructor(lowerings: PartLowering[]) {
    this.#codes = new Map(lowerings.map(lowering => [idOf(lowering.fn), new Code(lowering)]));
    for (const code of this.#codes.values())
      for (const i of code.instrs) {
        const owned = fileAt(i.node.start).owned?.get(keyOf(code, i));
        if (owned && i.op === "set") this.#refuse(i, owned, "it is assigned to");
        else if (owned)
          code.replace(i).emit("borrow", [i.args[0]], this.#borrowed.getOrInsert(owned.prefix, owned), i.dst);
        if (i.op !== "move") continue;
        const sharer = this.#sharerOf(code, i, i.x, 0);
        if (sharer) this.#refuse(i, i.x, "this value may be shared", sharer);
        code.replace(i).move(i.args[0], i.dst);
      }
    for (const code of this.#codes.values()) code.commit();
  }
  #refuse(at: RegInstr, { rule }: { rule: string }, why: string, cause?: RegInstr | string | null) {
    const start = typeof cause === "string" ? undefined : cause?.node?.start;
    this.#faults.add(`${positionAt(at.node.start)}: ${rule}: ${why}${start ? `, see ${positionAt(start)}` : ""}`);
  }

  /** Why the operand of a "move" or a "ret" need not be the only reference to its object. */
  #sharerOf(code: Code, at: RegInstr, owned: Owned, depth: number): RegInstr | undefined {
    const aliases = new Set([at.args[0]]);
    for (const r of aliases) {
      if (!code.setsOf(r).length || aliases.size > MAX_USES) return at;
      for (const i of code.setsOf(r)) {
        const sharer = isCopy(i) ? void aliases.add(i.args[0]) : this.#sharerOfResult(i, owned, depth);
        if (sharer) return sharer;
      }
    }
    let count = 0;
    for (const r of aliases)
      for (const i of code.usesOf(r)) {
        const isAccess = !i.args.lastIndexOf(r) && fieldAt(structIn(owned.type), keyOf(code, i));
        if (isCopy(i)) aliases.add(i.dst);
        else if (!isAccess && !code.isTest(i) && i.op !== "not" && i.op !== "move" && i.op !== "ret") return i;
        if (++count > MAX_USES || code.isLiveAcross(r, other => other === at, [i])) return i;
      }
  }
  #sharerOfResult(i: RegInstr, owned: Owned, depth: number) {
    if (
      i.op === "packed" ? i.x.room === structIn(owned.type)!.number : i.op === "const" && (i.x == null || i.x === HOLE)
    )
      return;
    const callee = i.op === "call" && this.#codes.get(i.x.known?.id);
    if (!callee || callee.lowering.fn.node.async || callee.lowering.coroutine || depth > MAX_DEPTH) return i;
    const id = `${i.x.known.id} ${owned.type}`;
    if (!this.#verdicts.has(id)) {
      const ends = callee.instrs.filter(({ op }) => op === "ret");
      this.#verdicts.set(id, i).set(id, ends.map(end => this.#sharerOf(callee, end, owned, depth + 1)).find(Boolean));
    }
    return this.#verdicts.get(id);
  }

  finish({ bodies }: Types) {
    for (const body of bodies.values()) {
      for (const b of body.blocks) for (const i of b.instrs) this.#rewrite(body, i);
      body.commit();
    }
    if (this.#faults.size) throw new BrokenRule([...this.#faults].join("\n"));
  }
  #rewrite(body: Body, i: RegInstr) {
    const { op, args, x, dst } = i;
    if (op === "borrow") {
      const [w, { root }] = [body.replace(i), body.slots[dst]];
      if (root.isOpen) this.#refuse(i, x, "it gets out of sight or meets another value", root.own?.cause);
      w.emit("nonnull", args);
      return w.emit("cast", [args[0], w.const(x.rule)], typeOfStruct(x.owner), dst);
    }
    const owned = this.#borrowed.get(body.typeOf(args[0])?.of);
    if (!owned) return;
    if (op === "cast") {
      if (!isWithin(owned.type, x)) this.#refuse(i, { rule: body.keyIn(args[1])! }, "this value has another type");
      i.x = (x & 0xffff) | typeOfStruct(owned.owner);
    } else if (op === "get" || op === "set") {
      const [w, field] = [body.replace(i), fieldAt(owned.owner, owned.prefix + body.keyIn(args[1]))!];
      if (op === "set" && field.isReadOnly) this.#refuse(i, field, "it is assigned to");
      w.emit(op, args.with(1, w.const(field.key)), x, dst);
    }
  }
}
