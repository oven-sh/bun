#ifndef _STDATOMIC_H
#define _STDATOMIC_H
#ifdef __linux__
#define __bun_cc_named(type, TYPE) __##TYPE##_TYPE__
#else
#include <stddef.h>
#include <stdint.h>
#define __bun_cc_named(type, TYPE) type##_t
#endif
typedef enum { memory_order_relaxed,
    memory_order_consume,
    memory_order_acquire,
    memory_order_release,
    memory_order_acq_rel,
    memory_order_seq_cst } memory_order;
typedef _Atomic _Bool atomic_bool;
typedef _Atomic char atomic_char;
typedef _Atomic signed char atomic_schar;
typedef _Atomic unsigned char atomic_uchar;
typedef _Atomic short atomic_short;
typedef _Atomic unsigned short atomic_ushort;
typedef _Atomic int atomic_int;
typedef _Atomic unsigned atomic_uint;
typedef _Atomic long atomic_long;
typedef _Atomic unsigned long atomic_ulong;
typedef _Atomic long long atomic_llong;
typedef _Atomic unsigned long long atomic_ullong;
typedef _Atomic unsigned char atomic_char8_t;
typedef _Atomic __CHAR16_TYPE__ atomic_char16_t;
typedef _Atomic __CHAR32_TYPE__ atomic_char32_t;
typedef _Atomic __bun_cc_named(wchar, WCHAR) atomic_wchar_t;
typedef _Atomic __bun_cc_named(int_least8, INT_LEAST8) atomic_int_least8_t;
typedef _Atomic __bun_cc_named(uint_least8, UINT_LEAST8) atomic_uint_least8_t;
typedef _Atomic __bun_cc_named(int_least16, INT_LEAST16) atomic_int_least16_t;
typedef _Atomic __bun_cc_named(uint_least16, UINT_LEAST16) atomic_uint_least16_t;
typedef _Atomic __bun_cc_named(int_least32, INT_LEAST32) atomic_int_least32_t;
typedef _Atomic __bun_cc_named(uint_least32, UINT_LEAST32) atomic_uint_least32_t;
typedef _Atomic __bun_cc_named(int_least64, INT_LEAST64) atomic_int_least64_t;
typedef _Atomic __bun_cc_named(uint_least64, UINT_LEAST64) atomic_uint_least64_t;
typedef _Atomic __bun_cc_named(int_fast8, INT_FAST8) atomic_int_fast8_t;
typedef _Atomic __bun_cc_named(uint_fast8, UINT_FAST8) atomic_uint_fast8_t;
typedef _Atomic __bun_cc_named(int_fast16, INT_FAST16) atomic_int_fast16_t;
typedef _Atomic __bun_cc_named(uint_fast16, UINT_FAST16) atomic_uint_fast16_t;
typedef _Atomic __bun_cc_named(int_fast32, INT_FAST32) atomic_int_fast32_t;
typedef _Atomic __bun_cc_named(uint_fast32, UINT_FAST32) atomic_uint_fast32_t;
typedef _Atomic __bun_cc_named(int_fast64, INT_FAST64) atomic_int_fast64_t;
typedef _Atomic __bun_cc_named(uint_fast64, UINT_FAST64) atomic_uint_fast64_t;
typedef _Atomic __bun_cc_named(intptr, INTPTR) atomic_intptr_t;
typedef _Atomic __bun_cc_named(uintptr, UINTPTR) atomic_uintptr_t;
typedef _Atomic __bun_cc_named(size, SIZE) atomic_size_t;
typedef _Atomic __bun_cc_named(ptrdiff, PTRDIFF) atomic_ptrdiff_t;
typedef _Atomic __bun_cc_named(intmax, INTMAX) atomic_intmax_t;
typedef _Atomic __bun_cc_named(uintmax, UINTMAX) atomic_uintmax_t;
typedef struct {
    unsigned char __val;
} atomic_flag;
#define ATOMIC_BOOL_LOCK_FREE 2
#define ATOMIC_CHAR_LOCK_FREE 2
#define ATOMIC_CHAR8_T_LOCK_FREE 2
#define ATOMIC_CHAR16_T_LOCK_FREE 2
#define ATOMIC_CHAR32_T_LOCK_FREE 2
#define ATOMIC_WCHAR_T_LOCK_FREE 2
#define ATOMIC_SHORT_LOCK_FREE 2
#define ATOMIC_INT_LOCK_FREE 2
#define ATOMIC_LONG_LOCK_FREE 2
#define ATOMIC_LLONG_LOCK_FREE 2
#define ATOMIC_POINTER_LOCK_FREE 2
static __inline__ void atomic_thread_fence(memory_order __o) { __atomic_thread_fence(__o); }
static __inline__ void atomic_signal_fence(memory_order __o) { __atomic_signal_fence(__o); }
static __inline__ _Bool atomic_flag_test_and_set(volatile atomic_flag* __p) { return __atomic_test_and_set(__p, 5); }
static __inline__ _Bool atomic_flag_test_and_set_explicit(volatile atomic_flag* __p, memory_order __o) { return __atomic_test_and_set(__p, __o); }
static __inline__ void atomic_flag_clear(volatile atomic_flag* __p) { __atomic_clear(__p, 5); }
static __inline__ void atomic_flag_clear_explicit(volatile atomic_flag* __p, memory_order __o) { __atomic_clear(__p, __o); }
#define ATOMIC_FLAG_INIT { 0 }
#define ATOMIC_VAR_INIT(v) (v)
#define atomic_init(p, v) __c11_atomic_init(p, v)
#define kill_dependency(y) (y)
#define atomic_thread_fence(o) __atomic_thread_fence(o)
#define atomic_signal_fence(o) __atomic_signal_fence(o)
#define atomic_is_lock_free(p) __atomic_is_lock_free(sizeof *(p), p)
#define atomic_load_explicit(p, o) __atomic_load_n(p, o)
#define atomic_load(p) __atomic_load_n(p, 5)
#define atomic_store_explicit(p, v, o) __atomic_store_n(p, v, o)
#define atomic_store(p, v) __atomic_store_n(p, v, 5)
#define atomic_exchange_explicit(p, v, o) __atomic_exchange_n(p, v, o)
#define atomic_exchange(p, v) __atomic_exchange_n(p, v, 5)
#define atomic_compare_exchange_strong_explicit(p, e, d, a, b) __atomic_compare_exchange_n(p, e, d, 0, a, b)
#define atomic_compare_exchange_strong(p, e, d) __atomic_compare_exchange_n(p, e, d, 0, 5, 5)
#define atomic_compare_exchange_weak_explicit(p, e, d, a, b) __atomic_compare_exchange_n(p, e, d, 1, a, b)
#define atomic_compare_exchange_weak(p, e, d) __atomic_compare_exchange_n(p, e, d, 1, 5, 5)
#define atomic_fetch_add_explicit(p, v, o) __c11_atomic_fetch_add(p, v, o)
#define atomic_fetch_add(p, v) __c11_atomic_fetch_add(p, v, 5)
#define atomic_fetch_sub_explicit(p, v, o) __c11_atomic_fetch_sub(p, v, o)
#define atomic_fetch_sub(p, v) __c11_atomic_fetch_sub(p, v, 5)
#define atomic_fetch_and_explicit(p, v, o) __atomic_fetch_and(p, v, o)
#define atomic_fetch_and(p, v) __atomic_fetch_and(p, v, 5)
#define atomic_fetch_or_explicit(p, v, o) __atomic_fetch_or(p, v, o)
#define atomic_fetch_or(p, v) __atomic_fetch_or(p, v, 5)
#define atomic_fetch_xor_explicit(p, v, o) __atomic_fetch_xor(p, v, o)
#define atomic_fetch_xor(p, v) __atomic_fetch_xor(p, v, 5)
#define atomic_flag_test_and_set(p) __atomic_test_and_set(p, 5)
#define atomic_flag_test_and_set_explicit(p, o) __atomic_test_and_set(p, o)
#define atomic_flag_clear(p) __atomic_clear(p, 5)
#define atomic_flag_clear_explicit(p, o) __atomic_clear(p, o)
#endif
