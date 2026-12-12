//! DateHeaderTimer manages the periodic updating of the "Date" header in Bun.serve().
//!
//! This timer ensures that HTTP responses include an up-to-date Date header by
//! updating the date every second when there are active HTTP server connections.
//!
//! Behavior:
//! - When date_header_holders > 0 (a uWS HTTP/1 or HTTP/2 socket group has a socket, or a server has an
//!   HTTP/3 connection), the timer should be running. No other kind of socket holds it.
//! - When date_header_holders = 0, the timer doesn't get rescheduled.
//! - If the timer was already running, no changes are made.
//! - If the timer was not running and needs to start:
//!   - If the last update was > 1 second ago, update the date immediately and schedule next update
//!   - If the last update was < 1 second ago, just schedule the next update
//!
//! Note that we only check for potential updates ot this timer once per event loop tick.

use bun_jsc::virtual_machine::VirtualMachine;
use bun_uws::Loop;

use crate::jsc_hooks::timer_all;

#[unsafe(no_mangle)]
extern "C" fn Bun__internal_ensureDateHeaderTimerIsEnabled(loop_: &Loop) {
    if let Some(vm) = VirtualMachine::get_or_null() {
        timer_all().update_date_header_timer_if_necessary(loop_, vm);
    }
}
