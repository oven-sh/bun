//! The slices of a thread's last empty pages. Reusing one takes no atomic operation and finds it in this core's cache.

use core::sync::atomic::AtomicU8;

use crate::arena::{self, Contents, Span};
use crate::bitmap::ORDERS;
use crate::cell::{Link, Plain};
use crate::options::Opt;
use crate::page::Page;

const MOST: u8 = 32;

pub(crate) struct Spares {
    /// By whether the slice is light, and by the order of the bitmap that its record has.
    stacks: [[Link<Page>; ORDERS]; 2],
    /// How many more to keep. Earned by asking for one, so a thread that only frees keeps none.
    room: AtomicU8,
    count: AtomicU8,
}

impl Spares {
    /// Takes over the slice of a page that ended, if this returns true.
    #[inline]
    pub(crate) fn keep(&self, record: &'static Page) -> bool {
        if self.room.get() == 0 || record.heap().arena.get().is_some() || Opt::PurgeDelay.get() == 0
        {
            return false;
        }
        self.room.set(self.room.get() - 1);
        self.count.set(self.count.get() + 1);
        let stack = &self.stacks[usize::from(record.contents_of_slice().is_light)]
            [record.bitmap_order() as usize];
        record.next.set_relaxed(stack.get_relaxed());
        stack.set_relaxed(Some(record));
        true
    }

    #[inline]
    fn pop(&self, stack: &Link<Page>) -> Option<(Span, Contents)> {
        let record = stack.get_relaxed()?;
        stack.set_relaxed(record.next.get_relaxed());
        self.count.set(self.count.get() - 1);
        Some((
            Span {
                start: record.start(),
                slices: 1,
            },
            record.contents_of_slice(),
        ))
    }

    #[inline]
    pub(crate) fn take(
        &self,
        order: u8,
        is_light: bool,
        or_other: bool,
    ) -> Option<(Span, Contents)> {
        let pop = |is_light: bool| {
            let stacks = &self.stacks[usize::from(is_light)];
            self.pop(&stacks[order as usize])
                .or_else(|| stacks.iter().find_map(|stack| self.pop(stack)))
        };
        let span = pop(is_light).or_else(|| or_other.then(|| pop(!is_light))?);
        self.room
            .set((self.room.get() + 1).min(MOST - self.count.get()));
        span
    }

    #[expect(unsafe_code)]
    pub(crate) fn release_all(&self) {
        self.room.set(0);
        while let Some((span, contents)) = self
            .stacks
            .iter()
            .flatten()
            .find_map(|stack| self.pop(stack))
        {
            // SAFETY: the slice's page ended, and only this had it since.
            unsafe { arena::release(span, contents) };
        }
    }
}
