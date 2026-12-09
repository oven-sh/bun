"use dough";
// Qualities 0 to 9 of the brotli encoder: src/jsc/bindings/highway_brotli_quick.cpp. Where its arrays are.

export const CHUNK = 4096;
export const BATCH = 128;
export const ROUNDS = 704;
export const LOOK_BACK = 12;
export const FIRST_NODE = 16;
const NODES = FIRST_NODE + CHUNK + 80;
export const NODE_BITS = 13;
export const MAX_WORDS = CHUNK / 2;
export const FAR = 1 << 17;
export const MAX_HELD = 256;
export const SPARE_SLOTS = 32;
export const ROOMY = (1 << 20) + 4;
export const MAX_TREES = 8;
export const FIRST_COMMAND = MAX_TREES * 256 + 8;
export const COMMAND_SYMBOLS = 704;
export const DISTANCE_SLOTS = 576;
export const NO_DISTANCE = DISTANCE_SLOTS - 1;
const PATH = CHUNK / 2 + 352;
export const PATH_START = 2;
export const PATH_END = PATH - 16;
export const MAX_WEIGHT = 48000;
export const SECTION = 4000;
export const WORD = 0x80000000;
/** Of a word, the distance has the length above the address. */
export const ADDRESS_BITS = 26;
/** In literals, and in pairs of commands */
const ROOM = MAX_WEIGHT + 8832 + 128;

export type Position = Int<0, 0x7fffffff>;
export type Length = Int<0, 4096>;
export type Node = Int<0, 8191>;
export type Step = Int<0, 4095>;

export const SET_BITS = 0;
export const SET_BITS_REVERSED = SET_BITS + 2048;
export const FIRST_FOUR = SET_BITS_REVERSED + 2048;
export const UNIT_VECTORS = FIRST_FOUR + 4096;
export const ZERO_RUNS = UNIT_VECTORS + 512;
export const ZERO_RUN_SIZES = ZERO_RUNS + 4 * COMMAND_SYMBOLS;
export const COMMAND_BITS = ZERO_RUN_SIZES + COMMAND_SYMBOLS;
export const TOKEN_CODES = COMMAND_BITS + COMMAND_SYMBOLS;
/** Within fixed codes */
export const SHARES = 0;
export const LENGTHS = SHARES + 512;
export const DESCRIPTIONS = LENGTHS + 4 * COMMAND_SYMBOLS;
export const FIXED_CODES = DESCRIPTIONS + 64;
export const FIXED_COMMANDS = TOKEN_CODES + 256;
export const FIXED_DISTANCES = FIXED_COMMANDS + FIXED_CODES + 16 * COMMAND_SYMBOLS;
/** No counts */
export const NONE = FIXED_DISTANCES + FIXED_CODES + 16 * 64;
/** Within counts */
export const OF_DISTANCES = 4 * COMMAND_SYMBOLS;
export const OF_LITERALS = OF_DISTANCES + 4 * DISTANCE_SLOTS;
export const COUNTS_SIZE = OF_LITERALS + 256;
export const CONSTANTS = NONE + COUNTS_SIZE;

export const LAST = CONSTANTS;
export const COUNTS = LAST + 64;
/** What the C++ has on the stack */
export const LOCAL = COUNTS + 2 * COUNTS_SIZE;
const SCRATCH = LOCAL + 24576;

export const VALID = SCRATCH;
export const STARTS = VALID + CHUNK + 192;
export const ENDS = STARTS + 2 * NODES;
export const DISTANCES = ENDS + 2 * NODES;
export const LIST = DISTANCES + 4 * NODES;
export const FIRST = LIST + 2 * NODES;
export const PREVIOUS = FIRST + 2 * NODES;
/** Within a path, after the starts */
export const PATH_ENDS = 4 * PATH;
export const PATH_DISTANCES = 8 * PATH;
export const PATH_A = PREVIOUS + 2 * NODES;
export const PATH_B = PATH_A + 12 * PATH;
export type Path = Int<0, 262144>;
const SHARED = PATH_B + 12 * PATH + 64;

/** Of the byte that may be the same, relative to the chunk */
export const SOURCES = SHARED;
export const PAIRS = SOURCES + 4 * (CHUNK + 192);
export const FOUND = PAIRS;
export const EQUAL_BEFORE = FOUND + 24 * ROUNDS;
export const PROBES = EQUAL_BEFORE + 24 * ROUNDS;
export const REACHES = PROBES + 12 * ROUNDS;

export const AT_START = SHARED;
export const AT_END = AT_START + 4 * NODES;
export const COST = AT_END + 4 * NODES;
export const BASE = COST + 4 * NODES;
export const BEST = BASE + 4 * NODES;

export const SECONDS = SHARED;
export const EQUAL = SECONDS + 4 * PATH;
export const OTHER = EQUAL + 4 * PATH;
export const PROMISING = OTHER + 4 * PATH;

export const KEYS = SHARED;
export const RESULTS = KEYS + 4 * NODES;
export const AROUND = RESULTS + 4 * (MAX_WORDS + 16);
export const STOPS = AROUND + 16 * (MAX_WORDS + 16);

export const PICKS = SHARED;
export const STEPS = PICKS + 4 * (CHUNK / 2 + 48);
export const HERE = STEPS + 4 * (CHUNK / 2 + 48);
export const THERE = HERE + 4 * (CHUNK / 2 + 48);

export const INSERTS = SHARED;
export const RECENT = INSERTS + 4 * PATH;

export const BY_CONTEXT = SCRATCH;
export const TREE_COUNTS = BY_CONTEXT + 2 * 64 * 256;
export const COMMAND_CODES = TREE_COUNTS + 4 * MAX_TREES * 256;
export const DISTANCE_CODES = COMMAND_CODES + 8 * COMMAND_SYMBOLS;

/** Of the literals, of nothing, and from `FIRST_COMMAND` on of each command and its distance */
export const CODES = SCRATCH + 3210 * 64;
export const LITERAL_ENDS = CODES + 8 * FIRST_COMMAND + 8 * ROOM;
export const LITERALS = LITERAL_ENDS + ROOM + 32;
/** Of a chunk that is near the end */
export const COPY = LITERAL_ENDS + 5 * ROOM;
export const IN_FRONT = 32;
export const NEARBY = IN_FRONT + 8192 + 64;
/** Indices into the codes, in the order of the output */
export const ITEMS = COPY + CHUNK + 256;
/** An index of 16 bits cannot lead out of it. */
export const WORK = ITEMS + 2 * 65536 + 256;

/** Within the format */
export const WORD_ROW_BITS = 10;
export const WORD_COUNT = 13504;
export const FIRST_FOURS = 0;
export const BUCKETS = FIRST_FOURS + (32 << WORD_ROW_BITS);
export const NEXT_FOUR = BUCKETS + (32 << WORD_ROW_BITS);
export const TRANSFORMS = NEXT_FOUR + 4 * (WORD_COUNT + 16);
export const PACKED = TRANSFORMS + 2048;
export const OMIT_LAST = PACKED + 2 * (WORD_COUNT + 16);
export const CONTEXTS = OMIT_LAST + 32;
export const DICTIONARY = CONTEXTS + 1024;
export const FORMAT = DICTIONARY + 122784 + 40;

export const INSERT_BITS = [0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24] as const;
export const COPY_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24] as const;
