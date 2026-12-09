"use dough";
"use on demand";
// The tokens of a block as a table, to get from one decision to the next without a branch
import * as V from "dough";
import { store16 } from "dough";
import { BANDS, BlockType, EXTRA_BITS } from "./tables.ts";

/** A coefficient has 64 decisions: those of the tree for each of three contexts, the two kinds of sign, and the extra bits. */
export const enum Decision {
  Tree = 12,
  SignOfOne = 36,
  SignOfMore,
  Extra,
  /** To this is added what is `Coded`. */
  End = 1024,
}

/** How many coefficients a block has, be they zeros */
export const enum Coded {
  Any = 128,
  MoreThanOne = 64,
  TwoOrThree = 32,
}

/** What there is to know of a block. A macroblock is a list of them. */
export const enum Block {
  /** Where the context is added up, and those of the block below */
  Context,
  Below,
  /** What it adds to that of the next */
  ToNext,
  /** In the order of the rows */
  Index,
  /** A quarter of where its coefficients go */
  Start,
  FirstDecision,
  Type,
  Size = 8,
  /** Where the lists start and end */
  WithY2 = 0,
  WithoutY2 = 25,
  End = 49,
}
export const BLOCKS = new Uint8Array(64 * Block.Size);

/** How far the sign is from the magnitude */
export const TO_SIGN = 64;
/** For each decision two, for a zero and a one: what is added in the lower half, the next decision in the upper */
export const STEPS = new Uint32Array(2 * Decision.End);
/** What it is added to */
export const PLACES = new Uint8Array(Decision.End);
/** Two for each decision, for what follows: the probability if that is fixed, and for those of a tree the node */
const FIXED = new Uint8Array(128), NODES = new Uint8Array(32);

/** Where in a row of blocks the coefficients of its first block go */
const POSITIONS = [0, 1, 16, 32, 17, 2, 3, 18, 33, 48, 49, 34, 19, 35, 50, 51];
/** Where the extra bits of each category start */
const [A, B, C, D, E, F] = [38, 39, 41, 44, 48, 53];
/** Nodes are negative. 64 is the next coefficient. */
const TREE = [
  [0, -1, 0], [65, -2, 1], [36, -3, 1], [-4, -6, 3], [37, -5, 1], [37, 37, 1], [-7, -8, 6], [A, B, 2], [-9, -10, 24], [C, D, 8], [E, F, 32],
];
const probabilities = [128, 128, 159, 165, 145, ...[...EXTRA_BITS].filter(it => it !== 0)];

function endAfter(count: int): int {
  return Decision.End + Coded.Any + (count > 1 ? Coded.MoreThanOne : 0) + (count === 2 || count === 3 ? Coded.TwoOrThree : 0);
}

function step(n: int, decision: int, afterZero: int, afterOne: int, adds: int, place: int): void {
  const at = 64 * n + decision, next = (it: int): int => (n === 15 && it >= 64 ? endAfter(16) : 64 * n + it);
  STEPS[2 * at] = next(afterZero) << 16;
  STEPS[2 * at + 1] = (next(afterOne) << 16) | adds;
  PLACES[at] = POSITIONS[n] + place;
  for (const [i, it] of [afterZero, afterOne].entries())
    if (it >= Decision.SignOfOne && it < 64) FIXED[2 * decision + i] = probabilities[it - Decision.SignOfOne];
}

NODES.fill(128);
NODES[2 * (Decision.Tree - 1)] = 0;
for (const [node, [afterZero, afterOne]] of TREE.entries()) {
  if (afterZero < 0) NODES[2 * node] = -afterZero;
  if (afterOne < 0) NODES[2 * node + 1] = -afterOne;
}
for (let n = 0; n < 16; n++) {
  for (let tree = 0; tree < Decision.SignOfOne; tree += Decision.Tree) {
    const placed = (it: int): int => (it < 0 ? tree - it : it);
    for (const [node, [zero, one, adds]] of TREE.entries()) step(n, tree + node, placed(zero), placed(one), adds, 0);
    STEPS[2 * (64 * n + tree)] = endAfter(n) << 16;
  }
  step(n, Decision.SignOfOne, 64 + Decision.Tree, 64 + Decision.Tree, 0xffff, TO_SIGN);
  step(n, Decision.SignOfMore, 64 + 2 * Decision.Tree, 64 + 2 * Decision.Tree, 0xffff, TO_SIGN);
  for (const [first, end] of [[A, B], [B, C], [C, D], [D, E], [E, F], [F, 64]])
    for (let i = first; i < end; i++) step(n, i, i + 1 < end ? i + 1 : 37, i + 1 < end ? i + 1 : 37, 1 << (end - 1 - i), 0);
}

let listed = 0;
/** `side` by `side` blocks */
function list(type: BlockType, side: int, context: int, index: int): void {
  for (let i = 0; i < side * side; i++, listed += Block.Size) {
    const x = i % side, y = Math.trunc(i / side), at = index + 4 * y + x;
    BLOCKS[listed + Block.Context] = context + i;
    BLOCKS[listed + Block.Below] = y + 1 < side ? context + i + side : 31;
    BLOCKS[listed + Block.ToNext] = x + 1 < side ? Decision.Tree : 0;
    BLOCKS[listed + Block.Index] = at;
    BLOCKS[listed + Block.Start] = 32 * (at >> 2) + (at & 3);
    BLOCKS[listed + Block.FirstDecision] = type === BlockType.LumaWithoutDc ? 64 : 0;
    BLOCKS[listed + Block.Type] = type;
  }
}
list(BlockType.Y2, 1, 24, 24);
for (const type of [BlockType.LumaWithoutDc, BlockType.LumaWithDc]) {
  list(type, 4, 0, 0);
  list(BlockType.Chroma, 2, 16, 16);
  list(BlockType.Chroma, 2, 20, 18);
}

/**
 * For each type of block and each decision, the probabilities of the two that may follow. The last place of a tree has that of its root.
 * `byBand` has five bytes to spare.
 */
export function pairsOf(byBand: Uint8Array): Lasting<Uint8Array> {
  const d = V.simd128(), pairs = new Uint8Array(4 * 2 * Decision.End);
  for (let i = 0; i < 64; i++) {
    const trees = 264 * (i >> 4) + 33 * BANDS[i & 15], next = 264 * (i >> 4) + 33 * BANDS[(i & 15) + 1], at = 128 * i;
    for (const context of [0, 1, 2] as const) {
      const tree = V.load(d, byBand, trees + 11 * context);
      for (const half of [0, 16] as const)
        V.store(pairs, at + 24 * context + half, V.or(V.shuffle(tree, V.load(d, NODES, half)), V.load(d, FIXED, 24 * context + half)));
      pairs[at + 24 * context + 2] = byBand[next + 1];
    }
    for (const rest of [80, 96, 112] as const) V.store(pairs, at + rest, V.load(d, FIXED, rest));
    store16(pairs, at + 2 * Decision.SignOfOne, 257 * byBand[next + 11]);
    store16(pairs, at + 2 * Decision.SignOfMore, 257 * byBand[next + 22]);
  }
  return pairs;
}
