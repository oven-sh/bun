//! DNS-pending QUIC connect. Created when `quic.Context.connect` returns
//! `.pending` (cache miss); the global DNS cache notifies via
//! `onDNSResolved[Threadsafe]`, at which point the resolved address is
//! handed to lsquic and the resulting `quic.Socket` bound to the waiting
//! `ClientSession`.
//!
//! Lifetime: holds one ref on `session` from `register` until
//! `on_dns_resolved` runs.

use core::ffi::c_void;
use core::ptr::NonNull;

use bun_ptr::{RefPtr, VecCellExt as _};
use bun_threading::Guarded;
use bun_uws::quic;

use super::ClientSession;
use super::client_session::{quic_socket_mut, stream_mut};

pub struct PendingConnect {
    session: RefPtr<ClientSession>,
    pc: quic::OwnedPendingConnect,
}

// SAFETY: a DNS thread only moves it into `RESOLVED`. The HTTP thread uses and drops it.
unsafe impl Send for PendingConnect {}

bun_core::declare_linked! {
    /// Defined in `bun_runtime::dns_jsc::internal`, which this crate cannot depend on.
    fn __bun_dns_register_quic(pc: PendingConnect);
}

impl PendingConnect {
    pub(crate) fn register(session: RefPtr<ClientSession>, pc: quic::OwnedPendingConnect) {
        __bun_dns_register_quic(PendingConnect { session, pc });
    }

    pub fn addrinfo(&self) -> *mut c_void {
        self.pc.addrinfo()
    }

    pub fn on_dns_resolved(self) {
        let s = &*self.session;
        if s.is_closed() || s.pending.len() == 0 {
            // Every waiter was aborted while DNS was in flight; don't open a
            // connection nobody will use.
            drop(self.pc);
            if !s.is_closed() {
                Self::fail_session(s, crate::Error::Aborted);
            }
            return;
        }
        let Some(qs) = self.pc.resolved() else {
            Self::fail_session(s, crate::Error::DNSResolutionFailed);
            return;
        };
        s.qsocket.set(Some(qs));
        // qs.ext() returns the per-socket user storage slot for ClientSession.
        *quic_socket_mut(qs.as_ptr()).ext() = NonNull::new(self.session.as_ptr().cast());
    }

    /// DNS worker may call from off the HTTP thread; mirror
    /// us_internal_dns_callback_threadsafe: push onto a mutex-protected list and
    /// wake the loop. `drain_resolved` runs from `HTTPThread.drainEvents` on the
    /// next loop iteration after the wakeup.
    #[inline(never)]
    pub fn on_dns_resolved_threadsafe(self) {
        RESOLVED.lock().push(self);
        crate::HTTPThread::wakeup();
    }

    #[inline(never)]
    pub(crate) fn drain_resolved() {
        let batch = core::mem::take(&mut *RESOLVED.lock());
        for pc in batch {
            pc.on_dns_resolved();
        }
    }

    /// Tear down a session that never reached `on_conn_close` (DNS failure or
    /// every waiter aborted while DNS was in flight).
    pub(crate) fn fail_session(session: &ClientSession, err: crate::Error) {
        session.mark_closed();
        let _registry_ref = session
            .thread
            .h3_context
            .get()
            .and_then(|ctx| ctx.unregister(session));
        while let Some(stream) = session.first_pending() {
            let client = stream_mut(stream).client.take();
            session.detach(stream);
            if let Some(client) = client {
                client.h3_upgrade_failed(err);
            }
        }
    }
}

/// Queue of `PendingConnect`s whose DNS resolved off the HTTP thread, drained
/// on the next `HTTPThread::drain_events`.
static RESOLVED: Guarded<Vec<PendingConnect>> = Guarded::new(Vec::new());
