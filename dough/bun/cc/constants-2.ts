// Made by tools/from-rust/cc.sh.
import { i64, u64 } from "dough";
import { Wide } from "../rust/wide.ts";

export const D_LINE: u8 = 14;
export const D_PRAGMA: u8 = 17;
export const D_UNDEF: u8 = 2;
export const D_WARNING: u8 = 16;
export const E0F: u32 = 3840;
export const ELLIPSIS: u8 = 32;
export const ENDARG: u8 = 9;
/** Of a return. In `b`: the variable that has the stack pointer. */
export const ENDS_HANDLER: u8 = 1;
export const ENDS_VEX: u8 = 254;
/** A block has 48 at most. */
export const ENOUGH: u8 = 200;
export const EOF: u8 = 0;
export const EOL: u8 = 5;
export const EOR_REG: u32 = 0x4a000000;
/** Of `FRAMEADDR`: what identifies the frame to Windows. */
export const ESTABLISHER_FRAME: u8 = 1;
export const ET_REL: u8 = 1;
/** The result, taken for signed, is exact. */
export const EXACT: u8 = 1;
export const EXACT_BITS: i32 = 120;
export const EXPECT: u32 = 0;
export const EXPECT_WITH: u32 = 1;
export const EXT: u8 = 38;
/** An addition extends its second operand, and a logical instruction inverts it. */
export const EXTENDS: u32 = 0x200000;
export const EXTR: u32 = 0x13800000;
export const EXTRACT_RETURN: u32 = 82;
export const F16C: Wide = new Wide(64n, 0n);
export const F2F: u8 = 46;
export const F2I: u8 = 44;
export const F2U: u8 = 45;
export const F32: u8 = 6;
export const F64: u8 = 7;
export const F80: u8 = 8;
export const FABS: u8 = 31;
/** With `f` or `l` behind the name, `d` stands for `float` or `long double`. `x` has two of them. */
export const FAMILIES: string =
  " acos:dd acosh:dd asin:dd asinh:dd atan:dd atanh:dd cbrt:dd ceil:dd cos:dd cosh:dd erf:dd erfc:dd exp:dd exp10:dd exp2:dd expm1:dd fabs:dd floor:dd gamma:dd j0:dd j1:dd lgamma:dd log:dd log10:dd log1p:dd log2:dd logb:dd nearbyint:dd pow10:dd rint:dd round:dd roundeven:dd significand:dd sin:dd sinh:dd sqrt:dd tan:dd tanh:dd tgamma:dd trunc:dd y0:dd y1:dd atan2:ddd copysign:ddd drem:ddd fdim:ddd fmax:ddd fmaximum:ddd fmaximum_num:ddd fmin:ddd fminimum:ddd fminimum_num:ddd fmod:ddd hypot:ddd nextafter:ddd pow:ddd remainder:ddd scalb:ddd fma:dddd frexp:ddp modf:ddp remquo:dddp ldexp:ddi scalbn:ddi scalbln:ddl nexttoward:ddD jn:did yn:did sincos:vdpp ilogb:id finite:id isinf:id isnan:id lrint:ld lround:ld llrint:Ld llround:Ld cabs:dx carg:dx cimag:dx creal:dx cacos:xx cacosh:xx casin:xx casinh:xx catan:xx catanh:xx ccos:xx ccosh:xx cexp:xx clog:xx clog10:xx conj:xx cproj:xx csin:xx csinh:xx csqrt:xx ctan:xx ctanh:xx cpow:xxx ";
export const FCMP: u32 = 0x1e202000;
export const FCONST: u8 = 2;
/** Neither it nor its callers make use of what the other does. */
export const FEATURES_OPAQUE: Wide = new Wide(0n, 0x2000000000000000n);
export const FENCE: u8 = 59;
/** Tags below it stand for the classes of scalars. */
export const FIRST_PATH: u32 = 16;
/** `%=` counts from here, which tells these labels from others. */
export const FIRST_UNIQUE_NUMBER: u32 = 0x42c1d80;
/** Constants with addresses in them. */
export const FIXED: usize = 2;
export const FMA: Wide = new Wide(0x100n, 0n);
export const FMOV: u32 = 0x1e204000;
export const FMOV_FROM_GPR: u32 = 0x1e270000;
export const FMOV_TO_GPR: u32 = 0x1e260000;
export const FN_256: u32 = 0x20000;
export const FN_512: u32 = 0x40000;
export const FN_ADDS_TO_SET: u32 = 0x100;
export const FN_ALLOCA: u32 = 4;
export const FN_ASKS: u32 = 0x800;
export const FN_ASM: u32 = 0x2000;
export const FN_CALLS: u32 = 0x800;
export const FN_COMPARES_WORDS: u32 = 0x80000000;
export const FN_ENTRY_POINT: u32 = 0x1000;
export const FN_FLOATS: u32 = 0;
export const FN_FRAME: u32 = 16;
export const FN_HOT: u32 = 0x10000000;
export const FN_INLINE: u32 = 0x1000000;
export const FN_INLINED: u32 = 128;
export const FN_LABELADDR: u32 = 8;
export const FN_LOOPS: u32 = 32;
export const FN_MAY_NOT_END: u32 = 0x200000;
export const FN_NAKED: u32 = 0x4000;
export const FN_NEEDS_CONSTANTS: u32 = 0x8000;
export const FN_NOINLINE: u32 = 0x800000;
export const FN_NOT_FOR_BASELINE: u32 = 0x400000;
export const FN_NO_TIER: u32 = 0x100;
export const FN_ONE_CODE: u32 = 0x100;
export const FN_PUTS_OFF: u32 = 0x100000;
export const FN_SAVE_ALL: u32 = 64;
export const FN_STRICT: u32 = 0x80000;
export const FN_TOO_DEEP: u32 = 0x400;
export const FN_TRY: u32 = 0;
export const FN_TWICE: u32 = 2;
export const FN_VARARG: u32 = 1;
export const FN_VEX: u32 = 0x10000;
export const FN_VLA: u32 = 0x200;
/** In place of the index among the programs of an executable. */
export const FOLLOWS: u32 = 0xffffffff;
/** In `x` of `F2I` with a result of 64 bits: C wants it to fit into 32 without a sign. */
export const FOR_32_BITS: u8 = 8;
export const FP: u8 = 29;
export const FP16: Wide = new Wide(1n, 0n);
export const FRAMEADDR: u8 = 56;
/** Of `FRAMEADDR`: what Windows tells a handler. */
export const FRAME_FOR_HANDLER: u8 = 2;
export const FROB_RETURN: u32 = 83;
export const F_CALL: u8 = 1;
export const F_POST: u8 = 8;
export const F_SIDE: u8 = 2;
export const F_TRAP: u8 = 4;
export const F_VOL: u8 = 8;
export const GADDR: u8 = 5;
export const GE: u8 = 49;
/** Starts the name of what the compiler fills in. A letter and a number follow. */
export const GIVEN: u8 = 254;
export const GPRS: u64 = 0xffffffffn;
export const GRP_COMDAT: u32 = 1;
export const G_COLD: u32 = 0x8000;
/** It has been read, for it may be needed. */
export const G_CONSIDERED: u32 = 0x200000;
/** Holds numbers only, which are known and stay. */
export const G_CONSTANT: u32 = 64;
export const G_DEFINED: u32 = 1;
export const G_FUNC: u32 = 8;
export const G_HIDDEN: u32 = 0x2000;
export const G_HOLDS_ADDRESSES: u32 = 0x400000;
export const G_IMPORT: u32 = 128;
export const G_INIT: u32 = 2;
/** Holds addresses of labels. */
export const G_LABELS: u32 = 0x200;
export const G_LOCAL: u32 = 16;
/** By something other than code that is optimized. */
export const G_NAMED: u32 = 0x80000;
export const G_OF_OBJECT: u32 = 0x800;
export const G_OPTIMIZED: u32 = 0x100;
/** By data, or by code that has not been optimized. */
export const G_POINTED_TO: u32 = 0x100000;
export const G_PROVISIONAL: u32 = 0x400;
/** Writes no memory. */
export const G_PURE: u32 = 0x10000;
/** By its type. */
export const G_READ_ONLY: u32 = 0x40000;
/** It looks at the state of the unit for floating point numbers. */
export const G_STRICT: u32 = 0x800000;
export const G_THREAD: u32 = 0x20000;
export const G_VISIBLE: u32 = 0x4000;
export const G_WANTED: u32 = 32;
export const G_WEAK: u32 = 4;
/** To a definition in another object file. */
export const G_YIELDS: u32 = 0x1000;
export const HASH: u8 = 33;
export const HASHHASH: u8 = 34;
export const HAS_ADDRESS: u8 = 2;
/** In `x` of `ASM`. `a` is the statement. In `extra` at `b`: the number of labels, `c` operands and the labels. */
export const HAS_CODE: u8 = 1;
export const HAS_TO_BE_CONSTANT: string = "an argument of a builtin function has to be constant";
export const HI: u8 = 8;
export const HIDES: u32 = 1;
/** Followed by the index of an operand of the node, and the modifier. */
export const HOLE: u8 = 255;
/** In place of the number of a register. */
export const H_ANY: u32 = 255;
/** A result from all operands, an operand from all results. */
export const H_APART: u32 = 0x1000;
/** In the register of the result that has the same number. */
export const H_CONTINUES: u32 = 0x2000;
export const H_MEMORY: u32 = 0x400;
export const H_NUMBER: u32 = 0x100;
export const H_OR_MEMORY: u32 = 0x800;
/** If it turns out to be one of 32 bits. */
export const H_OR_NUMBER: u32 = 0x8000;
export const H_OR_REGISTER: u32 = 0x200;
export const H_UNLESS_VEX: u32 = 0x4000;
export const I16: u8 = 2;
export const I2F: u8 = 42;
export const I32: u8 = 4;
export const I64: u8 = 5;
export const I8: u8 = 0;
export const IDENT: u8 = 1;
export const IDENTIFIERS_AHEAD: u32 = 9000;
export const IF_NOT_ZERO: u32 = 0x1000000;
export const IMM16: u32 = 0x20000000;
export const IMM32: u32 = 0x40000000;
export const IMM8: u32 = 0x10000000;
export const INC: u8 = 26;
export const INF: u32 = 52;
export const INHERITED: u8 = 7;
/** Of an evaluation. It puts an element of an initializer in its place. */
export const INITIALIZES: u8 = 1;
export const INSN: u8 = 63;
export const INTRINSIC_CHAINS: usize = 0x800;
export const INVERTS: u32 = 0x200000;
export const IR_COMMA: u8 = 49;
export const IR_NOT: u8 = 30;
export const IR_OPAQUE: u8 = 64;
export const IR_ROR: u8 = 26;
export const IR_SHL: u8 = 22;
export const IR_SHR: u8 = 23;
export const ISFINITE: u32 = 66;
export const ISGREATER: u32 = 72;
export const ISINF: u32 = 65;
export const ISLESSGREATER: u32 = 76;
export const ISNAN: u32 = 64;
export const ISNORMAL: u32 = 67;
/** In `conds`, beside whether a group has been switched on. */
export const IS_BEHIND_ELSE: u8 = 2;
/** In `c` of a load: it gives zero or one. Above it, also of a store: the tag. */
export const IS_BOOL: u32 = 4;
export const IS_DIGRAPH: u32 = 0x80000000;
export const IS_THERE: i32 = 1;
export const IS_VECTOR: u8 = 128;
export const JUMPS_TO_ARRAY: string = "jump into the scope of an array of variable length";
/** In `once`: only `#import` leaves the file out. */
export const JUST_ENTERED: u32 = 0x80000000;
export const KARRAY: u8 = 19;
export const KBOOL: u8 = 1;
export const KCHAR: u8 = 2;
export const KCOMPLEX: u8 = 26;
export const KDOUBLE: u8 = 16;
export const KFLOAT: u8 = 15;
export const KFUNC: u8 = 23;
export const KHALF: u8 = 25;
export const KI128: u8 = 13;
export const KINT: u8 = 7;
export const KLDOUBLE: u8 = 17;
export const KLLONG: u8 = 11;
export const KLONG: u8 = 9;
export const KPTR: u8 = 18;
export const KSCHAR: u8 = 3;
export const KSHORT: u8 = 5;
export const KSTRUCT: u8 = 21;
export const KU128: u8 = 14;
export const KUCHAR: u8 = 4;
export const KUINT: u8 = 8;
export const KULLONG: u8 = 12;
export const KULONG: u8 = 10;
export const KUNION: u8 = 22;
export const KUSHORT: u8 = 6;
export const KVECTOR: u8 = 24;
export const KVLA: u8 = 20;
export const KVOID: u8 = 0;
export const KW0: u8 = 72;
export const K_ALIGNAS: u8 = 97;
export const K_ALIGNOF: u8 = 121;
export const K_ASM: u8 = 124;
export const K_ATOMIC: u8 = 95;
export const K_ATTRIBUTE: u8 = 96;
export const K_AUTO: u8 = 102;
export const K_AUTOTYPE: u8 = 89;
export const K_BOOL: u8 = 81;
export const K_BREAK: u8 = 116;
export const K_CASE: u8 = 114;
export const K_CHAR: u8 = 73;
export const K_COMPLEX: u8 = 83;
export const K_CONST: u8 = 92;
export const K_CONSTEXPR: u8 = 103;
export const K_CONTINUE: u8 = 117;
export const K_DEFAULT: u8 = 115;
export const K_DO: u8 = 111;
export const K_DOUBLE: u8 = 78;
export const K_ELSE: u8 = 109;
export const K_ENUM: u8 = 86;
export const K_EXTENSION: u8 = 107;
export const K_EXTERN: u8 = 99;
export const K_FLOAT: u8 = 77;
export const K_FLOAT128: u8 = 91;
export const K_FOR: u8 = 112;
export const K_FUNC: u8 = 126;
export const K_GENERIC: u8 = 122;
export const K_GOTO: u8 = 118;
export const K_IF: u8 = 108;
export const K_IMAG: u8 = 128;
export const K_IMM: u8 = 2;
export const K_INLINE: u8 = 105;
export const K_INT: u8 = 75;
export const K_INT128: u8 = 82;
export const K_LABEL: u8 = 125;
export const K_LAST_TYPE: u8 = 106;
export const K_LONG: u8 = 76;
export const K_MEM: u8 = 1;
export const K_NORETURN: u8 = 106;
export const K_REAL: u8 = 127;
export const K_REG: u8 = 0;
export const K_REGISTER: u8 = 101;
export const K_RESTRICT: u8 = 94;
export const K_RETURN: u8 = 119;
export const K_SHORT: u8 = 74;
export const K_SIGNED: u8 = 79;
export const K_SIZEOF: u8 = 120;
export const K_STATIC: u8 = 100;
export const K_STATIC_ASSERT: u8 = 123;
export const K_STRUCT: u8 = 84;
export const K_SWITCH: u8 = 113;
export const K_THREAD: u8 = 104;
export const K_TYPEDEF: u8 = 98;
export const K_TYPEOF: u8 = 87;
export const K_TYPEOF_UNQUAL: u8 = 88;
export const K_UNION: u8 = 85;
export const K_UNSIGNED: u8 = 80;
export const K_VALIST: u8 = 90;
export const K_VOID: u8 = 72;
export const K_VOLATILE: u8 = 93;
export const K_WHILE: u8 = 110;
export const LABELADDR: u8 = 6;
export const LADDR: u8 = 4;
export const LARGEST_ALIGNMENT: u64 = 0x200000n;
export const LB: u8 = 18;
export const LC: u8 = 20;
export const LDAR: u32 = 0x8dffc00;
export const LDAXR: u32 = 0x85ffc00;
export const LDP_X_AND_MOVE_BASE: u32 = 0xa8c00000;
export const LE: u8 = 48;
/** The `len` of `[*]`. */
export const LEFT_OPEN: i64 = -2n;
export const LEX_COMMA: u8 = 23;
export const LEX_EQ: u8 = 50;
export const LEX_GT: u8 = 47;
export const LEX_LT: u8 = 46;
/** Zeros around the text, so that a look ahead or back finds something. */
export const LEX_MARGIN: usize = 160;
export const LEX_NE: u8 = 51;
export const LEX_NOT: u8 = 29;
export const LEX_PLACE: u8 = 7;
export const LEX_SHL: u8 = 41;
export const LEX_SHR: u8 = 42;
export const LIBC0: u8 = 110;
/** An address that is this close to an area belongs to it. */
export const LINK_MARGIN: u32 = 0x100000;
export const LITERALS: usize = 0;
export const LO: u8 = 3;
export const LOAD: u8 = 7;
export const LOADS_IT: u32 = 0x400000;
export const LONGEST: usize = 15;
export const LONGJMP: u32 = 79;
export const LP: u8 = 16;
export const LR: u8 = 30;
export const LSL: u32 = 0;
export const LSLV: u32 = 0x1ac02000;
