//! mimalloc's C interface. Whatever takes a block requires one that is live, or null.
// `inline(never)`: LTO would copy the fast paths into their callers, which adds megabytes.

use core::ffi::{c_char, c_int, c_long, c_void};
use core::fmt;
use core::ptr;

use crate::arena::{self, Traits};
use crate::block::{self, EINVAL, ENOMEM, Target};
use crate::heap::MAIN;
use crate::options::{Opt, Source};
use crate::page::Page;
use crate::report::{Misuse, Text, misuse};
use crate::thread;
use crate::{os, scavenger, stats};

pub use crate::arena::Arena;
pub use crate::heap::Heap;

/// A block of more than 8 bytes is aligned to this without asking.
pub const MI_MAX_ALIGN_SIZE: usize = 16;

/// The bodies of the hottest functions, for the crate that gives them the C library's and C++'s names too.
pub mod inlined {
    use super::*;

    #[inline(always)]
    pub fn malloc(size: usize) -> *mut c_void {
        block::allocate::<false>(None, size, 1)
    }

    /// `slowly` takes over wherever the fast path does not apply.
    #[inline(always)]
    pub fn malloc_or_else(size: usize, slowly: fn(usize) -> *mut c_void) -> *mut c_void {
        block::allocate_if_quick::<false>(None, size, 1).unwrap_or_else(|| {
            core::hint::cold_path();
            slowly(size)
        })
    }

    #[inline(always)]
    pub unsafe fn free(p: *mut c_void) {
        // SAFETY: caller contract.
        unsafe { block::free(p) }
    }

    /// Ignores a block of another allocator.
    #[inline(always)]
    pub unsafe fn free_unless_foreign(p: *mut c_void) {
        // SAFETY: caller contract.
        unsafe { block::free_unless_foreign(p) }
    }
}

#[inline(always)]
pub(crate) fn must_use_aligned_alloc(size: usize, align: usize) -> bool {
    align > MI_MAX_ALIGN_SIZE || (align > 8 && size <= 8)
}

/// Takes the shorter path of `mi_malloc` where that aligns enough.
#[inline(always)]
pub fn mi_malloc_auto_align(size: usize, align: usize) -> *mut c_void {
    match must_use_aligned_alloc(size, align) {
        true => mi_malloc_aligned(size, align),
        false => mi_malloc(size),
    }
}

#[inline(always)]
pub fn mi_zalloc_auto_align(size: usize, align: usize) -> *mut c_void {
    match must_use_aligned_alloc(size, align) {
        true => mi_zalloc_aligned(size, align),
        false => mi_zalloc(size),
    }
}

#[inline(always)]
pub fn mi_heap_malloc_auto_align(heap: &'static Heap, size: usize, align: usize) -> *mut c_void {
    match must_use_aligned_alloc(size, align) {
        true => mi_heap_malloc_aligned(heap, size, align),
        false => mi_heap_malloc(heap, size),
    }
}

#[inline(always)]
pub(crate) fn allocate_aligned<const ZERO: bool>(
    heap: Target,
    size: usize,
    align: usize,
) -> *mut c_void {
    match align.is_power_of_two() {
        true => block::allocate::<ZERO>(heap, size, align),
        false => block::fail(EINVAL),
    }
}

#[inline(always)]
pub(crate) unsafe fn reallocate_aligned(
    heap: Target,
    p: *mut c_void,
    size: usize,
    align: usize,
) -> *mut c_void {
    match align.is_power_of_two() {
        // SAFETY: caller contract.
        true => unsafe { block::reallocate(heap, p, size, align) },
        false => block::fail(EINVAL),
    }
}

#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_malloc(size: usize) -> *mut c_void {
    inlined::malloc(size)
}

#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_zalloc(size: usize) -> *mut c_void {
    block::allocate::<true>(None, size, 1)
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_calloc(count: usize, size: usize) -> *mut c_void {
    mi_zalloc(count.saturating_mul(size))
}

#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_malloc_aligned(size: usize, align: usize) -> *mut c_void {
    allocate_aligned::<false>(None, size, align)
}

#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_zalloc_aligned(size: usize, align: usize) -> *mut c_void {
    allocate_aligned::<true>(None, size, align)
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_aligned_alloc(align: usize, size: usize) -> *mut c_void {
    mi_malloc_aligned(size, align)
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_valloc(size: usize) -> *mut c_void {
    thread::init_process();
    mi_malloc_aligned(size, os::page_size())
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_posix_memalign(
    out: Option<&mut core::mem::MaybeUninit<*mut c_void>>,
    align: usize,
    size: usize,
) -> c_int {
    let Some(out) = out.filter(|_| align.is_power_of_two() && align >= size_of::<usize>()) else {
        return EINVAL;
    };
    let p = mi_malloc_aligned(size, align);
    if p.is_null() {
        return ENOMEM;
    }
    out.write(p);
    0
}

#[unsafe(no_mangle)]
#[inline(never)]
pub unsafe extern "C" fn mi_free(p: *mut c_void) {
    // SAFETY: caller contract.
    unsafe { inlined::free(p) }
}

/// Ends the process if the block is shorter than `size` or not aligned to `align`.
pub unsafe fn mi_free_size_aligned(p: *mut c_void, size: usize, align: usize) {
    // SAFETY: caller contract.
    unsafe {
        if !p.is_null() && (size > mi_usable_size(p) || !p.addr().is_multiple_of(align)) {
            misuse(Misuse::WrongSize, p.addr());
        }
        mi_free(p);
    }
}

#[unsafe(no_mangle)]
#[inline(never)]
pub unsafe extern "C" fn mi_realloc(p: *mut c_void, size: usize) -> *mut c_void {
    // SAFETY: caller contract.
    unsafe { block::reallocate(None, p, size, 1) }
}

#[inline(never)]
pub unsafe fn mi_realloc_aligned(p: *mut c_void, size: usize, align: usize) -> *mut c_void {
    // SAFETY: caller contract.
    unsafe { reallocate_aligned(None, p, size, align) }
}

/// `p` if it has room for `size` bytes without moving, or else null.
pub unsafe fn mi_expand(p: *mut c_void, size: usize) -> *mut c_void {
    // SAFETY: caller contract.
    match !p.is_null() && unsafe { block::expand(p, size) } {
        true => ptr::with_exposed_provenance_mut(p.addr()),
        false => ptr::null_mut(),
    }
}

#[unsafe(no_mangle)]
#[inline(never)]
pub unsafe extern "C" fn mi_usable_size(p: *const c_void) -> usize {
    // SAFETY: caller contract.
    unsafe { block::usable_size(p) }
}

/// The size of the block that a request for `size` bytes gets.
pub fn mi_good_size(size: usize) -> usize {
    block::good_size(size)
}

/// Never dereferences `p`.
#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_is_in_heap_region(p: *const c_void) -> bool {
    Page::containing(p.addr()).is_some()
        || arena::containing(p.addr()).is_some_and(|it| it.is_in_use(p.addr()))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn mi_strdup(text: *const c_char) -> *mut c_char {
    // SAFETY: `text` is null or a C string.
    unsafe { mi_strndup(text, isize::MAX as usize) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn mi_strndup(text: *const c_char, limit: usize) -> *mut c_char {
    unsafe extern "C" {
        fn strnlen(text: *const c_char, limit: usize) -> usize;
    }
    if text.is_null() {
        return ptr::null_mut();
    }
    // SAFETY: `text` is a C string or has `limit` bytes, and the copy has room for `length` and a zero.
    unsafe {
        let length = strnlen(text, limit);
        let copy = mi_malloc(length + 1).cast::<c_char>();
        if !copy.is_null() {
            ptr::copy_nonoverlapping(text, copy, length);
            copy.add(length).write(0);
        }
        copy
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_heap_new() -> Option<&'static Heap> {
    mi_heap_new_in_arena(None)
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_heap_new_in_arena(arena: Option<&'static Arena>) -> Option<&'static Heap> {
    Heap::new(arena).or_else(|| os::outlast_refusal(0, || Heap::new(arena)))
}

/// Only a build with domains exports these, so that what sorts its allocations links with no other.
#[cfg_attr(mordant, allow(unused_pub))] // Only that build calls them.
mod domains {
    use super::*;
    use crate::domain::{self, HeapKind};

    fn new(domain: usize, kind: HeapKind) -> Option<&'static Heap> {
        let heap = domain::ENABLED.then(|| Heap::new(None))??;
        if domain::enter(heap, domain, kind).is_none() {
            // SAFETY: nobody else has it.
            unsafe { heap.destroy() };
            return None;
        }
        Some(heap)
    }

    /// A block of the heap is never at an address where one of another domain was. `None` where there is no such domain.
    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    pub extern "C" fn mi_heap_new_in_domain(domain: usize) -> Option<&'static Heap> {
        new(domain, HeapKind::Ordinary)
    }

    /// Like `mi_heap_new_in_domain`. Nor is it where a block of another heap or another size class was. Has no blocks
    /// that are aligned to more than 64 KiB, and cannot be destroyed.
    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    pub extern "C" fn mi_heap_new_typed(domain: usize) -> Option<&'static Heap> {
        new(domain, HeapKind::Typed)
    }

    /// For a heap that lives as long as the process. Returns whether that makes it quicker to find.
    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    pub extern "C" fn mi_heap_make_permanent(heap: &'static Heap) -> bool {
        heap.make_permanent()
    }

    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    #[inline(never)]
    pub extern "C" fn mi_heap_zalloc(heap: &'static Heap, size: usize) -> *mut c_void {
        block::allocate::<true>(Some(heap), size, 1)
    }

    #[cfg_attr(bun_hardened_malloc, unsafe(export_name = "mi_heap_zalloc_aligned"))]
    pub extern "C" fn mi_heap_zalloc_aligned_for_c(
        heap: &'static Heap,
        size: usize,
        align: usize,
    ) -> *mut c_void {
        mi_heap_zalloc_aligned(heap, size, align)
    }

    /// How many bytes a live block has from the address on, which need not be its start. 0 if no such block
    /// starts in the 16 MiB before.
    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    pub extern "C" fn mi_usable_size_from(p: *const c_void) -> usize {
        block::usable_size_from(p.addr())
    }

    /// The domain of an address, whether or not a block is there. -1 if it is not the allocator's.
    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    pub extern "C" fn mi_domain_of(p: *const c_void) -> c_int {
        match domain::of(p.addr()) {
            Some(domain) => domain as c_int,
            None if Page::containing(p.addr()).is_some() => 0,
            None => -1,
        }
    }

    /// How much more may be mapped under the limits of the process, for blocks of any size or only for small ones.
    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    pub extern "C" fn mi_domain_room(for_small_blocks: bool) -> usize {
        crate::os::address_space_left((!for_small_blocks).then_some(usize::MAX))
    }

    /// The addresses that nothing but the allocator may choose.
    #[cfg_attr(bun_hardened_malloc, unsafe(no_mangle))]
    pub extern "C" fn mi_domain_windows(start: &mut *mut c_void, end: &mut *mut c_void) {
        *start = ptr::without_provenance_mut(domain::START);
        *end = ptr::without_provenance_mut(domain::END);
    }
}
pub use domains::*;

/// The heap of `mi_malloc`.
pub fn mi_heap_main() -> &'static Heap {
    &MAIN
}

/// # Safety
/// Neither the heap nor any of its blocks may be used again.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mi_heap_destroy(heap: &'static Heap) {
    // SAFETY: caller contract.
    unsafe { heap.destroy() }
}

#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_heap_malloc(heap: &'static Heap, size: usize) -> *mut c_void {
    block::allocate::<false>(Some(heap), size, 1)
}

#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_heap_malloc_aligned(
    heap: &'static Heap,
    size: usize,
    align: usize,
) -> *mut c_void {
    allocate_aligned::<false>(Some(heap), size, align)
}

#[inline(never)]
pub fn mi_heap_zalloc_aligned(heap: &'static Heap, size: usize, align: usize) -> *mut c_void {
    allocate_aligned::<true>(Some(heap), size, align)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn mi_heap_realloc(
    heap: &'static Heap,
    p: *mut c_void,
    size: usize,
) -> *mut c_void {
    // SAFETY: caller contract.
    unsafe { mi_heap_realloc_aligned(heap, p, size, 1) }
}

/// The result is in `heap`, whichever heap `p` is in.
#[inline(never)]
pub unsafe fn mi_heap_realloc_aligned(
    heap: &'static Heap,
    p: *mut c_void,
    size: usize,
    align: usize,
) -> *mut c_void {
    // SAFETY: caller contract.
    unsafe { reallocate_aligned(Some(heap), p, size, align) }
}

/// The size of all its live blocks. Looks at every page.
pub fn mi_heap_allocated_bytes(heap: &'static Heap) -> usize {
    let mut total = 0;
    heap.for_each_page(&mut |page| {
        page.for_each_area(&mut |area| total += area.used * area.block_size)
    });
    total
}

/// Releases the calling thread's empty pages. With `force`, gives the system all free slices at once.
#[unsafe(no_mangle)]
pub extern "C" fn mi_heap_collect(heap: &'static Heap, force: bool) {
    let me = os::tls::get();
    if me.is_started() {
        me.read_inbox();
        heap.find_shard(me).inspect(|shard| shard.collect(force));
        me.spares.release_all();
    }
    match force {
        true => arena::purge(true),
        false => scavenger::purge_if_nobody_else_will(),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_collect(force: bool) {
    mi_heap_collect(&MAIN, force);
}

/// JavaScriptCore only passes this on to `mi_theap_collect`.
#[unsafe(no_mangle)]
extern "C" fn mi_theap_get_default() -> &'static Heap {
    &MAIN
}

#[unsafe(no_mangle)]
extern "C" fn mi_theap_collect(heap: &'static Heap, force: bool) {
    mi_heap_collect(heap, force);
}

/// # Safety
/// The range must be private anonymous memory that stays mapped, is as the arguments say and is used by nothing else.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mi_manage_os_memory_ex(
    start: *mut c_void,
    size: usize,
    is_committed: bool,
    is_pinned: bool,
    is_zero: bool,
    _numa_node: c_int,
    is_exclusive: bool,
    out: &mut Option<&'static Arena>,
) -> bool {
    thread::init_process();
    let traits = Traits {
        is_committed,
        is_pinned,
        is_zero,
        is_exclusive,
        has_objects: false,
        sparse_in: None,
    };
    // SAFETY: caller contract.
    let adopt = || unsafe { Arena::adopt(start.expose_provenance(), size, traits) };
    *out = adopt().or_else(|| os::outlast_refusal(0, adopt));
    out.is_some()
}

/// Gives the system the free memory in the calling thread's pages.
#[unsafe(no_mangle)]
pub extern "C" fn mi_on_thread_idle() {
    scavenger::sweep_this_thread();
}

/// For a process that has gone idle. A thread's free buffers otherwise stay until it has been swept many more times.
#[unsafe(no_mangle)]
pub extern "C" fn mi_stop_keeping_buffers() {
    crate::sweep::stop_keeping_buffers();
}

/// For a thread that is about to block: the scavenger does `mi_on_thread_idle` for it, unless this returns false.
///
/// # Safety
/// After a `true`, the thread must not allocate or free until `mi_on_thread_idle_end`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn mi_on_thread_idle_start() -> bool {
    scavenger::park(os::tls::get())
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_on_thread_idle_end() {
    scavenger::unpark(os::tls::get());
}

#[unsafe(no_mangle)]
extern "C" fn mi_option_get(option: u32) -> c_long {
    thread::init_process();
    Opt::from_number(option).map_or(0, |it| it.get() as c_long)
}

#[unsafe(no_mangle)]
extern "C" fn mi_option_get_size(option: u32) -> usize {
    thread::init_process();
    Opt::from_number(option).map_or(0, Opt::amount)
}

#[unsafe(no_mangle)]
extern "C" fn mi_option_set(option: u32, value: c_long) {
    Opt::from_number(option).inspect(|it| it.set(value as isize));
}

#[unsafe(no_mangle)]
extern "C" fn mi_option_set_default(option: u32, value: c_long) {
    Opt::from_number(option).inspect(|it| it.set_from(Source::Default, value as isize));
}

/// False for a `MIMALLOC_*` variable that a build with a locked environment ignores.
#[cfg(bun_locked_environment)]
pub fn mi_is_read_from_environment(name: &[u8]) -> bool {
    crate::options::is_read_from_environment(name)
}

/// For a program that collects garbage in such arenas. From now on they do not take the last of what can be committed,
/// which the collector needs. Shortly before that, commits call `on_low_memory`, which must not allocate.
/// If it returns false, the calling thread can do without the memory and is refused at once.
#[unsafe(no_mangle)]
extern "C" fn mi_let_exclusive_arenas_fail(on_low_memory: &'static extern "C" fn() -> bool) {
    arena::ON_LOW_MEMORY.set(Some(on_low_memory));
}

#[unsafe(no_mangle)]
extern "C" fn mi_grant_credit(bytes: usize) {
    crate::gate::grant(bytes);
}

/// From now on, a thread that might commit more than has been granted first calls `keeper` with the size that it wants.
#[unsafe(no_mangle)]
extern "C" fn mi_set_gate(keeper: &'static extern "C" fn(usize)) {
    crate::gate::KEEPER.set(Some(keeper));
}

/// From now on, an allocation that fails calls `helper` with its size and the number of its earlier calls, and is tried again
/// if that returns true. It may allocate and free. This is for a process whose addresses are limited.
#[unsafe(no_mangle)]
extern "C" fn mi_set_on_failure(helper: &'static extern "C" fn(usize, u32) -> bool) {
    crate::gate::ON_FAILURE.set(Some(helper));
}

/// Gives the system the addresses that no block needs. Returns how many bytes that is, or would be with `only_counts`.
#[cfg(target_os = "linux")]
#[unsafe(no_mangle)]
extern "C" fn mi_unmap_free_groups(only_counts: bool) -> usize {
    arena::unmap_free_groups(only_counts)
}

#[unsafe(no_mangle)]
extern "C" fn mi_os_has_overcommit() -> bool {
    os::has_overcommit()
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_process_info(
    elapsed_msecs: Option<&mut usize>,
    user_msecs: Option<&mut usize>,
    system_msecs: Option<&mut usize>,
    current_rss: Option<&mut usize>,
    peak_rss: Option<&mut usize>,
    current_commit: Option<&mut usize>,
    peak_commit: Option<&mut usize>,
    page_faults: Option<&mut usize>,
) {
    thread::init_process();
    let info = stats::process_info();
    for (out, value) in [
        (elapsed_msecs, stats::elapsed_ms()),
        (user_msecs, info.user_ms),
        (system_msecs, info.system_ms),
        (current_rss, info.rss),
        (peak_rss, info.peak_rss),
        (current_commit, info.commit),
        (peak_commit, info.peak_commit),
        (page_faults, info.page_faults),
    ] {
        if let Some(out) = out {
            *out = value;
        }
    }
}

/// A C string for `mi_free`. `write` may hold locks, so it starts over if the buffer is too short.
fn format(write: &dyn Fn(&mut dyn fmt::Write) -> fmt::Result) -> *mut c_char {
    let mut capacity = 16 << 10;
    loop {
        let buffer = mi_zalloc(capacity);
        if buffer.is_null() {
            return ptr::null_mut();
        }
        // SAFETY: the block was just allocated and zeroed. Its last byte stays zero.
        let mut text =
            Text::new(unsafe { core::slice::from_raw_parts_mut(buffer.cast(), capacity - 1) });
        _ = write(&mut text);
        if text.needed < capacity {
            return buffer.cast();
        }
        capacity = text.needed + text.needed / 4;
        // SAFETY: it is not used again.
        unsafe { mi_free(buffer) };
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_stats_json() -> *mut c_char {
    format(&stats::write_json)
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_heap_dump_json(with_blocks: bool, hide_addresses: bool) -> *mut c_char {
    format(&|to| stats::write_dump(to, with_blocks, hide_addresses))
}

/// The statistics as a table.
pub fn mi_stats() -> impl fmt::Display {
    thread::init_process();
    fmt::from_fn(|to| stats::write_table(to))
}
