// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";

export const ACCURACY_LOG: u32 = 8;
export const BATCH: usize = 6;
export const BIT: u32 = 0x100;
/** So far up that the compiler knows the number of bits to be a valid shift. */
export const BITS_SHIFT: u32 = 28;
export const BIT_WRITER_WORD_LEN: usize = 8;
export const BLOCK_HEADER_LEN: usize = 3;
export const BLOCK_LEN_MAX: usize = 0x20000;
/** Costs are in 1/256 of a byte. */
export const BYTE: usize = 0x100;
/** For hash tables with no more entries, prefetching does not pay. */
export const CACHED_UP_TO: usize = 0x10000;
export const CHAIN_LOG: u32 = 103;
export const CHECKSUM_FLAG: u32 = 201;
export const CHECKSUM_LEN: usize = 4;
export const CODE_LEN_MAX: u32 = 11;
export const COMPRESSION_LEVEL: u32 = 100;
export const CONTENT_SIZE_FLAG: u32 = 200;
export const COUNT_BITS: u32 = 13;
export const CUT_FROM: u32 = 64;
export const DEFAULT_LEVEL: i32 = 3;
export const DESCRIBED_TABLE_LOG_MAX: u32 = 15;
export const DICTIONARY_ID_FLAG: u32 = 202;
export const DICTIONARY_MAGIC: u32 = 0xec30a437;
export const DISTRIBUTE_EVENLY_UNASSIGNED: i16 = -2;
export const ENABLE_LONG_DISTANCE_MATCHING: u32 = 160;
/** The quick strategies build no tables for less. */
export const FEW: usize = 16;
/** How many symbols are written at once. */
export const FILL: usize = 64;
export const FIND_CHUNK_LEN: usize = 0x100000;
/** Lower ones have a meaning of their own in most tables. */
export const FIRST_INDEX: u32 = 2;
export const FIRST_LEAF: usize = 1;
export const FLAGS_IN_LOAD: u32 = 28;
export const FORMAT: u32 = 10;
export const FOUR_STREAMS_FROM: usize = 0x100;
export const FRAME_HEADER_LEN_MAX: usize = 18;
export const FRAME_MAGIC: u32 = 0xfd2fb528;
export const FSE_TABLE_LOG_MAX: u32 = 12;
export const FSE_TABLE_LOG_MIN: u32 = 5;
export const HASH_LOG: u32 = 102;
export const HASH_LOG_MAX: u32 = 30;
export const HASH_LOG_MIN: u32 = 6;
export const HINTS_MAX: usize = 0x400;
export const HUFFMAN_TABLE_LOG_MAX: u32 = 12;
/** An entry of a table has an index in these, and bits of the hash above. */
export const INDEX_BITS: u32 = 24;
/** Entries that are so far before the first byte have no effect. */
export const INDEX_GAP: usize = 0x2000;
/** Leaves room for a block before `u32::MAX`. */
export const INDEX_MAX: u32 = 0xdac00000;
export const IS_WORTH_KEEPING_OVERSIZE_FACTOR: usize = 3;
export const JOB_LEN_MAX: i32 = 0x40000000;
export const JOB_LEN_MIN: usize = 0x80000;
export const JOB_SIZE: u32 = 401;
/** In front of four streams. */
export const JUMP_TABLE_LEN: usize = 6;
export const KEY_MIN_MATCH: u32 = 105;
export const LDM_BUCKET_SIZE_LOG: u32 = 163;
export const LDM_HASH_LOG: u32 = 161;
export const LDM_HASH_RATE_LOG: u32 = 164;
export const LDM_MIN_MATCH: u32 = 162;
export const LENGTH_CODE_BITS_SHIFT: u32 = 27;
export const LEN_LOG: u32 = 9;
/** Most output starts with a page, so these do not: https://sourceware.org/bugzilla/show_bug.cgi?id=30994 */
export const LITERALS_START: usize = 0x100;
export const LITERAL_LENGTH_TABLE_LOG_MAX: u32 = 9;
export const LOADED: usize = 57;
export const LOG_BUCKETS_FROM: u32 = 158;
/** Smaller tables would not make a difference next to the [`Work`]. */
export const LOG_MIN: u32 = 14;
/** Sequence counts from here on take 3 bytes. */
export const LONG_SEQUENCE_COUNT: usize = 32512;
export const LOOKS_RANDOM_SAMPLE_LEN: usize = 0x1000;
export const MATCHES_WORD: u32 = 8;
export const MATCH_LENGTH_TABLE_LOG_MAX: u32 = 9;
export const MAX_LEVEL: i32 = 22;
export const MAX_LITERAL_LENGTH_CODE: usize = 35;
export const MAX_MATCH_LENGTH_CODE: usize = 52;
export const MAX_OFFSET_CODE: usize = 31;
export const MIN_LEVEL: i32 = -0x20000;
export const MIN_MATCH: u32 = 3;
/** A second bucket for symbols that have no weight. Many follow each other, and would wait for each other. */
export const MORE_ZEROS: u8 = 128;
export const NEVER: u16 = 0xffff;
export const NONE: usize = 0;
export const OFFSET_TABLE_LOG_MAX: u32 = 8;
export const OFFSET_VALUE_FIRST_REPEAT: u32 = 1;
export const OFFSET_VALUE_REPEATS: u32 = 3;
/** How far the copy of literals may go past their end. */
export const OVERCOPY: usize = 16;
export const OVERLAP_LOG: u32 = 402;
export const PIECES_MAX: usize = 15;
export const PRIME_1: u64 = 0x9e3779b185ebca87n;
export const PRIME_2: u64 = 0xc2b2ae3d27d4eb4fn;
export const PRIME_3: u64 = 0x165667b19e3779f9n;
export const PRIME_4: u64 = 0x85ebca77c2b2ae63n;
export const PRIME_5: u64 = 0x27d4eb2f165667c5n;
/** One in so many bytes is looked at. */
export const RATE: usize = 43;
export const REACH_MAX: usize = 0x800000;
export const RESIZED_UP_TO: u64 = 0x40000000n;
export const SAMPLES: usize = 4;
export const SEARCH_LOG: u32 = 104;
export const SEARCH_WITH_ATTACHED_STEP_GROWS_AFTER: u32 = 0x100;
export const SEARCH_WITH_OLDER_STEP_GROWS_AFTER: usize = 128;
export const SECTION_HEADER_LEN: usize = 3;
/** With fewer, [`write_sequences`] does not pay. */
export const SEQUENCES_MIN: usize = 0x180;
export const SHORTEST_LOG_MAX: u32 = 16;
/** The more bytes in a row do not match, the more are skipped. */
export const SKIP_LOG: u32 = 8;
export const SMALL_FRAMES_MAX: u32 = 128;
export const SPLIT_BY_BORDERS_SAMPLE_LEN: u32 = 0x200;
export const SPLIT_BY_CHUNKS_CHUNK_LEN: usize = 0x2000;
export const STAGED_LEN_MIN: u64 = 0x100n;
export const STATES: usize = 0x200;
export const STATE_BITS: usize = 26;
export const STRATEGY: u32 = 107;
export const STRIPE_LEN: usize = 32;
/** More than any alphabet has. */
export const SYMBOLS: usize = 64;
export const TABLE_LOG_MAX: u32 = 6;
/** The bits of a hash that the tables of a dictionary for the two fast strategies keep beside an index. */
export const TAG_BITS: u32 = 8;
export const TARGET_BLOCK_LEN_MIN: i32 = 1340;
export const TARGET_BLOCK_SIZE: u32 = 130;
export const TARGET_LENGTH: u32 = 106;
/** No table that is decoded has rows for more symbols. */
export const USED_MAX: usize = 64;
export const WINDOW_LOG: u32 = 101;
/** The largest window that a streaming decoder accepts unless it is told otherwise. */
export const WINDOW_LOG_LIMIT_DEFAULT: u32 = 27;
export const WINDOW_LOG_MAX: u32 = 31;
export const WINDOW_LOG_MIN: u32 = 10;
/** Hashing reads as much. */
export const WINDOW_WORD_LEN: usize = 8;
export const WORKERS: u32 = 400;
/** After how much input a job reports output. */
export const WORKERS_CHUNK_LEN: usize = 0x80000;
export const WORKERS_MAX: i32 = 0x100;
export const WORTH_TRYING_FROM: usize = 7;
export const ZSTD_ENCODER_MATCHES_DOUBLE_FAST_SCAN_PREFIX_STEP_GROWS_AFTER: usize = 0x100;
export const ZSTD_ENCODER_MATCHES_FAST_SCAN_PREFIX_STEP_GROWS_AFTER: usize = 128;
/** In elements. */
export const ZSTD_STAGES_SCRATCH_LEN: usize = 21700;
/** How many more sequences and literals there has to be room for than there can be. */
export const ZSTD_STAGES_SLACK: usize = 32;
