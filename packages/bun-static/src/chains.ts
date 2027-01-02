// Finds where a chain of comparisons with constants leads for each ASCII character, or for each code of one.
// A table then takes the place of the comparisons for those values, and all others go through the chain.

import type { Instance } from "./infer";
import { base, type Block, type Instr } from "./ssa";
import { BOOL, constantOf, within } from "./types";

const TESTS = new Map<string, (a: any, b?: any) => boolean>([
  ["lt", (a, b) => a < b],
  ["le", (a, b) => a <= b],
  ["gt", (a, b) => a > b],
  ["ge", (a, b) => a >= b],
  ["seq", (a, b) => a === b],
  ["leq", (a, b) => a == b],
  ["not", a => !a],
]);
/**
 * How many comparisons a printable character has to be spared on average. They have to outweigh a mispredicted branch,
 * since whether a value is in the table can be much harder to predict than they are.
 */
const LEAST_SAVED = 16;
const MAX_EXITS = 12;
const literalOf = (v: Instr) => (v.type.cls.length ? undefined : constantOf(v.type));
/** Smaller numbers are more likely the members of an enumeration. */
const isCharacter = (v: Instr, x = literalOf(v)?.value) =>
  typeof x === "string" ? x.length === 1 : typeof x === "number" && x >= 9;
const ways = (b: Block) => b.succs.filter(next => b.taken.has(next));

/** An edge that leaves the chain. */
export interface Exit {
  from: Block;
  to: Block;
  codes: number[];
  /** The skipped instructions that later ones may use, in order. Each has its result, unless it is a `pi`. */
  names: [Instr, boolean | undefined][];
}

export class Chains {
  #users?: Map<Instr, Instr[]>;
  #seen = new Set<Block>();
  /** `canSkip` tells whether an instruction comes with no code but its own. */
  constructor(
    private instance: Instance,
    private canSkip: (i: Instr) => boolean,
  ) {}

  #isUsedBeyond(v: Instr, links: Set<Block>): boolean {
    if (!this.#users) {
      this.#users = new Map();
      for (const b of this.instance.blocks)
        for (const i of [...b.phis, ...b.instrs]) for (const a of i.args) this.#users.getOrInsert(a, []).push(i);
    }
    return (this.#users.get(v) ?? []).some(user =>
      user.op === "pi"
        ? !literalOf(user) && this.#isUsedBeyond(user, links)
        : user.op === "phi"
          ? user.args.some((a, n) => a === v && !links.has(user.block.preds[n]))
          : !links.has(user.block),
    );
  }

  /** The chain that starts at the end of `head`, if it is worth a table. The exit with the most codes comes first. */
  at(head: Block) {
    const [condition] = head.instrs.at(-1)!.args;
    const first = condition.op === "not" ? condition.args[0] : condition;
    if (this.#seen.has(head) || !TESTS.has(first.op) || first.block !== head || first.args.length < 2) return;
    const [subject, other] = literalOf(first.args[1]) ? first.args : first.args.toReversed();
    const kind = typeof literalOf(other)?.value;
    if (literalOf(subject) || (kind !== "number" && kind !== "string")) return;

    // The booleans that follow from the subject, and the blocks that compute nothing else and have no other way in.
    const [root, answers, links] = [base(subject), new Set([first, condition]), new Set([head])];
    const roots = new Map<Instr, Instr>();
    const rootOf = (v: Instr): Instr => (v.op === "pi" ? roots.getOrInsertComputed(v, () => rootOf(v.args[0])) : v);
    for (const from of links)
      for (const b of ways(from)) {
        if (links.has(b) || b.length < b.instrs.length || b.preds.some(p => p.handler === b)) continue;
        if (b.id < from.id || b.preds.some(p => p.taken.has(b) && !links.has(p))) continue;
        const own: Instr[] = [];
        const isKnown = (v: Instr) => literalOf(v) || rootOf(v) === root || answers.has(rootOf(v)) || own.includes(v);
        const isIdle = (i: Instr) =>
          i.op === "phi"
            ? within(i.type, BOOL) && i.args.every((a, n) => !b.preds[n].taken.has(b) || isKnown(a)) && own.push(i)
            : TESTS.has(i.op)
              ? i.args.every(isKnown) && own.push(i)
              : i.op === "br"
                ? ways(b).length === 1 || isKnown(i.args[0])
                : /^(pi|const|jmp)$/.test(i.op);
        if (!ways(b).length || ![...b.phis, ...b.instrs].every(i => !i.error && isIdle(i) && this.canSkip(i))) continue;
        links.add(b);
        for (const i of own) answers.add(i);
      }
    const costly = new Set(answers.values().filter(i => !literalOf(i) && i.args.some(a => isCharacter(a))));
    for (const b of links) this.#seen.add(b);
    if (costly.size < LEAST_SAVED) return;

    const above = (from: Block | null) => {
      const blocks: Block[] = [];
      for (let b = from; b && b !== head && links.has(b); b = b.idom) blocks.push(b);
      return blocks.reverse().flatMap(b => [...b.phis, ...b.instrs]);
    };
    const [exits, needed] = [new Map<string, Exit>(), new Map<Block, Instr[]>()];
    let saved = 0;
    for (let code = 0; code < 128; code++) {
      const values = new Map<Instr, any>([[root, kind === "number" ? code : String.fromCharCode(code)]]);
      const valueOf = (v: Instr) => (literalOf(v) ? literalOf(v)!.value : values.get(rootOf(v)));
      let [from, to] = [head, head];
      const inputs = () => to.phis.map(phi => phi.args[to.preds.indexOf(from)]);
      do {
        if (to !== head) inputs().forEach((input, n) => values.set(to.phis[n], valueOf(input)));
        for (const i of to.instrs) {
          if (!answers.has(i)) continue;
          values.set(i, TESTS.get(i.op)!(valueOf(i.args[0]), i.args[1] && valueOf(i.args[1])));
          if (code >= 32 && costly.has(i)) saved++;
        }
        const next = ways((from = to));
        to = next[next.length === 1 || valueOf(from.instrs.at(-1)!.args[0]) ? 0 : 1];
      } while (to !== head && links.has(to));
      // Codes share an exit if nothing that comes later can tell their ways apart.
      const visible = needed.getOrInsertComputed(to, () =>
        above(to.idom).filter(i => answers.has(i) && this.#isUsedBeyond(i, links)),
      );
      const isGiven = (v: Instr) => answers.has(rootOf(v)) && rootOf(v).block !== head;
      const key = [to.id, [...inputs(), ...visible].map(v => (isGiven(v) ? valueOf(v) : v.id))].join();
      const names = () => above(to.phis.length ? from : to.idom).filter(i => i.op === "pi" || answers.has(i));
      exits
        .getOrInsertComputed(key, () => ({ from, to, codes: [], names: names().map(i => [i, values.get(i)]) }))
        .codes.push(code);
      if (exits.size > MAX_EXITS) return;
    }
    if (saved < 96 * LEAST_SAVED) return;
    const sorted = [...exits.values()].sort((a, b) => b.codes.length - a.codes.length);
    return { subject, isText: kind === "string", exits: sorted };
  }
}
