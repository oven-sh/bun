// Made by tools/from-rust/bun.sh.
"use on demand";
import "./tables.ts";
import { ch, load32 } from "dough";
import { unreachable } from "../rust/core.ts";
import { bytesOf, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed } from "../rust/buf.ts";
import { filled, madeTimes } from "../rust/vec.ts";
import { afterHeader } from "../rust/icu.ts";
import { DELTA, DTPTNGEN_NUMERIC, DTPTNGEN_SHORT, IX_SMALL_FCD_OFFSET, LESS, LONG, M } from "./constants.ts";
import { NARROW, RBNF_PERCENT, RBNF_SEMICOLON, RES_PATH_SEPARATOR, SHORTER, SUPPRESS_DAY_PERIOD_SPACE, TZFMT_S } from "./constants-2.ts";
import { ULOC_TAG_SEP } from "./constants-3.ts";
import { DtptngenField, FieldType } from "./records-3.ts";
import { IntervalField } from "./records-4.ts";
import { PluralForm, ReldatefmtStyle } from "./records-8.ts";
import { Signum } from "./records-9.ts";
import {
  BYTES_0_2,
  BYTES_1,
  BYTES_2,
  BYTES_2D_1,
  BYTES_2D_2,
  BYTES_2F_PATTERNSLONG,
  BYTES_2F_PATTERNSSHORT,
  BYTES_CURRENCY,
  BYTES_DAY,
  BYTES_DIGIT,
  BYTES_EC,
  BYTES_EN__001,
  BYTES_EN__150,
  BYTES_EN__IN,
  BYTES_ES__419,
  BYTES_FUTURE,
  BYTES_HOUR,
} from "./literals.ts";
import {
  BYTES_LD,
  BYTES_LG,
  BYTES_LS,
  BYTES_MINUTE,
  BYTES_MONTH,
  BYTES_NO,
  BYTES_PAST,
  BYTES_PT__PT,
  BYTES_PUNCT,
  BYTES_QUARTER,
  BYTES_ROOT,
  BYTES_SD,
  BYTES_SECOND,
  BYTES_SG,
  BYTES_SPACE,
  BYTES_SS,
  BYTES_SYMBOL,
  BYTES_WEEK,
  BYTES_YEAR,
} from "./literals-2.ts";
import { BYTES_ZH__HANT__HK } from "./literals-3.ts";
import FILE_ICU_DATA_NFC_NRM from "./text/icu/data/nfc.nrm.txt" with { type: "text" };

export const DT_TYPES: Lasting<[u8, DtptngenField, Lasting<[u8, i16][]>][]> = [
  [
    ch("G"),
    DtptngenField.Era,
    [
      [1, DTPTNGEN_SHORT],
      [4, LONG],
      [5, NARROW],
    ],
  ],
  [ch("y"), DtptngenField.Year, [[1, DTPTNGEN_NUMERIC]]],
  [ch("Y"), DtptngenField.Year, [[1, DTPTNGEN_NUMERIC + DELTA]]],
  [ch("u"), DtptngenField.Year, [[1, DTPTNGEN_NUMERIC + 2 * DELTA]]],
  [ch("r"), DtptngenField.Year, [[1, DTPTNGEN_NUMERIC + 3 * DELTA]]],
  [
    ch("U"),
    DtptngenField.Year,
    [
      [1, DTPTNGEN_SHORT],
      [4, LONG],
      [5, NARROW],
    ],
  ],
  [
    ch("Q"),
    DtptngenField.Quarter,
    [
      [1, DTPTNGEN_NUMERIC],
      [3, DTPTNGEN_SHORT],
      [4, LONG],
      [5, NARROW],
    ],
  ],
  [
    ch("q"),
    DtptngenField.Quarter,
    [
      [1, DTPTNGEN_NUMERIC + DELTA],
      [3, DTPTNGEN_SHORT - DELTA],
      [4, LONG - DELTA],
      [5, NARROW - DELTA],
    ],
  ],
  [
    ch("M"),
    DtptngenField.Month,
    [
      [1, DTPTNGEN_NUMERIC],
      [3, DTPTNGEN_SHORT],
      [4, LONG],
      [5, NARROW],
    ],
  ],
  [
    ch("L"),
    DtptngenField.Month,
    [
      [1, DTPTNGEN_NUMERIC + DELTA],
      [3, DTPTNGEN_SHORT - DELTA],
      [4, LONG - DELTA],
      [5, NARROW - DELTA],
    ],
  ],
  [ch("l"), DtptngenField.Month, [[1, DTPTNGEN_NUMERIC + DELTA]]],
  [ch("w"), DtptngenField.WeekOfYear, [[1, DTPTNGEN_NUMERIC]]],
  [ch("W"), DtptngenField.WeekOfMonth, [[1, DTPTNGEN_NUMERIC]]],
  [
    ch("E"),
    DtptngenField.Weekday,
    [
      [1, DTPTNGEN_SHORT],
      [4, LONG],
      [5, NARROW],
      [6, SHORTER],
    ],
  ],
  [
    ch("c"),
    DtptngenField.Weekday,
    [
      [1, DTPTNGEN_NUMERIC + 2 * DELTA],
      [3, DTPTNGEN_SHORT - 2 * DELTA],
      [4, LONG - 2 * DELTA],
      [5, NARROW - 2 * DELTA],
      [6, SHORTER - 2 * DELTA],
    ],
  ],
  [
    ch("e"),
    DtptngenField.Weekday,
    [
      [1, DTPTNGEN_NUMERIC + DELTA],
      [3, DTPTNGEN_SHORT - DELTA],
      [4, LONG - DELTA],
      [5, NARROW - DELTA],
      [6, SHORTER - DELTA],
    ],
  ],
  [
    ch("d"),
    DtptngenField.Day,
    [
      [1, DTPTNGEN_NUMERIC],
      [3, DTPTNGEN_SHORT],
    ],
  ],
  [ch("g"), DtptngenField.Day, [[1, DTPTNGEN_NUMERIC + DELTA]]],
  [ch("D"), DtptngenField.DayOfYear, [[1, DTPTNGEN_NUMERIC]]],
  [ch("F"), DtptngenField.DayOfWeekInMonth, [[1, DTPTNGEN_NUMERIC]]],
  [
    ch("a"),
    DtptngenField.DayPeriod,
    [
      [1, DTPTNGEN_SHORT],
      [4, LONG],
      [5, NARROW],
    ],
  ],
  [
    ch("b"),
    DtptngenField.DayPeriod,
    [
      [1, DTPTNGEN_SHORT - DELTA],
      [4, LONG - DELTA],
      [5, NARROW - DELTA],
    ],
  ],
  [
    ch("B"),
    DtptngenField.DayPeriod,
    [
      [1, DTPTNGEN_SHORT - 3 * DELTA],
      [4, LONG - 3 * DELTA],
      [5, NARROW - 3 * DELTA],
    ],
  ],
  [ch("H"), DtptngenField.Hour, [[1, DTPTNGEN_NUMERIC + 10 * DELTA]]],
  [ch("k"), DtptngenField.Hour, [[1, DTPTNGEN_NUMERIC + 11 * DELTA]]],
  [ch("h"), DtptngenField.Hour, [[1, DTPTNGEN_NUMERIC]]],
  [ch("K"), DtptngenField.Hour, [[1, DTPTNGEN_NUMERIC + DELTA]]],
  [ch("J"), DtptngenField.Hour, [[1, DTPTNGEN_NUMERIC + 5 * DELTA]]],
  [ch("j"), DtptngenField.Hour, [[1, DTPTNGEN_NUMERIC + 6 * DELTA]]],
  [ch("C"), DtptngenField.Hour, [[1, DTPTNGEN_NUMERIC + 7 * DELTA]]],
  [ch("m"), DtptngenField.Minute, [[1, DTPTNGEN_NUMERIC]]],
  [ch("s"), DtptngenField.Second, [[1, DTPTNGEN_NUMERIC]]],
  [ch("A"), DtptngenField.Second, [[1, DTPTNGEN_NUMERIC + DELTA]]],
  [ch("S"), DtptngenField.FractionalSecond, [[1, DTPTNGEN_NUMERIC]]],
  [
    ch("v"),
    DtptngenField.Zone,
    [
      [1, DTPTNGEN_SHORT - 2 * DELTA],
      [4, LONG - 2 * DELTA],
    ],
  ],
  [
    ch("z"),
    DtptngenField.Zone,
    [
      [1, DTPTNGEN_SHORT],
      [4, LONG],
    ],
  ],
  [
    ch("Z"),
    DtptngenField.Zone,
    [
      [1, NARROW - DELTA],
      [4, LONG - DELTA],
      [5, DTPTNGEN_SHORT - DELTA],
    ],
  ],
  [
    ch("O"),
    DtptngenField.Zone,
    [
      [1, DTPTNGEN_SHORT - DELTA],
      [4, LONG - DELTA],
    ],
  ],
  [
    ch("V"),
    DtptngenField.Zone,
    [
      [1, DTPTNGEN_SHORT - DELTA],
      [2, LONG - DELTA],
      [3, LONG - 1 - DELTA],
      [4, LONG - 2 - DELTA],
    ],
  ],
  [
    ch("X"),
    DtptngenField.Zone,
    [
      [1, NARROW - DELTA],
      [2, DTPTNGEN_SHORT - DELTA],
      [4, LONG - DELTA],
    ],
  ],
  [
    ch("x"),
    DtptngenField.Zone,
    [
      [1, NARROW - DELTA],
      [2, DTPTNGEN_SHORT - DELTA],
      [4, LONG - DELTA],
    ],
  ],
];

export const DT_TYPES_AT_HAND: Inline<Lasting<[u8, DtptngenField, Lasting<[u8, i16][]>][]>, 41> = DT_TYPES.slice();

export const EMPTY_TRIE_TABLE: Bytes = listed([255, 255]);

/** `DT_TYPES` indexed by letter (A to z) and by length (1 to 6, which stands for all greater lengths). */
export const FIELD_TYPES: Lasting<Lasting<(FieldType | null)[]>[]> = ((): Lasting<Lasting<(FieldType | null)[]>[]> => {
  const types: Lasting<Lasting<(FieldType | null)[]>[]> = madeTimes<Lasting<(FieldType | null)[]>>(58, (): Lasting<(FieldType | null)[]> =>
    filled<FieldType | null>(6, null),
  );
  let row: usize = 0 as usize;
  while (row < 41) {
    const x = DT_TYPES_AT_HAND[row];
    const letter = x[0];
    const field = x[1];
    const kinds: Lasting<[u8, i16][]> = x[2];
    let length: u8 = 1 as u8;
    let next: usize = 0 as usize;
    while (length <= 6) {
      if (next < kinds.length && kinds[next][0] === length) next++;
      const x2 = kinds[next - 1];
      const minLength = x2[0];
      const kind = x2[1];
      types[(letter - ch("A")) & 255][length - 1] = new FieldType(field, minLength, kind);
      length = (length + 1) & 255;
    }
    row++;
  }
  return types.map(x => x.slice());
})();

export const FIELD_TYPES_AT_HAND: Inline<Lasting<Lasting<(FieldType | null)[]>[]>, 58> = FIELD_TYPES.slice();

export const FIND_FIELDS_TABLE: Lasting<u16[]> = [M, M];

/** `count_ones` takes a dozen instructions on processors without a popcount instruction. */
export const FLAGS_OFFSET: Bytes = bytesOf(
  "\u0000\u0001\u0001\u0002\u0001\u0002\u0002\u0003\u0001\u0002\u0002\u0003\u0002\u0003\u0003\u0004\u0001\u0002\u0002\u0003\u0002\u0003\u0003\u0004\u0002\u0003\u0003\u0004\u0003\u0004\u0004\u0005\u0001\u0002\u0002\u0003\u0002\u0003\u0003\u0004\u0002\u0003\u0003\u0004\u0003\u0004\u0004\u0005\u0002\u0003\u0003\u0004\u0003\u0004\u0004\u0005\u0003\u0004\u0004\u0005\u0004\u0005\u0005\u0006\u0001\u0002\u0002\u0003\u0002\u0003\u0003\u0004\u0002\u0003\u0003\u0004\u0003\u0004\u0004\u0005\u0002\u0003\u0003\u0004\u0003\u0004\u0004\u0005\u0003\u0004\u0004\u0005\u0004\u0005\u0005\u0006\u0002\u0003\u0003\u0004\u0003\u0004\u0004\u0005\u0003\u0004\u0004\u0005\u0004\u0005\u0005\u0006\u0003\u0004\u0004\u0005\u0004\u0005\u0005\u0006\u0004\u0005\u0005\u0006\u0005\u0006\u0006\u0007",
);

export const FLAGS_OFFSET_AT_HAND: Inline<Bytes, 128> = FLAGS_OFFSET.slice();

export const FOR_LOCALE_TABLE: Lasting<Bytes[]> = [BYTES_2F_PATTERNSLONG, BYTES_2F_PATTERNSSHORT];

export const ID_COMPAT_MATH_START: Lasting<u32[]> = [
  8706, 8711, 8734, 0x1d6c1, 0x1d6db, 0x1d6fb, 0x1d715, 0x1d735, 0x1d74f, 0x1d76f, 0x1d789, 0x1d7a9, 0x1d7c3,
];

export const ID_COMPAT_MATH_START_AT_HAND: Inline<Lasting<u32[]>, 13> = ID_COMPAT_MATH_START.slice();

export const INITIALIZE_TABLE: Lasting<IntervalField[]> = [IntervalField.Date, IntervalField.Month, IntervalField.Year];

export const INIT_DEFAULT_RULE_SET_NAMES: [string, string, string] = ["%spellout-numbering", "%digits-ordinal", "%duration"];

export const INIT_DEFAULT_RULE_SET_TABLE: Lasting<string[]> = [
  INIT_DEFAULT_RULE_SET_NAMES[0],
  INIT_DEFAULT_RULE_SET_NAMES[1],
  INIT_DEFAULT_RULE_SET_NAMES[2],
];

export const INTERVAL_FIELD_ALL: Lasting<IntervalField[]> = [
  IntervalField.Era,
  IntervalField.Year,
  IntervalField.Month,
  IntervalField.Date,
  IntervalField.AmPm,
  IntervalField.Hour,
  IntervalField.Minute,
  IntervalField.Second,
  IntervalField.Millisecond,
];

export const INTERVAL_FIELD_ALL_AT_HAND: Inline<Lasting<IntervalField[]>, 9> = INTERVAL_FIELD_ALL.slice();

export const IN_384_DAYS: Lasting<i32[]> = [0, 30, 59, 89, 118, 148, 178, 207, 237, 266, 296, 325, 355, 0x180];

export const IN_384_DAYS_AT_HAND: Inline<Lasting<i32[]>, 14> = IN_384_DAYS.slice();

export const LCCC_BITS: Lasting<u32[]> = [
  0, 0xffffffff, 0xffff7fff, 0xffff, 248, 0xfffe0000, 0xbfffffff, 950, 0x7ff0000, 0xfffff800, 0x10000, 0x9fc00000, 15775, 0x20000,
  0xffff0000, 0x7ff, 0x200ff800, 0xfbc00000, 16111, 0xe000000, 0xff800000, 0xfffffc00, 0xfffffffb, 0x10000000, 0x1e2000, 0x2000, 0x40000000,
  0x602000, 0x18000000, 0x400, 0x7000000, 3840, 0x3000000, 0x2a00000, 0x3c3e0000, 223, 64, 0x6800000, 0xe0000000, 0x300000, 0x100000,
  0x20040000, 0x200, 0x1800000, 0x9fe00001, 0xbfff0000, 0x1ffff, 16, 0xff800, 0xc00, 0xc0040, 0x800000, 0xfff70000, 0x31021fd, 0x1fff0000,
  0x1ffe2, 0x38000, 0x80000000, 64512, 0x6000000, 0x3ff08000, 0xc0000000, 0x30000, 0x1000, 0x3ffff, 14336, 0x80000, 1, 0xc19d0000, 2,
  0x400000, 0xd0000fd, 0x7108000,
];

export const LCCC_BITS_AT_HAND: Inline<Lasting<u32[]>, 73> = LCCC_BITS.slice();

export const LCCC_INDEX_TABLE: Bytes = listed([
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 5, 6,
  7, 0, 8, 0, 9, 10, 0, 0, 11, 12, 13, 14, 15, 0, 0, 0, 0, 16, 17, 18, 19, 0, 20, 0, 21, 22, 0, 23, 24, 0, 0, 23, 25, 26, 0, 23, 25, 0, 0,
  23, 25, 0, 0, 23, 25, 0, 0, 0, 25, 0, 0, 23, 27, 0, 0, 23, 25, 0, 0, 28, 25, 0, 0, 0, 29, 0, 0, 30, 31, 0, 0, 30, 31, 0, 32, 33, 0, 34,
  35, 0, 36, 0, 0, 37, 0, 0, 25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 38, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 39, 40, 0, 0, 0, 0, 41, 0, 0, 0, 0, 0, 0, 42, 0, 0, 0, 19, 0, 0, 0, 0, 0, 0, 43, 0, 0, 44,
  0, 45, 1, 46, 0, 40, 47, 48, 0, 49, 0, 50, 0, 51, 0, 0, 0, 0, 52, 53, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 54, 55, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 56, 0, 0, 0, 57, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 58, 0, 0, 59, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 60, 61, 0, 0, 62, 0, 0, 0, 0, 0, 0, 0, 0, 36, 63, 0, 0, 0, 0, 47, 64, 0, 65,
  66, 0, 0, 66, 67, 0, 0, 0, 0, 0, 0, 68, 69, 70, 0, 0, 0, 0, 0, 0, 0, 25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 71, 72, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0,
]);

export const LCCC_INDEX: Bytes = LCCC_INDEX_TABLE;

export const LCCC_INDEX_AT_HAND: Inline<Bytes, 2048> = LCCC_INDEX.slice();

/** Excludes the code points in `ID_COMPAT_MATH_START`. */
export const ID_COMPAT_MATH_CONTINUE: [[u32, u32], [u32, u32], [u32, u32], [u32, u32], [u32, u32]] = [
  [178, 179],
  [185, 185],
  [8304, 8304],
  [8308, 8318],
  [0x2080, 8334],
];

export const MAKE_SOURCE_INCLUSIONS_TABLE: Lasting<[u32, u32][]> = [
  ID_COMPAT_MATH_CONTINUE[0],
  ID_COMPAT_MATH_CONTINUE[1],
  ID_COMPAT_MATH_CONTINUE[2],
  ID_COMPAT_MATH_CONTINUE[3],
  ID_COMPAT_MATH_CONTINUE[4],
];

export const MAKE_SUBSTITUTION_TABLE: Lasting<u16[]> = [LESS, LESS];

/** The `UMeasurePrefix` of each of `PREFIX_NAMES`. */
export const MEASUNIT_DATA_PREFIXES: Lasting<i8[]> = [
  60, 57, 54, 51, 48, 45, 42, 39, 36, 33, 32, 31, 29, 28, 27, 24, 21, 18, 15, 12, 9, 6, 3, 0, -52, -53, -54, -55, -56, -57, -58, -59,
];

export const MEASUNIT_DATA_PREFIXES_AT_HAND: Inline<Lasting<i8[]>, 32> = MEASUNIT_DATA_PREFIXES.slice();

export const OFFSETS: [Bytes, Bytes, Bytes, Bytes, Bytes] = [BYTES_2D_2, BYTES_2D_1, BYTES_0_2, BYTES_1, BYTES_2];

export const NAME_INDEX_TABLE: Lasting<Bytes[]> = [OFFSETS[0], OFFSETS[1], OFFSETS[2], OFFSETS[3], OFFSETS[4]];

export const NEW_TABLE: Lasting<u16[]> = [TZFMT_S, TZFMT_S];

export const NEW_TABLE_2: Lasting<Signum[]> = [Signum.Pos, Signum.NegZero, Signum.PosZero, Signum.Neg];

export const NEW_TABLE_3: Lasting<u16[]> = [RBNF_PERCENT, RBNF_PERCENT];

export const TENSES: [Bytes, Bytes] = [BYTES_PAST, BYTES_FUTURE];

export const NUMERIC_INDEX_TABLE: Lasting<Bytes[]> = [TENSES[0], TENSES[1]];

export const OPEN_RELATIVE_TIMES_TABLE: Inline<Lasting<ReldatefmtStyle[]>, 3> = [
  ReldatefmtStyle.Long,
  ReldatefmtStyle.Short,
  ReldatefmtStyle.Narrow,
];

export const PARENTS: Lasting<Bytes[]> = [
  BYTES_EN__001,
  BYTES_EN__150,
  BYTES_EN__IN,
  BYTES_ES__419,
  BYTES_NO,
  BYTES_PT__PT,
  BYTES_ROOT,
  BYTES_ZH__HANT__HK,
];

export const PARENTS_AT_HAND: Inline<Lasting<Bytes[]>, 8> = PARENTS.slice();

export const PLURAL_FORM_ALL: Lasting<PluralForm[]> = [
  PluralForm.Zero,
  PluralForm.One,
  PluralForm.Two,
  PluralForm.Few,
  PluralForm.Many,
  PluralForm.Other,
  PluralForm.Eq0,
  PluralForm.Eq1,
];

export const PLURAL_FORM_ALL_AT_HAND: Inline<Lasting<PluralForm[]>, 8> = PLURAL_FORM_ALL.slice();

/** Each of these is exact. */
export const POWERS_OF_TEN: Lasting<number[]> = [
  1, 10, 100, 1000, 10000, 100000, 1000000, 10000000, 100000000, 1000000000, 10000000000, 100000000000, 1000000000000, 10000000000000,
  100000000000000, 1000000000000000, 10000000000000000, 100000000000000000, 1000000000000000000, 10000000000000000000,
  100000000000000000000, 1e21,
];

export const POWERS_OF_TEN_AT_HAND: Inline<Lasting<number[]>, 22> = POWERS_OF_TEN.slice();

export const REMOVE_LENIENT_PARSE_RULES_TABLE: Lasting<u16[]> = [RBNF_SEMICOLON, RBNF_PERCENT];

/** The names of the reorder codes starting at `UCOL_REORDER_CODE_FIRST`. */
export const COLL_REORDER_CODES: [Bytes, Bytes, Bytes, Bytes, Bytes] = [
  BYTES_SPACE,
  BYTES_PUNCT,
  BYTES_SYMBOL,
  BYTES_CURRENCY,
  BYTES_DIGIT,
];

export const REORDER_CODE_TABLE: Lasting<Bytes[]> = [
  COLL_REORDER_CODES[0],
  COLL_REORDER_CODES[1],
  COLL_REORDER_CODES[2],
  COLL_REORDER_CODES[3],
  COLL_REORDER_CODES[4],
];

export const RES_FIND_LAST_KEY_TABLE: Bytes = listed([RES_PATH_SEPARATOR]);

export const SET_TIME_PATTERNS_TABLE: Lasting<IntervalField[]> = [IntervalField.Minute, IntervalField.Hour, IntervalField.AmPm];

export const NFC_BYTES: Bytes = bytesOf(afterHeader(FILE_ICU_DATA_NFC_NRM));

/** One bit for each 32 BMP code points. It is clear if all their values are 0. */
export const SMALL_FCD: Bytes = ((): Bytes => {
  const at = IX_SMALL_FCD_OFFSET * 4;
  if (!(NFC_BYTES.length - at >= 4)) unreachable();
  const at6 = load32(NFC_BYTES, at);
  if (!(NFC_BYTES.length - at6 >= 256)) unreachable();
  return cut(NFC_BYTES, at6, at6 + 256);
})();

export const SMALL_FCD_AT_HAND: Inline<Bytes, 256> = SMALL_FCD.slice();

export const SUPPRESS_DAY_PERIOD_TABLE: Lasting<u16[]> = [SUPPRESS_DAY_PERIOD_SPACE, SUPPRESS_DAY_PERIOD_SPACE];

export const TCCC_BITS: Lasting<u32[]> = [
  0, 0xffffffff, 0x3e7effbf, 0xbe7effbf, 0xfffcffff, 0x7ef1ff3f, 0xfff3f1f8, 0x7fffff3f, 98307, 0xdfffe000, 0xff31ffcf, 0xcfffffff, 0xfffc0,
  0xffff7fff, 0xffff, 0x1d760, 0x1fc00, 0x187c00, 0x200708b, 0x2000000, 0x708b0000, 0xc00000, 248, 0xfccf0006, 0x33ffcfc, 0xfffe0000,
  0xbfffffff, 950, 0x7ff0000, 124, 0xfffff800, 0x10000, 0x9fc80005, 15775, 0x20000, 0xffff0000, 0x7ff, 0x200ff800, 0xfbc00000, 16111,
  0xe000000, 0xff800000, 0xfffffc00, 0xfffffffb, 0x10120200, 0xff1e2000, 0x10000000, 0xb0002000, 0x40000000, 0x10480000, 0x4e002000, 0x2000,
  0x30002000, 0x602100, 0x18000000, 0x24000400, 0x7000000, 3840, 0x3000000, 0x2a00000, 0x3d7e0000, 223, 64, 0x6800000, 0xe0000000, 0x300000,
  0x100000, 0x20040000, 0x200, 0x1800000, 0x9fe00001, 0xbfff0000, 0x1ffff, 16, 0xff800, 0xc00, 0xc0040, 0x800000, 0xfff70000, 0x31021fd,
  0xbffffff, 0x3ffffff, 0x3f3fffff, 0xaaff3f3f, 0x3fffffff, 0x1fdfffff, 0xefcfffde, 0x1fdc7fff, 0x1fff0000, 0x1ffe2, 0x800, 0xc000000,
  0x4000, 57344, 4624, 80, 658, 0x333e005, 819, 61440, 15375, 0x38000, 0x80000000, 64512, 0x55555000, 0x36db02a5, 0x46100000, 0x47900000,
  0x3ff08000, 0xc0000000, 0x30000, 0x1000, 0x3ffff, 14336, 0x80000, 1, 0xc19d0000, 2, 0x400000, 0xd0000ff, 0x7108000, 0x5f7ffc00, 32731,
];

export const TCCC_BITS_AT_HAND: Inline<Lasting<u32[]>, 123> = TCCC_BITS.slice();

export const TCCC_INDEX_TABLE: Bytes = listed([
  0, 0, 0, 0, 0, 0, 2, 3, 4, 5, 6, 7, 0, 8, 9, 10, 11, 12, 0, 0, 0, 0, 0, 0, 1, 1, 13, 14, 15, 16, 17, 0, 18, 19, 20, 21, 22, 0, 23, 24, 0,
  0, 0, 0, 25, 26, 27, 0, 28, 29, 30, 31, 0, 0, 32, 33, 34, 35, 36, 0, 0, 0, 0, 37, 38, 39, 40, 0, 41, 0, 42, 43, 0, 44, 45, 0, 0, 46, 47,
  48, 0, 49, 50, 0, 0, 46, 51, 0, 0, 46, 52, 0, 0, 0, 51, 0, 0, 46, 53, 0, 0, 46, 51, 0, 0, 54, 51, 0, 0, 0, 55, 0, 0, 56, 57, 0, 0, 56, 57,
  0, 58, 59, 0, 60, 61, 0, 62, 0, 0, 63, 0, 0, 51, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 64, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 65, 66, 0, 0, 0, 0, 67, 0, 0, 0, 0, 0, 0, 68, 0, 0, 0, 40, 0, 0, 0, 0,
  0, 0, 69, 0, 0, 70, 0, 71, 1, 72, 0, 66, 73, 74, 0, 75, 0, 76, 0, 77, 0, 0, 0, 0, 78, 79, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 80, 1, 1,
  81, 82, 1, 83, 84, 1, 85, 86, 87, 0, 0, 0, 0, 0, 0, 88, 89, 0, 90, 0, 0, 91, 92, 93, 0, 94, 95, 96, 97, 98, 99, 0, 100, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 46, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 101, 0, 0, 0, 102, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 103, 104, 105, 106, 104, 105, 107, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 108, 109, 0, 0,
  110, 0, 0, 0, 0, 0, 0, 0, 0, 62, 111, 0, 0, 0, 0, 73, 112, 0, 113, 114, 0, 0, 114, 115, 0, 0, 0, 0, 0, 0, 116, 117, 118, 0, 0, 0, 0, 0, 0,
  0, 51, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 119, 120, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 64, 121, 122, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
]);

export const TCCC_INDEX: Bytes = TCCC_INDEX_TABLE;

export const TCCC_INDEX_AT_HAND: Inline<Bytes, 2048> = TCCC_INDEX.slice();

/** In the order of `NameType`. */
export const TZNAMES_KEYS: Lasting<Bytes[]> = [BYTES_EC, BYTES_LG, BYTES_LS, BYTES_LD, BYTES_SG, BYTES_SS, BYTES_SD];

export const TZNAMES_KEYS_AT_HAND: Inline<Lasting<Bytes[]>, 7> = TZNAMES_KEYS.slice();

export const UCHAR_ADD_PROPERTY_STARTS_TABLE: Lasting<u32[]> = [9, 10, ch("G"), ch("g"), 65319, 65351];

/** All of ASCII except the line feed and ``!#$@[\]^`{|}~``. */
export const INVARIANT_CHARS: [u32, u32, u32, u32] = [0xfffffbff, 0xffffffe5, 0x87fffffe, 0x87fffffe];

export const UCURR_GET_NAME_TABLE: Lasting<u32[]> = [INVARIANT_CHARS[0], INVARIANT_CHARS[1], INVARIANT_CHARS[2], INVARIANT_CHARS[3]];

export const ULOCIMP_TO_LANGUAGE_TAG_TO_TABLE: Bytes = listed([ULOC_TAG_SEP]);

/** A bit for each month of 30 days; bit 11 is the first month. */
export const UMALQURA_MONTHLENGTH: Lasting<u16[]> = [
  2730, 3412, 3785, 1748, 1770, 876, 2733, 1365, 1705, 1938, 2985, 1492, 2778, 1372, 3373, 1685, 1866, 2900, 2922, 1453, 1198, 2639, 1303,
  1675, 1701, 2773, 726, 2395, 1181, 2637, 3366, 3477, 1452, 2486, 698, 2651, 1323, 2709, 1738, 2793, 756, 2422, 694, 2390, 2762, 2980,
  3026, 1497, 732, 2413, 1357, 2725, 2898, 2981, 1460, 2486, 1367, 663, 1355, 1699, 1874, 2917, 1386, 2731, 1323, 3221, 3402, 3493, 1482,
  2774, 2391, 1195, 2379, 2725, 2898, 2922, 1397, 630, 2231, 1115, 1365, 1449, 1460, 2522, 1245, 622, 2358, 2730, 3412, 3506, 1493, 730,
  2395, 1195, 2645, 2889, 2916, 2929, 1460, 2741, 2645, 3365, 3730, 3785, 1748, 2793, 2411, 1195, 2707, 3401, 3492, 3506, 2745, 1210, 2651,
  1323, 2709, 2858, 2901, 1372, 1213, 573, 2333, 2709, 2890, 2906, 1389, 694, 2363, 1179, 1621, 1705, 1876, 2922, 1388, 2733, 1365, 2857,
  2962, 2985, 1492, 2778, 1370, 2731, 1429, 1865, 1892, 2986, 1461, 694, 2646, 3661, 2853, 2898, 2922, 1453, 686, 2351, 1175, 1611, 1701,
  1708, 2774, 1373, 1181, 2637, 3350, 3477, 1450, 1461, 730, 2395, 1197, 1429, 1738, 1764, 2794, 1269, 694, 2390, 2730, 2900, 3026, 1497,
  746, 2413, 1197, 2709, 2890, 2981, 1458, 2485, 1238, 2711, 1351, 1683, 1865, 2901, 1386, 2667, 1323, 2699, 3398, 3491, 1482, 2774, 1243,
  619, 2379, 2725, 2898, 2921, 1397, 374, 2231, 603, 1323, 1381, 1460, 2522, 1261, 365, 2230, 2726, 3410, 3497, 1492, 2778, 2395, 1195,
  1619, 1833, 1890, 2985, 1458, 2741, 1365, 2853, 3474, 3785, 1746, 2793, 1387, 1195, 2645, 3369, 3412, 3498, 2485, 1210, 2619, 1179, 2637,
  2730, 2773, 730, 2397, 1118, 2606, 3226, 3413, 1714, 1721, 1210, 2653, 1325, 2709, 2898, 2984, 2996, 1465, 730, 2394, 2890, 3492, 3793,
  1768, 2922, 1389, 1333, 1685, 3402, 3496, 3540, 1754, 1371, 669, 1579, 2837, 2890, 2965, 1450, 2734, 2350, 3215, 1319, 1685, 1706, 2774,
  1373, 669,
];

export const UMALQURA_MONTHLENGTH_AT_HAND: Inline<Lasting<u16[]>, 301> = UMALQURA_MONTHLENGTH.slice();

export const UM_AL_QURA_YR_START_ESTIMATE_FIX: Lasting<i8[]> = [
  0, 0, -1, 0, -1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, -1, 0, 1, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0,
  -1, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 1, 1, 0, 0, -1, 0, 1, 0, 1, 1, 0, 0, -1, 0, 1, 0, 0, 0,
  -1, 0, 1, 0, 1, 0, 0, 0, -1, 0, 0, 0, 0, -1, -1, 0, -1, 0, 1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, -1, -1, 0, 0, 0, 1, 0, 0,
  -1, -1, 0, -1, 0, 0, -1, -1, 0, -1, 0, -1, 0, 0, -1, -1, 0, 0, 0, 0, 0, 0, -1, 0, 1, 0, 1, 1, 0, 0, -1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0,
  0, 0, -1, 0, 1, 0, 0, -1, -1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 1, 0, 0, -1, 0, 1, 0, 1, 1, 0,
  0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, 0, 0, -1, 0, -1, 0, 1, 0, 0, 0, -1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0,
  0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, 0, -1, -1, 0, -1, 0, 1, 0, 0, -1, -1, 0, 0, 1, 1, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
];

export const UM_AL_QURA_YR_START_ESTIMATE_FIX_AT_HAND: Inline<Lasting<i8[]>, 301> = UM_AL_QURA_YR_START_ESTIMATE_FIX.slice();

/** Resource keys, indexed by `URelativeDateTimeUnit`. */
export const UNITS: Lasting<Bytes[]> = [
  BYTES_YEAR,
  BYTES_QUARTER,
  BYTES_MONTH,
  BYTES_WEEK,
  BYTES_DAY,
  BYTES_HOUR,
  BYTES_MINUTE,
  BYTES_SECOND,
];

export const UNITS_AT_HAND: Inline<Lasting<Bytes[]>, 8> = UNITS.slice();
