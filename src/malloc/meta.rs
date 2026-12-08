//! Memory for the allocator's own records: between guard pages, never unmapped, never reused for another type.

use core::mem::MaybeUninit;
use core::ptr;
use core::sync::atomic::{AtomicU32, AtomicUsize};

use crate::cell::{Link, Plain};
use crate::lock::Lock;
use crate::{os, stats};

pub(crate) trait Record: Sized + Sync + 'static {
    // SAFETY: the compiler rejects this constant for a type of which all zeros is not a value.
    const ZERO: Self = unsafe { MaybeUninit::zeroed().assume_init() };
}

const CHUNK: usize = 1 << 20;

pub(crate) static LOCK: Lock = Lock::new();
static NEXT: AtomicUsize = AtomicUsize::new(0);
static END: AtomicUsize = AtomicUsize::new(0);

fn map_between_guards(size: usize) -> Option<usize> {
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
    Some(start + guard)
}

fn carve<T>(count: usize) -> Option<*mut T> {
    const { assert!(align_of::<T>() <= 64) };
    let size = (size_of::<T>() * count).next_multiple_of(64);
    let _guard = LOCK.lock();
    if END.get() - NEXT.get() < size {
        let length = size.next_multiple_of(CHUNK);
        NEXT.set(map_between_guards(length)?);
        END.set(NEXT.get() + length);
    }
    let start = NEXT.get();
    NEXT.set(start + size);
    Some(ptr::with_exposed_provenance_mut(start))
}

/// Does not touch the memory.
pub(crate) fn zeroed_slice<T: Record>(count: usize) -> Option<&'static [T]> {
    const { _ = core::mem::ManuallyDrop::new(T::ZERO) };
    // SAFETY: the memory is aligned, nobody else's, mapped for good and zero, which `T::ZERO` shows to be a `T`.
    Some(unsafe { core::slice::from_raw_parts(carve(count)?, count) })
}

pub(crate) fn zeroed<T: Record>() -> Option<&'static T> {
    zeroed_slice(1)?.first()
}

pub(crate) fn store<T: Sync>(value: T) -> Option<&'static T> {
    // SAFETY: the memory is aligned, nobody else's and mapped for good.
    Some(unsafe { &mut *carve::<MaybeUninit<T>>(1)? }.write(value))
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
