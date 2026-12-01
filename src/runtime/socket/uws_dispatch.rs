//! Socket event dispatch. `loop.c` calls these `us_dispatch_*` exports for
//! every readable/writable/close/etc; we switch on `s->kind` and direct-call
//! the right Rust handler with the ext already typed. C++ kinds (uWS) and
//! `.dynamic` go through `s->group->vtable`.

use core::ffi::{c_int, c_void};

use bun_http::http_context;
use bun_http_jsc::websocket_client::WebSocket;
use bun_http_jsc::websocket_client::websocket_upgrade_client::NewHttpUpgradeClient;
use bun_sql_jsc::mysql::js_my_sql_connection::JSMySQLConnection;
use bun_sql_jsc::postgres::PostgresSQLConnection;
use bun_uws::{NewSocketHandler, SocketOwner, SocketOwnerRef};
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
            register_vtable::<NewHttpUpgradeClient<false>, false>(&mut t);
            register_vtable::<NewHttpUpgradeClient<true>, true>(&mut t);
            register_vtable::<WebSocket<false>, false>(&mut t);
            register_vtable::<WebSocket<true>, true>(&mut t);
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
    fn us_dispatch_long_timeout(s: &us_socket_t) -> *mut us_socket_t
        = vt.on_long_timeout(s) or s.as_mut_ptr();
    fn us_dispatch_end(s: &us_socket_t) -> *mut us_socket_t
        = vt.on_end(s) or s.as_mut_ptr();
    fn us_dispatch_connect_error(s: &us_socket_t, code: c_int) -> *mut us_socket_t
        = vt.on_connect_error(s, code) or s.as_mut_ptr();
    fn us_dispatch_connecting_error(c: &ConnectingSocket, code: c_int) -> *mut ConnectingSocket
        = vtc.on_connecting_error(c, code) or c.as_mut_ptr();
    fn us_dispatch_handshake(s: &us_socket_t, ok: c_int, err: us_bun_verify_error_t) -> ()
        = vt.on_handshake(s, ok, err, core::ptr::null_mut()) or ();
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
    if let Some(consumer) = TLSSocket::twin_consumer(s) {
        // A negative length from the C side means there is nothing to deliver;
        // never panic across the `extern "C"` boundary.
        let Ok(len) = usize::try_from(len) else {
            return s.as_mut_ptr();
        };
        // SAFETY: `data` points to `len` readable bytes from the TLS BIO; loop.c
        // guarantees the buffer outlives this call.
        let slice = unsafe { core::slice::from_raw_parts(data, len) };
        crate::dispatch::fold(consumer.on_data(slice));
    }
    s.as_mut_ptr()
}

/// A new (resumable) TLS session is ready. BoringSSL's new-session callback
/// parks the serialized session while `SSL_read`/`SSL_do_handshake` runs;
/// `ssl_flush_pending_session()` dispatches it here once that stack has
/// unwound. Mirrors Node's `NewSessionCallback` → `onnewsession` flow. Only
/// `bun_socket_tls` sockets reach this.
///
/// # Safety
/// `data` must point to `len` readable bytes.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn us_dispatch_session(s: &us_socket_t, data: *const u8, len: c_int) {
    let Some(tls) = SocketOwnerRef::<TLSSocket, true>::of(s).and_then(SocketOwnerRef::cloned)
    else {
        return;
    };
    // A negative length from the C side means there is nothing to deliver;
    // never panic across the `extern "C"` boundary.
    let Ok(len) = usize::try_from(len) else {
        return;
    };
    // SAFETY: `data` points to `len` readable bytes owned by the caller for the
    // duration of this call.
    let slice = unsafe { core::slice::from_raw_parts(data, len) };
    crate::dispatch::fold(tls.on_session(slice));
}

/// The name check of the verify step, routed to the owner of the socket in the handshake: a `US_IDENTITY_*` verdict.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn us_dispatch_server_identity(
    s: &us_socket_t,
    ssl: &mut bun_boringssl_sys::SSL,
) -> c_int {
    use bun_boringssl::ServerIdentity::Unchecked;
    let socket = NewSocketHandler::from(s);
    macro_rules! ask_owner {
        ($($Owner:ty => $check:path,)*) => {
            match s.kind() {
                // SAFETY: the kind of that handler.
                SocketKind::HttpClientTls => unsafe {
                    http_context::Handler::<true>::server_identity(socket, ssl)
                },
                $(<$Owner as SocketOwner<true>>::KIND => socket
                    .ext::<SocketOwnerRef<$Owner, true>>()
                    // SAFETY: the kind says what the ext holds. A name check runs no script and closes nothing.
                    .and_then(|ext| unsafe { (*ext).with_owner(|owner| $check(owner, ssl)) })
                    .unwrap_or(Unchecked),)*
                _ => Unchecked,
            }
        };
    }
    let verdict = ask_owner! {
        TLSSocket => TLSSocket::server_identity,
        NewHttpUpgradeClient<true> => NewHttpUpgradeClient::server_identity,
        PostgresSQLConnection => PostgresSQLConnection::server_identity,
        JSMySQLConnection => JSMySQLConnection::server_identity,
        Hold => js_valkey::SocketHandler::<true>::server_identity,
    };
    verdict as c_int
}

/// BoringSSL's new-session callback, routed to the owner of the socket in `SSL_read`: 1 asks for `us_dispatch_session`.
#[unsafe(no_mangle)]
pub(crate) extern "C" fn us_dispatch_new_session(
    s: &us_socket_t,
    session: &bun_boringssl_sys::SSL_SESSION,
) -> c_int {
    use bun_boringssl_sys::OwnedSslSession;
    match s.kind() {
        SocketKind::HttpClientTls => {
            bun_http::session_cache::on_new_session(s, session);
            0
        }
        SocketKind::BunSocketTls => NewSocketHandler::<true>::from(s)
            .ext::<SocketOwnerRef<TLSSocket, true>>()
            // SAFETY: the kind says what the ext holds. Replacing the session closes nothing.
            .and_then(|ext| unsafe {
                (*ext).with_owner(|tls| {
                    tls.latest_session
                        .set(Some(OwnedSslSession::retain(session)))
                })
            })
            .is_some() as c_int,
        _ => 0,
    }
}

/// Hands an NSS key-log line parked by the keylog callback to the JS
/// `keylog` handler.
///
/// # Safety
/// `data` must point to `len` readable bytes.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn us_dispatch_keylog(s: &us_socket_t, data: *const u8, len: c_int) {
    let Some(tls) = SocketOwnerRef::<TLSSocket, true>::of(s).and_then(SocketOwnerRef::cloned)
    else {
        return;
    };
    // A negative length from the C side means there is nothing to deliver;
    // never panic across the `extern "C"` boundary.
    let Ok(len) = usize::try_from(len) else {
        return;
    };
    // SAFETY: `data` points to `len` readable bytes owned by the caller for the
    // duration of this call.
    let slice = unsafe { core::slice::from_raw_parts(data, len) };
    crate::dispatch::fold(tls.on_keylog(slice));
}
