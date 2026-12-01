use core::ffi::{c_uint, c_void};

use crate::{SocketGroup, SocketKind};

// `us_connecting_socket_t` — a connect in flight (DNS / non-blocking
// `connect()` / happy-eyeballs). No I/O is possible yet; on success the loop
// promotes it to a `us_socket_t` and fires `onOpen`, on failure
// `onConnectingError`.
bun_opaque::opaque_handle! {
    /// Freed like [`crate::us_socket_t`]. Once a candidate has opened, no reference to it is used.
    pub struct ConnectingSocket;
}

impl ConnectingSocket {
    pub(crate) fn close(&self) {
        us_connecting_socket_close(self)
    }

    /// Returns the owning `SocketGroup`. Raw pointer because the group is
    /// shared by every socket it owns;
    /// materializing `&mut SocketGroup` here would alias with other sockets'
    /// borrows of the same group.
    pub(crate) fn group(&self) -> *mut SocketGroup {
        us_connecting_socket_group(self)
    }
    pub fn raw_group(&self) -> *mut SocketGroup {
        self.group()
    }

    pub fn kind(&self) -> SocketKind {
        SocketKind::from_u8(us_connecting_socket_kind(self))
    }

    pub(crate) fn ext_ptr<T>(&self) -> *mut T {
        us_connecting_socket_ext(self).cast()
    }

    pub(crate) fn get_error(&self) -> i32 {
        us_connecting_socket_get_error(self)
    }

    /// Raw `getaddrinfo(3)` return code when the name lookup itself failed;
    /// 0 for a connect failure past name resolution. A different namespace
    /// from [`Self::get_error`] (errno).
    pub(crate) fn get_dns_error(&self) -> i32 {
        us_connecting_socket_get_dns_error(self)
    }

    pub(crate) fn get_native_handle(&self) -> *mut c_void {
        us_connecting_socket_get_native_handle(self)
    }

    pub(crate) fn is_closed(&self) -> bool {
        us_connecting_socket_is_closed(self) == 1
    }

    pub(crate) fn is_shutdown(&self) -> bool {
        us_connecting_socket_is_shut_down(self) == 1
    }

    pub(crate) fn long_timeout(&self, seconds: c_uint) {
        us_connecting_socket_long_timeout(self, seconds)
    }

    pub(crate) fn shutdown(&self) {
        us_connecting_socket_shutdown(self)
    }

    pub(crate) fn shutdown_read(&self) {
        us_connecting_socket_shutdown_read(self)
    }

    pub(crate) fn timeout(&self, seconds: c_uint) {
        us_connecting_socket_timeout(self, seconds)
    }
}

// All shims take only a non-null `us_connecting_socket_t*` plus value types.
unsafe extern "C" {
    pub(crate) safe fn us_connecting_socket_close(s: &ConnectingSocket);
    pub(crate) safe fn us_connecting_socket_group(s: &ConnectingSocket) -> *mut SocketGroup;
    pub(crate) safe fn us_connecting_socket_kind(s: &ConnectingSocket) -> u8;
    pub(crate) safe fn us_connecting_socket_ext(s: &ConnectingSocket) -> *mut c_void;
    pub(crate) safe fn us_connecting_socket_get_error(s: &ConnectingSocket) -> i32;
    pub(crate) safe fn us_connecting_socket_get_dns_error(s: &ConnectingSocket) -> i32;
    pub(crate) safe fn us_connecting_socket_get_native_handle(s: &ConnectingSocket) -> *mut c_void;
    pub(crate) safe fn us_connecting_socket_is_closed(s: &ConnectingSocket) -> i32;
    pub(crate) safe fn us_connecting_socket_is_shut_down(s: &ConnectingSocket) -> i32;
    pub(crate) safe fn us_connecting_socket_long_timeout(s: &ConnectingSocket, seconds: c_uint);
    pub(crate) safe fn us_connecting_socket_shutdown(s: &ConnectingSocket);
    pub(crate) safe fn us_connecting_socket_shutdown_read(s: &ConnectingSocket);
    pub(crate) safe fn us_connecting_socket_timeout(s: &ConnectingSocket, seconds: c_uint);
}
