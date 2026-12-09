// Made by tools/from-rust/bun.sh.
import "./tables.ts";
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { filled, filledFew } from "../rust/vec.ts";
import { bitWidthU32 } from "../rust/integers.ts";
import { BLOCK_LENGTH_SYMBOLS, BLOCK_SPLITTER_BIT, COMMAND_SYMBOLS, FIRST_COMMAND_WITH_DISTANCE } from "./constants.ts";
import { Alphabet } from "./records.ts";
import { Meaning, ParserPrices } from "./records-2.ts";
import { Tuning } from "./records-3.ts";
import { BYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1, BYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4 } from "./literals.ts";
import { COPY_LENGTH_CODES, INSERT_LENGTH_CODES } from "./tables.ts";
import { mEANINGSMeaning } from "./brotli-encoder-command.ts";
import { commandCodesOf } from "./brotli-format.ts";

export function COMBINE_LENGTH_CODES_SYMBOLS(): Lasting<u16[]> {
  "use inline";
  return madeCOMBINE_LENGTH_CODES_SYMBOLS ?? makeCOMBINE_LENGTH_CODES_SYMBOLS();
}

let madeCOMBINE_LENGTH_CODES_SYMBOLS: ForAll<Lasting<u16[]> | null> = null;
function makeCOMBINE_LENGTH_CODES_SYMBOLS(): Lasting<u16[]> {
  "use cold";
  return (madeCOMBINE_LENGTH_CODES_SYMBOLS = ((): Lasting<u16[]> => {
    const symbols: Lasting<u16[]> = filled<u16>(2048, 0);
    let symbol: usize = COMMAND_SYMBOLS;
    while (symbol > 0) {
      symbol--;
      const x = commandCodesOf(symbol);
      const insert = x.insert;
      const copy_ = x.copy_;
      symbols[(32 + insert) * 32 + copy_] = symbol & 0xffff;
      if (symbol >= FIRST_COMMAND_WITH_DISTANCE) symbols[insert * 32 + copy_] = symbol & 0xffff;
    }
    return symbols;
  })());
}

export const ALPHABET_COMMANDS: Alphabet = new Alphabet(COMMAND_SYMBOLS, bitWidthU32((COMMAND_SYMBOLS - 1) >>> 0));

export const ALPHABET_BLOCK_LENGTHS: Alphabet = new Alphabet(BLOCK_LENGTH_SYMBOLS, bitWidthU32((BLOCK_LENGTH_SYMBOLS - 1) >>> 0));

export const TUNING_DISTANCES: Tuning = new Tuning(128, 50, 115, 17 * BLOCK_SPLITTER_BIT);

export const PARSER_PRICES_FIXED: ParserPrices = new ParserPrices(132, 192);

export const GUESSED: f32 = Math.fround(60);

/** Of each command symbol. */
export function MEANINGS(): Lasting<Meaning[]> {
  "use inline";
  return madeMEANINGS ?? makeMEANINGS();
}

let madeMEANINGS: ForAll<Lasting<Meaning[]> | null> = null;
function makeMEANINGS(): Lasting<Meaning[]> {
  "use cold";
  return (madeMEANINGS = ((): Lasting<Meaning[]> => {
    const meanings: Lasting<Meaning[]> = filledFew<Meaning>(1024, mEANINGSMeaning(INSERT_LENGTH_CODES()[0], COPY_LENGTH_CODES()[0]));
    let symbol: usize = 0;
    while (symbol < COMMAND_SYMBOLS) {
      const x = commandCodesOf(symbol);
      const insert = x.insert;
      const copy_ = x.copy_;
      meanings[symbol] = mEANINGSMeaning(INSERT_LENGTH_CODES()[insert], COPY_LENGTH_CODES()[copy_]);
      symbol++;
    }
    return meanings;
  })());
}

export function COSTS_SHORT(): Bytes {
  "use inline";
  return madeCOSTS_SHORT ?? makeCOSTS_SHORT();
}

let madeCOSTS_SHORT: ForAll<Bytes | null> = null;
function makeCOSTS_SHORT(): Bytes {
  "use cold";
  return (madeCOSTS_SHORT = kept(BYTES_0_0_0_0_0_0_0_0_0_0_0_1_1_1_1_1()));
}

export function COSTS_LONG(): Bytes {
  "use inline";
  return madeCOSTS_LONG ?? makeCOSTS_LONG();
}

let madeCOSTS_LONG: ForAll<Bytes | null> = null;
function makeCOSTS_LONG(): Bytes {
  "use cold";
  return (madeCOSTS_LONG = kept(BYTES_0_1_2_2_3_3_3_3_4_4_4_4_4_4_4_4()));
}
