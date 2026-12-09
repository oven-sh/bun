// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import type { D } from "../../highway/lanes.ts";
import { filledFew, pinned } from "../../rust/vec.ts";
import { divCeil } from "../../rust/integers.ts";
import { BITS_SHIFT } from "./constants.ts";
import { BitWriter, FseTables2048256 } from "./records.ts";
import { Shape } from "./records-2.ts";
import { Transform, ZstdStagesTables } from "./records-3.ts";
import { bitWriterAddSequences } from "./zstd-encoder-entropy-bit-writer.ts";

/** From the last one on. Returns how many are left. */
export function fseTablesEncodeMost(
  cpu: D,
  fseTables: Pinned<FseTables2048256>,
  shapes: [Shape, Shape, Shape],
  sequences: Lasting<u32[]>,
  writer: Pinned<BitWriter>,
  states: Lasting<u32[]>,
): usize {
  "use noinline";
  const ranges: Lasting<u16[]> = filledFew<u16>(384, 0);
  const units: Lasting<Transform[]> = fseTables.transforms;
  const count = Math.trunc(256 / 64);
  const all: Lasting<Shape[]> = [shapes[0], shapes[1], shapes[2]];
  const count2 = Math.min(count, 3);
  const count3 = Math.min(3, count2);
  for (let i = 0; i < count3; i++) {
    const ranges2: Lasting<u16[]> = subarray(ranges, i * 64 * 2, (i * 64 + 64) * 2);
    const transforms: Lasting<Transform[]> = subarray(units, i * 64, (i + 1) * 64);
    const shape = all[i];
    const used = shape.log === 0 ? 0 : shape.maxSymbol + 1;
    const count4 = Math.min(64, used);
    for (let i2 = 0; i2 < count4; i2++) {
      const transform = transforms[i2];
      const bits = divCeil(transform.bitsDelta, 1 << BITS_SHIFT);
      const count5 = (((bits << BITS_SHIFT) >>> 0) - transform.bitsDelta) >>> bits;
      const first = (count5 + transform.stateDelta) >>> 0;
      const group: [u16, u16] = [first & 0xffff, count5 & 0xffff];
      ranges2[i2 * 2] = group[0];
      ranges2[i2 * 2 + 1] = group[1];
    }
  }
  const tables = pinned(new ZstdStagesTables(fseTables.nextStates, ranges, [shapes[0].log, shapes[1].log, shapes[2].log]));
  const left = bitWriterAddSequences(cpu, writer, tables, sequences, states);
  const all2: Lasting<Shape[]> = [shapes[0], shapes[1], shapes[2]];
  for (let i = 0; i < 3; i++) {
    const shape = all2[i];
    states[i] = (shape.log as u32) === 0 ? 0 : states[i];
  }
  return left;
}
