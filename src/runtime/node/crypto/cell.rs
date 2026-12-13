//! Cells for the native state of JavaScript objects.

#![forbid(unsafe_code)]

use core::sync::atomic::{AtomicBool, Ordering};

use bun_jsc::JsCell;
use bun_jsc::bindgen::JsHeap;

/// Borrows are tied to a `&JsHeap`, so no JavaScript runs while one is live.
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

/// State that `digest()`, `final()`, `sign()` or `verify()` takes out and frees.
pub(super) struct TakeCell<T> {
    value: HeapBoundCell<Option<T>>,
    /// GC threads read it as a hint, so relaxed ordering is enough.
    is_taken: AtomicBool,
}

impl<T> TakeCell<T> {
    #[inline]
    pub(super) fn new(value: T) -> Self {
        Self {
            value: HeapBoundCell::new(Some(value)),
            is_taken: AtomicBool::new(false),
        }
    }

    #[inline]
    pub(super) fn is_taken(&self) -> bool {
        self.is_taken.load(Ordering::Relaxed)
    }

    pub(super) fn estimated_size(&self, size: usize) -> usize {
        if self.is_taken() { 0 } else { size }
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
        self.is_taken.store(true, Ordering::Relaxed);
        self.value.replace(None)
    }
}
