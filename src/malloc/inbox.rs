//! How other threads tell a thread that their frees changed where one of its pages belongs.

use core::sync::atomic::AtomicUsize;
use core::sync::atomic::Ordering::SeqCst;

use crate::cell::{Link, Plain};
use crate::lock::Lock;
use crate::page::Page;

const CAPACITY: usize = 62;

#[repr(C, align(64))]
pub(crate) struct Inbox {
    pub(crate) lock: Lock,
    /// More than `CAPACITY` if pages were left out.
    count: AtomicUsize,
    slices: AtomicUsize,
    pages: [Link<Page>; CAPACITY],
}

impl Inbox {
    pub(crate) fn post(&self, page: &'static Page) {
        let _guard = self.lock.lock();
        self.pages
            .get(self.count.get())
            .inspect(|slot| slot.set(Some(page)));
        self.count.set(self.count.get() + 1);
        self.slices.fetch_add(page.slices.get().into(), SeqCst);
    }

    #[inline]
    pub(crate) fn is_empty(&self) -> bool {
        self.slices.load(SeqCst) == 0
    }

    /// Too much may be free in the pages to wait until the thread needs one.
    #[inline(always)]
    pub(crate) fn is_pressing(&self) -> bool {
        self.slices.get() >= 48
    }

    /// `None` if pages were left out. A record may be another page's by now.
    pub(crate) fn take(&self) -> Option<impl Iterator<Item = &'static Page> + use<>> {
        let _guard = self.lock.lock();
        let count = self.count.get();
        self.count.set(0);
        self.slices.set(0);
        let mut pages = [None; CAPACITY];
        core::iter::zip(&mut pages, self.pages.get(..count)?)
            .for_each(|(to, from)| *to = from.get());
        Some(pages.into_iter().map_while(|page| page))
    }
}
