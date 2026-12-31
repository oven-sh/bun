/*
 * Copyright (c) 2018-2025 Apple Inc. All rights reserved.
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

#ifndef PAS_CONFIG_H
#define PAS_CONFIG_H

#include "pas_config_prefix.h"
#include "pas_platform.h"

#include "stdbool.h"

#if defined(PAS_BMALLOC) && PAS_BMALLOC
#if defined(__has_include)
#if __has_include(<WebKitAdditions/pas_mte_additions.h>)
// FIXME: Properly support using WKA in modules.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wnon-modular-include-in-module"
#pragma clang diagnostic pop
#endif // __has_include(<WebKitAdditions/pas_mte_additions.h>) && !PAS_ENABLE_TESTING
#endif // defined(__has_include)
#endif // defined(PAS_BMALLOC) && PAS_BMALLOC

#define PAS_LOG_NONE (0)
#define PAS_LOG_HEAP_INFRASTRUCTURE (1 << 0)
#define PAS_LOG_BOOTSTRAP_HEAPS (1 << 1)
#define PAS_LOG_IMMORTAL_HEAPS (1 << 2)
#define PAS_LOG_SEGREGATED_HEAPS (1 << 3)
#define PAS_LOG_BITFIT_HEAPS (1 << 4)
#define PAS_LOG_LARGE_HEAPS (1 << 5)
#define PAS_LOG_JIT_HEAPS (1 << 6)
#define PAS_LOG_OTHER (1 << 7)  /* Heap-type agnostic */

#define PAS_LOG_LEVEL (PAS_LOG_NONE)
#define PAS_SHOULD_LOG(level) (PAS_LOG_LEVEL & level)

#if PAS_CPU(ADDRESS64)
#define LIBPAS_ENABLED 1
#else
#define LIBPAS_ENABLED 0
#endif

#if defined(PAS_BMALLOC)
#include "BPlatform.h"
#if !BENABLE(LIBPAS)
#undef LIBPAS_ENABLED
#define LIBPAS_ENABLED 0
#endif

#if BENABLE(LIBPAS) && !PAS_CPU(ADDRESS64)
#error "libpas requires a 64-bit address space"
#endif
#endif

#if ((PAS_OS(DARWIN) && __PAS_ARM64 && !__PAS_ARM64E) || PAS_PLATFORM(PLAYSTATION)) && defined(NDEBUG)
#define PAS_ENABLE_ASSERT 0
#else
#define PAS_ENABLE_ASSERT 1
#endif
#define PAS_ENABLE_TESTING __PAS_ENABLE_TESTING

#ifndef PAS_ENABLE_STATS
#define PAS_ENABLE_STATS 0
#endif

#define PAS_ARM64 __PAS_ARM64

#define PAS_ARM __PAS_ARM

#ifndef PAS_ENABLE_MTE
#if PAS_USE_APPLE_INTERNAL_SDK && __PAS_ARM64E && !PAS_ASAN_ENABLED && !PAS_TSAN_ENABLED
#define PAS_ENABLE_MTE 1
#else
#define PAS_ENABLE_MTE 0
#endif
#endif /* PAS_ENABLE_MTE */

#if !LIBPAS_ENABLED
#undef PAS_ENABLE_MTE
#define PAS_ENABLE_MTE 0
#endif

/* PAS_USE_SYMMETRIC_PAGE_ALLOCATION controls whether pas_page_malloc_commit /
 * pas_page_malloc_decommit use a strictly symmetric primitive pair. When set, the
 * strict "decommit" API is expected to be paired with a matching "commit" before
 * re-access - violating that invariant will fault. When unset, both sides use the
 * asymmetric model, thus commit side does not need explicit calls.
 *
 * This is used only on Windows as asymmetric manner is better: this is driven by
 * the actual demand access while symmetric manner is pre-committing region.
 * However Windows has commit-charge limit while Linux / Darwin etc. do not and it is
 * accounting memory region even if it is not having backing physical pages.
 *
 * The "without_mprotect" variants of the page malloc API take an explicit
 * is_symmetric argument — they serve both symmetric callers (pas_thread_local_cache,
 * which pairs commit/decommit via ensure_committed + a pages_committed bitvector)
 * and asymmetric callers (pas_expendable_memory, which reads decommitted memory
 * without a matching commit and detects the decommit via a version + zero-check
 * scheme). The _without_mprotect name refers only to skipping PAS_MPROTECT_DECOMMITTED
 * test-mode poisoning; symmetry is orthogonal and chosen per call site.
 */
#ifndef PAS_USE_SYMMETRIC_PAGE_ALLOCATION
#if PAS_OS(WINDOWS)
#define PAS_USE_SYMMETRIC_PAGE_ALLOCATION 1
#else
#define PAS_USE_SYMMETRIC_PAGE_ALLOCATION 0
#endif
#endif /* PAS_USE_SYMMETRIC_PAGE_ALLOCATION */

#define PAS_RISCV __PAS_RISCV

#define PAS_ADDRESS_BITS                 48

#if PAS_ARM || PAS_PLATFORM(PLAYSTATION)
#define PAS_MAX_GRANULES                 256
#else
#define PAS_MAX_GRANULES                 1024
#endif

#define PAS_INTERNAL_MIN_ALIGN_SHIFT     3
#define PAS_INTERNAL_MIN_ALIGN           ((size_t)1 << PAS_INTERNAL_MIN_ALIGN_SHIFT)

#if defined(PAS_BMALLOC)
#define PAS_ENABLE_THINGY                0
#define PAS_ENABLE_ISO                   0
#define PAS_ENABLE_ISO_TEST              0
#define PAS_ENABLE_MINALIGN32            0
#define PAS_ENABLE_PAGESIZE64K           0
#define PAS_ENABLE_BMALLOC               1
#define PAS_ENABLE_HOTBIT                0
#define PAS_ENABLE_JIT                   1
#define PAS_ENABLE_MARKED_BLOCK          1
#elif defined(PAS_LIBMALLOC)
#define PAS_ENABLE_THINGY                0
#define PAS_ENABLE_ISO                   1
#define PAS_ENABLE_ISO_TEST              0
#define PAS_ENABLE_MINALIGN32            0
#define PAS_ENABLE_PAGESIZE64K           0
#define PAS_ENABLE_BMALLOC               0
#define PAS_ENABLE_HOTBIT                0
#define PAS_ENABLE_JIT                   0
#define PAS_ENABLE_MARKED_BLOCK          0
#else /* PAS_LIBMALLOC -> so !defined(PAS_BMALLOC) && !defined(PAS_LIBMALLOC) */
#define PAS_ENABLE_THINGY                1
#define PAS_ENABLE_ISO                   1
#define PAS_ENABLE_ISO_TEST              1
#define PAS_ENABLE_MINALIGN32            1
#define PAS_ENABLE_PAGESIZE64K           1
#define PAS_ENABLE_BMALLOC               1
#define PAS_ENABLE_HOTBIT                1
#define PAS_ENABLE_JIT                   1
#define PAS_ENABLE_MARKED_BLOCK          1
#endif /* PAS_LIBMALLOC -> so end of !defined(PAS_BMALLOC) && !defined(PAS_LIBMALLOC) */

#define PAS_COMPACT_PTR_SIZE             3llu
#define PAS_COMPACT_PTR_BITS             (PAS_COMPACT_PTR_SIZE << 3)
#define PAS_COMPACT_PTR_MASK             ((uintptr_t)(((uint64_t)1 \
                                                       << (PAS_COMPACT_PTR_BITS & 63)) - 1))

/* Things pointed at by PAS_DEFINE_OVERALIGNED_COMPACT_PTR must have this alignment. Scaling those
   pointers by this much lets them reach the whole compact heap reservation. */
#define PAS_OVERALIGNED_COMPACT_PTR_ALIGN_SHIFT 4
#define PAS_OVERALIGNED_COMPACT_PTR_ALIGN       ((size_t)1 << PAS_OVERALIGNED_COMPACT_PTR_ALIGN_SHIFT)

/* The size of the compact heap reservation. It is allocated from two fronts (see
   pas_compact_heap_reservation.h); the bottom front can only ever use as much of it as
   PAS_DEFINE_COMPACT_PTR can reach, while the top front can use all of it. */
#if PAS_PLATFORM(MAC)
#define PAS_COMPACT_HEAP_RESERVATION_SIZE \
    ((size_t)1 << PAS_COMPACT_PTR_BITS << PAS_OVERALIGNED_COMPACT_PTR_ALIGN_SHIFT)
#else
#define PAS_COMPACT_HEAP_RESERVATION_SIZE \
    ((size_t)1 << PAS_COMPACT_PTR_BITS << PAS_INTERNAL_MIN_ALIGN_SHIFT)
#endif

#define PAS_ALLOCATOR_INDEX_BYTES        4

// FIXME: Workaround for rdar://119319825
#if !defined(__swift__)
#define PAS_ENABLE_MALLOC_STACK_LOGGER 1
#else
#define PAS_ENABLE_MALLOC_STACK_LOGGER 0
#endif

#endif /* PAS_CONFIG_H */
