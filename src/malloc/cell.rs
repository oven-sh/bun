//! Every field of the allocator's records is an atomic, so no race or stale reference is undefined behavior.

use core::ptr;
use core::sync::atomic::Ordering::{Acquire, Relaxed, Release};
use core::sync::atomic::{
    AtomicBool, AtomicIsize, AtomicPtr, AtomicU8, AtomicU16, AtomicU32, AtomicU64, AtomicUsize,
    Ordering,
};

/// Relaxed loads and stores, which are plain moves.
pub(crate) trait Plain {
    type Value;
    fn get(&self) -> Self::Value;
    fn set(&self, value: Self::Value);
}

macro_rules! plain {
    ($($atomic:ty => $value:ty),*) => {$(
        impl Plain for $atomic {
            type Value = $value;
            #[inline(always)]
            fn get(&self) -> $value {
                self.load(Relaxed)
            }
            #[inline(always)]
            fn set(&self, value: $value) {
                self.store(value, Relaxed);
            }
        }
    )*};
}
plain!(AtomicBool => bool, AtomicU8 => u8, AtomicU16 => u16, AtomicU32 => u32);
plain!(AtomicU64 => u64, AtomicUsize => usize, AtomicIsize => isize);

/// In a `repr(C)` record, keeps the fields before and after it in different cache lines.
#[repr(align(64))]
pub(crate) struct NewCacheLine;

/// An atomic `Option<&'static T>`.
pub(crate) struct Link<T>(AtomicPtr<T>);

impl<T: Sync + 'static> Link<T> {
    pub(crate) const fn none() -> Self {
        Self(AtomicPtr::new(ptr::null_mut()))
    }

    #[inline(always)]
    fn load(&self, order: Ordering) -> Option<&'static T> {
        // SAFETY: `store` is the only writer, and it stores null or a `&'static T`.
        unsafe { self.0.load(order).as_ref() }
    }

    #[inline(always)]
    pub(crate) fn get(&self) -> Option<&'static T> {
        self.load(Acquire)
    }

    /// For a link that the caller set or has already synchronized with.
    #[inline(always)]
    pub(crate) fn get_relaxed(&self) -> Option<&'static T> {
        self.load(Relaxed)
    }

    #[inline(always)]
    fn store(&self, to: Option<&'static T>, order: Ordering) {
        self.0
            .store(to.map_or(ptr::null(), ptr::from_ref).cast_mut(), order);
    }

    #[inline(always)]
    pub(crate) fn set(&self, to: Option<&'static T>) {
        self.store(to, Release);
    }

    #[inline(always)]
    pub(crate) fn set_relaxed(&self, to: Option<&'static T>) {
        self.store(to, Relaxed);
    }

    #[inline(always)]
    pub(crate) fn is(&self, other: &T) -> bool {
        ptr::eq(self.0.load(Relaxed), other)
    }

    /// Not one atomic step.
    #[inline]
    pub(crate) fn take(&self) -> Option<&'static T> {
        let old = self.get_relaxed()?;
        self.set_relaxed(None);
        Some(old)
    }
}
