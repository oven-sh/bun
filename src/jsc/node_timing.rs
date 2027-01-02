//! `performance.nodeTiming` and `performance.eventLoopUtilization()`.

use core::cell::Cell;
use core::sync::atomic::{AtomicI64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use bun_core::node_module_flags::pretends_to_be_node;
use bun_uws::LoopMetrics;

use crate::JSGlobalObject;
use crate::virtual_machine::{VirtualMachine, VmThread};

#[derive(Clone, Copy)]
pub enum Milestone {
    NodeStart,
    V8Start,
    Environment,
    BootstrapComplete,
    LoopStart,
    LoopExit,
}

const NOT_REACHED: i64 = -1;

/// What the parent of a worker reads of its event loop.
pub struct LoopUtilization {
    metrics: LoopMetrics,
    measured_since_ns: AtomicI64,
}

impl Default for LoopUtilization {
    fn default() -> Self {
        Self {
            metrics: LoopMetrics::default(),
            measured_since_ns: AtomicI64::new(NOT_REACHED),
        }
    }
}

impl LoopUtilization {
    /// The idle and the active time in milliseconds.
    pub fn idle_and_active_ms(&self, origin: Instant) -> Option<(f64, f64)> {
        let since_ns = self.measured_since_ns.load(Ordering::Relaxed);
        if since_ns == NOT_REACHED {
            return None;
        }
        let idle = self.metrics.idle_ns() as f64 / 1e6;
        let elapsed = (origin.elapsed().as_nanos() as i64 - since_ns) as f64 / 1e6;
        Some((idle, elapsed - idle))
    }
}

pub struct NodeTiming {
    /// In nanoseconds since `origin_timer`.
    milestones: [Cell<i64>; 6],
    loop_count: Cell<u64>,
    wants_metrics: Cell<bool>,
    is_observed: Cell<bool>,
    utilization: Arc<LoopUtilization>,
}

impl NodeTiming {
    pub(crate) fn new(thread: VmThread, shared_with_parent: Option<Arc<LoopUtilization>>) -> Self {
        let is_node = pretends_to_be_node() && !matches!(thread, VmThread::Auxiliary);
        Self {
            milestones: [const { Cell::new(NOT_REACHED) }; 6],
            loop_count: Cell::new(0),
            wants_metrics: Cell::new(is_node || shared_with_parent.is_some()),
            is_observed: Cell::new(false),
            utilization: shared_with_parent.unwrap_or_default(),
        }
    }

    fn is_reached(&self, milestone: Milestone) -> bool {
        self.milestones[milestone as usize].get() != NOT_REACHED
    }

    /// In milliseconds since `performance.timeOrigin`, or -1.
    pub fn milestone(&self, index: u32) -> f64 {
        match self.milestones.get(index as usize).map(Cell::get) {
            None | Some(NOT_REACHED) => -1.0,
            Some(ns) => ns as f64 / 1e6,
        }
    }

    /// `node:perf_hooks` has been loaded.
    #[inline]
    pub fn is_observed(&self) -> bool {
        self.is_observed.get()
    }

    pub fn utilization(&self) -> &LoopUtilization {
        &self.utilization
    }

    /// The iterations of the loop, the events it processed, and those that were there before it waited.
    pub fn loop_counters(&self) -> [u64; 3] {
        let metrics = &self.utilization.metrics;
        [
            self.loop_count.get(),
            metrics.events(),
            metrics.events_waiting(),
        ]
    }
}

unsafe extern "C" {
    safe fn Bun__isEntryEvaluating(global: &JSGlobalObject) -> bool;
}

impl VirtualMachine {
    /// The first time counts.
    pub(crate) fn reach_milestone(&self, milestone: Milestone) {
        if !self.node_timing.is_reached(milestone) {
            self.reach_milestone_at(milestone, self.origin_timer.elapsed());
        }
    }

    pub(crate) fn reach_milestone_at(&self, milestone: Milestone, at: core::time::Duration) {
        if !self.node_timing.is_reached(milestone) {
            self.node_timing.milestones[milestone as usize].set(at.as_nanos() as i64);
        }
    }

    #[inline]
    pub(crate) fn count_loop_iteration(&self) {
        let count = self.node_timing.loop_count.get();
        self.node_timing.loop_count.set(count + 1);
        if count == 0 {
            self.start_loop_timing();
        }
    }

    /// Ticks that wait for the entry point's modules to load are not counted; ticks during its top-level await are.
    #[inline]
    pub(crate) fn count_loop_iteration_while_waiting(&self) {
        let timing = &self.node_timing;
        if timing.loop_count.get() != 0
            || (timing.wants_metrics.get()
                && (timing.is_reached(Milestone::LoopStart)
                    || crate::virtual_machine::isBunTest.load(Ordering::Relaxed)
                    || Bun__isEntryEvaluating(self.global())))
        {
            self.count_loop_iteration();
        }
    }

    #[cold]
    pub(crate) fn start_loop_timing(&self) {
        self.reach_milestone(Milestone::LoopStart);
        if self.node_timing.wants_metrics.get() {
            self.enable_loop_metrics();
        }
    }

    pub fn did_load_perf_hooks(&self) {
        self.node_timing.is_observed.set(true);
        self.enable_loop_metrics();
    }

    /// From now on, or from the start of the loop if that is later.
    fn enable_loop_metrics(&self) {
        let timing = &self.node_timing;
        let was_wanted_before_start = timing.wants_metrics.replace(true);
        let since = &timing.utilization.measured_since_ns;
        if !timing.is_reached(Milestone::LoopStart) || since.load(Ordering::Relaxed) != NOT_REACHED
        {
            return;
        }
        let since_ns = match was_wanted_before_start {
            true => timing.milestones[Milestone::LoopStart as usize].get(),
            false => self.origin_timer.elapsed().as_nanos() as i64,
        };
        since.store(since_ns, Ordering::Relaxed);
        let loop_data = &self.uws_loop().internal_loop_data;
        // SAFETY: the VM holds the metrics, and its teardown ends the ticks of its loop.
        unsafe { loop_data.set_metrics(&timing.utilization.metrics) };
    }
}
