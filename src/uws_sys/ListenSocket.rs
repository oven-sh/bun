use core::ffi::{c_int, c_uint};

use bun_core::{CStrRef, Fd, ZStr};

use crate::{SslCtx, us_socket_t};

/// A uSockets listen socket, which starts with a `us_socket_t` and is freed like one.
#[repr(C)]
pub struct ListenSocket(us_socket_t);

bun_opaque::owned_handle! {
    pub OwnedListenSocket(ListenSocket) => us_listen_socket_close;
}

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

    /// Call before another process gets a duplicate of this socket (see `bsd_accept_socket`).
    pub fn set_shared(&self) {
        us_listen_socket_set_shared(self)
    }

    /// `ssl_ctx` is `SSL_CTX_up_ref`'d for the SNI node; the listener drops
    /// that ref on close, or when `hostname` is registered again.
    /// A connection that names `hostname` keeps the listener's verify mode.
    pub fn add_server_name(&self, hostname: &ZStr, ssl_ctx: &SslCtx) {
        us_listen_socket_add_server_name(self, hostname.into(), ssl_ctx, 0)
    }

    /// A connection that names `hostname` adds the verify mode of `ssl_ctx` to the listener's.
    pub(crate) fn add_server_name_with_client_auth(&self, hostname: &ZStr, ssl_ctx: &SslCtx) {
        us_listen_socket_add_server_name(self, hostname.into(), ssl_ctx, 1)
    }

    /// `protocols` is in wire format. See `us_listen_socket_set_alpn`.
    pub(crate) fn set_alpn(&self, protocols: &[u8], is_required: bool) {
        let (len, is_required) = (protocols.len() as c_uint, is_required.into());
        // SAFETY: it copies them.
        unsafe { us_listen_socket_set_alpn(self, protocols.as_ptr(), len, is_required) }
    }

    /// Makes `ctx` the default `SSL_CTX` for sockets accepted from now on.
    pub fn set_default_ssl_ctx(&self, ctx: &SslCtx) {
        us_listen_socket_set_default_ssl_ctx(self, ctx)
    }
}

unsafe extern "C" {
    fn us_listen_socket_close(ls: *mut ListenSocket);
    safe fn us_listen_socket_set_shared(ls: &ListenSocket);
    safe fn us_listen_socket_add_server_name(
        ls: &ListenSocket,
        hostname: CStrRef<'_>,
        ssl_ctx: &SslCtx,
        own_client_auth: c_int,
    );
    fn us_listen_socket_set_alpn(
        ls: &ListenSocket,
        protocols: *const u8,
        len: c_uint,
        required: c_int,
    );
    safe fn us_listen_socket_set_default_ssl_ctx(ls: &ListenSocket, ctx: &SslCtx);
}
