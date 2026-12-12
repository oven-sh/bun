use core::sync::atomic::AtomicUsize;

use crate::cell::{Link, Plain};
use crate::class::{self, FIXED_CLASSES, RUN_CLASSES, SLAB_CLASSES};
use crate::page::Page;
use crate::run;

/// Where a page is.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct List(pub(crate) u8);

impl List {
    /// The record is not that of a page.
    pub(crate) const NONE: List = List(0);
    /// One thread has the page in hand, and looks at its remote frees after it puts it down.
    pub(crate) const HELD: List = List(1);
    /// A cursor has the page.
    pub(crate) const CURRENT: List = List(2);
    /// An orphan of the main heap with too little free to list it. That heap is never destroyed and so needs no list of them.
    pub(crate) const LOOSE: List = List(3);
    /// Too little is free to allocate from. The first of a shard's lists, after which come the same ones for orphans.
    pub(crate) const FULL: List = List(4);
    pub(crate) const IN_SHARD: usize = 1 + SLAB_CLASSES + RUN_CLASSES * run::BINS + FIXED_CLASSES;

    #[inline]
    pub(crate) fn of_slabs(class: usize) -> List {
        List(List::FULL.0 + 1 + class as u8)
    }

    #[inline]
    pub(crate) fn of_runs(class: usize, bin: usize) -> List {
        if let Some(index) = class::fixed_index(class) {
            return List::of_slabs(SLAB_CLASSES + RUN_CLASSES * run::BINS + index);
        }
        List::of_slabs(SLAB_CLASSES + (class - SLAB_CLASSES) * run::BINS + bin)
    }

    #[inline]
    pub(crate) fn for_orphans(self) -> List {
        List(self.0 + List::IN_SHARD as u8)
    }

    #[inline]
    pub(crate) fn index_in_shard(self) -> Option<usize> {
        Some(self.0.wrapping_sub(List::FULL.0).into()).filter(|&it| it < List::IN_SHARD)
    }

    #[inline]
    pub(crate) fn index_in_orphans(self) -> Option<usize> {
        List(self.0.wrapping_sub(List::IN_SHARD as u8)).index_in_shard()
    }

    #[inline]
    pub(crate) fn is_of_orphans(self) -> bool {
        self == List::LOOSE || self.index_in_orphans().is_some()
    }

    #[inline]
    pub(crate) fn is_of_full_pages(self) -> bool {
        self == List::LOOSE || self == List::FULL || self == List::FULL.for_orphans()
    }
}

/// One thread at a time changes it.
pub(crate) struct Ring {
    first: Link<Page>,
    length: AtomicUsize,
}

impl Ring {
    #[inline]
    pub(crate) fn first(&self) -> Option<&'static Page> {
        self.first.get_relaxed()
    }

    #[inline]
    pub(crate) fn len(&self) -> usize {
        self.length.get()
    }

    /// Last, so that more of it is free by the time it is first.
    #[inline]
    pub(crate) fn push(&self, page: &'static Page) {
        let next = self.first().unwrap_or(page);
        page.previous.set_relaxed(Some(page));
        let previous = next.previous.get_relaxed().unwrap_or(page);
        page.next.set_relaxed(Some(next));
        page.previous.set_relaxed(Some(previous));
        next.previous.set_relaxed(Some(page));
        previous.next.set_relaxed(Some(page));
        self.first.set_relaxed(Some(next));
        self.length.set(self.len() + 1);
    }

    #[inline]
    pub(crate) fn remove(&self, page: &Page) {
        let (Some(next), Some(previous)) = (page.next.get_relaxed(), page.previous.get_relaxed())
        else {
            return;
        };
        next.previous.set_relaxed(Some(previous));
        previous.next.set_relaxed(Some(next));
        self.length.set(self.len() - 1);
        if self.first.is(page) {
            self.first.set_relaxed((self.len() > 0).then_some(next));
        }
    }

    /// The first page, which becomes the last.
    pub(crate) fn rotate(&self) -> Option<&'static Page> {
        let page = self.first()?;
        self.first.set_relaxed(page.next.get_relaxed());
        Some(page)
    }

    /// The caller may move the page that it was just given.
    pub(crate) fn iter(&self) -> impl Iterator<Item = &'static Page> + use<> {
        core::iter::successors(self.first(), |page| page.next.get_relaxed()).take(self.len())
    }
}
