// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import { Wide } from "../rust/wide.ts";

export const SY_TAG: u8 = 7;
export const SY_TLS: u8 = 10;
export const SY_TYPEDEF: u8 = 1;
export const SY_VALUE: u8 = 11;
export const SY_VAR: u8 = 3;
export const SY_VLA: u8 = 5;
export const S_BOOL_CAS: u32 = 116;
export const S_BRF: u8 = 5;
export const S_BRT: u8 = 4;
export const S_CLANG: u8 = 33;
export const S_COMMENT: u8 = 29;
export const S_CONST_SEG: u8 = 31;
export const S_DATA_SEG: u8 = 30;
export const S_DEFINED: u8 = 20;
export const S_EVAL: u8 = 1;
export const S_EXCEPT: u8 = 35;
export const S_FINALLY: u8 = 36;
export const S_GCC: u8 = 32;
export const S_IJMP: u8 = 9;
export const S_JMP: u8 = 3;
export const S_LABEL: u8 = 2;
export const S_LEAVE: u8 = 37;
export const S_NOP: u8 = 0;
export const S_ONCE: u8 = 23;
export const S_PACK: u8 = 24;
export const S_POP: u8 = 26;
export const S_POP_MACRO: u8 = 28;
export const S_PUSH: u8 = 25;
export const S_PUSH_MACRO: u8 = 27;
export const S_RELEASE: u32 = 119;
export const S_RET: u8 = 6;
export const S_RET2: u8 = 7;
export const S_SCOPE: u8 = 10;
export const S_SWITCH: u8 = 8;
export const S_SYNC: u32 = 122;
export const S_TAS: u32 = 118;
export const S_TRY: u8 = 34;
export const S_VAL_CAS: u32 = 117;
export const S_VA_ARGS: u8 = 21;
export const S_VA_OPT: u8 = 22;
export const TBZ: u32 = 0x36000000;
export const TEMPS: u64 = 0x3fff00ff0000ffffn;
/** Of a function, on another system. */
export const TF_AS_ON_WINDOWS: u8 = 64;
export const TF_ATOMIC: u8 = 8;
/** Of a pointer. */
export const TF_BLOCK: u8 = 32;
/** `n` tells whether its constants have been listed, `nall` whether it is complete. */
export const TF_ENUM: u8 = 16;
export const TF_HAS_CONST: u8 = 32;
export const TF_HAS_POINTERS: u8 = 128;
/** Of a structure or a union. */
export const TF_HAS_VOLATILE: u8 = 2;
/** Of a pointer. */
export const TF_NULLPTR: u8 = 2;
export const TF_OLD: u8 = 4;
/** Of a vector: a scalar that is converted to it goes to every element. */
export const TF_SPREADS: u8 = 128;
export const TF_TRANSPARENT: u8 = 64;
export const TF_UNSIGNED: u8 = 1;
export const TF_VARIADIC: u8 = 2;
/** `disp` is added to `base` after the access. */
export const THEN_ADDS: u16 = 0x400;
/** Also of `GADDR`, for the optimizing code generator: the symbol is out of reach, or its code may change. */
export const THROUGH_WORD: u8 = 64;
export const TILDE: u8 = 28;
/** Ends every run of tokens. */
export const TOK_END: u64 = 0n;
/** From a logical instruction to the one that takes an immediate. */
export const TO_IMM: u32 = 0x18000000;
export const TRAP: u8 = 60;
export const TRAP_: u32 = 16;
export const TRUNC: u8 = 41;
export const TUNING_COST_OF_CALL: i32 = 241;
/** What a turn of a loop takes from the counter, whose lowest bits count nothing but calls. */
export const TUNING_COST_OF_TURN: i32 = 16;
export const TWO_TYPES: string = "two types in one declaration, where a ';' may be missing";
export const T_BOOL: u32 = 4;
export const T_BRAIN: u32 = 80;
export const T_CHAR: u32 = 8;
export const T_CODE: u8 = 1;
export const T_DOUBLE: u32 = 64;
export const T_FLOAT: u32 = 60;
export const T_FP16: u32 = 88;
export const T_HALF: u32 = 72;
export const T_I128: u32 = 52;
export const T_INT: u32 = 28;
export const T_LDOUBLE: u32 = 68;
export const T_LITERAL: u8 = 4;
export const T_LLONG: u32 = 44;
export const T_LONG: u32 = 36;
export const T_SCHAR: u32 = 12;
export const T_SHORT: u32 = 20;
export const T_SYMBOL: u8 = 0;
export const T_U128: u32 = 56;
export const T_UCHAR: u32 = 16;
export const T_UINT: u32 = 32;
export const T_ULLONG: u32 = 48;
export const T_ULONG: u32 = 40;
export const T_USHORT: u32 = 24;
export const T_VOID: u32 = 0;
export const T_WORD_WITH_ADDRESS: u8 = 2;
export const T_WORD_WITH_CODE: u8 = 3;
export const U16: u8 = 3;
export const U2F: u8 = 43;
export const U8: u8 = 1;
export const UBFM: u32 = 0x53000000;
export const UDIV: u8 = 16;
export const UDIV_REG: u32 = 0x1ac00800;
export const UMADDL: u32 = 0x9ba00000;
export const UMOD: u8 = 18;
export const UMULHI: u8 = 28;
export const UNOPTIMIZED: Wide = new Wide(0n, 0x8000000000000000n);
export const UNREACHABLE: u32 = 15;
export const UNSEEN: u8 = 16;
/** In place of a place that is not to be written to after all. */
export const UNUSED: u32 = 0x100008;
export const UNWIND_INIT: u32 = 5;
export const UXTB: u32 = 8;
export const UXTW: u32 = 0x4000;
export const UXTX: u32 = 0x6000;
export const V0: u8 = 32;
export const V128: u8 = 9;
export const V256: u8 = 10;
export const V30: u8 = 62;
export const V31: u8 = 63;
export const V512: u8 = 11;
export const VAOPT: u8 = 12;
export const VAR: u8 = 3;
export const VARIABLE: u32 = 0xfffffffe;
export const VA_ARG: u32 = 10;
export const VA_COPY: u32 = 12;
export const VA_END: u32 = 11;
export const VA_START: u32 = 8;
/** Registers of all kinds have numbers of their own: the general ones, and these. */
export const VECTOR0: u8 = 32;
export const VECTOR_MOST_BYTES: i64 = 0x1000n;
export const VERSION: u32 = 10;
export const VOID: u8 = 13;
export const VS: u8 = 6;
export const V_ADDR: u8 = 1;
export const V_ESCAPES: u8 = 32;
export const V_FIXED: u8 = 2;
export const V_PARAM: u8 = 8;
export const V_SAME: u8 = 64;
export const V_SHORT: u8 = 128;
export const V_VOLATILE: u8 = 4;
export const V_ZEXT: u8 = 16;
export const W: u8 = 8;
/** In the link of a chain: this is not a call, and the next word has the register that is to get the address. */
export const WANTS_ADDRESS: u32 = 1;
/** Of an `S_NOP`, which is one again if the jump behind it is taken back. */
export const WAS_LABEL: u8 = 255;
export const WEIGHT: u32 = 16;
export const WIDE: u32 = 0x80000000;
/** As `SLOTS`, but written while the program runs. */
export const WORDS: usize = 9;
/** Where the text starts and ends, the effects, the number of results (and in the upper half that of operands) and the registers that are lost. What follows says how each result and each operand is passed. */
export const WORDS_OF_PATTERN: u32 = 6;
export const WRAPS: Wide = new Wide(0n, 0x4000000000000000n);
export const WRITTEN: u8 = 4;
export const X0: u8 = 0;
/** For addresses, from one instruction to the next. */
export const X16: u8 = 16;
/** The same for values. */
export const X17: u8 = 17;
export const X64_FIRST_FPR: u8 = 16;
export const X64_RDI: u8 = 7;
/** In a word of a program that is interrupted at a computed `goto`: its target. */
export const X64_REGISTER_OF_TARGET: u8 = 0;
export const X64_RSI: u8 = 6;
export const X64_RSP: u8 = 4;
export const X87_0: u8 = 80;
export const XMM0: u8 = 16;
export const XOR: u8 = 21;
export const XOREQ: u8 = 63;
export const X_BITFIELD: u8 = 64;
export const X_FOLDED: u8 = 128;
export const X_LIKELY: u8 = 2;
/** Of an object in memory, as the two above are of functions: a literal, or the value of statements. */
export const X_MADE_HERE: u8 = 8;
export const X_NORETURN: u8 = 8;
export const X_NO_LVALUE: u8 = 16;
export const X_STRING: u8 = 32;
export const X_TEMP: u8 = 1;
export const X_TWICE: u8 = 16;
export const X_UNLIKELY: u8 = 4;
export const ZERO: u8 = 52;
export const ZEXT: u8 = 40;
export const ZR: u8 = 31;
