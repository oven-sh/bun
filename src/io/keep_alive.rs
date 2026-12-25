use core::cell::Cell;

use bun_core::js_threads::SeatId;

use crate::EventLoopCtx;
use crate::js_vm_ctx;

/// Track if an object whose file descriptor is being watched should keep the
/// event loop alive. This is not reference counted — only Active / Inactive.
#[derive(Default)]
pub struct KeepAlive {
    status: Cell<Status>,
}

/// Any other value is the [`SeatId`] of the loop that is being kept alive.
#[derive(Copy, Clone, PartialEq, Eq, Default)]
struct Status(u32);

impl Status {
    const INACTIVE: Self = Self(0);
    const DONE: Self = Self(1);
}

impl KeepAlive {
    #[inline]
    pub fn is_active(&self) -> bool {
        self.status.get().0 > Status::DONE.0
    }

    /// Make calling ref() on this poll into a no-op.
    pub fn disable(&self) {
        self.unref(js_vm_ctx());
        self.status.set(Status::DONE);
    }

    pub fn init() -> KeepAlive {
        KeepAlive::default()
    }

    /// Prevent a poll from keeping the process alive.
    pub fn unref(&self, event_loop_ctx: EventLoopCtx) {
        if !self.is_active() {
            return;
        }
        let seat = SeatId(self.status.replace(Status::INACTIVE).0);
        seat.visit(move || event_loop_ctx.loop_unref());
    }

    /// Prevent a poll from keeping the process alive on the next tick.
    pub fn unref_on_next_tick(&self, event_loop_ctx: EventLoopCtx) {
        if !self.is_active() {
            return;
        }
        let seat = SeatId(self.status.replace(Status::INACTIVE).0);
        // vm.pending_unref_counter +|= 1;
        seat.visit(move || event_loop_ctx.increment_pending_unref_counter());
    }

    /// Allow a poll to keep the process alive.
    pub fn ref_(&self, event_loop_ctx: EventLoopCtx) {
        if self.status.get() != Status::INACTIVE {
            return;
        }
        self.status.set(Status(SeatId::current().0));
        event_loop_ctx.loop_ref();
    }

    /// Allow a poll to keep the process alive.
    ///
    /// Raw-identifier alias of [`KeepAlive::ref_`]. Callers use both
    /// spellings; this keeps them source-compatible.
    #[inline]
    pub fn r#ref(&self, event_loop_ctx: EventLoopCtx) {
        self.ref_(event_loop_ctx)
    }
}

/// A [`KeepAlive`] on the JS thread's loop, released when it drops.
#[derive(Default)]
pub struct JsKeepAlive(KeepAlive);

impl JsKeepAlive {
    pub fn active() -> Self {
        let this = Self::default();
        this.ref_(js_vm_ctx());
        this
    }
}

impl core::ops::Deref for JsKeepAlive {
    type Target = KeepAlive;
    fn deref(&self) -> &KeepAlive {
        &self.0
    }
}

impl Drop for JsKeepAlive {
    fn drop(&mut self) {
        // An inactive one can drop on any thread.
        if self.is_active() {
            self.unref(js_vm_ctx());
        }
    }
}
