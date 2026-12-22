//! A timer is in the heap of the thread that set it, and only that thread changes it. Script clears
//! it from wherever an `await` has taken it, so the others leave requests.

use core::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};

use bun_collections::ArrayHashMap;
use bun_jsc::JSValue;
use bun_jsc::js_threads::{self, Owner, PostedFunction};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_threading::Guarded;

use super::TimeoutObject;
use crate::jsc_hooks::timer_all_of;

#[derive(Copy, Clone)]
#[repr(u8)]
pub(super) enum Request {
    /// Never withdrawn.
    Cancel = 1,
    Refresh = 2,
    /// A task is on its way to the owner, which makes the timer agree with the rest of this state.
    CatchUp = 4,
}

/// The part of a `Timeout` or an `Immediate` that any thread may use.
pub(super) struct SharedState {
    /// Relaxed: it guards no memory.
    is_destroyed: AtomicBool,
    /// The last of `ref()` and `unref()`.
    /// Relaxed: another thread's store reaches the owner through the `CatchUp` request that follows it.
    refd: AtomicBool,
    /// Changed with `AcqRel`. What a relaxed load misses, the owner finds in the task that follows the request.
    requests: AtomicU8,
}

impl SharedState {
    pub(super) const fn new() -> Self {
        Self {
            is_destroyed: AtomicBool::new(false),
            refd: AtomicBool::new(true),
            requests: AtomicU8::new(0),
        }
    }

    #[inline]
    pub(super) fn is_destroyed(&self) -> bool {
        self.is_destroyed.load(Ordering::Relaxed) || self.has(Request::Cancel)
    }

    /// For the owner.
    #[inline]
    pub(super) fn set_destroyed(&self, is_destroyed: bool) {
        self.is_destroyed.store(is_destroyed, Ordering::Relaxed);
    }

    #[inline]
    pub(super) fn refd(&self) -> bool {
        self.refd.load(Ordering::Relaxed)
    }

    #[inline]
    pub(super) fn set_refd(&self, refd: bool) {
        self.refd.store(refd, Ordering::Relaxed);
    }

    #[inline]
    pub(super) fn has_requests(&self) -> bool {
        self.requests.load(Ordering::Relaxed) != 0
    }

    #[inline]
    pub(super) fn has(&self, request: Request) -> bool {
        self.requests.load(Ordering::Relaxed) & request as u8 != 0
    }

    #[inline]
    pub(super) fn take(&self, request: Request) -> bool {
        self.has(request) && self.requests.fetch_and(!(request as u8), Ordering::AcqRel) != 0
    }

    pub(super) fn add(&self, request: Request) {
        self.requests.fetch_or(request as u8, Ordering::AcqRel);
    }

    /// False, and nothing is done, on the timer's own thread.
    #[inline]
    pub(super) fn ask_owner(
        &self,
        timer: JSValue,
        request: Request,
        catch_up: PostedFunction,
    ) -> bool {
        let is_elsewhere = timer.belongs_to_another_thread();
        if is_elsewhere {
            self.post(timer, request, catch_up);
        }
        is_elsewhere
    }

    #[cold]
    fn post(&self, timer: JSValue, request: Request, catch_up: PostedFunction) {
        let posted = Request::CatchUp as u8;
        if (self.requests).fetch_or(request as u8 | posted, Ordering::AcqRel) & posted == 0 {
            js_threads::post_to_owner(VirtualMachine::get().global(), timer, catch_up);
        }
    }
}

/// The threads of a realm use those of its root.
pub(super) struct TimerIds {
    /// Relaxed: the blocks only have to differ.
    next_block: AtomicU64,
    /// The timers whose id script has read. One that is dropped removes itself.
    pub(super) timers: Guarded<ArrayHashMap<u64, NamedTimer>>,
}

pub(super) struct NamedTimer {
    pub(super) timer: *const TimeoutObject,
    /// `None` without threads.
    pub(super) owner: Option<Owner>,
}

impl TimerIds {
    /// A thread takes this many at a time. The root starts with the first block.
    pub(super) const BLOCK: u64 = 1024;

    pub(super) fn new() -> Self {
        Self {
            next_block: AtomicU64::new(Self::BLOCK),
            timers: Guarded::new(ArrayHashMap::default()),
        }
    }

    pub(super) fn of(vm: &VirtualMachine) -> &Self {
        // SAFETY: the map is locked, and the rest is atomic.
        &timer_all_of(unsafe { vm.root_vm() }).ids
    }

    /// The first id of a block that no other thread has, from `least` on.
    #[cold]
    pub(super) fn take_block(least: u64) -> u64 {
        let next_block = &Self::of(VirtualMachine::get()).next_block;
        next_block.fetch_max(least, Ordering::Relaxed);
        next_block.fetch_add(Self::BLOCK, Ordering::Relaxed)
    }
}
