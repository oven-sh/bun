//! Lets a program act before the allocator takes more memory for it.

use core::sync::atomic::AtomicUsize;

use crate::arena;
use crate::cell::{Link, Plain};
use crate::class::{MAX_RUN_BLOCK, SLICE};
use crate::stats::COMMITTED;

pub(crate) static KEEPER: Link<extern "C" fn(usize)> = Link::none();
/// See `mi_set_on_failure`.
pub(crate) static ON_FAILURE: Link<extern "C" fn(usize, u32) -> bool> = Link::none();
/// In bytes that have ever been committed.
static END_OF_CREDIT: AtomicUsize = AtomicUsize::new(0);

pub(crate) fn grant(bytes: usize) {
    END_OF_CREDIT.set(COMMITTED.total().saturating_add(bytes));
}

/// The keeper may allocate and free, so the caller must not have begun to change anything.
#[inline(always)]
pub(crate) fn pass(size: usize, is_new_block: bool) {
    if let Some(keeper) = KEEPER.get()
        && COMMITTED.total().saturating_add(size) > END_OF_CREDIT.get()
        // The keeper would make room by giving back the very memory that is about to be used again.
        && !(is_new_block && size > MAX_RUN_BLOCK && arena::has_resident(size.div_ceil(SLICE)))
    {
        keeper(size);
    }
}
