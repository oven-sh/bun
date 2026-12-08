//! What C code has for each thread.
use crate::os::{Undisturbed, copies, keep_copies};
use core::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::alloc::{GlobalAlloc, Layout, System, handle_alloc_error};

/// So many addresses follow it, by the numbers of the variables.
#[repr(C, align(16))]
pub(crate) struct Copies {
    count: usize,
    /// The table that has become too small, at which code that a signal has interrupted may be looking.
    former: *mut Copies,
}

static NEXT_VARIABLE: AtomicUsize = AtomicUsize::new(1);

fn layout_of_table(count: usize) -> Layout {
    let bytes = size_of::<Copies>() + count * size_of::<*mut u8>();
    Layout::from_size_align(bytes, align_of::<Copies>()).expect("each variable takes more memory")
}

fn place_in(copies: *mut Copies, number: usize) -> *mut *mut u8 {
    copies
        .wrapping_add(1)
        .cast::<*mut u8>()
        .wrapping_add(number)
}

/// # Safety
/// Null, or what `keep_copies` has been given, and nothing uses it any more.
pub(crate) unsafe fn free(mut copies: *mut Copies) {
    // SAFETY: `first_access` has made the tables and what the latest points to.
    unsafe {
        for number in 0..copies.as_ref().map_or(0, |it| it.count) {
            let copy = *place_in(copies, number);
            if !copy.is_null() {
                let kept = copy.sub(size_of::<Layout>());
                let layout = kept.cast::<Layout>().read_unaligned();
                System.dealloc(copy.sub(layout.align()), layout);
            }
        }
        while let Some(&Copies { count, former }) = copies.as_ref() {
            System.dealloc(copies.cast(), layout_of_table(count));
            copies = former;
        }
    }
}

#[repr(C)]
pub(crate) struct Variable {
    /// Zero until the first access.
    number: AtomicUsize,
    /// Of an alias, which has no alignment: the distance to what it stands for.
    size: u32,
    alignment: u32,
}

impl Variable {
    /// It is kept right ahead of the copy, in room as large as the alignment.
    fn layout(&self) -> Layout {
        let alignment = (self.alignment as usize).max(size_of::<Layout>());
        Layout::from_size_align(alignment + self.size as usize, alignment)
            .expect("the compiler has checked the alignment")
    }
}

fn allocate<T>(layout: Layout) -> *mut T {
    // SAFETY: neither kind of layout is empty.
    let start = unsafe { System.alloc_zeroed(layout) };
    if start.is_null() {
        handle_alloc_error(layout);
    }
    start.cast()
}

#[cold]
unsafe fn first_access(initial: *const u8, variable: *const Variable) -> *mut u8 {
    // SAFETY: the compiler has written both.
    let (alias, variable) = unsafe {
        let distance = match (*variable).alignment {
            0 => (*variable).size as i32 as isize,
            _ => 0,
        };
        (&*variable, &*variable.byte_offset(distance))
    };
    let _undisturbed = Undisturbed::begin();
    let number = &variable.number;
    if number.load(SeqCst) == 0 {
        let _ = number.compare_exchange(0, NEXT_VARIABLE.fetch_add(1, SeqCst), SeqCst, SeqCst);
    }
    let number = number.load(SeqCst);
    alias.number.store(number, SeqCst);
    // SAFETY: a table has room for as many as it says, and `initial` has `size` bytes.
    unsafe {
        let former = copies();
        let known = former.as_ref().map_or(0, |it| it.count);
        if number >= known {
            let count = (number + 1).next_power_of_two().max(32);
            let table = allocate::<Copies>(layout_of_table(count));
            table.write(Copies { count, former });
            if known != 0 {
                place_in(table, 0).copy_from_nonoverlapping(place_in(former, 0), known);
            }
            keep_copies(table);
        }
        let place = &mut *place_in(copies(), number);
        if place.is_null() {
            let layout = variable.layout();
            *place = allocate::<u8>(layout).add(layout.align());
            let kept = place.sub(size_of::<Layout>());
            kept.cast::<Layout>().write_unaligned(layout);
            place.copy_from_nonoverlapping(initial, variable.size as usize);
        }
        *place
    }
}

/// The copy that this thread has of a variable.
pub(crate) unsafe extern "C" fn thread_local(
    initial: *const u8,
    variable: *const Variable,
) -> *mut u8 {
    // SAFETY: made by `first_access`. Nothing has the number zero.
    unsafe {
        let (copies, number) = (copies(), (*variable).number.load(SeqCst));
        if copies.as_ref().is_some_and(|it| number < it.count) {
            let copy = *place_in(copies, number);
            if !copy.is_null() {
                return copy;
            }
        }
        first_access(initial, variable)
    }
}
