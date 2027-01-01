//! Sometimes, you have work that will be scheduled, cancelled, and rescheduled multiple times
//! The order of that work may not particularly matter.
//!
//! An example of this is when writing to a file or network socket.
//!
//! You want to balance:
//!     1) Writing as much as possible to the file/socket in as few system calls as possible
//!     2) Writing to the file/socket as soon as possible
//!
//! That is a scheduling problem. How do you decide when to write to the file/socket? Developers
//! don't want to remember to call `flush` every time they write to a file/socket, but we don't
//! want them to have to think about buffering or not buffering either.
//!
//! Our answer to this is the DeferredTaskQueue.
//!
//! When you call write() when sending a streaming HTTP response, we don't actually write it immediately
//! by default. Instead, we wait until the end of the microtask queue to write it, unless either:
//!
//! - The buffer is full
//! - The developer calls `flush` manually
//!
//! But that means every time you call .write(), we have to check not only if the buffer is full, but also if
//! it previously had scheduled a write to the file/socket. So we use an ArrayHashMap to keep track of the
//! list of pointers which have a deferred task scheduled.
//!
//! The DeferredTaskQueue is drained after the microtask queue, but before other tasks are executed. This avoids re-entrancy
//! issues with the event loop.
//!
//! `run()` must tolerate re-entrant mutation of the map: a callback can reach user JS, which can
//! `post_task` / `unregister_task` any entry (for example, `H2FrameParser`'s auto-flush unregisters
//! itself and then returns `true`, and before the cork slot became self-scoped one parser's flush
//! could unregister another's). Each pass is capped at the number of entries present when it
//! started; that cap is a livelock bound, not a strict "no new entries this pass" frontier, because
//! a swap-remove can pull a freshly appended entry forward. Every callback flushes its own object's
//! buffer to its own fd or socket, so relative order within a pass has no correctness effect, and
//! anything a pass skips runs on the next one.

use core::cell::{Cell, UnsafeCell};
use core::ffi::c_void;
use core::ptr::NonNull;

use bun_collections::ArrayHashMap;

// Declared `extern "C"` so the
// same fn-pointer type can flow across the FFI boundary (e.g.
// `Bun__VM__postDeferredTask`) without an ABI-crossing fn-ptr cast. All in-tree
// producers go through monomorphic `extern "C"` trampolines (see
// `AutoFlusher::erase_flush_callback`).
pub type DeferredRepeatingTask = unsafe extern "C" fn(*mut c_void) -> bool;

#[derive(Default)]
pub struct DeferredTaskQueue {
    /// No borrow spans a callback, which reaches this queue again.
    map: UnsafeCell<ArrayHashMap<Option<NonNull<c_void>>, DeferredRepeatingTask>>,
    posted_since_run: Cell<bool>,
    /// The slot whose callback is running. 0 outside of `run`.
    cursor: Cell<usize>,
    passes: Cell<u32>,
    /// For a task that [`swap`](Self::swap) has taken out.
    pub unregister_elsewhere: Cell<Option<fn(Option<NonNull<c_void>>) -> bool>>,
}

impl DeferredTaskQueue {
    pub fn swap(&self, other: &Self) {
        // SAFETY: no borrow of either map lasts across a call.
        unsafe { core::ptr::swap(self.map.get(), other.map.get()) };
        self.posted_since_run.swap(&other.posted_since_run);
        self.cursor.swap(&other.cursor);
        self.passes.swap(&other.passes);
    }

    pub fn post_task(&self, ctx: Option<NonNull<c_void>>, task: DeferredRepeatingTask) -> bool {
        // SAFETY: no callback runs in this borrow, and `run` holds none while it calls one.
        let map = unsafe { &mut *self.map.get() };
        // `ArrayHashMap` is currently aliased to std `HashMap`; the entry API
        // gives insert-if-absent + report-existing semantics.
        match map.entry(ctx) {
            bun_collections::hash_map::Entry::Occupied(_) => true,
            bun_collections::hash_map::Entry::Vacant(v) => {
                v.insert(task);
                self.posted_since_run.set(true);
                false
            }
        }
    }

    pub fn unregister_task(&self, ctx: Option<NonNull<c_void>>) -> bool {
        // Order is irrelevant for this map's contract (see file doc), so
        // swap-remove is fine and O(1).
        // SAFETY: no callback runs in this borrow, and `run` holds none while it calls one.
        let map = unsafe { &mut *self.map.get() };
        let Some(index) = map.get_index(&ctx) else {
            return (self.unregister_elsewhere.get()).is_some_and(|unregister| unregister(ctx));
        };
        if index < self.cursor.get() {
            // The swap moves the last task to a slot that `run` has passed.
            self.count_as_posted();
        }
        map.swap_remove_at(index);
        true
    }

    /// For a task that keeps its entry for work that arrived while it ran.
    pub fn count_as_posted(&self) {
        self.posted_since_run.set(true);
    }

    pub fn is_empty(&self) -> bool {
        // SAFETY: a read of the length.
        unsafe { &*self.map.get() }.is_empty()
    }

    /// Whether the last pass may have left a task unrun. A task that only kept its entry did run.
    pub fn may_have_unrun_tasks(&self) -> bool {
        // SAFETY: a read of the length.
        self.posted_since_run.get() && !unsafe { &*self.map.get() }.is_empty()
    }

    /// How often a pass began, also one without a task. It changes once the script that is running has returned.
    pub fn passes(&self) -> u32 {
        self.passes.get()
    }

    pub fn run(&self) {
        if self.begin_pass() {
            self.run_pass();
        }
    }

    /// Whether there is a task for [`run_pass`](Self::run_pass), which has to come next then.
    #[must_use]
    #[inline(always)]
    pub fn begin_pass(&self) -> bool {
        self.passes.update(|passes| passes.wrapping_add(1));
        self.posted_since_run.set(false);
        // SAFETY: a read of the length.
        !unsafe { &*self.map.get() }.is_empty()
    }

    /// The rest of [`run`](Self::run), after [`begin_pass`](Self::begin_pass).
    pub fn run_pass(&self) {
        let outer_cursor = self.cursor.get();
        // Callbacks may re-entrantly mutate `self.map` (see the re-entrancy
        // note in the file doc), so re-read `len()` every iteration and
        // re-check slot `i` after each callback. `remaining` is a livelock bound.
        let mut i: usize = 0;
        // SAFETY: the borrow ends before the callback below, after which `map` is borrowed anew.
        let mut map = unsafe { &mut *self.map.get() };
        let mut remaining = map.len();
        while remaining > 0 && i < map.len() {
            remaining -= 1;
            let key = map.keys()[i];
            let Some(nn) = key else {
                map.swap_remove_at(i);
                continue;
            };

            let task = map.values()[i];
            self.cursor.set(i);
            // SAFETY: `nn` is the live `*mut T` registered by the caller; the
            // callback contract (`HasAutoFlusher::on_auto_flush`) is that
            // `task` may be invoked with exactly that pointer until it returns
            // `false` or is explicitly unregistered.
            let keep = unsafe { task(nn.as_ptr()) };
            // SAFETY: the callback has returned; the borrow ends before the next one.
            map = unsafe { &mut *self.map.get() };
            if !keep {
                // `key` may already be gone (callback unregistered it) or may
                // have moved; remove by key, not index.
                map.swap_remove(&key);
            } else if map.keys().get(i) == Some(&key) {
                i += 1;
            }
        }
        self.cursor.set(outer_cursor);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Fixture {
        queue: DeferredTaskQueue,
        grow_calls: Cell<u32>,
        calls: Box<[Cell<u32>; 32]>,
    }

    unsafe extern "C" fn count(ctx: *mut c_void) -> bool {
        // SAFETY: posted with an element of `Fixture::calls`, which outlives `run`.
        unsafe { &*ctx.cast::<Cell<u32>>() }.update(|n| n + 1);
        false
    }

    unsafe extern "C" fn grow(ctx: *mut c_void) -> bool {
        // SAFETY: posted with the `Fixture`, which outlives `run`.
        let fixture = unsafe { &*ctx.cast::<Fixture>() };
        fixture.grow_calls.update(|n| n + 1);
        for calls in fixture.calls.iter() {
            let ctx = NonNull::from(calls).cast();
            fixture.queue.post_task(Some(ctx), count);
        }
        true
    }

    #[test]
    fn a_task_that_grows_the_queue_does_not_take_the_turn_of_the_next() {
        let fixture = Fixture::default();
        let queue = &fixture.queue;
        queue.post_task(Some(NonNull::from(&fixture).cast()), grow);
        queue.post_task(Some(NonNull::from(&fixture.calls[0]).cast()), count);
        queue.run();
        assert_eq!((fixture.grow_calls.get(), fixture.calls[0].get()), (1, 1));
    }

    unsafe extern "C" fn keep(_: *mut c_void) -> bool {
        true
    }

    unsafe extern "C" fn unregister_first(ctx: *mut c_void) -> bool {
        // SAFETY: posted with the `Fixture`, which outlives `run`.
        let fixture = unsafe { &*ctx.cast::<Fixture>() };
        let first = NonNull::from(&fixture.calls[0]).cast();
        fixture.queue.unregister_task(Some(first));
        false
    }

    unsafe extern "C" fn unregister_itself(ctx: *mut c_void) -> bool {
        // SAFETY: posted with the `Fixture`, which outlives `run`.
        let fixture = unsafe { &*ctx.cast::<Fixture>() };
        fixture.queue.unregister_task(NonNull::new(ctx));
        true
    }

    #[test]
    fn a_task_that_a_removal_moves_behind_the_cursor_is_owed_a_pass() {
        let fixture = Fixture::default();
        let queue = &fixture.queue;
        queue.post_task(Some(NonNull::from(&fixture.calls[0]).cast()), keep);
        queue.post_task(Some(NonNull::from(&fixture).cast()), unregister_first);
        queue.post_task(Some(NonNull::from(&fixture.calls[1]).cast()), count);
        queue.run();
        while queue.may_have_unrun_tasks() {
            queue.run();
        }
        assert_eq!(fixture.calls[1].get(), 1);
    }

    #[test]
    fn a_removal_that_skips_nothing_owes_no_pass() {
        let fixture = Fixture::default();
        let queue = &fixture.queue;
        queue.post_task(Some(NonNull::from(&fixture.calls[0]).cast()), keep);
        queue.post_task(Some(NonNull::from(&fixture.calls[1]).cast()), keep);
        queue.post_task(Some(NonNull::from(&fixture).cast()), unregister_itself);
        queue.run();
        assert!(!queue.may_have_unrun_tasks());
        assert!(queue.unregister_task(Some(NonNull::from(&fixture.calls[0]).cast())));
        assert!(!queue.may_have_unrun_tasks());
    }
}
