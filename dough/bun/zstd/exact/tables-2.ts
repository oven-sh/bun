// Made by tools/from-rust/bun.sh.
"use on demand";
import "./tables.ts";
import { u64 } from "dough";
import { at2 } from "../../rust/lists.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { listed } from "../../rust/buf.ts";
import { madeTimes, pinned } from "../../rust/vec.ts";
import { log32 } from "../../rust/integers.ts";
import {
  LITERAL_LENGTH_TABLE_LOG_MAX,
  LOG_BUCKETS_FROM,
  MATCH_LENGTH_TABLE_LOG_MAX,
  OFFSET_TABLE_LOG_MAX,
  TABLE_LOG_MAX,
} from "./constants.ts";
import { Alphabet, CodeKind, Distribution, FormatEncoding } from "./records.ts";
import { Row, Shape } from "./records-2.ts";
import { TableSet } from "./records-3.ts";
import { LITERAL_LENGTH_BITS_TABLE, MATCH_LENGTH_BITS_TABLE, OFFSET_BITS_TABLE } from "./tables.ts";
import { FSE_TABLES_EMPTY_2048256, fseTablesBuild_2048256 } from "./zstd-encoder-entropy-fse.ts";
import { newCode } from "./zstd-encoder-entropy-huffman.ts";
import { newAlphabet } from "./zstd-encoder-entropy-codes.ts";
import { ROW_EMPTY } from "./zstd-decoder-huffman.ts";
import { lengthCodeTable_128, lengthCodeTable_64 } from "./zstd-encoder-sequences.ts";
import { formatBases_36, formatBases_53 } from "./zstd-decoder-format.ts";

export function TIMES_LOG_TABLE(): Lasting<u32[]> {
  "use inline";
  return madeTIMES_LOG_TABLE ?? makeTIMES_LOG_TABLE();
}

let madeTIMES_LOG_TABLE: ForAll<Lasting<u32[]> | null> = null;
function makeTIMES_LOG_TABLE(): Lasting<u32[]> {
  "use cold";
  return (madeTIMES_LOG_TABLE = [
    0, 0, 0x200, 1217, 0x800, 2972, 3970, 5030, 0x1800, 7303, 8504, 9741, 11013, 12315, 13645, 15002, 0x4000, 17788, 19215, 20661, 22128,
    23613, 25115, 26634, 28170, 29720, 31286, 32865, 34459, 36065, 37684, 39316, 0xa000, 42615, 44281, 45958, 47646, 49343, 51051, 52769,
    54496, 56232, 57978, 59732, 61495, 63266, 65045, 66832, 68628, 70430, 72241, 74059, 75884, 77716, 79555, 81401, 83254, 85113, 86979,
    88851, 90729, 92614, 94504, 96401, 0x18000, 0x18774, 0x18eee, 0x1966d, 0x19df2, 0x1a57c, 0x1ad0c, 0x1b4a1, 0x1bc3c, 0x1c3db, 0x1cb7f,
    0x1d329, 0x1dad7, 0x1e28a, 0x1ea42, 0x1f1ff, 0x1f9c1, 0x20187, 0x20951, 0x21120, 0x218f4, 0x220cc, 0x228a8, 0x23089, 0x2386e, 0x24057,
    0x24844, 0x25035, 0x2582a, 0x26024, 0x26821, 0x27022, 0x27828, 0x28031, 0x2883d, 0x2904e, 0x29862, 0x2a07a, 0x2a896, 0x2b0b5, 0x2b8d8,
    0x2c0fe, 0x2c928, 0x2d156, 0x2d987, 0x2e1bb, 0x2e9f3, 0x2f22e, 0x2fa6c, 0x302ae, 0x30af3, 0x3133b, 0x31b86, 0x323d5, 0x32c26, 0x3347b,
    0x33cd3, 0x3452e, 0x34d8c, 0x355ed, 0x35e51, 0x366b9, 0x36f23, 0x37790, 0x38000, 0x38872, 0x390e8, 0x39960, 0x3a1dc, 0x3aa5a, 0x3b2db,
    0x3bb5e, 0x3c3e5, 0x3cc6e, 0x3d4f9, 0x3dd88, 0x3e619, 0x3eead, 0x3f743, 0x3ffdc, 0x40878, 0x41116, 0x419b6, 0x4225a, 0x42aff, 0x433a7,
    0x43c52, 0x444ff, 0x44daf, 0x45661, 0x45f15, 0x467cc, 0x47085, 0x47941, 0x481ff, 0x48abf, 0x49382, 0x49c47, 0x4a50e, 0x4add7, 0x4b6a3,
    0x4bf71, 0x4c841, 0x4d114, 0x4d9e8, 0x4e2bf, 0x4eb98, 0x4f473, 0x4fd51, 0x50630, 0x50f12, 0x517f6, 0x520dc, 0x529c4, 0x532ae, 0x53b9a,
    0x54488, 0x54d78, 0x5566b, 0x55f5f, 0x56855, 0x5714e, 0x57a48, 0x58344, 0x58c43, 0x59543, 0x59e45, 0x5a749, 0x5b050, 0x5b958, 0x5c262,
    0x5cb6d, 0x5d47b, 0x5dd8b, 0x5e69c, 0x5efb0, 0x5f8c5, 0x601dc, 0x60af5, 0x61410, 0x61d2c, 0x6264b, 0x62f6b, 0x6388d, 0x641b1, 0x64ad6,
    0x653fd, 0x65d26, 0x66651, 0x66f7e, 0x678ac, 0x681dc, 0x68b0e, 0x69441, 0x69d76, 0x6a6ad, 0x6afe6, 0x6b920, 0x6c25c, 0x6cb99, 0x6d4d8,
    0x6de19, 0x6e75c, 0x6f0a0, 0x6f9e6, 0x7032d, 0x70c76, 0x715c0, 0x71f0d, 0x7285a, 0x731aa, 0x73afb, 0x7444d, 0x74da1, 0x756f7, 0x7604e,
    0x769a7, 0x77301, 0x77c5d, 0x785ba, 0x78f19, 0x79879, 0x7a1db, 0x7ab3f, 0x7b4a3, 0x7be0a, 0x7c772, 0x7d0db, 0x7da46, 0x7e3b2, 0x7ed20,
    0x7f68f, 0x80000, 0x80972, 0x812e5, 0x81c5a, 0x825d0, 0x82f48, 0x838c1, 0x8423c, 0x84bb8, 0x85535, 0x85eb4, 0x86834, 0x871b6, 0x87b39,
    0x884bd, 0x88e43, 0x897ca, 0x8a152, 0x8aadc, 0x8b467, 0x8bdf3, 0x8c781, 0x8d110, 0x8daa1, 0x8e433, 0x8edc6, 0x8f75a, 0x900f0, 0x90a87,
    0x9141f, 0x91db9, 0x92754, 0x930f0, 0x93a8d, 0x9442c, 0x94dcc, 0x9576d, 0x96110, 0x96ab4, 0x97459, 0x97dff, 0x987a7, 0x9914f, 0x99af9,
    0x9a4a5, 0x9ae51, 0x9b7ff, 0x9c1ae, 0x9cb5e, 0x9d510, 0x9dec2, 0x9e876, 0x9f22b, 0x9fbe1, 0xa0599, 0xa0f51, 0xa190b, 0xa22c6, 0xa2c82,
    0xa3640, 0xa3ffe, 0xa49be, 0xa537f, 0xa5d41, 0xa6704, 0xa70c8, 0xa7a8e, 0xa8454, 0xa8e1c, 0xa97e5, 0xaa1af, 0xaab7a, 0xab546, 0xabf14,
    0xac8e2, 0xad2b2, 0xadc83, 0xae655, 0xaf028, 0xaf9fc, 0xb03d1, 0xb0da7, 0xb177f, 0xb2157, 0xb2b31, 0xb350c, 0xb3ee7, 0xb48c4, 0xb52a2,
    0xb5c81, 0xb6661, 0xb7042, 0xb7a24, 0xb8408, 0xb8dec, 0xb97d1, 0xba1b8, 0xbab9f, 0xbb588, 0xbbf71, 0xbc95c, 0xbd348, 0xbdd34, 0xbe722,
    0xbf111, 0xbfb00, 0xc04f1, 0xc0ee3, 0xc18d6, 0xc22ca, 0xc2cbe, 0xc36b4, 0xc40ab, 0xc4aa3, 0xc549c, 0xc5e96, 0xc6891, 0xc728d, 0xc7c89,
    0xc8687, 0xc9086, 0xc9a86, 0xca486, 0xcae88, 0xcb88b, 0xcc28f, 0xccc93, 0xcd699, 0xce0a0, 0xceaa7, 0xcf4b0, 0xcfeb9, 0xd08c4, 0xd12cf,
    0xd1cdb, 0xd26e9, 0xd30f7, 0xd3b06, 0xd4516, 0xd4f27, 0xd5939, 0xd634c, 0xd6d60, 0xd7775, 0xd818a, 0xd8ba1, 0xd95b9, 0xd9fd1, 0xda9ea,
    0xdb405, 0xdbe20, 0xdc83c, 0xdd259, 0xddc77, 0xde696, 0xdf0b5, 0xdfad6, 0xe04f8, 0xe0f1a, 0xe193d, 0xe2362, 0xe2d87, 0xe37ad, 0xe41d3,
    0xe4bfb, 0xe5624, 0xe604d, 0xe6a78, 0xe74a3, 0xe7ecf, 0xe88fc, 0xe932a, 0xe9d59, 0xea788, 0xeb1b9, 0xebbea, 0xec61c, 0xed04f, 0xeda83,
    0xee4b7, 0xeeeed, 0xef924, 0xf035b, 0xf0d93, 0xf17cc, 0xf2206, 0xf2c40, 0xf367c, 0xf40b8, 0xf4af5, 0xf5533, 0xf5f72, 0xf69b1, 0xf73f2,
    0xf7e33, 0xf8875, 0xf92b8, 0xf9cfc, 0xfa740, 0xfb186, 0xfbbcc, 0xfc613, 0xfd05a, 0xfdaa3, 0xfe4ec, 0xfef37, 0xff981, 0x1003cd, 0x100e1a,
    0x101867, 0x1022b5, 0x102d04, 0x103754, 0x1041a5, 0x104bf6, 0x105648, 0x10609b, 0x106aef, 0x107543, 0x107f98, 0x1089ee, 0x109445,
    0x109e9d, 0x10a8f5, 0x10b34e, 0x10bda8, 0x10c803, 0x10d25e, 0x10dcba, 0x10e717, 0x10f175, 0x10fbd3, 0x110633, 0x111093, 0x111af3,
    0x112555, 0x112fb7, 0x113a1a, 0x11447e, 0x114ee2, 0x115947, 0x1163ad, 0x116e14, 0x11787c, 0x1182e4, 0x118d4d, 0x1197b6, 0x11a221,
    0x11ac8c, 0x11b6f8, 0x11c164, 0x11cbd2, 0x11d640, 0x11e0af, 0x11eb1e, 0x11f58e,
  ]);
}

export const CODE_END_MARK: u64 = newCode(1, 1);

/** With room for as many as a valid description can have. Of more than that, only the number is right. */
export function BUCKET_STARTS(): Lasting<u16[]> {
  "use inline";
  return madeBUCKET_STARTS ?? makeBUCKET_STARTS();
}

let madeBUCKET_STARTS: ForAll<Lasting<u16[]> | null> = null;
function makeBUCKET_STARTS(): Lasting<u16[]> {
  "use cold";
  return (madeBUCKET_STARTS = [0, 0x100, 0x200, 0x300, 0x400, 0x500, 0x600, 1664, 1728, 1760, 1776, 1784, 1788, 0, 0, 0]);
}

/** For the others, which make the first rung longer as they see fit. */
export function ABOVE_VARYING(): Lasting<Lasting<[u8, u8][]>[]> {
  "use inline";
  return madeABOVE_VARYING ?? makeABOVE_VARYING();
}

let madeABOVE_VARYING: ForAll<Lasting<Lasting<[u8, u8][]>[]> | null> = null;
function makeABOVE_VARYING(): Lasting<Lasting<[u8, u8][]>[]> {
  "use cold";
  return (madeABOVE_VARYING = [
    [[40, 5]],
    [
      [16, 4],
      [40, 5],
    ],
    [
      [16, 3],
      [40, 5],
    ],
    [
      [16, 3],
      [48, 4],
      [40, 5],
    ],
    [
      [10, 1],
      [24, 4],
      [40, 5],
    ],
    [
      [10, 1],
      [20, 2],
      [48, 4],
    ],
    [
      [9, 0],
      [14, 1],
      [24, 2],
      [48, 3],
    ],
    [
      [9, 0],
      [13, 1],
      [20, 1],
      [32, 2],
      [64, 3],
    ],
  ]);
}

export function OFFSET_BITS(): Bytes {
  "use inline";
  return madeOFFSET_BITS ?? makeOFFSET_BITS();
}

let madeOFFSET_BITS: ForAll<Bytes | null> = null;
function makeOFFSET_BITS(): Bytes {
  "use cold";
  return (madeOFFSET_BITS = OFFSET_BITS_TABLE());
}

export function INITIAL_REPEAT_OFFSETS(): Lasting<u32[]> {
  "use inline";
  return madeINITIAL_REPEAT_OFFSETS ?? makeINITIAL_REPEAT_OFFSETS();
}

let madeINITIAL_REPEAT_OFFSETS: ForAll<Lasting<u32[]> | null> = null;
function makeINITIAL_REPEAT_OFFSETS(): Lasting<u32[]> {
  "use cold";
  return (madeINITIAL_REPEAT_OFFSETS = [1, 4, 8]);
}

/** Unless it is the shortest one. */
export function ABOVE_SHORTEST(): Lasting<Lasting<[u8, u8][]>[]> {
  "use inline";
  return madeABOVE_SHORTEST ?? makeABOVE_SHORTEST();
}

let madeABOVE_SHORTEST: ForAll<Lasting<Lasting<[u8, u8][]>[]> | null> = null;
function makeABOVE_SHORTEST(): Lasting<Lasting<[u8, u8][]>[]> {
  "use cold";
  return (madeABOVE_SHORTEST = [
    [],
    [[6, 0]],
    [
      [5, 0],
      [9, 1],
    ],
    [
      [5, 0],
      [8, 1],
      [16, 2],
    ],
    [
      [5, 0],
      [8, 0],
      [16, 1],
    ],
    [
      [4, 0],
      [6, 0],
      [10, 1],
      [20, 2],
    ],
  ]);
}

export const CODE_KIND_ALL: [CodeKind, CodeKind, CodeKind] = [CodeKind.LiteralLength, CodeKind.Offset, CodeKind.MatchLength];

/** How often the first codes for literal lengths, match lengths and offsets tend to occur in binary data, and in text. */
export function USUAL_CODES(): Bytes {
  "use inline";
  return madeUSUAL_CODES ?? makeUSUAL_CODES();
}

let madeUSUAL_CODES: ForAll<Bytes | null> = null;
function makeUSUAL_CODES(): Bytes {
  "use cold";
  return (madeUSUAL_CODES = listed([
    64, 64, 24, 20, 16, 12, 10, 10, 6, 6, 4, 4, 1, 1, 64, 40, 32, 24, 16, 16, 12, 12, 8, 8, 8, 8, 1, 1, 48, 20, 8, 12, 28, 36, 44, 44, 32,
    24, 16, 16, 16, 16, 32, 16, 8, 8, 6, 5, 4, 4, 1, 1, 1, 1, 1, 1, 8, 16, 16, 12, 8, 8, 6, 6, 4, 4, 4, 4, 1, 1, 24, 8, 2, 2, 4, 8, 12, 16,
    16, 16, 12, 8, 8, 8,
  ]));
}

export function ROUND_UP_FROM(): Lasting<u64[]> {
  "use inline";
  return madeROUND_UP_FROM ?? makeROUND_UP_FROM();
}

let madeROUND_UP_FROM: ForAll<Lasting<u64[]> | null> = null;
function makeROUND_UP_FROM(): Lasting<u64[]> {
  "use cold";
  return (madeROUND_UP_FROM = [0n, 0x7386bn, 0x7b20dn, 0x7f29cn, 0x86470n, 0xaae60n, 0xb71b0n, 0xcaa30n]);
}

export function LITERAL_LENGTH_BITS(): Bytes {
  "use inline";
  return madeLITERAL_LENGTH_BITS ?? makeLITERAL_LENGTH_BITS();
}

let madeLITERAL_LENGTH_BITS: ForAll<Bytes | null> = null;
function makeLITERAL_LENGTH_BITS(): Bytes {
  "use cold";
  return (madeLITERAL_LENGTH_BITS = LITERAL_LENGTH_BITS_TABLE());
}

export function MATCH_LENGTH_BITS(): Bytes {
  "use inline";
  return madeMATCH_LENGTH_BITS ?? makeMATCH_LENGTH_BITS();
}

let madeMATCH_LENGTH_BITS: ForAll<Bytes | null> = null;
function makeMATCH_LENGTH_BITS(): Bytes {
  "use cold";
  return (madeMATCH_LENGTH_BITS = MATCH_LENGTH_BITS_TABLE());
}

/** By code: the first length that has it. */
export function LITERAL_LENGTH_BASES(): Lasting<u32[]> {
  "use inline";
  return madeLITERAL_LENGTH_BASES ?? makeLITERAL_LENGTH_BASES();
}

let madeLITERAL_LENGTH_BASES: ForAll<Lasting<u32[]> | null> = null;
function makeLITERAL_LENGTH_BASES(): Lasting<u32[]> {
  "use cold";
  return (madeLITERAL_LENGTH_BASES = formatBases_36(LITERAL_LENGTH_BITS()));
}

/** The same, less [`MIN_MATCH`]. */
export function MATCH_LENGTH_BASES(): Lasting<u32[]> {
  "use inline";
  return madeMATCH_LENGTH_BASES ?? makeMATCH_LENGTH_BASES();
}

let madeMATCH_LENGTH_BASES: ForAll<Lasting<u32[]> | null> = null;
function makeMATCH_LENGTH_BASES(): Lasting<u32[]> {
  "use cold";
  return (madeMATCH_LENGTH_BASES = formatBases_53(MATCH_LENGTH_BITS()));
}

export const DEFAULT_LITERAL_LENGTHS: Distribution = new Distribution(
  [4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1, -1, -1, -1, -1],
  6,
);

export const DEFAULT_OFFSETS: Distribution = new Distribution(
  [1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1],
  5,
);

export const DEFAULT_MATCH_LENGTHS: Distribution = new Distribution(
  [
    1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    1, -1, -1, -1, -1, -1, -1, -1,
  ],
  6,
);

export function ALPHABETS(): [Pinned<Alphabet>, Pinned<Alphabet>, Pinned<Alphabet>] {
  "use inline";
  return madeALPHABETS ?? makeALPHABETS();
}

let madeALPHABETS: ForAll<[Pinned<Alphabet>, Pinned<Alphabet>, Pinned<Alphabet>] | null> = null;
function makeALPHABETS(): [Pinned<Alphabet>, Pinned<Alphabet>, Pinned<Alphabet>] {
  "use cold";
  return (madeALPHABETS = [
    newAlphabet(LITERAL_LENGTH_TABLE_LOG_MAX, DEFAULT_LITERAL_LENGTHS, LITERAL_LENGTH_BITS()),
    newAlphabet(OFFSET_TABLE_LOG_MAX, DEFAULT_OFFSETS, OFFSET_BITS()),
    newAlphabet(MATCH_LENGTH_TABLE_LOG_MAX, DEFAULT_MATCH_LENGTHS, MATCH_LENGTH_BITS()),
  ]);
}

export function OF_LITERALS_SHORT(): Lasting<u32[]> {
  "use inline";
  return madeOF_LITERALS_SHORT ?? makeOF_LITERALS_SHORT();
}

let madeOF_LITERALS_SHORT: ForAll<Lasting<u32[]> | null> = null;
function makeOF_LITERALS_SHORT(): Lasting<u32[]> {
  "use cold";
  return (madeOF_LITERALS_SHORT = lengthCodeTable_64(CodeKind.LiteralLength, LITERAL_LENGTH_BITS()));
}

export const DISTINCT_BELOW: u32 = LOG_BUCKETS_FROM + log32(LOG_BUCKETS_FROM);

export function OF_MATCH_SHORT(): Lasting<u32[]> {
  "use inline";
  return madeOF_MATCH_SHORT ?? makeOF_MATCH_SHORT();
}

let madeOF_MATCH_SHORT: ForAll<Lasting<u32[]> | null> = null;
function makeOF_MATCH_SHORT(): Lasting<u32[]> {
  "use cold";
  return (madeOF_MATCH_SHORT = lengthCodeTable_128(CodeKind.MatchLength, MATCH_LENGTH_BITS()));
}

export function PREDEFINED(): Pinned<TableSet> {
  "use inline";
  return madePREDEFINED ?? makePREDEFINED();
}

let madePREDEFINED: ForAll<Pinned<TableSet> | null> = null;
function makePREDEFINED(): Pinned<TableSet> {
  "use cold";
  return (madePREDEFINED = ((): Pinned<TableSet> => {
    const literalLengths = ALPHABETS()[0];
    const offsets = ALPHABETS()[1];
    const matchLengths = ALPHABETS()[2];
    const tables = FSE_TABLES_EMPTY_2048256();
    const shapes = fseTablesBuild_2048256(tables, 0, literalLengths.predefined);
    const shapes2 = fseTablesBuild_2048256(tables, 1, offsets.predefined);
    const shapes3 = fseTablesBuild_2048256(tables, 2, matchLengths.predefined);
    return pinned(new TableSet(tables.moved(), [shapes, shapes2, shapes3]));
  })());
}

export const CODES_CHOICE_PREDEFINED: [FormatEncoding, FormatEncoding, FormatEncoding] = [
  FormatEncoding.Basic,
  FormatEncoding.Basic,
  FormatEncoding.Basic,
];

export const CODES_CHOICE_REPEATED: [FormatEncoding, FormatEncoding, FormatEncoding] = [
  FormatEncoding.Repeat,
  FormatEncoding.Repeat,
  FormatEncoding.Repeat,
];

/** For either size of table, by the count of the weight plus how many of its rows are in front. */
export const ROWS: [Lasting<Pinned<Row>[]>, Lasting<Pinned<Row>[]>] = ((): [Lasting<Pinned<Row>[]>, Lasting<Pinned<Row>[]>] => {
  const first: Lasting<Pinned<Row>[]> = madeTimes(128, () => ROW_EMPTY());
  const log = TABLE_LOG_MAX - 1;
  const rows: [Lasting<Pinned<Row>[]>, Lasting<Pinned<Row>[]>] = [first, first.map(x => pinned(x.copy()))];
  let log2: u32 = log as u32;
  while (log2 <= TABLE_LOG_MAX) {
    let rank: u32 = 1;
    while (rank < (2 << log2) >>> 0) {
      const bits = (log2 - log32(rank)) >>> 0;
      const row = at2(rows, log2 % 2)[rank];
      row.width = bits & 255;
      row.invertedWidth = ~bits & 255;
      row.baseline = (((rank << bits) >>> 0) - ((1 << log2) >>> 0)) & 255;
      rank = (rank + 1) >>> 0;
    }
    log2 = (log2 + 1) >>> 0;
  }
  return [rows[0].map(x => pinned(x.copy())), rows[1].map(x => pinned(x.copy()))];
})();

export const SHAPE_EMPTY: Shape = new Shape(0, 0, 0, 0);
