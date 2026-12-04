#pragma once
#define _VCRUNTIME_H
#define _UCRT
#define _VCRT_COMPILER_PREPROCESSOR 1
#define _CRTIMP __declspec(dllimport)
#define _VCRTIMP _CRTIMP
#define _MRTIMP _CRTIMP
#if __has_include(<sal.h>)
#include <sal.h>
#endif
#include <vadefs.h>
#define _CRT_BEGIN_C_HEADER _Pragma("pack(push, 8)")
#define _CRT_END_C_HEADER _Pragma("pack(pop)")
#define _HAS_EXCEPTIONS 1
#define _HAS_CXX17 0
#define _HAS_CXX20 0
#define _HAS_CXX23 0
#define _HAS_NODISCARD 0
#define _NODISCARD
#define _CRT_STRINGIZE_(x) #x
#define _CRT_STRINGIZE(x) _CRT_STRINGIZE_(x)
#define _CRT_WIDE_(s) L##s
#define _CRT_WIDE(s) _CRT_WIDE_(s)
#define _CRT_CONCATENATE_(a, b) a##b
#define _CRT_CONCATENATE(a, b) _CRT_CONCATENATE_(a, b)
#define _CRT_UNPARENTHESIZE_(...) __VA_ARGS__
#define _CRT_UNPARENTHESIZE(...) _CRT_UNPARENTHESIZE_ __VA_ARGS__
#define __CLRCALL_OR_CDECL
#define __CLR_OR_THIS_CALL
#define __CLRCALL_PURE_OR_CDECL
#define __CRTDECL
#define _VCRT_NOALIAS
#define _VCRT_RESTRICT
#define _VCRT_ALLOCATOR
#define _VCRT_JIT_INTRINSIC
#define _VCRT_ALIGN(x) __declspec(align(x))
#define _CONST_RETURN
#define _CRT_SECURITYCRITICAL_ATTRIBUTE
#define _CRT_DEPRECATE_TEXT(text)
#define _CRT_INSECURE_DEPRECATE(replacement)
#define _CRT_INSECURE_DEPRECATE_MEMORY(replacement)
#define _CRT_SATELLITE_1
#define _CRT_SATELLITE_2
#define _STATIC_ASSERT(x) _Static_assert(x, #x)
#define _SIZE_T_DEFINED
#define _PTRDIFF_T_DEFINED
#define _INTPTR_T_DEFINED
#define _WCHAR_T_DEFINED
typedef unsigned long long size_t;
typedef long long ptrdiff_t;
typedef long long intptr_t;
typedef unsigned short wchar_t;
typedef _Bool __vcrt_bool;
#ifndef NULL
#define NULL ((void*)0)
#endif
#define _UNALIGNED
#define __crt_countof(a) (sizeof(a) / sizeof((a)[0]))
#include <intrin0.h>
