#if defined _WIN32 && __has_include_next(<stddef.h>)
#include_next <stddef.h>
#if __STDC_VERSION__ >= 201112L && !defined _GCC_MAX_ALIGN_T
typedef double max_align_t;
#endif
#define __bun_cc_all_of_stddef
#else
#if !defined __need_size_t && !defined __need_ptrdiff_t && !defined __need_wchar_t && !defined __need_wint_t && !defined __need_NULL && !defined _STDDEF_H && !defined _STDDEF_H_ && !defined __STDDEF_H
#define __bun_cc_all_of_stddef
#define _STDDEF_H
#define _STDDEF_H_
#define __STDDEF_H
#define _ANSI_STDDEF_H
#define __need_size_t
#define __need_ptrdiff_t
#define __need_wchar_t
#define __need_NULL
#define offsetof(type, field) __builtin_offsetof(type, field)
#if __STDC_VERSION__ >= 201112L && !defined _GCC_MAX_ALIGN_T && !defined __CLANG_MAX_ALIGN_T_DEFINED
#define _GCC_MAX_ALIGN_T
#define __CLANG_MAX_ALIGN_T_DEFINED
#ifdef __APPLE__
typedef long double max_align_t;
#else
typedef struct {
    long long __max_align_ll;
    long double __max_align_ld;
} max_align_t;
#endif
#endif
#if defined __APPLE__ && __STDC_WANT_LIB_EXT1__ >= 1 && !defined _RSIZE_T
#define _RSIZE_T
typedef __SIZE_TYPE__ rsize_t;
#endif
#endif
#if defined __need_size_t && !defined _SIZE_T && !defined _SIZE_T_ && !defined __SIZE_T && !defined _SIZE_T_DEFINED && !defined _SIZE_T_DEFINED_ && !defined _SIZE_T_DECLARED && !defined _GCC_SIZE_T && !defined __DEFINED_size_t
#define _SIZE_T
#define _SIZE_T_
#define __SIZE_T
#define _SIZE_T_DEFINED
#define _SIZE_T_DEFINED_
#define _SIZE_T_DECLARED
#define _GCC_SIZE_T
#define __DEFINED_size_t
typedef __SIZE_TYPE__ size_t;
#endif
#if defined __need_ptrdiff_t && !defined _PTRDIFF_T && !defined _PTRDIFF_T_ && !defined __PTRDIFF_T && !defined _PTRDIFF_T_DECLARED && !defined _GCC_PTRDIFF_T && !defined __DEFINED_ptrdiff_t
#define _PTRDIFF_T
#define _PTRDIFF_T_
#define __PTRDIFF_T
#define _PTRDIFF_T_DECLARED
#define _GCC_PTRDIFF_T
#define __DEFINED_ptrdiff_t
typedef __PTRDIFF_TYPE__ ptrdiff_t;
#endif
#if defined __need_wchar_t && !defined _WCHAR_T && !defined _WCHAR_T_ && !defined __WCHAR_T && !defined _WCHAR_T_DEFINED && !defined _WCHAR_T_DEFINED_ && !defined _WCHAR_T_DECLARED && !defined _GCC_WCHAR_T && !defined __DEFINED_wchar_t
#define _WCHAR_T
#define _WCHAR_T_
#define __WCHAR_T
#define _WCHAR_T_DEFINED
#define _WCHAR_T_DEFINED_
#define _WCHAR_T_DECLARED
#define _GCC_WCHAR_T
#define __DEFINED_wchar_t
typedef __WCHAR_TYPE__ wchar_t;
#endif
#if defined __need_wint_t && !defined _WINT_T
#define _WINT_T
typedef __WINT_TYPE__ wint_t;
#endif
#ifdef __need_NULL
#undef NULL
#define NULL ((void*)0)
#endif
#undef __need_size_t
#undef __need_ptrdiff_t
#undef __need_wchar_t
#undef __need_wint_t
#undef __need_NULL
#endif
#if defined __bun_cc_all_of_stddef && __STDC_VERSION__ > 201710L && !defined __STDC_VERSION_STDDEF_H__
#define __STDC_VERSION_STDDEF_H__ 202311L
typedef __typeof__(nullptr) nullptr_t;
#define unreachable() __builtin_unreachable()
#endif
