#pragma once
#if __STDC_HOSTED__
#include <stdlib.h>
#ifdef _MSC_VER
#include <malloc.h>
#else
int posix_memalign(void**, size_t, size_t);
static __inline__ void* _mm_malloc(size_t __size, size_t __align)
{
    void* __p;
    if (__align && __align < sizeof __p && !(__align & (__align - 1)))
        __align = sizeof __p;
    return posix_memalign(&__p, __align, __size) ? 0 : __p;
}
static __inline__ void _mm_free(void* __p) { free(__p); }
#endif
#endif
