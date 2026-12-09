#pragma once
#include <stddef.h>
#define IMPORT(name) __attribute__((import_module("host"), import_name(#name)))
#define EXPORT(name) __attribute__((export_name(#name)))
#define assert(x) ((void)0)
#define INFINITY __builtin_inff()
#define isnan __builtin_isnan
#define memcpy __builtin_memcpy
#define memmove __builtin_memmove
#define memset __builtin_memset
#define fabs __builtin_fabs
typedef long long time_t;
typedef struct FILE FILE;
struct tm { int tm_sec, tm_min, tm_hour, tm_mday, tm_mon, tm_year, tm_wday, tm_yday, tm_isdst; };
struct tm *localtime(const time_t *);
IMPORT(rename) int rename(const char *, const char *);
int memcmp(const void *, const void *, size_t);
void *memchr(const void *, int, size_t);
size_t strlen(const char *), strspn(const char *, const char *), strcspn(const char *, const char *);
int strcmp(const char *, const char *), strncmp(const char *, const char *, size_t), atoi(const char *);
char *strchr(const char *, int), *strrchr(const char *, int);
void qsort(void *, size_t, size_t, int (*)(const void *, const void *));
void *malloc(size_t), *realloc(void *, size_t), free(void *);
size_t malloc_usable_size(void *);
double ceil(double), floor(double), trunc(double), sqrt(double);
#define MATH(one, two) one(sin) one(cos) one(tan) one(asin) one(acos) one(atan) one(sinh) one(cosh) one(tanh) one(asinh) one(acosh) one(atanh) \
  one(exp) one(log) one(log2) one(log10) two(atan2) two(pow) two(fmod)
#define DECLARE_ONE(f) double f(double);
#define DECLARE_TWO(f) double f(double, double);
MATH(DECLARE_ONE, DECLARE_TWO)
