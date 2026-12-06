//! What C code has for each thread.
use crate::os::{Undisturbed, copies, keep_copies};
use core::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::alloc::{GlobalAlloc, Layout, System, handle_alloc_error};

const MOST_VARIABLES: usize = 1 << 16;
#[repr(align(16))]
pub(crate) struct Copies([*mut u8; MOST_VARIABLES]);

static NEXT_VARIABLE: AtomicUsize = AtomicUsize::new(1);

/// Of a copy that is aligned as the initial value is. The layout is kept right ahead of the copy, in room as large as the alignment.
fn layout_for(initial: *const u8, size: usize) -> Layout {
    let alignment = 1 << initial.addr().trailing_zeros().clamp(4, 12);
    Layout::from_size_align(alignment + size, alignment).expect("sizes have 32 bits")
}

/// # Safety
/// Null, or what `keep_copies` has been given, and nothing uses it any more.
pub(crate) unsafe fn free(copies: *mut Copies) {
    if copies.is_null() {
        return;
    }
    // SAFETY: `first_access` has made the table and what it points to.
    unsafe {
        for index in 1..NEXT_VARIABLE.load(SeqCst).min(MOST_VARIABLES) {
            let copy = (*copies).0[index];
            if !copy.is_null() {
                let kept = copy.sub(size_of::<Layout>());
                let layout = kept.cast::<Layout>().read_unaligned();
                System.dealloc(copy.sub(layout.align()), layout);
            }
        }
        System.dealloc(copies.cast(), Layout::new::<Copies>());
    }
}

#[repr(C)]
pub(crate) struct Variable {
    /// Zero until the first access.
    number: AtomicUsize,
    size: usize,
}

#[cold]
unsafe fn first_access(initial: *const u8, variable: &Variable) -> *mut u8 {
    let &Variable { ref number, size } = variable;
    let _undisturbed = Undisturbed::begin();
    if number.load(SeqCst) == 0 {
        let _ = number.compare_exchange(0, NEXT_VARIABLE.fetch_add(1, SeqCst), SeqCst, SeqCst);
    }
    let index = number.load(SeqCst);
    assert!(index < MOST_VARIABLES, "too many thread-local variables");
    // SAFETY: the table has room for `index`, and `initial` has `size` bytes.
    unsafe {
        if copies().is_null() {
            let table = System.alloc_zeroed(Layout::new::<Copies>());
            if table.is_null() {
                handle_alloc_error(Layout::new::<Copies>());
            }
            keep_copies(table.cast());
        }
        let place = &mut (*copies()).0[index];
        if (*place).is_null() {
            let layout = layout_for(initial, size);
            let start = System.alloc(layout);
            if start.is_null() {
                handle_alloc_error(layout);
            }
            *place = start.add(layout.align());
            let kept = (*place).sub(size_of::<Layout>());
            kept.cast::<Layout>().write_unaligned(layout);
            core::ptr::copy_nonoverlapping(initial, *place, size);
        }
        *place
    }
}

/// The copy that this thread has of a variable.
pub(crate) unsafe extern "C" fn thread_local(initial: *const u8, variable: &Variable) -> *mut u8 {
    let copies = copies();
    // SAFETY: made by `first_access`. Nothing has the number zero.
    unsafe {
        if !copies.is_null() {
            let copy = (*copies).0[variable.number.load(SeqCst)];
            if !copy.is_null() {
                return copy;
            }
        }
        first_access(initial, variable)
    }
}
