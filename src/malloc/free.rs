use core::sync::atomic::AtomicU64;
use core::sync::atomic::Ordering::SeqCst;

use crate::bitmap::REMOTE;
use crate::cell::Plain;
use crate::class::{self, Slab};
use crate::heap::Heap;
use crate::list::List;
use crate::page::{Found, Kind, Page};
use crate::report::{Misuse, misuse};
use crate::shard::Shard;
use crate::thread::Thread;
use crate::{bits, cpu, map, orphans, os, scavenger, slab};

/// A live block in a slab of this thread.
pub(crate) struct Local {
    pub(crate) page: &'static Page,
    countdown: &'static AtomicU64,
    word: &'static AtomicU64,
    without_block: u64,
}

impl Local {
    #[inline(always)]
    pub(crate) fn find(address: usize) -> Option<Local> {
        let is_own = |page: &&Page| page.thread.is(os::tls::get()) && page.is_record_of(address);
        let Some(page) = map::guess(address).filter(is_own) else {
            core::hint::cold_path();
            return None;
        };
        let Some(index) = class::divide(address as u16, page.reciprocal.get()) else {
            core::hint::cold_path();
            return None;
        };
        Local::at(page, index)
    }

    #[inline(always)]
    fn at(page: &'static Page, index: u16) -> Option<Local> {
        let (countdown, words) = page.countdown_and_words()?;
        let word = &words[index as usize / 64];
        let live = word.get();
        let without_block = live & (!1u64).rotate_left(index.into());
        if without_block == live {
            core::hint::cold_path();
            return None;
        }
        Some(Local {
            page,
            countdown,
            word,
            without_block,
        })
    }

    #[inline(always)]
    pub(crate) fn free(self) {
        // Not the load too: the core then takes consecutive frees to be of one word, and pays for each that is not.
        cpu::in_register(self.word).set(self.without_block);
        let countdown = self.countdown.get().wrapping_sub(1);
        self.countdown.set(countdown);
        if countdown == 0 {
            core::hint::cold_path();
            refile(self.page);
        }
    }
}

#[inline(always)]
pub(crate) fn free(address: usize) {
    let Some(local) = Local::find(address) else {
        core::hint::cold_path();
        return if address != 0 {
            free_slowly(address)
        };
    };
    local.free();
}

#[inline(never)]
fn refile(page: &'static Page) {
    if page.list() != List::CURRENT
        && let Some(shard) = page.heap().shard(os::tls::get())
    {
        shard.refile(page);
    }
}

#[inline(never)]
fn free_slowly(address: usize) {
    let Found {
        page, kind, index, ..
    } = Page::find_block(address);
    match kind {
        _ if !page.thread.is(os::tls::get()) => free_elsewhere(address, page, index),
        Kind::Runs(runs) => {
            runs.free(1 << (index % 64));
            if page.list() != List::CURRENT {
                refile(page);
            }
        }
        _ => Local::at(page, index).map_or((), Local::free),
    }
}

/// For a block in a page that is not this thread's.
#[inline(never)]
fn free_elsewhere(address: usize, page: &'static Page, index: u16) {
    let (heap, kind, bitmap) = (page.heap(), page.kind(), page.words());
    let (word, bit) = (index as usize / 64, 1 << (index % 64));
    if matches!(kind, Kind::Huge) && orphans::hold(page, heap) {
        bitmap[word].set(0);
        page.release_if_empty();
        return;
    }
    let interest = page
        .list()
        .is_of_orphans()
        .then(|| take_over(page, kind, heap))
        .flatten();
    if let Some(Interest::Taken(shard)) = interest {
        match kind {
            Kind::Runs(runs) => runs.free(bit),
            _ => bitmap[word].set(bitmap[word].get() & !bit),
        }
        return shard.file(page);
    }

    // An addition returns the whole word in one instruction. It is an `or` unless the process is about to end.
    let freed = bitmap[REMOTE + word].fetch_add(bit, SeqCst);
    if freed & bit != 0 {
        misuse(Misuse::NotLive, address);
    }
    // The record may be another page's from here on. What follows is right for any page.
    if !page.has_remote.load(SeqCst) {
        page.has_remote.swap(true, SeqCst);
    }
    // In this order: a sweep lists the page before it sets the flag.
    let (is_swept, list) = (page.is_swept.load(SeqCst), page.published_list());
    let may_move = match kind {
        _ if matches!(list, List::NONE | List::HELD | List::CURRENT) => false,
        _ if is_swept && (list.is_of_orphans() || thread_had_its_sweep(page)) => true,
        Kind::Slab(slab) => {
            let used = bitmap[word].get() & !(freed | bit);
            let is_put_off = interest.is_some() && is_adopted_for_one_block(slab) && used != 0;
            !is_put_off && slab_may_move(page, slab, list, word, used)
        }
        _ => true,
    };
    if may_move {
        did_free_remotely(page, heap, list);
    }
}

#[inline]
fn thread_had_its_sweep(page: &Page) -> bool {
    page.thread.get().is_some_and(scavenger::has_had_its_sweep)
}

/// Judges by the one word that changed, where it can.
#[inline]
fn slab_may_move(page: &Page, slab: Slab, list: List, word: usize, used: u64) -> bool {
    if list.is_of_full_pages() {
        let free = bits::count(bits::below(slab.count() - word * 64) & !used);
        return used == 0 || free.is_multiple_of(8) || free >= slab::worthwhile(slab.count());
    }
    let mut others = (word + 1..slab.words()).chain((0..word).rev());
    used == 0 && others.all(|word| page.used(word) == 0)
}

#[inline(never)]
fn did_free_remotely(page: &'static Page, heap: &'static Heap, list: List) {
    if list.is_of_orphans() {
        let has_outgrown = orphans::has_outgrown(page, list);
        if (has_outgrown || page.is_swept.get()) && orphans::hold(page, heap) {
            match has_outgrown {
                true => orphans::abandon(page),
                false => orphans::put_back(page),
            }
        }
    } else if !page.is_in_inbox.load(SeqCst)
        && (thread_had_its_sweep(page) || page.destination().is_none_or(|it| it.0 != list))
        && !page.is_in_inbox.swap(true, SeqCst)
        && let Some(thread) = page.thread.get()
    {
        thread.inbox.post(page);
        scavenger::sweep_again(thread);
    }
}

enum Interest {
    Taken(&'static Shard),
    /// The slab is the shard's `last_foreign`.
    Noted,
}

/// Such an orphan is only listed once the thread that frees in it moves on, or it would be adopted after every free.
#[inline]
fn is_adopted_for_one_block(slab: Slab) -> bool {
    orphans::blocks_worth_adopting(slab) == 1
}

/// For the main shard of a thread that ends, and so never moves on.
pub(crate) fn list_put_off(shard: &Shard) {
    for page in shard.last_foreign.iter().filter_map(|it| it.take()) {
        let list = page.published_list();
        if list.is_of_orphans() {
            did_free_remotely(page, shard.heap(), list);
        }
    }
}

/// Makes an orphan this thread's, so that the rest of its blocks are freed without atomic operations.
#[inline]
fn take_over(page: &'static Page, kind: Kind, heap: &'static Heap) -> Option<Interest> {
    let me = Thread::current_for_free()?;
    let shard = heap.find_shard_quickly(me)?;
    let was_mine = orphans::was_left_by(page, me);
    if !was_mine {
        let Kind::Slab(slab) = kind else { return None };
        let last = &shard.last_foreign[page.class()];
        let streak = &shard.streaks[page.class()];
        if !last.is(page) {
            if let Some(last) = last.get_relaxed() {
                match last.published_list() {
                    list if list.is_of_orphans() && is_adopted_for_one_block(slab) => {
                        did_free_remotely(last, heap, list)
                    }
                    _ => shard.return_borrowed(last),
                }
            }
            last.set_relaxed(Some(page));
            streak.set(0);
            return Some(Interest::Noted);
        }
        streak.set(streak.get().saturating_add(1));
        // A thread that still allocates would miss the free blocks, so it takes more of a sign that the page will empty.
        let enough = if slab.words() == 1 { 1 } else { 15 };
        if streak.get() < enough && !orphans::was_left_for_good(page) {
            return None;
        }
    }
    me.read_inbox();
    if !orphans::hold(page, heap) {
        return None;
    }
    page.is_borrowed.set(!was_mine);
    shard.adopt(page);
    Some(Interest::Taken(shard))
}
