#if defined _WIN32 && __has_include_next(<stddef.h>)
#include_next <stddef.h>
typedef double max_align_t;
#elif !defined _STDDEF_H
#define _STDDEF_H
typedef __SIZE_TYPE__ size_t;
typedef __PTRDIFF_TYPE__ ptrdiff_t;
typedef __WCHAR_TYPE__ wchar_t;
typedef struct {
    long long __ll;
    long double __ld;
} max_align_t;
#ifndef _WINT_T
#define _WINT_T
typedef __WINT_TYPE__ wint_t;
#endif
#undef NULL
#define NULL ((void*)0)
#define offsetof(type, field) __builtin_offsetof(type, field)
#endif
#if __STDC_VERSION__ > 201710L && !defined __STDC_VERSION_STDDEF_H__
#define __STDC_VERSION_STDDEF_H__ 202311L
typedef __typeof__(nullptr) nullptr_t;
#define unreachable() __builtin_unreachable()
#endif
