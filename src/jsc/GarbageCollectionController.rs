//! Idle GC timer: JSC's own `GCActivityCallback` (via `WTFTimer`) paces eden/full against allocation rate; this adds a 1 s / 30 s idle `collect_async()` so a process that stops allocating still releases memory, and once the heap has been quiet for `BUN_IDLE_GC_SECONDS` (default "10,110,480": 10 s, 2 min and 10 min of quiet; 0 = off) full collections so JSC can age out code that no longer runs, the last of which also drops the bytecode JSC can decode again. Knobs: `BUN_GC_TIMER_INTERVAL` (ms), `BUN_GC_TIMER_DISABLE`. One per JS thread, not thread-safe.

use core::cell::Cell;
use core::ffi::c_int;

use bun_core::{Timespec, TimespecMockMode, env_var};
use bun_event_loop::EventLoopTimer::{EventLoopTimer, State as TimerState, Tag as TimerTag};
use bun_uws as uws;

use crate::virtual_machine::VirtualMachine;

const SLOW_REPEAT_INTERVAL_MS: i32 = 30_000;

/// Set while mimalloc discards nothing below 2 MiB because Bun said so ([`keep_discards_whole`]).
static DISCARDS_ARE_WHOLE: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

/// For gVisor ([`bun_core::is_gvisor`]), before the first thread: mimalloc discards nothing below 2 MiB, the unit that
/// gVisor's kernel backs memory in, and neither does what reads the size from mimalloc (`JSCInitialize` for the pages
/// of a MarkedBlock, `bun_alloc::MimallocArena`). Not held to it: JIT code and WebAssembly memory, which JSC frees by
/// the page.
///
/// The cost is memory: what is free inside such a unit stays resident. So it lasts until memory is short, which is
/// where JSC's collector calls it critical (80% of the limit), seen when the idle timer below fires. From then on
/// mimalloc gives memory back by the page, as it does on Linux, and the process can run into the host's limit on
/// mappings again.
///
/// `MIMALLOC_ARENA_PURGE_MIN_SIZE` in the environment sets another size, which stays (`4KiB`: the system page; `2MiB`:
/// this one, with memory short or not).
#[cold]
pub fn keep_discards_whole() {
    use bun_alloc::mimalloc;
    const SIZE_KIB: core::ffi::c_long = 2048;
    let option = mimalloc::Option::minimal_purge_size;
    let from_environment = mimalloc::mi_option_get_size(option);
    mimalloc::mi_option_set_default(option, SIZE_KIB);
    let is_ours =
        from_environment == 0 && mimalloc::mi_option_get_size(option) == (SIZE_KIB as usize) << 10;
    DISCARDS_ARE_WHOLE.store(is_ours, core::sync::atomic::Ordering::Relaxed);
}

#[cold]
fn discard_by_the_page_if_memory_is_short() {
    use core::sync::atomic::Ordering;
    unsafe extern "C" {
        safe fn Bun__isMemoryFootprintCritical() -> bool;
    }
    if Bun__isMemoryFootprintCritical() && DISCARDS_ARE_WHOLE.swap(false, Ordering::Relaxed) {
        bun_alloc::mimalloc::mi_option_set(bun_alloc::mimalloc::Option::minimal_purge_size, 0);
    }
}

pub struct GarbageCollectionController {
    pub gc_repeating_timer: EventLoopTimer,
    /// Written by every `perform_gc` caller, so the fast/slow comparison sees the last such call, not strictly the last fire; external callers are one-shot so worst case is one extra 30 s slow interval.
    pub(crate) gc_last_heap_size: Cell<usize>,
    pub(crate) heap_size_didnt_change_for_repeating_timer_ticks_count: Cell<u8>,
    pub(crate) gc_timer_interval: Cell<i32>,
    pub(crate) gc_repeating_timer_fast: Cell<bool>,
    pub(crate) disabled: Cell<bool>,
    /// Idle full collections: cumulative quiet thresholds (ms; empty = off) parsed from `BUN_IDLE_GC_SECONDS`, and the
    /// nominal time (from tick intervals) since the JS heap last grew.
    idle_gc_at_ms: Cell<[u32; 3]>,
    idle_quiet_ms: Cell<u32>,
}

bun_event_loop::impl_timer_owner!(
    GarbageCollectionController;
    from_gc_repeating_timer_ptr => gc_repeating_timer,
);

impl Default for GarbageCollectionController {
    fn default() -> Self {
        Self {
            gc_repeating_timer: EventLoopTimer::init_paused(TimerTag::GcRepeating),
            gc_last_heap_size: Cell::new(0),
            heap_size_didnt_change_for_repeating_timer_ticks_count: Cell::new(0),
            gc_timer_interval: Cell::new(0),
            gc_repeating_timer_fast: Cell::new(true),
            disabled: Cell::new(false),
            idle_gc_at_ms: Cell::new([0; 3]),
            idle_quiet_ms: Cell::new(0),
        }
    }
}

impl GarbageCollectionController {
    /// JS-thread only. Real time, not the mocked clock: GC pacing is
    /// Bun's, not the test's.
    fn arm(vm: &VirtualMachine, t: &EventLoopTimer, ms: i32) {
        t.next
            .set(Timespec::now(TimespecMockMode::ForceRealTime).add_ms(i64::from(ms)));
        // SAFETY: `t` is the embedded node of the per-VM controller, pending or fired, and
        // address-stable until teardown removes it.
        unsafe { vm.timer_insert(t) };
    }

    #[inline]
    fn repeat_interval(&self) -> i32 {
        if self.gc_repeating_timer_fast.get() {
            self.gc_timer_interval.get()
        } else {
            SLOW_REPEAT_INTERVAL_MS
        }
    }

    pub(crate) fn init(&self, vm: &VirtualMachine) {
        let actual = uws::Loop::get();
        actual.internal_loop_data.jsc_vm.set(vm.jsc_vm.get().cast());

        self.gc_timer_interval.set(
            env_var::BUN_GC_TIMER_INTERVAL::get()
                .filter(|&v| v > 0)
                .unwrap_or(1000)
                .min(i32::MAX as u64) as i32,
        );

        if let Some(runs) = env_var::BUN_GC_RUNS_UNTIL_SKIP_RELEASE_ACCESS::get() {
            crate::virtual_machine::Bun__defaultRemainingRunsUntilSkipReleaseAccess.store(
                runs.min(c_int::MAX as u64) as c_int,
                core::sync::atomic::Ordering::Relaxed,
            );
        }

        self.disabled
            .set(env_var::BUN_GC_TIMER_DISABLE::get().unwrap_or(false));

        // "a,b,c": seconds of quiet before the first idle full collection, then between consecutive ones (at least a
        // CodeBlock-aging lease apart so each can expire what has not run since the previous); "0"/"" = off. Every JS
        // thread, for its own heap: a Worker that has finished a burst gives its garbage back too.
        // The second at 2 min: what a program does next compiles again what that collection aged out.
        let spec = env_var::BUN_IDLE_GC_SECONDS::get().unwrap_or(b"10,110,480");
        let mut at = [0u32; 3];
        let mut sum = 0u32;
        for (slot, part) in at.iter_mut().zip(bun_core::strings::split(spec, b",")) {
            let secs = bun_core::fmt::parse_int::<u32>(bun_core::strings::trim(part, b" "), 10)
                .unwrap_or(0);
            if secs == 0 {
                break;
            }
            sum = sum.saturating_add(secs.min(3600) * 1000);
            *slot = sum;
        }
        self.idle_gc_at_ms.set(at);
    }

    /// Decides whether this tick's collection should be a full one. After the first `BUN_IDLE_GC_SECONDS` entry
    /// of ticks in which the heap did not grow, the tick's collection is made Full (it collects what the
    /// last burst left and lets JSC snapshot which code is still running), and again after each further entry of quiet:
    /// JSC drops code that has not run since the previous one, and each round makes a little more releasable (code whose
    /// last owner died in that collection, pages it emptied). Before the last one JSC also lets go of what it can get back
    /// cheaply (`shrink_footprint_now`); if it cannot right now, this tick's quiet is not counted and the next one tries
    /// again. Returns (full, ms until the next such tick is due).
    fn idle_tick(&self, vm: &VirtualMachine, grew: bool, interval_ms: i32) -> (bool, Option<u32>) {
        let dues = self.idle_gc_at_ms.get();
        if dues[0] == 0 || vm.is_inspector_enabled() {
            return (false, None);
        }
        if grew {
            self.idle_quiet_ms.set(0);
            return (false, None);
        }
        let before = self.idle_quiet_ms.get();
        let quiet = before.saturating_add(interval_ms.max(0) as u32);
        self.idle_quiet_ms.set(quiet);
        let dues = dues.into_iter().filter(|&due| due != 0);
        let crossed = |due: u32| before < due && quiet >= due;
        let mut full = dues.clone().any(crossed);
        let next = dues.clone().find(|&due| quiet < due);
        if full && next.is_none() && !vm.jsc_vm().shrink_footprint_now() {
            self.idle_quiet_ms.set(before);
            full = false;
        }
        (full, next.map(|due| due - quiet))
    }

    /// Arms the idle timer on first call; kept at the event-loop call sites so the first deadline is in the poll that follows.
    #[inline]
    pub(crate) fn process_gc_timer(&self) {
        if self.disabled.get() || self.gc_repeating_timer.state.get() != TimerState::PENDING {
            return;
        }
        let interval = self.repeat_interval();
        Self::arm(VirtualMachine::get(), &self.gc_repeating_timer, interval);
    }

    pub(crate) fn perform_gc(&self, idle_full: bool) {
        if self.disabled.get() {
            return;
        }
        let vm = VirtualMachine::get().jsc_vm();
        if idle_full {
            vm.collect_async_idle();
        } else {
            vm.collect_async(false);
        }
        self.gc_last_heap_size.set(vm.block_bytes_allocated());
    }

    /// `Tag::GcRepeating` fire body: `BUN_GC_TIMER_INTERVAL` (default 1 s) in fast mode, 30 s in slow mode; drops to slow after 30 fires without heap growth beyond the chatter slack, back to fast when it grows.
    ///
    /// # Safety
    /// `self` is the controller of `vm`, and its timer was just popped from the heap.
    pub unsafe fn on_gc_repeating_timer(&self, vm: &VirtualMachine) {
        if self.disabled.get() {
            return;
        }
        if DISCARDS_ARE_WHOLE.load(core::sync::atomic::Ordering::Relaxed) {
            discard_by_the_page_if_memory_is_short();
        }
        // Timer chatter in a parked app churns a few blocks per tick, a few MB per 30 s tick with nothing collecting in
        // between (a TUI at its prompt: 70-200 KB/s); real work grows the heap by far more (one request: 15 MB and up).
        const IDLE_GROWTH_SLACK_MIN: usize = 2 * 1024 * 1024;
        const IDLE_GROWTH_SLACK_PER_MS: usize = 256; // 256 KB/s: 7.5 MB over the 30 s tick
        let interval = self.repeat_interval();
        let idle_growth_slack =
            IDLE_GROWTH_SLACK_MIN.max(interval.max(0) as usize * IDLE_GROWTH_SLACK_PER_MS);
        let prev_heap_size = self.gc_last_heap_size.get();
        let grew = vm.jsc_vm().block_bytes_allocated() > prev_heap_size + idle_growth_slack;
        let (full, idle_gc_due_in) = self.idle_tick(vm, grew, interval);
        self.perform_gc(full);
        // Growth is activity; a shrinking heap is a collection (possibly the one requested above) doing its job.
        if !grew {
            let ticks = self
                .heap_size_didnt_change_for_repeating_timer_ticks_count
                .get()
                .saturating_add(1);
            self.heap_size_didnt_change_for_repeating_timer_ticks_count
                .set(ticks);
            if ticks >= 30 {
                self.gc_repeating_timer_fast.set(false);
            }
        } else {
            self.heap_size_didnt_change_for_repeating_timer_ticks_count
                .set(0);
            self.gc_repeating_timer_fast.set(true);
        }
        let interval = match idle_gc_due_in {
            Some(ms) => self.repeat_interval().min(ms.max(1000) as i32),
            None => self.repeat_interval(),
        };
        Self::arm(vm, &self.gc_repeating_timer, interval);
    }
}
