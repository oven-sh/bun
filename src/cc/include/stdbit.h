#ifndef __STDC_VERSION_STDBIT_H__
#define __STDC_VERSION_STDBIT_H__ 202311L
#include <stddef.h>
#include <stdint.h>
#define __STDC_ENDIAN_LITTLE__ __ORDER_LITTLE_ENDIAN__
#define __STDC_ENDIAN_BIG__ __ORDER_BIG_ENDIAN__
#define __STDC_ENDIAN_NATIVE__ __BYTE_ORDER__

#define __bun_cc_for_type(R, name, suffix, T) \
    static __inline__ R stdc_##name##suffix(T __v) { return __builtin_stdc_##name(__v); }
#define __bun_cc_for_suffix(s, T)                                                                                                                                       \
    __bun_cc_for_type(unsigned, leading_zeros, s, T) __bun_cc_for_type(unsigned, leading_ones, s, T) __bun_cc_for_type(unsigned, trailing_zeros, s, T)                  \
        __bun_cc_for_type(unsigned, trailing_ones, s, T) __bun_cc_for_type(unsigned, first_leading_zero, s, T) __bun_cc_for_type(unsigned, first_leading_one, s, T)     \
            __bun_cc_for_type(unsigned, first_trailing_zero, s, T) __bun_cc_for_type(unsigned, first_trailing_one, s, T) __bun_cc_for_type(unsigned, count_zeros, s, T) \
                __bun_cc_for_type(unsigned, count_ones, s, T) __bun_cc_for_type(_Bool, has_single_bit, s, T) __bun_cc_for_type(unsigned, bit_width, s, T)               \
                    __bun_cc_for_type(T, bit_floor, s, T) __bun_cc_for_type(T, bit_ceil, s, T)
__bun_cc_for_suffix(_uc, unsigned char) __bun_cc_for_suffix(_us, unsigned short) __bun_cc_for_suffix(_ui, unsigned) __bun_cc_for_suffix(_ul, unsigned long) __bun_cc_for_suffix(_ull, unsigned long long)

#define stdc_leading_zeros(v) __builtin_stdc_leading_zeros(v)
#define stdc_leading_ones(v) __builtin_stdc_leading_ones(v)
#define stdc_trailing_zeros(v) __builtin_stdc_trailing_zeros(v)
#define stdc_trailing_ones(v) __builtin_stdc_trailing_ones(v)
#define stdc_first_leading_zero(v) __builtin_stdc_first_leading_zero(v)
#define stdc_first_leading_one(v) __builtin_stdc_first_leading_one(v)
#define stdc_first_trailing_zero(v) __builtin_stdc_first_trailing_zero(v)
#define stdc_first_trailing_one(v) __builtin_stdc_first_trailing_one(v)
#define stdc_count_zeros(v) __builtin_stdc_count_zeros(v)
#define stdc_count_ones(v) __builtin_stdc_count_ones(v)
#define stdc_has_single_bit(v) __builtin_stdc_has_single_bit(v)
#define stdc_bit_width(v) __builtin_stdc_bit_width(v)
#define stdc_bit_floor(v) __builtin_stdc_bit_floor(v)
#define stdc_bit_ceil(v) __builtin_stdc_bit_ceil(v)
#endif
