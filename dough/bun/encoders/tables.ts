// Made by tools/from-rust/bun.sh.
import { bitOf, int, u64 } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed, zeros } from "../rust/buf.ts";
import { filled, filledFew, pinned } from "../rust/vec.ts";
import { bitWidthU32, reverseBitsU32 } from "../rust/integers.ts";
import {
  ADLER32_START,
  BLOCK_SPLITTER_BIT,
  CODES,
  COMMAND_SYMBOLS,
  COPIES,
  END_OF_BLOCK,
  FIRST_COMMAND_WITH_DISTANCE,
  INSERTS,
  KINDS,
  LITERAL_SYMBOLS,
  MAX_DIRECT_CODES,
  MAX_POSTFIX_BITS,
  MIN_MATCH_LEN,
  MODEL_CELL,
} from "./constants.ts";
import { Alphabet, BitWriterBits, ChecksumKind, Codeword, ContextLut, ContextMode, DeflateCodes } from "./records.ts";
import type { Checksum } from "./records.ts";
import { LengthCode } from "./records-2.ts";
import { Tuning } from "./records-3.ts";
import { codesPacked, packedLength } from "./deflate-encoder-codes.ts";
import { codesOfShortLengths_130, codesOfShortLengths_134 } from "./brotli-encoder-command.ts";
import { geometricSlot, staticLitlenCodeword } from "./deflate-format.ts";
import { newContextLut } from "./brotli-context.ts";
import { commandCodesOf, lengthCodes_24, newDistanceParams } from "./brotli-format.ts";

export function BLOCK_LENGTH_CODES_TABLE(): Bytes {
  "use inline";
  return madeBLOCK_LENGTH_CODES_TABLE ?? makeBLOCK_LENGTH_CODES_TABLE();
}

let madeBLOCK_LENGTH_CODES_TABLE: ForAll<Bytes | null> = null;
function makeBLOCK_LENGTH_CODES_TABLE(): Bytes {
  "use cold";
  return (madeBLOCK_LENGTH_CODES_TABLE = listed([2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24]));
}

export function CODE_LENGTH_CODE_ORDER_TABLE(): Bytes {
  "use inline";
  return madeCODE_LENGTH_CODE_ORDER_TABLE ?? makeCODE_LENGTH_CODE_ORDER_TABLE();
}

let madeCODE_LENGTH_CODE_ORDER_TABLE: ForAll<Bytes | null> = null;
function makeCODE_LENGTH_CODE_ORDER_TABLE(): Bytes {
  "use cold";
  return (madeCODE_LENGTH_CODE_ORDER_TABLE = listed([1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15]));
}

export function COPY_LENGTH_CODES_TABLE(): Bytes {
  "use inline";
  return madeCOPY_LENGTH_CODES_TABLE ?? makeCOPY_LENGTH_CODES_TABLE();
}

let madeCOPY_LENGTH_CODES_TABLE: ForAll<Bytes | null> = null;
function makeCOPY_LENGTH_CODES_TABLE(): Bytes {
  "use cold";
  return (madeCOPY_LENGTH_CODES_TABLE = listed([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24]));
}

export function INSERT_LENGTH_CODES_TABLE(): Bytes {
  "use inline";
  return madeINSERT_LENGTH_CODES_TABLE ?? makeINSERT_LENGTH_CODES_TABLE();
}

let madeINSERT_LENGTH_CODES_TABLE: ForAll<Bytes | null> = null;
function makeINSERT_LENGTH_CODES_TABLE(): Bytes {
  "use cold";
  return (madeINSERT_LENGTH_CODES_TABLE = listed([0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24]));
}

export function LADDER_TABLE(): Bytes {
  "use inline";
  return madeLADDER_TABLE ?? makeLADDER_TABLE();
}

let madeLADDER_TABLE: ForAll<Bytes | null> = null;
function makeLADDER_TABLE(): Bytes {
  "use cold";
  return (madeLADDER_TABLE = listed([24, 16, 12, 8, 4]));
}

export function LADDER_TABLE_2(): Bytes {
  "use inline";
  return madeLADDER_TABLE_2 ?? makeLADDER_TABLE_2();
}

let madeLADDER_TABLE_2: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_2(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_2 = listed([5, 3]));
}

export function LADDER_TABLE_3(): Bytes {
  "use inline";
  return madeLADDER_TABLE_3 ?? makeLADDER_TABLE_3();
}

let madeLADDER_TABLE_3: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_3(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_3 = listed([10, 5, 3]));
}

export function LADDER_TABLE_4(): Bytes {
  "use inline";
  return madeLADDER_TABLE_4 ?? makeLADDER_TABLE_4();
}

let madeLADDER_TABLE_4: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_4(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_4 = listed([10, 5, 4, 3]));
}

export function LADDER_TABLE_5(): Bytes {
  "use inline";
  return madeLADDER_TABLE_5 ?? makeLADDER_TABLE_5();
}

let madeLADDER_TABLE_5: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_5(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_5 = listed([20, 7, 4, 3]));
}

export function LADDER_TABLE_6(): Bytes {
  "use inline";
  return madeLADDER_TABLE_6 ?? makeLADDER_TABLE_6();
}

let madeLADDER_TABLE_6: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_6(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_6 = listed([24, 10, 7, 4, 3]));
}

export function LADDER_TABLE_7(): Bytes {
  "use inline";
  return madeLADDER_TABLE_7 ?? makeLADDER_TABLE_7();
}

let madeLADDER_TABLE_7: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_7(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_7 = listed([20, 10, 6, 4, 3]));
}

export function LADDER_TABLE_8(): Bytes {
  "use inline";
  return madeLADDER_TABLE_8 ?? makeLADDER_TABLE_8();
}

let madeLADDER_TABLE_8: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_8(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_8 = listed([20, 10, 7, 5, 4, 3]));
}

export function LADDER_TABLE_9(): Bytes {
  "use inline";
  return madeLADDER_TABLE_9 ?? makeLADDER_TABLE_9();
}

let madeLADDER_TABLE_9: ForAll<Bytes | null> = null;
function makeLADDER_TABLE_9(): Bytes {
  "use cold";
  return (madeLADDER_TABLE_9 = listed([24, 14, 10, 7, 5, 4, 3]));
}

export function LENS_TABLE(): Bytes {
  "use inline";
  return madeLENS_TABLE ?? makeLENS_TABLE();
}

let madeLENS_TABLE: ForAll<Bytes | null> = null;
function makeLENS_TABLE(): Bytes {
  "use cold";
  return (madeLENS_TABLE = listed([6, 4, 3]));
}

export function LENS_TABLE_10(): Bytes {
  "use inline";
  return madeLENS_TABLE_10 ?? makeLENS_TABLE_10();
}

let madeLENS_TABLE_10: ForAll<Bytes | null> = null;
function makeLENS_TABLE_10(): Bytes {
  "use cold";
  return (madeLENS_TABLE_10 = listed([13, 8]));
}

export function LENS_TABLE_2(): Bytes {
  "use inline";
  return madeLENS_TABLE_2 ?? makeLENS_TABLE_2();
}

let madeLENS_TABLE_2: ForAll<Bytes | null> = null;
function makeLENS_TABLE_2(): Bytes {
  "use cold";
  return (madeLENS_TABLE_2 = listed([6, 3]));
}

export function LENS_TABLE_3(): Bytes {
  "use inline";
  return madeLENS_TABLE_3 ?? makeLENS_TABLE_3();
}

let madeLENS_TABLE_3: ForAll<Bytes | null> = null;
function makeLENS_TABLE_3(): Bytes {
  "use cold";
  return (madeLENS_TABLE_3 = listed([12, 7, 4]));
}

export function LENS_TABLE_4(): Bytes {
  "use inline";
  return madeLENS_TABLE_4 ?? makeLENS_TABLE_4();
}

let madeLENS_TABLE_4: ForAll<Bytes | null> = null;
function makeLENS_TABLE_4(): Bytes {
  "use cold";
  return (madeLENS_TABLE_4 = listed([7, 4]));
}

export function LENS_TABLE_5(): Bytes {
  "use inline";
  return madeLENS_TABLE_5 ?? makeLENS_TABLE_5();
}

let madeLENS_TABLE_5: ForAll<Bytes | null> = null;
function makeLENS_TABLE_5(): Bytes {
  "use cold";
  return (madeLENS_TABLE_5 = listed([12, 8, 5]));
}

export function LENS_TABLE_6(): Bytes {
  "use inline";
  return madeLENS_TABLE_6 ?? makeLENS_TABLE_6();
}

let madeLENS_TABLE_6: ForAll<Bytes | null> = null;
function makeLENS_TABLE_6(): Bytes {
  "use cold";
  return (madeLENS_TABLE_6 = listed([8, 5]));
}

export function LENS_TABLE_7(): Bytes {
  "use inline";
  return madeLENS_TABLE_7 ?? makeLENS_TABLE_7();
}

let madeLENS_TABLE_7: ForAll<Bytes | null> = null;
function makeLENS_TABLE_7(): Bytes {
  "use cold";
  return (madeLENS_TABLE_7 = listed([16, 8, 6]));
}

export function LENS_TABLE_8(): Bytes {
  "use inline";
  return madeLENS_TABLE_8 ?? makeLENS_TABLE_8();
}

let madeLENS_TABLE_8: ForAll<Bytes | null> = null;
function makeLENS_TABLE_8(): Bytes {
  "use cold";
  return (madeLENS_TABLE_8 = listed([8, 6]));
}

export function LENS_TABLE_9(): Bytes {
  "use inline";
  return madeLENS_TABLE_9 ?? makeLENS_TABLE_9();
}

let madeLENS_TABLE_9: ForAll<Bytes | null> = null;
function makeLENS_TABLE_9(): Bytes {
  "use cold";
  return (madeLENS_TABLE_9 = listed([20, 13, 8]));
}

export function MAGIC_AND_METHOD_TABLE(): Bytes {
  "use inline";
  return madeMAGIC_AND_METHOD_TABLE ?? makeMAGIC_AND_METHOD_TABLE();
}

let madeMAGIC_AND_METHOD_TABLE: ForAll<Bytes | null> = null;
function makeMAGIC_AND_METHOD_TABLE(): Bytes {
  "use cold";
  return (madeMAGIC_AND_METHOD_TABLE = listed([31, 139, 8]));
}

export function MISSING_TABLE(): Bytes {
  "use inline";
  return madeMISSING_TABLE ?? makeMISSING_TABLE();
}

let madeMISSING_TABLE: ForAll<Bytes | null> = null;
function makeMISSING_TABLE(): Bytes {
  "use cold";
  return (madeMISSING_TABLE = listed([3, 9, 14, 17, 20, 21, 22, 22, 21, 20, 18, 16, 13, 10, 6, 2]));
}

export function NEW_TABLE(): Bytes {
  "use inline";
  return madeNEW_TABLE ?? makeNEW_TABLE();
}

let madeNEW_TABLE: ForAll<Bytes | null> = null;
function makeNEW_TABLE(): Bytes {
  "use cold";
  return (madeNEW_TABLE = listed([]));
}

export function SHORT_CODE_BASES_TABLE(): Bytes {
  "use inline";
  return madeSHORT_CODE_BASES_TABLE ?? makeSHORT_CODE_BASES_TABLE();
}

let madeSHORT_CODE_BASES_TABLE: ForAll<Bytes | null> = null;
function makeSHORT_CODE_BASES_TABLE(): Bytes {
  "use cold";
  return (madeSHORT_CODE_BASES_TABLE = listed([0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]));
}

export const BIT_WRITER_WORD: usize = 8;

/** The largest distance alphabet. */
export const HISTOGRAM_DISTANCE_SYMBOLS: usize = newDistanceParams(MAX_POSTFIX_BITS, MAX_DIRECT_CODES, true).alphabet.size;

export function MAGIC_AND_METHOD(): Bytes {
  "use inline";
  return madeMAGIC_AND_METHOD ?? makeMAGIC_AND_METHOD();
}

let madeMAGIC_AND_METHOD: ForAll<Bytes | null> = null;
function makeMAGIC_AND_METHOD(): Bytes {
  "use cold";
  return (madeMAGIC_AND_METHOD = MAGIC_AND_METHOD_TABLE());
}

export const ONE: i32 = 1 << ((24 - 1) >>> 0);

/** The only compression method of both containers. */
export function DEFLATE_METHOD(): u8 {
  "use inline";
  return madeDEFLATE_METHOD ?? makeDEFLATE_METHOD();
}

let madeDEFLATE_METHOD: ForAll<u8 | null> = null;
function makeDEFLATE_METHOD(): u8 {
  "use cold";
  return (madeDEFLATE_METHOD = MAGIC_AND_METHOD()[2]);
}

export function CODE_LENGTH_CODE_ORDER(): Bytes {
  "use inline";
  return madeCODE_LENGTH_CODE_ORDER ?? makeCODE_LENGTH_CODE_ORDER();
}

let madeCODE_LENGTH_CODE_ORDER: ForAll<Bytes | null> = null;
function makeCODE_LENGTH_CODE_ORDER(): Bytes {
  "use cold";
  return (madeCODE_LENGTH_CODE_ORDER = CODE_LENGTH_CODE_ORDER_TABLE());
}

export const BIT_WRITER_BITS_EMPTY: BitWriterBits = new BitWriterBits(0, 0n);

/** The number of bits and their value, for each length that a code for code lengths may have. */
export function CODE_LENGTH_CODE_LENGTH_CODES(): Lasting<[u8, u8][]> {
  "use inline";
  return madeCODE_LENGTH_CODE_LENGTH_CODES ?? makeCODE_LENGTH_CODE_LENGTH_CODES();
}

let madeCODE_LENGTH_CODE_LENGTH_CODES: ForAll<Lasting<[u8, u8][]> | null> = null;
function makeCODE_LENGTH_CODE_LENGTH_CODES(): Lasting<[u8, u8][]> {
  "use cold";
  return (madeCODE_LENGTH_CODE_LENGTH_CODES = [
    [2, 0],
    [4, 7],
    [3, 3],
    [2, 2],
    [2, 1],
    [4, 15],
  ]);
}

export function INSERT_LENGTH_CODES(): Lasting<LengthCode[]> {
  "use inline";
  return madeINSERT_LENGTH_CODES ?? makeINSERT_LENGTH_CODES();
}

let madeINSERT_LENGTH_CODES: ForAll<Lasting<LengthCode[]> | null> = null;
function makeINSERT_LENGTH_CODES(): Lasting<LengthCode[]> {
  "use cold";
  return (madeINSERT_LENGTH_CODES = lengthCodes_24(0, INSERT_LENGTH_CODES_TABLE()));
}

export function INSERT_LENGTH_CODE_SHORT(): Bytes {
  "use inline";
  return madeINSERT_LENGTH_CODE_SHORT ?? makeINSERT_LENGTH_CODE_SHORT();
}

let madeINSERT_LENGTH_CODE_SHORT: ForAll<Bytes | null> = null;
function makeINSERT_LENGTH_CODE_SHORT(): Bytes {
  "use cold";
  return (madeINSERT_LENGTH_CODE_SHORT = codesOfShortLengths_130(INSERT_LENGTH_CODES()));
}

export function LUT_LSB6(): Pinned<ContextLut> {
  "use inline";
  return madeLUT_LSB6 ?? makeLUT_LSB6();
}

let madeLUT_LSB6: ForAll<Pinned<ContextLut> | null> = null;
function makeLUT_LSB6(): Pinned<ContextLut> {
  "use cold";
  return (madeLUT_LSB6 = newContextLut(ContextMode.Lsb6));
}

export function LUT_MSB6(): Pinned<ContextLut> {
  "use inline";
  return madeLUT_MSB6 ?? makeLUT_MSB6();
}

let madeLUT_MSB6: ForAll<Pinned<ContextLut> | null> = null;
function makeLUT_MSB6(): Pinned<ContextLut> {
  "use cold";
  return (madeLUT_MSB6 = newContextLut(ContextMode.Msb6));
}

export function LUT_UTF8(): Pinned<ContextLut> {
  "use inline";
  return madeLUT_UTF8 ?? makeLUT_UTF8();
}

let madeLUT_UTF8: ForAll<Pinned<ContextLut> | null> = null;
function makeLUT_UTF8(): Pinned<ContextLut> {
  "use cold";
  return (madeLUT_UTF8 = newContextLut(ContextMode.Utf8));
}

export const CHECKSUM_ZLIB: Checksum = { kind: ChecksumKind.Adler32, value: ADLER32_START };

export function LUT_SIGNED(): Pinned<ContextLut> {
  "use inline";
  return madeLUT_SIGNED ?? makeLUT_SIGNED();
}

let madeLUT_SIGNED: ForAll<Pinned<ContextLut> | null> = null;
function makeLUT_SIGNED(): Pinned<ContextLut> {
  "use cold";
  return (madeLUT_SIGNED = newContextLut(ContextMode.Signed));
}

/** Which of the last distances each short code refers to, and what it adds. */
export function SHORT_CODE_BASES(): Bytes {
  "use inline";
  return madeSHORT_CODE_BASES ?? makeSHORT_CODE_BASES();
}

let madeSHORT_CODE_BASES: ForAll<Bytes | null> = null;
function makeSHORT_CODE_BASES(): Bytes {
  "use cold";
  return (madeSHORT_CODE_BASES = SHORT_CODE_BASES_TABLE());
}

export const CHECKSUM_GZIP: Checksum = { kind: ChecksumKind.Crc32, crc: 0, len: 0 };

export function SHORT_CODE_DELTAS(): Lasting<i8[]> {
  "use inline";
  return madeSHORT_CODE_DELTAS ?? makeSHORT_CODE_DELTAS();
}

let madeSHORT_CODE_DELTAS: ForAll<Lasting<i8[]> | null> = null;
function makeSHORT_CODE_DELTAS(): Lasting<i8[]> {
  "use cold";
  return (madeSHORT_CODE_DELTAS = [0, 0, 0, 0, -1, 1, -2, 2, -3, 3, -1, 1, -2, 2, -3, 3]);
}

/** Streams of these sizes are not copied if they come in one piece. */
export const BORROWED_SIZES: [usize, usize] = [0x10000, 0x2000000];

/** The last one first. */
export const INITIAL_DISTANCES: [u32, u32, u32, u32] = [4, 11, 15, 16];

export function INSERT(): Lasting<usize[]> {
  "use inline";
  return madeINSERT ?? makeINSERT();
}

let madeINSERT: ForAll<Lasting<usize[]> | null> = null;
function makeINSERT(): Lasting<usize[]> {
  "use cold";
  return (madeINSERT = [0, 0, 0, 0, 8, 8, 0, 16, 8, 16, 16]);
}

export function COPY(): Lasting<usize[]> {
  "use inline";
  return madeCOPY ?? makeCOPY();
}

let madeCOPY: ForAll<Lasting<usize[]> | null> = null;
function makeCOPY(): Lasting<usize[]> {
  "use cold";
  return (madeCOPY = [0, 8, 0, 8, 0, 8, 16, 0, 16, 8, 16]);
}

/** Where [`Margins`] have the kind of distance, the insert code, and the first copy code. */
export function CELLS(): Bytes {
  "use inline";
  return madeCELLS ?? makeCELLS();
}

let madeCELLS: ForAll<Bytes | null> = null;
function makeCELLS(): Bytes {
  "use cold";
  return (madeCELLS = ((): Bytes => {
    const cells: Bytes = zeros(352);
    let symbol: usize = 0 as usize;
    while (symbol < COMMAND_SYMBOLS) {
      const x = commandCodesOf(symbol);
      const insert = x.insert;
      const copy_ = x.copy_;
      const kind = bitOf(symbol < FIRST_COMMAND_WITH_DISTANCE);
      cells
        .subarray((0 + Math.trunc(symbol / MODEL_CELL)) * 4, (0 + Math.trunc(symbol / MODEL_CELL)) * 4 + 4)
        .set(listed([KINDS + kind, (INSERTS + kind * CODES + insert) & 255, (COPIES + kind * CODES + copy_) & 255, 0]));
      symbol += MODEL_CELL;
    }
    return cells;
  })());
}

export function COPY_LENGTH_CODES(): Lasting<LengthCode[]> {
  "use inline";
  return madeCOPY_LENGTH_CODES ?? makeCOPY_LENGTH_CODES();
}

let madeCOPY_LENGTH_CODES: ForAll<Lasting<LengthCode[]> | null> = null;
function makeCOPY_LENGTH_CODES(): Lasting<LengthCode[]> {
  "use cold";
  return (madeCOPY_LENGTH_CODES = lengthCodes_24(2, COPY_LENGTH_CODES_TABLE()));
}

export function COPY_LENGTH_CODE_SHORT(): Bytes {
  "use inline";
  return madeCOPY_LENGTH_CODE_SHORT ?? makeCOPY_LENGTH_CODE_SHORT();
}

let madeCOPY_LENGTH_CODE_SHORT: ForAll<Bytes | null> = null;
function makeCOPY_LENGTH_CODE_SHORT(): Bytes {
  "use cold";
  return (madeCOPY_LENGTH_CODE_SHORT = codesOfShortLengths_134(COPY_LENGTH_CODES()));
}

/** For each length less [`MIN_MATCH_LEN`]. */
export function LENGTH_SLOTS(): Bytes {
  "use inline";
  return madeLENGTH_SLOTS ?? makeLENGTH_SLOTS();
}

let madeLENGTH_SLOTS: ForAll<Bytes | null> = null;
function makeLENGTH_SLOTS(): Bytes {
  "use cold";
  return (madeLENGTH_SLOTS = bytesOf(
    "\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\b\t\t\n\n\u000b\u000b\f\f\f\f\r\r\r\r\u000e\u000e\u000e\u000e\u000f\u000f\u000f\u000f\u0010\u0010\u0010\u0010\u0010\u0010\u0010\u0010\u0011\u0011\u0011\u0011\u0011\u0011\u0011\u0011\u0012\u0012\u0012\u0012\u0012\u0012\u0012\u0012\u0013\u0013\u0013\u0013\u0013\u0013\u0013\u0013\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0014\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0015\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0016\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0017\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0018\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u0019\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001a\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001b\u001c",
  ));
}

export function FIXED(): Pinned<DeflateCodes> {
  "use inline";
  return madeFIXED ?? makeFIXED();
}

let madeFIXED: ForAll<Pinned<DeflateCodes> | null> = null;
function makeFIXED(): Pinned<DeflateCodes> {
  "use cold";
  return (madeFIXED = ((): Pinned<DeflateCodes> => {
    let index: usize = 0;
    const table: Lasting<u32[]> = filled<u32>(
      512,
      index < 0x100 ? codesPacked(staticLitlenCodeword(index), 0, 0) : packedLength(index - 0x100 + MIN_MATCH_LEN),
    );
    while (index < 0x200) {
      table[index] = index < 0x100 ? codesPacked(staticLitlenCodeword(index), 0, 0) : packedLength(index - 0x100 + MIN_MATCH_LEN);
      index++;
    }
    const x2: Lasting<u32[]> = table.slice();
    let index2: usize = 0;
    let x: u32;
    if (index2 < 0x100) {
      x = codesPacked(staticLitlenCodeword(index2), 0, 0);
    } else if (index2 >= 0x100 && index2 < 286) {
      const symbol = int(u64(index2 - 0x100) ^ u64(bitOf(index2 < 0x102)));
      const extraBits2 = geometricSlot(symbol >>> 0, 1, 1).extraBits;
      x = codesPacked(new Codeword(reverseBitsU32(symbol >>> 0) >>> 27, 5), 0, extraBits2);
    } else {
      x = 0;
    }
    const table2: Lasting<u32[]> = filledFew<u32>(512, x);
    while (index2 < 0x200) {
      let x2: u32;
      if (index2 < 0x100) {
        x2 = codesPacked(staticLitlenCodeword(index2), 0, 0);
      } else if (index2 >= 0x100 && index2 < 286) {
        const symbol = int(u64(index2 - 0x100) ^ u64(bitOf(index2 < 0x102)));
        const extraBits2 = geometricSlot(symbol >>> 0, 1, 1).extraBits;
        x2 = codesPacked(new Codeword(reverseBitsU32(symbol >>> 0) >>> 27, 5), 0, extraBits2);
      } else {
        x2 = 0;
      }
      table2[index2] = x2;
      index2++;
    }
    return pinned(new DeflateCodes(x2, table2.slice(), codesPacked(staticLitlenCodeword(END_OF_BLOCK), 0, 0)));
  })());
}

export const TUNING_LITERALS: Tuning = new Tuning(64, 60, 115, 24 * BLOCK_SPLITTER_BIT);

/** Out of reach whatever a short code adds. */
export const UNKNOWN_DISTANCES: [u32, u32, u32, u32] = [0xfffffff0, 0xfffffff0, 0xfffffff0, 0xfffffff0];

export const TUNING_COMMANDS: Tuning = new Tuning(128, 50, 100, 0 + Math.trunc((27 * BLOCK_SPLITTER_BIT) / 2));

export const ALPHABET_LITERALS: Alphabet = new Alphabet(LITERAL_SYMBOLS, bitWidthU32((LITERAL_SYMBOLS - 1) >>> 0));
