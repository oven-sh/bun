//! What the GC knows of the memory that an object owns outside its heap.

use core::sync::atomic::{AtomicUsize, Ordering};

use crate::bindgen::{JsHeap, JsWrapper};

/// For `estimated_size`: the marking threads read it while the program changes the object.
#[derive(Default)]
pub struct ReportedSize(AtomicUsize);

impl ReportedSize {
    /// Growth is reported in steps of this size. JSC ignores smaller reports too.
    const STEP: usize = 512;

    #[inline]
    pub fn get(&self) -> usize {
        self.0.load(Ordering::Relaxed)
    }

    /// For an object that JavaScript does not have yet, or that has become smaller.
    #[inline]
    pub fn set(&self, size: usize) {
        self.0.store(size, Ordering::Relaxed);
    }

    /// `owner` owns `size` more bytes. This can collect, so the caller has borrowed nothing of `owner`.
    #[inline]
    pub fn grow<'a, T>(&self, heap: &JsHeap<'a>, owner: JsWrapper<'a, T>, size: usize) {
        let before = self.get();
        let after = before + size;
        self.set(after);
        let grown = (after / Self::STEP - before / Self::STEP) * Self::STEP;
        if grown > 0 {
            heap.report_extra_memory(owner.as_value(), grown);
        }
    }

    /// `owner` owns `size` bytes now. This can collect, as `grow`.
    pub fn change<'a, T>(&self, heap: &JsHeap<'a>, owner: JsWrapper<'a, T>, size: usize) {
        match size.checked_sub(self.get()) {
            Some(growth) => self.grow(heap, owner, growth),
            None => self.set(size),
        }
    }
}
