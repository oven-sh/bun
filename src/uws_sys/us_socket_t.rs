use core::ffi::{c_char, c_int, c_uint, c_void};
use core::marker::PhantomData;
use core::net::{IpAddr, SocketAddr};
use core::ptr::{self, NonNull};

use bun_boringssl_sys::OwnedSslCtx;
use bun_core::Fd;

use crate::udp::SocketBuffer;
use crate::{InitializedGroup, LIBUS_SOCKET_DESCRIPTOR, SocketGroup, SocketKind, SslCtx};

bun_core::declare_scope!(uws, visible);

const MAX_I32: usize = i32::MAX as usize;

// Rust bindings for `us_socket_t`.
//
// TLS is per-socket (`s->ssl != NULL` in C); there is no `int ssl` selector.
// Dispatch is by `kind()` — see `SocketKind` and `dispatch.rs`.
//
// Higher-level wrappers (`uws::SocketTCP`/`SocketTLS`) cover named pipes,
// upgraded duplexes, and async DNS.
bun_opaque::opaque_handle! {
    /// Freed at the end of the tick that closed it, so no reference is held across a tick of the loop.
    pub struct us_socket_t;
}

#[repr(i32)]
#[derive(Copy, Clone, Eq, PartialEq, strum::IntoStaticStr)]
/// Which of the three codes a close uses decides whether the close callback
/// has run by the time `close()` returns. Only `failure` guarantees that: for
/// the other two, `us_internal_ssl_close` (crypto/openssl.cpp) keeps a TLS
/// socket open while it still owns the loop's ciphertext spill, i.e. when the
/// last batch flush hit a full kernel buffer, and finishes the close from the
/// next writable event or the peer's FIN, which a peer that stopped reading
/// never produces.
pub enum CloseCode {
    /// TLS: send close_notify and defer fd close until peer replies. TCP: FIN.
    normal = 0,
    /// Closes now, whatever the peer does: TLS sends no close_notify (abortive);
    /// TCP SO_LINGER{1,0} → RST, dropping any unflushed send buffer.
    /// For `terminate()` / GC abort, and for a protocol client that has given
    /// up on the connection and rejected everything on it (the valkey client's
    /// `fail()`, and its `close()` once a `fast_shutdown` came back deferred),
    /// whose callers rely on the close callback having run.
    failure = 1,
    /// TLS: fast-shutdown, but still deferred while a spill is pending. TCP:
    /// FIN. For `_handle.close()` where the JS wrapper detaches immediately so
    /// `.normal`'s deferral would orphan the `us_socket_t`, but already-written
    /// data must still drain.
    fast_shutdown = 2,
}

/// `LIBUS_QUEUED_INPUT_*` in libusockets.h, mirrored by name.
pub const LIBUS_QUEUED_INPUT_NONE: c_int = 0;
pub const LIBUS_QUEUED_INPUT_DATA: c_int = 1;
pub const LIBUS_QUEUED_INPUT_EOF: c_int = 2;
pub const LIBUS_QUEUED_INPUT_ERROR: c_int = 3;

/// What a socket's read side holds right now. The peek behind it consumes
/// nothing, so the normal read path still gets the same bytes.
#[repr(i32)]
#[derive(Copy, Clone, Eq, PartialEq, Debug)]
pub enum QueuedInput {
    /// A read would block: the peer has written nothing since the last read.
    None = LIBUS_QUEUED_INPUT_NONE,
    /// At least one byte is readable.
    Data = LIBUS_QUEUED_INPUT_DATA,
    /// The peer sent a FIN.
    Eof = LIBUS_QUEUED_INPUT_EOF,
    /// The read side failed, for example a reset.
    Error = LIBUS_QUEUED_INPUT_ERROR,
}

/// What an asynchronous SNICallback answers.
pub enum SniAnswer {
    Context(OwnedSslCtx),
    DefaultContext,
    Abort,
}

impl SniAnswer {
    /// The `ctx` and `error` arguments of `us_socket_sni_resolve` and `us_ssl_sni_resolve`.
    pub(crate) fn into_ffi(self) -> (Option<OwnedSslCtx>, c_int) {
        match self {
            SniAnswer::Context(ctx) => (Some(ctx), 0),
            SniAnswer::DefaultContext => (None, 0),
            SniAnswer::Abort => (None, 1),
        }
    }
}

/// Layout-compatible with `struct us_iovec_t` in libusockets.h (== POSIX iovec).
#[repr(C)]
#[derive(Clone, Copy)]
pub struct UsIoVec<'a> {
    base: *const u8,
    len: usize,
    _marker: PhantomData<&'a [u8]>,
}

impl<'a> UsIoVec<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self {
            base: bytes.as_ptr(),
            len: bytes.len(),
            _marker: PhantomData,
        }
    }

    pub(crate) fn as_slice(self) -> &'a [u8] {
        // SAFETY: `base` and `len` describe the slice passed to `new`, or bytes from C that are valid for `'a`.
        unsafe { core::slice::from_raw_parts(self.base, self.len) }
    }
}

impl us_socket_t {
    pub(crate) fn pause(&self) {
        bun_core::scoped_log!(uws, "us_socket_pause({:p})", self);
        c::us_socket_pause(self);
    }

    pub fn resume(&self) {
        bun_core::scoped_log!(uws, "us_socket_resume({:p})", self);
        c::us_socket_resume(self);
    }

    #[cfg(not(windows))]
    pub(crate) fn read_now(&self) {
        bun_core::scoped_log!(uws, "us_socket_read_now({:p})", self);
        c::us_socket_read_now(self);
    }

    pub fn close(&self, code: CloseCode) {
        self.close_with_reason(code, ptr::null_mut());
    }

    /// `on_close` gets `reason`.
    pub(crate) fn close_with_reason(&self, code: CloseCode, reason: *mut c_void) {
        bun_core::scoped_log!(
            uws,
            "us_socket_close({:p}, {})",
            self,
            <&'static str>::from(code)
        );
        unsafe {
            // SAFETY: self is a live us_socket_t
            let _ = c::us_socket_close(self, code as c_int, reason);
        }
    }

    pub(crate) fn close_now(&self) {
        bun_core::scoped_log!(uws, "us_socket_close_now({:p})", self);
        let _ = c::us_socket_close_now(self);
    }

    pub(crate) fn close_fin_then_reset(&self) {
        bun_core::scoped_log!(uws, "us_socket_close_fin_then_reset({:p})", self);
        let _ = c::us_socket_close_fin_then_reset(self);
    }

    pub(crate) fn close_lingering(&self) {
        bun_core::scoped_log!(uws, "us_socket_close_lingering({:p})", self);
        let _ = c::us_socket_close_lingering(self);
    }

    pub fn shutdown(&self) {
        bun_core::scoped_log!(uws, "us_socket_shutdown({:p})", self);
        c::us_socket_shutdown(self);
    }

    pub(crate) fn shutdown_read(&self) {
        c::us_socket_shutdown_read(self);
    }

    pub(crate) fn is_closed(&self) -> bool {
        c::us_socket_is_closed(self) > 0
    }

    /// Write that also reports a fatal (non-would-block) send error so the
    /// node:net path can fail the pending write instead of waiting forever.
    /// The second element is 0 on success, otherwise the positive errno of
    /// the failed `send()` on POSIX, or 1 on Windows (WSA→errno mapping is
    /// not wired up here yet).
    pub(crate) fn write_check_error(&self, data: &[u8]) -> (i32, i32) {
        let mut fatal: i32 = 0;
        // SAFETY: `self` is a live `us_socket_t`; `data` is valid for its length
        // (clamped to i32) and `fatal` outlives the call as the out-parameter.
        let written = unsafe {
            c::us_socket_write_check_error(
                self,
                data.as_ptr().cast(),
                i32::try_from(data.len()).unwrap_or(i32::MAX),
                &raw mut fatal,
            )
        };
        (written, fatal)
    }

    pub(crate) fn is_shutdown(&self) -> bool {
        c::us_socket_is_shut_down(self) > 0
    }

    /// `None` when `getsockname()` fails or the address family has no port.
    pub(crate) fn local_port(&self) -> Option<u16> {
        u16::try_from(c::us_socket_local_port(self)).ok()
    }

    /// `None` when `getpeername()` fails or the address family has no port.
    pub(crate) fn remote_port(&self) -> Option<u16> {
        u16::try_from(c::us_socket_remote_port(self)).ok()
    }

    /// Returned slice is a view into `buf`.
    pub(crate) fn local_address<'a>(&self, buf: &'a mut [u8]) -> Result<&'a [u8], crate::Error> {
        let mut length: i32 = i32::try_from(buf.len()).unwrap_or(i32::MAX);
        unsafe {
            // SAFETY: buf.as_mut_ptr() valid for `length` bytes; length is in/out
            c::us_socket_local_address(self, buf.as_mut_ptr(), &raw mut length);
        }
        let Ok(length) = usize::try_from(length) else {
            return Err(crate::Error::Sys(bun_errno::SystemErrno::from_raw(
                bun_errno::last_error() as u16,
            )));
        };
        debug_assert!(buf.len() >= length);
        Ok(&buf[..length])
    }

    /// Returned slice is a view into `buf`. On error, `errno` should be set.
    pub(crate) fn remote_address<'a>(&self, buf: &'a mut [u8]) -> Result<&'a [u8], crate::Error> {
        let mut length: i32 = i32::try_from(buf.len()).unwrap_or(i32::MAX);
        unsafe {
            // SAFETY: buf.as_mut_ptr() valid for `length` bytes; length is in/out
            c::us_socket_remote_address(self, buf.as_mut_ptr(), &raw mut length);
        }
        let Ok(length) = usize::try_from(length) else {
            return Err(crate::Error::Sys(bun_errno::SystemErrno::from_raw(
                bun_errno::last_error() as u16,
            )));
        };
        debug_assert!(buf.len() >= length);
        Ok(&buf[..length])
    }

    /// One `getsockname()`. `None` when it fails or the address is no IP address.
    pub(crate) fn local_endpoint(&self) -> Option<SocketAddr> {
        self.endpoint(c::us_get_local_address_info)
    }

    /// One `getpeername()`. `None` when it fails or the address is no IP address.
    pub(crate) fn remote_endpoint(&self) -> Option<SocketAddr> {
        self.endpoint(c::us_get_remote_address_info)
    }

    fn endpoint(&self, get_address_info: c::GetAddressInfo) -> Option<SocketAddr> {
        let (mut ip, mut port) = ([0; 16], 0);
        let ip = match get_address_info(&mut ip, self, &mut port) {
            4 => IpAddr::from(*ip.first_chunk::<4>()?),
            16 => IpAddr::from(ip),
            _ => return None,
        };
        Some(SocketAddr::new(ip, u16::try_from(port).ok()?))
    }

    pub(crate) fn set_timeout(&self, seconds: u32) {
        c::us_socket_timeout(self, seconds);
    }

    pub(crate) fn set_nodelay(&self, enabled: bool) {
        c::us_socket_nodelay(self, enabled as c_int);
    }

    pub(crate) fn set_keepalive(&self, enabled: bool, delay: u32) -> i32 {
        c::us_socket_keepalive(self, enabled as c_int, delay)
    }

    pub(crate) fn set_keepalive_probes(&self, interval: u32, count: u32) -> i32 {
        c::us_socket_keepalive_probes(self, interval, count)
    }

    /// Set the IP type-of-service / traffic class. Returns 0 on success or a
    /// negative platform errno.
    pub(crate) fn set_tos(&self, tos: i32) -> i32 {
        c::us_socket_set_tos(self, tos)
    }

    /// Get the IP type-of-service / traffic class (>= 0) or a negative errno.
    pub(crate) fn get_tos(&self) -> i32 {
        c::us_socket_get_tos(self)
    }

    pub(crate) fn sni_resolve(&self, answer: SniAnswer) {
        let (ctx, error) = answer.into_ffi();
        c::us_socket_sni_resolve(self, ctx, error);
    }

    /// Node-compat `_handle` shape: `SSL*` for TLS sockets, fd-as-pointer for
    /// plain TCP. Consumers that want one or the other should call `ssl()` /
    /// `get_fd()` directly; this is the round-trip-to-JS form.
    pub(crate) fn get_native_handle(&self) -> Option<*mut c_void> {
        let p = c::us_socket_get_native_handle(self);
        if p.is_null() { None } else { Some(p) }
    }

    /// The `LIBUS_EXT_ALIGNMENT`-aligned bytes immediately after the C struct.
    pub(crate) fn ext_ptr<T>(&self) -> *mut T {
        c::us_socket_ext(self).as_ptr().cast()
    }

    fn group(&self) -> &SocketGroup {
        unsafe {
            // SAFETY: us_socket_group never returns null for a live socket
            &*c::us_socket_group(self)
        }
    }
    #[inline]
    pub fn raw_group(&self) -> *mut SocketGroup {
        c::us_socket_group(self)
    }
    pub fn group_owner<T>(&self) -> *mut T {
        self.group().owner()
    }
    pub fn group_vtable(&self) -> Option<&'static crate::socket_group::VTable> {
        self.group().vtable()
    }

    pub fn kind(&self) -> SocketKind {
        SocketKind::from_u8(c::us_socket_kind(self))
    }

    /// Send ClientHello. Separate from `adopt_tls` so the ext slot can be
    /// repointed before any handshake/close dispatch can fire.
    pub fn start_tls_handshake(&self) {
        c::us_socket_start_tls_handshake(self);
    }

    /// Drop the handshake flight that is held across the handshake callback.
    pub fn release_held_flight(&self) {
        c::us_socket_release_held_flight(self);
    }

    pub(crate) fn discard_input(&self) {
        c::us_socket_discard_input(self);
    }

    pub fn set_owner_holds_tail(&self) {
        c::us_socket_set_owner_holds_tail(self);
    }

    /// A shutdown before the first handshake step sends its FIN after that step.
    pub fn set_first_flight_before_fin(&self) {
        c::us_socket_set_first_flight_before_fin(self);
    }

    pub fn set_splits_short_records(&self, splits: bool) {
        c::us_socket_set_splits_short_records(self, c_int::from(splits));
    }

    /// Feed bytes that were already read off the wire (e.g. a ClientHello the
    /// plain-TCP layer consumed before the upgrade) through the same decrypt
    /// path as bytes arriving from the kernel.
    pub fn tls_feed(&self, data: &[u8]) {
        if data.is_empty() {
            return;
        }
        // The C side takes an `int` length: feed in i32-sized chunks instead of
        // truncating the cast (a clamp would silently drop the tail and there is
        // no return value to report a partial feed). Each chunk can re-enter the
        // data dispatch, which may close the socket — stop feeding once it does.
        for chunk in data.chunks(MAX_I32) {
            if self.is_closed() {
                return;
            }
            // SAFETY: `self` is a live TLS `us_socket_t`; `chunk` is valid for its
            // length, which fits in an i32 by construction.
            unsafe {
                c::us_socket_tls_feed(self, chunk.as_ptr().cast(), chunk.len() as i32);
            }
        }
    }

    pub fn write(&self, data: &[u8]) -> i32 {
        let rc = unsafe {
            // SAFETY: data.as_ptr() valid for data.len() bytes
            c::us_socket_write(
                self,
                data.as_ptr(),
                i32::try_from(data.len()).unwrap_or(i32::MAX),
            )
        };
        bun_core::scoped_log!(uws, "us_socket_write({:p}, {}) = {}", self, data.len(), rc);
        rc
    }

    /// Plain TCP only.
    pub(crate) fn write2(&self, first: &[u8], second: &[u8]) -> i32 {
        // SAFETY: both slices valid for their respective lengths
        unsafe {
            c::us_socket_write2(
                self,
                first.as_ptr(),
                i32::try_from(first.len()).expect("int cast"),
                second.as_ptr(),
                i32::try_from(second.len()).expect("int cast"),
            )
        }
    }

    #[cfg(not(windows))]
    pub(crate) fn write_fd(&self, data: &[u8], file_descriptor: Fd) -> i32 {
        let rc = unsafe {
            // SAFETY: data.as_ptr() valid for data.len() bytes; fd is a valid native descriptor
            c::us_socket_ipc_write_fd(
                self,
                data.as_ptr(),
                i32::try_from(data.len()).unwrap_or(i32::MAX),
                file_descriptor.native(),
            )
        };
        bun_core::scoped_log!(
            uws,
            "us_socket_ipc_write_fd({:p}, {}, {}) = {}",
            self,
            data.len(),
            file_descriptor.native(),
            rc
        );
        rc
    }

    /// Vectored raw write — all chunks reach the fd in one writev (sequential
    /// sends on platforms without it). Same closed/shutdown gating and
    /// partial-write poll handling as `raw_write`. Plain-TCP only by contract:
    /// raw writes bypass TLS framing.
    pub(crate) fn raw_writev(&self, iov: &[UsIoVec<'_>]) -> i32 {
        bun_core::scoped_log!(uws, "us_socket_raw_writev({:p}, {})", self, iov.len());
        // SAFETY: the C side only reads the entries, and their bytes, during the call.
        unsafe {
            c::us_socket_raw_writev(
                self,
                iov.as_ptr(),
                i32::try_from(iov.len()).expect("int cast"),
            )
        }
    }

    pub(crate) fn write_plaintext(&self, data: &[u8]) -> i32 {
        let length = i32::try_from(data.len()).expect("int cast");
        // SAFETY: data.as_ptr() valid for data.len() bytes
        unsafe { c::us_socket_write_plaintext(self, data.as_ptr(), length) }
    }

    /// Bypass TLS — raw bytes to the fd even if `is_tls()`.
    pub(crate) fn raw_write(&self, data: &[u8]) -> i32 {
        bun_core::scoped_log!(uws, "us_socket_raw_write({:p}, {})", self, data.len());
        unsafe {
            // SAFETY: data.as_ptr() valid for data.len() bytes
            c::us_socket_raw_write(
                self,
                data.as_ptr(),
                i32::try_from(data.len()).unwrap_or(i32::MAX),
            )
        }
    }

    pub(crate) fn flush(&self) {
        c::us_socket_flush(self);
    }

    pub(crate) fn request_writable(&self) {
        c::us_socket_request_writable(self);
    }

    /// SO_RCVBUF / SO_SNDBUF. `size == 0` reads the current value, non-zero sets it. Returns 0
    /// and writes the resulting value to `out`, or the failing setsockopt/getsockopt result.
    pub fn buffer_size(&self, buffer: SocketBuffer, size: i32, out: &mut c_int) -> c_int {
        c::us_socket_buffer_size(self, (buffer == SocketBuffer::Receive) as c_int, size, out)
    }

    pub(crate) fn get_fd(&self) -> Fd {
        let raw = c::us_socket_get_fd(self);
        // LIBUS_SOCKET_DESCRIPTOR is `c_int` on POSIX, `SOCKET` (`usize`) on
        // Windows. Tag kind=system explicitly — `from_native` would store raw
        // bits verbatim and mis-tag `INVALID_SOCKET` (~0) as kind=crt.
        #[cfg(windows)]
        {
            Fd::from_system(raw as *mut core::ffi::c_void)
        }
        #[cfg(not(windows))]
        {
            Fd::from_native(raw)
        }
    }

    pub(crate) fn get_error(&self) -> i32 {
        c::us_socket_get_error(self)
    }

    pub(crate) fn is_established(&self) -> bool {
        c::us_socket_is_established(self) > 0
    }

    pub(crate) fn reject_send(&self, error: i32) {
        c::us_internal_socket_reject_send(self, error);
    }

    pub(crate) fn rejected_send_error(&self) -> i32 {
        c::us_socket_rejected_send_error(self)
    }

    pub(crate) fn ssl_spill_pending(&self) -> u32 {
        c::us_socket_ssl_spill_pending(self)
    }

    pub(crate) fn close_would_drop_output(&self) -> bool {
        c::us_socket_close_would_drop_output(self) != 0
    }

    pub(crate) fn queued_input(&self) -> QueuedInput {
        match c::us_socket_queued_input(self) {
            LIBUS_QUEUED_INPUT_DATA => QueuedInput::Data,
            LIBUS_QUEUED_INPUT_EOF => QueuedInput::Eof,
            LIBUS_QUEUED_INPUT_ERROR => QueuedInput::Error,
            _ => QueuedInput::None,
        }
    }
}

pub(crate) mod c {
    use super::*;

    pub(super) type GetAddressInfo =
        extern "C" fn(&mut [u8; 16], &us_socket_t, &mut c_int) -> c_uint;

    // Every C-side decl takes `us_socket_r` (= `us_socket_t* nonnull_arg`), so
    // mirror that here — passing null is UB and the typed methods above never do.
    // Shims whose only pointer argument is the
    // socket itself (plus value types) are declared `safe fn` so the validity
    // proof lives in the type signature instead of per-call-site `unsafe { }`.
    // Shims that take a (ptr,len) pair, nullable raw, or transfer ownership
    // stay unsafe.
    unsafe extern "C" {
        pub(super) safe fn us_socket_get_native_handle(s: &us_socket_t) -> *mut c_void;

        pub(super) safe fn us_socket_local_port(s: &us_socket_t) -> i32;
        pub(super) safe fn us_socket_remote_port(s: &us_socket_t) -> i32;
        pub(super) fn us_socket_remote_address(
            s: *const us_socket_t,
            buf: *mut u8,
            length: *mut i32,
        );
        pub(super) fn us_socket_local_address(
            s: *const us_socket_t,
            buf: *mut u8,
            length: *mut i32,
        );
        // Both write an `in_addr` or an `in6_addr` to `buf`.
        pub(super) safe fn us_get_remote_address_info(
            buf: &mut [u8; 16],
            s: &us_socket_t,
            port: &mut c_int,
        ) -> c_uint;
        pub(super) safe fn us_get_local_address_info(
            buf: &mut [u8; 16],
            s: &us_socket_t,
            port: &mut c_int,
        ) -> c_uint;
        pub(super) safe fn us_socket_timeout(s: &us_socket_t, seconds: c_uint);
        pub(super) safe fn us_socket_nodelay(s: &us_socket_t, enable: c_int);
        pub(super) safe fn us_socket_set_tos(s: &us_socket_t, tos: c_int) -> c_int;
        pub(super) safe fn us_socket_get_tos(s: &us_socket_t) -> c_int;
        pub(super) safe fn us_socket_sni_resolve(
            s: &us_socket_t,
            ctx: Option<OwnedSslCtx>,
            error: c_int,
        );
        pub(super) safe fn us_socket_keepalive(
            s: &us_socket_t,
            enable: c_int,
            delay: c_uint,
        ) -> c_int;
        pub(super) safe fn us_socket_keepalive_probes(
            s: &us_socket_t,
            interval: c_uint,
            count: c_uint,
        ) -> c_int;

        pub(super) safe fn us_socket_ext(s: &us_socket_t) -> NonNull<c_void>;
        pub(super) safe fn us_socket_group(s: &us_socket_t) -> *mut SocketGroup;
        pub(super) safe fn us_socket_kind(s: &us_socket_t) -> u8;
        pub(crate) fn us_socket_set_kind(s: &us_socket_t, kind: u8);
        /// Tee inbound ciphertext to `us_dispatch_ssl_raw_tap` before `SSL_read` consumes it.
        ///
        /// SAFETY: `s` is of kind `BunSocketTls`.
        pub fn us_socket_set_ssl_raw_tap(s: &us_socket_t, enabled: c_int);

        pub(super) fn us_socket_write(s: &us_socket_t, data: *const u8, length: i32) -> i32;
        pub(super) fn us_socket_write2(
            s: &us_socket_t,
            header: *const u8,
            header_length: i32,
            payload: *const u8,
            payload_length: i32,
        ) -> i32;
        #[cfg(not(windows))]
        pub(super) fn us_socket_ipc_write_fd(
            s: &us_socket_t,
            data: *const u8,
            length: i32,
            fd: i32,
        ) -> i32;
        pub(super) fn us_socket_raw_writev(
            s: &us_socket_t,
            iov: *const super::UsIoVec<'_>,
            count: i32,
        ) -> i32;
        pub(super) fn us_socket_raw_write(s: &us_socket_t, data: *const u8, length: i32) -> i32;
        pub(super) fn us_socket_write_plaintext(
            s: &us_socket_t,
            data: *const u8,
            length: i32,
        ) -> i32;
        pub(super) safe fn us_socket_flush(s: &us_socket_t);

        pub(super) safe fn us_socket_pause(s: &us_socket_t);
        pub(super) safe fn us_socket_resume(s: &us_socket_t);
        #[cfg(not(windows))]
        pub(super) safe fn us_socket_read_now(s: &us_socket_t);
        pub(super) fn us_socket_close(
            s: &us_socket_t,
            code: c_int,
            reason: *mut c_void,
        ) -> *mut us_socket_t;
        pub(super) safe fn us_socket_close_now(s: &us_socket_t) -> *mut us_socket_t;
        pub(super) safe fn us_socket_close_fin_then_reset(s: &us_socket_t) -> *mut us_socket_t;
        pub(super) safe fn us_socket_close_lingering(s: &us_socket_t) -> *mut us_socket_t;
        pub(super) safe fn us_socket_shutdown(s: &us_socket_t);
        pub(super) safe fn us_socket_is_closed(s: &us_socket_t) -> i32;
        pub(super) fn us_socket_write_check_error(
            s: &us_socket_t,
            data: *const core::ffi::c_char,
            length: i32,
            fatal_write_error: *mut i32,
        ) -> i32;
        pub(super) safe fn us_socket_shutdown_read(s: &us_socket_t);
        pub(super) safe fn us_socket_is_shut_down(s: &us_socket_t) -> i32;
        pub(super) safe fn us_socket_request_writable(s: &us_socket_t);
        pub(super) safe fn us_socket_get_fd(s: &us_socket_t) -> LIBUS_SOCKET_DESCRIPTOR;
        pub(super) safe fn us_socket_buffer_size(
            s: &us_socket_t,
            is_recv: c_int,
            size: c_int,
            out: &mut c_int,
        ) -> c_int;
        pub(super) safe fn us_socket_get_error(s: &us_socket_t) -> c_int;
        pub(super) safe fn us_socket_is_established(s: &us_socket_t) -> i32;
        pub(super) safe fn us_internal_socket_reject_send(s: &us_socket_t, error: c_int);
        pub(super) safe fn us_socket_rejected_send_error(s: &us_socket_t) -> c_int;
        pub(super) safe fn us_socket_queued_input(s: &us_socket_t) -> c_int;
        pub(super) safe fn us_socket_discard_input(s: &us_socket_t);
        pub(super) safe fn us_socket_close_would_drop_output(s: &us_socket_t) -> c_int;
        pub(super) safe fn us_socket_ssl_spill_pending(s: &us_socket_t) -> c_uint;

        pub(crate) fn us_socket_adopt(
            s: &us_socket_t,
            group: InitializedGroup<'_>,
            kind: u8,
            old_ext_size: i32,
            ext_size: i32,
        ) -> *mut us_socket_t;
        /// ssl_ctx is required (the whole point); sni may be null.
        pub(crate) fn us_socket_adopt_tls(
            s: &us_socket_t,
            group: InitializedGroup<'_>,
            kind: u8,
            ssl_ctx: &SslCtx,
            sni: *const c_char,
            is_client: i32,
            request_cert: i32,
            reject_unauthorized: i32,
            old_ext_size: i32,
            ext_size: i32,
        ) -> *mut us_socket_t;
        pub(crate) fn us_socket_remove_tls(s: &us_socket_t, kind: u8) -> c_int;
        /// Feed already-read bytes through the TLS decrypt path.
        pub(super) fn us_socket_tls_feed(
            s: &us_socket_t,
            data: *const c_char,
            length: i32,
        ) -> *mut us_socket_t;
        pub(super) safe fn us_socket_start_tls_handshake(s: &us_socket_t);
        pub(super) safe fn us_socket_release_held_flight(s: &us_socket_t);
        pub(super) safe fn us_socket_set_first_flight_before_fin(s: &us_socket_t);
        pub(super) safe fn us_socket_set_splits_short_records(s: &us_socket_t, splits: c_int);
        pub(super) safe fn us_socket_set_owner_holds_tail(s: &us_socket_t);
    }
}

pub use c::us_socket_set_ssl_raw_tap;
