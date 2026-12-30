// What C and C++ call of src/malloc/capi.rs and src/global_allocator.
#pragma once

#include <stdbool.h>
#include <stddef.h>

#ifdef __cplusplus
#define BUN_MALLOC_NOEXCEPT noexcept
extern "C" {
#else
#define BUN_MALLOC_NOEXCEPT
#endif

#define BUN_MALLOC_RETURNS_NEW(...) __attribute__((malloc, alloc_size(__VA_ARGS__), warn_unused_result))

#define MI_MAX_ALIGN_SIZE 16

// WebKit has mimalloc's own header, which declares these and more.
#ifndef MIMALLOC_H
#define MIMALLOC_H

void* mi_malloc(size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1);
void* mi_zalloc(size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1);
void* mi_calloc(size_t count, size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1, 2);
void* mi_malloc_aligned(size_t size, size_t alignment) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1);
void* mi_zalloc_aligned(size_t size, size_t alignment) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1);
void* mi_aligned_alloc(size_t alignment, size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(2);
void* mi_valloc(size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1);
int mi_posix_memalign(void** result, size_t alignment, size_t size);
void* mi_realloc(void* block, size_t size) BUN_MALLOC_NOEXCEPT __attribute__((alloc_size(2), warn_unused_result));
void mi_free(void* block) BUN_MALLOC_NOEXCEPT;
char* mi_strdup(const char* string) BUN_MALLOC_NOEXCEPT __attribute__((malloc));
char* mi_strndup(const char* string, size_t limit) BUN_MALLOC_NOEXCEPT __attribute__((malloc));
bool mi_is_in_heap_region(const void* address) BUN_MALLOC_NOEXCEPT;

void* mi_new(size_t size) BUN_MALLOC_RETURNS_NEW(1);
void* mi_new_aligned(size_t size, size_t alignment) BUN_MALLOC_RETURNS_NEW(1);
void* mi_new_nothrow(size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1);
void* mi_new_aligned_nothrow(size_t size, size_t alignment) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(1);

// What bmalloc/MimallocDomains.h calls.
typedef struct mi_heap_s mi_heap_t;
void* mi_heap_malloc(mi_heap_t* heap, size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(2);
void* mi_heap_zalloc(mi_heap_t* heap, size_t size) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(2);
void* mi_heap_malloc_aligned(mi_heap_t* heap, size_t size, size_t alignment) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(2);
void* mi_heap_zalloc_aligned(mi_heap_t* heap, size_t size, size_t alignment) BUN_MALLOC_NOEXCEPT BUN_MALLOC_RETURNS_NEW(2);

void mi_collect(bool force) BUN_MALLOC_NOEXCEPT;
void mi_process_info(size_t* elapsed_msecs, size_t* user_msecs, size_t* system_msecs, size_t* current_rss, size_t* peak_rss, size_t* current_commit, size_t* peak_commit, size_t* page_faults) BUN_MALLOC_NOEXCEPT;

typedef enum { mi_option_arena_reserve = 23 } mi_option_t;
void mi_option_set_default(mi_option_t option, long value);

#endif

void mi_on_thread_idle(void) BUN_MALLOC_NOEXCEPT;
bool mi_on_thread_idle_start(void) BUN_MALLOC_NOEXCEPT;
void mi_on_thread_idle_end(void) BUN_MALLOC_NOEXCEPT;
void mi_stop_keeping_buffers(void) BUN_MALLOC_NOEXCEPT;
void mi_grant_credit(size_t bytes) BUN_MALLOC_NOEXCEPT;
void mi_set_gate(void (*const* keeper)(size_t)) BUN_MALLOC_NOEXCEPT;
void mi_set_on_failure(bool (*const* helper)(size_t, unsigned)) BUN_MALLOC_NOEXCEPT;
// Only on Linux.
size_t mi_unmap_free_groups(bool only_counts) BUN_MALLOC_NOEXCEPT;
bool mi_os_has_overcommit(void) BUN_MALLOC_NOEXCEPT;
void mi_let_exclusive_arenas_fail(bool (*const* on_low_memory)(void)) BUN_MALLOC_NOEXCEPT;

// Each returns a string for mi_free, or null.
char* mi_stats_json(void) BUN_MALLOC_NOEXCEPT;
char* mi_heap_dump_json(bool with_blocks, bool hide_addresses) BUN_MALLOC_NOEXCEPT;

#ifdef __cplusplus
}
#endif
