#pragma once
#pragma intrinsic
#ifndef __x86_64__
#error "this header is for x64"
#endif
#define __IMMINTRIN_H
#define __MMINTRIN_H
#define __XMMINTRIN_H
#define __EMMINTRIN_H
#define _IMMINTRIN_H_INCLUDED
#define _MMINTRIN_H_INCLUDED
#define _XMMINTRIN_H_INCLUDED
#define _EMMINTRIN_H_INCLUDED
#define _INCLUDED_IMM
#define _INCLUDED_EMM
#define _INCLUDED_MM2
#include <mm_malloc.h>

#define __bun_cc_vector(T, name, size, align) typedef T name __attribute__((__vector_size__(size), __aligned__(align), __needs_avx__));
#define __bun_cc_public(bits, suffix, T) __bun_cc_vector(T, __m##bits##suffix, bits / 8, bits / 8) __bun_cc_vector(T, __m##bits##suffix##_u, bits / 8, 1)
#define __bun_cc_integers(T, n, mode, size) __bun_cc_vector(T, __v##n##mode##i, size, size) __bun_cc_vector(unsigned T, __v##n##mode##u, size, size)
#define __bun_cc_vectors(bits, Q, H, S, D)                                                                                                                                   \
    __bun_cc_public(bits, , float) __bun_cc_public(bits, d, double) __bun_cc_public(bits, i, long long) __bun_cc_public(bits, h, _Float16) __bun_cc_public(bits, bh, __bf16) \
        __bun_cc_integers(char, Q, q, bits / 8) __bun_cc_integers(short, H, h, bits / 8) __bun_cc_integers(int, S, s, bits / 8) __bun_cc_integers(long long, D, d, bits / 8) \
            __bun_cc_vector(signed char, __v##Q##qs, bits / 8, bits / 8) __bun_cc_vector(float, __v##S##sf, bits / 8, bits / 8)                                              \
                __bun_cc_vector(double, __v##D##df, bits / 8, bits / 8) __bun_cc_vector(_Float16, __v##H##hf, bits / 8, bits / 8) __bun_cc_vector(__bf16, __v##H##bf, bits / 8, bits / 8)
__bun_cc_vectors(128, 16, 8, 4, 2) __bun_cc_vectors(256, 32, 16, 8, 4) __bun_cc_vectors(512, 64, 32, 16, 8)
#ifdef __linux__
    __bun_cc_public(64, , int)
#else
    __bun_cc_public(64, , long long)
#endif
        __bun_cc_integers(char, 8, q, 8) __bun_cc_integers(short, 4, h, 8) __bun_cc_integers(int, 2, s, 8) __bun_cc_integers(long long, 1, d, 8) __bun_cc_vector(float, __v2sf, 8, 8) typedef __bf16 __bfloat16;
typedef unsigned char __mmask8;
typedef unsigned short __mmask16;
typedef unsigned __mmask32;
typedef unsigned long long __mmask64;

#define _MM_ALIGN16 __attribute__((__aligned__(16)))
#define _MM_SHUFFLE(z, y, x, w) ((z) << 6 | (y) << 4 | (x) << 2 | (w))
#define _MM_SHUFFLE2(x, y) ((x) << 1 | (y))
#define _MM_MK_INSERTPS_NDX(from, to, zeros) ((from) << 6 | (to) << 4 | (zeros))
#define _MM_EXTRACT_FLOAT(to, v, n) \
    do {                            \
        (to) = ((__v4sf)(v))[n];    \
    } while (0)
#define _MM_PICK_OUT_PS(v, n) _mm_insert_ps(_mm_setzero_ps(), v, _MM_MK_INSERTPS_NDX(n, 0, 14))
#define _MM_TRANSPOSE4_PS(a, b, c, d)                                                                                                  \
    do {                                                                                                                               \
        __m128 __ab = _mm_unpacklo_ps(a, b), __cd = _mm_unpacklo_ps(c, d), __AB = _mm_unpackhi_ps(a, b), __CD = _mm_unpackhi_ps(c, d); \
        (a) = _mm_movelh_ps(__ab, __cd);                                                                                               \
        (b) = _mm_movehl_ps(__cd, __ab);                                                                                               \
        (c) = _mm_movelh_ps(__AB, __CD);                                                                                               \
        (d) = _mm_movehl_ps(__CD, __AB);                                                                                               \
    } while (0)

#ifdef _MSC_VER
#define _MM_HINT_T0 1
#define _MM_HINT_T1 2
#define _MM_HINT_T2 3
#else
#define _MM_HINT_T0 3
#define _MM_HINT_T1 2
#define _MM_HINT_T2 1
#endif
#define _MM_HINT_NTA 0
#define _MM_HINT_ET0 7
#define _MM_HINT_ET1 6

#define _MM_EXCEPT_INVALID 0x1
#define _MM_EXCEPT_DENORM 0x2
#define _MM_EXCEPT_DIV_ZERO 0x4
#define _MM_EXCEPT_OVERFLOW 0x8
#define _MM_EXCEPT_UNDERFLOW 0x10
#define _MM_EXCEPT_INEXACT 0x20
#define _MM_EXCEPT_MASK 0x3f
#define _MM_DENORMALS_ZERO_ON 0x40
#define _MM_DENORMALS_ZERO_OFF 0
#define _MM_DENORMALS_ZERO_MASK 0x40
#define _MM_MASK_INVALID 0x80
#define _MM_MASK_DENORM 0x100
#define _MM_MASK_DIV_ZERO 0x200
#define _MM_MASK_OVERFLOW 0x400
#define _MM_MASK_UNDERFLOW 0x800
#define _MM_MASK_INEXACT 0x1000
#define _MM_MASK_MASK 0x1f80
#define _MM_ROUND_NEAREST 0
#define _MM_ROUND_DOWN 0x2000
#define _MM_ROUND_UP 0x4000
#define _MM_ROUND_TOWARD_ZERO 0x6000
#define _MM_ROUND_MASK 0x6000
#define _MM_FLUSH_ZERO_ON 0x8000
#define _MM_FLUSH_ZERO_OFF 0
#define _MM_FLUSH_ZERO_MASK 0x8000
#define _MM_GET_EXCEPTION_STATE() (_mm_getcsr() & _MM_EXCEPT_MASK)
#define _MM_GET_EXCEPTION_MASK() (_mm_getcsr() & _MM_MASK_MASK)
#define _MM_GET_ROUNDING_MODE() (_mm_getcsr() & _MM_ROUND_MASK)
#define _MM_GET_FLUSH_ZERO_MODE() (_mm_getcsr() & _MM_FLUSH_ZERO_MASK)
#define _MM_GET_DENORMALS_ZERO_MODE() (_mm_getcsr() & _MM_DENORMALS_ZERO_MASK)
#define _MM_SET_EXCEPTION_STATE(x) _mm_setcsr(_mm_getcsr() & ~_MM_EXCEPT_MASK | (x))
#define _MM_SET_EXCEPTION_MASK(x) _mm_setcsr(_mm_getcsr() & ~_MM_MASK_MASK | (x))
#define _MM_SET_ROUNDING_MODE(x) _mm_setcsr(_mm_getcsr() & ~_MM_ROUND_MASK | (x))
#define _MM_SET_FLUSH_ZERO_MODE(x) _mm_setcsr(_mm_getcsr() & ~_MM_FLUSH_ZERO_MASK | (x))
#define _MM_SET_DENORMALS_ZERO_MODE(x) _mm_setcsr(_mm_getcsr() & ~_MM_DENORMALS_ZERO_MASK | (x))

#define _MM_FROUND_TO_NEAREST_INT 0
#define _MM_FROUND_TO_NEG_INF 1
#define _MM_FROUND_TO_POS_INF 2
#define _MM_FROUND_TO_ZERO 3
#define _MM_FROUND_CUR_DIRECTION 4
#define _MM_FROUND_RAISE_EXC 0
#define _MM_FROUND_NO_EXC 8
#define _MM_FROUND_NINT 0
#define _MM_FROUND_FLOOR 1
#define _MM_FROUND_CEIL 2
#define _MM_FROUND_TRUNC 3
#define _MM_FROUND_RINT 4
#define _MM_FROUND_NEARBYINT 12

#define _SIDD_UBYTE_OPS 0
#define _SIDD_UWORD_OPS 1
#define _SIDD_SBYTE_OPS 2
#define _SIDD_SWORD_OPS 3
#define _SIDD_CMP_EQUAL_ANY 0
#define _SIDD_CMP_RANGES 4
#define _SIDD_CMP_EQUAL_EACH 8
#define _SIDD_CMP_EQUAL_ORDERED 12
#define _SIDD_POSITIVE_POLARITY 0
#define _SIDD_NEGATIVE_POLARITY 0x10
#define _SIDD_MASKED_POSITIVE_POLARITY 0x20
#define _SIDD_MASKED_NEGATIVE_POLARITY 0x30
#define _SIDD_LEAST_SIGNIFICANT 0
#define _SIDD_MOST_SIGNIFICANT 0x40
#define _SIDD_BIT_MASK 0
#define _SIDD_UNIT_MASK 0x40

#define _CMP_EQ_OQ 0
#define _CMP_LT_OS 1
#define _CMP_LE_OS 2
#define _CMP_UNORD_Q 3
#define _CMP_NEQ_UQ 4
#define _CMP_NLT_US 5
#define _CMP_NLE_US 6
#define _CMP_ORD_Q 7
#define _CMP_EQ_UQ 8
#define _CMP_NGE_US 9
#define _CMP_NGT_US 10
#define _CMP_FALSE_OQ 11
#define _CMP_NEQ_OQ 12
#define _CMP_GE_OS 13
#define _CMP_GT_OS 14
#define _CMP_TRUE_UQ 15
#define _CMP_EQ_OS 16
#define _CMP_LT_OQ 17
#define _CMP_LE_OQ 18
#define _CMP_UNORD_S 19
#define _CMP_NEQ_US 20
#define _CMP_NLT_UQ 21
#define _CMP_NLE_UQ 22
#define _CMP_ORD_S 23
#define _CMP_EQ_US 24
#define _CMP_NGE_UQ 25
#define _CMP_NGT_UQ 26
#define _CMP_FALSE_OS 27
#define _CMP_NEQ_OS 28
#define _CMP_GE_OQ 29
#define _CMP_GT_OQ 30
#define _CMP_TRUE_US 31

#define _MM_PCOMCTRL_LT 0
#define _MM_PCOMCTRL_LE 1
#define _MM_PCOMCTRL_GT 2
#define _MM_PCOMCTRL_GE 3
#define _MM_PCOMCTRL_EQ 4
#define _MM_PCOMCTRL_NEQ 5
#define _MM_PCOMCTRL_FALSE 6
#define _MM_PCOMCTRL_TRUE 7

#define _XBEGIN_STARTED (~0u)
#define _XABORT_EXPLICIT 1
#define _XABORT_RETRY 2
#define _XABORT_CONFLICT 4
#define _XABORT_CAPACITY 8
#define _XABORT_DEBUG 16
#define _XABORT_NESTED 32
#define _XABORT_CODE(x) ((x) >> 24 & 255)
#define _XCR_XFEATURE_ENABLED_MASK 0

typedef enum { _MM_CMPINT_EQ,
    _MM_CMPINT_LT,
    _MM_CMPINT_LE,
    _MM_CMPINT_UNUSED,
    _MM_CMPINT_NE,
    _MM_CMPINT_NLT,
    _MM_CMPINT_NLE,
    _MM_CMPINT_GE = _MM_CMPINT_NLT,
    _MM_CMPINT_GT } _MM_CMPINT_ENUM;
typedef enum { _MM_MANT_NORM_1_2,
    _MM_MANT_NORM_p5_2,
    _MM_MANT_NORM_p5_1,
    _MM_MANT_NORM_p75_1p5 } _MM_MANTISSA_NORM_ENUM;
typedef enum { _MM_MANT_SIGN_src,
    _MM_MANT_SIGN_zero,
    _MM_MANT_SIGN_nan } _MM_MANTISSA_SIGN_ENUM;
typedef enum { _MM_TERNLOG_A = 0xf0,
    _MM_TERNLOG_B = 0xcc,
    _MM_TERNLOG_C = 0xaa } _MM_TERNLOG_ENUM;
#define __bun_cc_perm1(p) _MM_PERM_##p##A, _MM_PERM_##p##B, _MM_PERM_##p##C, _MM_PERM_##p##D,
#define __bun_cc_perm2(a, b) __bun_cc_perm1(a##b##A) __bun_cc_perm1(a##b##B) __bun_cc_perm1(a##b##C) __bun_cc_perm1(a##b##D)
#define __bun_cc_perm3(a) __bun_cc_perm2(a##A, ) __bun_cc_perm2(a##B, ) __bun_cc_perm2(a##C, ) __bun_cc_perm2(a##D, )
#define __bun_cc_perm4(none) __bun_cc_perm3(none##A) __bun_cc_perm3(none##B) __bun_cc_perm3(none##C) __bun_cc_perm3(none##D)
typedef enum { __bun_cc_perm4() } _MM_PERM_ENUM;
