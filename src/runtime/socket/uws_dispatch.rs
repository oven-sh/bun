//! Socket event dispatch. `loop.c` calls these `us_dispatch_*` exports for
//! every readable/writable/close/etc; we switch on `s->kind` and direct-call
//! the right Rust handler with the ext already typed. C++ kinds (uWS) and
//! `.dynamic` go through `s->group->vtable`.

use core::ffi::{c_int, c_void};

use bun_http::http_context;
use bun_ptr::RefPtr;
use bun_sql_jsc::mysql::js_my_sql_connection::JSMySQLConnection;
use bun_sql_jsc::postgres::PostgresSQLConnection;
use bun_uws::{NewSocketHandler, SocketCell, SocketOwner, SocketOwnerRef};
// `SocketKind` / `us_bun_verify_error_t` must come from `bun_uws_sys` — that's
// what `us_socket_t::kind()` and the `VTable` callback signatures use. The
// `bun_uws` crate defines its own (distinct) mirrors of both; mixing them is a
// type error.
use bun_uws_sys::socket_group::VTable;
use bun_uws_sys::vtable::SocketWithExt;
use bun_uws_sys::{
    ConnectingSocket, SocketKind, register_vtable, us_bun_verify_error_t, us_socket_t, vtable,
};

use super::uws_handlers as handlers;
use super::{TCPSocket, TLSSocket};
use crate::valkey_jsc::{hold::Hold, js_valkey};
use crate::webcore::websocket::{
    Client as WebSocketClient, IntoConnection, IntoUpgradeClientRef,
    UpgradeClient as WebSocketUpgradeClient,
};

// SAFETY: the kinds of an upgrade client, one field, and no `dispatch_*`.
unsafe impl<const SSL: bool> SocketOwner<SSL> for WebSocketUpgradeClient<SSL>
where
    Self: IntoUpgradeClientRef,
    WebSocketClient<SSL>: IntoConnection,
{
    const KIND: SocketKind = if SSL {
        SocketKind::WsClientUpgradeTls
    } else {
        SocketKind::WsClientUpgrade
    };

    type Handle = NewSocketHandler<'static, SSL>;
    fn socket(&self) -> &SocketCell<SSL> {
        &self.tcp
    }

    fn on_open(self: RefPtr<Self>, s: NewSocketHandler<SSL>) {
        self.handle_open(s);
    }
    fn on_data(self: RefPtr<Self>, s: NewSocketHandler<SSL>, data: &[u8]) {
        self.handle_data(s, data);
    }
    fn on_writable(self: RefPtr<Self>, s: NewSocketHandler<SSL>) {
        self.handle_writable(s);
    }
    fn on_close(self: RefPtr<Self>, s: NewSocketHandler<SSL>, code: i32) {
        self.handle_close(s, code);
    }
    fn on_timeout(self: RefPtr<Self>) {
        self.handle_timeout();
    }
    fn on_end(self: RefPtr<Self>, _: NewSocketHandler<SSL>) {
        self.handle_end();
    }
    fn on_connect_error(self: RefPtr<Self>, s: NewSocketHandler<SSL>, code: i32) {
        self.handle_connect_error(s, code);
    }
    fn on_handshake(
        self: RefPtr<Self>,
        s: NewSocketHandler<SSL>,
        ok: i32,
        err: us_bun_verify_error_t,
    ) {
        self.handle_handshake(s, ok, err);
    }
}

// SAFETY: the kinds of a connected client, one field, and no `dispatch_*`.
unsafe impl<const SSL: bool> SocketOwner<SSL> for WebSocketClient<SSL> {
    const KIND: SocketKind = if SSL {
        SocketKind::WsClientTls
    } else {
        SocketKind::WsClient
    };
    // No `on_end` override — the socket doesn't allow half-open, so uSockets closes it right after.
    const HAS_ON_END: bool = false;

    type Handle = NewSocketHandler<'static, SSL>;
    fn socket(&self) -> &SocketCell<SSL> {
        &self.tcp
    }

    fn on_data(self: RefPtr<Self>, _: NewSocketHandler<SSL>, data: &[u8]) {
        self.handle_data(data);
    }
    fn on_writable(self: RefPtr<Self>, s: NewSocketHandler<SSL>) {
        self.handle_writable(s);
    }
    fn on_close(self: RefPtr<Self>, s: NewSocketHandler<SSL>, code: i32) {
        self.handle_close(s, code);
    }
    fn on_timeout(self: RefPtr<Self>) {
        self.handle_timeout();
    }
    fn on_handshake(
        self: RefPtr<Self>,
        s: NewSocketHandler<SSL>,
        ok: i32,
        err: us_bun_verify_error_t,
    ) {
        self.handle_handshake(s, ok, err);
    }
}

/// kind → vtable. Rust kinds get a monomorphized `Trampolines<H>` vtable
/// (so the call is *still* indirect by one pointer, but the table itself is
/// `.rodata` and there's exactly one per kind — not one per connection). C++
/// kinds use the per-group vtable since the handler closure differs per App.
///
/// `Invalid` is intentionally null so a missed `kind` stamp crashes here
/// instead of dispatching into the wrong handler.
// PERF: `LazyLock` adds a
// once-init branch; once `vtable::make` is `const fn`, switch to a plain
// `static`/`const`.
//
// `SocketKind` is `#[repr(u8)]` with dense 0..N discriminants (see uws/lib.rs),
// so a plain array indexed by `kind as usize` works — no `enum_map`
// derive needed on the upstream type.
const SOCKET_KIND_COUNT: usize = SocketKind::UwsWsTls as usize + 1;

static TABLES: std::sync::LazyLock<[Option<&'static VTable>; SOCKET_KIND_COUNT]> =
    std::sync::LazyLock::new(|| {
        let mut t: [Option<&'static VTable>; SOCKET_KIND_COUNT] = [None; SOCKET_KIND_COUNT];

        use bun_removable_features::removable_body;

        // Bun.connect / Bun.listen
        removable_body!(Sockets, ReturnDefault, {
            register_vtable::<TCPSocket, false>(&mut t);
            t[SocketKind::BunListenerTcp as usize] =
                Some(vtable::make::<handlers::BunListener<false>>());
        });
        removable_body!(TlsSockets, ReturnDefault, {
            register_vtable::<TLSSocket, true>(&mut t);
            t[SocketKind::BunListenerTls as usize] =
                Some(vtable::make::<handlers::BunListener<true>>());
        });

        // HTTP client thread
        removable_body!(HttpClient, ReturnDefault, {
            t[SocketKind::HttpClient as usize] =
                Some(vtable::make::<http_context::Handler<false>>());
            t[SocketKind::HttpClientTls as usize] =
                Some(vtable::make::<http_context::Handler<true>>());
        });

        // WebSocket client
        removable_body!(WebSocket, ReturnDefault, {
            register_vtable::<WebSocketUpgradeClient<false>, false>(&mut t);
            register_vtable::<WebSocketUpgradeClient<true>, true>(&mut t);
            register_vtable::<WebSocketClient<false>, false>(&mut t);
            register_vtable::<WebSocketClient<true>, true>(&mut t);
        });

        // SQL drivers
        removable_body!(Sql, ReturnDefault, {
            register_vtable::<PostgresSQLConnection, false>(&mut t);
            register_vtable::<PostgresSQLConnection, true>(&mut t);
            register_vtable::<JSMySQLConnection, false>(&mut t);
            register_vtable::<JSMySQLConnection, true>(&mut t);
        });
        removable_body!(Valkey, ReturnDefault, {
            register_vtable::<Hold, false>(&mut t);
            register_vtable::<Hold, true>(&mut t);
        });

        // IPC
        removable_body!(Ipc, ReturnDefault, {
            t[SocketKind::SpawnIpc as usize] = Some(vtable::make::<handlers::SpawnIPC>());
        });
        removable_body!(Spawn, ReturnDefault, {
            t[SocketKind::SpawnIpc as usize] = Some(vtable::make::<handlers::SpawnIPC>());
        });

        t
    });

#[inline]
fn vt(s: &us_socket_t) -> &'static VTable {
    let kind = s.kind();
    match kind {
        SocketKind::Invalid => {
            panic!("us_socket_t with kind=invalid (group={:p})", s.raw_group())
        }
        // Per-group vtable: uWS C++ installs a different `HttpContext<SSL>*`
        // closure per server, so the table can't be static per kind.
        SocketKind::Dynamic
        | SocketKind::UwsHttp
        | SocketKind::UwsHttpTls
        | SocketKind::UwsWs
        | SocketKind::UwsWsTls => s.group_vtable().expect("group vtable"),
        _ => TABLES[kind as usize].expect("kind vtable"),
    }
}

#[inline]
fn vtc(c: &ConnectingSocket) -> &'static VTable {
    let kind = c.kind();
    match kind {
        SocketKind::Invalid => {
            panic!("us_connecting_socket_t with kind=invalid")
        }
        SocketKind::Dynamic
        | SocketKind::UwsHttp
        | SocketKind::UwsHttpTls
        | SocketKind::UwsWs
        | SocketKind::UwsWsTls => {
            // SAFETY: raw_group() is non-null for any socket with a valid kind.
            unsafe { (*c.raw_group()).vtable().expect("group vtable") }
        }
        _ => TABLES[kind as usize].expect("kind vtable"),
    }
}

/// Stamps `#[no_mangle] extern "C"` shims that look up an `Option<fn>` in a
/// vtable and tail-call it (or return a fallback). The callback arg list is
/// spelled separately from the fn param list so a row can append extras the C
/// ABI doesn't pass us (e.g. handshake's trailing null userdata).
macro_rules! us_dispatch_shims {
    ($(
        fn $name:ident($recv:ident: &$Recv:ty $(, $a:ident: $t:ty)* $(,)?) -> $ret:ty
            = $lookup:ident.$field:ident($($call:expr),* $(,)?) or $default:expr;
    )*) => {$(
        /// # Safety
        /// Only uSockets and uWS call this, for an event that has happened, with a valid data/len buffer.
        #[unsafe(no_mangle)]
        #[allow(clippy::unused_unit)]
        pub(crate) unsafe extern "C" fn $name($recv: &$Recv $(, $a: $t)*) -> $ret {
            match $lookup($recv).$field {
                Some(f) => {
                    // SAFETY: `f` is the vtable callback for this socket kind; loop.c
                    // guarantees `$recv` and any data/len buffers are live for the call,
                    // and the vtable entry's signature matches this shim's C ABI exactly.
                    unsafe { f($($call),*) }
                }
                None => $default,
            }
        }
    )*};
}

us_dispatch_shims! {
    fn us_dispatch_open(s: &us_socket_t, is_client: c_int, ip: *mut u8, ip_len: c_int) -> *mut us_socket_t
        = vt.on_open(s, is_client, ip, ip_len) or s.as_mut_ptr();
    fn us_dispatch_data(s: &us_socket_t, data: *mut u8, len: c_int) -> *mut us_socket_t
        = vt.on_data(s, data, len) or s.as_mut_ptr();
    fn us_dispatch_fd(s: &us_socket_t, fd: c_int) -> *mut us_socket_t
        = vt.on_fd(s, fd) or s.as_mut_ptr();
    fn us_dispatch_writable(s: &us_socket_t) -> *mut us_socket_t
        = vt.on_writable(s) or s.as_mut_ptr();
    fn us_dispatch_close(s: &us_socket_t, code: c_int, reason: *mut c_void) -> *mut us_socket_t
        = vt.on_close(s, code, reason) or s.as_mut_ptr();
    fn us_dispatch_timeout(s: &us_socket_t) -> *mut us_socket_t
        = vt.on_timeout(s) or s.as_mut_ptr();
    fn us_dispatch_end(s: &us_socket_t) -> *mut us_socket_t
        = vt.on_end(s) or s.as_mut_ptr();
    fn us_dispatch_connect_error(s: &us_socket_t, code: c_int) -> *mut us_socket_t
        = vt.on_connect_error(s, code) or s.as_mut_ptr();
    fn us_dispatch_connecting_error(c: &ConnectingSocket, code: c_int) -> *mut ConnectingSocket
        = vtc.on_connecting_error(c, code) or c.as_mut_ptr();
    fn us_dispatch_handshake(s: &us_socket_t, ok: c_int, err: us_bun_verify_error_t) -> ()
        = vt.on_handshake(s, ok, err, core::ptr::null_mut()) or ();
}

/// For the static tier: what the session of node:http2 on this socket says, or else 0.
///
/// # Safety
/// The socket is open.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__socket_waitingBytes(s: *const us_socket_t, is_input: bool) -> usize {
    // SAFETY: the kind tells the type of the ext, as it does for events.
    unsafe {
        match (*s).kind() {
            SocketKind::BunSocketTcp => TCPSocket::waiting_bytes(&*s.cast(), is_input),
            SocketKind::BunSocketTls => TLSSocket::waiting_bytes(&*s.cast(), is_input),
            _ => 0,
        }
    }
}

/// # Safety
/// The socket is open.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__socket_openStreams(s: *const us_socket_t) -> u32 {
    // SAFETY: the kind tells the type of the ext, as it does for events.
    unsafe {
        match (*s).kind() {
            SocketKind::BunSocketTcp => TCPSocket::open_streams(&*s.cast()),
            SocketKind::BunSocketTls => TLSSocket::open_streams(&*s.cast()),
            _ => 0,
        }
    }
}

/// # Safety
/// `input` has `length` bytes, which nothing else uses meanwhile.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__h2_admitInPause(input: *mut u8, length: usize, last_id: u32) -> usize {
    // SAFETY: the caller's promise.
    let input = unsafe { core::slice::from_raw_parts_mut(input, length) };
    bun_http_types::h2::frame::admit_in_pause(input, last_id)
}

/// Ciphertext tap for `socket.upgradeTLS()` — fires on the `[raw, _]` half of
/// the returned pair before decryption. Only `bun_socket_tls` ever sets the
/// `ssl_raw_tap` bit, so this isn't part of the per-kind vtable.
///
/// # Safety
/// `data` must point to `len` readable bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn us_dispatch_ssl_raw_tap(
    s: &SocketWithExt<SocketOwnerRef<TLSSocket, true>>,
    data: *mut u8,
    len: c_int,
) -> *mut us_socket_t {
    debug_assert!(s.kind() == SocketKind::BunSocketTls);
    // A negative length from the C side means there is nothing to deliver;
    // never panic across the `extern "C"` boundary.
    let Ok(len) = usize::try_from(len) else {
        return s.as_mut_ptr();
    };
    // SAFETY: `data` points to `len` readable bytes from the TLS BIO; loop.c
    // guarantees the buffer outlives this call.
    let slice = unsafe { core::slice::from_raw_parts(data, len) };
    if let Some(consumer) = TLSSocket::twin_consumer(s, slice) {
        crate::dispatch::fold(consumer.on_data(slice));
    }
    s.as_mut_ptr()
}

/// A session or a keylog line that BoringSSL delivered inside `SSL_read` / `SSL_do_handshake`, for either TLS engine. Returns 0 once the socket has closed or reconnected, or if nothing listens for keylog lines.
///
/// # Safety
/// `bun_socket` is the live `TLSSocket` its `on_open` gave to `us_ssl_set_bun_socket`, and `data` points to `len` readable bytes.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn us_dispatch_tls_event(
    bun_socket: *mut c_void,
    is_keylog: c_int,
    data: *const u8,
    len: core::ffi::c_uint,
) -> c_int {
    // SAFETY: fn contract. The handler can close the socket, which drops the connection's ref.
    let tls = unsafe { bun_ptr::RefPtr::init_ref(bun_socket.cast::<TLSSocket>()) };
    // SAFETY: fn contract.
    let slice = unsafe { core::slice::from_raw_parts(data, len as usize) };
    let entered = tls.socket.get();
    let mut is_heard = true;
    crate::dispatch::fold(if is_keylog != 0 {
        tls.clone().on_keylog(slice).map(|it| is_heard = it)
    } else {
        tls.clone().on_session(slice)
    });
    c_int::from(is_heard && !entered.is_detached() && tls.socket.get().socket == entered.socket)
}

/// The name check of the verify step for a Bun socket, over either TLS engine: a `US_IDENTITY_*` verdict.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn us_dispatch_bun_socket_identity(
    bun_socket: *mut c_void,
    ssl: &mut bun_boringssl_sys::SSL,
) -> c_int {
    // SAFETY: openssl.cpp passes the live `TLSSocket` whose `on_open` called `us_ssl_set_bun_socket`.
    let tls = unsafe { &*bun_socket.cast::<TLSSocket>() };
    tls.server_identity(ssl) as c_int
}

/// The name check of the verify step, routed to the owner of the socket in the handshake: a `US_IDENTITY_*` verdict.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn us_dispatch_server_identity(
    s: &us_socket_t,
    ssl: &mut bun_boringssl_sys::SSL,
) -> c_int {
    use bun_boringssl::ServerIdentity::Unchecked;
    use bun_removable_features::removable_body_behind_value;
    let socket = NewSocketHandler::from(s);
    macro_rules! ask_owner {
        ($($feature:ident, $Owner:ty => $check:path,)*) => {
            match s.kind() {
                SocketKind::HttpClientTls => removable_body_behind_value!(HttpClient, {
                    // SAFETY: the kind of that handler.
                    unsafe { http_context::Handler::<true>::server_identity(socket, ssl) }
                }),
                $(<$Owner as SocketOwner<true>>::KIND => removable_body_behind_value!($feature, {
                    socket
                        .ext::<SocketOwnerRef<$Owner, true>>()
                        // SAFETY: the kind says what the ext holds. A name check runs no script and closes nothing.
                        .and_then(|ext| unsafe { (*ext).with_owner(|owner| $check(owner, ssl)) })
                        .unwrap_or(Unchecked)
                }),)*
                _ => Unchecked,
            }
        };
    }
    let verdict = ask_owner! {
        WebSocket, WebSocketUpgradeClient<true> => WebSocketUpgradeClient::server_identity,
        Sql, PostgresSQLConnection => PostgresSQLConnection::server_identity,
        Sql, JSMySQLConnection => JSMySQLConnection::server_identity,
        Valkey, Hold => js_valkey::SocketHandler::<true>::server_identity,
    };
    verdict as c_int
}
