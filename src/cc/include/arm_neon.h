#pragma once
#ifndef __aarch64__
#error "this header is for ARM64"
#endif
#define __ARM_NEON_H
#define _AARCH64_NEON_H_
#include <stdint.h>

typedef __fp16 float16_t;
typedef float float32_t;
typedef double float64_t;
typedef __bf16 bfloat16_t;
typedef uint8_t poly8_t;
typedef uint16_t poly16_t;
typedef uint64_t poly64_t;
typedef unsigned __int128 poly128_t;

#define __bun_cc_several(name, n)   \
    typedef struct name##x##n##_t { \
        name##_t val[n];            \
    } name##x##n##_t;
#define __bun_cc_vector(T, n)                                           \
    typedef T##_t T##x##n##_t __attribute__((__neon_vector_type__(n))); \
    __bun_cc_several(T##x##n, 2) __bun_cc_several(T##x##n, 3) __bun_cc_several(T##x##n, 4)
#define __bun_cc_vectors(T, d, q) __bun_cc_vector(T, d) __bun_cc_vector(T, q)
#define __bun_cc_integers(T) __bun_cc_vectors(T##8, 8, 16) __bun_cc_vectors(T##16, 4, 8) __bun_cc_vectors(T##64, 1, 2)
__bun_cc_integers(int) __bun_cc_integers(uint) __bun_cc_integers(poly) __bun_cc_vectors(int32, 2, 4) __bun_cc_vectors(uint32, 2, 4)
    __bun_cc_vectors(float16, 4, 8) __bun_cc_vectors(float32, 2, 4) __bun_cc_vectors(float64, 1, 2) __bun_cc_vectors(bfloat16, 4, 8)

#ifdef _MSC_VER
        typedef uint64x1_t __n64;
typedef uint64x2_t __n128;
typedef uint64x1x2_t __n64x2;
typedef uint64x1x3_t __n64x3;
typedef uint64x1x4_t __n64x4;
typedef uint64x2x2_t __n128x2;
typedef uint64x2x3_t __n128x3;
typedef uint64x2x4_t __n128x4;
#endif

typedef int __bun_cc_end_of_neon;
