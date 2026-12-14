#pragma once
#define _CRT_PACKING 8
#define _VCRUNTIME_DISABLED_WARNINGS
#define _UINTPTR_T_DEFINED
#define _VA_LIST_DEFINED
typedef unsigned long long uintptr_t;
typedef char* va_list;
#define _ADDRESSOF(v) (&(v))
#define __crt_va_start(ap, x) __builtin_va_start(ap, x)
#define __crt_va_arg(ap, t) __builtin_va_arg(ap, t)
#define __crt_va_end(ap) __builtin_va_end(ap)
