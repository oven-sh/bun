#pragma once
#define __bun_cc_update(name, T, ...) \
    __forceinline T name(T volatile* p, T v) { return __VA_ARGS__(p, v, __ATOMIC_SEQ_CST); }
#define __bun_cc_step(name, T, by) \
    __forceinline T name(T volatile* p) { return __atomic_add_fetch(p, by, __ATOMIC_SEQ_CST); }
#define __bun_cc_bit(name, T, update, v) \
    __forceinline unsigned char name(T volatile* p, T n) { return update(p + (n >> (sizeof(T) == 8 ? 6 : 5)), v((T)1 << (n & (sizeof(T) * 8 - 1))), __ATOMIC_SEQ_CST) >> (n & (sizeof(T) * 8 - 1)) & 1; }
#define __bun_cc_interlocked(n, T, order)                                                                     \
    __bun_cc_update(_InterlockedAnd##n##order, T, __atomic_fetch_and)                                         \
        __bun_cc_update(_InterlockedOr##n##order, T, __atomic_fetch_or)                                       \
            __bun_cc_update(_InterlockedXor##n##order, T, __atomic_fetch_xor)                                 \
                __bun_cc_update(_InterlockedExchange##n##order, T, __atomic_exchange_n)                       \
                    __bun_cc_update(_InterlockedExchangeAdd##n##order, T, __atomic_fetch_add) __forceinline T \
                    _InterlockedCompareExchange##n##order(T volatile* p, T v, T expected) { return __sync_val_compare_and_swap(p, expected, v); }
#define __bun_cc_all_interlocked(order)                                                                                                                         \
    __bun_cc_interlocked(8, char, order)                                                                                                                        \
        __bun_cc_interlocked(16, short, order)                                                                                                                  \
            __bun_cc_interlocked(, long, order)                                                                                                                 \
                __bun_cc_interlocked(64, long long, order)                                                                                                      \
                    __bun_cc_step(_InterlockedIncrement16##order, short, 1)                                                                                     \
                        __bun_cc_step(_InterlockedIncrement##order, long, 1)                                                                                    \
                            __bun_cc_step(_InterlockedIncrement64##order, long long, 1)                                                                         \
                                __bun_cc_step(_InterlockedDecrement16##order, short, -1)                                                                        \
                                    __bun_cc_step(_InterlockedDecrement##order, long, -1)                                                                       \
                                        __bun_cc_step(_InterlockedDecrement64##order, long long, -1)                                                            \
                                            __bun_cc_bit(_interlockedbittestandset##order, long, __atomic_fetch_or, )                                           \
                                                __bun_cc_bit(_interlockedbittestandset64##order, long long, __atomic_fetch_or, )                                \
                                                    __bun_cc_bit(_interlockedbittestandreset##order, long, __atomic_fetch_and, ~)                               \
                                                        __bun_cc_bit(_interlockedbittestandreset64##order, long long, __atomic_fetch_and, ~)                    \
                                                            __bun_cc_update(_InterlockedExchangePointer##order, void*, __atomic_exchange_n) __forceinline void* \
                                                            _InterlockedCompareExchangePointer##order(void* volatile* p, void* v, void* expected) { return __sync_val_compare_and_swap(p, expected, v); }
__bun_cc_all_interlocked()

#define __bun_cc_bits(n, T, U, clz, ctz)                                                                                          \
    __forceinline unsigned char _BitScanForward##n(unsigned long* at, U v) { return v ? *at = ctz(v), 1 : 0; }                    \
    __forceinline unsigned char _BitScanReverse##n(unsigned long* at, U v) { return v ? *at = sizeof v * 8 - 1 - clz(v), 1 : 0; } \
    __forceinline unsigned char _bittest##n(T const* p, T at) { return ((const unsigned char*)p)[at >> 3] >> (at & 7) & 1; }      \
    __forceinline unsigned char _bittestandset##n(T* p, T at)                                                                     \
    {                                                                                                                             \
        unsigned char was = _bittest##n(p, at);                                                                                   \
        ((unsigned char*)p)[at >> 3] |= 1 << (at & 7);                                                                            \
        return was;                                                                                                               \
    }                                                                                                                             \
    __forceinline unsigned char _bittestandreset##n(T* p, T at)                                                                   \
    {                                                                                                                             \
        unsigned char was = _bittest##n(p, at);                                                                                   \
        ((unsigned char*)p)[at >> 3] &= ~(1 << (at & 7));                                                                         \
        return was;                                                                                                               \
    }                                                                                                                             \
    __forceinline unsigned char _bittestandcomplement##n(T* p, T at)                                                              \
    {                                                                                                                             \
        unsigned char was = _bittest##n(p, at);                                                                                   \
        ((unsigned char*)p)[at >> 3] ^= 1 << (at & 7);                                                                            \
        return was;                                                                                                               \
    }
    __bun_cc_bits(, long, unsigned long, __builtin_clz, __builtin_ctz)
        __bun_cc_bits(64, long long, unsigned long long, __builtin_clzll, __builtin_ctzll)

#define __bun_cc_rotations(left, right, T, By)                                                                    \
    __forceinline T left(T v, By by) { return v << (by & (sizeof v * 8 - 1)) | v >> (-by & (sizeof v * 8 - 1)); } \
    __forceinline T right(T v, By by) { return v >> (by & (sizeof v * 8 - 1)) | v << (-by & (sizeof v * 8 - 1)); }
            __bun_cc_rotations(_rotl8, _rotr8, unsigned char, unsigned char)
                __bun_cc_rotations(_rotl16, _rotr16, unsigned short, unsigned char)
                    __bun_cc_rotations(_rotl, _rotr, unsigned, int)
                        __bun_cc_rotations(_lrotl, _lrotr, unsigned long, int)
                            __bun_cc_rotations(_rotl64, _rotr64, unsigned long long, int) __forceinline unsigned short _byteswap_ushort(unsigned short v)
{
    return __builtin_bswap16(v);
}
__forceinline unsigned long _byteswap_ulong(unsigned long v) { return __builtin_bswap32(v); }
__forceinline unsigned long long _byteswap_uint64(unsigned long long v) { return __builtin_bswap64(v); }
__forceinline unsigned char _InterlockedCompareExchange128(long long volatile* p, long long high, long long low, long long* expected)
{
    return __atomic_compare_exchange_n((__int128*)p, (__int128*)expected, (unsigned __int128)high << 64 | (unsigned long long)low, 0, 5, 5);
}
__forceinline long long __mulh(long long a, long long b) { return (__int128)a * b >> 64; }
__forceinline unsigned long long __umulh(unsigned long long a, unsigned long long b) { return (unsigned __int128)a * b >> 64; }

__forceinline void _ReadBarrier(void) { __asm__ volatile("" ::: "memory"); }
__forceinline void _WriteBarrier(void) { __asm__ volatile("" ::: "memory"); }
__forceinline void _ReadWriteBarrier(void) { __asm__ volatile("" ::: "memory"); }
__forceinline void __nop(void) { __asm__ volatile("nop"); }
#define __bun_cc_volatile(n)                                                                 \
    __forceinline __int##n __iso_volatile_load##n(const volatile __int##n* p) { return *p; } \
    __forceinline void __iso_volatile_store##n(volatile __int##n* p, __int##n v) { *p = v; }
__bun_cc_volatile(8) __bun_cc_volatile(16) __bun_cc_volatile(32) __bun_cc_volatile(64)

    void* _ReturnAddress(void);
void* _AddressOfReturnAddress(void);
void __debugbreak(void) __asm__("DebugBreak");
_Noreturn void __bun_cc_fail(void*, void*, unsigned long) __asm__("RaiseFailFastException");
_Noreturn __forceinline void __fastfail(unsigned code) { __bun_cc_fail(0, 0, 0); }
char* __bun_cc_thread_information(void);
#define __bun_cc_of_thread(name, T)                                                                                     \
    __forceinline T __read##name(unsigned long at) { return *(T volatile*)(__bun_cc_thread_information() + at); }       \
    __forceinline void __write##name(unsigned long at, T v) { *(T volatile*)(__bun_cc_thread_information() + at) = v; } \
    __forceinline void __add##name(unsigned long at, T v) { *(T volatile*)(__bun_cc_thread_information() + at) += v; }  \
    __forceinline void __inc##name(unsigned long at) { ++*(T volatile*)(__bun_cc_thread_information() + at); }

#ifdef _M_X64
__bun_cc_of_thread(gsbyte, unsigned char) __bun_cc_of_thread(gsword, unsigned short) __bun_cc_of_thread(gsdword, unsigned long) __bun_cc_of_thread(gsqword, unsigned long long) __forceinline long long _mul128(long long a, long long b, long long* high)
{
    *high = __mulh(a, b);
    return (unsigned long long)a * b;
}
__forceinline unsigned long long _umul128(unsigned long long a, unsigned long long b, unsigned long long* high)
{
    *high = __umulh(a, b);
    return a * b;
}
__forceinline unsigned long long _udiv128(unsigned long long high, unsigned long long low, unsigned long long by, unsigned long long* rest)
{
    unsigned __int128 v = (unsigned __int128)high << 64 | low;
    *rest = v % by;
    return v / by;
}
__forceinline unsigned long long __shiftleft128(unsigned long long low, unsigned long long high, unsigned char by) { return ((unsigned __int128)high << 64 | low) << (by & 63) >> 64; }
__forceinline unsigned long long __shiftright128(unsigned long long low, unsigned long long high, unsigned char by) { return ((unsigned __int128)high << 64 | low) >> (by & 63); }
__forceinline long long _div128(long long high, long long low, long long by, long long* rest)
{
    __int128 v = (unsigned __int128)high << 64 | (unsigned long long)low;
    *rest = v % by;
    return v / by;
}
__forceinline int _div64(long long v, int by, int* rest)
{
    *rest = v % by;
    return v / by;
}
__forceinline unsigned _udiv64(unsigned long long v, unsigned by, unsigned* rest)
{
    *rest = v % by;
    return v / by;
}
__forceinline unsigned long long __ll_lshift(unsigned long long v, int by) { return v << (by & 63); }
__forceinline long long __ll_rshift(long long v, int by) { return v >> (by & 63); }
__forceinline unsigned long long __ull_rshift(unsigned long long v, int by) { return v >> (by & 63); }
__forceinline void __ud2(void) { __builtin_trap(); }
__forceinline long long __emul(int a, int b) { return (long long)a * b; }
__forceinline unsigned long long __emulu(unsigned a, unsigned b) { return (unsigned long long)a * b; }
__forceinline unsigned short __popcnt16(unsigned short v) { return __builtin_popcount(v); }
__forceinline unsigned __popcnt(unsigned v) { return __builtin_popcount(v); }
__forceinline unsigned long long __popcnt64(unsigned long long v) { return __builtin_popcountll(v); }
__forceinline void __cpuidex(int out[4], int leaf, int subleaf) { __asm__("cpuid" : "=a"(out[0]), "=b"(out[1]), "=c"(out[2]), "=d"(out[3]) : "a"(leaf), "c"(subleaf)); }
__forceinline void __cpuid(int out[4], int leaf) { __cpuidex(out, leaf, 0); }
__forceinline void __faststorefence(void) { __sync_synchronize(); }
#define __bun_cc_strings(n, T)                                                   \
    __forceinline void __movs##n(T* to, T const* from, unsigned long long count) \
    {                                                                            \
        while (count--)                                                          \
            *(T volatile*)to++ = *from++;                                        \
    }                                                                            \
    __forceinline void __stos##n(T* to, T v, unsigned long long count)           \
    {                                                                            \
        while (count--)                                                          \
            *(T volatile*)to++ = v;                                              \
    }
__bun_cc_strings(b, unsigned char) __bun_cc_strings(w, unsigned short) __bun_cc_strings(d, unsigned long) __bun_cc_strings(q, unsigned long long)
#else
__bun_cc_all_interlocked(_acq) __bun_cc_all_interlocked(_rel) __bun_cc_all_interlocked(_nf)
#define __bun_cc_sums(order) \
    __bun_cc_update(_InterlockedAdd##order, long, __atomic_add_fetch) __bun_cc_update(_InterlockedAdd64##order, long long, __atomic_add_fetch)
    __bun_cc_sums() __bun_cc_sums(_acq) __bun_cc_sums(_rel) __bun_cc_sums(_nf)
        __bun_cc_of_thread(x18byte, unsigned char) __bun_cc_of_thread(x18word, unsigned short) __bun_cc_of_thread(x18dword, unsigned long) __bun_cc_of_thread(x18qword, unsigned long long) __forceinline unsigned long long __getReg(int r)
{
    return r == 18 ? (unsigned long long)__bun_cc_thread_information() : (__builtin_trap(), 0);
}
#define __bun_cc_ordered(n)                                                                                                           \
    __forceinline unsigned __int##n __ldar##n(unsigned __int##n volatile* p) { return __atomic_load_n(p, __ATOMIC_ACQUIRE); }         \
    __forceinline unsigned __int##n __load_acquire##n(unsigned __int##n volatile* p) { return __atomic_load_n(p, __ATOMIC_ACQUIRE); } \
    __forceinline void __stlr##n(unsigned __int##n volatile* p, unsigned __int##n v) { __atomic_store_n(p, v, __ATOMIC_RELEASE); }
__bun_cc_ordered(8) __bun_cc_ordered(16) __bun_cc_ordered(32) __bun_cc_ordered(64) typedef enum _tag_ARM64INTR_BARRIER_TYPE { _ARM64_BARRIER_SY = 0xf,
    _ARM64_BARRIER_ST = 0xe,
    _ARM64_BARRIER_LD = 0xd,
    _ARM64_BARRIER_ISH = 0xb,
    _ARM64_BARRIER_ISHST = 0xa,
    _ARM64_BARRIER_ISHLD = 0x9,
    _ARM64_BARRIER_NSH = 0x7,
    _ARM64_BARRIER_NSHST = 0x6,
    _ARM64_BARRIER_NSHLD = 0x5,
    _ARM64_BARRIER_OSH = 0x3,
    _ARM64_BARRIER_OSHST = 0x2,
    _ARM64_BARRIER_OSHLD = 0x1 } _ARM64INTR_BARRIER_TYPE;
__forceinline void __dmb(unsigned type) { __sync_synchronize(); }
__forceinline void __dsb(unsigned type) { __sync_synchronize(); }
__forceinline void __isb(unsigned type) { __asm__ volatile("isb"); }
__forceinline void __yield(void) { __asm__ volatile("yield"); }
__forceinline void __prefetch(const void* p) { __builtin_prefetch(p); }
__forceinline void __prefetch2(const void* p, unsigned char how) { __builtin_prefetch(p); }
__forceinline void __break(int code) { __builtin_trap(); }
__forceinline unsigned _CountLeadingZeros(unsigned long v) { return v ? __builtin_clz(v) : 32; }
__forceinline unsigned _CountLeadingZeros64(unsigned long long v) { return v ? __builtin_clzll(v) : 64; }
__forceinline unsigned _CountTrailingZeros(unsigned long v) { return v ? __builtin_ctz(v) : 32; }
__forceinline unsigned _CountTrailingZeros64(unsigned long long v) { return v ? __builtin_ctzll(v) : 64; }
__forceinline unsigned _CountOneBits(unsigned long v) { return __builtin_popcount(v); }
__forceinline unsigned _CountOneBits64(unsigned long long v) { return __builtin_popcountll(v); }
#endif
