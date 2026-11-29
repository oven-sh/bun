use core::ffi::c_int;

use bun_boringssl_sys::OwnedSslCtx;
use bun_core::{CStrRef, Fd, ZStr};

use crate::{LIBUS_SOCKET_DESCRIPTOR, SslCtx, us_socket_t};

/// A uSockets listen socket, which starts with a `us_socket_t` and is freed like one.
#[repr(C)]
pub struct ListenSocket(us_socket_t);

bun_opaque::owned_handle! {
    pub OwnedListenSocket(ListenSocket) => us_listen_socket_close;
}

impl OwnedListenSocket {
    /// SAFETY: `socket` is from an app's listen callback, and this drops before the loop frees it.
    pub unsafe fn from_raw(socket: *mut ListenSocket) -> Option<Self> {
        core::ptr::NonNull::new(socket).map(Self)
    }
}

type ServerNameCallback = extern "C" fn(
    Option<&ListenSocket>,
    CStrRef<'_>,
    Option<&mut c_int>,
    Option<&us_socket_t>,
) -> Option<OwnedSslCtx>;

impl ListenSocket {
    pub fn get_local_address<'a>(&self, buf: &'a mut [u8]) -> Result<&'a [u8], crate::Error> {
        self.0.local_address(buf)
    }

    pub fn get_local_port(&self) -> Option<u16> {
        self.0.local_port()
    }

    pub fn fd(&self) -> Fd {
        self.0.get_fd()
    }

    pub fn remote_address<'a>(&self, buf: &'a mut [u8]) -> Option<&'a [u8]> {
        self.0.remote_address(buf).ok()
    }

    /// Adopt an already-connected fd as if this listener had accepted it.
    /// Returns false if it could not be registered (the fd is then closed).
    pub fn adopt_fd(&self, fd: LIBUS_SOCKET_DESCRIPTOR) -> bool {
        us_listen_socket_adopt_fd(self, fd) == 0
    }

    /// Call before another process gets a duplicate of this socket (see `bsd_accept_socket`).
    pub fn set_shared(&self) {
        us_listen_socket_set_shared(self)
    }

    /// `ssl_ctx` is `SSL_CTX_up_ref`'d for the SNI node; the listener drops
    /// that ref on close, or when `hostname` is registered again.
    pub fn add_server_name(&self, hostname: &ZStr, ssl_ctx: &SslCtx) {
        us_listen_socket_add_server_name(self, hostname.into(), ssl_ctx)
    }

    /// Makes `ctx` the default `SSL_CTX` for sockets accepted from now on.
    pub fn set_default_ssl_ctx(&self, ctx: &SslCtx) {
        us_listen_socket_set_default_ssl_ctx(self, ctx)
    }

    /// `cb` receives no `ListenSocket` once this listen socket closed.
    pub fn on_server_name(&self, cb: ServerNameCallback) {
        us_listen_socket_on_server_name(self, cb)
    }
}

unsafe extern "C" {
    fn us_listen_socket_close(ls: *mut ListenSocket);
    safe fn us_listen_socket_adopt_fd(ls: &ListenSocket, fd: LIBUS_SOCKET_DESCRIPTOR) -> c_int;
    safe fn us_listen_socket_set_shared(ls: &ListenSocket);
    safe fn us_listen_socket_add_server_name(
        ls: &ListenSocket,
        hostname: CStrRef<'_>,
        ssl_ctx: &SslCtx,
    );
    safe fn us_listen_socket_set_default_ssl_ctx(ls: &ListenSocket, ctx: &SslCtx);
    safe fn us_listen_socket_on_server_name(ls: &ListenSocket, cb: ServerNameCallback);
}
