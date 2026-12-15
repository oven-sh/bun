/*
 * Copyright (c) 2019-2022 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. 
 */

#include "pas_config.h"

#if LIBPAS_ENABLED

#include "bmalloc_heap.h"

#if PAS_ENABLE_BMALLOC

#include "bmalloc_heap_inlines.h"
#include "pas_prefault_supply.h"

PAS_BEGIN_EXTERN_C;

PAS_NEVER_INLINE PAS_PRESERVE_MOST void* bmalloc_try_allocate_casual(size_t size)
{
    return (void*)bmalloc_try_allocate_impl_casual_case(size, 1).begin;
}

PAS_NEVER_INLINE PAS_PRESERVE_MOST void* bmalloc_allocate_casual(size_t size)
{
    return (void*)bmalloc_allocate_impl_casual_case(size, 1).begin;
}

PAS_NEVER_INLINE PAS_PRESERVE_MOST void* bmalloc_try_allocate_auxiliary_with_alignment_casual(
    pas_primitive_heap_ref* heap_ref, size_t size, size_t alignment)
{
    return (void*)bmalloc_try_allocate_auxiliary_impl_casual_case(heap_ref, size, alignment).begin;
}

PAS_NEVER_INLINE PAS_PRESERVE_MOST void* bmalloc_allocate_auxiliary_with_alignment_casual(
    pas_primitive_heap_ref* heap_ref, size_t size, size_t alignment)
{
    return (void*)bmalloc_allocate_auxiliary_impl_casual_case(heap_ref, size, alignment).begin;
}

PAS_NEVER_INLINE PAS_PRESERVE_MOST bool bmalloc_try_deallocate_casual(void* ptr)
{
    return pas_try_deallocate_casual_case(ptr, BMALLOC_HEAP_CONFIG, pas_try_deallocate_mode);
}

PAS_NEVER_INLINE PAS_PRESERVE_MOST void bmalloc_deallocate_casual(void* ptr)
{
    pas_deallocate_casual_case(ptr, BMALLOC_HEAP_CONFIG);
}

void* bmalloc_try_allocate_auxiliary(pas_primitive_heap_ref* heap_ref,
                                     size_t size)
{
    return bmalloc_try_allocate_auxiliary_inline(heap_ref, size);
}

void* bmalloc_allocate_auxiliary(pas_primitive_heap_ref* heap_ref,
                                 size_t size)
{
    return bmalloc_allocate_auxiliary_inline(heap_ref, size);
}

void* bmalloc_try_allocate_auxiliary_with_background_prefault(pas_primitive_heap_ref* heap_ref,
                                                              size_t size)
{
    void* result;

    result = bmalloc_try_allocate_auxiliary_inline(heap_ref, size);
    pas_prefault_supply_request_fault_in(result, size);
    return result;
}

#if !(defined(PAS_BMALLOC_HIDDEN) && PAS_BMALLOC_HIDDEN)

void* bmalloc_try_allocate(size_t size)
{
    return bmalloc_try_allocate_inline(size);
}

void* bmalloc_try_allocate_with_alignment(size_t size, size_t alignment)
{
    return bmalloc_try_allocate_with_alignment_inline(size, alignment);
}

void* bmalloc_try_allocate_zeroed(size_t size)
{
    return bmalloc_try_allocate_zeroed_inline(size);
}

void* bmalloc_try_allocate_zeroed_with_alignment(size_t size, size_t alignment)
{
    return bmalloc_try_allocate_zeroed_with_alignment_inline(size, alignment);
}

void* bmalloc_allocate(size_t size)
{
    return bmalloc_allocate_inline(size);
}

void* bmalloc_allocate_with_alignment(size_t size, size_t alignment)
{
    return bmalloc_allocate_with_alignment_inline(size, alignment);
}

void* bmalloc_allocate_zeroed(size_t size)
{
    return bmalloc_allocate_zeroed_inline(size);
}

void* bmalloc_allocate_zeroed_with_alignment(size_t size, size_t alignment)
{
    return bmalloc_allocate_zeroed_with_alignment_inline(size, alignment);
}

void* bmalloc_try_reallocate(void* old_ptr, size_t new_size,
                             pas_reallocate_free_mode free_mode)
{
    return bmalloc_try_reallocate_inline(old_ptr, new_size, free_mode);
}

void* bmalloc_reallocate(void* old_ptr, size_t new_size,
                         pas_reallocate_free_mode free_mode)
{
    return bmalloc_reallocate_inline(old_ptr, new_size, free_mode);
}

void* bmalloc_try_allocate_auxiliary_zeroed(pas_primitive_heap_ref* heap_ref,
                                            size_t size)
{
    return bmalloc_try_allocate_auxiliary_zeroed_inline(heap_ref, size);
}

void* bmalloc_allocate_auxiliary_zeroed(pas_primitive_heap_ref* heap_ref,
                                        size_t size)
{
    return bmalloc_allocate_auxiliary_zeroed_inline(heap_ref, size);
}

void* bmalloc_try_allocate_auxiliary_with_alignment(pas_primitive_heap_ref* heap_ref,
                                                    size_t size,
                                                    size_t alignment)
{
    return bmalloc_try_allocate_auxiliary_with_alignment_inline(heap_ref, size, alignment);
}

void* bmalloc_allocate_auxiliary_with_alignment(pas_primitive_heap_ref* heap_ref,
                                                size_t size,
                                                size_t alignment)
{
    return bmalloc_allocate_auxiliary_with_alignment_inline(heap_ref, size, alignment);
}

void* bmalloc_try_allocate_auxiliary_zeroed_with_alignment(pas_primitive_heap_ref* heap_ref,
                                                           size_t size,
                                                           size_t alignment)
{
    return bmalloc_try_allocate_auxiliary_zeroed_with_alignment_inline(heap_ref, size, alignment);
}

void* bmalloc_allocate_auxiliary_zeroed_with_alignment(pas_primitive_heap_ref* heap_ref,
                                                       size_t size,
                                                       size_t alignment)
{
    return bmalloc_allocate_auxiliary_zeroed_with_alignment_inline(heap_ref, size, alignment);
}

void* bmalloc_try_reallocate_auxiliary(void* old_ptr,
                                       pas_primitive_heap_ref* heap_ref,
                                       size_t new_size,
                                       pas_reallocate_free_mode free_mode)
{
    return bmalloc_try_reallocate_auxiliary_inline(old_ptr, heap_ref, new_size, free_mode);
}

void* bmalloc_reallocate_auxiliary(void* old_ptr,
                                   pas_primitive_heap_ref* heap_ref,
                                   size_t new_size,
                                   pas_reallocate_free_mode free_mode)
{
    return bmalloc_reallocate_auxiliary_inline(old_ptr, heap_ref, new_size, free_mode);
}

void bmalloc_deallocate(void* ptr)
{
    bmalloc_deallocate_inline(ptr);
}

#endif /* !PAS_BMALLOC_HIDDEN */

PAS_END_EXTERN_C;

#endif /* PAS_ENABLE_BMALLOC */

#endif /* LIBPAS_ENABLED */
