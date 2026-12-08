//! Memory for the allocator's own records: between guard pages, never unmapped, never reused for another type.

use core::mem::MaybeUninit;
use core::ops::Range;
use core::ptr;
use core::sync::atomic::{AtomicU32, AtomicUsize};

use crate::cell::{Link, Plain};
use crate::class::SLICE;
use crate::lock::Lock;
use crate::{arena, os, stats};

pub(crate) trait Record: Sized + Sync + 'static {
    // SAFETY: the compiler rejects this constant for a type of which all zeros is not a value.
    const ZERO: Self = unsafe { MaybeUninit::zeroed().assume_init() };
}

const CHUNK: usize = 1 << 20;

pub(crate) static LOCK: Lock = Lock::new();
static NEXT: AtomicUsize = AtomicUsize::new(0);
static END: AtomicUsize = AtomicUsize::new(0);

fn map_between_guards(size: usize) -> Option<Range<usize>> {
    let guard = os::page_size();
    let start = os::reserve(0, size + 2 * guard, false)?;
    // SAFETY: both ranges are in the mapping that was just made.
    unsafe {
        if !os::commit(start + guard, size) {
            os::release(start, size + 2 * guard);
            return None;
        }
    }
    stats::did_map(size + 2 * guard);
    stats::COMMITTED.add(size);
    Some(start + guard..start + guard + size)
}

/// For a process without address space left, whose free slices are of no use without records.
#[cold]
fn claim_between_guards(size: usize) -> Option<Range<usize>> {
    let guard = os::page_size();
    let claim = arena::claim_for_records(size + 2 * guard)?;
    let (start, end) = (claim.span.start, claim.span.start + claim.span.size());
    os::asan::unpoison(start, end - start);
    // SAFETY: the span was just claimed, and is never released.
    unsafe {
        ptr::with_exposed_provenance_mut::<u8>(start).write_bytes(0, claim.nonzero_slices * SLICE);
        os::protect(start, guard);
        os::protect(end - guard, guard);
    }
    Some(start + guard..end - guard)
}

fn carve<T>(count: usize, align: usize) -> Option<*mut T> {
    const { assert!(align_of::<T>() <= 64) };
    let (size, align) = (
        (size_of::<T>() * count).next_multiple_of(64),
        align.next_multiple_of(64),
    );
    let _guard = LOCK.lock();
    if NEXT.get().next_multiple_of(align) + size > END.get() {
        let length = (size + align).next_multiple_of(CHUNK);
        let room = map_between_guards(length).or_else(|| claim_between_guards(size + align))?;
        NEXT.set(room.start);
        END.set(room.end);
    }
    let start = NEXT.get().next_multiple_of(align);
    NEXT.set(start + size);
    Some(ptr::with_exposed_provenance_mut(start))
}

/// Does not touch the memory.
pub(crate) fn zeroed_slice<T: Record>(count: usize, align: usize) -> Option<&'static [T]> {
    const { _ = core::mem::ManuallyDrop::new(T::ZERO) };
    // SAFETY: the memory is aligned, nobody else's, mapped for good and zero, which `T::ZERO` shows to be a `T`.
    Some(unsafe { core::slice::from_raw_parts(carve(count, align)?, count) })
}

pub(crate) fn zeroed<T: Record>() -> Option<&'static T> {
    zeroed_slice(1, 1)?.first()
}

/// Gives the system the whole pages of `records`. Each field keeps its value or becomes zero, and either has to do.
pub(crate) fn discard<T: Discardable>(records: &'static [T]) {
    let (range, page) = (records.as_ptr_range(), os::page_size());
    let start = range.start.expose_provenance().next_multiple_of(page);
    if let size @ 1.. = (range.end.addr() / page * page).saturating_sub(start) {
        // SAFETY: the range is in `records`, for which this is the same as storing zeros.
        unsafe { os::discard(start, size) };
    }
}

/// # Safety
/// Every field must be an atomic of which zero is a value.
pub(crate) unsafe trait Discardable {}
// SAFETY: it is one.
unsafe impl Discardable for core::sync::atomic::AtomicU64 {}
// SAFETY: it has nothing but atomic integers, flags and links.
unsafe impl Discardable for crate::page::Page {}

pub(crate) fn store<T: Sync>(value: T) -> Option<&'static T> {
    // SAFETY: the memory is aligned, nobody else's and mapped for good.
    Some(unsafe { &mut *carve::<MaybeUninit<T>>(1, 1)? }.write(value))
}

pub(crate) struct PoolLinks<T> {
    older: Link<T>,
    next_free: Link<T>,
}

pub(crate) trait Pooled: Record {
    fn links(&self) -> &PoolLinks<Self>;
    fn init(&self, _number: u32) {}
}

pub(crate) struct Pool<T> {
    pub(crate) lock: Lock,
    count: AtomicU32,
    newest: Link<T>,
    free: Link<T>,
}

impl<T: Pooled> Record for Pool<T> {}

impl<T: Pooled> Pool<T> {
    /// A record as `put` got it, or all zeros.
    pub(crate) fn take(&self) -> Option<&'static T> {
        let _guard = self.lock.lock();
        if let Some(record) = self.free.get() {
            self.free.set(record.links().next_free.get());
            return Some(record);
        }
        let record = zeroed::<T>()?;
        self.count.set(self.count.get() + 1);
        record.init(self.count.get());
        record.links().older.set(self.newest.get());
        self.newest.set(Some(record));
        Some(record)
    }

    pub(crate) fn put(&self, record: &'static T) {
        let _guard = self.lock.lock();
        record.links().next_free.set(self.free.get());
        self.free.set(Some(record));
    }

    /// In use or not.
    pub(crate) fn all(&self) -> impl Iterator<Item = &'static T> {
        core::iter::successors(self.newest.get(), |record| record.links().older.get())
    }
}
