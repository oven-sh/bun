//! Functions of `capi` for a caller that ends the process if it gets null. Windows may refuse memory for a while, as
//! when it grows the page file: there these wait for it. They must not be called with a lock held that a thread needs to
//! free memory.

#[cfg(not(windows))]
pub use crate::capi::{
    mi_heap_malloc_auto_align, mi_heap_realloc_aligned, mi_heap_zalloc_aligned,
    mi_malloc_auto_align, mi_realloc, mi_realloc_aligned, mi_zalloc_aligned, mi_zalloc_auto_align,
};
#[cfg(windows)]
pub use waiting::*;

// `inline(never)`: what waits would be copied to every place that allocates.
#[cfg(windows)]
mod waiting {
    use core::ffi::c_void;
    use core::ptr::{self, NonNull};

    use crate::block::{Target, allocate_if_quick};
    use crate::capi::{Heap, allocate_aligned, must_use_aligned_alloc, reallocate_aligned};
    use crate::os;

    fn wait_for(size: usize, mut allocate: impl FnMut() -> *mut c_void) -> *mut c_void {
        os::outlast_refusal(size, || NonNull::new(allocate()))
            .map_or(ptr::null_mut(), NonNull::as_ptr)
    }

    #[cold]
    #[inline(never)]
    fn wait_and_allocate(size: usize, zero: bool, heap: Target, align: usize) -> *mut c_void {
        wait_for(size, || match zero {
            true => allocate_aligned::<true>(heap, size, align),
            false => allocate_aligned::<false>(heap, size, align),
        })
    }

    #[cold]
    #[inline(never)]
    unsafe fn wait_and_reallocate(
        p: *mut c_void,
        size: usize,
        heap: Target,
        align: usize,
    ) -> *mut c_void {
        // SAFETY: caller contract. An attempt that fails leaves the block as it was.
        wait_for(size, || unsafe { reallocate_aligned(heap, p, size, align) })
    }

    #[inline(always)]
    fn allocate<const ZERO: bool>(heap: Target, size: usize, align: usize) -> *mut c_void {
        #[inline(never)]
        fn slowly<const ZERO: bool>(size: usize, heap: Target, align: usize) -> *mut c_void {
            let block = allocate_aligned::<ZERO>(heap, size, align);
            match block.is_null() {
                true => wait_and_allocate(size, ZERO, heap, align),
                false => block,
            }
        }
        allocate_if_quick::<ZERO>(heap, size, align).unwrap_or_else(|| {
            core::hint::cold_path();
            slowly::<ZERO>(size, heap, align)
        })
    }

    #[inline(always)]
    unsafe fn reallocate(heap: Target, p: *mut c_void, size: usize, align: usize) -> *mut c_void {
        // SAFETY: caller contract.
        unsafe {
            let block = reallocate_aligned(heap, p, size, align);
            match block.is_null() {
                true => wait_and_reallocate(p, size, heap, align),
                false => block,
            }
        }
    }

    #[inline(never)]
    pub fn mi_malloc(size: usize) -> *mut c_void {
        allocate::<false>(None, size, 1)
    }

    #[inline(never)]
    pub fn mi_malloc_aligned(size: usize, align: usize) -> Option<NonNull<c_void>> {
        NonNull::new(allocate::<false>(None, size, align))
    }

    #[inline(never)]
    pub fn mi_zalloc(size: usize) -> *mut c_void {
        allocate::<true>(None, size, 1)
    }

    #[inline(never)]
    pub fn mi_zalloc_aligned(size: usize, align: usize) -> *mut c_void {
        allocate::<true>(None, size, align)
    }

    #[inline(never)]
    pub fn mi_heap_malloc(heap: &'static Heap, size: usize) -> *mut c_void {
        allocate::<false>(Some(heap), size, 1)
    }

    #[inline(never)]
    pub fn mi_heap_malloc_aligned(heap: &'static Heap, size: usize, align: usize) -> *mut c_void {
        allocate::<false>(Some(heap), size, align)
    }

    #[inline(never)]
    pub fn mi_heap_zalloc_aligned(heap: &'static Heap, size: usize, align: usize) -> *mut c_void {
        allocate::<true>(Some(heap), size, align)
    }

    #[inline(always)]
    pub fn mi_malloc_auto_align(size: usize, align: usize) -> *mut c_void {
        match must_use_aligned_alloc(size, align) {
            true => mi_malloc_aligned(size, align).map_or(ptr::null_mut(), NonNull::as_ptr),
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
    pub fn mi_heap_malloc_auto_align(
        heap: &'static Heap,
        size: usize,
        align: usize,
    ) -> *mut c_void {
        match must_use_aligned_alloc(size, align) {
            true => mi_heap_malloc_aligned(heap, size, align),
            false => mi_heap_malloc(heap, size),
        }
    }

    #[inline(never)]
    pub unsafe fn mi_realloc(p: *mut c_void, size: usize) -> *mut c_void {
        // SAFETY: caller contract.
        unsafe { reallocate(None, p, size, 1) }
    }

    #[inline(never)]
    pub unsafe fn mi_realloc_aligned(p: *mut c_void, size: usize, align: usize) -> *mut c_void {
        // SAFETY: caller contract.
        unsafe { reallocate(None, p, size, align) }
    }

    #[inline(never)]
    pub unsafe fn mi_heap_realloc_aligned(
        heap: &'static Heap,
        p: *mut c_void,
        size: usize,
        align: usize,
    ) -> *mut c_void {
        // SAFETY: caller contract.
        unsafe { reallocate(Some(heap), p, size, align) }
    }
}
