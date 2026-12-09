// Made by tools/from-rust/cc.sh.
import "./tables.ts";
import { u64, wrapU64 } from "dough";
import { filled } from "../rust/core.ts";
import { bytesOf, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ByteSet, zeros } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { ARM64_FIRST_FPR, BITS_256, BYTES_OF_PROGRAM, BYTE_REG, BYTE_RM, CODE } from "./constants.ts";
import { E0F, LINK_MARGIN } from "./constants-2.ts";
import { MB, P66, PF2, PF3, STUBS } from "./constants-3.ts";
import { X64_FIRST_FPR } from "./constants-4.ts";
import { Body } from "./records.ts";
import { ConstraintRegisters } from "./records-2.ts";
import { Format } from "./records-3.ts";
import { Operator, Presumed } from "./records-5.ts";
import { TypesMember } from "./records-7.ts";
import {
  BYTES_0_2F,
  BYTES_0_A,
  BYTES_2D,
  BYTES_ASR,
  BYTES_AX,
  BYTES_B,
  BYTES_BF16,
  BYTES_BP,
  BYTES_BX,
  BYTES_CLEX,
  BYTES_CX,
  BYTES_D,
  BYTES_DI,
  BYTES_DX,
  BYTES_EQ,
  BYTES_EQ__OS,
  BYTES_EQ__UQ,
  BYTES_EQ__US,
  BYTES_FALSE,
  BYTES_FALSE__OS,
  BYTES_FINIT,
  BYTES_FLDCW,
  BYTES_FLDENV,
  BYTES_FPCR,
  BYTES_FPSR,
  BYTES_GE,
  BYTES_GE__OQ,
  BYTES_GT,
  BYTES_GT__OQ,
  BYTES_LE,
  BYTES_LE__OQ,
  BYTES_LSL,
  BYTES_LSR,
  BYTES_LT,
  BYTES_LT__OQ,
  BYTES_MSL,
  BYTES_MXCSR,
  BYTES_NEQ,
  BYTES_NEQ__OQ,
  BYTES_NEQ__OS,
  BYTES_NEQ__US,
  BYTES_NGE__UQ,
  BYTES_NGT__UQ,
  BYTES_NINIT,
  BYTES_NLE,
  BYTES_NLE__UQ,
  BYTES_NLT,
  BYTES_NLT__UQ,
} from "./literals.ts";
import {
  BYTES_NO,
  BYTES_NS,
  BYTES_ORD__S,
  BYTES_O_2,
  BYTES_PD,
  BYTES_PH,
  BYTES_PS,
  BYTES_Q,
  BYTES_ROR,
  BYTES_RSTOR,
  BYTES_S,
  BYTES_SAVE,
  BYTES_SD,
  BYTES_SH,
  BYTES_SI,
  BYTES_SP,
  BYTES_SS,
  BYTES_STENV,
  BYTES_STSW,
  BYTES_SXTB,
  BYTES_SXTH,
  BYTES_SXTW,
  BYTES_SXTX,
  BYTES_TRUE,
  BYTES_TRUE__US,
  BYTES_UB,
  BYTES_UD,
  BYTES_UNORD__S,
  BYTES_UQ,
  BYTES_UW,
  BYTES_UXTB,
  BYTES_UXTH,
  BYTES_UXTW,
  BYTES_UXTX,
  BYTES_W,
} from "./literals-2.ts";
import {
  ALL_TABLE,
  ALL_TABLE_10,
  ALL_TABLE_11,
  ALL_TABLE_2,
  ALL_TABLE_3,
  ALL_TABLE_4,
  ALL_TABLE_5,
  ALL_TABLE_6,
  ALL_TABLE_7,
  ALL_TABLE_8,
  ALL_TABLE_9,
  CC_TABLE,
  CONDITIONS_TABLE,
  CONDITIONS_TABLE_10,
  CONDITIONS_TABLE_11,
  CONDITIONS_TABLE_12,
  CONDITIONS_TABLE_2,
  CONDITIONS_TABLE_3,
  CONDITIONS_TABLE_4,
  CONDITIONS_TABLE_5,
  CONDITIONS_TABLE_6,
  CONDITIONS_TABLE_7,
  CONDITIONS_TABLE_8,
  CONDITIONS_TABLE_9,
  IN_REGISTER_TABLE,
  OF_FLOATS_TABLE,
  OF_FLOATS_TABLE_10,
  OF_FLOATS_TABLE_11,
  OF_FLOATS_TABLE_12,
  OF_FLOATS_TABLE_13,
  OF_FLOATS_TABLE_14,
  OF_FLOATS_TABLE_2,
  OF_FLOATS_TABLE_3,
  OF_FLOATS_TABLE_4,
  OF_FLOATS_TABLE_5,
  OF_FLOATS_TABLE_6,
  OF_FLOATS_TABLE_7,
  OF_FLOATS_TABLE_8,
  OF_FLOATS_TABLE_9,
  SWAPPED_TABLE,
  UNSIGNED_TABLE,
  UNSIGNED_TABLE_2,
} from "./tables.ts";
import { allBut2 } from "./lex.ts";

export const SPELL: Gc<string[]> = [
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "",
  "##",
  "#",
  "__VA_OPT__",
  "",
  "",
  "",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ";",
  ",",
  ".",
  "->",
  "++",
  "--",
  "~",
  "!",
  "?",
  ":",
  "...",
  "#",
  "##",
  "",
  "*",
  "/",
  "%",
  "+",
  "-",
  "<<",
  ">>",
  "&",
  "^",
  "|",
  "<",
  ">",
  "<=",
  ">=",
  "==",
  "!=",
  "&&",
  "||",
  "=",
  "*=",
  "/=",
  "%=",
  "+=",
  "-=",
  "<<=",
  ">>=",
  "&=",
  "^=",
  "|=",
];

export const UP_TO_SLASH: ByteSet = allBut2(kept(BYTES_0_2F));

export const UP_TO_NEWLINE: ByteSet = allBut2(kept(BYTES_0_A));

export const KEYWORDS: Gc<string[]> = [
  "void",
  "char",
  "short",
  "int",
  "long",
  "float",
  "double",
  "signed",
  "unsigned",
  "_Bool",
  "__int128",
  "_Complex",
  "struct",
  "union",
  "enum",
  "typeof",
  "typeof_unqual",
  "__auto_type",
  "__builtin_va_list",
  "__float128",
  "const",
  "volatile",
  "restrict",
  "_Atomic",
  "__attribute__",
  "_Alignas",
  "typedef",
  "extern",
  "static",
  "register",
  "auto",
  "_Constexpr",
  "_Thread_local",
  "inline",
  "_Noreturn",
  "__extension__",
  "if",
  "else",
  "while",
  "do",
  "for",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "goto",
  "return",
  "sizeof",
  "_Alignof",
  "_Generic",
  "_Static_assert",
  "__asm__",
  "__label__",
  "__func__",
  "__real__",
  "__imag__",
];

export const SROA_UNSIGNED: Bytes = UNSIGNED_TABLE;

export const NO_OPERATION_ALL: Gc<Bytes[]> = [
  ALL_TABLE,
  ALL_TABLE_2,
  ALL_TABLE_3,
  ALL_TABLE_4,
  ALL_TABLE_5,
  ALL_TABLE_6,
  ALL_TABLE_7,
  ALL_TABLE_8,
  ALL_TABLE_9,
  ALL_TABLE_10,
  ALL_TABLE_11,
];

export const NAME_OF_REGISTER_OLD: Gc<string[]> = ["ax", "cx", "dx", "bx", "sp", "bp", "si", "di"];

export const NO_MEMBER: TypesMember = new TypesMember(0, 0, 0, 0, 0, false, 0);

export const AREAS: Gc<u32[]> = [
  LINK_MARGIN + 64,
  64 * MB,
  0x100 * MB,
  0x120 * MB,
  480 * MB,
  496 * MB,
  0x200 * MB,
  536 * MB,
  1256 * MB,
  1272 * MB,
  0x500 * MB,
];

export const AREA_OF_8_MB: Bytes = ((): Bytes => {
  const t: Bytes = zeros(255);
  let i: usize = 0;
  let area: usize = 0;
  while (i < 255) {
    if (area + 1 < 11 && AREAS[area + 1] >>> 23 === i) area++;
    t[i] = area & 255;
    i++;
  }
  return kept(t);
})();

/** The parts of a program's memory that hold code. */
export const EXECUTABLE: [[usize, usize], [usize, usize]] = [
  [AREAS[STUBS], AREAS[STUBS + 1]],
  [AREAS[CODE], BYTES_OF_PROGRAM],
];

export const A64_LOADS: Gc<u32[]> = [
  0x39c00000, 0x39400000, 0x79c00000, 0x79400000, 0xb9400000, 0xf9400000, 0xbd400000, 0xfd400000, 0x3dc00000, 0x3dc00000,
];

export const X64_STORES: Gc<u32[]> = [
  136 | BYTE_REG,
  136 | BYTE_REG,
  P66 | 137,
  P66 | 137,
  137,
  137,
  PF3 | E0F | 17,
  PF2 | E0F | 17,
  0,
  E0F | 17,
  BITS_256 | E0F | 17,
];

/** Of the x87, which keeps the leading one in memory. */
export const FORMAT_EXTENDED: Format = new Format(64, 0x3fff);

export const FORMAT_QUADRUPLE: Format = new Format(113, 0x3fff);

export const OPERATOR_AT_ALL: Gc<Operator[]> = [
  Operator.Multiply,
  Operator.Divide,
  Operator.Remainder,
  Operator.Or,
  Operator.And,
  Operator.Xor,
  Operator.OrNot,
  Operator.Add,
  Operator.Subtract,
  Operator.Less,
  Operator.Greater,
];

export const IN_REGISTER: Bytes = IN_REGISTER_TABLE;

/** By the logarithm of the size. */
export const VECTOR_UNSIGNED: Bytes = UNSIGNED_TABLE_2;

export const QUALIFIERS: [string, string, string, string] = ["", "const ", "volatile ", "const volatile "];

export const LAST_QUALIFIERS: [string, string, string, string] = ["", "const", "volatile", "const volatile"];

export const BASIC: Gc<string[]> = [
  "void",
  "_Bool",
  "char",
  "signed char",
  "unsigned char",
  "short",
  "unsigned short",
  "int",
  "unsigned int",
  "long",
  "unsigned long",
  "long long",
  "unsigned long long",
  "__int128",
  "unsigned __int128",
  "float",
  "double",
  "long double",
  "_Float16",
  "_Float16",
  "__bf16",
  "__bf16",
  "__fp16",
];

export const ARM64: ConstraintRegisters = new ConstraintRegisters(
  [
    [8, 16],
    [0, 8],
    [19, 29],
    [58, 62],
    [48, 58],
    [32, 48],
    [62, 64],
  ],
  new Wide(0x3fffffff1ff8ffffn, 0n),
  31,
  29,
  ARM64_FIRST_FPR,
);

export const CONSTRAINT_SYSTEM_V: ConstraintRegisters = new ConstraintRegisters(
  [
    [0, 3],
    [6, 11],
    [3, 4],
    [12, 16],
    [11, 12],
    [32, 88],
  ],
  new Wide(0x7fff0000f7cfn, 0n),
  4,
  5,
  X64_FIRST_FPR,
);

/** At `8 + n` the mask of the first `n` bytes of a word. */
export const FIRST_BYTES: Gc<u64[]> = ((): Gc<u64[]> => {
  const t: Gc<u64[]> = filled<u64>(25, 0xffffffffffffffffn);
  let i: usize = 0;
  while (i < 16) {
    t[i] = i < 8 ? 0n : wrapU64(1n << u64((i - 8) * 8)) - 1n;
    i++;
  }
  return t.slice();
})();

export const BODY_NONE: Body = new Body(
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  new Presumed(0, 0),
  0,
  0,
  0,
  0,
  [0, 0],
  0,
  0,
  0,
  0,
  0,
  [0, 0],
  0,
  [0, 0],
  0,
  0,
  false,
);

export const SWAPPED: Bytes = SWAPPED_TABLE;

export const SURROGATES: [u32, u32] = [55296, 57344];

export const REGISTER_OLD: Gc<Bytes[]> = [BYTES_AX, BYTES_CX, BYTES_DX, BYTES_BX, BYTES_SP, BYTES_BP, BYTES_SI, BYTES_DI];

/** Parts of the names of what gets at it. */
export const STATE_OF_FLOATING_POINT_UNIT: Gc<Bytes[]> = [
  BYTES_MXCSR,
  BYTES_FLDCW,
  BYTES_FLDENV,
  BYTES_STSW,
  BYTES_STENV,
  BYTES_CLEX,
  BYTES_RSTOR,
  BYTES_SAVE,
  BYTES_NINIT,
  BYTES_FINIT,
  BYTES_FPCR,
  BYTES_FPSR,
];

/** Each with what it implies. The macro has the name in capitals. */
export const OF_X64: Gc<string[]> = [
  "avx sse4.2 xsave",
  "avx2 avx",
  "avx512f avx2 f16c fma",
  "avx512bw avx512f",
  "avx512dq avx512f",
  "avx512vl avx512f",
  "f16c avx",
  "avx512fp16 avx512bw",
  "fma avx",
  "sse4.1 ssse3",
  "abm lzcnt popcnt",
  "adx",
  "aes",
  "avx512bf16 avx512bw",
  "avx512bitalg avx512bw",
  "avx512cd avx512f",
  "avx512ifma avx512f",
  "avx512vbmi avx512bw",
  "avx512vbmi2 avx512bw",
  "avx512vnni avx512f",
  "avx512vp2intersect avx512f",
  "avx512vpopcntdq avx512f",
  "avxifma avx2",
  "avxvnni avx2",
  "bmi",
  "bmi2",
  "clflushopt",
  "clwb",
  "crc32",
  "cx16",
  "fma4 avx sse4a",
  "fsgsbase",
  "gfni",
  "lzcnt",
  "movbe",
  "pclmul",
  "popcnt",
  "prfchw",
  "rdpid",
  "rdrnd",
  "rdseed",
  "rtm",
  "sahf",
  "sha",
  "sse3",
  "sse4.2 sse4.1 crc32 popcnt",
  "sse4a sse3",
  "ssse3 sse3",
  "tbm",
  "vaes avx aes",
  "vpclmulqdq avx pclmul",
  "xop fma4",
  "xsave",
  "xsavec xsave",
  "xsaveopt xsave",
  "xsaves xsave",
];

export const PROCESSORS_OF_X64: Gc<string[]> = [
  "sse4 sse4.2",
  "core2 ssse3 cx16 sahf",
  "x86-64-v2 sse4.2 cx16 sahf",
  "x86-64-v3 x86-64-v2 avx2 bmi bmi2 f16c fma lzcnt movbe",
  "x86-64-v4 x86-64-v3 avx512bw avx512cd avx512dq avx512vl",
  "nehalem x86-64-v2",
  "corei7 nehalem",
  "westmere nehalem pclmul",
  "sandybridge westmere avx xsaveopt",
  "corei7-avx sandybridge",
  "ivybridge sandybridge f16c fsgsbase rdrnd",
  "core-avx-i ivybridge",
  "haswell ivybridge x86-64-v3",
  "core-avx2 haswell",
  "broadwell haswell adx prfchw rdseed",
  "skylake broadwell aes clflushopt xsavec xsaves",
  "alderlake skylake avxvnni clwb gfni rdpid sha vaes vpclmulqdq",
  "skylake-avx512 skylake x86-64-v4 clwb",
  "skx skylake-avx512",
  "cascadelake skylake-avx512 avx512vnni",
  "cannonlake skylake x86-64-v4 avx512ifma avx512vbmi sha",
  "icelake-client cannonlake avx512bitalg avx512vbmi2 avx512vnni avx512vpopcntdq gfni rdpid vaes vpclmulqdq",
  "icelake-server icelake-client clwb",
  "tigerlake icelake-server avx512vp2intersect",
  "sapphirerapids icelake-server avx512bf16 avx512fp16 avxvnni",
  "znver1 skylake sha sse4a",
  "znver2 znver1 clwb rdpid",
  "znver3 znver2 vaes vpclmulqdq",
  "znver4 znver3 icelake-server avx512bf16",
  "znver5 znver4 avx512vp2intersect avxvnni",
];

/** The macros have capitals, and lack `__ARM_FEATURE_`. */
export const OF_ARM64: Gc<string[]> = [
  "fp16 FP16_SCALAR_ARITHMETIC FP16_VECTOR_ARITHMETIC",
  "crc CRC32",
  "aes AES",
  "bf16 BF16 BF16_SCALAR_ARITHMETIC BF16_VECTOR_ARITHMETIC",
  "crypto aes sha2 CRYPTO",
  "dotprod DOTPROD",
  "fcma COMPLEX",
  "fp16fml fp16 FP16_FML",
  "frintts FRINT",
  "i8mm MATMUL_INT8",
  "jscvt JCVT",
  "lse ATOMICS",
  "rcpc RCPC",
  "rdm QRDMX",
  "sha2 SHA2",
  "sha3 sha2 SHA3 SHA512",
  "sm4 SM3 SM4",
];

export const PROCESSORS_OF_ARM64: Gc<string[]> = [
  "rdma rdm",
  "armv8.1-a crc lse rdm",
  "armv8.2-a armv8.1-a",
  "armv8.3-a armv8.2-a fcma jscvt rcpc",
  "armv8.4-a armv8.3-a dotprod",
  "armv8.5-a armv8.4-a frintts",
  "armv8.6-a armv8.5-a bf16 i8mm",
  "armv9-a armv8.5-a fp16",
  "cortex-a53 crc",
  "cortex-a72 crc",
  "cortex-a76 armv8.2-a dotprod fp16 rcpc",
  "neoverse-n1 cortex-a76",
  "neoverse-v1 armv8.4-a bf16 fp16fml i8mm",
  "apple-m1 armv8.4-a crypto fp16fml frintts sha3",
  "apple-m2 apple-m1 bf16 i8mm",
  "apple-m3 apple-m2",
  "apple-m4 apple-m3",
];

export const CONDITIONS: Gc<Gc<Bytes[]>[]> = [
  [BYTES_O_2],
  [BYTES_NO],
  CONDITIONS_TABLE,
  CONDITIONS_TABLE_2,
  CONDITIONS_TABLE_3,
  CONDITIONS_TABLE_4,
  CONDITIONS_TABLE_5,
  CONDITIONS_TABLE_6,
  [BYTES_S],
  [BYTES_NS],
  CONDITIONS_TABLE_7,
  CONDITIONS_TABLE_8,
  CONDITIONS_TABLE_9,
  CONDITIONS_TABLE_10,
  CONDITIONS_TABLE_11,
  CONDITIONS_TABLE_12,
];

export const FLOATS: Gc<Bytes[]> = [BYTES_PS, BYTES_PD, BYTES_SS, BYTES_SD, BYTES_PH, BYTES_SH, BYTES_BF16];

export const OF_FLOATS: Gc<Gc<Bytes[]>[]> = [
  OF_FLOATS_TABLE,
  OF_FLOATS_TABLE_2,
  OF_FLOATS_TABLE_3,
  OF_FLOATS_TABLE_4,
  OF_FLOATS_TABLE_5,
  OF_FLOATS_TABLE_6,
  OF_FLOATS_TABLE_7,
  OF_FLOATS_TABLE_8,
  [BYTES_EQ__UQ],
  OF_FLOATS_TABLE_9,
  OF_FLOATS_TABLE_10,
  OF_FLOATS_TABLE_11,
  [BYTES_NEQ__OQ],
  OF_FLOATS_TABLE_12,
  OF_FLOATS_TABLE_13,
  OF_FLOATS_TABLE_14,
  [BYTES_EQ__OS],
  [BYTES_LT__OQ],
  [BYTES_LE__OQ],
  [BYTES_UNORD__S],
  [BYTES_NEQ__US],
  [BYTES_NLT__UQ],
  [BYTES_NLE__UQ],
  [BYTES_ORD__S],
  [BYTES_EQ__US],
  [BYTES_NGE__UQ],
  [BYTES_NGT__UQ],
  [BYTES_FALSE__OS],
  [BYTES_NEQ__OS],
  [BYTES_GE__OQ],
  [BYTES_GT__OQ],
  [BYTES_TRUE__US],
];

export const INTEGERS: Gc<Bytes[]> = [BYTES_UB, BYTES_UW, BYTES_UD, BYTES_UQ, BYTES_B, BYTES_W, BYTES_D, BYTES_Q];

export const OF_INTEGERS: Gc<Gc<Bytes[]>[]> = [
  [BYTES_EQ],
  [BYTES_LT],
  [BYTES_LE],
  [BYTES_FALSE],
  [BYTES_NEQ],
  [BYTES_NLT],
  [BYTES_NLE],
  [BYTES_TRUE],
];

export const OF_INTEGERS_IN_XOP: Gc<Gc<Bytes[]>[]> = [
  [BYTES_LT],
  [BYTES_LE],
  [BYTES_GT],
  [BYTES_GE],
  [BYTES_EQ],
  [BYTES_NEQ],
  [BYTES_FALSE],
  [BYTES_TRUE],
];

export const CONDITION_ALL: Bytes = bytesOf("eqnecsccmiplvsvchilsgeltgtlealnv");

export const KIND_OF_SHIFT_ALL: Gc<Bytes[]> = [
  BYTES_LSL,
  BYTES_LSR,
  BYTES_ASR,
  BYTES_ROR,
  BYTES_MSL,
  BYTES_2D,
  BYTES_2D,
  BYTES_2D,
  BYTES_UXTB,
  BYTES_UXTH,
  BYTES_UXTW,
  BYTES_UXTX,
  BYTES_SXTB,
  BYTES_SXTH,
  BYTES_SXTW,
  BYTES_SXTX,
];

export const X64_LOADS: Gc<u32[]> = [
  E0F | 190 | BYTE_RM,
  E0F | 182 | BYTE_RM,
  E0F | 191,
  E0F | 183,
  139,
  139,
  PF3 | E0F | 16,
  PF2 | E0F | 16,
  0,
  E0F | 16,
  BITS_256 | E0F | 16,
];

export const X64_CC: Bytes = CC_TABLE;
