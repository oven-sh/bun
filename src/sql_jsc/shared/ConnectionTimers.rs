use core::cell::Cell;
use core::fmt::Arguments;

use bun_core::fmt::{ConnTimeoutKind, fmt_conn_timeout};
use bun_core::{Timespec, TimespecMockMode};
use bun_ptr::{AnyRefCounted, RefPtr};

use crate::jsc::{EventLoopTimerState, EventLoopTimerTag, OwnedTimer, VirtualMachine};

pub struct ConnectionTimers {
    idle_timeout_ms: u32,
    pub(crate) connection_timeout_ms: u32,
    max_lifetime_ms: u32,
    /// The connection timeout until the connection is established, the idle timeout after.
    pub(crate) timer: OwnedTimer,
    pub(crate) max_lifetime_timer: OwnedTimer,
    /// `maxLifetime` ran out while busy; the connection closes when it stops being busy.
    lifetime_exceeded: Cell<bool>,
    /// The pool handed it to a reservation or a transaction: busy even when nothing is on the wire.
    checked_out: Cell<bool>,
}

impl ConnectionTimers {
    pub(crate) fn new(
        idle_timeout_ms: u32,
        connection_timeout_ms: u32,
        max_lifetime_ms: u32,
        timer_tag: EventLoopTimerTag,
        max_lifetime_tag: EventLoopTimerTag,
    ) -> Self {
        Self {
            idle_timeout_ms,
            connection_timeout_ms,
            max_lifetime_ms,
            timer: OwnedTimer::init_paused(timer_tag),
            max_lifetime_timer: OwnedTimer::init_paused(max_lifetime_tag),
            lifetime_exceeded: Cell::new(false),
            checked_out: Cell::new(false),
        }
    }

    pub(crate) fn set_checked_out(&self, checked_out: bool) {
        self.checked_out.set(checked_out);
    }

    pub(crate) fn stop(&self) {
        self.timer.disarm();
        self.max_lifetime_timer.disarm();
    }
}

fn start(timer: &OwnedTimer, ms: u32) {
    timer.next.set(Timespec::ms_from_now(
        TimespecMockMode::ForceRealTime,
        ms.into(),
    ));
    // SAFETY: an unlinked field (both callers see to it) of a boxed connection.
    unsafe { VirtualMachine::get().timer_insert(OwnedTimer::node(timer)) };
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Connecting(Stage),
    Connected,
    Failed,
}

/// How far it got.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Stage {
    Dial,
    Startup,
    Authentication,
    SessionSetup,
}

pub trait TimedConnection: AnyRefCounted {
    fn timers(&self) -> &ConnectionTimers;
    fn phase(&self) -> Phase;
    /// In flight or queued.
    fn has_requests(&self) -> bool;
    fn is_processing_data(&self) -> bool;
    fn fail_timeout(&self, kind: ConnTimeoutKind, message: Arguments<'_>);
    /// Tells the pool to give this connection no more work.
    fn notify_retiring(&self);

    fn is_busy(&self) -> bool {
        self.timers().checked_out.get() || self.has_requests()
    }

    /// The timeout that counts now. 0 ms: none.
    fn timeout(&self) -> (ConnTimeoutKind, u32) {
        let timers = self.timers();
        match self.phase() {
            Phase::Connecting(_) => (ConnTimeoutKind::Connection, timers.connection_timeout_ms),
            Phase::Connected if !self.is_busy() => (ConnTimeoutKind::Idle, timers.idle_timeout_ms),
            _ => (ConnTimeoutKind::Idle, 0),
        }
    }

    fn reset_connection_timeout(&self) {
        // A read resets the idle timeout at its end, and leaves the connection timeout running.
        if self.is_processing_data() {
            return;
        }
        let timer = &self.timers().timer;
        timer.disarm();
        let (_, ms) = self.timeout();
        if ms != 0 {
            start(timer, ms);
        }
    }

    fn on_connection_timeout(self: RefPtr<Self>) {
        let (kind, ms) = self.timeout();
        if ms != 0 {
            let stage = match self.phase() {
                Phase::Connecting(Stage::Startup) => {
                    " (sent startup message, but never received response)"
                }
                Phase::Connecting(Stage::Authentication) => " (during authentication)",
                Phase::Connecting(Stage::SessionSetup) => " (during session setup)",
                Phase::Connecting(Stage::Dial) | Phase::Connected | Phase::Failed => "",
            };
            self.fail_timeout(kind, format_args!("{}", fmt_conn_timeout(kind, ms, stage)));
        }
    }

    fn start_max_lifetime_timer(&self) {
        let timers = self.timers();
        if timers.max_lifetime_ms != 0
            && timers.max_lifetime_timer.state.get() != EventLoopTimerState::ACTIVE
        {
            start(&timers.max_lifetime_timer, timers.max_lifetime_ms);
        }
    }

    fn on_max_lifetime_timeout(self: RefPtr<Self>) {
        let timers = self.timers();
        match self.phase() {
            Phase::Failed => {}
            Phase::Connected if self.is_busy() => {
                timers.lifetime_exceeded.set(true);
                self.notify_retiring();
            }
            _ => self.fail_lifetime_timeout(),
        }
    }

    /// Called wherever the connection can stop being busy. Returns whether it closed.
    fn retire_if_idle(&self) -> bool {
        let is_due = self.timers().lifetime_exceeded.get()
            && self.phase() == Phase::Connected
            && !self.is_busy();
        if is_due {
            self.fail_lifetime_timeout();
        }
        is_due
    }

    fn fail_lifetime_timeout(&self) {
        let (kind, ms) = (ConnTimeoutKind::MaxLifetime, self.timers().max_lifetime_ms);
        self.fail_timeout(kind, format_args!("{}", fmt_conn_timeout(kind, ms, "")));
    }
}
