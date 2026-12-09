// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import type { D } from "../highway/lanes.ts";
import { QuickCompressor } from "../highway/quick/compressor.ts";
import { BrotliQuickInput } from "./records.ts";
import { Settings, ThrownAllocError } from "./records-3.ts";

export function compressorConfigure(cpu: D, compressor: Ref<QuickCompressor>, s: Pinned<Settings>): void {
  const x = s.tableBits;
  const x2 = s.grams;
  const x3 = s.postfixBits;
  const x4 = s.distanceSymbols;
  const x5 = s.distanceSymbolBits;
  const a = x[0];
  const b = x[1];
  const c = x[2];
  const e = x2[0];
  const f = x2[1];
  const g = x2[2];
  const h = x3[0];
  const i = x3[1];
  const j = x3[2];
  const k = x4[0];
  const l = x4[1];
  const m = x4[2];
  const n = x5[0];
  const o = x5[1];
  const p = x5[2];
  const all: Lasting<u32[]> = [
    a,
    b,
    c,
    e,
    f,
    g,
    s.tableCount,
    s.landmarkBits,
    s.seamBits,
    s.radius,
    s.fewMatches,
    s.repeatGain,
    s.wordToll,
    s.joinToll,
    s.positionBits,
    s.maxBackward,
    s.firstWord,
    h,
    i,
    j,
    s.directCodes,
    k,
    l,
    m,
    n,
    o,
    p,
    s.maxTrees,
    s.minInsert,
    s.haste,
    s.maxSize,
    s.shortcuts,
  ];
  if (compressor.value.configure(all)) return;
  throw new ThrownAllocError(true);
}

export function compressorLook(cpu: D, compressor: QuickCompressor, input: BrotliQuickInput): void {
  compressor.look(input.origin, input.dictionaryEnd, input.base, input.streamOffset);
}
