//! Compile-time `us_socket_vtable_t` generator. Given a Rust handler type and
//! the ext payload type, emits a single static-const `VTable` whose entries are
//! `extern "C"` trampolines that take the socket with its ext typed and
//! forward.
//!
//! This replaces `NewSocketHandler.configure`/`unsafeConfigure`/`wrapTLS`,
//! which did the same trampoline dance per-call at runtime via
//! `us_socket_context_on_*`. One handler type → one vtable in `.rodata`.
//!
//! A handler has any subset of the methods; missing methods → vtable entry left null.

use core::ffi::{c_int, c_void};
use core::marker::PhantomData;

use crate::socket_group::VTable;
use crate::thunk;
use crate::{ConnectingSocket, us_bun_verify_error_t, us_socket_t};

/// A socket whose ext holds an `E`. Only an event lends one.
#[repr(transparent)]
pub struct SocketWithExt<E, S = us_socket_t>(S, PhantomData<E>);

impl<E, S> core::ops::Deref for SocketWithExt<E, S> {
    type Target = S;
    fn deref(&self) -> &S {
        &self.0
    }
}

impl<E> SocketWithExt<E> {
    pub fn ext(&self) -> &E {
        // SAFETY: the type's invariant.
        unsafe { &*self.0.ext_ptr() }
    }
}

impl<E> SocketWithExt<E, ConnectingSocket> {
    pub(crate) fn ext(&self) -> &E {
        // SAFETY: the type's invariant.
        unsafe { &*self.0.ext_ptr() }
    }
}

// Handlers implement this trait and set the `HAS_ON_*` associated consts for
// each method they actually provide. Default impls are `unreachable!()` and
// the corresponding vtable slot is left `None` when the const is `false`.
pub trait Handler: 'static {
    /// What `us_socket_ext` holds.
    type Ext;

    const HAS_ON_OPEN: bool = false;
    const HAS_ON_DATA: bool = false;
    const HAS_ON_FD: bool = false;
    const HAS_ON_WRITABLE: bool = false;
    const HAS_ON_CLOSE: bool = false;
    const HAS_ON_TIMEOUT: bool = false;
    const HAS_ON_LONG_TIMEOUT: bool = false;
    const HAS_ON_END: bool = false;
    const HAS_ON_CONNECT_ERROR: bool = false;
    const HAS_ON_CONNECTING_ERROR: bool = false;
    const HAS_ON_HANDSHAKE: bool = false;

    fn on_open(_s: &SocketWithExt<Self::Ext>) {
        unreachable!()
    }
    fn on_data(_s: &SocketWithExt<Self::Ext>, _data: &[u8]) {
        unreachable!()
    }
    fn on_fd(_s: &SocketWithExt<Self::Ext>, _fd: c_int) {
        unreachable!()
    }
    fn on_writable(_s: &SocketWithExt<Self::Ext>) {
        unreachable!()
    }
    fn on_close(_s: &SocketWithExt<Self::Ext>, _code: i32) {
        unreachable!()
    }
    fn on_timeout(_s: &SocketWithExt<Self::Ext>) {
        unreachable!()
    }
    fn on_long_timeout(_s: &SocketWithExt<Self::Ext>) {
        unreachable!()
    }
    fn on_end(_s: &SocketWithExt<Self::Ext>) {
        unreachable!()
    }
    fn on_connect_error(_s: &SocketWithExt<Self::Ext>, _code: i32) {
        unreachable!()
    }
    fn on_connecting_error(_cs: &SocketWithExt<Self::Ext, ConnectingSocket>, _code: i32) {
        unreachable!()
    }
    fn on_handshake(_s: &SocketWithExt<Self::Ext>, _ok: bool, _err: us_bun_verify_error_t) {
        unreachable!()
    }
}

/// Produce a `&'static VTable` for `H`. The result is a const address into
/// `.rodata`; safe to store in any number of `SocketGroup`s.
pub fn make<H: Handler>() -> &'static VTable {
    let typed: &'static _ = &Make::<H>::VT;
    // SAFETY: only the pointee types of the `unsafe fn` entries differ.
    unsafe { &*core::ptr::from_ref(typed).cast() }
}

struct Make<H>(PhantomData<H>);

impl<H: Handler> Make<H> {
    const VT: VTable<SocketWithExt<H::Ext>, SocketWithExt<H::Ext, ConnectingSocket>> = VTable {
        on_open: if H::HAS_ON_OPEN {
            Some(Trampolines::<H>::on_open)
        } else {
            None
        },
        on_data: if H::HAS_ON_DATA {
            Some(Trampolines::<H>::on_data)
        } else {
            None
        },
        on_fd: if H::HAS_ON_FD {
            Some(Trampolines::<H>::on_fd)
        } else {
            None
        },
        on_writable: if H::HAS_ON_WRITABLE {
            Some(Trampolines::<H>::on_writable)
        } else {
            None
        },
        on_close: if H::HAS_ON_CLOSE {
            Some(Trampolines::<H>::on_close)
        } else {
            None
        },
        on_timeout: if H::HAS_ON_TIMEOUT {
            Some(Trampolines::<H>::on_timeout)
        } else {
            None
        },
        on_long_timeout: if H::HAS_ON_LONG_TIMEOUT {
            Some(Trampolines::<H>::on_long_timeout)
        } else {
            None
        },
        on_end: if H::HAS_ON_END {
            Some(Trampolines::<H>::on_end)
        } else {
            None
        },
        on_connect_error: if H::HAS_ON_CONNECT_ERROR {
            Some(Trampolines::<H>::on_connect_error)
        } else {
            None
        },
        on_connecting_error: if H::HAS_ON_CONNECTING_ERROR {
            Some(Trampolines::<H>::on_connecting_error)
        } else {
            None
        },
        on_handshake: if H::HAS_ON_HANDSHAKE {
            Some(Trampolines::<H>::on_handshake)
        } else {
            None
        },
    };
}

/// The trampolines themselves, exposed so `dispatch.rs` can direct-call them
/// per-kind without going through the vtable pointer at all.
struct Trampolines<H>(PhantomData<H>);

impl<H: Handler> Trampolines<H> {
    extern "C" fn on_open(
        s: &SocketWithExt<H::Ext>,
        _is_client: c_int,
        _ip: *mut u8,
        _ip_len: c_int,
    ) -> *mut us_socket_t {
        H::on_open(s);
        s.as_mut_ptr()
    }

    extern "C" fn on_data(
        s: &SocketWithExt<H::Ext>,
        data: *mut u8,
        len: c_int,
    ) -> *mut us_socket_t {
        // SAFETY: usockets guarantees `data[0..len]` is valid.
        let data_slice = unsafe { thunk::c_slice(data, usize::try_from(len).expect("int cast")) };
        H::on_data(s, data_slice);
        s.as_mut_ptr()
    }

    extern "C" fn on_fd(s: &SocketWithExt<H::Ext>, fd: c_int) -> *mut us_socket_t {
        H::on_fd(s, fd);
        s.as_mut_ptr()
    }

    extern "C" fn on_writable(s: &SocketWithExt<H::Ext>) -> *mut us_socket_t {
        H::on_writable(s);
        s.as_mut_ptr()
    }

    extern "C" fn on_close(
        s: &SocketWithExt<H::Ext>,
        code: c_int,
        _reason: *mut c_void,
    ) -> *mut us_socket_t {
        H::on_close(s, code);
        s.as_mut_ptr()
    }

    extern "C" fn on_timeout(s: &SocketWithExt<H::Ext>) -> *mut us_socket_t {
        H::on_timeout(s);
        s.as_mut_ptr()
    }

    extern "C" fn on_long_timeout(s: &SocketWithExt<H::Ext>) -> *mut us_socket_t {
        H::on_long_timeout(s);
        s.as_mut_ptr()
    }

    extern "C" fn on_end(s: &SocketWithExt<H::Ext>) -> *mut us_socket_t {
        H::on_end(s);
        s.as_mut_ptr()
    }

    extern "C" fn on_connect_error(s: &SocketWithExt<H::Ext>, code: c_int) -> *mut us_socket_t {
        H::on_connect_error(s, code);
        s.as_mut_ptr()
    }

    extern "C" fn on_connecting_error(
        cs: &SocketWithExt<H::Ext, ConnectingSocket>,
        code: c_int,
    ) -> *mut ConnectingSocket {
        H::on_connecting_error(cs, code);
        cs.as_mut_ptr()
    }

    extern "C" fn on_handshake(
        s: &SocketWithExt<H::Ext>,
        ok: c_int,
        err: us_bun_verify_error_t,
        _user: *mut c_void,
    ) {
        H::on_handshake(s, ok != 0, err);
    }
}
