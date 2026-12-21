// Recognizes a new array that a loop goes on to fill. Only its capacity and the order of tests depend on that.

import { original } from "./integers";
import { base, type Block, type Instr } from "./ssa";
import { constantOf } from "./types";

/** Of a literal with the first few elements of an array. */
export function isFilledInLoop(literal: Instr) {
  if (literal.op !== "array" || literal.args.length > 2) return false;
  const { blocks } = literal.instance;
  const appends = (i: Instr) =>
    (i.op === "set" ? !constantOf(i.args[1].type) : i.op === "get" && i.args[1].x === "push") &&
    base(i.args[0]) === literal;
  const fills = (head: Block) =>
    head.preds.some(end => blocks.slice(head.id, end.id + 1).some(b => b.instrs.some(appends)));
  return blocks.slice(literal.block.id + 1).some(fills);
}

/** Of the first store to a new array, at the counter of the only loop in between. */
export function isAppending(store: Instr) {
  const [literal, key] = [base(store.args[0]), original(store.args[1])];
  const counter = key.op === "binary" && /^[-+]$/.test(key.x) ? original(key.args[0]) : key;
  const steps = (v: Instr) => v.op === "binary" && v.x === "+" && v.args[1].x === 1;
  if (
    literal.op !== "array" ||
    literal.args.length > 2 ||
    counter.op !== "phi" ||
    !counter.args.map(original).some(steps)
  )
    return false;
  const { instance, block } = store;
  const first = instance.instrs().find(i => i.op === "set" && base(i.args[0]) === literal);
  const between = instance.blocks.slice(literal.block.id + 1, block.id + 1);
  return first === store && between.filter(head => head.preds.some(end => end.id >= block.id)).length === 1;
}
