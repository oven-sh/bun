// Made by tools/from-rust/cc.sh.
import { ch, i64, u64 } from "dough";
import { bytesOf, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ByteSet, listed } from "../rust/buf.ts";
import {
  A64_EQ,
  A64_GT,
  A64_LT,
  A64_NE,
  ADD,
  AND,
  C_A,
  C_AE,
  C_B,
  C_BE,
  C_EQ,
  C_GE,
  C_GT,
  C_LE,
  C_LT,
  C_NE,
  C_ORD,
  C_UNORD,
} from "./constants.ts";
import { F32, F64, GIVEN, HI, HOLE, I32, I64, LO } from "./constants-2.ts";
import { MI, MINUS, OR, PLUS, RCX, RDX, STAR, SUB } from "./constants-3.ts";
import {
  T_DOUBLE,
  T_FLOAT,
  T_INT,
  T_LDOUBLE,
  T_LLONG,
  T_LONG,
  T_SCHAR,
  T_SHORT,
  T_UINT,
  T_ULLONG,
  T_ULONG,
  U16,
  U8,
  V128,
  V256,
  V512,
  X64_RDI,
  X64_RSI,
  XOR,
} from "./constants-4.ts";
import { ExKind } from "./records-2.ts";
import { Format } from "./records-3.ts";
import {
  BYTES_0_A_22_5C,
  BYTES_0_A_27_5C,
  BYTES_128,
  BYTES_16,
  BYTES_22_I_22,
  BYTES_22_N_22,
  BYTES_2D_2D_PARAM,
  BYTES_2D_2D_SYSROOT,
  BYTES_2D_2D_SYSROOT_3D,
  BYTES_2D_ARCH,
  BYTES_2D_B,
  BYTES_2D_C,
  BYTES_2D_COMPATIBILITY__VERSION,
  BYTES_2D_CURRENT__VERSION,
  BYTES_2D_DYNAMICLIB,
  BYTES_2D_FLAT__NAMESPACE,
  BYTES_2D_IMACROS,
  BYTES_2D_INCLUDE,
  BYTES_2D_INSTALL__NAME,
  BYTES_2D_ISYSROOT,
  BYTES_2D_M,
  BYTES_2D_MD,
  BYTES_2D_MM,
  BYTES_2D_MMD,
  BYTES_2D_MP,
  BYTES_2D_NOSTDLIB,
  BYTES_2D_NO_2D_PIE,
  BYTES_2D_PEDANTIC,
  BYTES_2D_PEDANTIC_2D_ERRORS,
  BYTES_2D_PIE,
  BYTES_2D_PIPE,
  BYTES_2D_RDYNAMIC,
  BYTES_2D_S,
  BYTES_2D_SHARED,
  BYTES_2D_SONAME,
  BYTES_2D_TRADITIONAL,
  BYTES_2D_UNDEFINED,
  BYTES_2D_V,
  BYTES_2D_W,
  BYTES_2D_Z,
  BYTES_2E_CRT_24_X,
  BYTES_2E_CTORS,
  BYTES_32,
  BYTES_64,
  BYTES_8,
  BYTES_AE,
  BYTES_A_2,
  BYTES_B,
  BYTES_BE,
  BYTES_C,
  BYTES_DL,
  BYTES_E,
  BYTES_EQ,
  BYTES_EQ__OQ,
  BYTES_FALSE,
  BYTES_FALSE__OQ,
  BYTES_G,
  BYTES_GE,
  BYTES_GE__OS,
  BYTES_GT,
  BYTES_GT__OS,
  BYTES_INIT__ARRAY,
  BYTES_KEEP,
  BYTES_L,
  BYTES_L1,
  BYTES_L2,
  BYTES_L3,
  BYTES_LD,
  BYTES_LE,
  BYTES_LEGACY__STDIO__DEFINITIONS,
  BYTES_LE__OS,
  BYTES_LI,
  BYTES_LIBCMT,
  BYTES_LIBCPMT,
  BYTES_LIBUCRT,
  BYTES_LIBVCRUNTIME,
  BYTES_LT,
  BYTES_LT__OS,
  BYTES_M,
  BYTES_MSVCPRT,
  BYTES_MSVCRT,
  BYTES_NA,
  BYTES_NAE,
  BYTES_NB,
  BYTES_NBE,
  BYTES_NC,
  BYTES_NE,
  BYTES_NEQ,
  BYTES_NEQ__UQ,
  BYTES_NG,
  BYTES_NGE,
  BYTES_NGE__US,
  BYTES_NGT,
  BYTES_NGT__US,
  BYTES_NL,
  BYTES_NLE,
  BYTES_NLE__US,
  BYTES_NLT,
} from "./literals.ts";
import {
  BYTES_NLT__US,
  BYTES_NP,
  BYTES_NZ,
  BYTES_OLDNAMES,
  BYTES_ORD,
  BYTES_ORD__Q,
  BYTES_P,
  BYTES_PE,
  BYTES_PO,
  BYTES_PTHREAD,
  BYTES_SLC,
  BYTES_ST,
  BYTES_STRM,
  BYTES_TRUE,
  BYTES_TRUE__UQ,
  BYTES_UCRT,
  BYTES_UNORD,
  BYTES_UNORD__Q,
  BYTES_VCRUNTIME,
  BYTES_Z,
  BYTES__1,
  BYTES__16,
  BYTES__2,
  BYTES__4,
  BYTES__8,
  BYTES__EXCHANGE,
  BYTES__LOAD,
  BYTES__MM256_,
  BYTES__MM512_,
  BYTES__MM_,
  BYTES__PERSONALITY,
  BYTES__STORE,
  BYTES___MOD__INIT__FUNC,
} from "./literals-2.ts";
import { allBut4, classes } from "./lex.ts";
import TEXT_ASM_X64_TXT from "./text/asm/x64.txt" with { type: "text" };
import TEXT_ASM_ARM64_TXT from "./text/asm/arm64.txt" with { type: "text" };
import TEXT_INTRINSIC_GENERIC_TXT from "./text/intrinsic/generic.txt" with { type: "text" };
import TEXT_INTRINSIC_X64_TXT from "./text/intrinsic/x64.txt" with { type: "text" };
import TEXT_INTRINSIC_ARM64_TXT from "./text/intrinsic/arm64.txt" with { type: "text" };

export const ALL_TABLE: Bytes = listed([144]);

export const ALL_TABLE_10: Bytes = listed([102, 46, 15, 31, 132, 0, 0, 0, 0, 0]);

export const ALL_TABLE_11: Bytes = listed([102, 102, 46, 15, 31, 132, 0, 0, 0, 0, 0]);

export const ALL_TABLE_2: Bytes = listed([102, 144]);

export const ALL_TABLE_3: Bytes = listed([15, 31, 0]);

export const ALL_TABLE_4: Bytes = listed([15, 31, 64, 0]);

export const ALL_TABLE_5: Bytes = listed([15, 31, 68, 0, 0]);

export const ALL_TABLE_6: Bytes = listed([102, 15, 31, 68, 0, 0]);

export const ALL_TABLE_7: Bytes = listed([15, 31, 128, 0, 0, 0, 0]);

export const ALL_TABLE_8: Bytes = listed([15, 31, 132, 0, 0, 0, 0, 0]);

export const ALL_TABLE_9: Bytes = listed([102, 15, 31, 132, 0, 0, 0, 0, 0]);

export const AS_ON_WINDOWS_TABLE: Bytes = listed([3, 2, 4, 5, 0, 0, 0, 0]);

export const ATOMIC_BUILTIN_TABLE: Bytes = listed([ADD, SUB, AND, OR, XOR]);

export const BINOP_TABLE: Bytes = listed([C_B, C_A, C_BE, C_AE, C_EQ, C_NE]);

export const BINOP_TABLE_2: Bytes = listed([C_LT, C_GT, C_LE, C_GE, C_EQ, C_NE]);

export const BUILTIN_VALUE_TABLE: Bytes = listed([0, 3]);

export const BUILTIN_VALUE_TABLE_2: Gc<u32[]> = [T_UINT, T_ULONG, T_ULLONG];

export const BUILTIN_VALUE_TABLE_3: Bytes = listed([PLUS, MINUS, STAR]);

export const BUILTIN_VALUE_TABLE_4: Gc<u32[]> = [T_DOUBLE, T_FLOAT, T_LDOUBLE];

export const BUILTIN_VALUE_TABLE_5: Bytes = listed([C_GT, C_GE, C_LT, C_LE, 0, C_UNORD]);

export const CC_TABLE: Bytes = listed([4, 5, 12, 13, 14, 15, 2, 3, 6, 7]);

export const COMPARE_TABLE: Bytes = listed([4, 5, 8, 9]);

export const COMPARE_TABLE_2: Gc<string[]> = ["lt", "lt", "le", "le", "eq", "neq"];

export const COMPUTED_BY_TABLE: Gc<string[]> = ["float", "double", "long double"];

export const COMPUTE_ON_X64_TABLE: Gc<string[]> = ["mul", "div", "", "add", "sub"];

export const CONDITIONS_TABLE: Gc<Bytes[]> = [BYTES_B, BYTES_C, BYTES_NAE];

export const CONDITIONS_TABLE_10: Gc<Bytes[]> = [BYTES_GE, BYTES_NL];

export const CONDITIONS_TABLE_11: Gc<Bytes[]> = [BYTES_LE, BYTES_NG];

export const CONDITIONS_TABLE_12: Gc<Bytes[]> = [BYTES_G, BYTES_NLE];

export const CONDITIONS_TABLE_2: Gc<Bytes[]> = [BYTES_AE, BYTES_NB, BYTES_NC];

export const CONDITIONS_TABLE_3: Gc<Bytes[]> = [BYTES_E, BYTES_Z];

export const CONDITIONS_TABLE_4: Gc<Bytes[]> = [BYTES_NE, BYTES_NZ];

export const CONDITIONS_TABLE_5: Gc<Bytes[]> = [BYTES_BE, BYTES_NA];

export const CONDITIONS_TABLE_6: Gc<Bytes[]> = [BYTES_A_2, BYTES_NBE];

export const CONDITIONS_TABLE_7: Gc<Bytes[]> = [BYTES_P, BYTES_PE];

export const CONDITIONS_TABLE_8: Gc<Bytes[]> = [BYTES_NP, BYTES_PO];

export const CONDITIONS_TABLE_9: Gc<Bytes[]> = [BYTES_L, BYTES_NGE];

export const ENCODE_X64_TABLE: Bytes = listed([0, 102, 243, 242]);

export const ENCODE_X64_TABLE_2: Bytes = listed([0, 0, 56, 58]);

export const EXPAND_BUILTIN_TABLE: Bytes = listed([ch('"')]);

export const EXPAND_TABLE: Gc<string[]> = ["", "q"];

export const EXT_TABLE: Gc<i64[]> = [128n, 0x100n, 0x8000n, 0x10000n];

export const FOR_OTHER_TYPE_TABLE: Gc<Bytes[]> = [BYTES__1, BYTES__2, BYTES__4, BYTES__8, BYTES__16];

export const FOR_OTHER_TYPE_TABLE_2: Gc<Bytes[]> = [BYTES__LOAD, BYTES__STORE, BYTES__EXCHANGE];

export const HAS_CONSTRUCTORS_TABLE: Gc<Bytes[]> = [
  BYTES_INIT__ARRAY,
  BYTES_2E_CTORS,
  BYTES___MOD__INIT__FUNC,
  BYTES_2E_CRT_24_X,
  BYTES__PERSONALITY,
];

export const IGNORED_TABLE: Gc<Bytes[]> = [
  BYTES_2D_B,
  BYTES_2D_C,
  BYTES_2D_DYNAMICLIB,
  BYTES_2D_FLAT__NAMESPACE,
  BYTES_2D_M,
  BYTES_2D_MD,
  BYTES_2D_MM,
  BYTES_2D_MMD,
  BYTES_2D_MP,
  BYTES_2D_NO_2D_PIE,
  BYTES_2D_NOSTDLIB,
  BYTES_2D_PEDANTIC,
  BYTES_2D_PEDANTIC_2D_ERRORS,
  BYTES_2D_PIE,
  BYTES_2D_PIPE,
  BYTES_2D_RDYNAMIC,
  BYTES_2D_S,
  BYTES_2D_SHARED,
  BYTES_2D_TRADITIONAL,
  BYTES_2D_V,
  BYTES_2D_W,
];

export const IGNORED_WITH_NEXT_TABLE: Gc<Bytes[]> = [
  BYTES_2D_2D_PARAM,
  BYTES_2D_ARCH,
  BYTES_2D_COMPATIBILITY__VERSION,
  BYTES_2D_CURRENT__VERSION,
  BYTES_2D_INSTALL__NAME,
  BYTES_2D_SONAME,
  BYTES_2D_UNDEFINED,
  BYTES_2D_Z,
];

export const INVERSE_OF_TABLE: Bytes = listed([255]);

export const IN_C_TABLE: Gc<string[]> = ["int", "uint", "poly", "float", "bfloat"];

export const IN_REGISTER_TABLE: Bytes = listed([F32, F32, F32, F64, V128, V256, V512]);

export const IN_TWO_STEPS_TABLE: Gc<i32[]> = [8, 4, 2, 1];

export const LIBC_CALL_TABLE: Bytes = listed([0]);

export const LOG_OF_SIZE_TABLE: Bytes = listed([0, 0, 1, 1, 2, 3, 2, 3, 4, 4]);

/** The process has them, and may have replaced some of their functions. */
export const PARTS_OF_C_LIBRARY: [Bytes, Bytes, Bytes, Bytes] = [BYTES_C, BYTES_DL, BYTES_M, BYTES_PTHREAD];

export const LOOK_FOR_TABLE: Gc<Bytes[]> = [PARTS_OF_C_LIBRARY[0], PARTS_OF_C_LIBRARY[1], PARTS_OF_C_LIBRARY[2], PARTS_OF_C_LIBRARY[3]];

export const MAKE_DETOUR_FOR_OPERAND_TABLE: Bytes = listed([139]);

export const MAKE_DETOUR_FOR_OPERAND_TABLE_2: Bytes = listed([65, 255, 35]);

export const MAKE_DETOUR_FOR_OPERAND_TABLE_3: Bytes = listed([76, 139, 29]);

export const MAKE_DETOUR_FOR_OPERAND_TABLE_4: Bytes = listed([72, 139, 54, 72, 137, 116, 36, 8, 94]);

export const MAKE_DETOUR_FOR_OPERAND_TABLE_5: Bytes = listed([72, 139, 53]);

export const MAKE_TABLE: Gc<u32[]> = [16, 32, 64];

export const MAKE_TABLE_2: Gc<string[]> = ["char", "short", "int", "long long"];

export const MAKE_TABLE_3: Gc<Bytes[]> = [BYTES__MM_, BYTES__MM256_, BYTES__MM512_];

export const MATH_IN_PLACE_TABLE: Gc<i32[]> = [9, 10, 11, 4, 12, 8];

export const MAY_NEED_CONSTANTS_TABLE: Gc<Bytes[]> = [BYTES_22_I_22, BYTES_22_N_22];

export const MT_SIZE_TABLE: Bytes = listed([1, 1, 2, 2, 4, 8, 4, 8, 16, 16, 32, 64, 0, 0]);

export const MULTIPLY_TABLE: Bytes = listed([255, 0]);

export const MULTIPLY_TABLE_2: Bytes = listed([0, 255]);

export const NAMED_TABLE: Gc<Bytes[]> = [BYTES_8, BYTES_16, BYTES_32, BYTES_64, BYTES_128];

export const NEW_TABLE: Bytes = listed([0, 1, 2, 3, 4, 5, 6, 7]);

export const NOT_A_NUMBER_TABLE: Gc<string[]> = ["nanf", "nan", "nanl"];

export const NUMBER_AT_TABLE: Gc<u32[]> = [T_INT, T_LONG, 0, T_LLONG];

export const OF_FLOATS_TABLE: Gc<Bytes[]> = [BYTES_EQ, BYTES_EQ__OQ];

export const OF_FLOATS_TABLE_10: Gc<Bytes[]> = [BYTES_NGT, BYTES_NGT__US];

export const OF_FLOATS_TABLE_11: Gc<Bytes[]> = [BYTES_FALSE, BYTES_FALSE__OQ];

export const OF_FLOATS_TABLE_12: Gc<Bytes[]> = [BYTES_GE, BYTES_GE__OS];

export const OF_FLOATS_TABLE_13: Gc<Bytes[]> = [BYTES_GT, BYTES_GT__OS];

export const OF_FLOATS_TABLE_14: Gc<Bytes[]> = [BYTES_TRUE, BYTES_TRUE__UQ];

export const OF_FLOATS_TABLE_2: Gc<Bytes[]> = [BYTES_LT, BYTES_LT__OS];

export const OF_FLOATS_TABLE_3: Gc<Bytes[]> = [BYTES_LE, BYTES_LE__OS];

export const OF_FLOATS_TABLE_4: Gc<Bytes[]> = [BYTES_UNORD, BYTES_UNORD__Q];

export const OF_FLOATS_TABLE_5: Gc<Bytes[]> = [BYTES_NEQ, BYTES_NEQ__UQ];

export const OF_FLOATS_TABLE_6: Gc<Bytes[]> = [BYTES_NLT, BYTES_NLT__US];

export const OF_FLOATS_TABLE_7: Gc<Bytes[]> = [BYTES_NLE, BYTES_NLE__US];

export const OF_FLOATS_TABLE_8: Gc<Bytes[]> = [BYTES_ORD, BYTES_ORD__Q];

export const OF_FLOATS_TABLE_9: Gc<Bytes[]> = [BYTES_NGE, BYTES_NGE__US];

export const PLACE_BITS_TABLE: Gc<u64[]> = [1n, 2n, 4n, 8n];

export const PREFETCH_TABLE: Gc<Bytes[]> = [BYTES_LD, BYTES_LI, BYTES_ST];

export const PREFETCH_TABLE_2: Gc<Bytes[]> = [BYTES_L1, BYTES_L2, BYTES_L3, BYTES_SLC];

export const PREFETCH_TABLE_3: Gc<Bytes[]> = [BYTES_KEEP, BYTES_STRM];

export const PREFIX_FOR_TABLE: Bytes = listed([38, 46, 54, 62, 100, 101]);

export const RANK_TABLE: Bytes = listed([6, 6]);

export const RANK_TABLE_2: Bytes = listed([6, 4]);

export const RANK_TABLE_3: Bytes = listed([5, 2]);

export const RANK_TABLE_4: Bytes = listed([4, 5]);

export const RANK_TABLE_5: Bytes = listed([2, 1]);

export const RANK_TABLE_6: Bytes = listed([1, 1]);

export const RANK_TABLE_7: Bytes = listed([3, 3]);

export const REGISTER_NAMED_TABLE: Bytes = listed([0, 2, 1, 3, 6, 7, 5, 4]);

export const RM_TABLE: Bytes = listed([0, 64, 0, 0, 128]);

export const SCALAR_TYPE_TABLE: Gc<u32[]> = [T_SCHAR, T_SHORT, T_INT, T_LLONG];

export const SHIFT_TABLE: Bytes = listed([4, 5, 7, 0, 1]);

export const SHUFFLE_BY_VECTOR_TABLE: Bytes = listed([15]);

export const SHUFFLE_ON_ARM64_TABLE: Gc<i32[]> = [2, 4, 8];

export const SIGN_BITS_TABLE: Bytes = listed([0, 0, 0, 0, 0, 0, 0, 128]);

export const SPLAT_TABLE: Gc<string[]> = ["%w1", "%w1", "%w1", "%w1", "%w1", "%x1", "%1.s[0]", "%1.d[0]"];

export const STATEMENT_TABLE: Bytes = listed([]);

export const SWAPPED_TABLE: Bytes = listed([C_EQ, C_NE, C_GT, C_LE, C_GE, C_LT, C_A, C_BE, C_AE, C_B, C_UNORD, C_ORD]);

export const SYSTEM_REGISTER_TABLE: Gc<i32[]> = [0, 3, 4, 4, 3];

export const SYSTEM_V_TABLE: Bytes = listed([X64_RDI, X64_RSI, RDX, RCX, 8, 9]);

export const TAKE_FLAGS_TABLE: Gc<Bytes[]> = [BYTES_2D_ISYSROOT, BYTES_2D_2D_SYSROOT_3D, BYTES_2D_2D_SYSROOT];

export const TAKE_FLAGS_TABLE_2: Gc<Bytes[]> = [BYTES_2D_INCLUDE, BYTES_2D_IMACROS];

export const UNITS_OF_TABLE: Bytes = listed([U8, U16, 0, I32, 0, 0, 0, I64]);

export const UNSIGNED_TABLE: Bytes = listed([0, U8, U16, 0, I32, 0, 0, 0, I64]);

export const UNSIGNED_TABLE_2: Bytes = listed([U8, U16, I32, I64]);

export const VALUE_NAMED_TABLE: Gc<ExKind[]> = [ExKind.E_RV, ExKind.E_MEM, ExKind.E_VAR, ExKind.E_COND, ExKind.E_PAIR];

export const VAL_RARE_TABLE: Gc<u32[]> = [2, 3, 0, 1];

export const WIDE_BINOP_TABLE: Bytes = listed([C_B, C_A, C_BE, C_AE]);

export const WINDOWS_TABLE: Bytes = listed([RCX, RDX, 8, 9]);

export const WITHOUT_MARKS_TABLE: Bytes = listed([GIVEN, HOLE]);

export const WRITE_JUMP_WITH_ARGUMENT_TABLE: Bytes = listed([144, 72, 141, 61]);

export const WRITE_STUB_TABLE: Bytes = listed([255, 37, 0, 0, 0, 0, 104, 0, 0, 0, 0, 233, 0, 0, 0, 0]);

export const WRITE_WAY_INTO_COMPILER_TABLE: Bytes = listed([76, 141, 29]);

export const WRITE_WAY_INTO_COMPILER_TABLE_2: Bytes = listed([255, 37]);

export const X64_INSTRUCTION_TABLE: Bytes = listed([204]);

export const ARCHIVE_MAGIC: Bytes = bytesOf("!<arch>\n");

export const RELOCATABLE_MAGIC: Bytes = bytesOf("\u0000bun cc\u0000");

export const ASM_X64_TABLE: Bytes = bytesOf(TEXT_ASM_X64_TXT);

/** Of no consequence for a program that runs where it is compiled. */
export const IGNORED: Gc<Bytes[]> = IGNORED_TABLE;

export const C_LIBRARIES_OF_MICROSOFT: Gc<Bytes[]> = [
  BYTES_LIBCMT,
  BYTES_LIBCPMT,
  BYTES_LIBUCRT,
  BYTES_LIBVCRUNTIME,
  BYTES_MSVCPRT,
  BYTES_MSVCRT,
  BYTES_OLDNAMES,
  BYTES_UCRT,
  BYTES_VCRUNTIME,
  BYTES_LEGACY__STDIO__DEFINITIONS,
];

export const ASM_ARM64_TABLE: Bytes = bytesOf(TEXT_ASM_ARM64_TXT);

export const FORMAT_HALF: Format = new Format(11, 15);

export const A64_CC: Bytes = listed([A64_EQ, A64_NE, A64_LT, A64_LT ^ 1, A64_GT ^ 1, A64_GT, LO, LO ^ 1, HI ^ 1, HI]);

export const CC_OF_FLOATS: Bytes = listed([A64_EQ, A64_NE, MI, A64_LT ^ 1, HI ^ 1, A64_GT]);

export const BUILTINS: Gc<string[]> = [
  "__builtin_expect",
  "__builtin_expect_with_probability",
  "__builtin_addressof",
  "__builtin_bit_cast",
  "__builtin_complex",
  "__builtin_unwind_init",
  "__builtin_constant_p",
  "__builtin_offsetof",
  "__builtin_va_start",
  "__builtin_c23_va_start",
  "__builtin_va_arg",
  "__builtin_va_end",
  "__builtin_va_copy",
  "__builtin_types_compatible_p",
  "__builtin_choose_expr",
  "__builtin_unreachable",
  "__builtin_trap",
  "__builtin_alloca",
  "__builtin_alloca_uninitialized",
  "__builtin_frame_address",
  "__builtin_return_address",
  "__builtin_prefetch",
  "__builtin_assume_aligned",
  "__builtin_object_size",
  "__builtin_dynamic_object_size",
  "__builtin_clz",
  "__builtin_clzl",
  "__builtin_clzll",
  "__builtin_ctz",
  "__builtin_ctzl",
  "__builtin_ctzll",
  "__builtin_popcount",
  "__builtin_popcountl",
  "__builtin_popcountll",
  "__builtin_parity",
  "__builtin_parityl",
  "__builtin_parityll",
  "__builtin_ffs",
  "__builtin_ffsl",
  "__builtin_ffsll",
  "__builtin_clrsb",
  "__builtin_clrsbl",
  "__builtin_clrsbll",
  "__builtin_bswap16",
  "__builtin_bswap32",
  "__builtin_bswap64",
  "__builtin_add_overflow",
  "__builtin_sub_overflow",
  "__builtin_mul_overflow",
  "__builtin_add_overflow_p",
  "__builtin_sub_overflow_p",
  "__builtin_mul_overflow_p",
  "__builtin_inf",
  "__builtin_inff",
  "__builtin_infl",
  "__builtin_huge_val",
  "__builtin_huge_valf",
  "__builtin_huge_vall",
  "__builtin_nan",
  "__builtin_nanf",
  "__builtin_nanl",
  "__builtin_nans",
  "__builtin_nansf",
  "__builtin_nansl",
  "__builtin_isnan",
  "__builtin_isinf",
  "__builtin_isfinite",
  "__builtin_isnormal",
  "__builtin_isinf_sign",
  "__builtin_signbit",
  "__builtin_signbitf",
  "__builtin_signbitl",
  "__builtin_isgreater",
  "__builtin_isgreaterequal",
  "__builtin_isless",
  "__builtin_islessequal",
  "__builtin_islessgreater",
  "__builtin_isunordered",
  "__builtin_setjmp",
  "__builtin_longjmp",
  "__builtin_classify_type",
  "__builtin___clear_cache",
  "__builtin_extract_return_addr",
  "__builtin_frob_return_addr",
  "__builtin___CFStringMakeConstantString",
  "__builtin_cpu_init",
  "__builtin_cpu_supports",
  "__builtin_nontemporal_load",
  "__builtin_nontemporal_store",
  "__builtin_shufflevector",
  "__builtin_shuffle",
  "__builtin_convertvector",
  "__atomic_load_n",
  "__atomic_store_n",
  "__atomic_exchange_n",
  "__atomic_compare_exchange_n",
  "__atomic_fetch_add",
  "__atomic_fetch_sub",
  "__atomic_fetch_and",
  "__atomic_fetch_or",
  "__atomic_fetch_xor",
  "__atomic_add_fetch",
  "__atomic_sub_fetch",
  "__atomic_and_fetch",
  "__atomic_or_fetch",
  "__atomic_xor_fetch",
  "__sync_fetch_and_add",
  "__sync_fetch_and_sub",
  "__sync_fetch_and_and",
  "__sync_fetch_and_or",
  "__sync_fetch_and_xor",
  "__sync_add_and_fetch",
  "__sync_sub_and_fetch",
  "__sync_and_and_fetch",
  "__sync_or_and_fetch",
  "__sync_xor_and_fetch",
  "__sync_bool_compare_and_swap",
  "__sync_val_compare_and_swap",
  "__sync_lock_test_and_set",
  "__sync_lock_release",
  "__atomic_thread_fence",
  "__atomic_signal_fence",
  "__sync_synchronize",
  "__atomic_test_and_set",
  "__atomic_clear",
  "__atomic_always_lock_free",
];

export const GENERIC_TABLE: Bytes = bytesOf(TEXT_INTRINSIC_GENERIC_TXT);

export const FORMAT_BRAIN: Format = new Format(8, 127);

export const ATTRIBUTES: Gc<string[]> = [
  "aligned",
  "__aligned__",
  "packed",
  "__packed__",
  "noreturn",
  "__noreturn__",
  "always_inline",
  "__always_inline__",
  "noinline",
  "__noinline__",
  "noipa",
  "__noipa__",
  "weak",
  "__weak__",
  "alias",
  "__alias__",
  "weakref",
  "__weakref__",
  "constructor",
  "__constructor__",
  "destructor",
  "__destructor__",
  "cleanup",
  "__cleanup__",
  "mode",
  "__mode__",
  "vector_size",
  "__vector_size__",
  "ext_vector_type",
  "__ext_vector_type__",
  "neon_vector_type",
  "__neon_vector_type__",
  "neon_polyvector_type",
  "__neon_polyvector_type__",
  "target",
  "__target__",
  "optimize",
  "__optimize__",
  "optnone",
  "__optnone__",
  "transparent_union",
  "__transparent_union__",
  "returns_twice",
  "__returns_twice__",
  "gnu_inline",
  "__gnu_inline__",
  "unused",
  "__unused__",
  "used",
  "__used__",
  "fallthrough",
  "__fallthrough__",
  "format",
  "__format__",
  "cold",
  "__cold__",
  "hot",
  "__hot__",
  "may_alias",
  "__may_alias__",
  "visibility",
  "__visibility__",
  "deprecated",
  "__deprecated__",
  "pure",
  "__pure__",
  "nonnull",
  "__nonnull__",
  "warn_unused_result",
  "__warn_unused_result__",
  "ms_struct",
  "__ms_struct__",
  "gcc_struct",
  "__gcc_struct__",
  "scalar_storage_order",
  "__scalar_storage_order__",
  "align",
  "__align__",
  "thread",
  "__thread__",
  "selectany",
  "__selectany__",
  "naked",
  "__naked__",
  "ptr32",
  "__ptr32__",
  "needs_avx",
  "__needs_avx__",
  "allocate",
  "__allocate__",
  "section",
  "__section__",
  "ms_abi",
  "__ms_abi__",
  "sysv_abi",
  "__sysv_abi__",
];

export const INTRINSIC_X64_TABLE: Bytes = bytesOf(TEXT_INTRINSIC_X64_TXT);

export const MT_SIZE: Bytes = MT_SIZE_TABLE;

export const NAMES: Bytes = bytesOf("abcdefg");

export const FORMAT_SINGLE: Format = new Format(24, 127);

export const INTRINSIC_ARM64_TABLE: Bytes = bytesOf(TEXT_INTRINSIC_ARM64_TXT);

export const FORMAT_DOUBLE: Format = new Format(53, 0x3ff);

export const CLASS: Bytes = kept(classes()[0]);

export const ID: ByteSet = new ByteSet([
  [ch("a"), ch("z")],
  [ch("A"), ch("Z")],
  [ch("0"), ch("9")],
  [ch("_"), ch("_")],
  [ch("$"), ch("$")],
  [127, 255],
]);

export const IN_STRING: ByteSet = allBut4(kept(BYTES_0_A_22_5C));

export const IN_CHARACTER: ByteSet = allBut4(kept(BYTES_0_A_27_5C));
