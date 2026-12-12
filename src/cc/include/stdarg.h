#ifndef __GNUC_VA_LIST
#define __GNUC_VA_LIST
typedef __builtin_va_list __gnuc_va_list;
#endif
#ifdef __need___va_list
#undef __need___va_list
#elif !defined _STDARG_H && !defined __STDARG_H
#define _STDARG_H
#define __STDARG_H
#define _ANSI_STDARG_H_
#if !defined _VA_LIST && !defined _VA_LIST_ && !defined _VA_LIST_DEFINED && !defined __va_list__
#define _VA_LIST
#define _VA_LIST_
#define _VA_LIST_DEFINED
#define __va_list__
typedef __builtin_va_list va_list;
#endif
#define va_start(ap, ...) __builtin_va_start(ap, 0)
#define va_arg(ap, type) __builtin_va_arg(ap, type)
#define va_copy(d, s) __builtin_va_copy(d, s)
#define __va_copy(d, s) __builtin_va_copy(d, s)
#define va_end(ap) __builtin_va_end(ap)
#define __STDC_VERSION_STDARG_H__ 202311L
#endif
