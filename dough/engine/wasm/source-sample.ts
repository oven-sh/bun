"use dough";
import { ACCESSED, JS_STRING, NUMERIC } from "./front.ts";

function sized(bytes: int[]): int[] {
  return [(bytes.length & 127) | 128, bytes.length >> 7, ...bytes];
}

function assembled(sections: int[][]): Uint8Array {
  return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...sections.flatMap(s => [s[0], ...sized(s.slice(1))])]);
}

/** A module with all the usual instructions. The first four variables are of the four types of numbers. */
export function sampleModule(): Uint8Array {
  const get = (type: string): int[] => [0x20, type.charCodeAt(0) - 49], set = (type: string): int[] => [0x21, type.charCodeAt(0) - 49];
  const code: int[] = [0, 0x03, 0x40];
  for (let i = 0; i < NUMERIC.length; i += 3) code.push(...get(NUMERIC[i + 1]), ...(NUMERIC[i] === "2" ? get(NUMERIC[i + 1]) : []), 0x45 + ((i / 3) | 0), ...set(NUMERIC[i + 2]));
  for (let op = 0; op < 8; op++) code.push(...get((op & 2) === 0 ? "3" : "4"), 0xfc, op, ...set(op < 4 ? "1" : "2"));
  for (let op = 0x28; op < 0x3f; op++) {
    const type = ACCESSED[2 * (op - 0x28)];
    code.push(0x20, 0, ...(op < 0x36 ? [op, 0, 0, ...set(type)] : [...get(type), op, 0, 0]));
  }
  const three = [0x20, 0, 0x20, 0, 0x20, 0], four = [0x20, 0, 0x20, 1, 0x20, 2, 0x20, 3];
  for (let i = 0; i < 5; i++) code.push(0x23, i, 0x24, i);
  code.push(0x3f, 0, 0x40, 0, 0x1a, ...three, 0xfc, 10, 0, 0, ...three, 0xfc, 11, 0, ...three, ...three, 0x10, 0, 0x21, 0);
  code.push(...four, 0x10, 1, 0x10, 2, 0x21, 3, 0x20, 0, 0x10, 3, 0x21, 1, 0x20, 0, 0x20, 0, 0x10, 4, 0x21, 2, ...three, 0x10, 5);
  for (let i = 0; i < 4; i++) code.push(0x20, 2, 0x43, 0, 0, 0, 0, 0x92 + i, 0x21, 2, 0x20, 3, 0x44, 0, 0, 0, 0, 0, 0, 0, 0, 0xa0 + i, 0x21, 3);
  code.push(0x20, 2, 0xbb, 0xb6, 0x21, 2, 0x20, 0, 0x04, 0x40, 0x00, 0x0b);
  code.push(0x06, 0x40, 0x10, 2, 0x1a, 0x07, 0, 0x1a, 0x1a, 0x1a, 0x1a, 0x19, 0x09, 0, 0x0b);
  code.push(...four, 0x20, 0, 0x11, 0, 0, ...four, 0x10, 6, 0x20, 0, 0x0e, 1, 0, 1, 0x0b, 0x00, 0x0b);
  const imported = [0x60, 0, 1, 0x7c, 0x60, 1, 0x7f, 1, 0x7e, 0x60, 2, 0x7f, 0x7f, 1, 0x7d, 0x60, 3, 0x7f, 0x7f, 0x7f, 0];
  return assembled([
    [1, 6, 0x60, 4, 0x7f, 0x7e, 0x7d, 0x7c, 0, 0x60, 6, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, ...imported],
    [2, 7, ...[1, 0, 2, 3, 4, 5].flatMap(type => [0, 0, 0, type]), 0, 0, 3, 0x7f, 1],
    [3, 2, 0, 1],
    [4, 1, 0x70, 0, 1],
    [5, 1, 0, 1],
    [13, 1, 0, 0],
    [6, 4, 0x7f, 1, 0x41, 0, 0x0b, 0x7e, 1, 0x42, 0, 0x0b, 0x7d, 1, 0x43, 0, 0, 0, 0, 0x0b, 0x7c, 1, 0x44, 0, 0, 0, 0, 0, 0, 0, 0, 0x0b],
    [10, 2, ...sized(code), ...sized([0, 0x20, 5, 0x0b])],
  ]);
}

/** The same for references. There is a struct and an array for each type of numbers, and after the four numbers a variable for each type. */
export function sampleWithReferences(): Uint8Array {
  const kinds = [0x7f, 0x7e, 0x7d, 0x7c, 0x78, 0x77], FIELDS = 8, OPEN = 12, LIST = 13, CALL = 14, types: int[] = [24], code: int[] = [21];
  const TABLE = 15, ANYS = 16, ANY = 17, EQ = 18, EXTERN = 19, FUNC = 20, NUMBERS = 17, NOTHING = 18, BORDER = 19, OWN = 6;
  const object = (type: int): int[] => [0x20, 4 + type], number = (k: int): int => (k < 4 ? k : 0);
  for (const t of kinds) types.push(0x5f, FIELDS, ...kinds.concat([0, 0]).flatMap(() => [t, 1]));
  for (const t of kinds) types.push(0x5e, t, 1);
  types.push(0x50, 0, 0x5f, 1, 0x63, OPEN, 1, 0x5e, 0x63, OPEN, 1, 0x60, 1, 0x63, OPEN, 1, 0x63, OPEN);
  types.push(0x5f, 3, 0x63, CALL, 1, 0x63, CALL, 1, 0x6e, 1, 0x5e, 0x6e, 1, 0x60, 4, 0x7f, 0x7e, 0x7d, 0x7c, 0, 0x60, 0, 0);
  types.push(0x60, 2, 0x6f, 0x7f, 1, 0x6f, 0x60, 2, 0x6f, 0x7f, 1, 0x7f, 0x60, 1, 0x6f, 1, 0x7f, 0x60, 2, 0x6f, 0x6f, 1, 0x7f);
  for (let t = 0; t <= ANYS; t++) code.push(1, 0x63, t);
  code.push(1, 0x6e, 1, 0x6d, 1, 0x6f, 1, 0x70, 0x03, 0x40);
  for (let k = 0; k < kinds.length; k++) {
    for (let i = 0; i < FIELDS; i++) {
      for (const op of k < 4 ? [2] : [3, 4]) code.push(...object(k), 0xfb, op, k, i, 0x21, number(k));
      code.push(...object(k), 0x20, number(k), 0xfb, 5, k, i);
    }
    for (const op of k < 4 ? [11] : [12, 13]) code.push(...object(6 + k), 0x20, 0, 0xfb, op, 6 + k, 0x21, number(k));
    code.push(...object(6 + k), 0x20, 0, 0x20, number(k), 0xfb, 14, 6 + k, 0xfb, 1, k, 0x21, 4 + k);
    code.push(...object(6 + k), 0x20, 0, 0x20, number(k), 0x20, 0, 0xfb, 16, 6 + k);
  }
  for (const [type, from] of [[0, 0], [6, 6], [OPEN, OPEN], [LIST, LIST], [ANYS, ANYS], [CALL, CALL], [0x6c, 0], [0x6b, 0]]) {
    for (let op = 20; op < 24; op++) for (const it of [from, type === CALL ? FUNC : ANY]) code.push(...object(it), 0xfb, op, type, 0x1a);
  }
  const open = object(OPEN), list = object(LIST), kept = [0x21, 4 + OPEN], any = object(ANY), anys = object(ANYS), text = object(EXTERN);
  code.push(...object(CALL), ...object(CALL), ...any, 0xfb, 0, TABLE, 0xfb, 1, TABLE, 0x1a, 0x1a);
  for (let i = 0; i < 3; i++) code.push(...object(TABLE), ...object(TABLE), 0xfb, 2, TABLE, i, 0xfb, 5, TABLE, i);
  code.push(...anys, 0x20, 0, ...anys, 0x20, 0, 0xfb, 11, ANYS, 0xfb, 14, ANYS, ...anys, 0xfb, 15, 0xfb, 7, ANYS, 0xfb, 8, ANYS, 1, 0x1a);
  for (const op of [24, 25]) code.push(0x02, 0x6e, ...any, 0xfb, op, 1, 0, 0x6e, OPEN, 0x0b, 0x24, 1);
  code.push(...object(EQ), ...object(EQ), 0xd3, ...any, 0xd1, 0x1a, 0x1a, ...object(6), 0xfb, 15, 0x1a, 0x23, 1, 0x1a);
  code.push(...text, 0x20, 0, 0x10, 1, 0x20, 0, 0x10, 2, 0x1a, ...text, 0x10, 3, 0x1a, ...text, ...text, 0x10, 4, 0x1a, ...text, ...text, 0x10, 5, 0x1a);
  code.push(...open, 0xfb, 2, OPEN, 0, 0xfb, 0, OPEN, ...kept, ...open, ...open, 0xfb, 5, OPEN, 0, ...open, 0x24, 0, 0x23, 0, ...kept);
  code.push(...list, 0x20, 0, 0xfb, 11, LIST, ...kept, ...list, 0x20, 0, ...open, 0xfb, 14, LIST, ...list, 0xfb, 15, 0xfb, 7, LIST, 0x1a);
  code.push(...list, 0x20, 0, ...open, 0x20, 0, 0xfb, 16, LIST);
  code.push(...open, 0xfb, 8, LIST, 1, 0x1a, 0x20, 0, 0xfb, 8, 6, 1, 0x1a, ...open, 0x20, 0, 0xfb, 6, LIST, 0x1a);
  code.push(...list, 0x20, 0, ...list, 0x20, 0, 0x20, 0, 0xfb, 17, LIST, LIST, 0x20, 0, 0xfb, 28, 0xfb, 29, 0xfb, 28, 0xfb, 30, 0x21, 0);
  code.push(...open, ...open, 0xd3, ...open, 0xd1, 0x1a, 0x1a, ...open, 0xd4, 0xd2, OWN, 0x14, CALL, 0x10, 0, 0x10, OWN, 0x20, 0, 0x11, CALL, 0, ...kept);
  code.push(0x02, 0x40, ...open, 0xd5, 0, 0x1a, 0x0b, 0x02, 0x63, OPEN, ...open, 0xd6, 0, 0xd0, OPEN, 0x0b, 0xfb, 27, 0xfb, 26, 0x1a);
  code.push(0x02, 0x69, 0x1f, 0x40, 2, 1, 1, 0, 3, 0, 0x20, 0, 0x20, 1, 0x20, 2, 0x20, 3, 0x08, 0, 0x0b, 0x0f, 0x0b, 0x0a, 0x0b, 0x0b);
  types.push(0x60, 2, 0x6f, 0x6f, 1, 0x64, 0x6f);
  const named = (name: string): int[] => [name.length, ...name.split("").map<int>(c => c.charCodeAt(0))];
  const builtins = ["charCodeAt", "length", "equals", "concat"].flatMap((name, i) => [...named(JS_STRING), ...named(name), 0, BORDER + 1 + i]);
  return assembled([
    [1, ...types],
    [2, OWN, 0, 0, 0, CALL, 0, 0, 0, BORDER, ...builtins],
    [3, 2, CALL, NUMBERS],
    [4, 1, 0x70, 0, 1],
    [13, 2, 0, NUMBERS, 0, NOTHING],
    [6, 2, 0x63, OPEN, 1, 0xd0, OPEN, 0x0b, 0x6e, 1, 0xd0, 0x6e, 0x0b],
    [9, 1, 3, 0, 1, OWN],
    [10, 2, ...sized([0, 0x20, 0, 0x0b]), ...sized(code)],
  ]);
}
