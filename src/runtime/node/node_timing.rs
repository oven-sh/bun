use bun_jsc::virtual_machine::VirtualMachine;

use crate::generated_bindgen::node_timing::LoopTimes;

pub(crate) fn did_load_perf_hooks() {
    VirtualMachine::get().did_load_perf_hooks();
}

pub(crate) fn milestone(index: u32) -> f64 {
    VirtualMachine::get().node_timing.milestone(index)
}

pub(crate) fn loop_times() -> Option<LoopTimes> {
    let vm = VirtualMachine::get();
    let (idle, active) = (vm.node_timing.utilization()).idle_and_active_ms(vm.origin_timer)?;
    Some(LoopTimes { idle, active })
}

pub(crate) fn loop_counters() -> [u64; 3] {
    VirtualMachine::get().node_timing.loop_counters()
}
