#ifndef _STDARG_H
#define _STDARG_H
typedef __builtin_va_list va_list;
typedef __builtin_va_list __gnuc_va_list;
#define __GNUC_VA_LIST
#define _VA_LIST_DEFINED
#define va_start(ap, ...) __builtin_va_start(ap, __VA_ARGS__)
#define va_arg(ap, type) __builtin_va_arg(ap, type)
#define va_copy(d, s) __builtin_va_copy(d, s)
#define __va_copy(d, s) __builtin_va_copy(d, s)
#define va_end(ap) __builtin_va_end(ap)
#endif
