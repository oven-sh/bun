"use dough";
"use on demand";
// RFC 7932, and the large windows of RFC 9841

export const COMMAND_SYMBOLS = 704;
export const LENGTH_ORDER: Inline<Uint8Array, 32> = new Uint8Array(32);
LENGTH_ORDER.set([1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
export const WINDOW_GAP = 16;
export const MOST_DISTANCE = 0x7ffffffc;
export const SHORT_CODES = 16;
/** Which of the last distances a short code refers to, and what it adds */
export const SHORT_AGES: Inline<Uint8Array, 16> = new Uint8Array([0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
export const SHORT_DELTAS: Inline<Int8Array, 16> = new Int8Array([0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3]);

/** Where the codes for each kind of length start in `EXTRA` and `LEAST` */
export const enum Lengths {
  Insert = 0,
  Copy = 32,
  Block = 64,
}
export const EXTRA: Inline<Uint8Array, 96> = new Uint8Array(96);
export const LEAST: Inline<Uint16Array, 96> = new Uint16Array(96);
EXTRA.set([0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24], Lengths.Insert);
EXTRA.set([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24], Lengths.Copy);
EXTRA.set([2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24], Lengths.Block);
LEAST[Lengths.Copy] = 2;
LEAST[Lengths.Block] = 1;
for (let i = 1; i < 90; i++) if ((i & 31) > 0 && (i & 31) < (i < 64 ? 24 : 26)) LEAST[i] = LEAST[i - 1] + (1 << EXTRA[i - 1]);

const INSERT_CELLS: Inline<Uint8Array, 16> = new Uint8Array([0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16, 0, 0, 0, 0, 0]);
const COPY_CELLS: Inline<Uint8Array, 16> = new Uint8Array([0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16, 0, 0, 0, 0, 0]);

export function insertCodeOf(command: Int<0, 1023>): Int<0, 31> {
  return (INSERT_CELLS[command >> 6] + ((command >> 3) & 7)) & 31;
}

export function copyCodeOf(command: Int<0, 1023>): Int<0, 31> {
  return (COPY_CELLS[command >> 6] + (command & 7)) & 31;
}

export const enum ContextMode {
  Lsb6,
  Msb6,
  Utf8,
  Signed,
}

function utf8Last(byte: u8): u8 {
  if (byte >= 0x80) return (byte >= 0xc0 ? 2 : 0) + (byte & 1);
  const c = String.fromCharCode(byte);
  const kinds = ["\t\n\r", " ", "", "\"'", "%", "(<[{", ")>]}", ",:;", ".", "=", "0123456789", "AEIOU", "", "aeiou"];
  const kind = kinds.findIndex(it => it.includes(c));
  if (kind >= 0) return (4 * kind + 4) & 63;
  return byte < 0x20 || byte === 0x7f ? 0 : c >= "B" && c <= "Z" ? 52 : c >= "b" && c <= "z" ? 60 : 12;
}

function utf8SecondLast(byte: u8): u8 {
  if (byte <= 0x20 || (byte >= 0x7f && byte < 0xe0)) return 0;
  return (byte >= 48 && byte <= 57) || (byte >= 65 && byte <= 90) || byte >= 0xe0 ? 2 : byte >= 97 && byte <= 122 ? 3 : 1;
}

function signed(byte: u8): u8 {
  return byte === 0 ? 0 : byte < 16 ? 1 : byte < 64 ? 2 : byte < 128 ? 3 : byte < 192 ? 4 : byte < 240 ? 5 : byte < 255 ? 6 : 7;
}

/** By mode: what the last byte makes of the context of a literal, and what the one before it does */
export function newContexts(): Uint8Array {
  const all = new Uint8Array(2048);
  for (let byte = 0; byte < 256; byte++) {
    all[byte] = byte & 63;
    all[512 + byte] = byte >> 2;
    all[1024 + byte] = utf8Last(byte);
    all[1280 + byte] = utf8SecondLast(byte);
    all[1536 + byte] = signed(byte) << 3;
    all[1792 + byte] = signed(byte);
  }
  return all;
}

/** The values of `BROTLI_DECODER_ERROR_*`, negated */
export const enum Problem {
  None,
  ExuberantNibble,
  Reserved,
  ExuberantMetaNibble,
  SimpleHuffmanAlphabet,
  SimpleHuffmanSame,
  ClSpace,
  HuffmanSpace,
  ContextMapRepeat,
  BlockLength1,
  BlockLength2,
  Transform,
  Dictionary,
  WindowBits,
  Padding1,
  Padding2,
  Distance,
  BlockSwitch,
  CompoundDictionary,
}

const NAMES =
  " EXUBERANT_NIBBLE RESERVED EXUBERANT_META_NIBBLE SIMPLE_HUFFMAN_ALPHABET SIMPLE_HUFFMAN_SAME CL_SPACE HUFFMAN_SPACE CONTEXT_MAP_REPEAT " +
  "BLOCK_LENGTH_1 BLOCK_LENGTH_2 TRANSFORM DICTIONARY WINDOW_BITS PADDING_1 PADDING_2 DISTANCE BLOCK_SWITCH";

export function codeOf(problem: Problem): string {
  return problem === Problem.CompoundDictionary ? "ERR__ERROR_COMPOUND_DICTIONARY" : "ERR__ERROR_FORMAT_" + NAMES.split(" ")[problem];
}
