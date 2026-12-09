"use dough";
"use on demand";
// As libwebp does it with method 4. From webp/lossy/encoder/{mod,header}.rs
import * as V from "dough";
import { load32, requires, store16, store32 } from "dough";
import type { Cpu } from "dough";
import { Output } from "../../../lz/output.ts";
import { fail, newBytes, Problem } from "../../picture.ts";
import type { Picture } from "../../picture.ts";
import { Around, Border, Chroma, Luma } from "./choices.ts";
import { Costs } from "./costs.ts";
import { MACROBLOCK, macroblocksOf } from "./picture.ts";
import { CHROMA_DC_DELTA, Segments } from "./segments.ts";
import { BlockType, DEFAULT_PROBABILITIES, Mode, MODE_PROBABILITIES, UPDATE_PROBABILITIES } from "./tables.ts";
import { BoolWriter, Residual, Tokens } from "./tokens.ts";
import { Trials } from "./trials.ts";

const MOST_IN_FIRST_PARTITION = (1 << 19) - 1;
const MOST_FOR_MODES = ((1 << 19) - 2048) * 2048;
/** For each macroblock: 16 of subblocks, that of chroma, and whether luma is predicted as a whole */
const MODES = 18;
/** For each mode of a subblock how many bits it has, and above that the bits, the first one lowest */
const CODES = new Uint16Array([
  1, 2 | (1 << 3), 3 | (3 << 3), 5 | (7 << 3), 6 | (23 << 3), 6 | (55 << 3), 5 | (15 << 3), 6 | (31 << 3), 7 | (63 << 3), 7 | (127 << 3),
]);

/** For each mode 16 bytes: where the probabilities of its bits are among the nine. From 160 on the bits */
function modeWays(): Uint8Array {
  const all = new Uint8Array(512);
  all.fill(0x80, 0, 160);
  for (let mode = 0; mode < 10; mode++) {
    for (let n = 0, code = CODES[mode]; n < (code & 7); n++) {
      all[16 * mode + 2 * n] = n > 3 && (code & 64) !== 0 ? n + 2 : n;
      all[160 + 16 * mode + 2 * n] = (code >> (3 + n)) & 1;
    }
  }
  return all;
}
const MODE_WAYS = modeWays();

/** The outcome of going through all macroblocks */
class Pass {
  readonly tokens: Tokens;
  private readonly modes: Lasting<Uint8Array>;
  private readonly steps: Inline<Uint16Array, 4> = new Uint16Array(4);
  modesCost: int;
  hasSubblocks = false;

  constructor(
    private readonly segments: Segments,
    private readonly columns: u16,
  ) {
    this.tokens = new Tokens(segments.map.length);
    this.modes = newBytes(MODES * segments.map.length);
    this.modesCost = segments.mapCost;
  }

  run<W extends Width, H extends Width>(d: Cpu<W>, half: Cpu<H>, picture: Lasting<Uint8Array>, costs: Costs, mostForModes: int): void {
    const { segments, columns, tokens } = this, trials = Trials.of(d), codings = [0, 1, 2, 3].map(i => segments.coding(i));
    const lumas = codings.map(c => new Luma(c, costs, trials)), chromas = codings.map(c => new Chroma(c, costs, trials));
    const above = newBytes(2 * Border.Size * (columns + 1)), y = new Uint8Array(Around.Size), uv = new Uint8Array(Around.Size);
    const interval = Math.max(segments.map.length >>> 3, 96);
    for (let i = 0, x = 0, left = interval; i < segments.map.length; i++, x = x + 1 < columns ? x + 1 : 0) {
      if (left-- === 0) {
        costs.update(tokens.probabilities());
        for (const luma of lumas) luma.forget();
        for (const chroma of chromas) chroma.forget();
        left = interval;
      }
      const segment = segments.map[i], luma = lumas[segment], chroma = chromas[segment];
      const at = 2 * Border.Size * x, next = at + 2 * Border.Size;
      const move = (around: Uint8Array, from: int): void => {
        if (x === 0) around.fill(0);
        around.copyWithin(Around.AboveLeft, 0, 16);
        around.set(above.subarray(from, from + Border.Size));
      };
      move(y, at);
      move(uv, at + Border.Size);
      const last = i < columns ? 127 : y[15];
      store32(y, Around.AboveRight, above[next + Border.IsThere] !== 0 ? load32(above, next) : last * 0x01010101);
      luma.make(d, half, picture.subarray(MACROBLOCK * i, MACROBLOCK * i + 256), y, mostForModes);
      chroma.make(d, half, picture.subarray(MACROBLOCK * i + 256, MACROBLOCK * (i + 1)), uv);
      above.set(luma.bottom, at);
      above.set(chroma.bottom, at + Border.Size);
      y.set(luma.right, Around.Left);
      uv.set(chroma.right, Around.Left);
      this.record(half, i, luma, chroma, segment);
    }
  }

  private record<W extends Width>(d: Cpu<W>, i: int, luma: Luma, chroma: Chroma, segment: u8): void {
    this.modes.set(luma.modes, MODES * i);
    this.modes[MODES * i + 16] = chroma.mode;
    this.modes[MODES * i + 17] = luma.isWhole ? 1 : 0;
    this.modesCost += luma.modeCost + chroma.modeCost;
    this.steps[segment] = Math.max(this.steps[segment], luma.step);
    this.hasSubblocks ||= !luma.isWhole;
    if (luma.isWhole) this.tokens.record(d, BlockType.Y2, luma.residuals.subarray(16 * Residual.Size));
    this.tokens.record(d, luma.isWhole ? BlockType.LumaWithoutDc : BlockType.LumaWithDc, luma.residuals.subarray(0, 16 * Residual.Size));
    this.tokens.record(d, BlockType.Chroma, chroma.residuals.subarray(0, 8 * Residual.Size));
  }

  private writeParameters(w: BoolWriter, probabilities: Uint8Array): void {
    const s = this.segments, level = s.raiseLevels(this.steps), defaults = DEFAULT_PROBABILITIES, updates = UPDATE_PROBABILITIES;
    w.unsigned(0, 2);
    if (w.flag(s.count > 1)) {
      w.flag(s.storesMap);
      w.unsigned(3, 2);
      for (const index of s.indices) w.optional(index, 7);
      for (const level of s.levels) w.optional(level, 6);
      for (const p of s.mapProbabilities) if (s.storesMap && w.flag(p !== 255)) w.unsigned(p, 8);
    }
    w.unsigned(level, 7);
    w.unsigned(0, 6);
    w.unsigned(s.indices[0], 7);
    for (const delta of [0, 0, 0, CHROMA_DC_DELTA, s.chromaAcDelta]) w.optional(delta, 4);
    w.flag(false);
    for (let i = 0; i < defaults.length; i++) if (w.write(probabilities[i] !== defaults[i], updates[i])) w.unsigned(probabilities[i], 8);
    w.flag(false);
  }

  private writeModes(w: BoolWriter): void {
    const { modes, columns } = this, { map, mapProbabilities: p, storesMap } = this.segments;
    const d = V.simd128(), probabilities = new Uint8Array(900 + 16);
    probabilities.set(MODE_PROBABILITIES);
    requires(MODE_WAYS.length >= 512);
    for (let i = 0, x = 0; i < map.length; i++, x = x + 1 < columns ? x + 1 : 0) {
      const own = modes.subarray(MODES * i, MODES * (i + 1)), chroma = own[16];
      if (storesMap) w.write((map[i] & 1) !== 0, p[w.write(map[i] >= 2, p[0]) ? 2 : 1]);
      if (!w.write(own[17] !== 0, 145)) {
        for (let block = 0; block < 16; block++) {
          const above = block > 3 ? own[block - 4] : i >= columns ? modes[MODES * (i - columns) + 12 + block] : Mode.Dc;
          const left = (block & 3) > 0 ? own[block - 1] : x > 0 ? modes[MODES * (i - 1) + block + 3] : Mode.Dc;
          const mode = own[block] & 15;
          const on = V.as16(V.shuffle(V.load(d, probabilities, 90 * above + 9 * left), V.load(d, MODE_WAYS, 16 * mode)));
          w.writeSome(V.add(V.add(on, on), V.as16(V.load(d, MODE_WAYS, 160 + 16 * mode))), CODES[mode] & 7);
        }
      } else if (w.write(own[0] === Mode.TrueMotion || own[0] === Mode.Horizontal, 156)) w.write(own[0] === Mode.TrueMotion, 128);
      else w.write(own[0] === Mode.Vertical, 163);
      if (w.write(chroma !== Mode.Dc, 142) && w.write(chroma !== Mode.Vertical, 114)) w.write(chroma !== Mode.Horizontal, 183);
    }
  }

  /** Up to the end of the first partition */
  start(probabilities: Uint8Array): Output {
    const out = new Output(), writer = new BoolWriter(out);
    out.append(new Uint8Array([0, 0, 0, 0x9d, 0x01, 0x2a, 0, 0, 0, 0]));
    this.writeParameters(writer, probabilities);
    this.writeModes(writer);
    writer.finish();
    return out;
  }
}

/** What a `VP8 ` chunk holds, padded to an even length */
export function encodeLossy(p: Picture, hasAlpha: boolean, quality: u8): Uint8Array {
  "use gate";
  const picture: Lasting<Uint8Array> = macroblocksOf(p, hasAlpha), columns = ((p.width + 15) >>> 4) & 0xffff;
  const segments = new Segments(picture, columns, quality), costs = new Costs(), wide = V.simd256(), widest = V.simd512();
  for (let mostForModes = 65536; ; mostForModes >>= 1) {
    segments.startPass();
    const pass = new Pass(segments, columns);
    if (widest !== null) pass.run(widest, V.at256(widest), picture, costs, mostForModes);
    else if (wide !== null) pass.run(wide, wide, picture, costs, mostForModes);
    else pass.run(V.simd128(), V.simd128(), picture, costs, mostForModes);
    if (mostForModes > 0 && pass.modesCost > MOST_FOR_MODES) continue;
    const probabilities = pass.tokens.probabilities(), out = pass.start(probabilities), length = out.length - 10;
    if (length > MOST_IN_FIRST_PARTITION && mostForModes > 0 && pass.hasSubblocks) continue;
    if (length > MOST_IN_FIRST_PARTITION) fail(Problem.EncodeFailed);
    store16(out.bytes, 0, (16 | (length << 5)) & 0xffff);
    out.bytes[2] = length >> 11;
    store32(out.bytes, 6, (p.width | (p.height << 16)) >>> 0);
    pass.tokens.writeTo(out, probabilities);
    const all = newBytes(out.length + (out.length & 1));
    all.set(out.bytes.subarray(0, out.length));
    return all;
  }
}
