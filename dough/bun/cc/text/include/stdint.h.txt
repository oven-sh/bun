#if !defined _WIN32 && __has_include_next(<stdint.h>)
#include_next <stdint.h>
#elif !defined _STDINT_H
#define _STDINT_H
#define __bun_cc_types(n, fast)                                \
    typedef __INT##n##_TYPE__ int##n##_t, int_least##n##_t;    \
    typedef __UINT##n##_TYPE__ uint##n##_t, uint_least##n##_t; \
    typedef __INT##fast##_TYPE__ int_fast##n##_t;              \
    typedef __UINT##fast##_TYPE__ uint_fast##n##_t;
__bun_cc_types(8, 8) __bun_cc_types(16, 32) __bun_cc_types(32, 32) __bun_cc_types(64, 64) typedef __INTPTR_TYPE__ intptr_t;
typedef __UINTPTR_TYPE__ uintptr_t;
typedef __INTMAX_TYPE__ intmax_t;
typedef __UINTMAX_TYPE__ uintmax_t;
#ifdef _WIN32
#include <vcruntime.h>
#endif
#define __bun_cc_paste(a, b) a##b
#define __bun_cc_suffixed(a, b) __bun_cc_paste(a, b)
#define INT8_C(c) c
#define INT16_C(c) c
#define INT32_C(c) c
#define INT64_C(c) __bun_cc_suffixed(c, __INT64_C_SUFFIX__)
#define INTMAX_C(c) __bun_cc_suffixed(c, __INTMAX_C_SUFFIX__)
#define UINT8_C(c) c
#define UINT16_C(c) c
#define UINT32_C(c) c##U
#define UINT64_C(c) __bun_cc_suffixed(c, __UINT64_C_SUFFIX__)
#define UINTMAX_C(c) __bun_cc_suffixed(c, __UINTMAX_C_SUFFIX__)
#define INT8_MAX __INT8_MAX__
#define INT8_MIN (-__INT8_MAX__ - 1)
#define UINT8_MAX __UINT8_MAX__
#define INT_LEAST8_MAX __INT8_MAX__
#define INT_LEAST8_MIN (-__INT8_MAX__ - 1)
#define UINT_LEAST8_MAX __UINT8_MAX__
#define INT16_MAX __INT16_MAX__
#define INT16_MIN (-__INT16_MAX__ - 1)
#define UINT16_MAX __UINT16_MAX__
#define INT_LEAST16_MAX __INT16_MAX__
#define INT_LEAST16_MIN (-__INT16_MAX__ - 1)
#define UINT_LEAST16_MAX __UINT16_MAX__
#define INT32_MAX __INT32_MAX__
#define INT32_MIN (-__INT32_MAX__ - 1)
#define UINT32_MAX __UINT32_MAX__
#define INT_LEAST32_MAX __INT32_MAX__
#define INT_LEAST32_MIN (-__INT32_MAX__ - 1)
#define UINT_LEAST32_MAX __UINT32_MAX__
#define INT64_MAX __INT64_MAX__
#define INT64_MIN (-__INT64_MAX__ - 1)
#define UINT64_MAX __UINT64_MAX__
#define INT_LEAST64_MAX __INT64_MAX__
#define INT_LEAST64_MIN (-__INT64_MAX__ - 1)
#define UINT_LEAST64_MAX __UINT64_MAX__
#define INT_FAST8_MAX __INT8_MAX__
#define INT_FAST8_MIN (-__INT8_MAX__ - 1)
#define UINT_FAST8_MAX __UINT8_MAX__
#define INT_FAST16_MAX __INT32_MAX__
#define INT_FAST16_MIN (-__INT32_MAX__ - 1)
#define UINT_FAST16_MAX __UINT32_MAX__
#define INT_FAST32_MAX __INT32_MAX__
#define INT_FAST32_MIN (-__INT32_MAX__ - 1)
#define UINT_FAST32_MAX __UINT32_MAX__
#define INT_FAST64_MAX __INT64_MAX__
#define INT_FAST64_MIN (-__INT64_MAX__ - 1)
#define UINT_FAST64_MAX __UINT64_MAX__
#define INTPTR_MAX __INTPTR_MAX__
#define INTPTR_MIN (-__INTPTR_MAX__ - 1)
#define UINTPTR_MAX __UINTPTR_MAX__
#define INTMAX_MAX __INTMAX_MAX__
#define INTMAX_MIN (-__INTMAX_MAX__ - 1)
#define UINTMAX_MAX __UINTMAX_MAX__
#define PTRDIFF_MAX __PTRDIFF_MAX__
#define PTRDIFF_MIN (-__PTRDIFF_MAX__ - 1)
#define SIZE_MAX __SIZE_MAX__
#define SIG_ATOMIC_MAX __SIG_ATOMIC_MAX__
#define SIG_ATOMIC_MIN __SIG_ATOMIC_MIN__
#define WCHAR_MAX __WCHAR_MAX__
#define WCHAR_MIN __WCHAR_MIN__
#define WINT_MAX __WINT_MAX__
#define WINT_MIN __WINT_MIN__
#endif
