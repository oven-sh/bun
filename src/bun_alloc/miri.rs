//! Stands in for `bun_malloc` under Miri, which is slow to interpret it and cannot tell its blocks apart.
//! Needs Tree Borrows. It is not the global allocator, and a block left in the main heap counts as a leak.

use core::alloc::Layout;
use core::cell::UnsafeCell;
use core::ffi::c_void;
use core::ptr;
use core::sync::atomic::Ordering::Relaxed;
use core::sync::atomic::{AtomicPtr, AtomicUsize};

#[cfg(unix)]
pub use bun_malloc::is_thread_holding_lock;
#[cfg(bun_locked_environment)]
pub use bun_malloc::mi_is_read_from_environment;
pub use bun_malloc::{
    MI_MAX_ALIGN_SIZE, Opt, mi_collect, mi_domain_room, mi_on_thread_idle, mi_on_thread_idle_end,
    mi_on_thread_idle_start, mi_process_info, mi_stats,
};

/// Miri's memory is never refused for a while.
pub mod patient {
    pub use super::{
        mi_heap_malloc_auto_align, mi_heap_realloc_aligned, mi_heap_zalloc_aligned,
        mi_malloc_auto_align, mi_realloc_aligned, mi_zalloc_aligned, mi_zalloc_auto_align,
    };
}

/// A heap's record of a block. Null and 0 once the block is freed.
struct Slot {
    block: AtomicPtr<c_void>,
    size: AtomicUsize,
}

/// In front of every block and in its allocation, so Miri misses an access just before a block.
struct Header {
    layout: Layout,
    offset: usize,
    /// Null in the main heap.
    slot: *mut Slot,
}

/// Has no lock, which would hide its callers' data races.
pub struct Heap(UnsafeCell<Vec<*mut Slot>>);

// SAFETY: one thread at a time allocates in an arena, and the main heap's list stays empty.
unsafe impl Sync for Heap {}

pub fn mi_heap_main() -> &'static Heap {
    static MAIN: Heap = Heap(UnsafeCell::new(Vec::new()));
    &MAIN
}

pub fn mi_heap_new() -> Option<&'static Heap> {
    Some(Box::leak(Box::new(Heap(UnsafeCell::default()))))
}

pub unsafe fn mi_heap_destroy(heap: *const Heap) {
    // SAFETY: `mi_heap_new` made the heap, and the caller is done with it and its blocks.
    unsafe {
        for slot in Box::from_raw(heap.cast_mut()).0.into_inner() {
            mi_free((*slot).block.load(Relaxed));
            drop(Box::from_raw(slot));
        }
    }
}

/// 0 for the main heap.
pub fn mi_heap_allocated_bytes(heap: &Heap) -> usize {
    // SAFETY: a slot lives as long as its heap. For the list, see `Sync`.
    unsafe {
        (*heap.0.get())
            .iter()
            .map(|&slot| (*slot).size.load(Relaxed))
            .sum()
    }
}

pub fn mi_heap_malloc_auto_align(heap: &Heap, size: usize, align: usize) -> *mut c_void {
    let align = align.max(MI_MAX_ALIGN_SIZE);
    let offset = size_of::<Header>().next_multiple_of(align);
    // Miri stops instead of refusing what it has no memory for.
    let layout = Layout::from_size_align(offset.saturating_add(size), align).ok();
    let Some(layout) = layout.filter(|it| it.size() <= 1 << 32) else {
        return ptr::null_mut();
    };
    // SAFETY: the layout has room for the header and the block. For the list, see `Sync`.
    unsafe {
        let base = std::alloc::alloc(layout);
        if base.is_null() {
            return ptr::null_mut();
        }
        let (block, mut slot) = (base.add(offset).cast::<c_void>(), ptr::null_mut());
        if !ptr::eq(heap, mi_heap_main()) {
            slot = Box::into_raw(Box::new(Slot {
                block: block.into(),
                size: size.into(),
            }));
            (*heap.0.get()).push(slot);
        }
        block.cast::<Header>().sub(1).write(Header {
            layout,
            offset,
            slot,
        });
        block
    }
}

pub fn mi_heap_zalloc_aligned(heap: &Heap, size: usize, align: usize) -> *mut c_void {
    let block = mi_heap_malloc_auto_align(heap, size, align);
    if !block.is_null() {
        // SAFETY: it has that size.
        unsafe { block.write_bytes(0, size) };
    }
    block
}

pub unsafe fn mi_heap_realloc_aligned(
    heap: &Heap,
    p: *mut c_void,
    size: usize,
    align: usize,
) -> *mut c_void {
    let block = mi_heap_malloc_auto_align(heap, size, align);
    if !p.is_null() && !block.is_null() {
        // SAFETY: both blocks are live, and the caller gives up the old one.
        unsafe {
            ptr::copy_nonoverlapping(p, block, mi_usable_size(p).min(size));
            mi_free(p);
        }
    }
    block
}

unsafe fn header_of(p: *const c_void) -> Option<Header> {
    // SAFETY: the block is live.
    (!p.is_null()).then(|| unsafe { p.cast::<Header>().sub(1).read() })
}

pub unsafe fn mi_free(p: *mut c_void) {
    // SAFETY: the block is null, or live and not used again.
    unsafe {
        if let Some(header) = header_of(p) {
            if let Some(slot) = header.slot.as_ref() {
                slot.block.store(ptr::null_mut(), Relaxed);
                slot.size.store(0, Relaxed);
            }
            std::alloc::dealloc(p.byte_sub(header.offset).cast(), header.layout);
        }
    }
}

pub unsafe fn mi_usable_size(p: *const c_void) -> usize {
    // SAFETY: the block is null or live.
    unsafe { header_of(p) }.map_or(0, |it| it.layout.size() - it.offset)
}

pub unsafe fn mi_free_size_aligned(p: *mut c_void, size: usize, align: usize) {
    // SAFETY: caller contract.
    unsafe {
        assert!(p.is_null() || (size <= mi_usable_size(p) && p.addr().is_multiple_of(align)));
        mi_free(p);
    }
}

pub fn mi_malloc(size: usize) -> *mut c_void {
    mi_malloc_auto_align(size, 1)
}

pub fn mi_malloc_auto_align(size: usize, align: usize) -> *mut c_void {
    mi_heap_malloc_auto_align(mi_heap_main(), size, align)
}

pub fn mi_zalloc_aligned(size: usize, align: usize) -> *mut c_void {
    mi_heap_zalloc_aligned(mi_heap_main(), size, align)
}
pub use mi_zalloc_aligned as mi_zalloc_auto_align;

pub unsafe fn mi_realloc(p: *mut c_void, size: usize) -> *mut c_void {
    // SAFETY: caller contract.
    unsafe { mi_realloc_aligned(p, size, 1) }
}

pub unsafe fn mi_realloc_aligned(p: *mut c_void, size: usize, align: usize) -> *mut c_void {
    // SAFETY: caller contract.
    unsafe { mi_heap_realloc_aligned(mi_heap_main(), p, size, align) }
}

pub unsafe fn mi_expand(_p: *mut c_void, _size: usize) -> *mut c_void {
    ptr::null_mut()
}

pub fn mi_is_in_heap_region(_p: *const c_void) -> bool {
    true
}
