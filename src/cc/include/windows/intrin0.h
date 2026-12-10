#pragma once
#define __bun_cc_update(name, T, ...) \
    __forceinline T name(T volatile* __p, T __v) { return __VA_ARGS__(__p, __v, __ATOMIC_SEQ_CST); }
#define __bun_cc_step(name, T, by) \
    __forceinline T name(T volatile* __p) { return __atomic_add_fetch(__p, by, __ATOMIC_SEQ_CST); }
#define __bun_cc_bit(name, T, update, v) \
    __forceinline unsigned char name(T volatile* __p, T __n) { return update(__p + (__n >> (sizeof(T) == 8 ? 6 : 5)), v((T)1 << (__n & (sizeof(T) * 8 - 1))), __ATOMIC_SEQ_CST) >> (__n & (sizeof(T) * 8 - 1)) & 1; }
#define __bun_cc_interlocked(n, T, order)                                                                     \
    __bun_cc_update(_InterlockedAnd##n##order, T, __atomic_fetch_and)                                         \
        __bun_cc_update(_InterlockedOr##n##order, T, __atomic_fetch_or)                                       \
            __bun_cc_update(_InterlockedXor##n##order, T, __atomic_fetch_xor)                                 \
                __bun_cc_update(_InterlockedExchange##n##order, T, __atomic_exchange_n)                       \
                    __bun_cc_update(_InterlockedExchangeAdd##n##order, T, __atomic_fetch_add) __forceinline T \
                    _InterlockedCompareExchange##n##order(T volatile* __p, T __v, T __expected) { return __sync_val_compare_and_swap(__p, __expected, __v); }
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
                                                            _InterlockedCompareExchangePointer##order(void* volatile* __p, void* __v, void* __expected) { return __sync_val_compare_and_swap(__p, __expected, __v); }
__bun_cc_all_interlocked()

#define __bun_cc_bits(n, T, U, clz, ctz)                                                                                                      \
    __forceinline unsigned char _BitScanForward##n(unsigned long* __at, U __v) { return __v ? *__at = ctz(__v), 1 : 0; }                      \
    __forceinline unsigned char _BitScanReverse##n(unsigned long* __at, U __v) { return __v ? *__at = sizeof __v * 8 - 1 - clz(__v), 1 : 0; } \
    __forceinline unsigned char _bittest##n(T const* __p, T __at) { return ((const unsigned char*)__p)[__at >> 3] >> (__at & 7) & 1; }        \
    __forceinline unsigned char _bittestandset##n(T* __p, T __at)                                                                             \
    {                                                                                                                                         \
        unsigned char __was = _bittest##n(__p, __at);                                                                                         \
        ((unsigned char*)__p)[__at >> 3] |= 1 << (__at & 7);                                                                                  \
        return __was;                                                                                                                         \
    }                                                                                                                                         \
    __forceinline unsigned char _bittestandreset##n(T* __p, T __at)                                                                           \
    {                                                                                                                                         \
        unsigned char __was = _bittest##n(__p, __at);                                                                                         \
        ((unsigned char*)__p)[__at >> 3] &= ~(1 << (__at & 7));                                                                               \
        return __was;                                                                                                                         \
    }                                                                                                                                         \
    __forceinline unsigned char _bittestandcomplement##n(T* __p, T __at)                                                                      \
    {                                                                                                                                         \
        unsigned char __was = _bittest##n(__p, __at);                                                                                         \
        ((unsigned char*)__p)[__at >> 3] ^= 1 << (__at & 7);                                                                                  \
        return __was;                                                                                                                         \
    }
    __bun_cc_bits(, long, unsigned long, __builtin_clz, __builtin_ctz)
        __bun_cc_bits(64, long long, unsigned long long, __builtin_clzll, __builtin_ctzll)

#define __bun_cc_rotations(left, right, T, By)                                                                                    \
    __forceinline T left(T __v, By __by) { return __v << (__by & (sizeof __v * 8 - 1)) | __v >> (-__by & (sizeof __v * 8 - 1)); } \
    __forceinline T right(T __v, By __by) { return __v >> (__by & (sizeof __v * 8 - 1)) | __v << (-__by & (sizeof __v * 8 - 1)); }
            __bun_cc_rotations(_rotl8, _rotr8, unsigned char, unsigned char)
                __bun_cc_rotations(_rotl16, _rotr16, unsigned short, unsigned char)
                    __bun_cc_rotations(_rotl, _rotr, unsigned, int)
                        __bun_cc_rotations(_lrotl, _lrotr, unsigned long, int)
                            __bun_cc_rotations(_rotl64, _rotr64, unsigned long long, int) __forceinline unsigned short _byteswap_ushort(unsigned short __v)
{
    return __builtin_bswap16(__v);
}
__forceinline unsigned long _byteswap_ulong(unsigned long __v) { return __builtin_bswap32(__v); }
__forceinline unsigned long long _byteswap_uint64(unsigned long long __v) { return __builtin_bswap64(__v); }
#define __bun_cc_pair(order)                                                                                                                             \
    __forceinline unsigned char _InterlockedCompareExchange128##order(long long volatile* __p, long long __high, long long __low, long long* __expected) \
    {                                                                                                                                                    \
        return __atomic_compare_exchange_n((__int128*)__p, (__int128*)__expected, (unsigned __int128)__high << 64 | (unsigned long long)__low, 0, 5, 5); \
    }
__bun_cc_pair() __forceinline unsigned short __popcnt16(unsigned short __v) { return __builtin_popcount(__v); }
__forceinline unsigned __popcnt(unsigned __v) { return __builtin_popcount(__v); }
__forceinline unsigned long long __popcnt64(unsigned long long __v) { return __builtin_popcountll(__v); }
__forceinline long long __mulh(long long __a, long long __b) { return (__int128)__a * __b >> 64; }
__forceinline unsigned long long __umulh(unsigned long long __a, unsigned long long __b) { return (unsigned __int128)__a * __b >> 64; }

__forceinline void _ReadBarrier(void) { __asm__ volatile("" ::: "memory"); }
__forceinline void _WriteBarrier(void) { __asm__ volatile("" ::: "memory"); }
__forceinline void _ReadWriteBarrier(void) { __asm__ volatile("" ::: "memory"); }
__forceinline void __nop(void) { __asm__ volatile("nop"); }
#define __bun_cc_volatile(n)                                                                     \
    __forceinline __int##n __iso_volatile_load##n(const volatile __int##n* __p) { return *__p; } \
    __forceinline void __iso_volatile_store##n(volatile __int##n* __p, __int##n __v) { *__p = __v; }
__bun_cc_volatile(8) __bun_cc_volatile(16) __bun_cc_volatile(32) __bun_cc_volatile(64)

    void* _ReturnAddress(void);
void* _AddressOfReturnAddress(void);
void __debugbreak(void) __asm__("DebugBreak");
_Noreturn __forceinline void __fastfail(unsigned __code)
{
#ifdef _M_X64
    __asm__ volatile("int $0x29" ::"c"(__code));
#else
    register unsigned __x0 __asm__("x0") = __code;
    __asm__ volatile("brk #0xf003" ::"r"(__x0));
#endif
    __builtin_unreachable();
}
char* __bun_cc_thread_information(void);
#define __bun_cc_of_thread(name, T)                                                                                             \
    __forceinline T __read##name(unsigned long __at) { return *(T volatile*)(__bun_cc_thread_information() + __at); }           \
    __forceinline void __write##name(unsigned long __at, T __v) { *(T volatile*)(__bun_cc_thread_information() + __at) = __v; } \
    __forceinline void __add##name(unsigned long __at, T __v) { *(T volatile*)(__bun_cc_thread_information() + __at) += __v; }  \
    __forceinline void __inc##name(unsigned long __at) { ++*(T volatile*)(__bun_cc_thread_information() + __at); }

#ifdef _M_X64
__bun_cc_of_thread(gsbyte, unsigned char) __bun_cc_of_thread(gsword, unsigned short) __bun_cc_of_thread(gsdword, unsigned long) __bun_cc_of_thread(gsqword, unsigned long long) __forceinline long long _mul128(long long __a, long long __b, long long* __high)
{
    *__high = __mulh(__a, __b);
    return (unsigned long long)__a * __b;
}
__forceinline unsigned long long _umul128(unsigned long long __a, unsigned long long __b, unsigned long long* __high)
{
    *__high = __umulh(__a, __b);
    return __a * __b;
}
__forceinline unsigned long long _udiv128(unsigned long long __high, unsigned long long __low, unsigned long long __by, unsigned long long* __rest)
{
    unsigned __int128 __v = (unsigned __int128)__high << 64 | __low;
    *__rest = __v % __by;
    return __v / __by;
}
__forceinline unsigned long long __shiftleft128(unsigned long long __low, unsigned long long __high, unsigned char __by) { return ((unsigned __int128)__high << 64 | __low) << (__by & 63) >> 64; }
__forceinline unsigned long long __shiftright128(unsigned long long __low, unsigned long long __high, unsigned char __by) { return ((unsigned __int128)__high << 64 | __low) >> (__by & 63); }
__forceinline long long _div128(long long __high, long long __low, long long __by, long long* __rest)
{
    __int128 __v = (unsigned __int128)__high << 64 | (unsigned long long)__low;
    *__rest = __v % __by;
    return __v / __by;
}
__forceinline int _div64(long long __v, int __by, int* __rest)
{
    *__rest = __v % __by;
    return __v / __by;
}
__forceinline unsigned _udiv64(unsigned long long __v, unsigned __by, unsigned* __rest)
{
    *__rest = __v % __by;
    return __v / __by;
}
__forceinline unsigned long long __ll_lshift(unsigned long long __v, int __by) { return __v << (__by & 63); }
__forceinline long long __ll_rshift(long long __v, int __by) { return __v >> (__by & 63); }
__forceinline unsigned long long __ull_rshift(unsigned long long __v, int __by) { return __v >> (__by & 63); }
__forceinline void __ud2(void) { __builtin_trap(); }
__forceinline long long __emul(int __a, int __b) { return (long long)__a * __b; }
__forceinline unsigned long long __emulu(unsigned __a, unsigned __b) { return (unsigned long long)__a * __b; }
__forceinline void __cpuidex(int __into[4], int __leaf, int __subleaf) { __asm__("cpuid" : "=a"(__into[0]), "=b"(__into[1]), "=c"(__into[2]), "=d"(__into[3]) : "a"(__leaf), "c"(__subleaf)); }
__forceinline void __cpuid(int __into[4], int __leaf) { __cpuidex(__into, __leaf, 0); }
__forceinline void __faststorefence(void) { __sync_synchronize(); }
#define __bun_cc_strings(n, T)                                                         \
    __forceinline void __movs##n(T* __to, T const* __from, unsigned long long __count) \
    {                                                                                  \
        while (__count--)                                                              \
            *(T volatile*)__to++ = *__from++;                                          \
    }                                                                                  \
    __forceinline void __stos##n(T* __to, T __v, unsigned long long __count)           \
    {                                                                                  \
        while (__count--)                                                              \
            *(T volatile*)__to++ = __v;                                                \
    }
__forceinline void __int2c(void) { __asm__ volatile("int $0x2c"); }
__bun_cc_strings(b, unsigned char) __bun_cc_strings(w, unsigned short) __bun_cc_strings(d, unsigned long) __bun_cc_strings(q, unsigned long long)
#else
__bun_cc_all_interlocked(_acq) __bun_cc_all_interlocked(_rel) __bun_cc_all_interlocked(_nf)
    __bun_cc_pair(_acq) __bun_cc_pair(_rel) __bun_cc_pair(_nf)
#define __bun_cc_sums(order) \
    __bun_cc_update(_InterlockedAdd##order, long, __atomic_add_fetch) __bun_cc_update(_InterlockedAdd64##order, long long, __atomic_add_fetch)
        __bun_cc_sums() __bun_cc_sums(_acq) __bun_cc_sums(_rel) __bun_cc_sums(_nf)
            __bun_cc_of_thread(x18byte, unsigned char) __bun_cc_of_thread(x18word, unsigned short) __bun_cc_of_thread(x18dword, unsigned long) __bun_cc_of_thread(x18qword, unsigned long long) __forceinline unsigned long long __getReg(int __r)
{
    unsigned long long __v;
    __asm__ volatile(".if %c1 == 31\nmov %0, sp\n.else\nmov %0, x%c1\n.endif" : "=r"(__v) : "in"(__r));
    return __v;
}
__forceinline void __setReg(int __r, unsigned long long __v) { __asm__ volatile(".if %c1 == 31\nmov sp, %0\n.else\nmov x%c1, %0\n.endif" ::"r"(__v), "in"(__r)); }
#define __bun_cc_ordered(n)                                                                                                               \
    __forceinline unsigned __int##n __ldar##n(unsigned __int##n volatile* __p) { return __atomic_load_n(__p, __ATOMIC_ACQUIRE); }         \
    __forceinline unsigned __int##n __load_acquire##n(unsigned __int##n volatile* __p) { return __atomic_load_n(__p, __ATOMIC_ACQUIRE); } \
    __forceinline void __stlr##n(unsigned __int##n volatile* __p, unsigned __int##n __v) { __atomic_store_n(__p, __v, __ATOMIC_RELEASE); }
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
__forceinline void __dmb(unsigned __type) { __builtin_arm_dmb(__type); }
__forceinline void __dsb(unsigned __type) { __builtin_arm_dsb(__type); }
__forceinline void __isb(unsigned __type) { __builtin_arm_isb(__type); }
__forceinline void __yield(void) { __asm__ volatile("yield"); }
__forceinline void __prefetch(const void* __p) { __builtin_prefetch(__p); }
__forceinline void __prefetch2(const void* __p, unsigned char __how) { __builtin_prefetch(__p); }
__forceinline void __break(int __code) { __asm__ volatile("brk #%c0" ::"in"(__code)); }
__forceinline unsigned __hlt(unsigned __code, ...)
{
    register unsigned __v __asm__("x0");
    __asm__ volatile("hlt #%c1" : "=r"(__v) : "in"(__code + 0 * __builtin_va_arg_pack_len()) : "memory");
    return __v;
}
__forceinline unsigned _CountLeadingZeros(unsigned long __v) { return __v ? __builtin_clz(__v) : 32; }
__forceinline unsigned _CountLeadingZeros64(unsigned long long __v) { return __v ? __builtin_clzll(__v) : 64; }
__forceinline unsigned _CountLeadingOnes(unsigned long __v) { return _CountLeadingZeros(~__v); }
__forceinline unsigned _CountLeadingOnes64(unsigned long long __v) { return _CountLeadingZeros64(~__v); }
__forceinline unsigned _CountLeadingSigns(long __v) { return __builtin_clrsb(__v); }
__forceinline unsigned _CountLeadingSigns64(long long __v) { return __builtin_clrsbll(__v); }
__forceinline double _CopyDoubleFromInt64(long long __v) { return __builtin_bit_cast(double, __v); }
__forceinline float _CopyFloatFromInt32(int __v) { return __builtin_bit_cast(float, __v); }
__forceinline int _CopyInt32FromFloat(float __v) { return __builtin_bit_cast(int, __v); }
__forceinline long long _CopyInt64FromDouble(double __v) { return __builtin_bit_cast(long long, __v); }
__forceinline unsigned short __lzcnt16(unsigned short __v) { return _CountLeadingZeros(__v) - 16; }
__forceinline unsigned __lzcnt(unsigned __v) { return _CountLeadingZeros(__v); }
__forceinline unsigned long long __lzcnt64(unsigned long long __v) { return _CountLeadingZeros64(__v); }
__forceinline double __getRegFp(int __r)
{
    double __v;
    __asm__ volatile("fmov %d0, d%c1" : "=w"(__v) : "in"(__r));
    return __v;
}
__forceinline void __setRegFp(int __r, double __v) { __asm__ volatile("fmov d%c1, %d0" ::"w"(__v), "in"(__r)); }
#define __bun_cc_parts_of_register(r) "in"(2 | (r) >> 14 & 1), "in"((r) >> 11 & 7), "in"((r) >> 7 & 15), "in"((r) >> 3 & 15), "in"((r) & 7)
__forceinline long long _ReadStatusReg(int __r)
{
    long long __v;
    __asm__ volatile("mrs %0, s%c1_%c2_c%c3_c%c4_%c5" : "=r"(__v) : __bun_cc_parts_of_register(__r));
    return __v;
}
__forceinline void _WriteStatusReg(int __r, long long __v) { __asm__ volatile("msr s%c1_%c2_c%c3_c%c4_%c5, %0" ::"r"(__v), __bun_cc_parts_of_register(__r)); }
__forceinline unsigned _CountTrailingZeros(unsigned long __v) { return __v ? __builtin_ctz(__v) : 32; }
__forceinline unsigned _CountTrailingZeros64(unsigned long long __v) { return __v ? __builtin_ctzll(__v) : 64; }
__forceinline unsigned _CountOneBits(unsigned long __v) { return __builtin_popcount(__v); }
__forceinline unsigned _CountOneBits64(unsigned long long __v) { return __builtin_popcountll(__v); }
#endif
