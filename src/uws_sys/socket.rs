//! High-level socket wrapper over `us_socket_t` / `ConnectingSocket` /
//! `UpgradedDuplex` / `WindowsNamedPipe`.
//!
//! THIS IS THE ONE CANONICAL IMPLEMENTATION. `bun_uws`
//! re-exports everything here; do NOT add a parallel `InternalSocket` /
//! `NewSocketHandler` in `bun_uws` again — the earlier "thin placeholder"
//! that grew full bodies there has been deleted.
//!
//! Shape: `InternalSocket` is a `Copy` tagged reference (passed by value
//! through the entire HTTP-client state machine), all
//! `NewSocketHandler` methods take `&self`, and the `#[cfg(windows)]` Pipe
//! split is owned exactly once by the `on_socket!` macro below.

use core::ffi::{c_uint, c_void};
use core::net::SocketAddr;

use bun_core::Fd;

#[cfg(windows)]
use crate::WindowsNamedPipe;
use crate::{
    CloseCode, ConnectingSocket, QueuedInput, UpgradedDuplex, us_bun_verify_error_t, us_socket_t,
};

bun_core::declare_scope!(uws, visible);

// ──────────────────────────────────────────────────────────────────────────
// CloseCode PascalCase aliases
// ──────────────────────────────────────────────────────────────────────────
// `bun_uws_sys::CloseCode` (us_socket_t.rs) keeps the snake-case variant
// names (`normal`/`failure`/`fast_shutdown`). The deleted `bun_uws::CloseKind`
// duplicate used PascalCase. Expose both spellings via associated consts so
// every existing call site (`CloseCode::Normal`, `CloseKind::Failure`, …)
// resolves against the one canonical `#[repr(i32)]` enum.
#[allow(non_upper_case_globals)]
impl CloseCode {
    pub const Normal: CloseCode = CloseCode::normal;
    pub const Failure: CloseCode = CloseCode::failure;
    pub const FastShutdown: CloseCode = CloseCode::fast_shutdown;
}

// ──────────────────────────────────────────────────────────────────────────
// InternalSocket
// ──────────────────────────────────────────────────────────────────────────

/// State of a single connection. An owner stores it in a [`crate::SocketCell`].
#[derive(Copy, Clone, Default)]
pub enum InternalSocket<'a> {
    Connected(&'a us_socket_t),
    Connecting(&'a ConnectingSocket),
    #[default]
    Detached,
    UpgradedDuplex(&'a UpgradedDuplex),
    #[cfg(windows)]
    Pipe(&'a WindowsNamedPipe),
}

// Variant + pointer-identity equality.
impl PartialEq for InternalSocket<'_> {
    fn eq(&self, other: &Self) -> bool {
        match (*self, *other) {
            (InternalSocket::Connected(a), InternalSocket::Connected(b)) => core::ptr::eq(a, b),
            (InternalSocket::Connecting(a), InternalSocket::Connecting(b)) => core::ptr::eq(a, b),
            (InternalSocket::Detached, InternalSocket::Detached) => true,
            (InternalSocket::UpgradedDuplex(a), InternalSocket::UpgradedDuplex(b)) => {
                core::ptr::eq(a, b)
            }
            #[cfg(windows)]
            (InternalSocket::Pipe(a), InternalSocket::Pipe(b)) => core::ptr::eq(a, b),
            _ => false,
        }
    }
}

impl<'a> InternalSocket<'a> {
    /// `Some` only for `.connected`.
    #[inline]
    pub fn get(&self) -> Option<&'a us_socket_t> {
        match *self {
            InternalSocket::Connected(s) => Some(s),
            _ => None,
        }
    }
    #[inline]
    pub fn is_detached(&self) -> bool {
        matches!(self, InternalSocket::Detached)
    }
    #[inline]
    pub(crate) fn is_named_pipe(&self) -> bool {
        #[cfg(windows)]
        return matches!(self, InternalSocket::Pipe(_));
        #[cfg(not(windows))]
        return false;
    }
}

/// Five-arm `match self.socket` with the `#[cfg(windows)]` Pipe split owned
/// exactly once. Each arm binds the handle (`$s` / `$c` / `$d` / `$p`)
/// so method bodies are one-liners and the per-arm `#[cfg]` noise lives here.
///
/// Arms not supplied default to: `connecting`/`detached` → `$det` expr;
/// `pipe` → `$det` on non-Windows (no payload), supplied body on Windows.
macro_rules! on_socket {
    (
        $sock:expr;
        connected $s:ident => $conn:expr,
        connecting $c:ident => $cing:expr,
        detached => $det:expr,
        duplex $d:ident => $dup:expr,
        pipe $p:ident => $pip:expr $(,)?
    ) => {
        match $sock {
            InternalSocket::Connected($s) => $conn,
            InternalSocket::Connecting($c) => $cing,
            InternalSocket::Detached => $det,
            InternalSocket::UpgradedDuplex($d) => $dup,
            #[cfg(windows)]
            InternalSocket::Pipe($p) => $pip,
        }
    };
    // Short form: connecting/detached/pipe-absent collapse to one default.
    (
        $sock:expr;
        connected $s:ident => $conn:expr,
        duplex $d:ident => $dup:expr,
        pipe $p:ident => $pip:expr,
        else => $det:expr $(,)?
    ) => {
        on_socket!($sock;
            connected $s => $conn,
            connecting _c => { let _ = _c; $det },
            detached => $det,
            duplex $d => $dup,
            pipe $p => $pip,
        )
    };
}

// ──────────────────────────────────────────────────────────────────────────
// NewSocketHandler<IS_SSL>
// ──────────────────────────────────────────────────────────────────────────

/// The const generic only
/// selects `*SSL` vs fd for `get_native_handle`; it is NOT forwarded to C —
/// TLS is per-socket there.
#[derive(Copy, Clone, Default)]
pub struct NewSocketHandler<'a, const IS_SSL: bool> {
    pub socket: InternalSocket<'a>,
}

pub type SocketTCP<'a> = NewSocketHandler<'a, false>;
pub type SocketTLS<'a> = NewSocketHandler<'a, true>;
/// Alias used by `http`, `ipc`, `websocket_client` — same type, less ceremony.
pub type SocketHandler<'a, const SSL: bool> = NewSocketHandler<'a, SSL>;

impl<'a, const IS_SSL: bool> NewSocketHandler<'a, IS_SSL> {
    #[inline]
    pub fn is_detached(&self) -> bool {
        self.socket.is_detached()
    }
    #[inline]
    pub fn is_named_pipe(&self) -> bool {
        self.socket.is_named_pipe()
    }

    // ── state queries ───────────────────────────────────────────────────────

    /// Write that also reports a fatal write error as a positive errno (0 =
    /// none); non-Connected sockets fall back to the plain write (no fatal signal).
    pub fn write_check_error(&self, data: &[u8]) -> (i32, i32) {
        on_socket!(self.socket;
            connected s => s.write_check_error(data),
            duplex d => (d.encode_and_write(data), 0),
            pipe p => (p.encode_and_write(data), 0),
            else => (0, 0),
        )
    }

    /// [`Self::write_check_error`] that reports an errno outside the would-block
    /// class the first time `send()` returns it, with no retry from a writable event.
    pub fn write_check_error_no_retry(&self, data: &[u8]) -> (i32, i32) {
        on_socket!(self.socket;
            connected s => s.write_check_error_no_retry(data),
            duplex d => (d.encode_and_write(data), 0),
            pipe p => (p.encode_and_write(data), 0),
            else => (0, 0),
        )
    }

    pub fn is_closed(&self) -> bool {
        on_socket!(self.socket;
            connected s => s.is_closed(),
            connecting c => c.is_closed(),
            detached => true,
            duplex d => d.is_closed(),
            pipe p => p.is_closed(),
        )
    }

    pub fn is_shutdown(&self) -> bool {
        on_socket!(self.socket;
            connected s => s.is_shutdown(),
            connecting c => c.is_shutdown(),
            detached => true,
            duplex d => d.is_shutdown(),
            pipe p => p.is_shutdown(),
        )
    }

    pub fn is_established(&self) -> bool {
        on_socket!(self.socket;
            connected s => s.is_established(),
            duplex d => d.is_established(),
            pipe p => p.is_established(),
            else => false,
        )
    }

    #[inline]
    pub fn is_closed_or_has_error(&self) -> bool {
        self.is_closed() || self.is_shutdown() || self.get_error() != 0
    }

    /// TLS sockets only. The kernel rejected a send of TLS records, so the error
    /// code of the close stands for the lost records, not for a failed read.
    pub fn ssl_send_rejected(&self) -> bool {
        on_socket!(self.socket;
            connected s => s.ssl_send_rejected(),
            duplex _d => false,
            pipe _p => false,
            else => false,
        )
    }

    /// What the read side holds right now, without waiting for the loop to
    /// poll. Transports the loop does not `recv()` report nothing queued.
    pub fn queued_input(&self) -> QueuedInput {
        on_socket!(self.socket;
            connected s => s.queued_input(),
            duplex _d => QueuedInput::None,
            pipe _p => QueuedInput::None,
            else => QueuedInput::None,
        )
    }

    pub fn get_verify_error(&self) -> us_bun_verify_error_t {
        on_socket!(self.socket;
            connected s => s.get_verify_error(),
            duplex d => d.ssl_error(),
            pipe p => p.ssl_error(),
            else => us_bun_verify_error_t::default(),
        )
    }

    pub fn get_error(&self) -> i32 {
        on_socket!(self.socket;
            connected s => s.get_error(),
            connecting c => c.get_error(),
            detached => 0,
            duplex d => d.ssl_error().error_no,
            pipe p => p.ssl_error().error_no,
        )
    }

    /// Raw `getaddrinfo(3)` return code for a pending connect whose name
    /// lookup failed; 0 otherwise (a connect failure past name resolution, or
    /// any non-connecting handle). A different namespace from
    /// [`Self::get_error`] (errno).
    pub fn dns_error(&self) -> i32 {
        match self.socket {
            InternalSocket::Connecting(c) => c.get_dns_error(),
            _ => 0,
        }
    }

    // ── lifecycle ───────────────────────────────────────────────────────────

    pub fn close(&self, code: CloseCode) {
        on_socket!(self.socket;
            connected s => s.close(code),
            connecting c => c.close(),
            detached => {},
            duplex d => d.close(),
            pipe p => p.close(),
        )
    }

    #[cfg(not(windows))]
    pub fn read_now(&self) {
        if let InternalSocket::Connected(s) = self.socket {
            s.read_now();
        }
    }

    /// Closes with a FIN before it returns; TLS sends close_notify but does not wait for the peer's, which `CloseCode::Normal` does.
    pub fn close_now(&self) {
        match self.socket {
            InternalSocket::Connected(s) => s.close_now(),
            _ => self.close(CloseCode::FastShutdown),
        }
    }

    /// The JS wrapper that owns this socket is being finalized: whatever the
    /// close below unwinds must not reach back into JS objects.
    pub fn prepare_for_finalize(&self) {
        on_socket!(self.socket;
            connected _s => {},
            connecting _c => {},
            detached => {},
            duplex d => d.abandon_js_side(),
            pipe _p => {},
        )
    }

    pub fn shutdown(&self) {
        on_socket!(self.socket;
            connected s => s.shutdown(),
            connecting c => c.shutdown(),
            detached => {},
            duplex d => d.shutdown(),
            pipe p => p.shutdown(),
        )
    }

    pub fn shutdown_read(&self) {
        on_socket!(self.socket;
            connected s => s.shutdown_read(),
            connecting c => c.shutdown_read(),
            detached => {},
            duplex d => d.shutdown_read(),
            pipe p => p.shutdown_read(),
        )
    }

    // ── I/O ─────────────────────────────────────────────────────────────────

    pub fn write(&self, data: &[u8]) -> i32 {
        on_socket!(self.socket;
            connected s => s.write(data),
            duplex d => d.encode_and_write(data),
            pipe p => p.encode_and_write(data),
            else => 0,
        )
    }

    /// Write `data` and pass `file_descriptor` over the socket via SCM_RIGHTS.
    /// POSIX-only — Windows IPC fd passing goes through pipes instead.
    ///
    /// LAYERING: takes the raw POSIX fd (`c_int`) rather than `bun_sys::Fd` —
    /// `bun_uws_sys` sits below `bun_sys`; callers extract `.native()` at the
    /// boundary.
    #[cfg(not(windows))]
    pub fn write_fd(&self, data: &[u8], file_descriptor: core::ffi::c_int) -> i32 {
        match self.socket {
            InternalSocket::Connected(s) => s.write_fd(data, Fd::from_native(file_descriptor)),
            // A duplex falls back to a plain write (the fd is silently dropped).
            InternalSocket::UpgradedDuplex(_) => self.write(data),
            InternalSocket::Connecting(_) | InternalSocket::Detached => 0,
        }
    }

    /// Vectored raw write: one writev on real sockets; sequential raw writes on
    /// transports without an fd (duplex/pipe). Plain-TCP callers only — raw
    /// writes bypass TLS framing.
    pub fn raw_writev(&self, iov: &[crate::UsIoVec<'_>]) -> i32 {
        on_socket!(self.socket;
            connected s => s.raw_writev(iov),
            duplex d => {
                let mut total: i32 = 0;
                for v in iov {
                    let slice = v.as_slice();
                    let w = d.raw_write(slice);
                    if w > 0 { total += w; }
                    if w < slice.len() as i32 { break; }
                }
                total
            },
            pipe p => {
                let mut total: i32 = 0;
                for v in iov {
                    let slice = v.as_slice();
                    let w = p.raw_write(slice);
                    if w > 0 { total += w; }
                    if w < slice.len() as i32 { break; }
                }
                total
            },
            else => 0,
        )
    }

    /// Bypass TLS — raw bytes to the fd even on a TLS socket.
    pub fn raw_write(&self, data: &[u8]) -> i32 {
        on_socket!(self.socket;
            connected s => s.raw_write(data),
            duplex d => d.raw_write(data),
            pipe p => p.raw_write(data),
            else => 0,
        )
    }

    pub fn flush(&self) {
        on_socket!(self.socket;
            connected s => s.flush(),
            duplex d => d.flush(),
            pipe p => p.flush(),
            else => {},
        )
    }

    // ── timeouts ────────────────────────────────────────────────────────────

    /// Splits >240s onto the minute-granularity long-timeout wheel.
    pub fn set_timeout(&self, seconds: c_uint) {
        on_socket!(self.socket;
            connected s => if seconds > 240 {
                s.set_timeout(0);
                s.set_long_timeout(seconds / 60);
            } else {
                s.set_timeout(seconds);
                s.set_long_timeout(0);
            },
            connecting c => if seconds > 240 {
                c.timeout(0);
                c.long_timeout(seconds / 60);
            } else {
                c.timeout(seconds);
                c.long_timeout(0);
            },
            detached => {},
            duplex d => d.set_timeout(seconds),
            pipe p => p.set_timeout(seconds),
        )
    }

    // ── flow control / sockopts ─────────────────────────────────────────────

    /// A connect that has not completed yet is left alone (like the
    /// `connecting` arm): the open re-arms reads, so latching a pause here
    /// would only make the next real `pause()` a no-op.
    pub fn pause_stream(&self) -> bool {
        on_socket!(self.socket;
            connected s => if s.is_established() { s.pause(); true } else { false },
            connecting _c => false,
            detached => true,
            duplex d => d.pause_stream(),
            pipe p => p.pause_stream(),
        )
    }

    pub fn resume_stream(&self) -> bool {
        on_socket!(self.socket;
            connected s => if s.is_established() { s.resume(); true } else { false },
            connecting _c => false,
            detached => true,
            duplex d => d.resume_stream(),
            pipe p => p.resume_stream(),
        )
    }

    pub fn set_no_delay(&self, enabled: bool) -> bool {
        match self.socket {
            InternalSocket::Connected(s) => {
                s.set_nodelay(enabled);
                true
            }
            _ => false,
        }
    }

    pub fn set_keep_alive(&self, enabled: bool, delay: u32) -> bool {
        match self.socket {
            InternalSocket::Connected(s) => s.set_keepalive(enabled, delay) == 0,
            _ => false,
        }
    }

    /// Set the IP type-of-service. Returns 0 on success or a negative errno;
    /// non-TCP sockets (pipes, duplexes, not-yet-connected) report -EBADF (-9)
    /// the way Node's no-handle fallback does.
    pub fn set_tos(&self, tos: i32) -> i32 {
        match self.socket {
            InternalSocket::Connected(s) => s.set_tos(tos),
            _ => -9,
        }
    }

    /// Get the IP type-of-service (>= 0) or a negative errno.
    pub fn get_tos(&self) -> i32 {
        match self.socket {
            InternalSocket::Connected(s) => s.get_tos(),
            _ => -9,
        }
    }

    /// Resume a handshake suspended by an asynchronous SNICallback.
    pub fn sni_resolve(&self, ctx: Option<bun_boringssl_sys::OwnedSslCtx>, error: bool) {
        if let InternalSocket::Connected(s) = self.socket {
            s.sni_resolve(ctx, error);
        }
    }

    // ── TLS ─────────────────────────────────────────────────────────────────

    /// Refuse a bad server chain during the handshake, before the client
    /// certificate goes out. Client-only; call it before the handshake is driven.
    pub fn set_inline_reject(&self) {
        match self.socket {
            InternalSocket::Connected(s) => s.set_inline_reject(),
            InternalSocket::UpgradedDuplex(d) => d.set_inline_reject(),
            #[cfg(windows)]
            InternalSocket::Pipe(p) => p.set_inline_reject(),
            _ => {}
        }
    }

    /// Drop the handshake flight that usockets holds across the handshake callback.
    pub fn release_held_flight(&self) {
        if let InternalSocket::Connected(s) = self.socket {
            s.release_held_flight();
        }
    }

    /// A shutdown before the first handshake step sends its FIN after that step.
    pub fn set_first_flight_before_fin(&self) {
        if let InternalSocket::Connected(s) = self.socket {
            s.set_first_flight_before_fin();
        }
    }

    /// The session an SSLWrapper-backed socket got last from the new-session callback, borrowed.
    pub fn wrapper_latest_session(&self) -> *mut bun_boringssl_sys::SSL_SESSION {
        match self.socket {
            InternalSocket::UpgradedDuplex(d) => d.latest_session(),
            #[cfg(windows)]
            InternalSocket::Pipe(p) => p.latest_session(),
            _ => core::ptr::null_mut(),
        }
    }

    /// `SSL*` if this is a TLS socket, else `None`.
    #[inline]
    pub fn ssl(&self) -> Option<*mut bun_boringssl_sys::SSL> {
        // A connecting socket has no `SSL` yet (its native handle is a
        // sentinel, not a pointer).
        if !IS_SSL || matches!(self.socket, InternalSocket::Connecting(_)) {
            return None;
        }
        self.get_native_handle().map(|h| h.cast())
    }

    /// SAFETY: the socket is detached, connecting, or open with TLS attached. The borrow is last used before it closes or anything else touches its `SSL`.
    #[inline]
    pub unsafe fn ssl_mut<'b>(&self) -> Option<&'b mut bun_boringssl_sys::SSL> {
        // SAFETY: fn contract; every transport reports a null handle as `None`.
        self.ssl().map(|ssl| unsafe { &mut *ssl })
    }

    /// `*SSL` when `IS_SSL`, raw fd-as-ptr otherwise. Type-erased to
    /// `*mut c_void` here because const-generic type dispatch
    /// (`NativeSocketHandleType(is_ssl)`) is unsupported in stable Rust;
    /// callers `cast()` immediately anyway.
    pub fn get_native_handle(&self) -> Option<*mut c_void> {
        match self.socket {
            InternalSocket::Connected(s) => s.get_native_handle(),
            InternalSocket::Connecting(s) => {
                let h = s.get_native_handle();
                if h.is_null() { None } else { Some(h) }
            }
            InternalSocket::UpgradedDuplex(s) if IS_SSL => s.ssl().map(|p| p.cast()),
            InternalSocket::UpgradedDuplex(_) => None,
            #[cfg(windows)]
            InternalSocket::Pipe(s) if IS_SSL => s.ssl().map(|p| p.cast()),
            #[cfg(windows)]
            InternalSocket::Pipe(_) => None,
            InternalSocket::Detached => None,
        }
    }

    // ── ext / fd ────────────────────────────────────────────────────────────

    /// Typed ext storage. `None` for non-uSockets transports.
    pub fn ext<T>(&self) -> Option<*mut T> {
        match self.socket {
            InternalSocket::Connected(s) => Some(s.ext_ptr()),
            InternalSocket::Connecting(s) => Some(s.ext_ptr()),
            _ => None,
        }
    }

    /// Underlying fd. Same fd regardless of TLS — read directly off the poll.
    #[inline]
    pub fn fd(&self) -> Fd {
        match self.socket {
            InternalSocket::Connected(s) => s.get_fd(),
            _ => Fd::INVALID,
        }
    }

    pub fn local_port(&self) -> Option<u16> {
        match self.socket {
            InternalSocket::Connected(s) => s.local_port(),
            _ => None,
        }
    }

    pub fn remote_port(&self) -> Option<u16> {
        match self.socket {
            InternalSocket::Connected(s) => s.remote_port(),
            _ => None,
        }
    }

    pub fn local_address<'b>(&self, buf: &'b mut [u8]) -> Option<&'b [u8]> {
        match self.socket {
            // getsockname() can fail (EBADF/ENOTCONN/…) on a socket the OS
            // closed or reset underneath us; callers treat that as "no address".
            InternalSocket::Connected(s) => s.local_address(buf).ok(),
            _ => None,
        }
    }

    pub fn remote_address<'b>(&self, buf: &'b mut [u8]) -> Option<&'b [u8]> {
        match self.socket {
            InternalSocket::Connected(s) => s.remote_address(buf).ok(),
            _ => None,
        }
    }

    pub fn local_endpoint(&self) -> Option<SocketAddr> {
        match self.socket {
            InternalSocket::Connected(s) => s.local_endpoint(),
            _ => None,
        }
    }

    pub fn remote_endpoint(&self) -> Option<SocketAddr> {
        match self.socket {
            InternalSocket::Connected(s) => s.remote_endpoint(),
            _ => None,
        }
    }

    pub fn mark_needs_more_for_sendfile(&self) {
        const { assert!(!IS_SSL, "SSL sockets do not support sendfile yet") };
        if let InternalSocket::Connected(s) = self.socket {
            s.send_file_needs_more();
        }
    }

    // ── constructors ────────────────────────────────────────────────────────

    #[inline]
    pub fn from(socket: &'a us_socket_t) -> Self {
        Self {
            socket: InternalSocket::Connected(socket),
        }
    }
    #[inline]
    pub fn from_connecting(connecting: &'a ConnectingSocket) -> Self {
        Self {
            socket: InternalSocket::Connecting(connecting),
        }
    }
    #[inline]
    pub fn from_any(socket: InternalSocket<'a>) -> Self {
        Self { socket }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// AnySocket
// ──────────────────────────────────────────────────────────────────────────

/// TODO: rename to ConnectedSocket
#[derive(Copy, Clone)]
pub enum AnySocket<'a> {
    SocketTcp(SocketTCP<'a>),
    SocketTls(SocketTLS<'a>),
}

impl Default for AnySocket<'_> {
    fn default() -> Self {
        Self::SocketTcp(SocketTCP::default())
    }
}

impl<'a, const SSL: bool> From<NewSocketHandler<'a, SSL>> for AnySocket<'a> {
    fn from(s: NewSocketHandler<'a, SSL>) -> Self {
        match SSL {
            true => Self::SocketTls(SocketTLS::from_any(s.socket)),
            false => Self::SocketTcp(SocketTCP::from_any(s.socket)),
        }
    }
}

impl<'a, const SSL: bool> TryFrom<AnySocket<'a>> for NewSocketHandler<'a, SSL> {
    type Error = ();
    fn try_from(s: AnySocket<'a>) -> Result<Self, ()> {
        let is_ssl = matches!(s, AnySocket::SocketTls(_));
        (is_ssl == SSL)
            .then(|| Self::from_any(*s.socket()))
            .ok_or(())
    }
}

/// Stamp out `AnySocket::$m` as a two-arm forward to `NewSocketHandler<SSL>::$m`.
macro_rules! any_socket_forward {
    ($( fn $name:ident(&self $(, $arg:ident : $ty:ty)* ) $(-> $ret:ty)? ; )*) => {$(
        #[inline]
        pub fn $name(&self $(, $arg: $ty)*) $(-> $ret)? {
            match self {
                AnySocket::SocketTcp(s) => s.$name($($arg),*),
                AnySocket::SocketTls(s) => s.$name($($arg),*),
            }
        }
    )*};
}

impl<'a> AnySocket<'a> {
    #[inline]
    pub fn socket(&self) -> &InternalSocket<'a> {
        match self {
            AnySocket::SocketTcp(s) => &s.socket,
            AnySocket::SocketTls(s) => &s.socket,
        }
    }

    pub fn as_tls(&self) -> Option<&SocketTLS<'a>> {
        match self {
            AnySocket::SocketTcp(_) => None,
            AnySocket::SocketTls(s) => Some(s),
        }
    }

    any_socket_forward! {
        fn is_closed(&self) -> bool;
        fn is_shutdown(&self) -> bool;
        fn is_established(&self) -> bool;
        fn close(&self, code: CloseCode);
        fn close_now(&self);
        fn write(&self, data: &[u8]) -> i32;
        fn set_timeout(&self, seconds: c_uint);
        fn shutdown(&self);
        fn shutdown_read(&self);
        fn local_port(&self) -> Option<u16>;
    }
}
