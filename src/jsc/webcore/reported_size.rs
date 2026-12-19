use core::cell::Cell;
use core::sync::atomic::{AtomicU32, Ordering};

use bun_core::{WTFString, WTFStringImplExt as _};

use crate::bindgen::{JsHeap, JsLocal};

/// `JSC::Heap::minExtraMemory`: a report of no more than this is ignored.
const MIN_EXTRA_MEMORY: usize = 256;

/// The `estimated_size` of a list that script can change. It errs low: too much delays collections.
#[derive(Default)]
pub struct ReportedSize {
    /// All that a marking thread reads.
    total: AtomicU32,
    /// What the entries own. Not the strings that script passed, of which the GC has been told.
    content: Cell<u32>,
    /// How much has been reported as allocated.
    peak: Cell<u32>,
}

#[inline]
fn narrow(size: usize) -> u32 {
    u32::try_from(size).unwrap_or(u32::MAX)
}

impl ReportedSize {
    #[inline]
    pub fn new(list: usize, content: usize) -> Self {
        let total = narrow(list + content);
        Self {
            total: AtomicU32::new(total),
            content: Cell::new(narrow(content)),
            peak: Cell::new(total),
        }
    }

    /// The size of a parsed string, for [`new`](Self::new). A JS string made of it does not report it again.
    #[inline]
    pub fn claim(string: &WTFString) -> usize {
        match string.byte_length() {
            size @ ..=MIN_EXTRA_MEMORY => size,
            _ => string.take_cost(),
        }
    }

    #[inline]
    pub fn get(&self) -> usize {
        self.total.load(Ordering::Relaxed) as usize
    }

    #[inline]
    pub fn content(&self) -> usize {
        self.content.get() as usize
    }

    #[inline]
    pub fn set(&self, list: usize, content: usize) {
        self.content.set(narrow(content));
        self.total.store(narrow(list + content), Ordering::Relaxed);
    }

    #[inline]
    pub fn set_list(&self, list: usize) {
        self.set(list, self.content());
    }

    #[inline]
    pub fn remove_content(&self, size: usize) {
        let content = self.content();
        self.set(self.get() - content, content.saturating_sub(size));
    }

    /// This can collect.
    #[inline]
    pub fn report_growth<'a, T>(&self, heap: &JsHeap<'a>, owner: JsLocal<'a, T>) {
        let grown = self.get().saturating_sub(self.peak.get() as usize);
        if grown > MIN_EXTRA_MEMORY {
            self.peak.set(narrow(self.get()));
            heap.report_extra_memory(owner, grown);
        }
    }
}
