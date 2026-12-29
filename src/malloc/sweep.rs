//! Gives the system the free parts of an idle thread's pages.

use core::sync::atomic::AtomicUsize;
use core::sync::atomic::Ordering::{Relaxed, SeqCst};

use crate::arena::Home;
use crate::cell::Plain;
use crate::class::SLAB_CLASSES;
use crate::list::List;
use crate::options::Opt;
use crate::page::{Kind, Page};
use crate::shard::Shard;
use crate::thread::{THREADS, Thread};
use crate::{bits, orphans, os, scavenger};

/// By all threads, of `purge_holes_large_floor`.
static BYTES_KEPT: AtomicUsize = AtomicUsize::new(0);

pub(crate) fn interval() -> u64 {
    Opt::PurgeHolesMinInterval.get().clamp(0, 3_600_000) as u64
}

fn epochs_to_keep_buffers() -> u8 {
    Opt::PurgeHolesLargeFloorEpochs
        .get()
        .clamp(0, u8::MAX.into()) as u8
}

pub(crate) fn forget(thread: &Thread) {
    BYTES_KEPT.fetch_sub(thread.bytes_kept.swap(0, Relaxed), Relaxed);
    thread.allocated_buffers.set(false);
    thread.buffer_epochs.set(0);
}

/// Each thread has to earn that again. One that sleeps is swept, and any other gives them back with its next sweep.
pub(crate) fn stop_keeping_buffers() {
    for thread in THREADS.all() {
        thread.buffer_epochs.set(0);
        if thread.bytes_kept.get() > 0 {
            scavenger::sweep_again(thread);
        }
    }
}

struct Sweep {
    thread: &'static Thread,
    /// Leaves the slabs that were allocated from in this epoch, too.
    is_busy: bool,
    /// Otherwise nobody reads the thread's inbox while it sleeps.
    is_parked: bool,
    ends_epoch: bool,
    left_something: bool,
    kept_orphan: bool,
}

/// On `thread`, or while it is kept from running. Returns false if a later sweep would give back more.
pub(crate) fn run(thread: &'static Thread, is_busy: bool, should_stop: &dyn Fn() -> bool) -> bool {
    let now = os::now();
    let mut sweep = Sweep {
        thread,
        is_busy,
        is_parked: !core::ptr::eq(thread, os::tls::get()),
        ends_epoch: now >= thread.next_epoch_at.get(),
        left_something: false,
        kept_orphan: false,
    };
    let _guard = thread.lock.lock();
    BYTES_KEPT.fetch_sub(thread.bytes_kept.swap(0, Relaxed), Relaxed);
    thread.read_inbox_with_lock();
    thread.heavy_classes.set(0);
    for shard in thread.shards().take_while(|_| !should_stop()) {
        shard.retire_cursors();
        let pages = shard.pages_to_sweep().take_while(|_| !should_stop());
        pages.for_each(|page| sweep.page(shard, page));
        let is_due = |page: &Page| !sweep.keeps_orphan(page);
        orphans::for_each(shard.heap(), should_stop, is_due, punch_holes);
    }
    thread.spares.release_all();
    thread.homes.iter().for_each(Home::leave);
    if sweep.ends_epoch && !is_busy {
        count_epoch(thread);
    }
    if sweep.ends_epoch {
        thread.next_epoch_at.set(now + interval());
    }
    // Only once for the orphans of others, since a busy thread keeps making recent ones.
    let looks_again = sweep.kept_orphan && !thread.looks_again.get();
    thread.looks_again.set(looks_again);
    !(sweep.left_something || looks_again)
}

fn count_epoch(thread: &Thread) {
    let (busy, quiet) = (&thread.buffer_epochs, &thread.epochs_without_buffers);
    if thread.allocated_buffers.swap(false, Relaxed) {
        busy.set(busy.get().saturating_add(1));
        quiet.set(0);
    } else {
        quiet.set(quiet.get().saturating_add(1));
    }
    if quiet.get() >= epochs_to_keep_buffers() {
        busy.set(0);
    }
}

fn has_changed(page: &Page) -> bool {
    !page.is_swept.get() || page.has_remote.load(SeqCst)
}

/// For a page that the caller holds, or that is in a shard of the thread being swept.
#[expect(unsafe_code)]
fn punch_holes(page: &'static Page) {
    // A remote free either sees this, or is seen by whoever reads `has_remote` after it.
    page.is_swept.store(true, SeqCst);
    if Opt::PurgeHoles.is_on() && Opt::PurgeDelay.get() >= 0 {
        // SAFETY: only its thread or its holder allocates in a page or releases it.
        unsafe { page.punch_holes() };
    }
}

impl Sweep {
    fn page(&mut self, shard: &Shard, page: &'static Page) {
        let must_leave = !self.is_parked && page.destination().is_some();
        if !must_leave && (!has_changed(page) || self.keeps(page)) {
            return;
        }
        if must_leave || page.destination().is_none_or(|it| it.0 == List::FULL) {
            return orphans::abandon_for_now(shard.remove(page), self.thread.number.get());
        }
        punch_holes(page);
        // The next local free files the page, which clears `is_swept`.
        page.countdown().set(1);
        if page.has_remote.load(SeqCst) {
            // This clears it too, and a remote free in a slab only asks for another sweep while it is set.
            shard.file(page);
            self.left_something = true;
        }
    }

    /// Ages the page.
    fn is_too_recent(&self, page: &Page) -> bool {
        let age = page.age.get();
        page.age.set(age.saturating_add(self.ends_epoch.into()));
        age == 0 && (page.class() > SLAB_CLASSES || self.is_busy) && interval() > 0
    }

    fn keeps_orphan(&mut self, page: &Page) -> bool {
        let is_kept = self.is_too_recent(page);
        self.left_something |= is_kept && orphans::was_left_by(page, self.thread);
        self.kept_orphan |= is_kept;
        is_kept
    }

    fn keeps(&mut self, page: &'static Page) -> bool {
        let (age, has_buffers) = (page.age.get(), page.class() > SLAB_CLASSES);
        if self.is_too_recent(page) {
            self.left_something = true;
            return true;
        }
        let (true, Kind::Runs(runs)) = (has_buffers && age < epochs_to_keep_buffers(), page.kind())
        else {
            return false;
        };
        let bytes = bits::count(runs.idle_units()) * runs.unit_size();
        let add =
            |kept: usize| Some(kept + bytes).filter(|&it| it <= self.thread.buffers_to_keep());
        let is_kept = bytes > 0 && BYTES_KEPT.try_update(Relaxed, Relaxed, add).is_ok();
        if is_kept {
            self.thread.bytes_kept.fetch_add(bytes, Relaxed);
        }
        is_kept
    }
}
