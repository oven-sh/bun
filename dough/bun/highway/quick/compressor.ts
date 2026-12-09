"use dough";
// What src/highway/brotli_quick.rs puts around the kernels
import { check, hasRoomFor, load32, staleBytes, store32, storeLatin1 } from "dough";
import { WORDS } from "../../brotli/dictionary.ts";
import TABLES from "../../encoders/text/quick-words.txt" with { type: "text" };
import type { Buf } from "../../rust/buf.ts";
import type { D } from "../lanes.ts";
import { newConstants } from "./constants.ts";
import { DICTIONARY, FORMAT, LAST, ROOMY, WORK } from "./layout.ts";
import { close, indexRange, parse } from "./parse.ts";
import { Quick } from "./state.ts";
import { oddBytes } from "./survey.ts";
import { write } from "./write.ts";

type Bytes = Lasting<Uint8Array>;
const NOTHING: Bytes = new Uint8Array(0);
const MIN_BEFORE = 32;
const UNKNOWN_DISTANCE = 0xfffffff0;
let constants = NOTHING;
let spareWork = NOTHING;
let format = NOTHING;

function theFormat(): Bytes {
  if (format.length === 0) {
    format = new Uint8Array(FORMAT);
    storeLatin1(format, 0, TABLES);
    storeLatin1(format, DICTIONARY, WORDS);
  }
  return format;
}

export class QuickCompressor extends Quick {
  /** Nothing during a pause */
  private work: Lasting<Uint8Array> = NOTHING;
  private readonly last: Inline<Uint32Array, 4> = new Uint32Array(4);
  private parsed: usize = 0;

  constructor(last: Lasting<u32[]>, triesWords: boolean, tables: Bytes) {
    super(theFormat());
    for (let i = 0; i < 4; i++) this.last[i] = last[i];
    this.wordCredit = triesWords ? 512 : 0;
    this.tables = tables;
  }

  /** With empty tables. `s` has the fields of `Settings`. */
  configure(s: Lasting<u32[]>): boolean {
    for (let i = 0; i < 3; i++) {
      this.tableBits[i] = s[i];
      this.givenGrams[i] = this.grams[i] = s[3 + i];
      this.postfixBits[i] = s[17 + i];
      this.distanceSymbols[i] = s[21 + i];
      this.distanceSymbolBits[i] = s[24 + i];
    }
    this.tableCount = s[6];
    this.landmarkBits = s[7];
    this.seamBits = s[8];
    this.radius = s[9];
    this.fewMatches = s[10];
    this.repeatGain = s[11];
    this.wordToll = s[12];
    this.joinToll = s[13];
    this.positionBits = s[14];
    this.maxBackward = s[15];
    this.firstWord = s[16];
    this.directCodes = s[20];
    this.maxTrees = s[27];
    this.minInsert = s[28];
    this.haste = s[29];
    this.maxSize = s[30];
    this.shortcuts = s[31];
    this.indexed = this.usedBits = 0;
    for (let i = 0; i < 2 + this.tableCount; i++) {
      this.tableStarts[i + 1] = this.tableStarts[i] + (4 << (i === 0 ? s[7] : i === 1 ? s[8] : s[i - 2])) + 128;
    }
    // What is more than needed is never touched.
    const size = this.mayBeRoomy && this.tableBits[0] === 17 ? this.tableStarts[2] + ROOMY : this.tableStarts[2 + this.tableCount];
    if (size <= this.tables.length) return true;
    this.tables = NOTHING;
    if (!hasRoomFor(size)) return false;
    this.tables = staleBytes(size);
    return true;
  }

  get isPaused(): boolean {
    return this.work.length === 0;
  }

  resume(start: usize): boolean {
    if (spareWork.length === 0) {
      if (!hasRoomFor(WORK)) return false;
      if (constants.length === 0) constants = newConstants();
      spareWork = new Uint8Array(WORK);
      spareWork.set(constants);
    }
    this.work = spareWork;
    spareWork = NOTHING;
    for (let i = 0; i < 4; i++) store32(this.work, LAST + 4 * i, this.last[i]);
    if (this.shortcuts === 2) this.indexed = 0;
    this.covered = this.settledCovered = this.parsed = start;
    return true;
  }

  pause(): void {
    if (this.isPaused) return;
    for (let i = 0; i < 4; i++) this.last[i] = load32(this.work, LAST + 4 * i);
    spareWork = this.work;
    this.work = NOTHING;
  }

  look(origin: usize, dictionaryEnd: usize, base: u64, streamOffset: u32): void {
    this.origin = origin;
    this.dictionaryEnd = dictionaryEnd;
    this.base = base;
    this.streamOffset = streamOffset;
  }

  index(d: D, bytes: Uint8Array, from: usize, end: usize): void {
    const w = this.work;
    check(w.length >= WORK);
    indexRange(d, this, w, bytes, from, end);
  }

  /** Whether a meta-block is ready before `end` */
  parse(d: D, bytes: Uint8Array, end: usize): boolean {
    const w = this.work;
    check(w.length >= WORK);
    this.parsed = parse(d, this, w, bytes, Math.max(this.parsed, MIN_BEFORE), end);
    return this.isReady;
  }

  close(d: D, bytes: Uint8Array, end: usize): void {
    const w = this.work;
    check(w.length >= WORK);
    close(d, this, w, bytes, end);
  }

  /** Whether the meta-block that is ready has commands */
  isCompressible(): boolean {
    return (this.isReady = this.settledCommands !== 0);
  }

  get maxWritten(): usize {
    return 14 * this.settledCommands + 2 * this.settledLiterals + 4224;
  }

  write(d: D, length: usize, out: Pinned<Buf>, position: usize): usize {
    const w = this.work;
    check(w.length >= WORK);
    this.isReady = false;
    const end = write(d, this, w, length, out.room, position);
    out.length = Math.max(out.length, Math.trunc(end / 8) + 1);
    return end;
  }

  forgetDistances(): void {
    for (let i = 0; i < 4; i++) store32(this.work, LAST + 4 * i, UNKNOWN_DISTANCE);
  }
}

export function looksBinary(d: D, bytes: Uint8Array): boolean {
  return oddBytes(d, bytes, 0, bytes.length) >= 10;
}
