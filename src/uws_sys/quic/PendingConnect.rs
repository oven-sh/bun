//! `us_quic_pending_connect_s` — DNS-pending client connect. Created when
//! `Context.connect` returns 0 (cache miss); holds the
//! `Bun__addrinfo` request that the caller registers a callback on.

use core::ffi::c_void;
use core::ptr::NonNull;

use crate::quic::Socket;

bun_opaque::opaque_handle! {
    /// Opaque FFI handle for `us_quic_pending_connect_s`.
    pub struct PendingConnect;
}

bun_opaque::owned_handle! {
    /// Cancelled on drop.
    pub OwnedPendingConnect(PendingConnect) => us_quic_pending_connect_cancel;
}

unsafe extern "C" {
    safe fn us_quic_pending_connect_addrinfo(pc: &PendingConnect) -> *mut c_void;
    safe fn us_quic_pending_connect_resolved(pc: OwnedPendingConnect) -> Option<NonNull<Socket>>;
    fn us_quic_pending_connect_cancel(pc: *mut PendingConnect);
}

impl OwnedPendingConnect {
    pub fn addrinfo(&self) -> *mut c_void {
        us_quic_pending_connect_addrinfo(self)
    }

    pub fn resolved(self) -> Option<NonNull<Socket>> {
        us_quic_pending_connect_resolved(self)
    }
}
