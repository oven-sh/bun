// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";

export const ADLER32_START: u32 = 1;
export const BACK: usize = 224;
export const BATCH_SIZE: usize = 0x180;
export const BEHIND: usize = 65632;
/** For one write. */
export const BIT_WRITER_BITS_MAX_COUNT: u32 = 56;
/** How far past the bytes that it completes a flush writes. */
export const BIT_WRITER_SLACK: usize = 8;
export const BLOCK_LENGTH_SYMBOLS: usize = 26;
export const BLOCK_SPLITTER_BIT: u16 = 32;
export const BLOCK_SPLITTER_LANES: usize = 16;
export const BUCKET_LIMIT: u8 = 32;
/** Costs are in sixteenths. */
export const CLUSTER_BIT: i32 = 16;
export const CLUSTER_LANES: usize = 8;
export const CLUSTER_NONE: u32 = 0xffffffff;
export const CODES: usize = 24;
export const CODE_EMPTY: u64 = 0n;
export const CODE_LENGTH_BITS: u32 = 6;
export const COMMAND_SYMBOLS: usize = 704;
export const COPIES: usize = 176;
export const DEFLATE_LEVEL_DEFAULT: u8 = 6;
export const DEFLATE_SCRATCH_LEN: usize = 0x29000;
export const DISTANCES: usize = 0;
export const DISTANCE_CODE_OFFSET: usize = 15;
export const DISTANCE_CONTEXTS: usize = 4;
export const DISTANCE_SHORT_CODES: u32 = 16;
export const DYNAMIC: u32 = 2;
export const DYNAMIC_UNMADE: u8 = 0;
/** What qualities 0 and 1 keep of the input so far. */
export const EAGER_HISTORY: usize = 0x1000;
export const END_OF_BLOCK: usize = 0x100;
/** The least for qualities 0 and 1. */
export const FAST_WINDOW_BITS: u32 = 18;
/** Above this, glibc's `memset` takes `rep stosb`, which is slower. */
export const FILL_LEN: usize = 0x800;
/** The command symbols before it use the last distance. */
export const FIRST_COMMAND_WITH_DISTANCE: usize = 128;
export const FIRST_LENGTH_SYMBOL: usize = 0x101;
export const FORMAT_MIN_WINDOW_BITS: u8 = 8;
export const GIB: u64 = 0x40000000n;
/** So many buckets have fewer than 2^16 entries. */
export const GROUP_SIZE: usize = 0x400;
export const HASH_MULTIPLIER_64: u64 = 0x1fe35a7bd3579bd3n;
export const HEADER_LEN: usize = 10;
export const INITIAL_REPEATED_CODE_LENGTH: u8 = 8;
export const INSERTS: usize = 128;
export const IS_MOSTLY_UTF8_BATCH: usize = 48;
export const KINDS: usize = 224;
export const LADDER_LEN: usize = 0xce000;
export const LARGE_MAX_DISTANCE_BITS: u32 = 62;
export const LARGE_MAX_WINDOW_BITS: u32 = 30;
/** How many elements after the leaves the kernel may copy to the same index: `kLeafGroup` in highway_brotli.cpp. */
export const LEAF_SLACK: usize = 16;
export const LITERALS_SLACK: usize = 16;
export const LITERAL_CONTEXTS: usize = 64;
/** In the unit of [`Costs`]. */
export const LITERAL_COST: u8 = 16;
export const LITERAL_SYMBOLS: usize = 0x100;
export const LITLEN_SYMBOLS: usize = 0x120;
export const MADE_UP: usize = 226;
export const MARGIN: usize = 8;
export const MATCH_CHUNK: usize = 0x200;
export const MAX_ALLOWED_DISTANCE: u32 = 0x7ffffffc;
/** So many positions are hashed at once, and matches go so much further. */
export const MAX_BATCH: usize = 0x2000;
export const MAX_BLOCK_BITS: u32 = 24;
export const MAX_CLUSTERS: usize = 0x100;
export const MAX_CODE_LENGTH: usize = 15;
export const MAX_CODE_LENGTH_CODE_LENGTH: usize = 5;
/** For more, glibc's `memcpy` may take `rep movsb`. */
export const MAX_COPIED_BY_VECTORS: usize = 0x800;
export const MAX_DICTIONARY_SIZE: usize = 0x40000000;
export const MAX_DIRECT_CODES: u32 = 120;
export const MAX_DISTANCE_BITS: u32 = 24;
/** The kernel compares each leaf with each. */
export const MAX_FOR_KERNEL: usize = 128;
/** Offsets have 31 bits. */
export const MAX_HISTORY: usize = 0x20000000;
/** More would take tables that are twice as long. */
export const MAX_INPUT: usize = 6656;
/** The positions that get room on a mere hint. */
export const MAX_IN_ADVANCE: usize = 0x400000;
export const MAX_MATCH_LEN: usize = 0x102;
export const MAX_METADATA_SIZE: usize = 0x1000000;
export const MAX_META_BLOCK_SIZE: usize = 0x1000000;
export const MAX_OVERRUN: usize = 0x120;
export const MAX_POSTFIX_BITS: u32 = 3;
export const MAX_QUALITY: i32 = 11;
export const MAX_RUN_LENGTH_CODE: u32 = 6;
/** While all stamped positions are below, an entry from [`FRONT`] or more in front of the input has no effect. */
export const MAX_SAFE_STAMP: u32 = 0x8000;
export const MAX_STORED_LEN: usize = 0xffff;
/** More would overflow. */
export const MAX_SYMBOLS: usize = 0xc0000;
export const MAX_TABLES: usize = 7;
export const MAX_TABLE_LEN: usize = 0x8000;
/** So that no symbol is used 32768 times. */
export const MAX_TOKENS: usize = 0x3fff;
export const MAX_TYPES: usize = 64;
/** More are hashed on their own, or little of the batch would be left. */
export const MAX_UNHASHED: u32 = 0x200;
export const MAX_WINDOW_BITS: u32 = 24;
export const MAX_WORD_ADDRESS: usize = 0x3c800;
export const METHOD_AND_WINDOW: u16 = 120;
/** How many bytes have to come before what is parsed. */
export const MIN_BEFORE: usize = 32;
export const MIN_BLOCK_BITS: u32 = 16;
/** The last block may be shorter. */
export const MIN_BLOCK_LEN: usize = 5000;
export const MIN_MATCH_LEN: usize = 3;
export const MIN_QUALITY: i32 = 0;
/** What `max_compressed_size` allows a header for. */
export const MIN_STORED: usize = 0x4000;
export const MIN_WINDOW_BITS: u32 = 10;
export const MODEL_BIT: i32 = 0x8000;
export const MODEL_CELL: usize = 8;
export const MODE_FONT: u32 = 2;
/** The window has room on both sides, so that no index of 16 bits leads a kernel out of it. `FRONT` is by so much larger. */
export const MORE_IN_FRONT: u32 = 0x8000;
/** The same for each of the other distance symbols. */
export const OTHER_DISTANCE: u16 = 35;
/** How many bytes have to come after what is parsed. */
export const PADDING_AFTER: usize = 80;
/** With so many before it, the first byte is found as well as any other. */
export const PADDING_BEFORE: usize = 160;
/** No system has smaller pages. */
export const PAGE_LEN: usize = 0x1000;
/** Codes for few symbols are longer than they ought to be. */
export const PARSER_PRICES_MIN: u32 = 40;
/** Not 0, or copies would be slow on AMD: https://sourceware.org/bugzilla/show_bug.cgi?id=30994 */
export const PENDING_START: usize = 64;
/** The bits after that of [`PathFinder::prior`]. */
export const POINT: u32 = 20;
/** A meta-block of up to this size is stored as is. */
export const QUICK_MAX_ALWAYS_STORED: usize = 2;
export const REPEAT_PREVIOUS_CODE_LENGTH: u8 = 16;
export const REPEAT_ZERO_CODE_LENGTH: u8 = 17;
/** How many symbols at the end of either code have static codewords but no meaning. */
export const RESERVED_SYMBOLS: usize = 2;
export const SAMPLE: usize = 48;
export const SAMPLE_RATE: usize = 13;
/** So little input is short. */
export const SHORT_LEN: u32 = 0x800;
/** So much can be read after the input. */
export const SLACK: usize = 136;
/** After the codes of the literals, for those of the commands and distances of a batch with their extra bits. */
export const SLOTS: usize = 128;
/** Fits a quicker multiplication. */
export const SMALL: u32 = 0x7fff;
/** For the short fields between two reservations. The most are a command, its distance and two block switches. */
export const SPARE: usize = 64;
export const STATIC: u32 = 1;
export const STEP: i32 = 0x7ff;
export const STORED: u32 = 0;
export const STREAK_LIMIT: u64 = 1240n;
export const SYMBOL_SET_GROUP: usize = 16;
export const SYMBOL_SET_WORD: usize = 64;
export const SYSTEM: u8 = 3;
export const TOKENS_SYMBOLS: usize = 32;
export const TOKENS_SYMBOL_BITS: u32 = 5;
export const UNKNOWN_SYSTEM: u8 = 255;
/** A meta-block of up to this size is stored as is. */
export const WINDOWED_MAX_ALWAYS_STORED: usize = 2;
export const WINDOW_GAP: usize = 16;
/** The position of the first byte. */
export const WINDOW_WINDOW_START: u32 = 0x8080;
export const ZLIB_HEADER_DIVISOR: u16 = 31;
export const ZLIB_HEADER_LEN: usize = 2;
export const ZLIB_PRESET_DICTIONARY: u8 = 32;
