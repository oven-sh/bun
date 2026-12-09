"use dough";
import { check, int, u64, wrapU64 } from "dough";
import { COUNTS, COUNTS_SIZE } from "./layout.ts";
import type { Position } from "./layout.ts";

export type Three = Inline<Uint32Array, 3>;
export type Kind = Int<0, 2>;
export type Table = Int<0, 4>;
export type CountsAt = Int<0, 65535>;
export const LANDMARKS = 0;
/** And then what `join` has tried */
export const SEAMS = 1;
export const FIRST_TABLE = 2;

export class Quick {
  readonly tableBits: Three = new Uint32Array(3);
  readonly givenGrams: Three = new Uint32Array(3);
  readonly grams: Three = new Uint32Array(3);
  tableCount: Int<0, 3> = 0;
  landmarkBits: Int<0, 24> = 0;
  seamBits: Int<0, 24> = 0;
  radius: Int<0, 3> = 0;
  fewMatches: u16 = 0;
  repeatGain: u16 = 0;
  wordToll: u16 = 0;
  joinToll: u16 = 0;
  positionBits: u8 = 0;
  maxBackward: Position = 0;
  firstWord: Position = 0;
  readonly postfixBits: Three = new Uint32Array(3);
  directCodes: u8 = 0;
  readonly distanceSymbols: Three = new Uint32Array(3);
  readonly distanceSymbolBits: Three = new Uint32Array(3);
  maxTrees: u8 = 0;
  minInsert: u16 = 0;
  haste: u16 = 0;
  maxSize: u16 = 0;
  shortcuts: Int<0, 2> = 0;

  origin: Position = 0;
  dictionaryEnd: Position = 0;
  base: u64 = 0n;
  streamOffset: Position = 0;

  tables: Lasting<Uint8Array> = new Uint8Array(0);
  /** Where each table starts, and where the last one ends */
  readonly tableStarts: Inline<Uint32Array, 6> = new Uint32Array(6);

  commands: u16 = 0;
  literals: u16 = 0;
  /** Where the last command ends */
  covered: Position = 0;
  /** Where the meta-block may end */
  settledCommands: u16 = 0;
  settledLiterals: u16 = 0;
  settledCovered: Position = 0;
  /** The last match, which may get longer or be replaced */
  heldStart: u32 = 0;
  heldEnd: u32 = 0;
  heldDistance: u32 = 0;
  isReady = false;
  isBinary = false;
  isSwapped = false;
  isDense = false;
  isFine = false;
  hasSeams = false;
  hasItems = false;
  isPlain = false;
  hashesBinary = false;
  checksAfter: u8 = 0;
  mostMatched: u8 = 0;
  isBarren: u8 = 0;
  leniency: u8 = 0;
  hadContexts: u8 = 0;
  repeatsAfter: u8 = 0;
  literalCost: i32 = 0;
  settledBits: i32 = 0;
  favorite: u32 = 0;
  trust: u32 = 0;
  wordCredit: u32 = 0;
  stride: u32 = 4;
  indexed: u32 = 0;
  kind: Kind = 0;
  usedBits: u8 = 0;
  listed: u16 = 0;
  /** What `repeat` has in common with what it calls */
  gapAt: Position = 0;
  recentLast: u32 = 0;
  recentSecond: u32 = 0;

  constructor(readonly format: Lasting<Uint8Array>) {}

  /** There is one table, which fits in `ROOMY` bytes. */
  get mayBeRoomy(): boolean {
    return this.tableCount === 1 && this.tableBits[0] <= 17;
  }

  table(which: Table): Lasting<Uint8Array> {
    return this.tables.subarray(this.tableStarts[which], this.tableStarts[which + 1]);
  }

  /** Of the counts before and after what is settled */
  get before(): CountsAt {
    return this.isSwapped ? COUNTS : COUNTS + COUNTS_SIZE;
  }

  get after(): CountsAt {
    return this.isSwapped ? COUNTS + COUNTS_SIZE : COUNTS;
  }

  /** A dictionary is past the window. */
  get reach(): Position {
    return this.dictionaryEnd !== 0 ? 0x7fffffff : this.maxBackward;
  }

  positionOf(at: usize): u64 {
    return wrapU64(this.base + u64(at));
  }

  lowPositionOf(at: usize): u32 {
    return int(this.positionOf(at) & 0xffffffffn);
  }

  adapt(): void {
    const less = this.isFine ? Math.max(this.givenGrams[0], 4) - 4 : 0;
    for (let i = 0; i < 3; i++) this.grams[i] = this.givenGrams[i] - less;
  }

  gram(table: Kind): Int<3, 24> {
    const gram = this.grams[table];
    check(gram >= 3 && gram <= 24);
    return gram;
  }
}
