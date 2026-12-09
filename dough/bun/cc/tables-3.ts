// Made by tools/from-rust/cc.sh.
import "./tables-2.ts";
import { ch } from "dough";
import { bytesOf, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ByteSet, zeros } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import {
  AMP,
  ANDAND,
  BAR,
  BYTES_OF_HOME_ON_WINDOWS,
  B_BASE_FILE,
  B_COUNTER,
  B_FILE,
  B_FILE_NAME,
  B_HAS_ATTRIBUTE,
  B_HAS_BUILTIN,
  B_HAS_C_ATTRIBUTE,
  B_HAS_EMBED,
  B_HAS_EXTENSION,
  B_HAS_FEATURE,
  B_HAS_INCLUDE,
  B_HAS_INCLUDE_NEXT,
  B_INCLUDE_LEVEL,
  B_LINE,
  B_PRAGMA,
  CARET,
  D_DEFINE,
  D_ELIF,
  D_ELIFDEF,
  D_ELIFNDEF,
  D_ELSE,
  D_EMBED,
  D_ENDIF,
  D_ERROR,
  D_IDENT,
  D_IF,
  D_IFDEF,
  D_IFNDEF,
  D_IMPORT,
  D_INCLUDE,
  D_INCLUDE_NEXT,
} from "./constants.ts";
import {
  D_LINE,
  D_PRAGMA,
  D_UNDEF,
  D_WARNING,
  F64,
  GE,
  I64,
  K_ALIGNAS,
  K_ALIGNOF,
  K_ASM,
  K_ATTRIBUTE,
  K_BOOL,
  K_COMPLEX,
  K_CONST,
  K_CONSTEXPR,
  K_EXTERN,
  K_FUNC,
  K_IMAG,
  K_INLINE,
  K_REAL,
  K_RESTRICT,
  K_SIGNED,
  K_STATIC_ASSERT,
  K_THREAD,
  K_TYPEOF,
  K_TYPEOF_UNQUAL,
  K_VOLATILE,
  LE,
  LEX_EQ,
  LEX_GT,
  LEX_LT,
  LEX_NE,
  LEX_SHL,
  LEX_SHR,
} from "./constants-2.ts";
import {
  L_ABNORMAL_TERMINATION,
  L_ABS,
  L_ALLOCA,
  L_ALLOCA_OF_MICROSOFT,
  L_CEIL,
  L_CIMAG,
  L_CONJ,
  L_COPYSIGN,
  L_CREAL,
  L_EXCEPTION_CODE,
  L_EXCEPTION_INFO,
  L_FABS,
  L_FLOOR,
  L_FMA,
  L_FMAX,
  L_FMIN,
  L_LRINT,
  L_LROUND,
  L_MEMCPY,
  L_MEMMOVE,
  L_MEMPCPY,
  L_MEMSET,
  L_NEARBYINT,
  L_PLACE_OF_RETURN_ADDRESS,
  L_RETURN_ADDRESS,
  L_RINT,
  L_ROUND,
  L_ROUNDEVEN,
  L_SETJMP,
  L_SQRT,
  L_STRLEN,
  L_TRUNC,
  MINUS,
  OROR,
  PERCENT,
  PLUS,
  SLASH,
  STAR,
} from "./constants-3.ts";
import {
  S_CLANG,
  S_COMMENT,
  S_CONST_SEG,
  S_DATA_SEG,
  S_DEFINED,
  S_EXCEPT,
  S_FINALLY,
  S_GCC,
  S_LEAVE,
  S_ONCE,
  S_PACK,
  S_POP,
  S_POP_MACRO,
  S_PUSH,
  S_PUSH_MACRO,
  S_TRY,
  S_VA_ARGS,
  S_VA_OPT,
  V128,
  XMM0,
} from "./constants-4.ts";
import { FrameRegisters } from "./records-3.ts";
import { Ident } from "./records-4.ts";
import { Rules } from "./records-5.ts";
import { Tuning } from "./records-7.ts";
import {
  BYTES_0_22_23_25_27_28_29_2F,
  BYTES_0_22_23_25_27_28_29_2F_7B_7D,
  BYTES_0_22_23_25_27_2F,
  BYTES_0_22_23_25_27_2F_7B_7D,
  BYTES_0_A_22_25_27_2F_7B_7D,
  BYTES_23_INCLUDE_20_3C_STDARG_2E_H_3E_A,
  BYTES_ARM__ACLE_2E_H,
  BYTES_ARM__NEON_2E_H,
  BYTES_BF16,
  BYTES_COMPLEX_2E_H,
  BYTES_CPUID_2E_H,
  BYTES_F32,
  BYTES_F64,
  BYTES_FLOAT_2E_H,
  BYTES_IMMINTRIN_2E_H,
  BYTES_ISO646_2E_H,
  BYTES_LIMITS_2E_H,
  BYTES_M128,
  BYTES_M128D,
  BYTES_M128I,
  BYTES_MM__MALLOC_2E_H,
  BYTES_NEHALEM,
} from "./literals.ts";
import {
  BYTES_PBH,
  BYTES_PCH,
  BYTES_PD,
  BYTES_PH,
  BYTES_PS,
  BYTES_SBH,
  BYTES_SCH,
  BYTES_SD,
  BYTES_SH,
  BYTES_SS,
  BYTES_STDALIGN_2E_H,
  BYTES_STDARG_2E_H,
  BYTES_STDATOMIC_2E_H,
  BYTES_STDBIT_2E_H,
  BYTES_STDBOOL_2E_H,
  BYTES_STDCKDINT_2E_H,
  BYTES_STDDEF_2E_H,
  BYTES_STDINT_2E_H,
  BYTES_STDNORETURN_2E_H,
  BYTES_TGMATH_2E_H,
  BYTES_V2DF,
  BYTES_V4SF,
  BYTES_VARARGS_2E_H,
  BYTES___START_,
  BYTES___STOP_,
} from "./literals-2.ts";
import { IGNORED_WITH_NEXT_TABLE, LOG_OF_SIZE_TABLE, SYSTEM_V_TABLE, WINDOWS_TABLE } from "./tables.ts";
import { OF_ARM64, OF_X64 } from "./tables-2.ts";
import { allBut, allBut10, allBut6, classes } from "./lex.ts";
import { tuningInlining } from "./program.ts";
import { featuresBitOf, impliedOnX64 } from "./features.ts";
import { rulesRegisterOf } from "./x64.ts";
import { argReg } from "./arm64.ts";
import TEXT_INCLUDE_ARM_ACLE_H from "./text/include/arm_acle.h.txt" with { type: "text" };
import TEXT_INCLUDE_ARM_NEON_H from "./text/include/arm_neon.h.txt" with { type: "text" };
import TEXT_INCLUDE_COMPLEX_H from "./text/include/complex.h.txt" with { type: "text" };
import TEXT_INCLUDE_CPUID_H from "./text/include/cpuid.h.txt" with { type: "text" };
import TEXT_INCLUDE_FLOAT_H from "./text/include/float.h.txt" with { type: "text" };
import TEXT_INCLUDE_IMMINTRIN_H from "./text/include/immintrin.h.txt" with { type: "text" };
import TEXT_INCLUDE_ISO646_H from "./text/include/iso646.h.txt" with { type: "text" };
import TEXT_INCLUDE_LIMITS_H from "./text/include/limits.h.txt" with { type: "text" };
import TEXT_INCLUDE_MM_MALLOC_H from "./text/include/mm_malloc.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDALIGN_H from "./text/include/stdalign.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDARG_H from "./text/include/stdarg.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDATOMIC_H from "./text/include/stdatomic.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDBIT_H from "./text/include/stdbit.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDBOOL_H from "./text/include/stdbool.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDCKDINT_H from "./text/include/stdckdint.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDDEF_H from "./text/include/stddef.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDINT_H from "./text/include/stdint.h.txt" with { type: "text" };
import TEXT_INCLUDE_STDNORETURN_H from "./text/include/stdnoreturn.h.txt" with { type: "text" };
import TEXT_INCLUDE_TGMATH_H from "./text/include/tgmath.h.txt" with { type: "text" };

export const PREC: Bytes = ((): Bytes => {
  const t: Bytes = zeros(256);
  t[STAR] = 10;
  t[SLASH] = 10;
  t[PERCENT] = 10;
  t[PLUS] = 9;
  t[MINUS] = 9;
  t[LEX_SHL] = 8;
  t[LEX_SHR] = 8;
  t[LEX_LT] = 7;
  t[LEX_GT] = 7;
  t[LE] = 7;
  t[GE] = 7;
  t[LEX_EQ] = 6;
  t[LEX_NE] = 6;
  t[AMP] = 5;
  t[CARET] = 4;
  t[BAR] = 3;
  t[ANDAND] = 2;
  t[OROR] = 1;
  return kept(t);
})();

export const SINGLE: Bytes = kept(classes()[1]);

export const IN_DIRECTIVE: ByteSet = allBut(kept(BYTES_0_A_22_25_27_2F_7B_7D));

export const SWITCHED_OFF: ByteSet = allBut6(kept(BYTES_0_22_23_25_27_2F));

export const OWN_HEADERS: Bytes = bytesOf("<bun>/");

export const OWN: Gc<[Bytes, Bytes][]> = [
  [BYTES_ARM__ACLE_2E_H, bytesOf(TEXT_INCLUDE_ARM_ACLE_H)],
  [BYTES_ARM__NEON_2E_H, bytesOf(TEXT_INCLUDE_ARM_NEON_H)],
  [BYTES_COMPLEX_2E_H, bytesOf(TEXT_INCLUDE_COMPLEX_H)],
  [BYTES_CPUID_2E_H, bytesOf(TEXT_INCLUDE_CPUID_H)],
  [BYTES_FLOAT_2E_H, bytesOf(TEXT_INCLUDE_FLOAT_H)],
  [BYTES_IMMINTRIN_2E_H, bytesOf(TEXT_INCLUDE_IMMINTRIN_H)],
  [BYTES_ISO646_2E_H, bytesOf(TEXT_INCLUDE_ISO646_H)],
  [BYTES_LIMITS_2E_H, bytesOf(TEXT_INCLUDE_LIMITS_H)],
  [BYTES_MM__MALLOC_2E_H, bytesOf(TEXT_INCLUDE_MM_MALLOC_H)],
  [BYTES_STDALIGN_2E_H, bytesOf(TEXT_INCLUDE_STDALIGN_H)],
  [BYTES_STDARG_2E_H, bytesOf(TEXT_INCLUDE_STDARG_H)],
  [BYTES_STDATOMIC_2E_H, bytesOf(TEXT_INCLUDE_STDATOMIC_H)],
  [BYTES_STDBIT_2E_H, bytesOf(TEXT_INCLUDE_STDBIT_H)],
  [BYTES_STDBOOL_2E_H, bytesOf(TEXT_INCLUDE_STDBOOL_H)],
  [BYTES_STDCKDINT_2E_H, bytesOf(TEXT_INCLUDE_STDCKDINT_H)],
  [BYTES_STDDEF_2E_H, bytesOf(TEXT_INCLUDE_STDDEF_H)],
  [BYTES_STDINT_2E_H, bytesOf(TEXT_INCLUDE_STDINT_H)],
  [BYTES_STDNORETURN_2E_H, bytesOf(TEXT_INCLUDE_STDNORETURN_H)],
  [BYTES_TGMATH_2E_H, bytesOf(TEXT_INCLUDE_TGMATH_H)],
  [BYTES_VARARGS_2E_H, BYTES_23_INCLUDE_20_3C_STDARG_2E_H_3E_A],
];

/** A comment, unless the file ends in one. Then that one ends here, and what follows is an error. */
export const BEHIND_FILE: Bytes = bytesOf("\n\n/*/\n\u0001*/");

export const IN_BRACES: ByteSet = allBut(kept(BYTES_0_22_23_25_27_2F_7B_7D));

export const IN_PARENTHESES: ByteSet = allBut(kept(BYTES_0_22_23_25_27_28_29_2F));

export const IN_EITHER: ByteSet = allBut10(kept(BYTES_0_22_23_25_27_28_29_2F_7B_7D));

export const MEANING_OF_TOKEN_ALL: Gc<[Bytes, u8, u32][]> = [
  [BYTES_PS, ch("s"), 4],
  [BYTES_PD, ch("d"), 8],
  [BYTES_PH, ch("h"), 2],
  [BYTES_PBH, ch("b"), 2],
  [BYTES_PCH, ch("h"), 4],
  [BYTES_SS, ch("s"), 4],
  [BYTES_SD, ch("d"), 8],
  [BYTES_SH, ch("h"), 2],
  [BYTES_SBH, ch("b"), 2],
  [BYTES_SCH, ch("h"), 4],
  [BYTES_BF16, ch("b"), 2],
  [BYTES_V4SF, ch("s"), 4],
  [BYTES_V2DF, ch("d"), 8],
  [BYTES_F32, ch("s"), 4],
  [BYTES_F64, ch("d"), 8],
  [BYTES_M128D, ch("d"), 8],
  [BYTES_M128I, ch("i"), 8],
  [BYTES_M128, ch("s"), 4],
];

export const IDENT_FREE: Ident = new Ident(new Wide(0n, 0n), 0, 0, 0, 0, 0, 0);

export const BMI: Wide = featuresBitOf(OF_X64, "bmi");

export const BMI2: Wide = featuresBitOf(OF_X64, "bmi2");

export const LZCNT: Wide = featuresBitOf(OF_X64, "lzcnt");

export const SHA: Wide = featuresBitOf(OF_X64, "sha");

export const GFNI: Wide = featuresBitOf(OF_X64, "gfni");

export const BOUNDS_IN_ELF: [Bytes, Bytes] = [BYTES___START_, BYTES___STOP_];

export const IGNORED_WITH_NEXT: Gc<Bytes[]> = IGNORED_WITH_NEXT_TABLE;

/** That leaves x8 to x12 and v26 to v29 to expressions. */
export const REGISTERS: FrameRegisters = new FrameRegisters(
  [57599n, 0x3ff00ff00000000n],
  [57344n, 0x3ff000000000000n],
  [0x1ff80000n, 0xff0000000000n],
  F64,
  [32, 24],
  argReg,
);

export const DOTPROD: Wide = featuresBitOf(OF_ARM64, "dotprod");

export const LSE: Wide = featuresBitOf(OF_ARM64, "lse");

export const X64_SYSTEM_V: Rules = new Rules(
  SYSTEM_V_TABLE,
  0x7fff07c7n,
  XMM0 + 15,
  new FrameRegisters([1984n, 0x7f000000n], [0x400n, 0x7f000000n], [61448n, 0n], I64, [40, 40], (place: u32): u8 =>
    rulesRegisterOf(X64_SYSTEM_V, place),
  ),
  128,
  0,
  false,
);

export const NEHALEM: Wide = impliedOnX64(BYTES_NEHALEM);

export const WINDOWS: Rules = new Rules(
  WINDOWS_TABLE,
  0x1f0707n,
  XMM0 + 5,
  new FrameRegisters([1792n, 0x100000n], [0x400n, 0x100000n], [61640n, 0xffc00000n], V128, [40, 40], (place: u32): u8 =>
    rulesRegisterOf(WINDOWS, place),
  ),
  0,
  BYTES_OF_HOME_ON_WINDOWS,
  true,
);

export const LIBC: Gc<[string, u8][]> = [
  ["memcpy", L_MEMCPY],
  ["mempcpy", L_MEMPCPY],
  ["memmove", L_MEMMOVE],
  ["memset", L_MEMSET],
  ["strlen", L_STRLEN],
  ["abs", L_ABS],
  ["labs", L_ABS],
  ["llabs", L_ABS],
  ["fabs", L_FABS],
  ["fabsf", L_FABS],
  ["fabsl", L_FABS],
  ["sqrt", L_SQRT],
  ["sqrtf", L_SQRT],
  ["floor", L_FLOOR],
  ["floorf", L_FLOOR],
  ["ceil", L_CEIL],
  ["ceilf", L_CEIL],
  ["trunc", L_TRUNC],
  ["truncf", L_TRUNC],
  ["rint", L_RINT],
  ["rintf", L_RINT],
  ["nearbyint", L_NEARBYINT],
  ["nearbyintf", L_NEARBYINT],
  ["roundeven", L_ROUNDEVEN],
  ["roundevenf", L_ROUNDEVEN],
  ["round", L_ROUND],
  ["roundf", L_ROUND],
  ["lrint", L_LRINT],
  ["lrintf", L_LRINT],
  ["llrint", L_LRINT],
  ["llrintf", L_LRINT],
  ["lround", L_LROUND],
  ["lroundf", L_LROUND],
  ["llround", L_LROUND],
  ["llroundf", L_LROUND],
  ["fmax", L_FMAX],
  ["fmaxf", L_FMAX],
  ["fmin", L_FMIN],
  ["fminf", L_FMIN],
  ["fma", L_FMA],
  ["fmaf", L_FMA],
  ["copysign", L_COPYSIGN],
  ["copysignf", L_COPYSIGN],
  ["creal", L_CREAL],
  ["crealf", L_CREAL],
  ["creall", L_CREAL],
  ["cimag", L_CIMAG],
  ["cimagf", L_CIMAG],
  ["cimagl", L_CIMAG],
  ["conj", L_CONJ],
  ["conjf", L_CONJ],
  ["conjl", L_CONJ],
  ["alloca", L_ALLOCA],
  ["_alloca", L_ALLOCA_OF_MICROSOFT],
  ["_ReturnAddress", L_RETURN_ADDRESS],
  ["_AddressOfReturnAddress", L_PLACE_OF_RETURN_ADDRESS],
  ["_exception_info", L_EXCEPTION_INFO],
  ["_exception_code", L_EXCEPTION_CODE],
  ["_abnormal_termination", L_ABNORMAL_TERMINATION],
  ["setjmp", L_SETJMP],
  ["_setjmp", L_SETJMP],
  ["_setjmpex", L_SETJMP],
  ["sigsetjmp", L_SETJMP],
  ["__sigsetjmp", L_SETJMP],
  ["vfork", L_SETJMP],
  ["getcontext", L_SETJMP],
];

export const LOADS_TO_64_BITS: [u32, u32, u32, u32, u32] = [0x39800000, 0x39400000, 0x79800000, 0x79400000, 0xb9800000];

export const A64_STORES: Gc<u32[]> = [
  0x39000000, 0x39000000, 0x79000000, 0x79000000, 0xb9000000, 0xf9000000, 0xbd000000, 0xfd000000, 0x3d800000, 0x3d800000,
];

export const SPECIALS: Gc<[string, u8][]> = [
  ["define", D_DEFINE],
  ["undef", D_UNDEF],
  ["include", D_INCLUDE],
  ["include_next", D_INCLUDE_NEXT],
  ["embed", D_EMBED],
  ["if", D_IF],
  ["ifdef", D_IFDEF],
  ["ifndef", D_IFNDEF],
  ["elif", D_ELIF],
  ["else", D_ELSE],
  ["endif", D_ENDIF],
  ["elifdef", D_ELIFDEF],
  ["elifndef", D_ELIFNDEF],
  ["line", D_LINE],
  ["error", D_ERROR],
  ["warning", D_WARNING],
  ["pragma", D_PRAGMA],
  ["ident", D_IDENT],
  ["import", D_IMPORT],
  ["defined", S_DEFINED],
  ["__VA_ARGS__", S_VA_ARGS],
  ["__VA_OPT__", S_VA_OPT],
  ["once", S_ONCE],
  ["pack", S_PACK],
  ["push", S_PUSH],
  ["pop", S_POP],
  ["push_macro", S_PUSH_MACRO],
  ["pop_macro", S_POP_MACRO],
  ["comment", S_COMMENT],
  ["data_seg", S_DATA_SEG],
  ["const_seg", S_CONST_SEG],
  ["GCC", S_GCC],
  ["clang", S_CLANG],
  ["__try", S_TRY],
  ["__except", S_EXCEPT],
  ["__finally", S_FINALLY],
  ["__leave", S_LEAVE],
  ["__FILE__", B_FILE],
  ["__LINE__", B_LINE],
  ["__COUNTER__", B_COUNTER],
  ["_Pragma", B_PRAGMA],
  ["__has_include", B_HAS_INCLUDE],
  ["__has_include_next", B_HAS_INCLUDE_NEXT],
  ["__has_embed", B_HAS_EMBED],
  ["__has_builtin", B_HAS_BUILTIN],
  ["__has_attribute", B_HAS_ATTRIBUTE],
  ["__has_feature", B_HAS_FEATURE],
  ["__has_extension", B_HAS_EXTENSION],
  ["__has_c_attribute", B_HAS_C_ATTRIBUTE],
  ["__BASE_FILE__", B_BASE_FILE],
  ["__FILE_NAME__", B_FILE_NAME],
  ["__INCLUDE_LEVEL__", B_INCLUDE_LEVEL],
];

/** By the logarithm of the size. */
export const STORES_OF_VECTORS: [u32, u32, u32, u32, u32] = [0x3d000000, 0x7d000000, 0xbd000000, 0xfd000000, 0x3d800000];

export const LOG_OF_SIZE: Bytes = LOG_OF_SIZE_TABLE;

export const TUNING_WHEN_OPTIMIZING: Tuning = tuningInlining(0, 0x989680);

export const TUNING_WHEN_IT_RUNS_ELSEWHERE: Tuning = tuningInlining(40, 400);

/** By the distance from what is hot. */
export const MOST_NODES_OF_CALLEES: [u32, u32, u32, u32] = [1500, 600, 300, 150];

export const ALIASES: Gc<[string, u8][]> = [
  ["__signed__", K_SIGNED],
  ["__signed", K_SIGNED],
  ["__const", K_CONST],
  ["__const__", K_CONST],
  ["__volatile__", K_VOLATILE],
  ["__volatile", K_VOLATILE],
  ["__restrict", K_RESTRICT],
  ["__restrict__", K_RESTRICT],
  ["__inline", K_INLINE],
  ["__inline__", K_INLINE],
  ["__private_extern__", K_EXTERN],
  ["__typeof__", K_TYPEOF],
  ["__typeof", K_TYPEOF],
  ["__typeof_unqual__", K_TYPEOF_UNQUAL],
  ["__typeof_unqual", K_TYPEOF_UNQUAL],
  ["__attribute", K_ATTRIBUTE],
  ["__declspec", K_ATTRIBUTE],
  ["asm", K_ASM],
  ["__asm", K_ASM],
  ["__alignof__", K_ALIGNOF],
  ["__alignof", K_ALIGNOF],
  ["__thread", K_THREAD],
  ["__FUNCTION__", K_FUNC],
  ["__PRETTY_FUNCTION__", K_FUNC],
  ["__complex__", K_COMPLEX],
  ["__complex", K_COMPLEX],
  ["__real", K_REAL],
  ["__imag", K_IMAG],
];

/** Those of C23, which count for as long as the program does not declare them. They are declared like the names of types. */
export const SOFT_KEYWORDS: Gc<[string, u8][]> = [
  ["alignas", K_ALIGNAS],
  ["bool", K_BOOL],
  ["constexpr", K_CONSTEXPR],
  ["static_assert", K_STATIC_ASSERT],
  ["thread_local", K_THREAD],
];

export const INCLUDE: Bytes = bytesOf('#include "');

export const IDENT_RESERVED: Ident = new Ident(
  new Wide(0xffffffffffffffffn, 0x8000000000000000n),
  IDENT_FREE.mac,
  IDENT_FREE.sym,
  IDENT_FREE.tag,
  IDENT_FREE.special,
  IDENT_FREE.label,
  IDENT_FREE.token,
);
