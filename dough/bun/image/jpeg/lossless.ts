"use dough";
// Lossless scans, from jpeg/lossless.rs
import { int, rotl64 } from "dough";
import { ceilDiv, expectRoom, fail } from "../picture.ts";
import type { Scan, Segments } from "./header.ts";
import { Alphabet, decodeTables, extend, lengthOf, maskOf, MOST_QUICK_LENGTH, QUICK_CODES_IN_REFILL } from "./huffman.ts";
import type { DecodeTable } from "./huffman.ts";
import { bitsAt, Input } from "./input.ts";
import type { Output } from "./output.ts";
import { Layout, Regions, Restarts, Slot } from "./scan.ts";

/** `predict` gets the samples to the left, above and above left. */
function undoWith(differences: Uint16Array, row: Uint16Array, predict: (a: u16, b: u16, c: u16) => i32): void {
  "use inline";
  let left = row[0], corner = left;
  for (let x = 0; x < row.length; x++) {
    const above = row[x];
    row[x] = left = (differences[x] + predict(left, above, corner)) & 0xffff;
    corner = above;
  }
}

function undo(predictor: u8, differences: Uint16Array, row: Uint16Array): void {
  switch (predictor) {
    case 1:
      return undoWith(differences, row, (a, b, c) => a);
    case 2:
      return undoWith(differences, row, (a, b, c) => b);
    case 3:
      return undoWith(differences, row, (a, b, c) => c);
    case 4:
      return undoWith(differences, row, (a, b, c) => a + b - c);
    case 5:
      return undoWith(differences, row, (a, b, c) => a + ((b - c) >> 1));
    case 6:
      return undoWith(differences, row, (a, b, c) => b + ((a - c) >> 1));
    default:
      return undoWith(differences, row, (a, b, c) => (a + b) >> 1);
  }
}

function readRow(input: Input, tables: DecodeTable[], slots: Slot[], wide: u32, rows: Uint16Array): void {
  const { data, end } = input;
  let { buffer, position } = input;
  let untilRefill = 0;
  for (let mcu = 0; mcu < wide; mcu++) {
    for (const slot of slots) {
      const table = tables[slot.component];
      if (untilRefill === 0) {
        if (position > end) {
          rows[slot.index(mcu)] = extend(0, maskOf(table.codes.search(0n)));
          continue;
        }
        buffer = bitsAt(data, end, position);
        untilRefill = QUICK_CODES_IN_REFILL;
      }
      untilRefill--;
      let code = table.quick[int(buffer >> 54n)];
      if (code === 0 || lengthOf(code) > MOST_QUICK_LENGTH) {
        buffer = bitsAt(data, end, position);
        untilRefill = 0;
        code ||= table.codes.search(buffer);
      }
      buffer = rotl64(buffer, lengthOf(code));
      position = (position + lengthOf(code)) >>> 0;
      rows[slot.index(mcu)] = extend(int(buffer & 0xffffn), maskOf(code));
    }
  }
  input.position = position;
}

export function decodeLossless(segments: Segments, precision: u8, scan: Scan, layout: Layout, output: Output, isOnlyScan: boolean): void {
  const input = segments.input, { wide, high } = layout.mcus;
  if (segments.restartInterval % wide !== 0) fail();
  const restarts = new Restarts(Math.trunc(segments.restartInterval / wide));
  const tables = decodeTables(scan.components.map<u8>(c => c.dcTable), segments.dc, Alphabet.Lossless);
  if (!isOnlyScan) for (const part of layout.parts) output.planes[part.index].makeRoom(ceilDiv(high, layout.rowsInStrip));
  const regions = new Regions();
  for (const part of layout.parts) regions.add(part.index, wide * part.h, part.v + 1);
  const rows = new Uint16Array(expectRoom(2 * regions.length) >>> 1), slots = layout.slots(regions);
  const middle = 1 << (precision - scan.al - 1);
  input.startData(0);
  for (let mcuRow = 0; mcuRow < high; mcuRow++) {
    const number = restarts.takeDue();
    if (number >= 0) input.restart(number);
    restarts.advance(1);
    const hasData = input.hasData;
    if (hasData) readRow(input, tables, slots, wide, rows);
    for (const { index, v } of layout.parts) {
      const row = rows.subarray(regions.at(index, 0, v), regions.at(index, 0, v + 1));
      for (let y = 0; y < v; y++) {
        const startsOver = y === 0 && (mcuRow === 0 || number >= 0);
        if (!hasData) row.fill(middle);
        else {
          if (startsOver) row[0] = middle;
          undo(startsOver ? 1 : scan.ss, rows.subarray(regions.at(index, 0, y)), row);
        }
        const out = output.planes[index].row(mcuRow * v + y, 0);
        for (let x = 0; x < row.length; x++) out[x] = row[x] << scan.al;
      }
    }
    if (isOnlyScan) output.finishStrip();
  }
}
