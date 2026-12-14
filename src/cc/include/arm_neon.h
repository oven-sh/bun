#pragma once
#pragma intrinsic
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
__bun_cc_vector(int8, 8) __bun_cc_vector(int8, 16) __bun_cc_vector(int16, 4) __bun_cc_vector(int16, 8) __bun_cc_vector(int32, 2) __bun_cc_vector(int32, 4) __bun_cc_vector(int64, 1) __bun_cc_vector(int64, 2)
    __bun_cc_vector(uint8, 8) __bun_cc_vector(uint8, 16) __bun_cc_vector(uint16, 4) __bun_cc_vector(uint16, 8) __bun_cc_vector(uint32, 2) __bun_cc_vector(uint32, 4) __bun_cc_vector(uint64, 1) __bun_cc_vector(uint64, 2)
        __bun_cc_vector(poly8, 8) __bun_cc_vector(poly8, 16) __bun_cc_vector(poly16, 4) __bun_cc_vector(poly16, 8) __bun_cc_vector(poly64, 1) __bun_cc_vector(poly64, 2)
            __bun_cc_vector(float16, 4) __bun_cc_vector(float16, 8) __bun_cc_vector(float32, 2) __bun_cc_vector(float32, 4) __bun_cc_vector(float64, 1) __bun_cc_vector(float64, 2) __bun_cc_vector(bfloat16, 4) __bun_cc_vector(bfloat16, 8)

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

#ifdef __linux__
#define __bun_cc_of_gcc(Name, name, n) \
    typedef name##x##n##_t __##Name##x##n##_t;
#define __bun_cc_both_of_gcc(Name, name, n, twice) \
    typedef name##x##n##_t __##Name##x##n##_t;     \
    typedef name##x##twice##_t __##Name##x##twice##_t;
__bun_cc_both_of_gcc(Int8, int8, 8, 16) __bun_cc_both_of_gcc(Int16, int16, 4, 8) __bun_cc_both_of_gcc(Int32, int32, 2, 4) __bun_cc_both_of_gcc(Int64, int64, 1, 2)
    __bun_cc_both_of_gcc(Uint8, uint8, 8, 16) __bun_cc_both_of_gcc(Uint16, uint16, 4, 8) __bun_cc_both_of_gcc(Uint32, uint32, 2, 4) __bun_cc_both_of_gcc(Uint64, uint64, 1, 2)
        __bun_cc_both_of_gcc(Poly8, poly8, 8, 16) __bun_cc_both_of_gcc(Poly16, poly16, 4, 8) __bun_cc_both_of_gcc(Poly64, poly64, 1, 2)
            __bun_cc_both_of_gcc(Float16, float16, 4, 8) __bun_cc_both_of_gcc(Bfloat16, bfloat16, 4, 8) __bun_cc_of_gcc(Float32, float32, 2) __bun_cc_of_gcc(Float64, float64, 1)
#endif

                typedef int __bun_cc_end_of_neon;
