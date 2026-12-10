#pragma once
#pragma intrinsic
#ifndef __aarch64__
#error "this header is for ARM64"
#endif
#define __ARM_ACLE_H
#include <stdint.h>

static __inline__ uint32_t __ror(uint32_t __x, uint32_t __by) { return __x >> (__by & 31) | __x << (-__by & 31); }
static __inline__ uint64_t __rorll(uint64_t __x, uint32_t __by) { return __x >> (__by & 63) | __x << (-__by & 63); }
static __inline__ int16_t __revsh(int16_t __x) { return __builtin_bswap16(__x); }
static __inline__ uint32_t __swp(uint32_t __x, volatile uint32_t* __p) { return __atomic_exchange_n(__p, __x, __ATOMIC_RELAXED); }
#if __SIZEOF_LONG__ == 8
#define __bun_cc_for_long(name) name##ll
#else
#define __bun_cc_for_long(name) name
#endif
static __inline__ unsigned long __rorl(unsigned long __x, uint32_t __by) { return __bun_cc_for_long(__ror)(__x, __by); }
static __inline__ unsigned __clzl(unsigned long __x) { return __bun_cc_for_long(__clz)(__x); }
static __inline__ unsigned __clsl(unsigned long __x) { return __bun_cc_for_long(__cls)(__x); }
static __inline__ unsigned long __revl(unsigned long __x) { return __bun_cc_for_long(__rev)(__x); }
static __inline__ unsigned long __rev16l(unsigned long __x) { return __bun_cc_for_long(__rev16)(__x); }
static __inline__ unsigned long __rbitl(unsigned long __x) { return __bun_cc_for_long(__rbit)(__x); }

#define __pldx(writes, level, streams, p) __builtin_arm_prefetch(p, writes, level, streams, 1)
#define __plix(level, streams, p) __builtin_arm_prefetch(p, 0, level, streams, 0)
#define __arm_rsr(name) __builtin_arm_rsr(name)
#define __arm_rsr64(name) __builtin_arm_rsr64(name)
#define __arm_rsrp(name) __builtin_arm_rsrp(name)
#define __arm_wsr(name, v) __builtin_arm_wsr(name, v)
#define __arm_wsr64(name, v) __builtin_arm_wsr64(name, v)
#define __arm_wsrp(name, v) __builtin_arm_wsrp(name, v)
