use bun_jsc::virtual_machine::VirtualMachine;

use crate::generated_bindgen::node_timing::LoopTimes;

pub(crate) fn did_load_perf_hooks() {
    VirtualMachine::get().did_load_perf_hooks();
}

pub(crate) fn enable_loop_metrics() {
    VirtualMachine::get().enable_loop_metrics();
}

pub(crate) fn milestone(index: u32) -> f64 {
    VirtualMachine::get().node_timing.milestone(index)
}

pub(crate) fn loop_times() -> Option<LoopTimes> {
    let vm = VirtualMachine::get();
    let (idle, active) = (vm.node_timing.utilization()).idle_and_active_ms(vm.origin_timer)?;
    Some(LoopTimes { idle, active })
}

pub(crate) fn loop_counter(index: u32) -> f64 {
    loop_counter_big_int(index) as f64
}

pub(crate) fn loop_counter_big_int(index: u32) -> u64 {
    let counters = VirtualMachine::get().node_timing.loop_counters();
    counters.get(index as usize).copied().unwrap_or(0)
}
