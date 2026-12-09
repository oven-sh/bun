// Made by tools/from-rust/bun.sh.
import { ch, i64, u64 } from "dough";

/** Greater values of `accepting` and `look_ahead` are numbers of look-ahead rules. */
export const ACCEPTING_UNCONDITIONAL: usize = 1;
export const ACUTE: u16 = 769;
export const AD: i32 = 1;
export const ADAR_1: i32 = 5;
export const AFTER_CASED: u32 = 1;
export const AFTER_VOWEL_WITH_COMBINING_ACCENT: u32 = 2;
export const AFTER_VOWEL_WITH_PRECOMPOSED_ACCENT: u32 = 4;
export const ALIAS_FIELD: usize = 3;
/** With enough simple units, the values of the last ones are read as aliases. */
export const ALIAS_OFFSET: i32 = 51200;
export const ALTERNATE_MASK: i32 = 12;
/** Amete Alem 5501 is Amete Mihret 1. */
export const AMETE_MIHRET_DELTA: i32 = 5500;
export const AND: i32 = 130;
/** The kernels compare against at most this many set bytes per pass. */
export const ANY_CHAR_SET_MAX: usize = 16;
export const ANY_LEAD_BYTE: u8 = 255;
/** The exclusive upper limit of argument numbers, and the offset that is added to the length of a text segment. */
export const ARG_NUM_LIMIT: usize = 0x100;
export const ASTRONOMICAL_EPOCH: i32 = 0x1dbb17;
export const AT: u16 = 64;
export const BACKWARD_SECONDARY: i32 = 0x800;
/** The time of the new moon at the epoch, counted from the preceding noon. */
export const BAHARAD: i64 = 12084n;
export const BAIL_OUT: u32 = 1;
export const BC: i32 = 0;
export const BEGIN: usize = 0;
export const BIT_BASIC_EMOJI: u32 = 6;
export const BIT_EMOJI: u32 = 0;
export const BIT_EMOJI_COMPONENT: u32 = 4;
export const BIT_EMOJI_MODIFIER: u32 = 2;
export const BIT_EMOJI_MODIFIER_BASE: u32 = 3;
export const BIT_EMOJI_PRESENTATION: u32 = 1;
export const BIT_EXTENDED_PICTOGRAPHIC: u32 = 5;
export const BOTH: u16 = 0x6000;
/** Number of units that an insertion must pass over to trigger `bulk_insert_marks`. */
export const BULK_INSERT_THRESHOLD: usize = 32;
export const BYTES_VIEW_MIN_LINEAR_MATCH: i32 = 48;
export const BYTES_VIEW_VALUE_IS_FINAL: i32 = 0x8000;
export const CACHE_NEAR: i32 = 15;
export const CACHE_SIZE: usize = 128;
export const CALENDAR_UNSET: i8 = 0;
export const CAP_C: u16 = 67;
export const CAP_J: u16 = 74;
export const CASE_AND_TERTIARY_MASK: u32 = 65343;
export const CASE_FIRST: i32 = 0x200;
export const CASE_FIRST_AND_UPPER_MASK: i32 = 0x300;
export const CASE_LEVEL: i32 = 0x400;
export const CHECK_FCD: i32 = 1;
export const CHINA_OFFSET: i32 = 0x1b77400;
export const CIVIL_EPOCH: i32 = 0x1dbb18;
export const CLOSE_BRACE: u16 = 125;
export const COLLATIONFASTLATIN_CASE_MASK: u32 = 24;
/** The primary of U+FFFF. */
export const COLLATIONFASTLATIN_MAX_SHORT: u32 = 64512;
export const COLLATIONFASTLATIN_VERSION: u16 = 2;
/** Stands for the Jamo of a syllable and the result of a discontiguous contraction. */
export const COLLATIONITERATOR_NO_CODE_POINT: u32 = 0xffffffff;
export const COLLATIONSETTINGS_NUMERIC: i32 = 2;
export const COLON: u16 = 58;
export const COMMON: u32 = 192;
export const COMMON_SEC: u32 = 160;
export const COMMON_SECONDARY_CE: u32 = 0x5000000;
export const COMMON_SEC_AND_TER_CE: u32 = 0x5000500;
export const COMMON_TER: u32 = 0;
export const COMMON_TERTIARY_CE: u32 = 0x500;
export const COMPACT_FIELD: u8 = 44;
export const COMP_1_LAST_TUPLE: u16 = 0x8000;
export const COMP_1_TRAIL_LIMIT: u32 = 13312;
export const COMP_1_TRAIL_MASK: u16 = 32766;
export const COMP_1_TRAIL_SHIFT: u32 = 9;
export const COMP_1_TRIPLE: u16 = 1;
export const COMP_2_TRAIL_MASK: u16 = 65472;
export const COMP_2_TRAIL_SHIFT: u32 = 6;
export const CONDITIONAL: u16 = 0xc000;
/** Marks the index of a contraction list: the default mapping, then one entry per suffix character in ascending order. */
export const CONTRACTION: u32 = 0x400;
export const CONTRACTION_TAG: u32 = 9;
/** Every suffix begins with lccc != 0. */
export const CONTRACT_NEXT_CCC: u32 = 0x200;
/** The character has no mapping without a suffix: the default CE32 falls back to a shorter prefix. */
export const CONTRACT_SINGLE_CP_NO_MATCH: u32 = 0x100;
/** Some suffix ends with lccc != 0. */
export const CONTRACT_TRAILING_CCC: u32 = 0x400;
/** The character index in the first unit of a contraction entry. All bits are set in the default and the end entry. */
export const CONTR_CHAR_MASK: u32 = 0x1ff;
/** The shift of the length in the first unit of a contraction entry: 1 is `BAIL_OUT`, 2 is one mini CE, 3 is two. */
export const CONTR_LENGTH_SHIFT: u32 = 9;
export const COUNT: usize = 8;
export const CP_PER_INDEX_2_ENTRY: u32 = 0x200;
export const CREATE_INSTANCE_FOR_LOCALE_CAPACITY: usize = 96;
/** The Gregorian year in which the first cycle of 60 years begins. */
export const CYCLE_EPOCH: i32 = -2636;
export const D: u16 = 0x8000;
export const DATA2126: u16 = 5033;
export const DATE_OFFSET: usize = 4;
export const DATE_TIME: usize = 8;
export const DATE_TIME_OFFSET: usize = 9;
export const DAYS_FROM_1_TO_1970: i32 = 0xaf93a;
export const DAY_PARTS: i64 = 25920n;
export const DAY_PERIOD_NOON: u8 = 1;
export const DEFAULT_CAPACITY: usize = 40;
/** The minimum precision of a result. A longer left operand raises it to its own length. */
export const DEFAULT_DIGITS: usize = 34;
export const DEFAULT_RULE: i64 = -4n;
/** `PRIMES[DEFAULT_PRIME_INDEX]` */
export const DEFAULT_SIZE: usize = 127;
export const DELTA: i16 = 16;
export const DELTA_SHIFT: u16 = 3;
export const DELTA_TCCC_1: u16 = 2;
export const DELTA_TCCC_MASK: u16 = 6;
export const DENORMAL_EXPONENT: i32 = -1074;
export const DHU_AL_HIJJAH: i32 = 11;
export const DICTIONARYDATA_MAX_DELTA: i32 = 253;
export const DICT_CATEGORIES_START: usize = 2;
export const DIFFERENT_FIELD: u32 = 0x1000;
export const DIGIT_NINE: u16 = 57;
export const DIGIT_TAG: u32 = 10;
export const DIGIT_ZERO: u16 = 48;
export const DTFMTSYM_MAX_DEPTH: usize = 32;
export const DTITVFMT_QUOTE: u16 = 39;
export const DTPTNGEN_DATE_FIELDS: u16 = 0x3ff;
export const DTPTNGEN_DOT: u16 = 46;
export const DTPTNGEN_NUMERIC: i16 = 0x100;
export const DTPTNGEN_QUOTE: u16 = 39;
export const DTPTNGEN_SHORT: i16 = -259;
/** 1 January -32768. The start of an era without `start`. */
export const EARLIEST: i32 = -0x7ffffeff;
/** The bit that marks the last byte of a subtag in the trie. */
export const END_OF_SUBTAG: u8 = 128;
export const ENUM_RANGES_LIMIT: u32 = 0x110000;
/** The category of `{eof}`. */
export const EOF_CATEGORY: usize = 1;
export const EOS: u32 = 2;
/** The Julian day before the epoch. */
export const EPOCH: i32 = 0x54f5d;
export const EPOCH_START_AS_JULIAN_DAY: i32 = 0x253d8c;
export const EPOCH_YEAR: i32 = 1970;
export const EQUALS: u16 = 61;
export const ERROR_VALUE_NEG_DATA_OFFSET: usize = 1;
/** Marks a complex mapping or a delta that does not fit. */
export const EXC: i8 = -128;
/** Exclusion and Limited_Use cannot be combined, so both bits together mark a value that excludes all others. */
export const EXCLUSIVE: u32 = 48;
/** Marks the index of two mini CEs. */
export const EXPANSION: u32 = 0x800;
export const EXPANSION32_TAG: u32 = 5;
export const EXPANSION_TAG: u32 = 6;
export const EXPONENT: u16 = 69;
export const EXTENSION_CAPACITY: usize = 4;
export const FALLBACK_CE32: u32 = 192;
export const FAST_DATA_MASK: u32 = 63;
/** Where the index-1 entry of U+0000 would be in a fast trie. Those of the BMP are omitted. */
export const FAST_INDEX_1: u32 = 1020;
export const FAST_SHIFT: u32 = 6;
export const FILTEREDBRK_MAX_LENGTH: usize = 0xffff;
export const FILTEREDBRK_SPACE: u16 = 32;
export const FIND_CALENDAR_TYPE_CAPACITY: usize = 0x102;
export const FIND_TARGET_POUND: u16 = 35;
export const FORWARD_TABLE: usize = 4;
export const FOR_STANDALONE: usize = 1;
export const FRACTIONAL_SECOND: u16 = 0x4000;
export const FULL_STOP: u16 = 46;
/** Marks numeric characters that have no specific field. */
export const GENERAL_NUMERIC_FIELD: u8 = 1;
export const GREATER: u16 = 62;
export const GREEK_UPPER_A: u16 = 0x4000;
export const GROUPING_SEPARATOR: u8 = 38;
export const GROUP_SHIFT: u32 = 5;
export const H: u16 = 72;
export const HANGUL_BASE: u32 = 44032;
export const HANGUL_COUNT: u32 = 11172;
export const HANGUL_NO_SPECIAL_JAMO: u32 = 0x100;
export const HANGUL_TAG: u32 = 12;
/** 年 */
export const HAN_YEAR_CHAR: u16 = 24180;
export const HASH: u16 = 35;
export const HAS_ACCENT: u16 = 0x4000;
export const HAS_COMBINING_DIALYTIKA: u32 = 0x10000;
export const HAS_COMP_BOUNDARY_AFTER: u16 = 1;
export const HAS_DIALYTIKA: u16 = 0x8000;
export const HAS_EITHER_DIALYTIKA: u32 = 0x18000;
export const HAS_OTHER_GREEK_DIACRITIC: u32 = 0x20000;
/** A bit of `fast_latin_options` that no option has: a case level after the secondary level, or levels after the tertiary. */
export const HAS_RARE_LEVELS: i32 = 128;
export const HAS_VOWEL: u16 = 0x1000;
export const HAS_VOWEL_AND_ACCENT: u32 = 0x5000;
export const HAS_VOWEL_AND_ACCENT_AND_DIALYTIKA: u32 = 53248;
export const HAS_YPOGEGRAMMENI: u16 = 0x2000;
export const HEADER_LENGTH: usize = 20;
export const HEADER_SIZE: usize = 16;
export const HESHVAN: i32 = 1;
export const HIDDEN_BIT: u64 = 0x10000000000000n;
export const HIGH_VALUE_NEG_DATA_OFFSET: usize = 2;
export const HOUR: u8 = 1;
export const HOUR_PARTS: i64 = 1080n;
export const IMPLICIT_TAG: u32 = 15;
export const IMPROPER_FRACTION_RULE: i64 = -2n;
export const INDEX_2_MASK: u32 = 31;
export const INDEX_3_MASK: u32 = 31;
export const INDEX_MASK: u32 = 0x3ff;
export const INDIAN_ERA_START: i32 = 78;
export const INDIAN_YEAR_START: i32 = 80;
export const INERT: u16 = 1;
export const INFINITY: u16 = 8734;
export const INFINITY_FLAG: u8 = 2;
export const INFINITY_RULE: i64 = -5n;
export const INITIAL_PER: i32 = 192;
export const INLINE_DIGITS: usize = 40;
export const INTEGER: u8 = 32;
export const INTERNALLY_SET: i8 = 1;
export const IX_BYTE_TRIES_OFFSET: usize = 1;
export const IX_COUNT: usize = 21;
export const IX_CPTRIE_OFFSET: usize = 0;
export const IX_EXTRA_DATA_OFFSET: usize = 1;
export const IX_INDEXES_LENGTH: usize = 0;
/** Index of the Jamo CE32s in the CE32 array, or negative if there are none. */
export const IX_JAMO_CE32S_START: usize = 4;
export const IX_LIMIT_NO_NO: usize = 12;
export const IX_MIN_COMP_NO_MAYBE_CP: usize = 9;
export const IX_MIN_DECOMP_NO_CP: usize = 8;
export const IX_MIN_MAYBE_NO: usize = 20;
export const IX_MIN_MAYBE_YES: usize = 13;
export const IX_MIN_NO_NO: usize = 11;
export const IX_MIN_NO_NO_COMP_BOUNDARY_BEFORE: usize = 15;
export const IX_MIN_NO_NO_COMP_NO_MAYBE_CC: usize = 16;
export const IX_MIN_NO_NO_EMPTY: usize = 17;
export const IX_MIN_YES_NO: usize = 10;
export const IX_MIN_YES_NO_MAPPINGS_ONLY: usize = 14;
export const IX_NORM_TRIE_OFFSET: usize = 0;
/** Bits 31..24: numeric primary; 23..16: version of the fast Latin table, 0 for none; 15..0: options. */
export const IX_OPTIONS: usize = 1;
export const IX_SMALL_FCD_OFFSET: usize = 2;
export const IX_STRING_TRIE_OFFSET: usize = 0;
export const IX_TRANSFORM: usize = 5;
export const IX_TRIE_TYPE: usize = 4;
export const IX_VALUE_MAPS_OFFSET: usize = 0;
/** Number of L, V and T Jamo. */
export const JAMO_CE32S_LENGTH: usize = 67;
export const JAMO_L: u16 = 2;
export const JAMO_L_BASE: u32 = 0x1100;
export const JAMO_L_COUNT: u32 = 19;
export const JAMO_T_BASE: u32 = 4519;
export const JAMO_T_COUNT: u32 = 28;
export const JAMO_VT: u16 = 65024;
export const JAMO_V_BASE: u32 = 4449;
export const JAMO_V_COUNT: u32 = 21;
export const JAN_1_1_JULIAN_DAY: i32 = 0x1a4452;
export const KISLEV: i32 = 2;
/** Marks the last script of an ascending list. */
export const LAST_SCRIPT: u16 = 0x8000;
/** The extended year of the Hebrew, Chinese and Dangi calendars is clamped to this magnitude. */
export const LAST_YEAR: i32 = 0x4c4b40;
export const LATIN_EXPANSION_TAG: u32 = 4;
export const LATIN_LIMIT: usize = 0x180;
export const LDMLEXT: u8 = ch("u");
export const LEAD_ALL_FALLBACK: u32 = 0x100;
export const LEAD_ALL_UNASSIGNED: u32 = 0;
/** The token table entry of the first byte of a two-byte token number. */
export const LEAD_BYTE: u16 = 65534;
export const LEAD_SURROGATE_TAG: u32 = 13;
export const LEAD_TYPE_MASK: u32 = 0x300;
export const LEAP_YEAR: i32 = 0;
export const LEFT_CURLY_BRACE: u16 = 123;
export const LESS: u16 = 60;
/** The token table entry of a byte that stands for itself. */
export const LETTER: u16 = 0xffff;
export const LINES_PER_GROUP: usize = 32;
export const LITERAL_FIELD: u8 = 64;
export const LOAD_ALIASES_SPACE: u16 = 32;
export const LOCID_NAME_INLINE_CAPACITY: usize = 30;
/** log10(2) * 2^22. The floor of a product with it is exact for every exponent of a double. */
export const LOG10_2: i32 = 0x134413;
/** log10(4/3) * 2^22, with the same precision. */
export const LOG10_4_3: i32 = 0x7feff;
export const LONG: i16 = -0x104;
export const LONG_PRIMARY_CE32_LOW_BYTE: u8 = 193;
export const LONG_PRIMARY_MASK: u32 = 65528;
export const LONG_PRIMARY_TAG: u32 = 1;
export const LONG_SECONDARY_TAG: u32 = 2;
export const LOOKAHEAD: usize = 3;
export const LOOK_AHEAD_RESULTS_SIZE: usize = 3;
export const LOWER_CASE: u32 = 8;
export const LOW_J: u16 = 106;
export const LSCP: u32 = 0x140;
export const M: u16 = 109;
export const MAGIC: usize = 0;
export const MAPPING_HAS_CCC_LCCC_WORD: u16 = 128;
export const MAPPING_LENGTH_MASK: u16 = 31;
export const MAX_BEAUFORT: usize = 17;
export const MAX_BRANCH_LINEAR_SUB_NODE_LENGTH: usize = 5;
export const MAX_CHANGES: u32 = 0x2000;
export const MAX_CHARSET_LENGTH: usize = 64;
export const MAX_CLUSTER_LENGTH: usize = 10;
export const MAX_DISTANCE: u32 = 0xffff;
/** The digits of `i32::MAX`. */
export const MAX_FAST_DIGITS: i32 = 10;
export const MAX_FORMATTED_DIGITS: i32 = 0xf423f;
/** Two substitutions in a rule double the work at each level. The cost of a rule includes its text. */
export const MAX_FORMAT_WORK: u32 = 0x10000000;
/** The most fields of seconds that get a fraction. Each repeats the decimal separator, which has any length. */
export const MAX_FRACTIONS: usize = 50;
export const MAX_INT64_IN_DOUBLE: i64 = 0x1fffffffffffffn;
export const MAX_INT_COUNT: usize = 10;
export const MAX_INT_FRAC_SIG: i32 = 999;
/** Bounds the loops that aliases or `%%Parent` can make endless. */
export const MAX_ITERATIONS: u32 = 0x2000;
/** Recursion limit: in damaged data a Jamo may skip a mark that has the Hangul tag. */
export const MAX_JAMO_DEPTH: u8 = 100;
export const MAX_KATAKANA_GROUP_LENGTH: usize = 20;
export const MAX_LONG: u64 = 0x2386f26fc0ffffn;
/** Maximum absolute power of ten of the most significant digit. */
export const MAX_MAGNITUDE: i32 = 0x3b9ac9ff;
export const MAX_NAME_LENGTH: usize = 8;
export const MAX_NESTED_LEVELS: usize = 0x3ff;
export const MAX_NUM_SCRIPT_RANGES: usize = 0x100;
export const MAX_NUM_SPECIAL_REORDER_CODES: i32 = 8;
export const MAX_OFFSET: u32 = 0x5265c00;
export const MAX_POSITIVE_INT: u32 = 56632;
export const MAX_RANGE: u16 = 0x1000;
export const MAX_SEGMENT_LENGTH: usize = 65279;
/** Upper bound on the significant digits of a number halfway between two doubles. */
export const MAX_SIGNIFICANT_DIGITS: usize = 772;
export const MAX_SNLP: u32 = 255;
/** A text on the heap that outgrows this length becomes bogus. */
export const MAX_STRING_CAPACITY: usize = 0x7ffffff5;
export const MAX_UNICODE: u32 = 0x10ffff;
export const MAX_U_NOTATION_LEN: usize = 12;
export const MAX_VALUE_LENGTH: usize = 0x3ff;
export const MAX_VARIABLE_MASK: i32 = 112;
export const MAX_VARIABLE_SHIFT: i32 = 4;
