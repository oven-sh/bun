//! The value of an object that JavaScript holds.

#![forbid(unsafe_code)]

use core::sync::atomic::{AtomicBool, Ordering};

use bun_jsc::JsCell;
use bun_jsc::bindgen::JsHeap;

/// A borrow of it is tied to one of the heap, so no JavaScript runs while it lasts.
pub(super) struct HeapBoundCell<T>(JsCell<T>);

impl<T> HeapBoundCell<T> {
    #[inline]
    pub(super) fn new(value: T) -> Self {
        Self(JsCell::new(value))
    }

    #[inline]
    pub(super) fn get<'h>(&'h self, _: &'h JsHeap<'_>) -> &'h T {
        self.0.get()
    }

    #[inline]
    pub(super) fn with_mut<R>(&self, _: &JsHeap<'_>, f: impl FnOnce(&mut T) -> R) -> R {
        self.0.with_mut(f)
    }

    #[inline]
    pub(super) fn set(&self, value: T) {
        self.0.set(value);
    }

    #[inline]
    pub(super) fn replace(&self, value: T) -> T {
        self.0.replace(value)
    }
}

/// What an object lets go of once it has given its result.
pub(super) struct Consumable<T> {
    value: HeapBoundCell<Option<T>>,
    /// The collector's threads read it too. To them it is a hint, so it is relaxed.
    is_held: AtomicBool,
}

impl<T> Consumable<T> {
    #[inline]
    pub(super) fn new(value: T) -> Self {
        Self {
            value: HeapBoundCell::new(Some(value)),
            is_held: AtomicBool::new(true),
        }
    }

    #[inline]
    pub(super) fn is_held(&self) -> bool {
        self.is_held.load(Ordering::Relaxed)
    }

    pub(super) fn size_if_held(&self, size: usize) -> usize {
        usize::from(self.is_held()) * size
    }

    #[inline]
    pub(super) fn get<'h>(&'h self, heap: &'h JsHeap<'_>) -> Option<&'h T> {
        self.value.get(heap).as_ref()
    }

    #[inline]
    pub(super) fn with_mut<R>(&self, heap: &JsHeap<'_>, f: impl FnOnce(&mut T) -> R) -> Option<R> {
        self.value.with_mut(heap, |value| value.as_mut().map(f))
    }

    #[inline]
    pub(super) fn take(&self) -> Option<T> {
        self.is_held.store(false, Ordering::Relaxed);
        self.value.replace(None)
    }
}
