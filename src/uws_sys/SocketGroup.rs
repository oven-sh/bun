//! Rust mirror of `struct us_socket_group_t`. Embedded by value in its owner
//! (Listener, VirtualMachine, uWS App, HTTPThread) — never heap-allocated on
//! its own. The loop links it lazily on first socket and unlinks on last, so
//! unused kinds cost nothing.
//!
//! `#[repr(C)]` so field order/padding match the C definition exactly — this is
//! read/written directly by C (loop.c walks `head_sockets`/`iterator`,
//! context.cpp flips `linked`).

use core::cell::Cell;
use core::ffi::{c_char, c_int, c_void};
use core::ptr;

use bun_core::{Fd, ZBox, ZStr};

use crate::web_socket::{AnyWebSocket, c::uws_socket_next};
use crate::{
    CloseCode, ConnectingSocket, InternalSocket, LIBUS_SOCKET_DESCRIPTOR, ListenSocket, Loop,
    NewSocketHandler, OwnedListenSocket, SocketKind, SslCtx, UsIoVec, us_bun_verify_error_t,
    us_socket_t,
};

/// The size of the ext of every socket that Rust opens, accepts or adopts.
pub(crate) const EXT_SIZE: c_int = size_of::<*mut c_void>() as c_int;

#[repr(C)]
pub struct SocketGroup {
    loop_: Cell<*mut Loop>,
    vtable: Cell<Option<&'static VTable>>,
    /// Embedding owner — typed access via `owner<T>()`. `*mut c_void` only
    /// because the C ABI slot is heterogenous (Listener / uWS App / RareData /
    /// null); never read this field directly — go through `owner::<T>()`.
    ext: Cell<*mut c_void>,
    pub(crate) head_sockets: Cell<*mut us_socket_t>,
    head_connecting_sockets: Cell<*mut ConnectingSocket>,
    head_listen_sockets: Cell<*mut ListenSocket>,
    iterator: Cell<*mut us_socket_t>,
    prev: Cell<*mut SocketGroup>,
    next: Cell<*mut SocketGroup>,
    /// Sockets currently parked in `loop.data.low_prio_head` with
    /// `s->group == this`. They are NOT in `head_sockets` while queued, so
    /// `close_all`/`drop` must account for them separately.
    low_prio_count: Cell<u32>,
    linked: Cell<u8>,
    /// `us_socket_group_init` zeroes the tail padding too.
    _padding: Cell<[u8; 3]>,
}

#[repr(C)]
pub struct VTable<S = us_socket_t, C = ConnectingSocket> {
    pub on_open: Option<unsafe extern "C" fn(&S, c_int, *mut u8, c_int) -> *mut us_socket_t>,
    pub on_data: Option<unsafe extern "C" fn(&S, *mut u8, c_int) -> *mut us_socket_t>,
    pub on_fd: Option<unsafe extern "C" fn(&S, c_int) -> *mut us_socket_t>,
    pub on_writable: Option<unsafe extern "C" fn(&S) -> *mut us_socket_t>,
    pub on_close: Option<unsafe extern "C" fn(&S, c_int, *mut c_void) -> *mut us_socket_t>,
    pub on_timeout: Option<unsafe extern "C" fn(&S) -> *mut us_socket_t>,
    pub on_end: Option<unsafe extern "C" fn(&S) -> *mut us_socket_t>,
    pub on_connect_error: Option<unsafe extern "C" fn(&S, c_int) -> *mut us_socket_t>,
    pub on_connecting_error: Option<unsafe extern "C" fn(&C, c_int) -> *mut ConnectingSocket>,
    pub on_handshake: Option<unsafe extern "C" fn(&S, c_int, us_bun_verify_error_t, *mut c_void)>,
}

// Must match `struct us_socket_group_t` in libusockets.h.
// 9 ptrs + u32 + u8, padded to 8-byte alignment.
const _: () = assert!(
    core::mem::size_of::<SocketGroup>() == 9 * core::mem::size_of::<*mut c_void>() + 8,
    "SocketGroup layout drifted from us_socket_group_t"
);
const _: () = assert!(
    core::mem::size_of::<VTable>() == 10 * core::mem::size_of::<*mut c_void>(),
    "VTable layout drifted from us_socket_vtable_t"
);

// SAFETY: all-zero is a valid SocketGroup — every field is a raw pointer
// (null), `Option<&'static _>` (None via NPO), or an integer (0).
unsafe impl bun_core::ffi::Zeroable for SocketGroup {}

impl Default for SocketGroup {
    fn default() -> Self {
        bun_core::ffi::zeroed()
    }
}

impl Drop for SocketGroup {
    fn drop(&mut self) {
        // SAFETY: C reads the loop only while the group is linked, which an empty one is not.
        unsafe { us_socket_group_deinit(self) };
    }
}

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct InitializedGroup<'a>(&'a SocketGroup);

impl core::ops::Deref for InitializedGroup<'_> {
    type Target = SocketGroup;
    fn deref(&self) -> &SocketGroup {
        self.0
    }
}

#[derive(Clone, Copy)]
pub enum ConnectTarget<'a> {
    Host(&'a [u8], c_int, Option<(&'a ZStr, u16)>),
    Unix(&'a [u8]),
    Fd {
        fd: LIBUS_SOCKET_DESCRIPTOR,
        ipc: bool,
    },
}

#[derive(Clone, Copy)]
pub enum ListenTarget<'a> {
    Host(&'a ZStr, c_int),
    Unix(&'a [u8]),
    Fd {
        fd: LIBUS_SOCKET_DESCRIPTOR,
        backlog: c_int,
    },
}

impl SocketGroup {
    /// Initialise an embedded group. `owner_ptr` is what `us_socket_t::group_owner`
    /// recovers inside handlers — pass the embedding struct so dispatch can
    /// find it from a raw `*us_socket_t`.
    ///
    /// SAFETY: `self` is empty. It stays in place while one of its sockets is open or, once closed, still used.
    pub unsafe fn init(
        &self,
        loop_: &'static Loop,
        vt: Option<&'static VTable>,
        owner_ptr: *mut c_void,
    ) -> InitializedGroup<'_> {
        // SAFETY: fn contract.
        unsafe { us_socket_group_init(self, loop_, vt, owner_ptr) };
        InitializedGroup(self)
    }

    pub fn initialized(&self) -> Option<InitializedGroup<'_>> {
        (!self.loop_.get().is_null()).then_some(InitializedGroup(self))
    }

    pub fn vtable(&self) -> Option<&'static VTable> {
        self.vtable.get()
    }

    pub fn next(&self) -> *mut SocketGroup {
        self.next.get()
    }

    pub fn has_sockets(&self) -> bool {
        !self.head_sockets.get().is_null()
    }

    /// Not to be kept across a tick of the loop.
    pub fn closing_sockets(&self) -> Vec<ClosingSocket<'_>> {
        // SAFETY: a socket that is linked in a group is alive.
        let get = |socket: *mut us_socket_t| unsafe { socket.as_ref() };
        core::iter::successors(get(self.head_sockets.get()), |it| get(uws_socket_next(it)))
            .filter_map(ClosingSocket::new)
            .collect()
    }

    pub fn is_empty(&self) -> bool {
        !self.has_sockets()
            && self.head_connecting_sockets.get().is_null()
            && self.head_listen_sockets.get().is_null()
            && self.low_prio_count.get() == 0
    }

    /// SAFETY: `self` is empty, its loop is not dispatching one of its sockets, and no
    /// `InitializedGroup` of it is used again.
    pub unsafe fn detach_from_loop(&self) {
        // SAFETY: fn contract.
        unsafe { us_socket_group_deinit(self) };
        self.loop_.set(ptr::null_mut());
    }

    /// All but the listen sockets.
    pub fn close_all(&self) {
        // SAFETY: a listen socket stays with its owner.
        unsafe { us_socket_group_close_all_ex(self, 0, 0) }
    }

    /// [`close_all`](Self::close_all) for a thread that ends: see `thread_ends` in libusockets.h.
    pub fn close_all_as_thread_ends(&self) {
        // SAFETY: as in `close_all`.
        unsafe { us_socket_group_close_all_ex(self, 0, 1) }
    }

    /// Decodes an error uSockets reported for a listen, a connect or a close: an errno, or a Windows error code.
    pub fn errno(err: c_int) -> Option<bun_errno::SystemErrno> {
        if err == 0 {
            return None;
        }
        #[cfg(windows)]
        {
            bun_errno::SystemErrno::init(err.unsigned_abs())
        }
        #[cfg(not(windows))]
        {
            bun_errno::SystemErrno::init(i64::from(err))
        }
    }

    /// Recover the embedding owner. Only valid for groups whose `init` passed a
    /// non-null owner (Listener, uWS App/Context). Per-kind VM groups in
    /// `RareData` pass null, so callers must know which they have.
    ///
    /// Returns a raw pointer; the cast itself is sound for any `T`. The caller
    /// must still deref it with the correct `T` (the type whose pointer was
    /// passed to `init`) — that obligation lives at the deref site, not here,
    /// so this accessor is a safe fn.
    pub(crate) fn owner<T>(&self) -> *mut T {
        debug_assert!(!self.ext.get().is_null());
        self.ext.get().cast::<T>()
    }

    /// SAFETY: `self` is initialized, and `ext` is what the handler of `kind` reads. The handle is last used within
    /// this tick.
    pub unsafe fn connect_with_ext<E, const SSL: bool>(
        &self,
        kind: SocketKind,
        ssl_ctx: Option<&SslCtx>,
        target: ConnectTarget<'_>,
        options: c_int,
        ext: E,
    ) -> Result<NewSocketHandler<'_, SSL>, E> {
        const { assert!(size_of::<E>() == EXT_SIZE as usize) };
        // SAFETY: fn contract.
        unsafe {
            let socket = self.connect_without_ext(kind, ssl_ctx.filter(|_| SSL), target, options);
            let socket = NewSocketHandler::from_any(socket);
            let Some(slot) = socket.ext::<E>() else {
                return Err(ext);
            };
            slot.write(ext);
            Ok(socket)
        }
    }

    /// SAFETY: as for [`Self::connect_with_ext`]; the caller writes the ext before the loop ticks or the socket closes.
    unsafe fn connect_without_ext(
        &self,
        kind: SocketKind,
        ssl_ctx: Option<&SslCtx>,
        target: ConnectTarget<'_>,
        options: c_int,
    ) -> InternalSocket<'_> {
        let kind = kind as u8;
        // SAFETY: fn contract.
        unsafe {
            let socket = match target {
                ConnectTarget::Host(host, port, local) => {
                    // getaddrinfo doesn't understand the brackets that URL parsing leaves in (`[::1]`).
                    let host = bun_core::ip_address::strip_ipv6_brackets(host);
                    let mut stack = [0u8; 256];
                    let heap: ZBox;
                    let host: &ZStr = if host.len() < stack.len() {
                        stack[..host.len()].copy_from_slice(host);
                        ZStr::nul_terminate(&mut stack, host.len())
                    } else {
                        heap = ZBox::from_bytes(host);
                        &heap
                    };
                    // 1: a `us_socket_t*`, 0: a `us_connecting_socket_t*`.
                    let mut has_dns_resolved: c_int = 0;
                    let ptr = us_socket_group_connect(
                        self,
                        kind,
                        ssl_ctx,
                        host.as_ptr(),
                        port,
                        local.map_or(ptr::null(), |(h, _)| h.as_ptr()),
                        local.map_or(0, |(_, p)| c_int::from(p)),
                        options,
                        EXT_SIZE,
                        &raw mut has_dns_resolved,
                    );
                    if has_dns_resolved == 0 && !ptr.is_null() {
                        return InternalSocket::Connecting(&*ptr.cast());
                    }
                    ptr.cast()
                }
                ConnectTarget::Unix(path) => {
                    let (path, len) = (path.as_ptr(), path.len());
                    us_socket_group_connect_unix(self, kind, ssl_ctx, path, len, options, EXT_SIZE)
                }
                ConnectTarget::Fd { fd, ipc } => {
                    us_socket_from_fd(self, kind, ssl_ctx, EXT_SIZE, fd, options, ipc as c_int)
                }
            };
            (socket.as_ref()).map_or(InternalSocket::Detached, InternalSocket::Connected)
        }
    }
}

impl InitializedGroup<'_> {
    /// SAFETY: the handler of `kind` only has `on_open` and reads the owner of `self`.
    pub unsafe fn listen(
        self,
        kind: SocketKind,
        ssl_ctx: Option<&SslCtx>,
        target: ListenTarget<'_>,
        options: c_int,
        err: &mut c_int,
        dns_err: &mut c_int,
    ) -> Option<OwnedListenSocket> {
        let (group, kind) = (self.0, kind as u8);
        // SAFETY: fn contract.
        unsafe {
            match target {
                ListenTarget::Host(host, port) => {
                    let host = host.as_ptr();
                    us_socket_group_listen(
                        group, kind, ssl_ctx, host, port, options, EXT_SIZE, err, dns_err,
                    )
                }
                ListenTarget::Unix(path) => {
                    let (path, len) = (path.as_ptr(), path.len());
                    us_socket_group_listen_unix(
                        group, kind, ssl_ctx, path, len, options, EXT_SIZE, err,
                    )
                }
                ListenTarget::Fd { fd, backlog } => us_socket_group_listen_fd(
                    group, kind, ssl_ctx, fd, backlog, options, EXT_SIZE, err,
                ),
            }
        }
    }
}

unsafe extern "C" {
    fn us_socket_group_init(
        group: *const SocketGroup,
        loop_: &Loop,
        vt: Option<&VTable>,
        ext: *mut c_void,
    );
    fn us_socket_group_deinit(group: *const SocketGroup);
    safe fn us_socket_is_lingering(socket: &us_socket_t) -> c_int;
    fn us_socket_take_output(
        socket: &us_socket_t,
        last: &UsIoVec<'_>,
        out: *mut c_void,
        append: unsafe extern "C" fn(*mut c_void, &UsIoVec<'_>) -> c_int,
    ) -> c_int;
    fn us_internal_socket_close_raw(
        socket: &us_socket_t,
        code: CloseCode,
        reason: *mut c_void,
    ) -> *mut us_socket_t;
    /// SAFETY: the owners of the listen sockets drop them before the tick ends.
    pub fn us_socket_group_close_all(group: *const SocketGroup);
    fn us_socket_group_close_all_ex(
        group: *const SocketGroup,
        also_listeners: c_int,
        thread_ends: c_int,
    );
    fn us_socket_group_listen(
        group: *const SocketGroup,
        kind: u8,
        ssl_ctx: Option<&SslCtx>,
        host: *const c_char,
        port: c_int,
        options: c_int,
        socket_ext_size: c_int,
        err: *mut c_int,
        dns_err: *mut c_int,
    ) -> Option<OwnedListenSocket>;
    fn us_socket_group_listen_unix(
        group: *const SocketGroup,
        kind: u8,
        ssl_ctx: Option<&SslCtx>,
        path: *const u8,
        pathlen: usize,
        options: c_int,
        socket_ext_size: c_int,
        err: *mut c_int,
    ) -> Option<OwnedListenSocket>;
    fn us_socket_group_listen_fd(
        group: *const SocketGroup,
        kind: u8,
        ssl_ctx: Option<&SslCtx>,
        fd: LIBUS_SOCKET_DESCRIPTOR,
        backlog: c_int,
        options: c_int,
        socket_ext_size: c_int,
        err: *mut c_int,
    ) -> Option<OwnedListenSocket>;
    /// Returns `us_socket_t*` (fast path) OR `us_connecting_socket_t*` (slow
    /// path), discriminated by `*is_connecting`.
    fn us_socket_group_connect(
        group: *const SocketGroup,
        kind: u8,
        ssl_ctx: Option<&SslCtx>,
        host: *const c_char,
        port: c_int,
        local_host: *const c_char,
        local_port: c_int,
        options: c_int,
        socket_ext_size: c_int,
        is_connecting: *mut c_int,
    ) -> *mut c_void;
    fn us_socket_group_connect_unix(
        group: *const SocketGroup,
        kind: u8,
        ssl_ctx: Option<&SslCtx>,
        path: *const u8,
        pathlen: usize,
        options: c_int,
        socket_ext_size: c_int,
    ) -> *mut us_socket_t;
    fn us_socket_from_fd(
        group: *const SocketGroup,
        kind: u8,
        ssl_ctx: Option<&SslCtx>,
        socket_ext_size: c_int,
        fd: LIBUS_SOCKET_DESCRIPTOR,
        options: c_int,
        ipc: c_int,
    ) -> *mut us_socket_t;
}

/// A connection of an HTTP server that has been closed gracefully and waits for its peer. It calls no more script.
pub struct ClosingSocket<'a> {
    socket: &'a us_socket_t,
    web_socket: Option<&'a AnyWebSocket>,
    pub timeout_seconds: u16,
}

impl<'a> ClosingSocket<'a> {
    fn new(socket: &'a us_socket_t) -> Option<Self> {
        const DEFAULT_SECONDS: u16 = 10;
        let (web_socket, timeout) = match socket.kind() {
            SocketKind::UwsWs | SocketKind::UwsWsTls => {
                // SAFETY: it has that kind.
                let ws = unsafe { AnyWebSocket::from_us_socket(socket.as_mut_ptr()) };
                (Some(ws), ws.timeout_if_closing()?)
            }
            // HTTP/2 is `Dynamic`.
            SocketKind::UwsHttp | SocketKind::UwsHttpTls | SocketKind::Dynamic
                if us_socket_is_lingering(socket) != 0 =>
            {
                (None, 0)
            }
            _ => return None,
        };
        Some(Self {
            socket,
            web_socket,
            timeout_seconds: if timeout == 0 {
                DEFAULT_SECONDS
            } else {
                timeout
            },
        })
    }

    /// None if it has been closed since.
    pub fn fd(&self) -> Option<Fd> {
        (!self.socket.is_closed()).then(|| self.socket.get_fd())
    }

    /// See `us_socket_take_output`. [`close`](Self::close) must follow.
    pub fn take_output(&self) -> Option<Vec<u8>> {
        unsafe extern "C" fn append(out: *mut c_void, bytes: &UsIoVec<'_>) -> c_int {
            // SAFETY: it is `out` below.
            let (out, bytes) = (unsafe { &mut *out.cast::<Vec<u8>>() }, bytes.as_slice());
            if out.try_reserve(bytes.len()).is_err() {
                return 0;
            }
            out.extend_from_slice(bytes);
            1
        }
        let mut out = Vec::<u8>::new();
        // SAFETY: the call leaves the buffer alone, and only `append` uses `out`.
        let is_whole = unsafe {
            let last = UsIoVec::new(self.web_socket.map_or(&[], |ws| ws.buffered_bytes()));
            us_socket_take_output(self.socket, &last, (&raw mut out).cast(), append)
        };
        (is_whole != 0).then_some(out)
    }

    /// Only closes the descriptor if a copy of that has all the output. Otherwise it resets the connection.
    pub fn close(self, has_copy: bool) {
        let code = if has_copy {
            CloseCode::normal
        } else {
            CloseCode::failure
        };
        // SAFETY: the reason may be null.
        unsafe { us_internal_socket_close_raw(self.socket, code, ptr::null_mut()) };
    }
}
