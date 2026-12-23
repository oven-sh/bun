//! High-level socket wrapper over `us_socket_t` / `ConnectingSocket` /
//! [`Transport`].
//!
//! THIS IS THE ONE CANONICAL IMPLEMENTATION. `bun_uws`
//! re-exports everything here; do NOT add a parallel `InternalSocket` /
//! `NewSocketHandler` in `bun_uws` again — the earlier "thin placeholder"
//! that grew full bodies there has been deleted.
//!
//! Shape: `InternalSocket` is a `Copy` tagged reference, passed by value, and all `NewSocketHandler` methods take `&self`.

use core::cell::Cell;
#[cfg(not(windows))]
use core::ffi::c_int;
use core::ffi::{c_uint, c_void};
use core::mem::size_of;
use core::net::SocketAddr;
use core::ptr::NonNull;

use bun_core::Fd;

use crate::{
    CloseCode, ConnectingSocket, QueuedInput, SniAnswer, us_bun_verify_error_t, us_socket_t,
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
    /// A node:http server connection while uWS still owes HTTP on it. Its group, kind and ext are uWS's.
    UwsHttp(&'a us_socket_t),
    Connecting(&'a ConnectingSocket),
    #[default]
    Detached,
    Transport(&'a TransportHandle),
}

const _: () = assert!(size_of::<InternalSocket<'_>>() == 2 * size_of::<usize>());

/// A field of every [`Transport`]: the wide pointer to the transport it sits in. A socket handle points here, which keeps it at two words.
#[derive(Default)]
pub struct TransportHandle(Cell<Option<NonNull<dyn Transport>>>);

impl TransportHandle {
    /// SAFETY: `transport` is the heap allocation that holds `self`.
    pub unsafe fn set(&self, transport: *mut dyn Transport) {
        self.0.set(NonNull::new(transport));
    }

    #[inline(always)]
    fn get(&self) -> &dyn Transport {
        // SAFETY: the contract of `set`.
        unsafe { self.0.get().unwrap().as_ref() }
    }
}

/// What a socket handle drives when it isn't a `us_socket_t`: TLS over a JS stream, a Windows named pipe, a pipe descriptor. `bun_runtime::socket` has the implementors.
pub trait Transport {
    fn is_closed(&self) -> bool;
    fn is_established(&self) -> bool {
        !self.is_closed()
    }
    fn is_shutdown(&self) -> bool;
    /// Returns the bytes taken and the errno of a write that failed for good. Fewer bytes with no errno owe the owner one `on_writable`.
    fn write(&self, data: &[u8]) -> (i32, i32);
    /// Writes below the TLS layer, if there is one.
    fn raw_write(&self, data: &[u8]) -> i32;
    fn shutdown(&self);
    fn close(&self);
    fn pause_stream(&self) -> bool;
    fn resume_stream(&self) -> bool;
    fn shutdown_read(&self) {}
    fn flush(&self) {}
    fn set_timeout(&self, _seconds: c_uint) {}
    fn ssl(&self) -> Option<*mut bun_boringssl_sys::SSL> {
        None
    }
    fn fd(&self) -> Fd {
        Fd::INVALID
    }
    /// See [`NewSocketHandler::reject_send`]. The close comes from the event loop, never from inside this call.
    fn reject_send(&self, _error: i32) {}
    fn rejected_send_error(&self) -> i32 {
        0
    }
    /// See [`NewSocketHandler::prepare_for_finalize`].
    fn abandon_js_side(&self) {}
    /// Whether a write runs user JS before it returns.
    fn write_runs_js(&self) -> bool {
        false
    }
}

// Variant + pointer-identity equality.
impl PartialEq for InternalSocket<'_> {
    fn eq(&self, other: &Self) -> bool {
        match (*self, *other) {
            (InternalSocket::Connected(a), InternalSocket::Connected(b)) => core::ptr::eq(a, b),
            (InternalSocket::UwsHttp(a), InternalSocket::UwsHttp(b)) => core::ptr::eq(a, b),
            (InternalSocket::Connecting(a), InternalSocket::Connecting(b)) => core::ptr::eq(a, b),
            (InternalSocket::Detached, InternalSocket::Detached) => true,
            (InternalSocket::Transport(a), InternalSocket::Transport(b)) => core::ptr::eq(a, b),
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
}

/// `InternalSocket::UwsHttp`: a write queues behind the HTTP response in uWS's buffer, and the FIN and the close wait for that buffer.
mod uws_http {
    use super::us_socket_t;
    unsafe extern "C" {
        fn Bun__NodeHTTPServerSocket__write(
            s: &us_socket_t,
            ssl: bool,
            data: *const u8,
            len: usize,
        );
        pub(super) safe fn Bun__NodeHTTPServerSocket__shutdown(s: &us_socket_t, ssl: bool);
        pub(super) safe fn Bun__NodeHTTPServerSocket__close(s: &us_socket_t, ssl: bool, code: i32);
        pub(super) safe fn Bun__NodeHTTPServerSocket__setReadsPaused(
            s: &us_socket_t,
            ssl: bool,
            paused: bool,
        );
        pub(super) safe fn Bun__NodeHTTPServerSocket__hasUnsentBytes(
            s: &us_socket_t,
            ssl: bool,
        ) -> bool;
    }
    pub(super) fn write(s: &us_socket_t, ssl: bool, data: &[u8]) -> i32 {
        let taken = data.len().min(i32::MAX as usize);
        // SAFETY: `s` is the socket of an `InternalSocket::UwsHttp`, and `data` is valid for `taken` bytes.
        unsafe { Bun__NodeHTTPServerSocket__write(s, ssl, data.as_ptr(), taken) };
        taken as i32
    }
}

/// `match self.socket` with each arm bound to the deref'd payload, so method bodies are one-liners.
macro_rules! on_socket {
    (
        $sock:expr;
        connected $s:ident => $conn:expr,
        connecting $c:ident => $cing:expr,
        detached => $det:expr,
        transport $t:ident => $tra:expr $(,)?
    ) => {
        match $sock {
            InternalSocket::Connected($s) | InternalSocket::UwsHttp($s) => $conn,
            InternalSocket::Connecting($c) => $cing,
            InternalSocket::Detached => $det,
            InternalSocket::Transport(__t) => { let $t = __t.get(); $tra }
        }
    };
    // Short form: connecting/detached collapse to one default.
    (
        $sock:expr;
        connected $s:ident => $conn:expr,
        transport $t:ident => $tra:expr,
        else => $det:expr $(,)?
    ) => {
        on_socket!($sock;
            connected $s => $conn,
            connecting _c => { let _ = _c; $det },
            detached => $det,
            transport $t => $tra,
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
    /// No `us_socket_t`, so no descriptor that TLS could adopt.
    #[inline]
    pub fn is_transport(&self) -> bool {
        matches!(self.socket, InternalSocket::Transport(_))
    }
    pub fn write_runs_js(&self) -> bool {
        matches!(self.socket, InternalSocket::Transport(t) if t.get().write_runs_js())
    }

    // ── state queries ───────────────────────────────────────────────────────

    /// Write that also reports a fatal write error as a positive errno (0 = none).
    pub fn write_check_error(&self, data: &[u8]) -> (i32, i32) {
        if let InternalSocket::UwsHttp(s) = self.socket {
            return (uws_http::write(s, IS_SSL, data), 0);
        }
        on_socket!(self.socket;
            connected s => s.write_check_error(data),
            transport t => t.write(data),
            else => (0, 0),
        )
    }

    pub fn is_closed(&self) -> bool {
        on_socket!(self.socket;
            connected s => s.is_closed(),
            connecting c => c.is_closed(),
            detached => true,
            transport t => t.is_closed(),
        )
    }

    pub fn is_shutdown(&self) -> bool {
        on_socket!(self.socket;
            connected s => s.is_shutdown(),
            connecting c => c.is_shutdown(),
            detached => true,
            transport t => t.is_shutdown(),
        )
    }

    pub fn is_established(&self) -> bool {
        on_socket!(self.socket;
            connected s => s.is_established(),
            transport t => t.is_established(),
            else => false,
        )
    }

    #[inline]
    pub fn is_closed_or_has_error(&self) -> bool {
        self.is_closed() || self.is_shutdown() || self.get_error() != 0
    }

    /// Returns true if bytes that `write` already counted as written still wait in user space for the kernel: TLS records, or all that uWS buffers for a node:http connection.
    pub fn ssl_spill_pending(&self) -> bool {
        if let InternalSocket::UwsHttp(s) = self.socket {
            return uws_http::Bun__NodeHTTPServerSocket__hasUnsentBytes(s, IS_SSL);
        }
        self.ssl_spill_len() > 0
    }

    /// How many bytes of sealed TLS records wait in user space for the kernel.
    pub fn ssl_spill_len(&self) -> u32 {
        on_socket!(self.socket;
            connected s => s.ssl_spill_pending(),
            transport _t => 0,
            else => 0,
        )
    }

    /// Gives up on a send that `write_check_error` failed with `error`: no more writes, and once the peer's bytes are read the loop closes the socket. `rejected_send_error()` answers `error` from then on.
    pub fn reject_send(&self, error: i32) {
        on_socket!(self.socket;
            connected s => s.reject_send(error),
            transport t => t.reject_send(error),
            else => {},
        )
    }

    /// The error of a rejected send, in usockets' numbering, or 0.
    pub fn rejected_send_error(&self) -> i32 {
        on_socket!(self.socket;
            connected s => s.rejected_send_error(),
            transport t => t.rejected_send_error(),
            else => 0,
        )
    }

    /// Over TCP: whether unread input would make a close a reset, which loses what the kernel has yet to send.
    pub fn close_would_drop_output(&self) -> bool {
        matches!(self.socket, InternalSocket::Connected(s) if s.close_would_drop_output())
    }

    /// What the read side holds right now, without waiting for the loop to
    /// poll. Transports the loop does not `recv()` report nothing queued.
    pub fn queued_input(&self) -> QueuedInput {
        on_socket!(self.socket;
            connected s => s.queued_input(),
            transport _t => QueuedInput::None,
            else => QueuedInput::None,
        )
    }

    pub fn get_verify_error(&self) -> us_bun_verify_error_t<'static> {
        self.with_open_ssl(crate::ssl::us_ssl_socket_verify_error_from_ssl)
            .unwrap_or_default()
    }

    pub fn get_error(&self) -> i32 {
        on_socket!(self.socket;
            connected s => s.get_error(),
            connecting c => c.get_error(),
            detached => 0,
            transport _t => 0,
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
        if let InternalSocket::UwsHttp(s) = self.socket {
            return uws_http::Bun__NodeHTTPServerSocket__close(s, IS_SSL, code as i32);
        }
        on_socket!(self.socket;
            connected s => s.close(code),
            connecting c => c.close(),
            detached => {},
            transport t => {
                // Deliver no data behind a forceful close.
                if IS_SSL && code != CloseCode::Normal {
                    t.shutdown_read();
                }
                t.close()
            },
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

    /// `CloseCode::Failure` with a FIN ahead of the reset where possible: see `us_socket_close_fin_then_reset`.
    pub fn close_fin_then_reset(&self) {
        match self.socket {
            InternalSocket::Connected(s) => s.close_fin_then_reset(),
            _ => self.close(CloseCode::Failure),
        }
    }

    /// `CloseCode::Normal` that waits for the peer's FIN over plain TCP too: see `us_socket_close_lingering`.
    pub fn close_lingering(&self) {
        match self.socket {
            InternalSocket::Connected(s) => s.close_lingering(),
            _ => self.close(CloseCode::Normal),
        }
    }

    /// The JS wrapper that owns this socket is being finalized: whatever the
    /// close below unwinds must not reach back into JS objects.
    pub fn prepare_for_finalize(&self) {
        on_socket!(self.socket;
            connected _s => {},
            connecting _c => {},
            detached => {},
            transport t => t.abandon_js_side(),
        )
    }

    pub fn shutdown(&self) {
        if let InternalSocket::UwsHttp(s) = self.socket {
            return uws_http::Bun__NodeHTTPServerSocket__shutdown(s, IS_SSL);
        }
        on_socket!(self.socket;
            connected s => s.shutdown(),
            connecting c => c.shutdown(),
            detached => {},
            transport t => t.shutdown(),
        )
    }

    pub fn shutdown_read(&self) {
        on_socket!(self.socket;
            connected s => s.shutdown_read(),
            connecting c => c.shutdown_read(),
            detached => {},
            transport t => t.shutdown_read(),
        )
    }

    // ── I/O ─────────────────────────────────────────────────────────────────

    pub fn write(&self, data: &[u8]) -> i32 {
        if let InternalSocket::UwsHttp(s) = self.socket {
            return uws_http::write(s, IS_SSL, data);
        }
        on_socket!(self.socket;
            connected s => s.write(data),
            transport t => t.write(data).0,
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
    pub fn write_fd(&self, data: &[u8], file_descriptor: c_int) -> i32 {
        match self.socket {
            InternalSocket::Connected(s) => s.write_fd(data, Fd::from_native(file_descriptor)),
            // Falls back to a plain write (the fd is silently dropped).
            InternalSocket::Transport(_) | InternalSocket::UwsHttp(_) => self.write(data),
            InternalSocket::Connecting(_) | InternalSocket::Detached => 0,
        }
    }

    /// Vectored raw write: one writev on real sockets; sequential raw writes on
    /// a [`Transport`]. Plain-TCP callers only — raw
    /// writes bypass TLS framing.
    pub fn raw_writev(&self, iov: &[crate::UsIoVec<'_>]) -> i32 {
        on_socket!(self.socket;
            connected s => s.raw_writev(iov),
            transport t => {
                let mut total: i32 = 0;
                for v in iov {
                    let slice = v.as_slice();
                    let w = t.raw_write(slice);
                    if w > 0 { total += w; }
                    if w < slice.len() as i32 { break; }
                }
                total
            },
            else => 0,
        )
    }

    /// See `us_socket_write_plaintext`.
    pub fn write_plaintext(&self, data: &[u8]) -> i32 {
        const CLOSED: i32 = -1;
        const CANNOT_WAIT: i32 = -2;
        let Ok(length) = i32::try_from(data.len()) else {
            return CANNOT_WAIT;
        };
        on_socket!(self.socket;
            connected s => s.write_plaintext(data),
            transport t => if t.raw_write(data) == length { length } else { CANNOT_WAIT },
            else => CLOSED,
        )
    }

    /// Bypass TLS — raw bytes to the fd even on a TLS socket.
    pub fn raw_write(&self, data: &[u8]) -> i32 {
        on_socket!(self.socket;
            connected s => s.raw_write(data),
            transport t => t.raw_write(data),
            else => 0,
        )
    }

    pub fn flush(&self) {
        on_socket!(self.socket;
            connected s => s.flush(),
            transport t => t.flush(),
            else => {},
        )
    }

    // ── timeouts ────────────────────────────────────────────────────────────

    /// Fires `on_timeout` once, at the first 4 s sweep after `seconds` have passed. 0 disarms.
    pub fn set_timeout(&self, seconds: c_uint) {
        // The timer of a connection that uWS owns is uWS's.
        if matches!(self.socket, InternalSocket::UwsHttp(_)) {
            return;
        }
        on_socket!(self.socket;
            connected s => s.set_timeout(seconds),
            connecting c => c.timeout(seconds),
            detached => {},
            transport t => t.set_timeout(seconds),
        )
    }

    // ── flow control / sockopts ─────────────────────────────────────────────

    /// A connect that has not completed yet is left alone (like the
    /// `connecting` arm): the open re-arms reads, so latching a pause here
    /// would only make the next real `pause()` a no-op.
    pub fn pause_stream(&self) -> bool {
        if let InternalSocket::UwsHttp(s) = self.socket {
            uws_http::Bun__NodeHTTPServerSocket__setReadsPaused(s, IS_SSL, true);
            return true;
        }
        on_socket!(self.socket;
            connected s => if s.is_established() { s.pause(); true } else { false },
            connecting _c => false,
            detached => true,
            transport t => t.pause_stream(),
        )
    }

    pub fn resume_stream(&self) -> bool {
        if let InternalSocket::UwsHttp(s) = self.socket {
            uws_http::Bun__NodeHTTPServerSocket__setReadsPaused(s, IS_SSL, false);
            return true;
        }
        on_socket!(self.socket;
            connected s => if s.is_established() { s.resume(); true } else { false },
            connecting _c => false,
            detached => true,
            transport t => t.resume_stream(),
        )
    }

    pub fn set_no_delay(&self, enabled: bool) -> bool {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => {
                s.set_nodelay(enabled);
                true
            }
            _ => false,
        }
    }

    pub fn set_keep_alive(&self, enabled: bool, delay: u32) -> bool {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => {
                s.set_keepalive(enabled, delay) == 0
            }
            _ => false,
        }
    }

    /// The seconds between keep-alive probes, and how many can go unanswered. 0 leaves one as it is.
    pub fn set_keep_alive_probes(&self, interval: u32, count: u32) -> bool {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => {
                s.set_keepalive_probes(interval, count) == 0
            }
            _ => false,
        }
    }

    /// Set the IP type-of-service. Returns 0 on success or a negative errno;
    /// non-TCP sockets (pipes, duplexes, not-yet-connected) report -EBADF (-9)
    /// the way Node's no-handle fallback does.
    pub fn set_tos(&self, tos: i32) -> i32 {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.set_tos(tos),
            _ => -9,
        }
    }

    /// Get the IP type-of-service (>= 0) or a negative errno.
    pub fn get_tos(&self) -> i32 {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.get_tos(),
            _ => -9,
        }
    }

    /// Resume a handshake suspended by an asynchronous SNICallback.
    pub fn sni_resolve(&self, answer: SniAnswer) {
        if let InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) = self.socket {
            return s.sni_resolve(answer);
        }
        let (ctx, error) = answer.into_ffi();
        let waited = self.with_open_ssl(|ssl| crate::ssl::us_ssl_sni_resolve(ssl, ctx, error));
        if waited.is_some_and(|waited| waited != 0) {
            // Drives the handshake again.
            self.flush();
        }
    }

    // ── TLS ─────────────────────────────────────────────────────────────────

    /// Refuse a bad server chain during the handshake, before the client
    /// certificate goes out. Client-only; call it before the handshake is driven.
    pub fn set_inline_reject(&self) {
        self.with_open_ssl(crate::ssl::us_ssl_set_inline_reject);
    }

    /// Drop the handshake flight that usockets holds across the handshake callback.
    pub fn release_held_flight(&self) {
        if let InternalSocket::Connected(s) = self.socket {
            s.release_held_flight();
        }
    }

    /// Drop unread input, which would turn a close into a reset.
    pub fn discard_input(&self) {
        if let InternalSocket::Connected(s) = self.socket {
            s.discard_input();
        }
    }

    /// See `us_socket_set_owner_holds_tail`.
    pub fn set_owner_holds_tail(&self) {
        if let InternalSocket::Connected(s) = self.socket {
            s.set_owner_holds_tail();
        }
    }

    /// A shutdown before the first handshake step sends its FIN after that step.
    pub fn set_first_flight_before_fin(&self) {
        if let InternalSocket::Connected(s) = self.socket {
            s.set_first_flight_before_fin();
        }
    }

    /// A short TLS record ends an `on_data`.
    pub fn set_splits_short_records(&self, splits: bool) {
        if let InternalSocket::Connected(s) = self.socket {
            s.set_splits_short_records(splits);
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

    /// For an `f` that neither closes the socket nor runs script.
    fn with_open_ssl<R>(&self, f: impl FnOnce(&bun_boringssl_sys::SSL) -> R) -> Option<R> {
        let ssl = self.ssl().filter(|_| !self.is_closed())?;
        // SAFETY: an open TLS socket has its `SSL`.
        Some(f(unsafe { &*ssl }))
    }

    /// `*SSL` when `IS_SSL`, raw fd-as-ptr otherwise. Type-erased to
    /// `*mut c_void` here because const-generic type dispatch
    /// (`NativeSocketHandleType(is_ssl)`) is unsupported in stable Rust;
    /// callers `cast()` immediately anyway.
    pub fn get_native_handle(&self) -> Option<*mut c_void> {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.get_native_handle(),
            InternalSocket::Connecting(s) => {
                let h = s.get_native_handle();
                if h.is_null() { None } else { Some(h) }
            }
            InternalSocket::Transport(t) => t.get().ssl().map(|p| p.cast()),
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
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.get_fd(),
            InternalSocket::Transport(t) => t.get().fd(),
            _ => Fd::INVALID,
        }
    }

    pub fn local_port(&self) -> Option<u16> {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.local_port(),
            _ => None,
        }
    }

    pub fn remote_port(&self) -> Option<u16> {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.remote_port(),
            _ => None,
        }
    }

    pub fn local_address<'b>(&self, buf: &'b mut [u8]) -> Option<&'b [u8]> {
        match self.socket {
            // getsockname() can fail (EBADF/ENOTCONN/…) on a socket the OS
            // closed or reset underneath us; callers treat that as "no address".
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.local_address(buf).ok(),
            _ => None,
        }
    }

    pub fn remote_address<'b>(&self, buf: &'b mut [u8]) -> Option<&'b [u8]> {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.remote_address(buf).ok(),
            _ => None,
        }
    }

    pub fn local_endpoint(&self) -> Option<SocketAddr> {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.local_endpoint(),
            _ => None,
        }
    }

    pub fn remote_endpoint(&self) -> Option<SocketAddr> {
        match self.socket {
            InternalSocket::Connected(s) | InternalSocket::UwsHttp(s) => s.remote_endpoint(),
            _ => None,
        }
    }

    pub fn mark_needs_more_for_sendfile(&self) {
        const { assert!(!IS_SSL, "SSL sockets do not support sendfile yet") };
        if let InternalSocket::Connected(s) = self.socket {
            s.request_writable();
        }
    }

    // ── constructors ────────────────────────────────────────────────────────

    #[inline]
    pub fn from(socket: &'a us_socket_t) -> Self {
        Self {
            socket: InternalSocket::Connected(socket),
        }
    }
    /// SAFETY: `socket` is a connection of a node:http server.
    #[inline]
    pub unsafe fn from_uws_http(socket: &'a us_socket_t) -> Self {
        Self {
            socket: InternalSocket::UwsHttp(socket),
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
    #[inline]
    pub fn from_transport(transport: &'a TransportHandle) -> Self {
        Self {
            socket: InternalSocket::Transport(transport),
        }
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
        fn release_held_flight(&self);
        fn write(&self, data: &[u8]) -> i32;
        fn set_timeout(&self, seconds: c_uint);
        fn shutdown(&self);
        fn shutdown_read(&self);
        fn local_port(&self) -> Option<u16>;
    }
}
