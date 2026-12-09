"use dough";
// The modes that get the least distortion for their rate, from webp/lossy/encoder/{luma,chroma,candidates,memo}.rs
import * as V from "dough";
import { load32, load64, requires, store32 } from "dough";
import type { Cpu } from "dough";
import { bitCost, CHROMA_MODE_COSTS, Costs, FLATNESS_PENALTY, IS_FLAT, LUMA_MODE_COSTS } from "./costs.ts";
import { CHEAPEST_MODE, SUBBLOCK_MODE_COSTS } from "./costs.ts";
import { Quad, Slot } from "./quads.ts";
import { isSame } from "./segments.ts";
import type { Coding } from "./segments.ts";
import { BlockType } from "./tables.ts";
import { Residual } from "./tokens.ts";
import { Edge, Outcome, placeOf, SUBBLOCK_SLOT, Trials, Work, Y2_SLOT } from "./trials.ts";

/** What luma or chroma leaves to the macroblock below, or to the one on the right. All zero outside of the picture */
export const enum Border {
  /** From the left, or from the bottom */
  Samples = 0,
  /** Of luma, for the blocks along it */
  Modes = 16,
  /** Of the last macroblock in this direction that has such a block */
  Y2NonZero = 20,
  /** Of chroma: those of quantizing the DC of the blocks along it */
  Errors = 16,
  NonZero = 32,
  IsThere = 36,
  Size = 48,
}

/** Two borders, then the samples above on the left and on the right */
export const enum Around {
  Above = 0,
  Left = 48,
  AboveLeft = 96,
  AboveRight = 112,
  Size = 128,
}

const HIGHEST = 2 ** 52;

abstract class Choice {
  mode: u8 = 0;
  modeCost: int = 0;
  readonly residuals: Inline<Uint16Array, 544> = new Uint16Array(544);
  readonly bottom: Inline<Uint8Array, 48> = new Uint8Array(48);
  readonly right: Inline<Uint8Array, 48> = new Uint8Array(48);
  /** Where a picture is flat or repeats itself, the same thing need not be worked out again. */
  private samples: Lasting<Uint8Array> | null = null;
  private readonly around: Inline<Uint8Array, 128> = new Uint8Array(128);

  constructor(
    protected readonly coding: Coding,
    protected readonly costs: Costs,
    protected readonly trials: Trials,
  ) {
    this.bottom[Border.IsThere] = this.right[Border.IsThere] = 1;
  }

  forget(): void {
    this.samples = null;
  }

  protected isKnown(samples: Lasting<Uint8Array>, around: Uint8Array): boolean {
    if (this.samples !== null && isSame(around, this.around) && isSame(samples, this.samples)) return true;
    this.samples = samples;
    this.around.set(around);
    return false;
  }

  protected setEdges<W extends Width>(d: Cpu<W>, around: Uint8Array, isChroma: boolean): void {
    "use inline";
    const at = (where: Around): u8x16 => V.load(V.at128(d), around, where);
    const has = (where: Around): boolean => around[where + Border.IsThere] !== 0;
    this.trials.edges.set(d, at(Around.Above), has(Around.Above), at(Around.Left), has(Around.Left), at(Around.AboveLeft), isChroma);
  }

  protected keep<W extends Width>(wide: Cpu<W>, work: Uint8Array, block: Int<0, 16>, at: Int<0, 9272>): void {
    "use inline";
    const d = V.at128(wide), to = Residual.Size * block;
    const own = V.or(V.u8x16(0, 1, 4, 5, 8, 9, 12, 13, 0, 1, 4, 5, 8, 9, 12, 13), V.splat8(d, (at >> 2) & 2));
    const row = (y: u8): u64x2 => V.as64(V.shuffle(V.load(d, work, (at & ~8) + 64 * y), own));
    V.store(this.residuals, to, V.as16(V.zipLow(row(0), row(1))));
    V.store(this.residuals, to + 8, V.as16(V.zipLow(row(2), row(3))));
    V.store(this.residuals, to + Residual.Symbols, V.as16(V.u64x2(load64(work, at + Slot.Symbols), load64(work, at + Slot.Symbols + 64))));
    this.residuals[to + Residual.End] = work[at + Slot.Ends] & ~IS_FLAT;
  }

  protected isUsed(block: u8): u8 {
    return this.residuals[Residual.Size * block + Residual.End] >= 4 ? 1 : 0;
  }

  /** With each of the four modes of a whole macroblock */
  protected addCosts(type: BlockType, work: Uint8Array, block: u8, isSaturated: boolean): void {
    "use inline";
    const costs = this.costs;
    costs.add(type, work, placeOf(block, 0), 0, 4, mode => costs.rates[mode & 3]);
    if (isSaturated) costs.addExcess(work, placeOf(block, 0), 0, 4);
  }
}

export class Luma extends Choice {
  isWhole = true;
  readonly modes: Inline<Uint8Array, 16> = new Uint8Array(16);
  /** The biggest step between blocks that have nothing but a DC */
  step: u16 = 0;

  /** The score that subblocks have to beat */
  private findWhole<W extends Width>(wide: Cpu<W>, samples: Uint8Array, isSaturated: boolean): int {
    const { coding, trials } = this, work = trials.work, rates = this.costs.rates, d = V.at128(wide), first = V.splat8(d, samples[0]);
    requires(work.length >= Work.Size && samples.length >= 256);
    const outcome = (what: Outcome, mode: u8): u32 => load32(work, placeOf(Y2_SLOT, mode) + what);
    let apart = V.splat8(d, 0), best: int = HIGHEST, score: int = 0, bestError: int = 0;
    for (let mode = 0; mode < 4; mode++) rates[mode] = LUMA_MODE_COSTS[mode];
    this.addCosts(BlockType.Y2, work, Y2_SLOT, trials.isY2Saturated);
    for (let block = 0; block < 16; block++) {
      this.addCosts(BlockType.LumaWithoutDc, work, block, isSaturated);
      apart = V.or(apart, V.xor(V.load(d, samples, 16 * block), first));
    }
    let isFlat = V.isZero(apart);
    for (let mode = 0; mode < 4; mode++) {
      isFlat &&= outcome(Outcome.AcCount, mode) === 0;
      const factor = isFlat ? 2 : 1, error = factor * outcome(Outcome.Error, mode);
      const distortion = 256 * (error + factor * ((Math.imul(coding.textureLambda, outcome(Outcome.Texture, mode)) + 128) >> 8));
      if (rates[mode] * coding.lumaLambda + distortion >= best) continue;
      best = rates[mode] * coding.lumaLambda + distortion;
      score = rates[mode] * coding.modeLambda + distortion;
      bestError = error;
      this.mode = mode;
    }
    this.keep(wide, work, 16, placeOf(Y2_SLOT, this.mode));
    const level = (i: u8): u16 => Math.min(this.residuals[512 + i], (65536 - this.residuals[512 + i]) & 0xffff);
    const isBlocky = bestError > coding.leastDistortion && outcome(Outcome.AcCount, this.mode) === 0;
    this.step = isBlocky ? Math.max(level(1), Math.max(level(4), level(5))) : 0;
    return score;
  }

  private takeWhole<W extends Width>(d: Cpu<W>): void {
    const mode = this.mode, work = this.trials.work;
    requires(work.length >= Work.Size);
    this.modeCost = LUMA_MODE_COSTS[mode];
    this.modes.fill(mode);
    for (let block = 0; block < 16; block++) this.keep(d, work, block, placeOf(block, mode));
    for (let i = 0; i < 4; i++) {
      store32(this.bottom, 4 * i, load32(work, placeOf(12 + i, mode) + Slot.Edges));
      store32(this.right, 4 * i, load32(work, placeOf(15 - 4 * i, mode) + Slot.Edges + 3));
    }
    this.bottom[Border.Y2NonZero] = this.right[Border.Y2NonZero] = this.isUsed(16);
  }

  /** Whether that is better. `bottom` has the modes and the flags of the blocks above those that are next. */
  private trySubblocks<W extends Width, H extends Width>(d: Cpu<W>, half: Cpu<H>, around: Uint8Array, toBeat: int, most: int): boolean {
    const { coding, costs, trials, bottom, right } = this, { work, edges } = trials, rates = costs.rates, lambda = coding.subblockLambda;
    const ofSaying = bitCost(false, 145), narrow = V.at128(d), modeCosts = SUBBLOCK_MODE_COSTS;
    requires(work.length >= Work.Size && around.length >= Around.Size && modeCosts.length >= 3232);
    // Both include the least that the remaining blocks are going to add.
    let modesCost: int = 16 * CHEAPEST_MODE, score: int = (ofSaying + modesCost) * coding.modeLambda;
    V.store(work, Work.Above + 8, V.load(narrow, edges.samples, 0));
    V.store(work, Work.Left, V.load(narrow, edges.samples, 16));
    for (let y = 0; y < 4; y++) {
      work[Work.Above + 32 * y + 7] = y === 0 ? edges.corner : edges.samples[32 - 4 * y];
      store32(work, Work.Above + 32 * y + 24, load32(around, Around.AboveRight));
    }
    store32(bottom, Border.Modes, load32(around, Border.Modes));
    store32(bottom, Border.NonZero, load32(around, Border.NonZero));
    for (let y = 0; y < 4; y++) {
      let left: Int<3, 13068> = Work.Left + 12 - 4 * y;
      let leftMode = around[Around.Left + Border.Modes + y], leftIsUsed = around[Around.Left + Border.NonZero + y];
      for (let x = 0; x < 4; x++) {
        if (score >= toBeat || modesCost > most) return false;
        const above = Work.Above + 32 * y + 4 * x + 7, block = 4 * y + x, context = (bottom[Border.NonZero + x] + leftIsUsed) & 3;
        const from = 32 * Math.min(10 * bottom[Border.Modes + x] + leftMode, 99);
        const forStraight = Edge.of(half, work, above, left), forDiagonals = Edge.of(d, work, above, left);
        /** 16 times the lowest score, plus the mode */
        const bestOf = (first: Int<0, 4>, count: Int<4, 6>, isSaturated: boolean): int => {
          "use inline";
          costs.add(BlockType.LumaWithDc, work, placeOf(SUBBLOCK_SLOT, first), first, count, mode => modeCosts[from + mode]);
          if (isSaturated) costs.addExcess(work, placeOf(SUBBLOCK_SLOT, first), first, count);
          const of = (mode: u8): int => 16 * (rates[mode] * lambda + load32(work, placeOf(SUBBLOCK_SLOT, mode) + Outcome.Error)) + mode;
          const four = Math.min(Math.min(of(first), of(first + 1)), Math.min(of(first + 2), of(first + 3)));
          return count === 4 ? four : Math.min(four, Math.min(of(8), of(9)));
        };
        const isSaturated = trials.subblock(half, work, 0, pair => forStraight.predict(half, pair), context, block, coding);
        // What is not flat costs more than the penalty for the signs alone.
        const used = costs.used[context], empty = Math.min(costs.empty[context], used);
        const least = trials.predictDiagonals(d, work, forDiagonals, block, modeCosts, from + 16, lambda, (used - empty) * lambda);
        let best = bestOf(0, 4, isSaturated);
        if (best >= 16 * (least + (FLATNESS_PENALTY + empty) * lambda + 1)) {
          const kept = (pair: u8): Quad<W> => Quad.load(d, work, placeOf(SUBBLOCK_SLOT, 2 * pair) + Slot.Prediction);
          best = Math.min(best, bestOf(4, 6, trials.subblock(d, work, 2, kept, context, block, coding)));
        }
        const mode = best & 15, at = placeOf(SUBBLOCK_SLOT, mode);
        score += load32(work, at + Outcome.Error) + (rates[mode] - CHEAPEST_MODE) * coding.modeLambda;
        modesCost += modeCosts[from + mode] - CHEAPEST_MODE;
        this.keep(d, work, block, at);
        left = at + Slot.Edges + 3;
        store32(work, above + 33, load32(work, at + Slot.Edges));
        this.modes[block] = bottom[Border.Modes + x] = leftMode = mode;
        bottom[Border.NonZero + x] = leftIsUsed = (work[at + Slot.Ends] & 0x7c) !== 0 ? 1 : 0;
      }
      store32(right, 12 - 4 * y, load32(work, left));
    }
    V.store(bottom, 0, V.load(narrow, work, Work.Above + 136));
    this.modeCost = modesCost + ofSaying;
    return score < toBeat && modesCost <= most;
  }

  make<W extends Width, H extends Width>(d: Cpu<W>, half: Cpu<H>, samples: Lasting<Uint8Array>, around: Uint8Array, most: int): void {
    if (this.isKnown(samples, around)) return;
    const { bottom, right } = this, y2Above = around[Border.Y2NonZero], y2Left = around[Around.Left + Border.Y2NonZero];
    const [above, left] = [load32(around, Border.NonZero), load32(around, Around.Left + Border.NonZero)];
    this.setEdges(d, around, false);
    const toBeat = this.findWhole(d, samples, this.trials.luma(d, half, samples, this.coding, above, left, (y2Above + y2Left) & 3));
    this.isWhole = !this.trySubblocks(d, half, around, toBeat, most);
    [bottom[Border.Y2NonZero], right[Border.Y2NonZero]] = [y2Above, y2Left];
    if (this.isWhole) this.takeWhole(d);
    for (let i = 0; i < 4; i++) {
      [bottom[Border.Modes + i], right[Border.Modes + i]] = [this.modes[12 + i], this.modes[4 * i + 3]];
      [bottom[Border.NonZero + i], right[Border.NonZero + i]] = [this.isUsed(12 + i), this.isUsed(4 * i + 3)];
    }
  }
}

export class Chroma extends Choice {
  make<W extends Width, H extends Width>(d: Cpu<W>, half: Cpu<H>, samples: Lasting<Uint8Array>, around: Uint8Array): void {
    if (this.isKnown(samples, around)) return;
    const { coding, trials, bottom, right } = this, rates = this.costs.rates, work = trials.work;
    requires(work.length >= Work.Size);
    const [above, left] = [load32(around, Border.NonZero), load32(around, Around.Left + Border.NonZero)];
    this.setEdges(d, around, true);
    const isSaturated = trials.chroma(d, half, samples, coding, above, left, around.subarray(Border.Errors));
    let best: int = HIGHEST;
    for (let mode = 0; mode < 4; mode++) rates[mode] = CHROMA_MODE_COSTS[mode];
    for (let block = 0; block < 8; block++) this.addCosts(BlockType.Chroma, work, block, isSaturated);
    for (let mode = 0; mode < 4; mode++) {
      const at = placeOf(Y2_SLOT, mode), rate = rates[mode] + (mode !== 0 && work[at + Outcome.AcCount] <= 2 ? 8 * FLATNESS_PENALTY : 0);
      const score = rate * coding.chromaLambda + 256 * load32(work, at + Outcome.Error);
      if (score < best) [best, this.mode] = [score, mode];
    }
    const mode = this.mode & 3;
    const pass = (to: Uint8Array, i: u8, error: int): void => store32(to, Border.Errors + 4 * i, (error & 0xffff) * 0x10001);
    this.modeCost = CHROMA_MODE_COSTS[mode];
    for (let block = 0; block < 8; block++) this.keep(d, work, block, placeOf(block, mode));
    for (let i = 0; i < 4; i++) {
      const at = 8 * (mode >> 1) + 2 * (i & 1) + (mode & 1), last = trials.dcErrors[16 + at], below = 2 + 2 * (i & 2) + (i & 1);
      pass(bottom, i, i < 2 ? trials.dcErrors[at + 4] : last - ((3 * last) >> 2));
      pass(right, i, i < 2 ? trials.dcErrors[at] : (3 * last) >> 2);
      store32(bottom, 4 * i, load32(work, placeOf(below, mode) + Slot.Edges));
      store32(right, 4 * i, load32(work, placeOf(2 * (i ^ 1) + 1, mode) + Slot.Edges + 3));
      [bottom[Border.NonZero + i], right[Border.NonZero + i]] = [this.isUsed(below), this.isUsed(2 * i + 1)];
    }
  }
}
